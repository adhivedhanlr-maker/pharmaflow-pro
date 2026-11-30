import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { LedgerKind, Prisma, VoucherStatus, VoucherType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ListQueryInput, pageMeta, parseListQuery } from '../common/list-query';
import { ZERO, cleanText, financialYearOf, parseMoney, parseYmd, requireTenant, ymd } from '../common/accounting.utils';

type Tx = Prisma.TransactionClient;

export const VOUCHER_PREFIX: Record<VoucherType, string> = {
    RECEIPT: 'RCT', PAYMENT: 'PMT', CONTRA: 'CTR', JOURNAL: 'JV',
    SALES: 'SV', PURCHASE: 'PV', SALES_RETURN: 'SRV', PURCHASE_RETURN: 'PRV',
    DEBIT_NOTE: 'DN', CREDIT_NOTE: 'CN', OPENING: 'OB', BANK_CHARGES: 'BC',
    EXPENSE: 'EXP', INCOME: 'INC', FIXED_ASSET: 'FA', DEPRECIATION: 'DEP',
    LOAN: 'LN', GST_ADJUSTMENT: 'GST', BAD_DEBT: 'BD',
};

/** Created only by the system from invoices / ledger masters — never typed in by hand. */
export const SYSTEM_ONLY_TYPES: VoucherType[] = ['SALES', 'PURCHASE', 'SALES_RETURN', 'PURCHASE_RETURN', 'OPENING'];

const MONEY_KINDS: LedgerKind[] = ['CASH', 'BANK'];
const VOUCHER_SORTS = ['date', 'number', 'type', 'amount', 'status'] as const;

/** Vouchers from invoices / purchases / returns. Those documents update Parties balances themselves. */
export const DOCUMENT_SOURCES = ['SALE', 'PURCHASE', 'SALE_RETURN', 'PURCHASE_RETURN'];

/** Vouchers owned by Receipts & Payments or the Cheque Register — cancelled only from there. */
export const MANAGED_SOURCES = ['SETTLEMENT', 'CHEQUE_CLEAR', 'YEAR_END', 'DEPRECIATION'];

export interface VoucherLineInput {
    ledgerId?: string;
    debit?: string | number;
    credit?: string | number;
    narration?: string;
}

export interface VoucherInput {
    type?: string;
    date?: string;
    narration?: string;
    reference?: string;
    lines?: VoucherLineInput[];
}

export interface SystemVoucherInput {
    type: VoucherType;
    date: Date;
    narration?: string;
    reference?: string;
    sourceType: string;
    sourceId: string;
    userId?: string;
    lines: { ledgerId: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal; narration?: string }[];
}

interface CleanLine {
    ledgerId: string;
    debit: Prisma.Decimal;
    credit: Prisma.Decimal;
    narration: string | null;
    sortOrder: number;
}

const parseVoucherDate = (value: unknown) => parseYmd(value, 'Voucher date');

/** The double-entry engine: validates, numbers, posts and reverses vouchers. */
@Injectable()
export class VouchersService {
    private readonly logger = new Logger(VouchersService.name);

    constructor(private prisma: PrismaService) { }

    private requireTenant(tenantId?: string): string {
        return requireTenant(tenantId);
    }

    // ── Validation ───────────────────────────────────────────────────────

    private parseType(value: unknown, manual: boolean): VoucherType {
        if (typeof value !== 'string' || !(Object.values(VoucherType) as string[]).includes(value)) {
            throw new BadRequestException('Choose a valid voucher type');
        }
        const type = value as VoucherType;
        if (manual && SYSTEM_ONLY_TYPES.includes(type)) {
            throw new BadRequestException(
                type === 'OPENING'
                    ? 'Opening balances are entered on each ledger in Ledger Masters.'
                    : 'Sales, purchase and return vouchers are created automatically from invoices. Use a Credit Note, Debit Note or Journal for other adjustments.',
            );
        }
        return type;
    }

    /** Checks the period rules: books must have started, and the date must not be in a locked period. */
    private async assertDateOpen(tx: Tx, tenantId: string, date: Date, action = 'post') {
        const settings = await tx.accountingSettings.findUnique({ where: { tenantId } });
        if (!settings?.booksStartDate) {
            throw new BadRequestException('Set the books start date in Accounting Settings before posting vouchers.');
        }
        if (date < settings.booksStartDate) {
            throw new BadRequestException(`Vouchers cannot be dated before the books start date (${ymd(settings.booksStartDate)}).`);
        }
        if (settings.lockedUntil && date <= settings.lockedUntil) {
            throw new BadRequestException(`The period up to ${ymd(settings.lockedUntil)} is locked. You cannot ${action} vouchers dated in it.`);
        }
    }

    /**
     * Validates lines and returns them cleaned up, with the voucher total.
     * Rules: ≥2 lines, each line is either a debit or a credit (not both), ledgers belong to the tenant,
     * and total debit equals total credit.
     */
    private async validateLines(tx: Tx, tenantId: string, type: VoucherType, raw: VoucherLineInput[] | undefined, opts: { allowInactive: boolean }) {
        if (!Array.isArray(raw) || raw.length < 2) throw new BadRequestException('A voucher needs at least one debit line and one credit line.');
        if (raw.length > 200) throw new BadRequestException('A voucher can have at most 200 lines.');

        const lines: CleanLine[] = raw.map((l, i) => {
            const row = i + 1;
            if (!l?.ledgerId || typeof l.ledgerId !== 'string') throw new BadRequestException(`Line ${row}: choose a ledger`);
            const debit = parseMoney(l.debit, `Line ${row} debit`);
            const credit = parseMoney(l.credit, `Line ${row} credit`);
            if (debit.isZero() === credit.isZero()) {
                throw new BadRequestException(`Line ${row}: enter either a debit or a credit amount (not both, not neither).`);
            }
            return { ledgerId: l.ledgerId, debit, credit, narration: cleanText(l.narration, 300), sortOrder: i };
        });

        const ledgerIds = [...new Set(lines.map((l) => l.ledgerId))];
        const ledgers = await tx.ledger.findMany({
            where: { tenantId, id: { in: ledgerIds } },
            select: { id: true, name: true, kind: true, systemKey: true, isActive: true, group: { select: { nature: true } } },
        });
        if (ledgers.length !== ledgerIds.length) throw new BadRequestException('One or more ledgers were not found.');
        const byId = new Map(ledgers.map((l) => [l.id, l]));
        if (!opts.allowInactive) {
            const inactive = ledgers.find((l) => !l.isActive);
            if (inactive) throw new BadRequestException(`Ledger "${inactive.name}" is inactive. Reactivate it or choose another.`);
        }

        const totalDebit = lines.reduce((s, l) => s.plus(l.debit), ZERO);
        const totalCredit = lines.reduce((s, l) => s.plus(l.credit), ZERO);
        if (!totalDebit.equals(totalCredit)) {
            throw new BadRequestException(
                `Debit (₹${totalDebit.toFixed(2)}) and credit (₹${totalCredit.toFixed(2)}) totals must be equal. Difference: ₹${totalDebit.minus(totalCredit).abs().toFixed(2)}.`,
            );
        }

        const debitLedgers = lines.filter((l) => !l.debit.isZero()).map((l) => byId.get(l.ledgerId)!);
        const creditLedgers = lines.filter((l) => !l.credit.isZero()).map((l) => byId.get(l.ledgerId)!);
        // Received cheques sit in "Cheques in Hand" until they clear, so it counts as money for receipts.
        const isMoney = (l: { kind: LedgerKind; systemKey: string | null }) => MONEY_KINDS.includes(l.kind) || l.systemKey === 'CHEQUES_IN_HAND';

        switch (type) {
            case 'RECEIPT':
                if (!debitLedgers.some(isMoney)) throw new BadRequestException('A Receipt must debit a Cash or Bank ledger (where the money came in).');
                break;
            case 'PAYMENT':
                if (!creditLedgers.some(isMoney)) throw new BadRequestException('A Payment must credit a Cash or Bank ledger (where the money went out from).');
                break;
            case 'CONTRA':
                if (![...debitLedgers, ...creditLedgers].every(isMoney)) {
                    throw new BadRequestException('A Contra voucher can only use Cash and Bank ledgers (deposits, withdrawals, transfers).');
                }
                break;
            case 'BANK_CHARGES':
                if (!creditLedgers.some((l) => l.kind === 'BANK')) throw new BadRequestException('Bank charges must credit a Bank ledger.');
                break;
            case 'EXPENSE':
                if (!debitLedgers.some((l) => l.group.nature === 'EXPENSE')) throw new BadRequestException('An Expense voucher must debit an expense ledger.');
                break;
            case 'INCOME':
                if (!creditLedgers.some((l) => l.group.nature === 'INCOME')) throw new BadRequestException('An Income voucher must credit an income ledger.');
                break;
        }

        return { lines, total: totalDebit };
    }

    private async nextNumber(tx: Tx, tenantId: string, type: VoucherType, date: Date): Promise<string> {
        const fy = financialYearOf(date);
        const seq = await tx.voucherSequence.upsert({
            where: { tenantId_financialYear_type: { tenantId, financialYear: fy, type } },
            update: { lastNumber: { increment: 1 } },
            create: { tenantId, financialYear: fy, type, lastNumber: 1 },
        });
        return `${VOUCHER_PREFIX[type]}/${fy}/${String(seq.lastNumber).padStart(5, '0')}`;
    }

    private async runTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
        try {
            return await this.prisma.$transaction(fn, { timeout: 20000 });
        } catch (error) {
            if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new BadRequestException('This entry has already been posted (duplicate voucher). Refresh and check the voucher list.');
            }
            this.logger.error('Voucher transaction failed', error as Error);
            throw new BadRequestException('The voucher could not be saved. No changes were made. Please try again.');
        }
    }

    // ── Manual vouchers ──────────────────────────────────────────────────

    /** Creates a manual voucher, either as a Draft (not in the books) or Posted straight away. */
    async create(tenantIdArg: string | undefined, userId: string | undefined, body: VoucherInput, post: boolean) {
        const tenantId = this.requireTenant(tenantIdArg);
        const type = this.parseType(body.type, true);
        const date = parseVoucherDate(body.date);

        const id = await this.runTx(async (tx) => {
            const { lines, total } = await this.validateLines(tx, tenantId, type, body.lines, { allowInactive: false });
            if (post) await this.assertDateOpen(tx, tenantId, date);
            const voucher = await tx.voucher.create({
                data: {
                    tenantId, type, date,
                    status: post ? 'POSTED' : 'DRAFT',
                    number: post ? await this.nextNumber(tx, tenantId, type, date) : null,
                    narration: cleanText(body.narration, 500),
                    reference: cleanText(body.reference, 100),
                    totalAmount: total,
                    createdById: userId ?? null,
                    ...(post ? { postedById: userId ?? null, postedAt: new Date() } : {}),
                    lines: { create: lines.map((l) => ({ ...l, tenantId })) },
                },
            });
            if (post) await this.syncPartyBalances(tx, tenantId, voucher.id);
            return voucher.id;
        });
        return this.get(tenantId, id);
    }

    /** Replaces a draft's contents. Posted vouchers can never be edited — cancel (reverse) them instead. */
    async updateDraft(tenantIdArg: string | undefined, id: string, body: VoucherInput) {
        const tenantId = this.requireTenant(tenantIdArg);
        await this.runTx(async (tx) => {
            const existing = await tx.voucher.findFirst({ where: { id, tenantId } });
            if (!existing) throw new NotFoundException('Voucher not found');
            if (existing.status !== 'DRAFT') {
                throw new BadRequestException('Only draft vouchers can be edited. To change a posted voucher, cancel it (a reversal is posted) and enter a new one.');
            }
            const type = this.parseType(body.type ?? existing.type, true);
            const date = body.date !== undefined ? parseVoucherDate(body.date) : existing.date;
            const { lines, total } = await this.validateLines(tx, tenantId, type, body.lines, { allowInactive: false });

            await tx.voucherLine.deleteMany({ where: { voucherId: id, tenantId } });
            await tx.voucher.update({
                where: { id },
                data: {
                    type, date, totalAmount: total,
                    ...(body.narration !== undefined ? { narration: cleanText(body.narration, 500) } : {}),
                    ...(body.reference !== undefined ? { reference: cleanText(body.reference, 100) } : {}),
                    lines: { create: lines.map((l) => ({ ...l, tenantId })) },
                },
            });
        });
        return this.get(tenantId, id);
    }

    /** Posts a draft into the books: re-validates, checks the period, assigns the voucher number. */
    async postDraft(tenantIdArg: string | undefined, userId: string | undefined, id: string) {
        const tenantId = this.requireTenant(tenantIdArg);
        await this.runTx(async (tx) => {
            const voucher = await tx.voucher.findFirst({ where: { id, tenantId }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
            if (!voucher) throw new NotFoundException('Voucher not found');
            if (voucher.status !== 'DRAFT') throw new BadRequestException('This voucher is not a draft.');

            await this.validateLines(tx, tenantId, voucher.type, voucher.lines.map((l) => ({
                ledgerId: l.ledgerId, debit: l.debit.toFixed(2), credit: l.credit.toFixed(2),
            })), { allowInactive: false });
            await this.assertDateOpen(tx, tenantId, voucher.date);

            // Guard against two people posting the same draft at once.
            const updated = await tx.voucher.updateMany({
                where: { id, tenantId, status: 'DRAFT' },
                data: {
                    status: 'POSTED',
                    number: await this.nextNumber(tx, tenantId, voucher.type, voucher.date),
                    postedById: userId ?? null,
                    postedAt: new Date(),
                },
            });
            if (updated.count !== 1) throw new BadRequestException('This voucher was just changed by someone else. Refresh and try again.');
            await this.syncPartyBalances(tx, tenantId, id);
        });
        return this.get(tenantId, id);
    }

    /**
     * Cancels a voucher. A draft is simply marked cancelled. A posted voucher is never deleted or edited:
     * a mirror-image reversal voucher is posted (same date unless given), and both stay visible.
     */
    async cancel(tenantIdArg: string | undefined, userId: string | undefined, id: string, reasonRaw: unknown, reversalDateRaw?: unknown) {
        const tenantId = this.requireTenant(tenantIdArg);
        const reason = cleanText(reasonRaw, 300);
        await this.runTx(async (tx) => {
            const voucher = await tx.voucher.findFirst({ where: { id, tenantId } });
            if (!voucher) throw new NotFoundException('Voucher not found');
            if (voucher.sourceType && SYSTEM_ONLY_TYPES.includes(voucher.type)) {
                throw new BadRequestException('This voucher was created from an invoice. Cancel or return the invoice instead, and its accounting entry will be reversed automatically.');
            }
            if (voucher.sourceType && MANAGED_SOURCES.includes(voucher.sourceType)) {
                throw new BadRequestException(voucher.sourceType === 'YEAR_END'
                    ? 'This is a year-end closing entry. Reopen the financial year from Year End to reverse it.'
                    : voucher.sourceType === 'DEPRECIATION'
                    ? 'This is the yearly depreciation entry. Undo it from Fixed Assets so the asset register stays correct.'
                    : 'This entry belongs to a receipt, payment or cheque. Cancel it from Receipts & Payments or the Cheque Register so the bills and cheque stay correct.');
            }
            await this.cancelInTx(tx, tenantId, voucher.id, { reason, userId, reversalDate: reversalDateRaw ? parseVoucherDate(reversalDateRaw) : undefined });
        });
        return this.get(tenantId, id);
    }

    private async cancelInTx(tx: Tx, tenantId: string, id: string, opts: { reason: string | null; userId?: string; reversalDate?: Date }) {
        const voucher = await tx.voucher.findFirst({ where: { id, tenantId }, include: { lines: { orderBy: { sortOrder: 'asc' } } } });
        if (!voucher) throw new NotFoundException('Voucher not found');
        if (voucher.status === 'CANCELLED') throw new BadRequestException('This voucher is already cancelled.');
        if (voucher.reversalOfId) throw new BadRequestException('A reversal voucher cannot itself be cancelled.');

        const cancelData = {
            status: 'CANCELLED' as VoucherStatus,
            sourceKey: null,
            cancelReason: opts.reason,
            cancelledById: opts.userId ?? null,
            cancelledAt: new Date(),
        };

        if (voucher.status === 'DRAFT') {
            await tx.voucher.update({ where: { id }, data: cancelData });
            return null;
        }

        if (!opts.reason) throw new BadRequestException('Enter a reason for cancelling this posted voucher.');
        const reversalDate = opts.reversalDate ?? voucher.date;
        if (reversalDate < voucher.date) throw new BadRequestException('The reversal cannot be dated before the original voucher.');
        await this.assertDateOpen(tx, tenantId, voucher.date, 'cancel');
        await this.assertDateOpen(tx, tenantId, reversalDate, 'post');

        const flipped = await tx.voucher.updateMany({ where: { id, tenantId, status: 'POSTED' }, data: cancelData });
        if (flipped.count !== 1) throw new BadRequestException('This voucher was just changed by someone else. Refresh and try again.');

        const reversal = await tx.voucher.create({
            data: {
                tenantId,
                type: voucher.type,
                date: reversalDate,
                status: 'POSTED',
                number: await this.nextNumber(tx, tenantId, voucher.type, reversalDate),
                narration: `Reversal of ${voucher.number}: ${opts.reason}`.slice(0, 500),
                reference: voucher.reference,
                totalAmount: voucher.totalAmount,
                sourceType: voucher.sourceType,
                sourceId: voucher.sourceId,
                reversalOfId: voucher.id,
                createdById: opts.userId ?? null,
                postedById: opts.userId ?? null,
                postedAt: new Date(),
                lines: {
                    create: voucher.lines.map((l) => ({
                        tenantId, ledgerId: l.ledgerId, debit: l.credit, credit: l.debit,
                        narration: l.narration, sortOrder: l.sortOrder,
                    })),
                },
            },
        });
        await this.syncPartyBalances(tx, tenantId, reversal.id);
        return reversal.id;
    }

    /**
     * Keeps the "balance" shown on the Parties page in step with accounting for receipts, payments,
     * journals and their reversals. Invoices, purchases and returns already adjust that balance themselves,
     * so their vouchers are skipped here. Customer: debit raises what they owe. Supplier: credit raises what we owe.
     */
    private async syncPartyBalances(tx: Tx, tenantId: string, voucherId: string) {
        const voucher = await tx.voucher.findFirst({
            where: { id: voucherId, tenantId },
            select: {
                sourceType: true,
                lines: { select: { debit: true, credit: true, ledger: { select: { customerId: true, supplierId: true } } } },
            },
        });
        if (!voucher || (voucher.sourceType && DOCUMENT_SOURCES.includes(voucher.sourceType))) return;

        const customers = new Map<string, Prisma.Decimal>();
        const suppliers = new Map<string, Prisma.Decimal>();
        for (const l of voucher.lines) {
            if (l.ledger.customerId) {
                customers.set(l.ledger.customerId, (customers.get(l.ledger.customerId) ?? ZERO).plus(l.debit).minus(l.credit));
            } else if (l.ledger.supplierId) {
                suppliers.set(l.ledger.supplierId, (suppliers.get(l.ledger.supplierId) ?? ZERO).plus(l.credit).minus(l.debit));
            }
        }
        for (const [id, delta] of customers) {
            if (!delta.isZero()) await tx.customer.updateMany({ where: { id, tenantId }, data: { currentBalance: { increment: delta.toNumber() } } });
        }
        for (const [id, delta] of suppliers) {
            if (!delta.isZero()) await tx.supplier.updateMany({ where: { id, tenantId }, data: { currentBalance: { increment: delta.toNumber() } } });
        }
    }

    // ── System vouchers (used by sales / purchase / return integration) ───

    /**
     * Posts a voucher generated from a business document inside the caller's transaction.
     * The unique sourceKey guarantees one live voucher per document — a second attempt fails.
     */
    async postSystemVoucher(tx: Tx, tenantId: string, input: SystemVoucherInput) {
        const raw: VoucherLineInput[] = input.lines
            .filter((l) => !(l.debit ?? ZERO).isZero() || !(l.credit ?? ZERO).isZero())
            .map((l) => ({ ledgerId: l.ledgerId, debit: (l.debit ?? ZERO).toFixed(2), credit: (l.credit ?? ZERO).toFixed(2), narration: l.narration }));
        const { lines, total } = await this.validateLines(tx, tenantId, input.type, raw, { allowInactive: true });
        await this.assertDateOpen(tx, tenantId, input.date);

        const voucher = await tx.voucher.create({
            data: {
                tenantId,
                type: input.type,
                date: input.date,
                status: 'POSTED',
                number: await this.nextNumber(tx, tenantId, input.type, input.date),
                narration: cleanText(input.narration, 500),
                reference: cleanText(input.reference, 100),
                totalAmount: total,
                sourceType: input.sourceType,
                sourceId: input.sourceId,
                sourceKey: `${input.sourceType}:${input.sourceId}`,
                createdById: input.userId ?? null,
                postedById: input.userId ?? null,
                postedAt: new Date(),
                lines: { create: lines.map((l) => ({ ...l, tenantId })) },
            },
        });
        await this.syncPartyBalances(tx, tenantId, voucher.id);
        return voucher;
    }

    /** Reverses the live voucher for a document (if any) inside the caller's transaction. */
    async reverseBySource(tx: Tx, tenantId: string, sourceType: string, sourceId: string, reason: string, userId?: string, reversalDate?: Date) {
        const live = await tx.voucher.findFirst({ where: { tenantId, sourceKey: `${sourceType}:${sourceId}` } });
        if (!live) return null;
        return this.cancelInTx(tx, tenantId, live.id, { reason, userId, reversalDate });
    }

    // ── Reading ──────────────────────────────────────────────────────────

    async list(tenantIdArg: string | undefined, q: ListQueryInput & { type?: string; status?: string; from?: string; to?: string }) {
        const tenantId = this.requireTenant(tenantIdArg);
        const lq = parseListQuery(q, VOUCHER_SORTS, 'date', 'desc');
        const where: Prisma.VoucherWhereInput = { tenantId };
        if (q.type && (Object.values(VoucherType) as string[]).includes(q.type)) where.type = q.type as VoucherType;
        if (q.status && (Object.values(VoucherStatus) as string[]).includes(q.status)) where.status = q.status as VoucherStatus;
        if (q.from || q.to) {
            where.date = {
                ...(q.from ? { gte: parseVoucherDate(q.from) } : {}),
                ...(q.to ? { lte: parseVoucherDate(q.to) } : {}),
            };
        }
        const search = lq.search;
        if (search) {
            where.OR = [
                { number: { contains: search, mode: 'insensitive' } },
                { narration: { contains: search, mode: 'insensitive' } },
                { reference: { contains: search, mode: 'insensitive' } },
                { lines: { some: { ledger: { name: { contains: search, mode: 'insensitive' } } } } },
            ];
        }
        const dir = lq.sortDir;
        const orderBy: Prisma.VoucherOrderByWithRelationInput[] = {
            date: [{ date: dir }, { createdAt: dir }],
            number: [{ number: { sort: dir, nulls: 'last' } }],
            type: [{ type: dir }, { date: 'desc' }],
            amount: [{ totalAmount: dir }, { date: 'desc' }],
            status: [{ status: dir }, { date: 'desc' }],
        }[lq.sortBy] as Prisma.VoucherOrderByWithRelationInput[];

        const [items, total] = await Promise.all([
            this.prisma.voucher.findMany({
                where, skip: lq.skip, take: lq.take, orderBy,
                select: {
                    id: true, type: true, number: true, date: true, status: true, narration: true, reference: true,
                    totalAmount: true, sourceType: true, reversalOfId: true,
                    reversedBy: { select: { id: true, number: true } },
                    lines: {
                        orderBy: { sortOrder: 'asc' },
                        take: 3,
                        select: { debit: true, credit: true, ledger: { select: { name: true } } },
                    },
                    _count: { select: { lines: true } },
                },
            }),
            this.prisma.voucher.count({ where }),
        ]);
        return { items, ...pageMeta(lq, total) };
    }

    async get(tenantIdArg: string | undefined, id: string) {
        const tenantId = this.requireTenant(tenantIdArg);
        const voucher = await this.prisma.voucher.findFirst({
            where: { id, tenantId },
            include: {
                lines: {
                    orderBy: { sortOrder: 'asc' },
                    include: { ledger: { select: { id: true, name: true, code: true, kind: true, isActive: true } } },
                },
                reversalOf: { select: { id: true, number: true } },
                reversedBy: { select: { id: true, number: true, date: true } },
            },
        });
        if (!voucher) throw new NotFoundException('Voucher not found');

        const userIds = [voucher.createdById, voucher.postedById, voucher.cancelledById].filter((x): x is string => Boolean(x));
        const users = userIds.length
            ? await this.prisma.user.findMany({ where: { id: { in: userIds }, tenantId }, select: { id: true, name: true } })
            : [];
        const nameOf = (uid: string | null) => users.find((u) => u.id === uid)?.name ?? null;
        return {
            ...voucher,
            createdByName: nameOf(voucher.createdById),
            postedByName: nameOf(voucher.postedById),
            cancelledByName: nameOf(voucher.cancelledById),
        };
    }
}
