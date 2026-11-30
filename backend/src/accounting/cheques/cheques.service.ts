import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ChequeDirection, ChequeStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { cleanText, indiaDay, parseYmd, requireTenant, ymd } from '../common/accounting.utils';
import { ListQueryInput, pageMeta, parseListQuery } from '../common/list-query';
import { AllocationInput, SettlementsService } from '../settlements/settlements.service';
import { VouchersService } from '../vouchers/vouchers.service';

const CHEQUE_SORTS = ['date', 'number', 'party', 'amount', 'status'] as const;

type Tx = Prisma.TransactionClient;

/**
 * Cheque register.
 *  Received:  PDC → (accept) IN_HAND → (deposit) DEPOSITED → (clear) CLEARED     — or BOUNCED at any point
 *             The receipt sits in "Cheques in Hand"; only clearing moves it into the bank.
 *  Issued:    PDC → (accept) ISSUED → (clear) CLEARED                              — or BOUNCED
 *             The bank is credited when issued (standard practice); "cleared" feeds bank reconciliation.
 */
@Injectable()
export class ChequesService {
    constructor(
        private prisma: PrismaService,
        private settlements: SettlementsService,
        private vouchers: VouchersService,
    ) { }

    async list(tenantIdArg: string | undefined, q: ListQueryInput & { direction?: string; status?: string; from?: string; to?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, CHEQUE_SORTS, 'date', 'desc');
        const where: Prisma.ChequeWhereInput = { tenantId };
        if (q.direction && (Object.values(ChequeDirection) as string[]).includes(q.direction)) where.direction = q.direction as ChequeDirection;
        if (q.status && (Object.values(ChequeStatus) as string[]).includes(q.status)) where.status = q.status as ChequeStatus;
        if (q.from || q.to) {
            where.chequeDate = { ...(q.from ? { gte: parseYmd(q.from, 'From date') } : {}), ...(q.to ? { lte: parseYmd(q.to, 'To date') } : {}) };
        }
        const search = lq.search;
        if (search) {
            where.OR = [
                { chequeNumber: { contains: search, mode: 'insensitive' } },
                { drawerBank: { contains: search, mode: 'insensitive' } },
                { partyLedger: { name: { contains: search, mode: 'insensitive' } } },
            ];
        }
        const dir = lq.sortDir;
        const orderBy: Prisma.ChequeOrderByWithRelationInput[] = {
            date: [{ chequeDate: dir }, { createdAt: dir }],
            number: [{ chequeNumber: dir }],
            party: [{ partyLedger: { name: dir } }, { chequeDate: 'desc' }],
            amount: [{ amount: dir }, { chequeDate: 'desc' }],
            status: [{ status: dir }, { chequeDate: 'desc' }],
        }[lq.sortBy] as Prisma.ChequeOrderByWithRelationInput[];

        const [rows, total] = await Promise.all([
            this.prisma.cheque.findMany({
                where, skip: lq.skip, take: lq.take, orderBy,
                include: { partyLedger: { select: { id: true, name: true } } },
            }),
            this.prisma.cheque.count({ where }),
        ]);
        const bankIds = [...new Set(rows.map((r) => r.bankLedgerId).filter((x): x is string => Boolean(x)))];
        const banks = bankIds.length
            ? await this.prisma.ledger.findMany({ where: { tenantId, id: { in: bankIds } }, select: { id: true, name: true } })
            : [];
        const vouchers = await this.prisma.voucher.findMany({
            where: { tenantId, id: { in: rows.map((r) => r.voucherId).filter((x): x is string => Boolean(x)) } },
            select: { id: true, number: true },
        });
        const today = indiaDay(new Date());
        const items = rows.map((c) => ({
            ...c,
            bankName: banks.find((b) => b.id === c.bankLedgerId)?.name ?? null,
            voucherNumber: vouchers.find((v) => v.id === c.voucherId)?.number ?? null,
            isDue: c.status === 'PDC' && c.chequeDate <= today,
        }));
        return { items, ...pageMeta(lq, total) };
    }

    /** Post-dated cheque has reached its date: post the receipt / payment now. */
    async accept(tenantIdArg: string | undefined, userId: string | undefined, id: string, body: { date?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        return this.settlements.runTx(async (tx) => {
            const cheque = await this.load(tx, tenantId, id);
            if (cheque.status !== 'PDC') throw new BadRequestException('Only post-dated cheques can be accepted');
            const today = indiaDay(new Date());
            if (cheque.chequeDate > today) throw new BadRequestException(`This cheque is dated ${ymd(cheque.chequeDate)}. It can be accepted on or after that day.`);
            const date = body.date ? parseYmd(body.date, 'Date') : cheque.chequeDate;
            if (date > today) throw new BadRequestException('The date cannot be in the future');

            const direction = cheque.direction === 'RECEIVED' ? 'RECEIPT' : 'PAYMENT';
            const p = await this.settlements.prepare(tx, tenantId, direction, {
                partyLedgerId: cheque.partyLedgerId,
                date: ymd(date),
                mode: 'CHEQUE',
                moneyLedgerId: cheque.bankLedgerId ?? undefined,
                amount: cheque.amount.toFixed(2),
                reference: cheque.reference ?? undefined,
                narration: cheque.narration ?? undefined,
                // Accept as of today's books, so the cheque date check against "today" passes
                cheque: { number: cheque.chequeNumber, date: ymd(cheque.chequeDate), drawerBank: cheque.drawerBank ?? undefined },
                allocations: this.pendingAllocations(cheque.pendingAllocations),
            });
            const { voucher, sourceId } = await this.settlements.postSettlement(tx, tenantId, direction, p, userId);
            return tx.cheque.update({
                where: { id },
                data: {
                    status: cheque.direction === 'RECEIVED' ? 'IN_HAND' : 'ISSUED',
                    voucherId: voucher.id, settlementSourceId: sourceId, pendingAllocations: Prisma.DbNull,
                },
            });
        });
    }

    /** Received cheque deposited into our bank — no accounting entry until it clears. */
    async deposit(tenantIdArg: string | undefined, id: string, body: { bankLedgerId?: string; date?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        return this.settlements.runTx(async (tx) => {
            const cheque = await this.load(tx, tenantId, id);
            if (cheque.direction !== 'RECEIVED' || cheque.status !== 'IN_HAND') throw new BadRequestException('Only received cheques in hand can be deposited');
            const bank = await this.bank(tx, tenantId, body.bankLedgerId);
            const date = this.dateNotFuture(body.date);
            return tx.cheque.update({ where: { id }, data: { status: 'DEPOSITED', bankLedgerId: bank.id, depositDate: date } });
        });
    }

    /**
     * Cheque cleared. Received: Dr Bank / Cr Cheques in Hand (now real money in the bank).
     * Issued: the bank was already credited, so only the cleared date is recorded (for reconciliation).
     */
    async clear(tenantIdArg: string | undefined, userId: string | undefined, id: string, body: { bankLedgerId?: string; date?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        return this.settlements.runTx(async (tx) => {
            const cheque = await this.load(tx, tenantId, id);
            const date = this.dateNotFuture(body.date);

            if (cheque.direction === 'ISSUED') {
                if (cheque.status !== 'ISSUED') throw new BadRequestException('Only issued cheques can be marked cleared');
                // Bank reconciliation: the payment's bank entry appeared in the statement on this date
                if (cheque.voucherId && cheque.bankLedgerId) {
                    await tx.voucherLine.updateMany({ where: { tenantId, voucherId: cheque.voucherId, ledgerId: cheque.bankLedgerId }, data: { bankDate: date } });
                }
                return tx.cheque.update({ where: { id }, data: { status: 'CLEARED', clearedDate: date } });
            }

            if (!['IN_HAND', 'DEPOSITED'].includes(cheque.status)) throw new BadRequestException('This cheque cannot be cleared');
            const bank = await this.bank(tx, tenantId, body.bankLedgerId ?? cheque.bankLedgerId ?? undefined);
            const receipt = cheque.voucherId ? await tx.voucher.findFirst({ where: { id: cheque.voucherId, tenantId } }) : null;
            if (receipt && date < receipt.date) throw new BadRequestException('The cleared date cannot be before the receipt date');
            const cih = await tx.ledger.findFirst({ where: { tenantId, systemKey: 'CHEQUES_IN_HAND' } });
            if (!cih) throw new BadRequestException('Cheques in Hand ledger is missing');

            const voucher = await this.vouchers.postSystemVoucher(tx, tenantId, {
                type: 'CONTRA',
                date,
                sourceType: 'CHEQUE_CLEAR',
                sourceId: cheque.id,
                reference: cheque.chequeNumber,
                narration: `Cheque no. ${cheque.chequeNumber} from ${cheque.partyLedger.name} cleared`,
                userId,
                lines: [{ ledgerId: bank.id, debit: cheque.amount }, { ledgerId: cih.id, credit: cheque.amount }],
            });
            // Bank reconciliation: a cleared cheque is in the bank statement on its cleared date
            await tx.voucherLine.updateMany({ where: { tenantId, voucherId: voucher.id, ledgerId: bank.id }, data: { bankDate: date } });
            return tx.cheque.update({
                where: { id },
                data: { status: 'CLEARED', bankLedgerId: bank.id, clearedDate: date, clearVoucherId: voucher.id, depositDate: cheque.depositDate ?? date },
            });
        });
    }

    /**
     * Cheque bounced / dishonoured. Its receipt (and bank entry, if it had cleared) is reversed on the
     * bounce date, so the customer owes the amount again and the bills reopen. Issued: the payment is reversed.
     */
    async bounce(tenantIdArg: string | undefined, userId: string | undefined, id: string, body: { date?: string; reason?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const reason = cleanText(body.reason, 300);
        if (!reason) throw new BadRequestException('Enter the bounce reason (e.g. insufficient funds)');
        return this.settlements.runTx(async (tx) => {
            const cheque = await this.load(tx, tenantId, id);
            if (!['IN_HAND', 'DEPOSITED', 'ISSUED', 'CLEARED'].includes(cheque.status)) throw new BadRequestException('This cheque cannot be marked bounced');
            const date = this.dateNotFuture(body.date);
            const why = `Cheque no. ${cheque.chequeNumber} bounced: ${reason}`;

            if (cheque.clearVoucherId) await this.vouchers.reverseBySource(tx, tenantId, 'CHEQUE_CLEAR', cheque.id, why, userId, date);
            if (cheque.settlementSourceId) {
                const reversal = await this.vouchers.reverseBySource(tx, tenantId, 'SETTLEMENT', cheque.settlementSourceId, why, userId, date);
                if (!reversal) throw new BadRequestException('The receipt / payment for this cheque was already cancelled');
            }
            return tx.cheque.update({ where: { id }, data: { status: 'BOUNCED', bouncedDate: date, bounceReason: reason } });
        });
    }

    /** Cancel a post-dated cheque that was never accepted (nothing was posted). */
    async cancelPdc(tenantIdArg: string | undefined, id: string, body: { reason?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        return this.settlements.runTx(async (tx) => {
            const cheque = await this.load(tx, tenantId, id);
            if (cheque.status !== 'PDC') throw new BadRequestException('Only post-dated cheques can be cancelled here. Use Receipts & Payments, or mark the cheque bounced.');
            return tx.cheque.update({ where: { id }, data: { status: 'CANCELLED', bounceReason: cleanText(body.reason, 300) } });
        });
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    private async load(tx: Tx, tenantId: string, id: string) {
        const cheque = await tx.cheque.findFirst({ where: { id, tenantId }, include: { partyLedger: { select: { name: true } } } });
        if (!cheque) throw new NotFoundException('Cheque not found');
        return cheque;
    }

    private async bank(tx: Tx, tenantId: string, bankLedgerId?: string) {
        if (!bankLedgerId) throw new BadRequestException('Choose the bank account');
        const bank = await tx.ledger.findFirst({ where: { id: bankLedgerId, tenantId, kind: 'BANK', isActive: true } });
        if (!bank) throw new BadRequestException('Choose an active bank ledger');
        return bank;
    }

    private dateNotFuture(value?: string): Date {
        const date = value ? parseYmd(value, 'Date') : indiaDay(new Date());
        if (date > indiaDay(new Date())) throw new BadRequestException('The date cannot be in the future');
        return date;
    }

    private pendingAllocations(raw: Prisma.JsonValue | null): AllocationInput[] {
        if (!Array.isArray(raw)) return [];
        return raw
            .filter((a): a is Prisma.JsonObject => typeof a === 'object' && a !== null && !Array.isArray(a))
            .map((a) => ({ billType: String(a.billType), billId: String(a.billId), amount: String(a.amount) }));
    }
}
