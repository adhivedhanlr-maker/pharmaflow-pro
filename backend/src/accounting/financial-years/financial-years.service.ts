import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, cleanText, indiaDay, requireTenant, ymd } from '../common/accounting.utils';
import { StatementsService } from '../statements/statements.service';
import { VouchersService } from '../vouchers/vouchers.service';

type Tx = Prisma.TransactionClient;
type D = Prisma.Decimal;
const DAY = 86400000;

/** Financial year code → dates. "2627" = 1 Apr 2026 – 31 Mar 2027. */
function fyFromCode(code: string) {
    if (!/^\d{4}$/.test(code)) throw new BadRequestException('Invalid financial year');
    const start = 2000 + Number(code.slice(0, 2));
    if (Number(code.slice(2)) !== (start + 1) % 100) throw new BadRequestException('Invalid financial year');
    return { code, start: new Date(Date.UTC(start, 3, 1)), end: new Date(Date.UTC(start + 1, 2, 31)) };
}

function fyOf(date: Date) {
    const y = date.getUTCMonth() + 1 >= 4 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
    return fyFromCode(`${String(y).slice(-2)}${String(y + 1).slice(-2)}`);
}

const money = (d: D | null | undefined) => (d ?? ZERO).toFixed(2);

/**
 * Year-end closing (periodic stock method).
 * Closing posts ONE journal dated 31 March:
 *   • every income and expense ledger is brought to zero, the net going to Retained Earnings (the year's profit/loss);
 *   • the Stock ledger is moved from opening stock to the closing stock value (which becomes next year's opening stock).
 * The year is then locked. Ledger balances simply continue, so each closing balance is the next year's opening,
 * and unpaid bills carry forward on their own. Reopening reverses that journal (never deletes it) and unlocks the year.
 */
@Injectable()
export class FinancialYearsService {
    private readonly logger = new Logger(FinancialYearsService.name);

    constructor(
        private prisma: PrismaService,
        private statements: StatementsService,
        private vouchers: VouchersService,
    ) { }

    /** All years from the books start date up to the current year, with their status and closing checks. */
    async list(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);
        const settings = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        if (!settings?.booksStartDate) return { booksStartDate: null, lockedUntil: null, years: [] };

        const today = indiaDay(new Date());
        const stored = await this.prisma.financialYear.findMany({ where: { tenantId } });
        const years = [];
        for (let fy = fyOf(settings.booksStartDate); fy.start <= today; fy = fyOf(new Date(fy.end.getTime() + DAY))) {
            const row = stored.find((s) => s.code === fy.code);
            const effectiveStart = fy.start < settings.booksStartDate ? settings.booksStartDate : fy.start;
            const closed = row?.status === 'CLOSED';
            const checks = closed ? null : await this.checks(this.prisma, tenantId, fy, settings.booksStartDate);
            const preview = closed ? null : await this.statements.computeProfitAndLoss(tenantId, effectiveStart, fy.end > today ? today : fy.end);
            years.push({
                code: fy.code,
                label: `FY ${fy.start.getUTCFullYear()}-${String(fy.end.getUTCFullYear()).slice(-2)}`,
                startDate: ymd(effectiveStart),
                endDate: ymd(fy.end),
                status: row?.status ?? 'OPEN',
                netProfit: closed ? money(row?.netProfit) : preview?.summary.netProfit ?? '0.00',
                closingStock: closed ? money(row?.closingStock) : null,
                closingVoucherId: row?.closingVoucherId ?? null,
                closedAt: row?.closedAt ?? null,
                reopenedAt: row?.reopenedAt ?? null,
                reopenReason: row?.reopenReason ?? null,
                checks,
            });
        }
        return { booksStartDate: ymd(settings.booksStartDate), lockedUntil: settings.lockedUntil ? ymd(settings.lockedUntil) : null, years: years.reverse() };
    }

    /** What must be true before a year can be closed. */
    private async checks(db: Tx | PrismaService, tenantId: string, fy: ReturnType<typeof fyFromCode>, booksStart: Date) {
        const today = indiaDay(new Date());
        const [drafts, stock, prior] = await Promise.all([
            db.voucher.count({ where: { tenantId, status: 'DRAFT', date: { gte: fy.start, lte: fy.end } } }),
            db.closingStock.findUnique({ where: { tenantId_asOf: { tenantId, asOf: fy.end } } }),
            booksStart < fy.start
                ? db.financialYear.findUnique({ where: { tenantId_code: { tenantId, code: fyOf(new Date(fy.start.getTime() - DAY)).code } } })
                : Promise.resolve(null),
        ]);
        const priorNeeded = booksStart < fy.start;
        const items = [
            { key: 'yearEnded', ok: fy.end < today, label: fy.end < today ? 'The year has ended' : `The year ends on ${ymd(fy.end)}` },
            { key: 'priorClosed', ok: !priorNeeded || prior?.status === 'CLOSED', label: !priorNeeded ? 'First year of the books' : prior?.status === 'CLOSED' ? 'Previous year is closed' : 'Close the previous year first' },
            { key: 'noDrafts', ok: drafts === 0, label: drafts === 0 ? 'No draft vouchers in the year' : `${drafts} draft voucher(s) in the year — post or discard them` },
            { key: 'closingStock', ok: Boolean(stock), label: stock ? `Closing stock on ${ymd(fy.end)}: ₹${money(stock.value)}` : `Save the closing stock value for ${ymd(fy.end)} (Statements → Closing Stock)` },
        ];
        return { ready: items.every((i) => i.ok), items };
    }

    async close(tenantIdArg: string | undefined, userId: string | undefined, code: string) {
        const tenantId = requireTenant(tenantIdArg);
        const fy = fyFromCode(code);
        const settings = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        if (!settings?.booksStartDate) throw new BadRequestException('Set the books start date first');
        if (settings.booksStartDate > fy.end) throw new BadRequestException('This year is before the books start date');

        return this.run(async (tx) => {
            const existing = await tx.financialYear.findUnique({ where: { tenantId_code: { tenantId, code } } });
            if (existing?.status === 'CLOSED') throw new BadRequestException('This year is already closed');
            const checks = await this.checks(tx, tenantId, fy, settings.booksStartDate!);
            if (!checks.ready) throw new BadRequestException(`Cannot close yet: ${checks.items.filter((i) => !i.ok).map((i) => i.label).join('; ')}`);

            const closingStock = (await tx.closingStock.findUnique({ where: { tenantId_asOf: { tenantId, asOf: fy.end } } }))!.value;

            // Balances of every income/expense ledger and of the stock ledgers on 31 March
            const ledgers = await tx.ledger.findMany({
                where: { tenantId, OR: [{ group: { nature: { in: ['INCOME', 'EXPENSE'] } } }, { kind: 'STOCK' }] },
                select: { id: true, name: true, kind: true, systemKey: true, openingBalance: true, openingType: true, group: { select: { nature: true } } },
            });
            const sums = await tx.voucherLine.groupBy({
                by: ['ledgerId'],
                where: { tenantId, ledgerId: { in: ledgers.map((l) => l.id) }, voucher: { postedAt: { not: null }, date: { lte: fy.end } } },
                _sum: { debit: true, credit: true },
            });
            const balance = (l: (typeof ledgers)[number]) => {
                const s = sums.find((x) => x.ledgerId === l.id)?._sum;
                const opening = l.openingType === 'DR' ? l.openingBalance : l.openingBalance.negated();
                return opening.plus(s?.debit ?? ZERO).minus(s?.credit ?? ZERO);
            };

            const lines: { ledgerId: string; debit?: D; credit?: D; narration?: string }[] = [];
            for (const l of ledgers.filter((x) => x.group.nature === 'INCOME' || x.group.nature === 'EXPENSE')) {
                const b = balance(l);
                if (b.isZero()) continue;
                lines.push(b.isPositive() ? { ledgerId: l.id, credit: b } : { ledgerId: l.id, debit: b.abs() });
            }

            // Stock ledger: from its book value to the closing stock value
            const stockLedgers = ledgers.filter((l) => l.kind === 'STOCK');
            const mainStock = stockLedgers.find((l) => l.systemKey === 'STOCK') ?? stockLedgers[0];
            if (!mainStock) throw new BadRequestException('Stock ledger is missing. Open Accounting once to finish setup.');
            const stockBook = stockLedgers.reduce((t, l) => t.plus(balance(l)), ZERO);
            const stockChange = closingStock.minus(stockBook);
            if (!stockChange.isZero()) {
                lines.push(stockChange.isPositive()
                    ? { ledgerId: mainStock.id, debit: stockChange, narration: 'Closing stock carried forward' }
                    : { ledgerId: mainStock.id, credit: stockChange.abs(), narration: 'Closing stock carried forward' });
            }

            // The balancing figure is the year's profit (credit) or loss (debit) → Retained Earnings
            const dr = lines.reduce((t, l) => t.plus(l.debit ?? ZERO), ZERO);
            const cr = lines.reduce((t, l) => t.plus(l.credit ?? ZERO), ZERO);
            const netProfit = dr.minus(cr);
            const retained = await tx.ledger.findFirst({ where: { tenantId, systemKey: 'RETAINED_EARNINGS' } });
            if (!retained) throw new BadRequestException('Retained Earnings ledger is missing. Open Accounting once to finish setup.');
            if (!netProfit.isZero()) {
                lines.push(netProfit.isPositive()
                    ? { ledgerId: retained.id, credit: netProfit, narration: 'Net profit for the year' }
                    : { ledgerId: retained.id, debit: netProfit.abs(), narration: 'Net loss for the year' });
            }

            // The closing entry is dated 31 March, so make sure that day is open just for this posting
            const originalLock = settings.lockedUntil;
            if (originalLock && originalLock >= fy.end) {
                await tx.accountingSettings.update({ where: { tenantId }, data: { lockedUntil: new Date(fy.end.getTime() - DAY) } });
            }

            let voucherId: string | null = null;
            if (lines.length >= 2) {
                const voucher = await this.vouchers.postSystemVoucher(tx, tenantId, {
                    type: 'JOURNAL',
                    date: fy.end,
                    sourceType: 'YEAR_END',
                    sourceId: code,
                    reference: `FY ${code}`,
                    narration: `Year-end closing ${ymd(fy.start)} to ${ymd(fy.end)}: income & expenses transferred to Retained Earnings, closing stock carried forward`,
                    userId,
                    lines,
                });
                voucherId = voucher.id;
            }

            // Lock the year
            const lockTo = originalLock && originalLock > fy.end ? originalLock : fy.end;
            await tx.accountingSettings.update({ where: { tenantId }, data: { lockedUntil: lockTo } });

            const saved = await tx.financialYear.upsert({
                where: { tenantId_code: { tenantId, code } },
                update: { status: 'CLOSED', netProfit, closingStock, closingVoucherId: voucherId, closedAt: new Date(), closedById: userId ?? null },
                create: {
                    tenantId, code, startDate: fy.start, endDate: fy.end, status: 'CLOSED', netProfit, closingStock,
                    closingVoucherId: voucherId, closedAt: new Date(), closedById: userId ?? null,
                },
            });
            return { code: saved.code, status: saved.status, netProfit: money(netProfit), closingStock: money(closingStock), closingVoucherId: voucherId, lockedUntil: ymd(lockTo) };
        });
    }

    async reopen(tenantIdArg: string | undefined, userId: string | undefined, code: string, reasonRaw: unknown) {
        const tenantId = requireTenant(tenantIdArg);
        const reason = cleanText(reasonRaw, 300);
        if (!reason) throw new BadRequestException('Enter the reason for reopening the year');
        const fy = fyFromCode(code);

        return this.run(async (tx) => {
            const row = await tx.financialYear.findUnique({ where: { tenantId_code: { tenantId, code } } });
            if (!row || row.status !== 'CLOSED') throw new NotFoundException('This year is not closed');
            const later = await tx.financialYear.findFirst({ where: { tenantId, status: 'CLOSED', startDate: { gt: fy.end } } });
            if (later) throw new BadRequestException(`Reopen FY ${later.code} first — years are reopened latest first.`);

            // Unlock the year (lock stays on earlier years), then reverse the closing journal on 31 March
            const unlockTo = new Date(fy.start.getTime() - DAY);
            const settings = await tx.accountingSettings.findUnique({ where: { tenantId } });
            const newLock = settings?.booksStartDate && unlockTo < settings.booksStartDate ? null : unlockTo;
            await tx.accountingSettings.update({ where: { tenantId }, data: { lockedUntil: newLock } });
            if (row.closingVoucherId) {
                await this.vouchers.reverseBySource(tx, tenantId, 'YEAR_END', code, `Financial year ${code} reopened: ${reason}`, userId);
            }
            await tx.financialYear.update({
                where: { id: row.id },
                data: { status: 'OPEN', closingVoucherId: null, reopenedAt: new Date(), reopenedById: userId ?? null, reopenReason: reason },
            });
            return { code, status: 'OPEN', lockedUntil: newLock ? ymd(newLock) : null };
        });
    }

    private async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
        try {
            return await this.prisma.$transaction(fn, { timeout: 60000 });
        } catch (error) {
            if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
            this.logger.error('Financial year operation failed', error as Error);
            throw new BadRequestException('The operation could not be completed. Nothing was changed. Please try again.');
        }
    }
}
