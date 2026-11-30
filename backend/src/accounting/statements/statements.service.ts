import { BadRequestException, Injectable } from '@nestjs/common';
import { AccountNature, LedgerKind, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, cleanText, indiaDay, parseMoney, parseYmd, requireTenant, ymd } from '../common/accounting.utils';
import { ListQuery, ListQueryInput, matches, parseListQuery, sortAndPage } from '../common/list-query';
import { AccountingSetupService } from '../setup/accounting-setup.service';

const TB_SORTS = ['code', 'name', 'group', 'opening', 'debit', 'credit', 'closing'] as const;

type D = Prisma.Decimal;
const DAY = 86400000;
const money = (d: D) => d.toFixed(2);

interface LedgerInfo {
    id: string;
    name: string;
    code: string | null;
    kind: LedgerKind;
    systemKey: string | null;
    nature: AccountNature;
    groupName: string;
    topKey: string;
    topName: string;
    opening: D; // ledger opening balance, signed (Dr +)
}

interface Movement {
    before: D; // signed movement before the period
    debit: D;  // in the period
    credit: D;
}

export interface Line { ledgerId: string; name: string; amount: string }
export interface GroupBlock { name: string; total: string; lines: Line[] }
export interface Section { key: string; title: string; total: string; groups: GroupBlock[] }

/**
 * Trial Balance, Profit & Loss and Balance Sheet, using the periodic stock method:
 * purchases are expenses of the period, and closing stock (valued from batches or entered after a
 * physical count) is taken back as an asset. Nothing here posts entries — statements are read-only views.
 */
@Injectable()
export class StatementsService {
    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
    ) { }

    // ── Shared loaders ───────────────────────────────────────────────────

    private async ledgers(tenantId: string): Promise<LedgerInfo[]> {
        const [groups, ledgers] = await Promise.all([
            this.prisma.accountGroup.findMany({ where: { tenantId }, select: { id: true, name: true, parentId: true, systemKey: true, nature: true } }),
            this.prisma.ledger.findMany({
                where: { tenantId },
                select: { id: true, name: true, code: true, kind: true, systemKey: true, groupId: true, openingBalance: true, openingType: true },
                orderBy: [{ code: 'asc' }, { name: 'asc' }],
            }),
        ]);
        const byId = new Map(groups.map((g) => [g.id, g]));
        const top = (groupId: string) => {
            let g = byId.get(groupId);
            for (let i = 0; g?.parentId && i < 50; i++) g = byId.get(g.parentId);
            return g;
        };
        return ledgers.map((l) => {
            const g = byId.get(l.groupId)!;
            const t = top(l.groupId)!;
            return {
                id: l.id, name: l.name, code: l.code, kind: l.kind, systemKey: l.systemKey,
                nature: g.nature, groupName: g.name, topKey: t.systemKey ?? t.id, topName: t.name,
                opening: l.openingType === 'DR' ? l.openingBalance : l.openingBalance.negated(),
            };
        });
    }

    /** Ids of cancelled vouchers + reversals where both fall inside the period (they cancel out). */
    private async pairIds(tenantId: string, from: Date, to: Date): Promise<string[]> {
        const rows = await this.prisma.voucher.findMany({
            where: {
                tenantId,
                OR: [
                    { status: 'CANCELLED', date: { gte: from, lte: to }, reversedBy: { date: { gte: from, lte: to } } },
                    { reversalOf: { date: { gte: from, lte: to } }, date: { gte: from, lte: to } },
                ],
            },
            select: { id: true },
        });
        return rows.map((r) => r.id);
    }

    /** Per-ledger movements: signed total before `from`, and debit / credit within [from, to]. */
    private async movements(tenantId: string, from: Date, to: Date, excludePairs: boolean, excludeSources: string[] = []): Promise<Map<string, Movement>> {
        const exclude = excludePairs ? await this.pairIds(tenantId, from, to) : [];
        const [before, during] = await Promise.all([
            this.prisma.voucherLine.groupBy({
                by: ['ledgerId'],
                where: { tenantId, voucher: { postedAt: { not: null }, date: { lt: from } } },
                _sum: { debit: true, credit: true },
            }),
            this.prisma.voucherLine.groupBy({
                by: ['ledgerId'],
                where: {
                    tenantId, voucherId: { notIn: exclude },
                    voucher: {
                        postedAt: { not: null }, date: { gte: from, lte: to },
                        ...(excludeSources.length ? { OR: [{ sourceType: null }, { sourceType: { notIn: excludeSources } }] } : {}),
                    },
                },
                _sum: { debit: true, credit: true },
            }),
        ]);
        const map = new Map<string, Movement>();
        const get = (id: string) => {
            if (!map.has(id)) map.set(id, { before: ZERO, debit: ZERO, credit: ZERO });
            return map.get(id)!;
        };
        for (const b of before) get(b.ledgerId).before = (b._sum.debit ?? ZERO).minus(b._sum.credit ?? ZERO);
        for (const d of during) {
            const m = get(d.ledgerId);
            m.debit = d._sum.debit ?? ZERO;
            m.credit = d._sum.credit ?? ZERO;
        }
        return map;
    }

    private period(fromRaw?: string, toRaw?: string) {
        const to = toRaw ? parseYmd(toRaw, 'To date') : indiaDay(new Date());
        let from: Date;
        if (fromRaw) from = parseYmd(fromRaw, 'From date');
        else {
            const y = to.getUTCMonth() + 1 >= 4 ? to.getUTCFullYear() : to.getUTCFullYear() - 1;
            from = new Date(Date.UTC(y, 3, 1));
        }
        if (from > to) throw new BadRequestException('From date must be on or before To date');
        return { from, to };
    }

    // ── Stock ────────────────────────────────────────────────────────────

    /** Value of stock on hand right now: quantity × cost price of every batch. */
    async liveStockValue(tenantId: string) {
        const batches = await this.prisma.batch.findMany({
            where: { tenantId, currentStock: { gt: 0 } },
            select: { currentStock: true, purchasePrice: true, expiryDate: true },
        });
        const today = new Date();
        let value = ZERO;
        let expired = ZERO;
        for (const b of batches) {
            const v = new Prisma.Decimal(b.currentStock).times(new Prisma.Decimal((b.purchasePrice ?? 0).toFixed(4)));
            value = value.plus(v);
            if (b.expiryDate < today) expired = expired.plus(v);
        }
        return { value: value.toDecimalPlaces(2), expiredValue: expired.toDecimalPlaces(2), batches: batches.length };
    }

    /** Closing stock for a date: saved figure → live batch value (today / future) → live value marked as an estimate. */
    private async closingStockFor(tenantId: string, asOf: Date) {
        const saved = await this.prisma.closingStock.findUnique({ where: { tenantId_asOf: { tenantId, asOf } } });
        if (saved) return { value: saved.value, source: saved.method === 'MANUAL' ? 'ENTERED' : 'SAVED', note: saved.note };
        const live = await this.liveStockValue(tenantId);
        const today = indiaDay(new Date());
        return { value: live.value, source: asOf >= today ? 'LIVE' : 'ESTIMATE', note: null };
    }

    /** Opening stock: the closing stock saved for the previous day, else the Stock ledger balance on that date. */
    private openingStockFor(tenantId: string, from: Date, stockLedgerBalance: D) {
        return this.prisma.closingStock
            .findUnique({ where: { tenantId_asOf: { tenantId, asOf: new Date(from.getTime() - DAY) } } })
            .then((s) => (s ? { value: s.value, source: 'SAVED' } : { value: stockLedgerBalance, source: 'LEDGER' }));
    }

    async getClosingStock(tenantIdArg: string | undefined, asOfRaw?: string) {
        const tenantId = requireTenant(tenantIdArg);
        const asOf = asOfRaw ? parseYmd(asOfRaw, 'Date') : indiaDay(new Date());
        const [saved, live] = await Promise.all([
            this.prisma.closingStock.findUnique({ where: { tenantId_asOf: { tenantId, asOf } } }),
            this.liveStockValue(tenantId),
        ]);
        const history = await this.prisma.closingStock.findMany({ where: { tenantId }, orderBy: { asOf: 'desc' }, take: 24 });
        return {
            asOf: ymd(asOf),
            saved: saved ? { value: money(saved.value), method: saved.method, note: saved.note, updatedAt: saved.updatedAt } : null,
            live: { value: money(live.value), expiredValue: money(live.expiredValue), batches: live.batches },
            history: history.map((h) => ({ asOf: ymd(h.asOf), value: money(h.value), method: h.method, note: h.note })),
        };
    }

    /** Save closing stock for a date: the live batch value (useLive) or a figure entered after a physical count. */
    async saveClosingStock(tenantIdArg: string | undefined, userId: string | undefined, body: { asOf?: string; value?: string | number; useLive?: boolean; note?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const asOf = parseYmd(body.asOf, 'Date');
        await this.assertOpen(tenantId, asOf);
        let value: D;
        let method: 'AUTO' | 'MANUAL';
        if (body.useLive) {
            if (asOf < indiaDay(new Date())) {
                throw new BadRequestException('The live batch value is today\'s stock. For an earlier date, enter the value from your stock count.');
            }
            value = (await this.liveStockValue(tenantId)).value;
            method = 'AUTO';
        } else {
            value = parseMoney(body.value, 'Closing stock value');
            method = 'MANUAL';
        }
        const note = cleanText(body.note, 300);
        const saved = await this.prisma.closingStock.upsert({
            where: { tenantId_asOf: { tenantId, asOf } },
            update: { value, method, note, createdById: userId ?? null },
            create: { tenantId, asOf, value, method, note, createdById: userId ?? null },
        });
        return { asOf: ymd(saved.asOf), value: money(saved.value), method: saved.method };
    }

    async deleteClosingStock(tenantIdArg: string | undefined, asOfRaw?: string) {
        const tenantId = requireTenant(tenantIdArg);
        const asOf = parseYmd(asOfRaw, 'Date');
        await this.assertOpen(tenantId, asOf);
        await this.prisma.closingStock.deleteMany({ where: { tenantId, asOf } });
        return { deleted: true };
    }

    private async assertOpen(tenantId: string, date: Date) {
        const s = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        if (s?.lockedUntil && date <= s.lockedUntil) {
            throw new BadRequestException(`The period up to ${ymd(s.lockedUntil)} is locked. Its closing stock cannot be changed.`);
        }
    }

    // ── Trial Balance ────────────────────────────────────────────────────

    async trialBalance(tenantIdArg: string | undefined, q: ListQueryInput & { from?: string; to?: string; includeZero?: boolean }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, TB_SORTS, 'code', 'asc');
        await this.setup.ensureSetup(tenantId);
        const { from, to } = this.period(q.from, q.to);
        const [ledgers, moves] = await Promise.all([this.ledgers(tenantId), this.movements(tenantId, from, to, true)]);

        const split = (v: D) => (v.isNegative() ? { dr: '0.00', cr: money(v.abs()) } : { dr: money(v), cr: '0.00' });
        const totals = { openingDr: ZERO, openingCr: ZERO, periodDr: ZERO, periodCr: ZERO, closingDr: ZERO, closingCr: ZERO };
        const rows = [];

        for (const l of ledgers) {
            const m = moves.get(l.id) ?? { before: ZERO, debit: ZERO, credit: ZERO };
            const opening = l.opening.plus(m.before);
            const closing = opening.plus(m.debit).minus(m.credit);
            if (!q.includeZero && opening.isZero() && m.debit.isZero() && m.credit.isZero()) continue;
            totals.openingDr = totals.openingDr.plus(opening.isPositive() ? opening : ZERO);
            totals.openingCr = totals.openingCr.plus(opening.isNegative() ? opening.abs() : ZERO);
            totals.periodDr = totals.periodDr.plus(m.debit);
            totals.periodCr = totals.periodCr.plus(m.credit);
            totals.closingDr = totals.closingDr.plus(closing.isPositive() ? closing : ZERO);
            totals.closingCr = totals.closingCr.plus(closing.isNegative() ? closing.abs() : ZERO);
            rows.push({
                ledgerId: l.id, code: l.code, name: l.name, groupName: l.groupName, topGroup: l.topName, nature: l.nature,
                opening: split(opening), period: { dr: money(m.debit), cr: money(m.credit) }, closing: split(closing),
            });
        }

        // The only way Dr ≠ Cr is opening balances that were entered unevenly — shown, never auto-adjusted.
        const openingDifference = totals.openingDr.minus(totals.openingCr);
        const closing = await this.closingStockFor(tenantId, to);
        return {
            from: ymd(from), to: ymd(to),
            // Totals above are for the whole trial balance; search / sort / paging only change the rows shown.
            ...this.pageRows(rows, lq),
            totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, money(v)])),
            balanced: totals.closingDr.equals(totals.closingCr) && totals.periodDr.equals(totals.periodCr),
            openingDifference: { amount: money(openingDifference.abs()), side: openingDifference.isZero() ? null : openingDifference.isPositive() ? 'DR' : 'CR' },
            closingStockMemo: { value: money(closing.value), source: closing.source },
        };
    }

    private pageRows<T extends { name: string; code: string | null; groupName: string; topGroup: string; opening: { dr: string; cr: string }; period: { dr: string; cr: string }; closing: { dr: string; cr: string } }>(
        rows: T[], lq: ListQuery<(typeof TB_SORTS)[number]>,
    ) {
        const signed = (x: { dr: string; cr: string }) => Number(x.dr) - Number(x.cr);
        const { items, ...meta } = sortAndPage(rows.filter((r) => matches(lq.search, r.name, r.code, r.groupName, r.topGroup)), lq, {
            code: (r) => r.code ?? '~',
            name: (r) => r.name,
            group: (r) => `${r.topGroup} ${r.groupName} ${r.name}`,
            opening: (r) => signed(r.opening),
            debit: (r) => Number(r.period.dr),
            credit: (r) => Number(r.period.cr),
            closing: (r) => signed(r.closing),
        });
        return { rows: items, ...meta };
    }

    // ── Profit & Loss ────────────────────────────────────────────────────

    async profitAndLoss(tenantIdArg: string | undefined, q: { from?: string; to?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const { from, to } = this.period(q.from, q.to);
        return this.computeProfitAndLoss(tenantId, from, to);
    }

    /** Profit & Loss for a period. The year-end closing journal is left out, so a closed year still shows its profit. */
    async computeProfitAndLoss(tenantId: string, from: Date, to: Date) {
        const settings = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        const firstPeriod = !settings?.booksStartDate || from <= settings.booksStartDate;
        const [ledgers, moves] = await Promise.all([this.ledgers(tenantId), this.movements(tenantId, from, to, false, ['YEAR_END'])]);

        /** Signed (Dr +) amount of an income/expense ledger for the period. Opening balances count only in the first period. */
        const periodAmount = (l: LedgerInfo) => {
            const m = moves.get(l.id);
            return (m ? m.debit.minus(m.credit) : ZERO).plus(firstPeriod ? l.opening : ZERO);
        };

        const build = (key: string, title: string, pick: (l: LedgerInfo) => boolean, creditPositive: boolean): Section => {
            const blocks = new Map<string, Line[]>();
            let total = ZERO;
            for (const l of ledgers.filter(pick)) {
                const signed = periodAmount(l);
                const amount = creditPositive ? signed.negated() : signed;
                if (amount.isZero()) continue;
                total = total.plus(amount);
                if (!blocks.has(l.groupName)) blocks.set(l.groupName, []);
                blocks.get(l.groupName)!.push({ ledgerId: l.id, name: l.name, amount: money(amount) });
            }
            return {
                key, title, total: money(total),
                groups: [...blocks.entries()].map(([name, lines]) => ({
                    name, lines, total: money(lines.reduce((t, x) => t.plus(x.amount), ZERO)),
                })),
            };
        };

        const isPL = (l: LedgerInfo) => l.nature === 'INCOME' || l.nature === 'EXPENSE';
        const special = ['DEPRECIATION', 'INTEREST_ON_LOAN'];
        const sales = build('sales', 'Sales (net of returns & discounts)', (l) => isPL(l) && l.topKey === 'SALES_ACCOUNTS', true);
        const directIncome = build('directIncome', 'Direct incomes', (l) => isPL(l) && l.topKey === 'DIRECT_INCOMES', true);
        const purchases = build('purchases', 'Purchases (net of returns)', (l) => isPL(l) && l.topKey === 'PURCHASE_ACCOUNTS', false);
        const directExpenses = build('directExpenses', 'Direct expenses', (l) => isPL(l) && l.topKey === 'DIRECT_EXPENSES', false);
        const otherIncome = build('otherIncome', 'Other income', (l) => isPL(l) && l.topKey === 'INDIRECT_INCOMES', true);
        const operating = build('operatingExpenses', 'Operating expenses', (l) => isPL(l) && l.topKey === 'INDIRECT_EXPENSES' && !special.includes(l.systemKey ?? ''), false);
        const depreciation = build('depreciation', 'Depreciation', (l) => isPL(l) && l.systemKey === 'DEPRECIATION', false);
        const interest = build('interest', 'Interest expenses', (l) => isPL(l) && l.systemKey === 'INTEREST_ON_LOAN', false);

        // Stock (periodic method)
        const stockLedgerBalanceAt = ledgers
            .filter((l) => l.kind === 'STOCK')
            .reduce((t, l) => t.plus(l.opening).plus(moves.get(l.id)?.before ?? ZERO), ZERO);
        const openingStock = await this.openingStockFor(tenantId, from, stockLedgerBalanceAt);
        const closingStock = await this.closingStockFor(tenantId, to);

        const d = (s: Section) => new Prisma.Decimal(s.total);
        const cogs = openingStock.value.plus(d(purchases)).plus(d(directExpenses)).minus(closingStock.value);
        const grossProfit = d(sales).plus(d(directIncome)).minus(cogs);
        const netProfit = grossProfit.plus(d(otherIncome)).minus(d(operating)).minus(d(depreciation)).minus(d(interest));

        return {
            from: ymd(from), to: ymd(to),
            sections: { sales, directIncome, purchases, directExpenses, otherIncome, operatingExpenses: operating, depreciation, interest },
            stock: {
                opening: { value: money(openingStock.value), source: openingStock.source },
                closing: { value: money(closingStock.value), source: closingStock.source },
            },
            summary: {
                netSales: sales.total,
                directIncome: directIncome.total,
                costOfGoodsSold: money(cogs),
                grossProfit: money(grossProfit),
                otherIncome: otherIncome.total,
                operatingExpenses: operating.total,
                depreciation: depreciation.total,
                interest: interest.total,
                netProfit: money(netProfit),
            },
        };
    }

    // ── Balance Sheet ────────────────────────────────────────────────────

    async balanceSheet(tenantIdArg: string | undefined, q: { asOf?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const asOf = q.asOf ? parseYmd(q.asOf, 'Date') : indiaDay(new Date());
        const nextDay = new Date(asOf.getTime() + DAY);
        const [ledgers, moves] = await Promise.all([this.ledgers(tenantId), this.movements(tenantId, nextDay, nextDay, false)]);
        // `before` of the day after asOf = everything up to and including asOf
        const balance = (l: LedgerInfo) => l.opening.plus(moves.get(l.id)?.before ?? ZERO);

        const closingStock = await this.closingStockFor(tenantId, asOf);
        const stockLedgers = ledgers.filter((l) => l.kind === 'STOCK').reduce((t, l) => t.plus(balance(l)), ZERO);

        // Profit & Loss account: all income less all expenses to date, plus the stock adjustment
        const plRaw = ledgers.filter((l) => l.nature === 'INCOME' || l.nature === 'EXPENSE').reduce((t, l) => t.minus(balance(l)), ZERO);
        const profit = plRaw.plus(closingStock.value).minus(stockLedgers);

        const section = (key: string, title: string, natures: AccountNature[], creditPositive: boolean): Section & { totalD: D } => {
            const blocks = new Map<string, { top: string; lines: Line[] }>();
            let total = ZERO;
            for (const l of ledgers.filter((x) => natures.includes(x.nature) && x.kind !== 'STOCK')) {
                const signed = balance(l);
                const amount = creditPositive ? signed.negated() : signed;
                if (amount.isZero()) continue;
                total = total.plus(amount);
                const label = l.groupName === l.topName ? l.topName : `${l.topName} › ${l.groupName}`;
                if (!blocks.has(label)) blocks.set(label, { top: l.topName, lines: [] });
                blocks.get(label)!.lines.push({ ledgerId: l.id, name: l.name, amount: money(amount) });
            }
            const groups = [...blocks.entries()].map(([name, b]) => ({ name, lines: b.lines, total: money(b.lines.reduce((t, x) => t.plus(x.amount), ZERO)) }));
            return { key, title, total: money(total), totalD: total, groups };
        };

        const capital = section('capital', 'Capital & reserves', ['EQUITY'], true);
        const liabilities = section('liabilities', 'Loans & liabilities', ['LIABILITY'], true);
        const assets = section('assets', 'Assets', ['ASSET'], false);
        if (!closingStock.value.isZero()) {
            assets.groups.push({ name: 'Current Assets › Stock-in-Hand', total: money(closingStock.value), lines: [{ ledgerId: '', name: 'Closing stock', amount: money(closingStock.value) }] });
        }
        const assetsTotal = assets.totalD.plus(closingStock.value);

        // Any difference comes only from opening balances entered unevenly — shown as its own line.
        const openingDifference = ledgers.reduce((t, l) => t.plus(l.opening), ZERO);
        const liabilitiesTotal = capital.totalD.plus(liabilities.totalD).plus(profit).plus(openingDifference);

        const strip = ({ totalD: _t, ...s }: Section & { totalD: D }) => s;
        return {
            asOf: ymd(asOf),
            capital: strip(capital),
            liabilities: strip(liabilities),
            profitAndLoss: { amount: money(profit), label: profit.isNegative() ? 'Loss to date' : 'Profit to date' },
            openingDifference: money(openingDifference),
            assets: { ...strip(assets), total: money(assetsTotal) },
            closingStock: { value: money(closingStock.value), source: closingStock.source },
            totals: { liabilities: money(liabilitiesTotal), assets: money(assetsTotal) },
            balanced: liabilitiesTotal.equals(assetsTotal),
        };
    }
}
