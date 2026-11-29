import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DepreciationMethod, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, cleanText, indiaDay, parseMoney, parseYmd, requireTenant, ymd } from '../common/accounting.utils';
import { ListQueryInput, matches, parseListQuery, sortAndPage } from '../common/list-query';
import { VouchersService } from '../vouchers/vouchers.service';

const ASSET_SORTS = ['name', 'ledger', 'purchaseDate', 'cost', 'accumulated', 'writtenDownValue'] as const;

type Tx = Prisma.TransactionClient;
type D = Prisma.Decimal;
const DAY = 86400000;

function fyDates(code: string) {
    if (!/^\d{4}$/.test(code)) throw new BadRequestException('Invalid financial year');
    const y = 2000 + Number(code.slice(0, 2));
    if (Number(code.slice(2)) !== (y + 1) % 100) throw new BadRequestException('Invalid financial year');
    return { start: new Date(Date.UTC(y, 3, 1)), end: new Date(Date.UTC(y + 1, 2, 31)) };
}

function fyCodeOf(date: Date) {
    const y = date.getUTCMonth() + 1 >= 4 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
    return `${String(y).slice(-2)}${String(y + 1).slice(-2)}`;
}

export interface AssetInput {
    name?: string;
    assetLedgerId?: string;
    purchaseDate?: string;
    cost?: string | number;
    salvageValue?: string | number;
    method?: string;
    ratePercent?: string | number;
    openingAccumulated?: string | number;
    location?: string;
    notes?: string;
    paidFromLedgerId?: string;
}

/**
 * Fixed asset register and depreciation.
 *  SLM: (cost − salvage) × rate each year.   WDV: remaining value × rate each year.
 *  In the year of purchase / disposal it is time-proportionate (days held ÷ days in the year),
 *  and an asset is never depreciated below its salvage value.
 * Posting a year's depreciation creates one Depreciation voucher: Dr Depreciation / Cr Accumulated Depreciation.
 */
@Injectable()
export class FixedAssetsService {
    private readonly logger = new Logger(FixedAssetsService.name);

    constructor(
        private prisma: PrismaService,
        private vouchers: VouchersService,
    ) { }

    // ── Register ─────────────────────────────────────────────────────────

    async register(tenantIdArg: string | undefined, q: ListQueryInput & { includeDisposed?: boolean }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, ASSET_SORTS, 'purchaseDate', 'asc');
        const assets = await this.prisma.fixedAsset.findMany({
            where: { tenantId, ...(q.includeDisposed ? {} : { status: 'ACTIVE' }) },
            include: { depreciations: { select: { fyCode: true, amount: true } } },
            orderBy: [{ purchaseDate: 'asc' }, { name: 'asc' }],
        });
        const ledgers = await this.prisma.ledger.findMany({
            where: { tenantId, id: { in: [...new Set(assets.map((a) => a.assetLedgerId))] } },
            select: { id: true, name: true },
        });
        let totalCost = ZERO, totalAcc = ZERO;
        const all = assets.filter((a) => matches(lq.search, a.name, a.location, a.notes, ledgers.find((l) => l.id === a.assetLedgerId)?.name)).map((a) => {
            const charged = a.depreciations.reduce((t, d) => t.plus(d.amount), ZERO);
            const accumulated = a.openingAccumulated.plus(charged);
            totalCost = totalCost.plus(a.cost);
            totalAcc = totalAcc.plus(accumulated);
            return {
                id: a.id, name: a.name, ledgerId: a.assetLedgerId, ledgerName: ledgers.find((l) => l.id === a.assetLedgerId)?.name ?? '—',
                purchaseDate: ymd(a.purchaseDate), cost: a.cost.toFixed(2), salvageValue: a.salvageValue.toFixed(2),
                method: a.method, ratePercent: a.ratePercent.toFixed(2), openingAccumulated: a.openingAccumulated.toFixed(2),
                accumulated: accumulated.toFixed(2), writtenDownValue: a.cost.minus(accumulated).toFixed(2),
                location: a.location, notes: a.notes, status: a.status,
                disposedDate: a.disposedDate ? ymd(a.disposedDate) : null, disposalNote: a.disposalNote,
                purchaseVoucherId: a.purchaseVoucherId,
                yearsCharged: a.depreciations.map((d) => d.fyCode).sort(),
            };
        });
        const { items, ...meta } = sortAndPage(all, lq, {
            name: (a) => a.name,
            ledger: (a) => a.ledgerName,
            purchaseDate: (a) => a.purchaseDate,
            cost: (a) => Number(a.cost),
            accumulated: (a) => Number(a.accumulated),
            writtenDownValue: (a) => Number(a.writtenDownValue),
        });
        return {
            items,
            ...meta,
            totals: { cost: totalCost.toFixed(2), accumulated: totalAcc.toFixed(2), writtenDownValue: totalCost.minus(totalAcc).toFixed(2) },
        };
    }

    private async validateAssetLedger(db: Tx | PrismaService, tenantId: string, ledgerId?: string) {
        if (!ledgerId) throw new BadRequestException('Choose the asset ledger (e.g. Vehicles, Furniture and Fixtures)');
        const ledger = await db.ledger.findFirst({ where: { id: ledgerId, tenantId, isActive: true }, select: { id: true, systemKey: true, groupId: true } });
        if (!ledger || ledger.systemKey === 'ACCUMULATED_DEPRECIATION') throw new BadRequestException('Choose an active fixed asset ledger');
        let groupId: string | null = ledger.groupId;
        for (let i = 0; groupId && i < 50; i++) {
            const g: { systemKey: string | null; parentId: string | null } | null = await db.accountGroup.findFirst({ where: { id: groupId, tenantId }, select: { systemKey: true, parentId: true } });
            if (g?.systemKey === 'FIXED_ASSETS') return ledger;
            groupId = g?.parentId ?? null;
        }
        throw new BadRequestException('The asset ledger must be under the Fixed Assets group');
    }

    private parseCommon(body: AssetInput) {
        const ratePercent = parseMoney(body.ratePercent, 'Depreciation rate');
        if (ratePercent.greaterThan(100)) throw new BadRequestException('Depreciation rate cannot be more than 100%');
        const method = body.method === 'SLM' ? DepreciationMethod.SLM : body.method === 'WDV' || body.method === undefined ? DepreciationMethod.WDV : null;
        if (!method) throw new BadRequestException('Method must be SLM (straight line) or WDV (written down value)');
        return { ratePercent, method };
    }

    async create(tenantIdArg: string | undefined, userId: string | undefined, body: AssetInput) {
        const tenantId = requireTenant(tenantIdArg);
        const name = cleanText(body.name, 150);
        if (!name) throw new BadRequestException('Enter the asset name');
        const purchaseDate = parseYmd(body.purchaseDate, 'Purchase date');
        if (purchaseDate > indiaDay(new Date())) throw new BadRequestException('Purchase date cannot be in the future');
        const cost = parseMoney(body.cost, 'Cost');
        if (cost.isZero()) throw new BadRequestException('Enter the cost');
        const salvageValue = parseMoney(body.salvageValue, 'Salvage value');
        const openingAccumulated = parseMoney(body.openingAccumulated, 'Depreciation already charged');
        if (salvageValue.greaterThan(cost)) throw new BadRequestException('Salvage value cannot be more than the cost');
        if (openingAccumulated.greaterThan(cost.minus(salvageValue))) throw new BadRequestException('Depreciation already charged cannot be more than cost less salvage value');
        const { ratePercent, method } = this.parseCommon(body);
        const ledger = await this.validateAssetLedger(this.prisma, tenantId, body.assetLedgerId);

        const settings = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        if (body.paidFromLedgerId && settings?.booksStartDate && purchaseDate < settings.booksStartDate) {
            throw new BadRequestException('An asset bought before the books start date is already in the opening balance — leave "Paid from" empty.');
        }

        return this.run(async (tx) => {
            let purchaseVoucherId: string | null = null;
            if (body.paidFromLedgerId) {
                const from = await tx.ledger.findFirst({ where: { id: body.paidFromLedgerId, tenantId, isActive: true } });
                if (!from || !(from.kind === 'CASH' || from.kind === 'BANK' || from.kind === 'SUPPLIER' || from.kind === 'GENERAL')) {
                    throw new BadRequestException('Choose the cash / bank account or supplier the asset was bought from');
                }
                const v = await this.vouchers.postSystemVoucher(tx, tenantId, {
                    type: 'FIXED_ASSET', date: purchaseDate, sourceType: 'ASSET_PURCHASE', sourceId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    narration: `Purchase of fixed asset: ${name}`, userId,
                    lines: [{ ledgerId: ledger.id, debit: cost }, { ledgerId: from.id, credit: cost }],
                });
                purchaseVoucherId = v.id;
            }
            return tx.fixedAsset.create({
                data: {
                    tenantId, name, assetLedgerId: ledger.id, purchaseDate, cost, salvageValue, method, ratePercent, openingAccumulated,
                    location: cleanText(body.location, 100), notes: cleanText(body.notes, 500), purchaseVoucherId, createdById: userId ?? null,
                },
            });
        });
    }

    async update(tenantIdArg: string | undefined, id: string, body: AssetInput) {
        const tenantId = requireTenant(tenantIdArg);
        const asset = await this.prisma.fixedAsset.findFirst({ where: { id, tenantId }, include: { _count: { select: { depreciations: true } } } });
        if (!asset) throw new NotFoundException('Asset not found');
        const data: Prisma.FixedAssetUpdateInput = {};
        if (body.name !== undefined) {
            const name = cleanText(body.name, 150);
            if (!name) throw new BadRequestException('Enter the asset name');
            data.name = name;
        }
        if (body.location !== undefined) data.location = cleanText(body.location, 100);
        if (body.notes !== undefined) data.notes = cleanText(body.notes, 500);
        const changesBasis = body.ratePercent !== undefined || body.method !== undefined || body.salvageValue !== undefined;
        if (changesBasis) {
            if (asset._count.depreciations > 0) throw new BadRequestException('Depreciation has already been posted for this asset, so its rate, method and salvage value are fixed.');
            const { ratePercent, method } = this.parseCommon({ ratePercent: body.ratePercent ?? asset.ratePercent.toString(), method: body.method ?? asset.method });
            const salvageValue = body.salvageValue !== undefined ? parseMoney(body.salvageValue, 'Salvage value') : asset.salvageValue;
            if (salvageValue.greaterThan(asset.cost)) throw new BadRequestException('Salvage value cannot be more than the cost');
            Object.assign(data, { ratePercent, method, salvageValue });
        }
        return this.prisma.fixedAsset.update({ where: { id }, data });
    }

    /** Marks an asset sold / scrapped. Record any sale amount and profit/loss with a Journal voucher. */
    async dispose(tenantIdArg: string | undefined, id: string, body: { date?: string; note?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const asset = await this.prisma.fixedAsset.findFirst({ where: { id, tenantId } });
        if (!asset) throw new NotFoundException('Asset not found');
        if (asset.status === 'DISPOSED') throw new BadRequestException('This asset is already disposed');
        const date = parseYmd(body.date, 'Disposal date');
        if (date < asset.purchaseDate) throw new BadRequestException('Disposal date cannot be before the purchase date');
        if (date > indiaDay(new Date())) throw new BadRequestException('Disposal date cannot be in the future');
        return this.prisma.fixedAsset.update({ where: { id }, data: { status: 'DISPOSED', disposedDate: date, disposalNote: cleanText(body.note, 300) } });
    }

    // ── Depreciation ─────────────────────────────────────────────────────

    /** Depreciation for one financial year — the posted figures if already posted, else worked out. */
    async schedule(tenantIdArg: string | undefined, fyCodeRaw?: string, client?: Tx) {
        const tenantId = requireTenant(tenantIdArg);
        const db = client ?? this.prisma;
        const code = fyCodeRaw ?? fyCodeOf(indiaDay(new Date()));
        const { start, end } = fyDates(code);
        const fyDays = Math.round((end.getTime() - start.getTime()) / DAY) + 1;

        const [assets, voucher] = await Promise.all([
            db.fixedAsset.findMany({
                where: { tenantId, purchaseDate: { lte: end }, OR: [{ disposedDate: null }, { disposedDate: { gte: start } }] },
                include: { depreciations: { select: { fyCode: true, amount: true } } },
                orderBy: [{ purchaseDate: 'asc' }, { name: 'asc' }],
            }),
            db.voucher.findFirst({ where: { tenantId, sourceKey: `DEPRECIATION:${code}` }, select: { id: true, number: true } }),
        ]);

        let total = ZERO;
        const rows = assets.map((a) => {
            const prior = a.depreciations.filter((d) => d.fyCode < code).reduce((t, d) => t.plus(d.amount), ZERO);
            const openingWdv = a.cost.minus(a.openingAccumulated).minus(prior);
            const posted = a.depreciations.find((d) => d.fyCode === code);
            let amount: D;
            let days = 0;
            if (posted) amount = posted.amount;
            else {
                const from = a.purchaseDate > start ? a.purchaseDate : start;
                const to = a.disposedDate && a.disposedDate < end ? a.disposedDate : end;
                days = to >= from ? Math.round((to.getTime() - from.getTime()) / DAY) + 1 : 0;
                const base = a.method === 'SLM' ? a.cost.minus(a.salvageValue) : openingWdv;
                const annual = base.times(a.ratePercent).dividedBy(100);
                const room = Prisma.Decimal.max(ZERO, openingWdv.minus(a.salvageValue));
                amount = Prisma.Decimal.min(annual.times(days).dividedBy(fyDays), room).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
            }
            total = total.plus(amount);
            return {
                assetId: a.id, name: a.name, ledgerId: a.assetLedgerId, method: a.method, ratePercent: a.ratePercent.toFixed(2),
                purchaseDate: ymd(a.purchaseDate), daysHeld: posted ? null : days,
                openingWdv: openingWdv.toFixed(2), depreciation: amount.toFixed(2), closingWdv: openingWdv.minus(amount).toFixed(2),
                posted: Boolean(posted),
            };
        });

        return {
            fy: code, from: ymd(start), to: ymd(end),
            posted: Boolean(voucher), voucherId: voucher?.id ?? null, voucherNumber: voucher?.number ?? null,
            total: total.toFixed(2), rows,
            note: 'Time-proportionate: in the year of purchase or disposal, depreciation is for the days held. Check rates with your accountant (Companies Act / Income Tax rates differ).',
        };
    }

    /** Posts the year's depreciation, dated 31 March: Dr Depreciation / Cr Accumulated Depreciation. */
    async postDepreciation(tenantIdArg: string | undefined, userId: string | undefined, fyCodeRaw?: string) {
        const tenantId = requireTenant(tenantIdArg);
        const code = fyCodeRaw ?? '';
        const { end } = fyDates(code);
        if (end > indiaDay(new Date())) throw new BadRequestException(`Depreciation for this year is posted on ${ymd(end)}, after the year ends.`);

        return this.run(async (tx) => {
            const sched = await this.schedule(tenantId, code, tx);
            if (sched.posted) throw new BadRequestException('Depreciation for this year is already posted');
            const rows = sched.rows.filter((r) => Number(r.depreciation) > 0);
            if (!rows.length) throw new BadRequestException('There is no depreciation to post for this year');
            const [dep, acc] = await Promise.all([
                tx.ledger.findFirst({ where: { tenantId, systemKey: 'DEPRECIATION' } }),
                tx.ledger.findFirst({ where: { tenantId, systemKey: 'ACCUMULATED_DEPRECIATION' } }),
            ]);
            if (!dep || !acc) throw new BadRequestException('Depreciation ledgers are missing. Open Accounting once to finish setup.');

            const total = rows.reduce((t, r) => t.plus(r.depreciation), ZERO);
            const voucher = await this.vouchers.postSystemVoucher(tx, tenantId, {
                type: 'DEPRECIATION', date: end, sourceType: 'DEPRECIATION', sourceId: code, reference: `FY ${code}`,
                narration: `Depreciation on fixed assets for FY ${code} (${rows.length} asset${rows.length === 1 ? '' : 's'})`, userId,
                lines: [
                    { ledgerId: dep.id, debit: total },
                    ...rows.map((r) => ({ ledgerId: acc.id, credit: new Prisma.Decimal(r.depreciation), narration: r.name })),
                ],
            });
            await tx.assetDepreciation.createMany({
                data: rows.map((r) => ({ tenantId, assetId: r.assetId, fyCode: code, amount: new Prisma.Decimal(r.depreciation), voucherId: voucher.id })),
            });
            return { fy: code, voucherId: voucher.id, number: voucher.number, total: total.toFixed(2), assets: rows.length };
        });
    }

    /** Reverses a year's depreciation voucher (kept on record) so it can be recalculated. */
    async undoDepreciation(tenantIdArg: string | undefined, userId: string | undefined, fyCodeRaw: string | undefined, reasonRaw: unknown) {
        const tenantId = requireTenant(tenantIdArg);
        const code = fyCodeRaw ?? '';
        fyDates(code);
        const reason = cleanText(reasonRaw, 300);
        if (!reason) throw new BadRequestException('Enter a reason');
        return this.run(async (tx) => {
            const reversal = await this.vouchers.reverseBySource(tx, tenantId, 'DEPRECIATION', code, `Depreciation FY ${code} reversed: ${reason}`, userId);
            if (!reversal) throw new BadRequestException('No depreciation is posted for this year');
            await tx.assetDepreciation.deleteMany({ where: { tenantId, fyCode: code } });
            return { fy: code, reversed: true };
        });
    }

    private async run<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
        try {
            return await this.prisma.$transaction(fn, { timeout: 30000 });
        } catch (error) {
            if (error instanceof BadRequestException || error instanceof NotFoundException) throw error;
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new BadRequestException('This has already been posted. Refresh the page.');
            }
            this.logger.error('Fixed asset operation failed', error as Error);
            throw new BadRequestException('Could not save. Nothing was changed. Please try again.');
        }
    }
}
