import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma, SalePaymentMethod, VoucherType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, indiaDay } from '../common/accounting.utils';
import { AccountingSetupService } from '../setup/accounting-setup.service';
import { VouchersService } from '../vouchers/vouchers.service';

type Tx = Prisma.TransactionClient;
type D = Prisma.Decimal;

/** Converts a stored Float rupee amount to exact paise-rounded Decimal. */
const r2 = (n: number | null | undefined): D => new Prisma.Decimal((n ?? 0).toFixed(2));

/** GST state codes (first 2 digits of a GSTIN) by state / UT name. */
const STATE_CODES: Record<string, string> = {
    'jammu and kashmir': '01', 'himachal pradesh': '02', punjab: '03', chandigarh: '04', uttarakhand: '05',
    haryana: '06', delhi: '07', rajasthan: '08', 'uttar pradesh': '09', bihar: '10', sikkim: '11',
    'arunachal pradesh': '12', nagaland: '13', manipur: '14', mizoram: '15', tripura: '16', meghalaya: '17',
    assam: '18', 'west bengal': '19', jharkhand: '20', odisha: '21', orissa: '21', chhattisgarh: '22',
    'madhya pradesh': '23', gujarat: '24', 'dadra and nagar haveli and daman and diu': '26', 'daman and diu': '26',
    maharashtra: '27', karnataka: '29', goa: '30', lakshadweep: '31', kerala: '32', 'tamil nadu': '33',
    puducherry: '34', pondicherry: '34', 'andaman and nicobar islands': '35', telangana: '36',
    'andhra pradesh': '37', ladakh: '38',
};

function stateCodeFrom(gstin?: string | null, stateName?: string | null): string | null {
    const g = gstin?.trim();
    if (g && /^\d{2}/.test(g)) return g.slice(0, 2);
    const s = stateName?.trim().toLowerCase().replace(/&/g, 'and').replace(/\s+/g, ' ');
    if (!s) return null;
    if (/^\d{2}$/.test(s)) return s;
    return STATE_CODES[s] ?? null;
}

interface Line { ledgerId: string; debit?: D; credit?: D; narration?: string }

export interface PendingSummary {
    sales: number;
    purchases: number;
    salesReturns: number;
    purchaseReturns: number;
}

/**
 * Posts accounting vouchers for business documents (sales, purchases, returns).
 * Rules:
 *  - Nothing is posted until the books start date is set; documents dated before it are never posted.
 *  - Each document gets at most one live voucher (enforced by the database via sourceKey).
 *  - Cancelling / editing a document reverses its voucher — nothing is deleted.
 *  - Stock uses the periodic method: purchases go to Purchase accounts, closing stock is valued at period end.
 */
@Injectable()
export class InvoicePostingService {
    private readonly logger = new Logger(InvoicePostingService.name);

    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
        private vouchers: VouchersService,
    ) { }

    // ── Helpers ──────────────────────────────────────────────────────────

    /** Returns the books start date if this document date should be posted, else null. */
    private async postingStart(tx: Tx, tenantId: string, day: Date): Promise<Date | null> {
        const s = await tx.accountingSettings.findUnique({ where: { tenantId } });
        if (!s?.booksStartDate || day < s.booksStartDate) return null;
        return s.booksStartDate;
    }

    private async systemLedgers(tx: Tx, tenantId: string) {
        const rows = await tx.ledger.findMany({ where: { tenantId, systemKey: { not: null } }, select: { id: true, systemKey: true } });
        const map = new Map(rows.map((r) => [r.systemKey!, r.id]));
        return (key: string): string => {
            const id = map.get(key);
            if (!id) throw new BadRequestException(`Accounting ledger "${key}" is missing. Open Accounting once to finish setup, then try again.`);
            return id;
        };
    }

    private async customerLedger(tx: Tx, tenantId: string, customerId: string): Promise<string> {
        const existing = await tx.ledger.findFirst({ where: { tenantId, customerId }, select: { id: true } });
        if (existing) return existing.id;
        const [customer, group] = await Promise.all([
            tx.customer.findFirst({ where: { id: customerId, tenantId } }),
            tx.accountGroup.findFirst({ where: { tenantId, systemKey: 'SUNDRY_DEBTORS' } }),
        ]);
        if (!customer || !group) throw new BadRequestException('Customer ledger could not be created. Open Accounting once to finish setup.');
        const created = await tx.ledger.create({
            data: { tenantId, name: customer.name, gstin: customer.gstin, groupId: group.id, kind: 'CUSTOMER', customerId, openingType: 'DR' },
        });
        return created.id;
    }

    private async supplierLedger(tx: Tx, tenantId: string, supplierId: string): Promise<string> {
        const existing = await tx.ledger.findFirst({ where: { tenantId, supplierId }, select: { id: true } });
        if (existing) return existing.id;
        const [supplier, group] = await Promise.all([
            tx.supplier.findFirst({ where: { id: supplierId, tenantId } }),
            tx.accountGroup.findFirst({ where: { tenantId, systemKey: 'SUNDRY_CREDITORS' } }),
        ]);
        if (!supplier || !group) throw new BadRequestException('Supplier ledger could not be created. Open Accounting once to finish setup.');
        const created = await tx.ledger.create({
            data: { tenantId, name: supplier.name, gstin: supplier.gstin, groupId: group.id, kind: 'SUPPLIER', supplierId, openingType: 'CR' },
        });
        return created.id;
    }

    /** Ledger debited for a non-credit sale (or credited when refunding one). */
    private async moneyLedger(tx: Tx, tenantId: string, method: SalePaymentMethod, ledger: (k: string) => string): Promise<string> {
        if (method === 'CASH') return ledger('CASH');
        const s = await tx.accountingSettings.findUnique({ where: { tenantId } });
        const mapped = method === 'UPI' ? s?.upiLedgerId : method === 'CARD' ? s?.cardLedgerId : s?.bankTransferLedgerId;
        if (mapped) {
            const ok = await tx.ledger.findFirst({ where: { id: mapped, tenantId, kind: { in: ['BANK', 'CASH'] } }, select: { id: true } });
            if (ok) return ok.id;
        }
        return ledger('PAYMENT_CLEARING');
    }

    /** Business's own GST state code, from any business profile GSTIN of the tenant. */
    private async homeState(tx: Tx, tenantId: string): Promise<string | null> {
        const profile = await tx.businessProfile.findFirst({ where: { tenantId, gstin: { not: null } }, select: { gstin: true } });
        return stateCodeFrom(profile?.gstin);
    }

    private isInterstate(home: string | null, party: string | null): boolean {
        return Boolean(home && party && home !== party);
    }

    /** Splits GST into tax lines on the given side. Intra-state: CGST + SGST (half each). Inter-state: IGST. */
    private gstLines(gst: D, interstate: boolean, side: 'debit' | 'credit', keys: { c: string; s: string; i: string }, ledger: (k: string) => string): Line[] {
        if (gst.isZero()) return [];
        const make = (ledgerId: string, amount: D): Line => (side === 'debit' ? { ledgerId, debit: amount } : { ledgerId, credit: amount });
        if (interstate) return [make(ledger(keys.i), gst)];
        const half = gst.dividedBy(2).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        return [make(ledger(keys.c), half), make(ledger(keys.s), gst.minus(half))];
    }

    /** Adds a Round Off line so debits equal credits (only for paise-level differences from stored totals). */
    private balance(lines: Line[], ledger: (k: string) => string, docLabel: string): Line[] {
        const dr = lines.reduce((s, l) => s.plus(l.debit ?? ZERO), ZERO);
        const cr = lines.reduce((s, l) => s.plus(l.credit ?? ZERO), ZERO);
        const diff = dr.minus(cr);
        if (diff.isZero()) return lines;
        if (diff.abs().greaterThan(100)) {
            throw new BadRequestException(`${docLabel}: totals don't add up (difference ₹${diff.abs().toFixed(2)}). The document was not saved.`);
        }
        return [...lines, diff.isPositive() ? { ledgerId: ledger('ROUND_OFF'), credit: diff } : { ledgerId: ledger('ROUND_OFF'), debit: diff.abs() }];
    }

    private async post(tx: Tx, tenantId: string, type: VoucherType, sourceType: string, sourceId: string, day: Date, lines: Line[], meta: { narration: string; reference?: string; userId?: string }) {
        const nonZero = lines.filter((l) => !(l.debit ?? ZERO).isZero() || !(l.credit ?? ZERO).isZero());
        if (nonZero.length < 2) return null; // e.g. a fully free / zero-value document
        return this.vouchers.postSystemVoucher(tx, tenantId, {
            type, date: day, sourceType, sourceId, lines: nonZero,
            narration: meta.narration, reference: meta.reference, userId: meta.userId,
        });
    }

    // ── Sales ────────────────────────────────────────────────────────────

    /**
     * Sales voucher. Example: credit sale ₹10,000 + 18% GST (intra-state):
     *   Dr Customer 11,800 / Cr Local Sales 10,000, Cr Output CGST 900, Cr Output SGST 900.
     * Cash/UPI/card sales debit Cash or the collections ledger instead of the customer.
     * The invoice-level discount (taken after GST) is debited to Sales Discount.
     */
    async postSale(tx: Tx, tenantId: string, saleId: string, userId?: string) {
        const sale = await tx.sale.findFirst({ where: { id: saleId, tenantId }, include: { customer: true } });
        if (!sale || sale.cancelledAt) return null;
        const day = indiaDay(sale.date);
        if (!(await this.postingStart(tx, tenantId, day))) return null;

        const ledger = await this.systemLedgers(tx, tenantId);
        const interstate = this.isInterstate(await this.homeState(tx, tenantId), stateCodeFrom(sale.customer.gstin, sale.customer.state));
        const taxable = r2(sale.totalAmount);
        const gst = r2(sale.gstAmount);
        const net = r2(sale.netAmount);
        const discount = Prisma.Decimal.min(r2(sale.discountAmount), taxable.plus(gst));

        const partyLedger = sale.paymentMethod === 'CREDIT'
            ? await this.customerLedger(tx, tenantId, sale.customerId)
            : await this.moneyLedger(tx, tenantId, sale.paymentMethod, ledger);

        const lines = this.balance([
            { ledgerId: partyLedger, debit: net },
            { ledgerId: ledger('SALES_DISCOUNT'), debit: discount },
            { ledgerId: ledger(interstate ? 'SALES_INTERSTATE' : 'SALES_LOCAL'), credit: taxable },
            ...this.gstLines(gst, interstate, 'credit', { c: 'OUTPUT_CGST', s: 'OUTPUT_SGST', i: 'OUTPUT_IGST' }, ledger),
        ], ledger, `Invoice ${sale.invoiceNumber}`);

        return this.post(tx, tenantId, 'SALES', 'SALE', sale.id, day, lines, {
            narration: `Sales invoice ${sale.invoiceNumber} — ${sale.customer.name} (${sale.paymentMethod.replace('_', ' ').toLowerCase()})`,
            reference: sale.invoiceNumber,
            userId: userId ?? sale.userId ?? undefined,
        });
    }

    async reverseSale(tx: Tx, tenantId: string, saleId: string, reason: string, userId?: string) {
        return this.vouchers.reverseBySource(tx, tenantId, 'SALE', saleId, reason, userId);
    }

    /** Credit note for a sales return: Dr Sales Return + Output GST / Cr Customer (or Cash/collections for a paid sale). */
    async postSaleReturn(tx: Tx, tenantId: string, saleReturnId: string, userId?: string) {
        const ret = await tx.saleReturn.findFirst({
            where: { id: saleReturnId, tenantId },
            include: { items: { include: { saleItem: true } }, sale: { include: { customer: true } } },
        });
        if (!ret) return null;
        const day = indiaDay(ret.date);
        if (!(await this.postingStart(tx, tenantId, day))) return null;

        const ledger = await this.systemLedgers(tx, tenantId);
        const sale = ret.sale;
        const interstate = this.isInterstate(await this.homeState(tx, tenantId), stateCodeFrom(sale.customer.gstin, sale.customer.state));
        let taxableRaw = 0, gstRaw = 0;
        for (const it of ret.items) {
            const value = it.quantity * it.saleItem.unitPrice;
            taxableRaw += value;
            gstRaw += (value * it.saleItem.gstRate) / 100;
        }
        const taxable = r2(taxableRaw);
        const gst = r2(gstRaw);
        const total = r2(ret.totalAmount);

        const partyLedger = sale.paymentMethod === 'CREDIT'
            ? await this.customerLedger(tx, tenantId, sale.customerId)
            : await this.moneyLedger(tx, tenantId, sale.paymentMethod, ledger);

        const lines = this.balance([
            { ledgerId: ledger('SALES_RETURN'), debit: taxable },
            ...this.gstLines(gst, interstate, 'debit', { c: 'OUTPUT_CGST', s: 'OUTPUT_SGST', i: 'OUTPUT_IGST' }, ledger),
            { ledgerId: partyLedger, credit: total },
        ], ledger, `Credit note for ${sale.invoiceNumber}`);

        return this.post(tx, tenantId, 'SALES_RETURN', 'SALE_RETURN', ret.id, day, lines, {
            narration: `Sales return against ${sale.invoiceNumber} — ${sale.customer.name}`,
            reference: sale.invoiceNumber,
            userId,
        });
    }

    // ── Purchases ────────────────────────────────────────────────────────

    /**
     * Purchase voucher. Example: credit purchase ₹10,000 + 18% eligible GST (intra-state):
     *   Dr Local Purchases 10,000, Dr Input CGST 900, Dr Input SGST 900 / Cr Supplier 11,800.
     * If GST is not claimable (itcEligible = false) it is added to the purchase cost instead.
     */
    async postPurchase(tx: Tx, tenantId: string, purchaseId: string, userId?: string) {
        const purchase = await tx.purchase.findFirst({ where: { id: purchaseId, tenantId }, include: { supplier: true } });
        if (!purchase || purchase.cancelledAt) return null;
        const day = indiaDay(purchase.invoiceDate ?? purchase.date);
        if (!(await this.postingStart(tx, tenantId, day))) return null;

        const ledger = await this.systemLedgers(tx, tenantId);
        const interstate = this.isInterstate(await this.homeState(tx, tenantId), stateCodeFrom(purchase.supplier.gstin));
        const taxable = r2(purchase.totalAmount);
        const gst = r2(purchase.gstAmount);
        const net = r2(purchase.netAmount);
        const purchaseLedger = ledger(interstate ? 'PURCHASE_INTERSTATE' : 'PURCHASE_LOCAL');

        const lines = this.balance([
            { ledgerId: purchaseLedger, debit: purchase.itcEligible ? taxable : taxable.plus(gst) },
            ...(purchase.itcEligible ? this.gstLines(gst, interstate, 'debit', { c: 'INPUT_CGST', s: 'INPUT_SGST', i: 'INPUT_IGST' }, ledger) : []),
            { ledgerId: await this.supplierLedger(tx, tenantId, purchase.supplierId), credit: net },
        ], ledger, `Purchase bill ${purchase.billNumber}`);

        return this.post(tx, tenantId, 'PURCHASE', 'PURCHASE', purchase.id, day, lines, {
            narration: `Purchase bill ${purchase.billNumber} — ${purchase.supplier.name}${purchase.itcEligible ? '' : ' (GST not claimable)'}`,
            reference: purchase.billNumber,
            userId,
        });
    }

    async reversePurchase(tx: Tx, tenantId: string, purchaseId: string, reason: string, userId?: string) {
        return this.vouchers.reverseBySource(tx, tenantId, 'PURCHASE', purchaseId, reason, userId);
    }

    /** Debit note for a purchase return: Dr Supplier / Cr Purchase Return + Input GST. */
    async postPurchaseReturn(tx: Tx, tenantId: string, purchaseReturnId: string, userId?: string) {
        const ret = await tx.purchaseReturn.findFirst({
            where: { id: purchaseReturnId, tenantId },
            include: { items: { include: { purchaseItem: true } }, purchase: { include: { supplier: true } } },
        });
        if (!ret) return null;
        const day = indiaDay(ret.date);
        if (!(await this.postingStart(tx, tenantId, day))) return null;

        const ledger = await this.systemLedgers(tx, tenantId);
        const purchase = ret.purchase;
        const interstate = this.isInterstate(await this.homeState(tx, tenantId), stateCodeFrom(purchase.supplier.gstin));
        let taxableRaw = 0, gstRaw = 0;
        for (const it of ret.items) {
            const value = it.quantity * it.purchaseItem.purchasePrice * (1 - (it.purchaseItem.discountPct || 0) / 100);
            taxableRaw += value;
            gstRaw += (value * it.purchaseItem.gstRate) / 100;
        }
        const taxable = r2(taxableRaw);
        const gst = r2(gstRaw);
        const total = r2(ret.totalAmount);

        const lines = this.balance([
            { ledgerId: await this.supplierLedger(tx, tenantId, purchase.supplierId), debit: total },
            { ledgerId: ledger('PURCHASE_RETURN'), credit: purchase.itcEligible ? taxable : taxable.plus(gst) },
            ...(purchase.itcEligible ? this.gstLines(gst, interstate, 'credit', { c: 'INPUT_CGST', s: 'INPUT_SGST', i: 'INPUT_IGST' }, ledger) : []),
        ], ledger, `Debit note for ${purchase.billNumber}`);

        return this.post(tx, tenantId, 'PURCHASE_RETURN', 'PURCHASE_RETURN', ret.id, day, lines, {
            narration: `Purchase return against ${purchase.billNumber} — ${purchase.supplier.name}`,
            reference: purchase.billNumber,
            userId,
        });
    }

    // ── Catch-up ─────────────────────────────────────────────────────────

    private async pendingIds(tenantId: string) {
        const settings = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        const empty = { sales: [] as { id: string; at: Date }[], purchases: [] as { id: string; at: Date }[], salesReturns: [] as { id: string; at: Date }[], purchaseReturns: [] as { id: string; at: Date }[] };
        if (!settings?.booksStartDate) return empty;
        // Compare on Indian calendar day: anything from 18:30 UTC the day before the start date onward may qualify.
        const from = new Date(settings.booksStartDate.getTime() - 330 * 60 * 1000);

        const live = await this.prisma.voucher.findMany({
            where: { tenantId, sourceKey: { not: null } },
            select: { sourceKey: true },
        });
        const posted = new Set(live.map((v) => v.sourceKey));
        const start = settings.booksStartDate;

        const [sales, purchases, saleReturns, purchaseReturns] = await Promise.all([
            this.prisma.sale.findMany({ where: { tenantId, cancelledAt: null, date: { gte: from } }, select: { id: true, date: true } }),
            this.prisma.purchase.findMany({
                where: { tenantId, cancelledAt: null, OR: [{ invoiceDate: { gte: from } }, { invoiceDate: null, date: { gte: from } }] },
                select: { id: true, date: true, invoiceDate: true },
            }),
            this.prisma.saleReturn.findMany({ where: { tenantId, date: { gte: from } }, select: { id: true, date: true } }),
            this.prisma.purchaseReturn.findMany({ where: { tenantId, date: { gte: from } }, select: { id: true, date: true } }),
        ]);
        const keep = (prefix: string, rows: { id: string; at: Date }[]) =>
            rows.filter((r) => !posted.has(`${prefix}:${r.id}`) && indiaDay(r.at) >= start).sort((a, b) => a.at.getTime() - b.at.getTime());

        return {
            sales: keep('SALE', sales.map((s) => ({ id: s.id, at: s.date }))),
            purchases: keep('PURCHASE', purchases.map((p) => ({ id: p.id, at: p.invoiceDate ?? p.date }))),
            salesReturns: keep('SALE_RETURN', saleReturns.map((r) => ({ id: r.id, at: r.date }))),
            purchaseReturns: keep('PURCHASE_RETURN', purchaseReturns.map((r) => ({ id: r.id, at: r.date }))),
        };
    }

    async pendingSummary(tenantId: string): Promise<PendingSummary> {
        const p = await this.pendingIds(tenantId);
        return { sales: p.sales.length, purchases: p.purchases.length, salesReturns: p.salesReturns.length, purchaseReturns: p.purchaseReturns.length };
    }

    /**
     * Posts every document dated on/after the books start date that has no voucher yet.
     * Each document is posted in its own transaction, so one problem doesn't block the rest.
     */
    async postPending(tenantId: string, userId?: string) {
        await this.setup.ensureSetup(tenantId);
        const pending = await this.pendingIds(tenantId);
        const result = { posted: 0, skipped: 0, failed: [] as { document: string; error: string }[] };

        const run = async (label: string, id: string, fn: (tx: Tx) => Promise<unknown>) => {
            try {
                const v = await this.prisma.$transaction((tx) => fn(tx), { timeout: 20000 });
                if (v) result.posted++;
                else result.skipped++;
            } catch (error) {
                const message = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
                    ? 'Already posted'
                    : (error as Error).message;
                if (message === 'Already posted') result.skipped++;
                else result.failed.push({ document: `${label} ${id}`, error: message });
            }
        };

        // Purchases before sales so a day's stock purchases appear first in the Day Book.
        for (const p of pending.purchases) await run('Purchase', p.id, (tx) => this.postPurchase(tx, tenantId, p.id, userId));
        for (const s of pending.sales) await run('Sale', s.id, (tx) => this.postSale(tx, tenantId, s.id, userId));
        for (const r of pending.salesReturns) await run('Sales return', r.id, (tx) => this.postSaleReturn(tx, tenantId, r.id, userId));
        for (const r of pending.purchaseReturns) await run('Purchase return', r.id, (tx) => this.postPurchaseReturn(tx, tenantId, r.id, userId));

        if (result.failed.length) this.logger.warn(`postPending: ${result.failed.length} document(s) failed for tenant ${tenantId}`);
        return result;
    }
}
