import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, indiaDay, requireTenant, ymd } from '../common/accounting.utils';
import { ListQueryInput, parseListQuery, sortAndPage } from '../common/list-query';
import { AccountingSetupService } from '../setup/accounting-setup.service';

const OUTSTANDING_SORTS = ['name', 'totalDue', 'overdue', 'notDue', 'd0_30', 'd31_60', 'd61_90', 'd90plus', 'onAccount', 'oldest'] as const;

type D = Prisma.Decimal;
const DAY = 86400000;
const r2 = (n: number | null | undefined): D => new Prisma.Decimal((n ?? 0).toFixed(2));

export const AGE_BUCKETS = [
    { key: 'notDue', label: 'Not due' },
    { key: 'd0_30', label: '1–30 days' },
    { key: 'd31_60', label: '31–60 days' },
    { key: 'd61_90', label: '61–90 days' },
    { key: 'd90plus', label: 'Over 90 days' },
] as const;
type BucketKey = (typeof AGE_BUCKETS)[number]['key'];

function bucketOf(daysOverdue: number): BucketKey {
    if (daysOverdue <= 0) return 'notDue';
    if (daysOverdue <= 30) return 'd0_30';
    if (daysOverdue <= 60) return 'd31_60';
    if (daysOverdue <= 90) return 'd61_90';
    return 'd90plus';
}

const emptyBuckets = (): Record<BucketKey, D> => ({ notDue: ZERO, d0_30: ZERO, d31_60: ZERO, d61_90: ZERO, d90plus: ZERO });
const bucketsOut = (b: Record<BucketKey, D>) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.toFixed(2)])) as Record<BucketKey, string>;

interface OpenBill {
    ledgerId: string;
    repId: string | null;
    number: string;
    date: Date;
    dueDate: Date;
    due: D;
}

/**
 * Outstanding & ageing for all customers (receivables) or all suppliers (payables), as of today.
 * Bills = credit invoices / purchase bills in the books + ledger opening balance, less returns and settled receipts/payments.
 */
@Injectable()
export class OutstandingService {
    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
    ) { }

    async report(tenantIdArg: string | undefined, q: ListQueryInput & { type?: string; groupBy?: string; overdueOnly?: boolean }) {
        const lq = parseListQuery(q, OUTSTANDING_SORTS, 'totalDue', 'desc');
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const receivables = q.type !== 'suppliers';
        const today = indiaDay(new Date());

        const settings = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        const ledgers = await this.prisma.ledger.findMany({
            where: { tenantId, ...(receivables ? { customerId: { not: null } } : { supplierId: { not: null } }) },
            select: {
                id: true, name: true, creditDays: true, openingBalance: true, openingType: true, isActive: true,
                customer: { select: { id: true, phone: true, creditLimit: true } },
                supplier: { select: { id: true, phone: true } },
            },
        });
        const byParty = new Map<string, (typeof ledgers)[number]>();
        for (const l of ledgers) byParty.set((receivables ? l.customer?.id : l.supplier?.id)!, l);

        // Live vouchers (invoice / bill / return actually in the books)
        const live = new Set(
            (await this.prisma.voucher.findMany({
                where: { tenantId, sourceKey: { not: null }, sourceType: { in: receivables ? ['SALE', 'SALE_RETURN'] : ['PURCHASE', 'PURCHASE_RETURN'] } },
                select: { sourceKey: true },
            })).map((v) => v.sourceKey!),
        );
        const settled = new Map<string, D>();
        for (const a of await this.prisma.billAllocation.groupBy({
            by: ['billType', 'billId'],
            where: { tenantId, voucher: { status: 'POSTED' } },
            _sum: { amount: true },
        })) settled.set(`${a.billType}:${a.billId}`, a._sum.amount ?? ZERO);

        const bills: OpenBill[] = [];
        const addBill = (b: Omit<OpenBill, 'due'> & { amount: D; returned: D; key: string }) => {
            const due = b.amount.minus(b.returned).minus(settled.get(b.key) ?? ZERO);
            if (due.greaterThan(0)) bills.push({ ledgerId: b.ledgerId, repId: b.repId, number: b.number, date: b.date, dueDate: b.dueDate, due });
        };

        // Opening balances as bills
        if (settings?.booksStartDate) {
            for (const l of ledgers) {
                if (l.openingBalance.isZero() || l.openingType !== (receivables ? 'DR' : 'CR')) continue;
                addBill({ key: `OPENING:${l.id}`, ledgerId: l.id, repId: null, number: 'Opening balance', date: settings.booksStartDate, dueDate: settings.booksStartDate, amount: l.openingBalance, returned: ZERO });
            }
        }

        if (receivables) {
            const sales = await this.prisma.sale.findMany({
                where: { tenantId, cancelledAt: null, paymentMethod: 'CREDIT' },
                select: { id: true, invoiceNumber: true, date: true, netAmount: true, customerId: true, repId: true, returns: { select: { id: true, totalAmount: true } } },
            });
            for (const s of sales) {
                const l = byParty.get(s.customerId);
                if (!l || !live.has(`SALE:${s.id}`)) continue;
                const day = indiaDay(s.date);
                addBill({
                    key: `SALE:${s.id}`, ledgerId: l.id, repId: s.repId, number: s.invoiceNumber, date: day,
                    dueDate: new Date(day.getTime() + (l.creditDays ?? 0) * DAY), amount: r2(s.netAmount),
                    returned: s.returns.filter((r) => live.has(`SALE_RETURN:${r.id}`)).reduce((t, r) => t.plus(r2(r.totalAmount)), ZERO),
                });
            }
        } else {
            const purchases = await this.prisma.purchase.findMany({
                where: { tenantId, cancelledAt: null },
                select: { id: true, billNumber: true, date: true, invoiceDate: true, dueDate: true, netAmount: true, supplierId: true, returns: { select: { id: true, totalAmount: true } } },
            });
            for (const p of purchases) {
                const l = byParty.get(p.supplierId);
                if (!l || !live.has(`PURCHASE:${p.id}`)) continue;
                const day = indiaDay(p.invoiceDate ?? p.date);
                addBill({
                    key: `PURCHASE:${p.id}`, ledgerId: l.id, repId: null, number: p.billNumber, date: day,
                    dueDate: p.dueDate ? indiaDay(p.dueDate) : new Date(day.getTime() + (l.creditDays ?? 0) * DAY),
                    amount: r2(p.netAmount),
                    returned: p.returns.filter((r) => live.has(`PURCHASE_RETURN:${r.id}`)).reduce((t, r) => t.plus(r2(r.totalAmount)), ZERO),
                });
            }
        }

        // Book balance of each party (to find advances / unallocated money)
        const sums = await this.prisma.voucherLine.groupBy({
            by: ['ledgerId'],
            where: { tenantId, ledgerId: { in: ledgers.map((l) => l.id) }, voucher: { postedAt: { not: null } } },
            _sum: { debit: true, credit: true },
        });
        const balanceOf = (l: (typeof ledgers)[number]) => {
            const s = sums.find((x) => x.ledgerId === l.id)?._sum;
            const opening = l.openingType === 'DR' ? l.openingBalance : l.openingBalance.negated();
            const dr = opening.plus(s?.debit ?? ZERO).minus(s?.credit ?? ZERO);
            return receivables ? dr : dr.negated();
        };

        const overdueDays = (b: OpenBill) => Math.floor((today.getTime() - b.dueDate.getTime()) / DAY);

        // ── Party-wise ──
        const search = q.search?.trim().toLowerCase();
        const parties = ledgers
            .filter((l) => !search || l.name.toLowerCase().includes(search))
            .map((l) => {
                const mine = bills.filter((b) => b.ledgerId === l.id);
                const buckets = emptyBuckets();
                let total = ZERO;
                let oldest = 0;
                for (const b of mine) {
                    const days = overdueDays(b);
                    buckets[bucketOf(days)] = buckets[bucketOf(days)].plus(b.due);
                    total = total.plus(b.due);
                    oldest = Math.max(oldest, days);
                }
                const balance = balanceOf(l);
                const onAccount = Prisma.Decimal.max(ZERO, total.minus(balance));
                const creditLimit = receivables && l.customer?.creditLimit ? r2(l.customer.creditLimit) : ZERO;
                const overdue = total.minus(buckets.notDue);
                return {
                    ledgerId: l.id, name: l.name, phone: (receivables ? l.customer?.phone : l.supplier?.phone) ?? null,
                    creditDays: l.creditDays, creditLimit: creditLimit.toFixed(2),
                    overLimit: creditLimit.greaterThan(0) && balance.greaterThan(creditLimit),
                    bills: mine.length, oldestOverdueDays: Math.max(0, oldest),
                    totalDue: total.toFixed(2), overdue: overdue.toFixed(2), onAccount: onAccount.toFixed(2),
                    netBalance: balance.toFixed(2), buckets: bucketsOut(buckets),
                    _total: total, _overdue: overdue,
                };
            })
            .filter((p) => !p._total.isZero() || !new Prisma.Decimal(p.onAccount).isZero())
            .filter((p) => !q.overdueOnly || p._overdue.greaterThan(0))
            .sort((a, b) => b._total.comparedTo(a._total));

        const totals = emptyBuckets();
        let grand = ZERO;
        for (const p of parties) {
            for (const k of Object.keys(totals) as BucketKey[]) totals[k] = totals[k].plus(p.buckets[k]);
            grand = grand.plus(p._total);
        }

        // ── Salesperson-wise (receivables only) ──
        let salespeople: { repId: string | null; name: string; customers: number; bills: number; totalDue: string; overdue: string; buckets: Record<BucketKey, string> }[] = [];
        if (receivables && q.groupBy === 'salesperson') {
            const reps = new Map<string, { customers: Set<string>; bills: number; buckets: Record<BucketKey, D> }>();
            for (const b of bills) {
                const key = b.repId ?? '';
                if (!reps.has(key)) reps.set(key, { customers: new Set(), bills: 0, buckets: emptyBuckets() });
                const r = reps.get(key)!;
                r.customers.add(b.ledgerId);
                r.bills++;
                const k = bucketOf(overdueDays(b));
                r.buckets[k] = r.buckets[k].plus(b.due);
            }
            const users = await this.prisma.user.findMany({ where: { tenantId, id: { in: [...reps.keys()].filter(Boolean) } }, select: { id: true, name: true } });
            salespeople = [...reps.entries()].map(([id, r]) => {
                const total = Object.values(r.buckets).reduce((t, v) => t.plus(v), ZERO);
                return {
                    repId: id || null,
                    name: id ? users.find((u) => u.id === id)?.name ?? 'Unknown user' : 'Not assigned (opening balances)',
                    customers: r.customers.size, bills: r.bills,
                    totalDue: total.toFixed(2), overdue: total.minus(r.buckets.notDue).toFixed(2), buckets: bucketsOut(r.buckets),
                };
            }).sort((a, b) => Number(b.totalDue) - Number(a.totalDue));
        }

        return {
            type: receivables ? 'customers' : 'suppliers',
            asOf: ymd(today),
            buckets: AGE_BUCKETS,
            // Totals cover every party that matches; the list itself is one sorted page.
            ...(() => {
                const { items, ...meta } = sortAndPage(parties.map(({ _total, _overdue, ...p }) => p), lq, {
                    name: (p) => p.name,
                    totalDue: (p) => Number(p.totalDue),
                    overdue: (p) => Number(p.overdue),
                    notDue: (p) => Number(p.buckets.notDue),
                    d0_30: (p) => Number(p.buckets.d0_30),
                    d31_60: (p) => Number(p.buckets.d31_60),
                    d61_90: (p) => Number(p.buckets.d61_90),
                    d90plus: (p) => Number(p.buckets.d90plus),
                    onAccount: (p) => Number(p.onAccount),
                    oldest: (p) => p.oldestOverdueDays,
                });
                return { parties: items, ...meta };
            })(),
            totals: { ...bucketsOut(totals), total: grand.toFixed(2), overdue: grand.minus(totals.notDue).toFixed(2) },
            overLimitCount: parties.filter((p) => p.overLimit).length,
            salespeople,
        };
    }
}
