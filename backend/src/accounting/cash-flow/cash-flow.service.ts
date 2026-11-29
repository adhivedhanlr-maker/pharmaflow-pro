import { BadRequestException, Injectable } from '@nestjs/common';
import { LedgerKind, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, indiaDay, parseYmd, requireTenant, ymd } from '../common/accounting.utils';

type D = Prisma.Decimal;
type Activity = 'operating' | 'investing' | 'financing';

interface LedgerMeta { id: string; name: string; kind: LedgerKind; systemKey: string | null; topKey: string; nature: string }

/**
 * Cash Flow Statement (direct method) built from the actual cash and bank entries.
 * For each voucher that moves cash/bank, the ledgers on the other side explain why the money moved:
 *   operating  – customers, sales, purchases, suppliers, expenses, income, GST, cheques in hand, other current items
 *   investing  – fixed assets
 *   financing  – capital, drawings, reserves, loans taken / repaid
 * Transfers between cash and bank accounts (contra) are not cash flows and are left out.
 */
@Injectable()
export class CashFlowService {
    constructor(private prisma: PrismaService) { }

    private async ledgerMeta(tenantId: string): Promise<Map<string, LedgerMeta>> {
        const [groups, ledgers] = await Promise.all([
            this.prisma.accountGroup.findMany({ where: { tenantId }, select: { id: true, parentId: true, systemKey: true, nature: true } }),
            this.prisma.ledger.findMany({ where: { tenantId }, select: { id: true, name: true, kind: true, systemKey: true, groupId: true } }),
        ]);
        const byId = new Map(groups.map((g) => [g.id, g]));
        const top = (id: string) => {
            let g = byId.get(id);
            for (let i = 0; g?.parentId && i < 50; i++) g = byId.get(g.parentId);
            return g;
        };
        return new Map(ledgers.map((l) => {
            const t = top(l.groupId);
            return [l.id, { id: l.id, name: l.name, kind: l.kind, systemKey: l.systemKey, topKey: t?.systemKey ?? '', nature: byId.get(l.groupId)?.nature ?? '' }];
        }));
    }

    private classify(m: LedgerMeta): { activity: Activity; heading: string } {
        if (m.topKey === 'FIXED_ASSETS') return { activity: 'investing', heading: m.systemKey === 'ACCUMULATED_DEPRECIATION' ? 'Fixed assets' : `Fixed assets — ${m.name}` };
        if (m.topKey === 'CAPITAL') return { activity: 'financing', heading: m.systemKey === 'DRAWINGS' ? 'Drawings by proprietor' : 'Capital introduced / withdrawn' };
        if (m.topKey === 'LOANS_LIABILITY') return { activity: 'financing', heading: `Loans — ${m.name}` };
        if (m.kind === 'CUSTOMER' || m.systemKey === 'CHEQUES_IN_HAND' || m.systemKey === 'CUSTOMER_ADVANCES') return { activity: 'operating', heading: 'Received from customers' };
        if (m.kind === 'SUPPLIER' || m.systemKey === 'SUPPLIER_ADVANCES') return { activity: 'operating', heading: 'Paid to suppliers' };
        if (m.topKey === 'SALES_ACCOUNTS' || m.topKey === 'DIRECT_INCOMES') return { activity: 'operating', heading: 'Cash / UPI / card sales' };
        if (m.topKey === 'PURCHASE_ACCOUNTS') return { activity: 'operating', heading: 'Cash purchases' };
        if (m.kind === 'TAX') return { activity: 'operating', heading: 'GST & taxes' };
        if (m.topKey === 'DIRECT_EXPENSES' || m.topKey === 'INDIRECT_EXPENSES') {
            return { activity: 'operating', heading: m.systemKey === 'INTEREST_ON_LOAN' ? 'Interest paid' : 'Expenses paid' };
        }
        if (m.topKey === 'INDIRECT_INCOMES') return { activity: 'operating', heading: 'Other income received' };
        return { activity: 'operating', heading: 'Other operating items' };
    }

    async statement(tenantIdArg: string | undefined, q: { from?: string; to?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const to = q.to ? parseYmd(q.to, 'To date') : indiaDay(new Date());
        let from: Date;
        if (q.from) from = parseYmd(q.from, 'From date');
        else {
            const y = to.getUTCMonth() + 1 >= 4 ? to.getUTCFullYear() : to.getUTCFullYear() - 1;
            from = new Date(Date.UTC(y, 3, 1));
        }
        if (from > to) throw new BadRequestException('From date must be on or before To date');

        const meta = await this.ledgerMeta(tenantId);
        const cashIds = [...meta.values()].filter((m) => m.kind === 'CASH' || m.kind === 'BANK').map((m) => m.id);

        // Opening and closing cash & bank
        const balanceBefore = async (before: Date) => {
            const [sums, ledgers] = await Promise.all([
                this.prisma.voucherLine.aggregate({
                    where: { tenantId, ledgerId: { in: cashIds }, voucher: { postedAt: { not: null }, date: { lt: before } } },
                    _sum: { debit: true, credit: true },
                }),
                this.prisma.ledger.findMany({ where: { tenantId, id: { in: cashIds } }, select: { openingBalance: true, openingType: true } }),
            ]);
            const opening = ledgers.reduce((t, l) => t.plus(l.openingType === 'DR' ? l.openingBalance : l.openingBalance.negated()), ZERO);
            return opening.plus(sums._sum.debit ?? ZERO).minus(sums._sum.credit ?? ZERO);
        };
        const openingCash = await balanceBefore(from);
        const closingCash = await balanceBefore(new Date(to.getTime() + 86400000));

        // Every posted voucher in the period that touches cash or bank
        const vouchers = await this.prisma.voucher.findMany({
            where: { tenantId, postedAt: { not: null }, date: { gte: from, lte: to }, lines: { some: { ledgerId: { in: cashIds } } } },
            select: { lines: { select: { ledgerId: true, debit: true, credit: true } } },
        });

        const buckets: Record<Activity, Map<string, D>> = { operating: new Map(), investing: new Map(), financing: new Map() };
        for (const v of vouchers) {
            // Each non-cash line's (credit − debit) is exactly the cash it brought in (+) or paid out (−).
            for (const l of v.lines) {
                if (cashIds.includes(l.ledgerId)) continue;
                const amount = l.credit.minus(l.debit);
                if (amount.isZero()) continue;
                const m = meta.get(l.ledgerId);
                if (!m) continue;
                const { activity, heading } = this.classify(m);
                buckets[activity].set(heading, (buckets[activity].get(heading) ?? ZERO).plus(amount));
            }
        }

        const section = (a: Activity) => {
            const lines = [...buckets[a].entries()].filter(([, v]) => !v.isZero()).map(([label, v]) => ({ label, amount: v.toFixed(2) }))
                .sort((x, y) => Math.abs(Number(y.amount)) - Math.abs(Number(x.amount)));
            const net = [...buckets[a].values()].reduce((t, v) => t.plus(v), ZERO);
            return { lines, net: net.toFixed(2), netD: net };
        };
        const operating = section('operating');
        const investing = section('investing');
        const financing = section('financing');
        const netChange = operating.netD.plus(investing.netD).plus(financing.netD);
        const strip = ({ netD: _n, ...s }: ReturnType<typeof section>) => s;

        return {
            from: ymd(from), to: ymd(to),
            openingCash: openingCash.toFixed(2),
            operating: strip(operating),
            investing: strip(investing),
            financing: strip(financing),
            netChange: netChange.toFixed(2),
            closingCash: closingCash.toFixed(2),
            // Opening + net change must equal closing — a built-in check that every movement was classified
            reconciles: openingCash.plus(netChange).equals(closingCash),
        };
    }
}
