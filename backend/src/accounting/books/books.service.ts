import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, VoucherType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, indiaDay, parseYmd, requireTenant, ymd } from '../common/accounting.utils';
import { ListQueryInput, matches, pageMeta, parseListQuery, sortAndPage } from '../common/list-query';

const STATEMENT_SORTS = ['date', 'number', 'debit', 'credit'] as const;
const DAYBOOK_SORTS = ['date', 'number', 'type', 'amount'] as const;

type D = Prisma.Decimal;

/** A signed balance shown the accounting way: amount + Dr/Cr side. */
function side(balance: D) {
    return { amount: balance.abs().toFixed(2), side: balance.isNegative() ? 'CR' : 'DR' } as const;
}

const MAX_RANGE_DAYS = 3660;

/**
 * Books of account: General Ledger (any ledger, including customer / supplier statements),
 * Day Book (all vouchers, or one type = the register for that type), and the Cash & Bank summary.
 * Only posted entries count (drafts never). Cancelled vouchers and their reversals are real entries
 * in the books; by default a cancelled voucher and its same-day reversal are hidden because they cancel out.
 */
@Injectable()
export class BooksService {
    constructor(private prisma: PrismaService) { }

    private range(fromRaw?: string, toRaw?: string) {
        const to = toRaw ? parseYmd(toRaw, 'To date') : indiaDay(new Date());
        let from: Date;
        if (fromRaw) from = parseYmd(fromRaw, 'From date');
        else {
            // Default: start of the current Indian financial year (1 April)
            const y = to.getUTCMonth() + 1 >= 4 ? to.getUTCFullYear() : to.getUTCFullYear() - 1;
            from = new Date(Date.UTC(y, 3, 1));
        }
        if (from > to) throw new BadRequestException('From date must be on or before To date');
        if ((to.getTime() - from.getTime()) / 86400000 > MAX_RANGE_DAYS) throw new BadRequestException('Choose a range of at most 10 years');
        return { from, to };
    }

    /** Signed (Dr positive) balance of a ledger before a date, including its opening balance. */
    private async balanceBefore(tenantId: string, ledgerId: string, before: Date, opening: D, openingType: 'DR' | 'CR') {
        const sums = await this.prisma.voucherLine.aggregate({
            where: { tenantId, ledgerId, voucher: { postedAt: { not: null }, date: { lt: before } } },
            _sum: { debit: true, credit: true },
        });
        const start = openingType === 'DR' ? opening : opening.negated();
        return start.plus(sums._sum.debit ?? ZERO).minus(sums._sum.credit ?? ZERO);
    }

    // ── General Ledger ───────────────────────────────────────────────────

    async ledgerStatement(tenantIdArg: string | undefined, ledgerId: string, q: ListQueryInput & { from?: string; to?: string; showCancelled?: boolean }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, STATEMENT_SORTS, 'date', 'asc');
        const { from, to } = this.range(q.from, q.to);
        const ledger = await this.prisma.ledger.findFirst({
            where: { id: ledgerId, tenantId },
            select: {
                id: true, name: true, code: true, kind: true, openingBalance: true, openingType: true,
                gstin: true, customerId: true, supplierId: true, group: { select: { name: true, nature: true } },
            },
        });
        if (!ledger) throw new NotFoundException('Ledger not found');

        const opening = await this.balanceBefore(tenantId, ledger.id, from, ledger.openingBalance, ledger.openingType);

        const lines = await this.prisma.voucherLine.findMany({
            where: { tenantId, ledgerId: ledger.id, voucher: { postedAt: { not: null }, date: { gte: from, lte: to } } },
            orderBy: [{ voucher: { date: 'asc' } }, { voucher: { createdAt: 'asc' } }, { sortOrder: 'asc' }],
            select: {
                id: true, debit: true, credit: true, narration: true, voucherId: true,
                voucher: {
                    select: {
                        id: true, number: true, type: true, date: true, status: true, narration: true, reference: true,
                        reversalOf: { select: { date: true, number: true } },
                        reversedBy: { select: { date: true, number: true } },
                        lines: { select: { ledgerId: true, debit: true, credit: true, ledger: { select: { name: true } } } },
                    },
                },
            },
        });

        // A cancelled voucher and its reversal on the same day add up to nothing — hide both unless asked.
        const samedayPair = (v: (typeof lines)[number]['voucher']) =>
            (v.status === 'CANCELLED' && v.reversedBy && ymd(v.reversedBy.date) === ymd(v.date)) ||
            (v.reversalOf && ymd(v.reversalOf.date) === ymd(v.date));

        let running = opening;
        let totalDebit = ZERO;
        let totalCredit = ZERO;
        const entries = [];
        for (const l of lines) {
            running = running.plus(l.debit).minus(l.credit);
            if (!q.showCancelled && samedayPair(l.voucher)) continue; // nets to zero — left out of totals too
            totalDebit = totalDebit.plus(l.debit);
            totalCredit = totalCredit.plus(l.credit);

            // Particulars: the ledger(s) on the other side of this entry
            const isDebit = !l.debit.isZero();
            const others = l.voucher.lines.filter((o) => o.ledgerId !== ledger.id && (isDebit ? !o.credit.isZero() : !o.debit.isZero()));
            const names = [...new Set(others.map((o) => o.ledger.name))];
            entries.push({
                lineId: l.id,
                voucherId: l.voucher.id,
                date: ymd(l.voucher.date),
                number: l.voucher.number,
                type: l.voucher.type,
                particulars: names.length === 0 ? '—' : names.length <= 2 ? names.join(', ') : `${names[0]} + ${names.length - 1} more`,
                narration: l.narration ?? l.voucher.narration,
                reference: l.voucher.reference,
                debit: l.debit.toFixed(2),
                credit: l.credit.toFixed(2),
                balance: side(running),
                cancelled: l.voucher.status === 'CANCELLED',
                reversalOf: l.voucher.reversalOf?.number ?? null,
            });
        }

        // Running balances are worked out in date order first; search / sort / paging only change what is shown.
        const position = new Map(entries.map((e, i) => [e.lineId, i]));
        const visible = entries.filter((e) => matches(lq.search, e.particulars, e.narration, e.number, e.reference));
        const { items: pageEntries, ...pageInfo } = sortAndPage(visible, lq, {
            date: (e) => `${e.date}|${String(position.get(e.lineId)).padStart(7, '0')}`,
            number: (e) => e.number,
            debit: (e) => Number(e.debit),
            credit: (e) => Number(e.credit),
        });
        return {
            ledger: { ...ledger, openingBalance: ledger.openingBalance.toFixed(2) },
            from: ymd(from),
            to: ymd(to),
            opening: side(opening),
            totalDebit: totalDebit.toFixed(2),
            totalCredit: totalCredit.toFixed(2),
            closing: side(running),
            ...pageInfo,
            entries: pageEntries,
        };
    }

    // ── Day Book / registers ─────────────────────────────────────────────

    async dayBook(tenantIdArg: string | undefined, q: ListQueryInput & { from?: string; to?: string; type?: string; showCancelled?: boolean }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, DAYBOOK_SORTS, 'date', 'asc');
        const today = ymd(indiaDay(new Date()));
        const { from, to } = this.range(q.from ?? today, q.to ?? q.from ?? today);

        const where: Prisma.VoucherWhereInput = { tenantId, postedAt: { not: null }, date: { gte: from, lte: to } };
        if (q.type && (Object.values(VoucherType) as string[]).includes(q.type)) where.type = q.type as VoucherType;
        if (!q.showCancelled) where.status = 'POSTED';
        if (!q.showCancelled) where.reversalOfId = null;
        if (lq.search) {
            where.OR = [
                { number: { contains: lq.search, mode: 'insensitive' } },
                { narration: { contains: lq.search, mode: 'insensitive' } },
                { reference: { contains: lq.search, mode: 'insensitive' } },
                { lines: { some: { ledger: { name: { contains: lq.search, mode: 'insensitive' } } } } },
            ];
        }
        const dir = lq.sortDir;
        const orderBy: Prisma.VoucherOrderByWithRelationInput[] = {
            date: [{ date: dir }, { createdAt: dir }],
            number: [{ number: dir }],
            type: [{ type: dir }, { date: 'asc' }],
            amount: [{ totalAmount: dir }, { date: 'asc' }],
        }[lq.sortBy] as Prisma.VoucherOrderByWithRelationInput[];


        const [vouchers, total, sums] = await Promise.all([
            this.prisma.voucher.findMany({
                where, skip: lq.skip, take: lq.take, orderBy,
                select: {
                    id: true, number: true, type: true, date: true, status: true, narration: true, reference: true, totalAmount: true,
                    reversalOf: { select: { number: true } },
                    lines: {
                        orderBy: { sortOrder: 'asc' },
                        select: { debit: true, credit: true, ledger: { select: { id: true, name: true } } },
                    },
                },
            }),
            this.prisma.voucher.count({ where }),
            this.prisma.voucher.aggregate({ where, _sum: { totalAmount: true } }),
        ]);

        return {
            from: ymd(from),
            to: ymd(to),
            ...pageMeta(lq, total),
            totalAmount: (sums._sum.totalAmount ?? ZERO).toFixed(2),
            vouchers: vouchers.map((v) => ({
                id: v.id, number: v.number, type: v.type, date: ymd(v.date), status: v.status,
                narration: v.narration, reference: v.reference, amount: v.totalAmount.toFixed(2),
                reversalOf: v.reversalOf?.number ?? null,
                lines: v.lines.map((l) => ({ ledgerId: l.ledger.id, ledger: l.ledger.name, debit: l.debit.toFixed(2), credit: l.credit.toFixed(2) })),
            })),
        };
    }

    // ── Cash & Bank summary ──────────────────────────────────────────────

    /** Opening, money in, money out and closing for every cash and bank ledger. */
    async cashBankSummary(tenantIdArg: string | undefined, q: { from?: string; to?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const { from, to } = this.range(q.from, q.to);
        const ledgers = await this.prisma.ledger.findMany({
            where: { tenantId, OR: [{ kind: { in: ['CASH', 'BANK'] } }, { systemKey: 'CHEQUES_IN_HAND' }] },
            orderBy: [{ kind: 'asc' }, { name: 'asc' }],
            select: { id: true, name: true, kind: true, systemKey: true, isActive: true, openingBalance: true, openingType: true, bankName: true, accountNumber: true },
        });

        // Cancelled vouchers whose reversal also falls inside the period add nothing — keep them out of "in" and "out".
        const pairs = await this.prisma.voucher.findMany({
            where: {
                tenantId,
                OR: [
                    { status: 'CANCELLED', date: { gte: from, lte: to }, reversedBy: { date: { gte: from, lte: to } } },
                    { reversalOf: { date: { gte: from, lte: to } }, date: { gte: from, lte: to } },
                ],
            },
            select: { id: true },
        });
        const pairIds = pairs.map((v) => v.id);

        const [before, during] = await Promise.all([
            this.prisma.voucherLine.groupBy({
                by: ['ledgerId'],
                where: { tenantId, ledgerId: { in: ledgers.map((l) => l.id) }, voucher: { postedAt: { not: null }, date: { lt: from } } },
                _sum: { debit: true, credit: true },
            }),
            this.prisma.voucherLine.groupBy({
                by: ['ledgerId'],
                where: {
                    tenantId, ledgerId: { in: ledgers.map((l) => l.id) }, voucherId: { notIn: pairIds },
                    voucher: { postedAt: { not: null }, date: { gte: from, lte: to } },
                },
                _sum: { debit: true, credit: true },
            }),
        ]);

        const rows = ledgers.map((l) => {
            const b = before.find((x) => x.ledgerId === l.id)?._sum;
            const d = during.find((x) => x.ledgerId === l.id)?._sum;
            const start = (l.openingType === 'DR' ? l.openingBalance : l.openingBalance.negated()).plus(b?.debit ?? ZERO).minus(b?.credit ?? ZERO);
            const inflow = d?.debit ?? ZERO;
            const outflow = d?.credit ?? ZERO;
            const closing = start.plus(inflow).minus(outflow);
            return {
                id: l.id, name: l.name, kind: l.systemKey === 'CHEQUES_IN_HAND' ? 'CHEQUES' : l.kind, isActive: l.isActive,
                bankName: l.bankName, accountNumber: l.accountNumber,
                opening: side(start), inflow: inflow.toFixed(2), outflow: outflow.toFixed(2), closing: side(closing),
                closingSigned: closing,
            };
        });
        // Hide inactive accounts that never moved
        const visible = rows.filter((r) => r.isActive || !r.closingSigned.isZero() || r.inflow !== '0.00' || r.outflow !== '0.00');
        const total = (kind: string) => visible.filter((r) => r.kind === kind).reduce((t, r) => t.plus(r.closingSigned), ZERO);

        return {
            from: ymd(from),
            to: ymd(to),
            accounts: visible.map(({ closingSigned: _unused, ...r }) => r),
            totals: { cash: side(total('CASH')), bank: side(total('BANK')), chequesInHand: side(total('CHEQUES')) },
        };
    }
}
