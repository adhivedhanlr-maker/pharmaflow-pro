import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, indiaDay, parseYmd, requireTenant, ymd } from '../common/accounting.utils';
import { AccountingSetupService } from '../setup/accounting-setup.service';
import { VouchersService } from '../vouchers/vouchers.service';

type D = Prisma.Decimal;
const HEADS = ['IGST', 'CGST', 'SGST'] as const;
type Head = (typeof HEADS)[number];
const DAY = 86400000;

interface SetOff { credit: Head; liability: Head; amount: D }

/**
 * GST accounting from the books: output tax (collected on sales), input tax credit (paid on purchases),
 * returns and adjustments, and the set-off of credit against tax payable.
 * This reconciles the accounts — it does not file GST returns.
 */
@Injectable()
export class GstService {
    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
        private vouchers: VouchersService,
    ) { }

    private async gstLedgers(tenantId: string) {
        const keys = HEADS.flatMap((h) => [`OUTPUT_${h}`, `INPUT_${h}`]);
        const rows = await this.prisma.ledger.findMany({
            where: { tenantId, systemKey: { in: keys } },
            select: { id: true, name: true, systemKey: true, openingBalance: true, openingType: true },
        });
        const get = (key: string) => {
            const l = rows.find((r) => r.systemKey === key);
            if (!l) throw new BadRequestException('GST ledgers are missing. Open Accounting once to finish setup.');
            return l;
        };
        return { rows, get };
    }

    /** Dr-positive balance of a ledger up to and including a date. */
    private async balanceAt(tenantId: string, ledger: { id: string; openingBalance: D; openingType: 'DR' | 'CR' }, at: Date) {
        const s = await this.prisma.voucherLine.aggregate({
            where: { tenantId, ledgerId: ledger.id, voucher: { postedAt: { not: null }, date: { lte: at } } },
            _sum: { debit: true, credit: true },
        });
        const opening = ledger.openingType === 'DR' ? ledger.openingBalance : ledger.openingBalance.negated();
        return opening.plus(s._sum.debit ?? ZERO).minus(s._sum.credit ?? ZERO);
    }

    /**
     * Set-off order under GST law: IGST credit first against IGST, then CGST, then SGST;
     * CGST credit against CGST, then IGST; SGST credit against SGST, then IGST. CGST and SGST never cross.
     */
    private computeSetOff(credit: Record<Head, D>, liability: Record<Head, D>) {
        const c = { ...credit };
        const l = { ...liability };
        const steps: SetOff[] = [];
        const use = (from: Head, to: Head) => {
            const amount = Prisma.Decimal.min(c[from], l[to]);
            if (amount.greaterThan(0)) {
                steps.push({ credit: from, liability: to, amount });
                c[from] = c[from].minus(amount);
                l[to] = l[to].minus(amount);
            }
        };
        use('IGST', 'IGST'); use('IGST', 'CGST'); use('IGST', 'SGST');
        use('CGST', 'CGST'); use('CGST', 'IGST');
        use('SGST', 'SGST'); use('SGST', 'IGST');
        return { steps, cashPayable: l, creditCarriedForward: c };
    }

    async summary(tenantIdArg: string | undefined, q: { from?: string; to?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const to = q.to ? parseYmd(q.to, 'To date') : indiaDay(new Date());
        const from = q.from ? parseYmd(q.from, 'From date') : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
        if (from > to) throw new BadRequestException('From date must be on or before To date');

        const { rows, get } = await this.gstLedgers(tenantId);
        const ids = rows.map((r) => r.id);

        // Period movement by voucher type, per GST ledger
        const moves = await this.prisma.$queryRaw<{ ledgerId: string; type: string; debit: D; credit: D }[]>`
            SELECT l."ledgerId" AS "ledgerId", v."type"::text AS "type", SUM(l.debit) AS debit, SUM(l.credit) AS credit
            FROM "VoucherLine" l JOIN "Voucher" v ON v.id = l."voucherId"
            WHERE l."tenantId" = ${tenantId} AND l."ledgerId" = ANY(${ids}) AND v."postedAt" IS NOT NULL
              AND v.date >= ${from} AND v.date <= ${to}
            GROUP BY 1, 2`;
        const mv = (ledgerId: string, types: string[] | null, side: 'debit' | 'credit') =>
            moves
                .filter((m) => m.ledgerId === ledgerId && (types ? types.includes(m.type) : true))
                .reduce((t, m) => t.plus(new Prisma.Decimal(m[side] ?? 0)), ZERO);

        const heads = [];
        const closingCredit = {} as Record<Head, D>;
        const closingLiability = {} as Record<Head, D>;
        for (const h of HEADS) {
            const out = get(`OUTPUT_${h}`);
            const inp = get(`INPUT_${h}`);
            const [outOpen, outClose, inOpen, inClose] = await Promise.all([
                this.balanceAt(tenantId, out, new Date(from.getTime() - DAY)),
                this.balanceAt(tenantId, out, to),
                this.balanceAt(tenantId, inp, new Date(from.getTime() - DAY)),
                this.balanceAt(tenantId, inp, to),
            ]);
            // Output tax is a liability (credit balance); input credit is an asset (debit balance)
            const outputOnSales = mv(out.id, ['SALES'], 'credit').minus(mv(out.id, ['SALES'], 'debit'));
            const outputOnReturns = mv(out.id, ['SALES_RETURN'], 'debit').minus(mv(out.id, ['SALES_RETURN'], 'credit'));
            const inputOnPurchases = mv(inp.id, ['PURCHASE'], 'debit').minus(mv(inp.id, ['PURCHASE'], 'credit'));
            const inputOnReturns = mv(inp.id, ['PURCHASE_RETURN'], 'credit').minus(mv(inp.id, ['PURCHASE_RETURN'], 'debit'));
            const otherTypes = ['SALES', 'SALES_RETURN', 'PURCHASE', 'PURCHASE_RETURN'];
            const outOther = moves.filter((m) => m.ledgerId === out.id && !otherTypes.includes(m.type))
                .reduce((t, m) => t.plus(new Prisma.Decimal(m.credit ?? 0)).minus(new Prisma.Decimal(m.debit ?? 0)), ZERO);
            const inOther = moves.filter((m) => m.ledgerId === inp.id && !otherTypes.includes(m.type))
                .reduce((t, m) => t.plus(new Prisma.Decimal(m.debit ?? 0)).minus(new Prisma.Decimal(m.credit ?? 0)), ZERO);

            closingLiability[h] = Prisma.Decimal.max(ZERO, outClose.negated());
            closingCredit[h] = Prisma.Decimal.max(ZERO, inClose);
            heads.push({
                head: h,
                output: {
                    ledgerId: out.id, opening: outOpen.negated().toFixed(2), onSales: outputOnSales.toFixed(2),
                    onReturns: outputOnReturns.toFixed(2), paidOrAdjusted: outOther.negated().toFixed(2), closing: outClose.negated().toFixed(2),
                },
                input: {
                    ledgerId: inp.id, opening: inOpen.toFixed(2), onPurchases: inputOnPurchases.toFixed(2),
                    onReturns: inputOnReturns.toFixed(2), usedOrAdjusted: inOther.negated().toFixed(2), closing: inClose.toFixed(2),
                },
                netForPeriod: outputOnSales.minus(outputOnReturns).minus(inputOnPurchases.minus(inputOnReturns)).toFixed(2),
            });
        }

        // GST on purchase bills marked "not claimable" — added to cost, not to input credit
        const ineligible = await this.prisma.purchase.findMany({
            where: {
                tenantId, cancelledAt: null, itcEligible: false,
                OR: [{ invoiceDate: { gte: from, lte: new Date(to.getTime() + DAY - 1) } }, { invoiceDate: null, date: { gte: from, lte: new Date(to.getTime() + DAY - 1) } }],
            },
            select: { id: true, gstAmount: true },
        });
        const liveIneligible = new Set((await this.prisma.voucher.findMany({
            where: { tenantId, sourceKey: { in: ineligible.map((p) => `PURCHASE:${p.id}`) } }, select: { sourceId: true },
        })).map((v) => v.sourceId));
        const ineligibleItc = ineligible.filter((p) => liveIneligible.has(p.id)).reduce((t, p) => t.plus(new Prisma.Decimal(p.gstAmount.toFixed(2))), ZERO);

        const setOff = this.computeSetOff(closingCredit, closingLiability);
        return {
            from: ymd(from), to: ymd(to),
            heads,
            ineligibleItc: ineligibleItc.toFixed(2),
            setOff: {
                asOf: ymd(to),
                steps: setOff.steps.map((s) => ({ credit: s.credit, liability: s.liability, amount: s.amount.toFixed(2) })),
                cashPayable: Object.fromEntries(HEADS.map((h) => [h, setOff.cashPayable[h].toFixed(2)])),
                creditCarriedForward: Object.fromEntries(HEADS.map((h) => [h, setOff.creditCarriedForward[h].toFixed(2)])),
                totalCashPayable: HEADS.reduce((t, h) => t.plus(setOff.cashPayable[h]), ZERO).toFixed(2),
            },
            note: 'Figures come from the books. Match them with your GSTR-1 / GSTR-3B before filing; this app does not file returns.',
        };
    }

    /** Posts the set-off (Dr Output GST / Cr Input GST) as a GST Adjustment voucher dated `to`. */
    async postSetOff(tenantIdArg: string | undefined, userId: string | undefined, body: { to?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const to = parseYmd(body.to, 'Date');
        if (to > indiaDay(new Date())) throw new BadRequestException('The set-off date cannot be in the future');
        const { get } = await this.gstLedgers(tenantId);

        const credit = {} as Record<Head, D>;
        const liability = {} as Record<Head, D>;
        for (const h of HEADS) {
            liability[h] = Prisma.Decimal.max(ZERO, (await this.balanceAt(tenantId, get(`OUTPUT_${h}`), to)).negated());
            credit[h] = Prisma.Decimal.max(ZERO, await this.balanceAt(tenantId, get(`INPUT_${h}`), to));
        }
        const { steps } = this.computeSetOff(credit, liability);
        if (!steps.length) throw new BadRequestException('Nothing to set off: there is no input credit and tax payable at the same time.');

        const lines = steps.flatMap((s) => [
            { ledgerId: get(`OUTPUT_${s.liability}`).id, debit: s.amount.toFixed(2), narration: `${s.credit} credit used against ${s.liability}` },
            { ledgerId: get(`INPUT_${s.credit}`).id, credit: s.amount.toFixed(2) },
        ]);
        return this.vouchers.create(tenantId, userId, {
            type: 'GST_ADJUSTMENT',
            date: ymd(to),
            narration: `GST set-off of input tax credit against output tax up to ${ymd(to)}`,
            lines,
        }, true);
    }
}
