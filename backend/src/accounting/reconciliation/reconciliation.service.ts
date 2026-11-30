import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, indiaDay, parseMoney, parseYmd, requireTenant, ymd } from '../common/accounting.utils';
import { ListQueryInput, matches, parseListQuery, sortAndPage } from '../common/list-query';

const RECO_SORTS = ['date', 'number', 'deposit', 'withdrawal'] as const;

type D = Prisma.Decimal;
const DAY = 86400000;

/**
 * Bank reconciliation: each bank entry gets the date it appeared in the bank statement ("bank date").
 * Balance as per bank = balance as per books − deposits not yet credited by the bank + payments not yet debited.
 */
@Injectable()
export class ReconciliationService {
    constructor(private prisma: PrismaService) { }

    async statement(tenantIdArg: string | undefined, bankLedgerId: string, q: ListQueryInput & { asOf?: string; statementBalance?: string; statementSide?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, RECO_SORTS, 'date', 'asc');
        const asOf = q.asOf ? parseYmd(q.asOf, 'Date') : indiaDay(new Date());
        const bank = await this.prisma.ledger.findFirst({
            where: { id: bankLedgerId, tenantId, kind: 'BANK' },
            select: { id: true, name: true, bankName: true, accountNumber: true, openingBalance: true, openingType: true },
        });
        if (!bank) throw new NotFoundException('Bank ledger not found');

        const sums = await this.prisma.voucherLine.aggregate({
            where: { tenantId, ledgerId: bank.id, voucher: { postedAt: { not: null }, date: { lte: asOf } } },
            _sum: { debit: true, credit: true },
        });
        const opening = bank.openingType === 'DR' ? bank.openingBalance : bank.openingBalance.negated();
        const bookBalance = opening.plus(sums._sum.debit ?? ZERO).minus(sums._sum.credit ?? ZERO);

        const select = {
            id: true, debit: true, credit: true, bankDate: true, voucherId: true,
            voucher: {
                select: {
                    id: true, number: true, type: true, date: true, status: true, narration: true, reference: true,
                    reversedBy: { select: { id: true } }, reversalOfId: true,
                    lines: { select: { ledgerId: true, ledger: { select: { name: true } } } },
                },
            },
        } satisfies Prisma.VoucherLineSelect;

        const [pendingRaw, recent] = await Promise.all([
            this.prisma.voucherLine.findMany({
                where: {
                    tenantId, ledgerId: bank.id,
                    voucher: { postedAt: { not: null }, date: { lte: asOf } },
                    OR: [{ bankDate: null }, { bankDate: { gt: asOf } }],
                },
                orderBy: [{ voucher: { date: 'asc' } }, { voucher: { createdAt: 'asc' } }],
                select,
            }),
            this.prisma.voucherLine.findMany({
                where: { tenantId, ledgerId: bank.id, bankDate: { gte: new Date(asOf.getTime() - 60 * DAY), lte: asOf } },
                orderBy: [{ bankDate: 'desc' }],
                take: 200,
                select,
            }),
        ]);

        // A cancelled entry and its reversal that never reached the bank cancel out — leave both out.
        const pendingIds = new Set(pendingRaw.map((l) => l.voucherId));
        const pending = pendingRaw.filter((l) => {
            const v = l.voucher;
            if (v.status === 'CANCELLED' && v.reversedBy && pendingIds.has(v.reversedBy.id)) return false;
            if (v.reversalOfId && pendingIds.has(v.reversalOfId)) return false;
            return true;
        });

        const notCredited = pending.reduce((t, l) => t.plus(l.debit), ZERO); // deposited, bank hasn't shown yet
        const notDebited = pending.reduce((t, l) => t.plus(l.credit), ZERO); // paid/issued, bank hasn't shown yet
        const bankBalance = bookBalance.minus(notCredited).plus(notDebited);

        let difference: string | null = null;
        if (q.statementBalance !== undefined && q.statementBalance !== '') {
            const amount = parseMoney(q.statementBalance, 'Statement balance');
            // Entered as "money in the account" (what the bank statement shows as Cr). An overdraft is entered with side OD.
            const signed = q.statementSide === 'OD' ? amount.negated() : amount;
            difference = signed.minus(bankBalance).toFixed(2);
        }

        const shape = (l: (typeof pendingRaw)[number]) => ({
            lineId: l.id,
            voucherId: l.voucherId,
            date: ymd(l.voucher.date),
            number: l.voucher.number,
            type: l.voucher.type,
            particulars: [...new Set(l.voucher.lines.filter((x) => x.ledgerId !== bank.id).map((x) => x.ledger.name))].join(', ') || '—',
            narration: l.voucher.narration,
            reference: l.voucher.reference,
            deposit: l.debit.toFixed(2),
            withdrawal: l.credit.toFixed(2),
            bankDate: l.bankDate ? ymd(l.bankDate) : null,
        });

        const side = (v: D) => ({ amount: v.abs().toFixed(2), side: v.isNegative() ? 'CR' : 'DR' });
        return {
            bank: { id: bank.id, name: bank.name, bankName: bank.bankName, accountNumber: bank.accountNumber },
            asOf: ymd(asOf),
            bookBalance: side(bookBalance),
            notCredited: notCredited.toFixed(2),
            notDebited: notDebited.toFixed(2),
            bankBalance: side(bankBalance),
            difference,
            // Totals above use every pending entry; the list is one searched, sorted page.
            ...(() => {
                const shaped = pending.map(shape).filter((p) => matches(lq.search, p.particulars, p.number, p.reference, p.narration));
                const { items, ...meta } = sortAndPage(shaped, lq, {
                    date: (p) => p.date,
                    number: (p) => p.number,
                    deposit: (p) => Number(p.deposit),
                    withdrawal: (p) => Number(p.withdrawal),
                });
                return { pending: items, ...meta };
            })(),
            recentlyReconciled: recent.map(shape),
        };
    }

    /** Sets (or clears, with null) the bank date on bank entries. Does not change the books. */
    async mark(tenantIdArg: string | undefined, body: { lineIds?: unknown; bankDate?: string | null }) {
        const tenantId = requireTenant(tenantIdArg);
        if (!Array.isArray(body.lineIds) || !body.lineIds.length || body.lineIds.length > 500 || !body.lineIds.every((x) => typeof x === 'string')) {
            throw new BadRequestException('Select the entries to reconcile');
        }
        const ids = body.lineIds as string[];
        const bankDate = body.bankDate ? parseYmd(body.bankDate, 'Bank date') : null;
        if (bankDate && bankDate > indiaDay(new Date())) throw new BadRequestException('The bank date cannot be in the future');

        const lines = await this.prisma.voucherLine.findMany({
            where: { id: { in: ids }, tenantId },
            select: { id: true, ledger: { select: { kind: true } }, voucher: { select: { date: true, postedAt: true, number: true } } },
        });
        if (lines.length !== ids.length) throw new NotFoundException('Some entries were not found');
        for (const l of lines) {
            if (l.ledger.kind !== 'BANK') throw new BadRequestException('Only bank entries can be reconciled');
            if (!l.voucher.postedAt) throw new BadRequestException('Draft vouchers are not in the books');
            if (bankDate && bankDate < l.voucher.date) {
                throw new BadRequestException(`${l.voucher.number}: the bank date cannot be before the voucher date (${ymd(l.voucher.date)})`);
            }
        }
        const result = await this.prisma.voucherLine.updateMany({ where: { id: { in: ids }, tenantId }, data: { bankDate } });
        return { updated: result.count };
    }
}
