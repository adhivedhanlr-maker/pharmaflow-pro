import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, cleanText, indiaDay, parseMoney, parseYmd, requireTenant, ymd } from '../common/accounting.utils';
import { ListQueryInput, pageMeta, parseListQuery } from '../common/list-query';
import { AccountingSetupService } from '../setup/accounting-setup.service';
import { VouchersService } from '../vouchers/vouchers.service';

const SETTLEMENT_SORTS = ['date', 'number', 'type', 'amount'] as const;

type Tx = Prisma.TransactionClient;
type D = Prisma.Decimal;

export type SettlementDirection = 'RECEIPT' | 'PAYMENT';
export type SettlementMode = 'CASH' | 'BANK' | 'CHEQUE';
export type BillType = 'SALE' | 'PURCHASE' | 'OPENING';

export interface AllocationInput {
    billType?: string;
    billId?: string;
    amount?: string | number;
}

export interface SettlementInput {
    partyLedgerId?: string;
    date?: string;
    mode?: string;
    moneyLedgerId?: string;
    amount?: string | number;
    reference?: string;
    narration?: string;
    cheque?: { number?: string; date?: string; drawerBank?: string };
    allocations?: AllocationInput[];
}

export interface OutstandingBill {
    billType: BillType;
    billId: string;
    number: string;
    date: string;
    dueDate: string;
    daysOverdue: number;
    amount: string;
    returned: string;
    settled: string;
    due: string;
}

const r2 = (n: number | null | undefined): D => new Prisma.Decimal((n ?? 0).toFixed(2));
const addDays = (d: Date, days: number) => new Date(d.getTime() + days * 86400000);

/**
 * Receipts from customers and payments to suppliers, settled against their bills
 * (full, partial, several bills at once, or on account as an advance).
 */
@Injectable()
export class SettlementsService {
    private readonly logger = new Logger(SettlementsService.name);

    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
        private vouchers: VouchersService,
    ) { }

    // ── Outstanding bills ────────────────────────────────────────────────

    /**
     * Bills still open for a customer or supplier: credit invoices / purchase bills in the books,
     * plus the ledger opening balance, minus returns and earlier receipts/payments.
     */
    async outstanding(tenantIdArg: string | undefined, ledgerId: string, client?: Tx) {
        const tenantId = requireTenant(tenantIdArg);
        const db = client ?? this.prisma;
        if (!client) await this.setup.ensureSetup(tenantId);

        const ledger = await db.ledger.findFirst({
            where: { id: ledgerId, tenantId },
            select: { id: true, name: true, kind: true, customerId: true, supplierId: true, openingBalance: true, openingType: true, creditDays: true },
        });
        if (!ledger) throw new NotFoundException('Ledger not found');
        if (!ledger.customerId && !ledger.supplierId) throw new BadRequestException('Choose a customer or supplier ledger');
        const isCustomer = Boolean(ledger.customerId);
        const settings = await db.accountingSettings.findUnique({ where: { tenantId } });
        const creditDays = ledger.creditDays ?? 0;
        const today = indiaDay(new Date());

        const settledRows = await db.billAllocation.groupBy({
            by: ['billType', 'billId'],
            where: { tenantId, partyLedgerId: ledger.id, voucher: { status: 'POSTED' } },
            _sum: { amount: true },
        });
        const settledOf = (type: string, id: string) =>
            settledRows.find((r) => r.billType === type && r.billId === id)?._sum.amount ?? ZERO;

        const bills: OutstandingBill[] = [];
        const push = (b: { billType: BillType; billId: string; number: string; date: Date; dueDate: Date; amount: D; returned: D }) => {
            const settled = settledOf(b.billType, b.billId);
            const due = b.amount.minus(b.returned).minus(settled);
            const overdue = Math.floor((today.getTime() - b.dueDate.getTime()) / 86400000);
            bills.push({
                billType: b.billType, billId: b.billId, number: b.number,
                date: ymd(b.date), dueDate: ymd(b.dueDate), daysOverdue: Math.max(0, overdue),
                amount: b.amount.toFixed(2), returned: b.returned.toFixed(2), settled: settled.toFixed(2), due: due.toFixed(2),
            });
        };

        // Opening balance as a bill (customer Dr / supplier Cr)
        const openingSide = isCustomer ? 'DR' : 'CR';
        if (!ledger.openingBalance.isZero() && ledger.openingType === openingSide && settings?.booksStartDate) {
            push({
                billType: 'OPENING', billId: ledger.id, number: 'Opening balance',
                date: settings.booksStartDate, dueDate: settings.booksStartDate,
                amount: ledger.openingBalance, returned: ZERO,
            });
        }

        if (isCustomer) {
            const sales = await db.sale.findMany({
                where: { tenantId, customerId: ledger.customerId!, cancelledAt: null, paymentMethod: 'CREDIT' },
                select: { id: true, invoiceNumber: true, date: true, netAmount: true, returns: { select: { id: true, totalAmount: true } } },
            });
            const live = await this.liveKeys(db, tenantId, [
                ...sales.map((s) => `SALE:${s.id}`),
                ...sales.flatMap((s) => s.returns.map((r) => `SALE_RETURN:${r.id}`)),
            ]);
            for (const s of sales) {
                if (!live.has(`SALE:${s.id}`)) continue; // not in the books (before books start)
                const day = indiaDay(s.date);
                const returned = s.returns.filter((r) => live.has(`SALE_RETURN:${r.id}`)).reduce((t, r) => t.plus(r2(r.totalAmount)), ZERO);
                push({ billType: 'SALE', billId: s.id, number: s.invoiceNumber, date: day, dueDate: addDays(day, creditDays), amount: r2(s.netAmount), returned });
            }
        } else {
            const purchases = await db.purchase.findMany({
                where: { tenantId, supplierId: ledger.supplierId!, cancelledAt: null },
                select: { id: true, billNumber: true, date: true, invoiceDate: true, dueDate: true, netAmount: true, returns: { select: { id: true, totalAmount: true } } },
            });
            const live = await this.liveKeys(db, tenantId, [
                ...purchases.map((p) => `PURCHASE:${p.id}`),
                ...purchases.flatMap((p) => p.returns.map((r) => `PURCHASE_RETURN:${r.id}`)),
            ]);
            for (const p of purchases) {
                if (!live.has(`PURCHASE:${p.id}`)) continue;
                const day = indiaDay(p.invoiceDate ?? p.date);
                const returned = p.returns.filter((r) => live.has(`PURCHASE_RETURN:${r.id}`)).reduce((t, r) => t.plus(r2(r.totalAmount)), ZERO);
                push({
                    billType: 'PURCHASE', billId: p.id, number: p.billNumber, date: day,
                    dueDate: p.dueDate ? indiaDay(p.dueDate) : addDays(day, creditDays),
                    amount: r2(p.netAmount), returned,
                });
            }
        }

        const open = bills.filter((b) => new Prisma.Decimal(b.due).greaterThan(0)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        const totalDue = open.reduce((t, b) => t.plus(b.due), ZERO);

        // Ledger balance from the books (positive = they owe us for a customer / we owe them for a supplier)
        const sums = await db.voucherLine.aggregate({
            where: { tenantId, ledgerId: ledger.id, voucher: { postedAt: { not: null } } },
            _sum: { debit: true, credit: true },
        });
        const opening = ledger.openingType === 'DR' ? ledger.openingBalance : ledger.openingBalance.negated();
        const drBalance = opening.plus(sums._sum.debit ?? ZERO).minus(sums._sum.credit ?? ZERO);
        const balance = isCustomer ? drBalance : drBalance.negated();
        // Money received/paid but not matched to any bill (advance / on account)
        const onAccount = Prisma.Decimal.max(ZERO, totalDue.minus(balance));

        return {
            ledger: { id: ledger.id, name: ledger.name, kind: ledger.kind, creditDays: ledger.creditDays },
            balance: balance.toFixed(2),
            totalDue: totalDue.toFixed(2),
            onAccount: onAccount.toFixed(2),
            bills: open,
        };
    }

    private async liveKeys(db: Tx | PrismaService, tenantId: string, keys: string[]): Promise<Set<string>> {
        if (!keys.length) return new Set();
        const rows = await db.voucher.findMany({ where: { tenantId, sourceKey: { in: keys } }, select: { sourceKey: true } });
        return new Set(rows.map((r) => r.sourceKey!));
    }

    // ── Recording ────────────────────────────────────────────────────────

    /** Validates a receipt / payment form. Returns everything needed to post it. */
    async prepare(tx: Tx, tenantId: string, direction: SettlementDirection, body: SettlementInput) {
        if (!body.partyLedgerId) throw new BadRequestException(direction === 'RECEIPT' ? 'Choose the customer' : 'Choose the supplier');
        const party = await tx.ledger.findFirst({ where: { id: body.partyLedgerId, tenantId } });
        if (!party) throw new NotFoundException('Ledger not found');
        if (direction === 'RECEIPT' && !party.customerId) throw new BadRequestException('Receipts are recorded against customers. Use a Receipt voucher for other income.');
        if (direction === 'PAYMENT' && !party.supplierId) throw new BadRequestException('Payments are recorded against suppliers. Use a Payment voucher for expenses.');

        const date = parseYmd(body.date, 'Date');
        const today = indiaDay(new Date());
        if (date > today) throw new BadRequestException('The date cannot be in the future. For a post-dated cheque, enter today\'s date and the cheque date.');

        const amount = parseMoney(body.amount, 'Amount');
        if (amount.isZero()) throw new BadRequestException('Enter the amount');

        const mode = body.mode as SettlementMode;
        if (!['CASH', 'BANK', 'CHEQUE'].includes(mode)) throw new BadRequestException('Choose how the money was paid: Cash, Bank or Cheque');

        // Ledger the money goes into (receipt) or comes out of (payment)
        let moneyLedgerId: string;
        if (mode === 'CASH') {
            const cash = body.moneyLedgerId
                ? await tx.ledger.findFirst({ where: { id: body.moneyLedgerId, tenantId, kind: 'CASH', isActive: true } })
                : await tx.ledger.findFirst({ where: { tenantId, systemKey: 'CASH' } });
            if (!cash) throw new BadRequestException('Choose an active cash ledger');
            moneyLedgerId = cash.id;
        } else if (mode === 'BANK' || (mode === 'CHEQUE' && direction === 'PAYMENT')) {
            if (!body.moneyLedgerId) throw new BadRequestException('Choose the bank account');
            const bank = await tx.ledger.findFirst({ where: { id: body.moneyLedgerId, tenantId, kind: 'BANK', isActive: true } });
            if (!bank) throw new BadRequestException('Choose an active bank ledger');
            moneyLedgerId = bank.id;
        } else {
            // Received cheque: held in "Cheques in Hand" until it clears
            const cih = await tx.ledger.findFirst({ where: { tenantId, systemKey: 'CHEQUES_IN_HAND' } });
            if (!cih) throw new BadRequestException('Cheques in Hand ledger is missing. Open Accounting once to finish setup.');
            moneyLedgerId = cih.id;
        }

        let cheque: { number: string; date: Date; drawerBank: string | null; postDated: boolean } | null = null;
        if (mode === 'CHEQUE') {
            const number = cleanText(body.cheque?.number, 30);
            if (!number) throw new BadRequestException('Enter the cheque number');
            const chequeDate = parseYmd(body.cheque?.date, 'Cheque date');
            cheque = { number, date: chequeDate, drawerBank: cleanText(body.cheque?.drawerBank, 100), postDated: chequeDate > today };
        }

        const allocations = await this.validateAllocations(tx, tenantId, party.id, Boolean(party.customerId), amount, body.allocations);

        return {
            party, date, amount, mode, moneyLedgerId, cheque, allocations,
            reference: cleanText(body.reference, 100),
            narration: cleanText(body.narration, 500),
        };
    }

    /** Each allocation must be a real open bill of this party, not more than its due, and in total not more than the amount. */
    async validateAllocations(tx: Tx, tenantId: string, partyLedgerId: string, isCustomer: boolean, amount: D, raw: AllocationInput[] | undefined) {
        if (raw !== undefined && !Array.isArray(raw)) throw new BadRequestException('Invalid bill allocation');
        const list = (raw ?? []).filter((a) => a && a.amount !== undefined && a.amount !== '' && Number(a.amount) !== 0);
        if (!list.length) return [];

        const open = await this.outstanding(tenantId, partyLedgerId, tx);
        const allowed: BillType[] = isCustomer ? ['SALE', 'OPENING'] : ['PURCHASE', 'OPENING'];
        const seen = new Set<string>();
        let total = ZERO;
        const clean: { billType: BillType; billId: string; amount: D }[] = [];

        for (const a of list) {
            const billType = a.billType as BillType;
            if (!allowed.includes(billType) || !a.billId) throw new BadRequestException('Invalid bill allocation');
            const key = `${billType}:${a.billId}`;
            if (seen.has(key)) throw new BadRequestException('The same bill is listed twice');
            seen.add(key);
            const bill = open.bills.find((b) => b.billType === billType && b.billId === a.billId);
            if (!bill) throw new BadRequestException('A selected bill is already fully settled or does not belong to this party. Refresh and try again.');
            const value = parseMoney(a.amount, `Amount for ${bill.number}`);
            if (value.greaterThan(bill.due)) throw new BadRequestException(`Only ₹${bill.due} is due on ${bill.number}`);
            total = total.plus(value);
            clean.push({ billType, billId: a.billId, amount: value });
        }
        if (total.greaterThan(amount)) {
            throw new BadRequestException(`Bills allocated (₹${total.toFixed(2)}) are more than the amount (₹${amount.toFixed(2)}).`);
        }
        return clean;
    }

    /**
     * Posts the receipt (Dr Cash/Bank/Cheques in Hand, Cr Customer) or payment (Dr Supplier, Cr Cash/Bank)
     * and records which bills it settles. Returns the voucher.
     */
    async postSettlement(tx: Tx, tenantId: string, direction: SettlementDirection, p: Awaited<ReturnType<SettlementsService['prepare']>>, userId?: string, dateOverride?: Date) {
        const sourceId = randomUUID();
        const how = p.cheque ? `cheque no. ${p.cheque.number}${p.cheque.drawerBank ? ` (${p.cheque.drawerBank})` : ''}` : p.mode === 'CASH' ? 'cash' : 'bank';
        const lines = direction === 'RECEIPT'
            ? [{ ledgerId: p.moneyLedgerId, debit: p.amount }, { ledgerId: p.party.id, credit: p.amount }]
            : [{ ledgerId: p.party.id, debit: p.amount }, { ledgerId: p.moneyLedgerId, credit: p.amount }];

        const voucher = await this.vouchers.postSystemVoucher(tx, tenantId, {
            type: direction,
            date: dateOverride ?? p.date,
            sourceType: 'SETTLEMENT',
            sourceId,
            reference: p.reference ?? p.cheque?.number ?? undefined,
            narration: p.narration ?? `${direction === 'RECEIPT' ? 'Received from' : 'Paid to'} ${p.party.name} by ${how}`,
            userId,
            lines,
        });

        if (p.allocations.length) {
            await tx.billAllocation.createMany({
                data: p.allocations.map((a) => ({
                    tenantId, voucherId: voucher.id, partyLedgerId: p.party.id,
                    billType: a.billType, billId: a.billId, amount: a.amount,
                })),
            });
        }
        return { voucher, sourceId };
    }

    async record(tenantIdArg: string | undefined, userId: string | undefined, direction: SettlementDirection, body: SettlementInput) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);

        return this.runTx(async (tx) => {
            const p = await this.prepare(tx, tenantId, direction, body);

            // Post-dated cheque: register it only. Nothing goes into the books until it is accepted on/after its date.
            if (p.cheque?.postDated) {
                const cheque = await tx.cheque.create({
                    data: {
                        tenantId, direction: direction === 'RECEIPT' ? 'RECEIVED' : 'ISSUED', status: 'PDC',
                        chequeNumber: p.cheque.number, chequeDate: p.cheque.date, drawerBank: p.cheque.drawerBank,
                        partyLedgerId: p.party.id, amount: p.amount,
                        bankLedgerId: direction === 'PAYMENT' ? p.moneyLedgerId : null,
                        pendingAllocations: p.allocations.map((a) => ({ billType: a.billType, billId: a.billId, amount: a.amount.toFixed(2) })),
                        reference: p.reference, narration: p.narration, createdById: userId ?? null,
                    },
                });
                return { voucherId: null, chequeId: cheque.id, postDated: true };
            }

            const { voucher, sourceId } = await this.postSettlement(tx, tenantId, direction, p, userId);
            let chequeId: string | null = null;
            if (p.cheque) {
                const cheque = await tx.cheque.create({
                    data: {
                        tenantId, direction: direction === 'RECEIPT' ? 'RECEIVED' : 'ISSUED',
                        status: direction === 'RECEIPT' ? 'IN_HAND' : 'ISSUED',
                        chequeNumber: p.cheque.number, chequeDate: p.cheque.date, drawerBank: p.cheque.drawerBank,
                        partyLedgerId: p.party.id, amount: p.amount,
                        bankLedgerId: direction === 'PAYMENT' ? p.moneyLedgerId : null,
                        settlementSourceId: sourceId, voucherId: voucher.id,
                        reference: p.reference, narration: p.narration, createdById: userId ?? null,
                    },
                });
                chequeId = cheque.id;
            }
            return { voucherId: voucher.id, chequeId, postDated: false };
        });
    }

    /**
     * Cancels a receipt / payment: its voucher is reversed (bills reopen automatically) and any linked
     * cheque is marked cancelled. A cleared received cheque's bank entry is reversed too.
     */
    async cancel(tenantIdArg: string | undefined, userId: string | undefined, voucherId: string, reasonRaw: unknown) {
        const tenantId = requireTenant(tenantIdArg);
        const reason = cleanText(reasonRaw, 300);
        if (!reason) throw new BadRequestException('Enter a reason for cancelling');

        await this.runTx(async (tx) => {
            const voucher = await tx.voucher.findFirst({ where: { id: voucherId, tenantId } });
            if (!voucher || voucher.sourceType !== 'SETTLEMENT') throw new NotFoundException('Receipt / payment not found');
            if (voucher.status !== 'POSTED' || voucher.reversalOfId) throw new BadRequestException('This receipt / payment is already cancelled.');

            const cheque = await tx.cheque.findFirst({ where: { tenantId, voucherId: voucher.id } });
            if (cheque?.status === 'BOUNCED') throw new BadRequestException('This cheque has bounced and is already reversed.');
            if (cheque?.clearVoucherId) {
                await this.vouchers.reverseBySource(tx, tenantId, 'CHEQUE_CLEAR', cheque.id, `Receipt cancelled: ${reason}`, userId);
            }
            await this.vouchers.reverseBySource(tx, tenantId, 'SETTLEMENT', voucher.sourceId!, reason, userId);
            if (cheque) await tx.cheque.update({ where: { id: cheque.id }, data: { status: 'CANCELLED', bounceReason: reason } });
        });
        return { cancelled: true };
    }

    // ── Listing ──────────────────────────────────────────────────────────

    async list(tenantIdArg: string | undefined, q: ListQueryInput & { direction?: string; partyLedgerId?: string; from?: string; to?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, SETTLEMENT_SORTS, 'date', 'desc');
        const where: Prisma.VoucherWhereInput = { tenantId, sourceType: 'SETTLEMENT', reversalOfId: null };
        if (q.direction === 'RECEIPT' || q.direction === 'PAYMENT') where.type = q.direction;
        if (q.partyLedgerId) where.lines = { some: { ledgerId: q.partyLedgerId } };
        if (q.from || q.to) {
            where.date = { ...(q.from ? { gte: parseYmd(q.from, 'From date') } : {}), ...(q.to ? { lte: parseYmd(q.to, 'To date') } : {}) };
        }
        const search = lq.search;
        if (search) {
            where.OR = [
                { number: { contains: search, mode: 'insensitive' } },
                { reference: { contains: search, mode: 'insensitive' } },
                { narration: { contains: search, mode: 'insensitive' } },
                { lines: { some: { ledger: { name: { contains: search, mode: 'insensitive' } } } } },
            ];
        }
        const dir = lq.sortDir;
        const orderBy: Prisma.VoucherOrderByWithRelationInput[] = {
            date: [{ date: dir }, { createdAt: dir }],
            number: [{ number: dir }],
            type: [{ type: dir }, { date: 'desc' }],
            amount: [{ totalAmount: dir }, { date: 'desc' }],
        }[lq.sortBy] as Prisma.VoucherOrderByWithRelationInput[];

        const [rows, total] = await Promise.all([
            this.prisma.voucher.findMany({
                where, skip: lq.skip, take: lq.take, orderBy,
                select: {
                    id: true, type: true, number: true, date: true, status: true, totalAmount: true, reference: true, narration: true,
                    lines: { select: { debit: true, credit: true, ledger: { select: { id: true, name: true, kind: true, systemKey: true, customerId: true, supplierId: true } } } },
                    allocations: { select: { billType: true, billId: true, amount: true } },
                },
            }),
            this.prisma.voucher.count({ where }),
        ]);
        const cheques = await this.prisma.cheque.findMany({
            where: { tenantId, voucherId: { in: rows.map((r) => r.id) } },
            select: { voucherId: true, chequeNumber: true, status: true },
        });

        const items = rows.map((v) => {
            const party = v.lines.find((l) => l.ledger.customerId || l.ledger.supplierId)?.ledger;
            const money = v.lines.find((l) => !(l.ledger.customerId || l.ledger.supplierId))?.ledger;
            const cheque = cheques.find((c) => c.voucherId === v.id) ?? null;
            return {
                id: v.id, type: v.type, number: v.number, date: v.date, status: v.status,
                amount: v.totalAmount, reference: v.reference, narration: v.narration,
                party: party ? { id: party.id, name: party.name } : null,
                mode: cheque ? 'CHEQUE' : money?.kind === 'CASH' ? 'CASH' : 'BANK',
                account: money?.name ?? null,
                cheque,
                allocated: v.allocations.reduce((t, a) => t.plus(a.amount), ZERO).toFixed(2),
                billCount: v.allocations.length,
            };
        });
        return { items, ...pageMeta(lq, total) };
    }

    async runTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
        try {
            return await this.prisma.$transaction(fn, { timeout: 20000 });
        } catch (error) {
            if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new BadRequestException('This cheque number is already recorded for this party.');
            }
            this.logger.error('Settlement transaction failed', error as Error);
            throw new BadRequestException('Could not save. No changes were made. Please try again.');
        }
    }
}
