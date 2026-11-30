const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001";

export type AccountNature = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
export type LedgerKind = "GENERAL" | "CASH" | "BANK" | "CUSTOMER" | "SUPPLIER" | "TAX" | "STOCK";
export type DrCr = "DR" | "CR";

export interface AccountGroup {
    id: string;
    name: string;
    systemKey: string | null;
    nature: AccountNature;
    parentId: string | null;
    isSystem: boolean;
    isActive: boolean;
    affectsGrossProfit: boolean;
    ledgerCount: number;
}

export interface Ledger {
    id: string;
    name: string;
    code: string | null;
    systemKey: string | null;
    kind: LedgerKind;
    groupId: string;
    group?: { id: string; name: string; nature: AccountNature };
    customerId: string | null;
    supplierId: string | null;
    openingBalance: string; // exact decimal as text, e.g. "1250.50"
    openingType: DrCr;
    bankName: string | null;
    accountNumber: string | null;
    ifsc: string | null;
    branch: string | null;
    gstin: string | null;
    creditDays: number | null;
    notes: string | null;
    isSystem: boolean;
    isActive: boolean;
}

export const NATURE_LABELS: Record<AccountNature, string> = {
    EQUITY: "Capital",
    LIABILITY: "Liabilities",
    ASSET: "Assets",
    INCOME: "Income",
    EXPENSE: "Expenses",
};

export const NATURE_ORDER: AccountNature[] = ["EQUITY", "LIABILITY", "ASSET", "INCOME", "EXPENSE"];

export const KIND_LABELS: Record<LedgerKind, string> = {
    GENERAL: "General",
    CASH: "Cash",
    BANK: "Bank",
    CUSTOMER: "Customer",
    SUPPLIER: "Supplier",
    TAX: "Tax",
    STOCK: "Stock",
};

/** Calls the accounting API with a 10-second timeout. Throws an Error with a readable message. */
export async function accountingFetch<T>(token: string | null, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    if (!token) throw new Error("Your session has expired. Please log in again.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
        const res = await fetch(`${API_BASE}/accounting${path}`, {
            method: init.method ?? "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
            signal: controller.signal,
        });
        const text = await res.text();
        let data: unknown = null;
        if (text) {
            try {
                data = JSON.parse(text);
            } catch {
                data = null;
            }
        }
        if (!res.ok) {
            const raw = (data as { message?: string | string[] } | null)?.message;
            const message = Array.isArray(raw) ? raw.join(", ") : raw;
            if (res.status === 403) throw new Error("You don't have permission to do this.");
            throw new Error(message || `Request failed (${res.status})`);
        }
        return data as T;
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
            throw new Error("The server took too long to respond. Please try again.");
        }
        if (error instanceof TypeError) throw new Error("Network error. Check your connection and try again.");
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

const inr = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Formats a decimal string like "125000.1" as "1,25,000.10" (display only — never used for maths). */
export function formatAmount(value: string | number | null | undefined): string {
    const n = Number(value ?? 0);
    return Number.isFinite(n) ? inr.format(n) : "0.00";
}

/** Validates a rupee amount typed by the user: digits with up to 2 decimals. */
export function isValidAmount(text: string): boolean {
    return text.trim() === "" || /^\d{1,12}(\.\d{1,2})?$/.test(text.trim());
}

// ── Vouchers ──

export type VoucherType =
    | "RECEIPT" | "PAYMENT" | "CONTRA" | "JOURNAL" | "SALES" | "PURCHASE" | "SALES_RETURN" | "PURCHASE_RETURN"
    | "DEBIT_NOTE" | "CREDIT_NOTE" | "OPENING" | "BANK_CHARGES" | "EXPENSE" | "INCOME" | "FIXED_ASSET"
    | "DEPRECIATION" | "LOAN" | "GST_ADJUSTMENT" | "BAD_DEBT";

export type VoucherStatus = "DRAFT" | "POSTED" | "CANCELLED";

export const VOUCHER_TYPE_LABELS: Record<VoucherType, string> = {
    RECEIPT: "Receipt",
    PAYMENT: "Payment",
    CONTRA: "Contra",
    JOURNAL: "Journal",
    SALES: "Sales",
    PURCHASE: "Purchase",
    SALES_RETURN: "Sales Return",
    PURCHASE_RETURN: "Purchase Return",
    DEBIT_NOTE: "Debit Note",
    CREDIT_NOTE: "Credit Note",
    OPENING: "Opening Balance",
    BANK_CHARGES: "Bank Charges",
    EXPENSE: "Expense",
    INCOME: "Income",
    FIXED_ASSET: "Fixed Asset Purchase",
    DEPRECIATION: "Depreciation",
    LOAN: "Loan Receipt / Repayment",
    GST_ADJUSTMENT: "GST Adjustment",
    BAD_DEBT: "Bad Debt Write-off",
};

/** Types a user can enter by hand. Sales/purchase/returns come from invoices; openings from Ledger Masters. */
export const MANUAL_VOUCHER_TYPES: VoucherType[] = [
    "RECEIPT", "PAYMENT", "CONTRA", "JOURNAL", "EXPENSE", "INCOME", "BANK_CHARGES", "CREDIT_NOTE", "DEBIT_NOTE",
    "FIXED_ASSET", "DEPRECIATION", "LOAN", "GST_ADJUSTMENT", "BAD_DEBT",
];

export const VOUCHER_TYPE_HINTS: Partial<Record<VoucherType, string>> = {
    RECEIPT: "Money received. Debit Cash/Bank, credit the customer or income it came from.",
    PAYMENT: "Money paid out. Debit the supplier or expense, credit Cash/Bank.",
    CONTRA: "Cash deposited to bank, withdrawn from bank, or bank-to-bank transfer. Only Cash and Bank ledgers.",
    JOURNAL: "Adjustment with no cash or bank movement (e.g. provisions, corrections).",
    EXPENSE: "Expense booked. Debit the expense ledger, credit Cash/Bank or the party owed.",
    INCOME: "Other income. Debit Cash/Bank or the party, credit the income ledger.",
    BANK_CHARGES: "Charges deducted by the bank. Debit Bank Charges, credit the Bank ledger.",
    CREDIT_NOTE: "Reduce what a customer owes (e.g. rate difference). Debit Sales Discount, credit the customer.",
    DEBIT_NOTE: "Reduce what you owe a supplier (e.g. rate difference). Debit the supplier, credit Discount Received.",
    FIXED_ASSET: "Asset bought. Debit the asset ledger, credit Cash/Bank or the supplier.",
    DEPRECIATION: "Yearly depreciation. Debit Depreciation, credit Accumulated Depreciation.",
    LOAN: "Loan received (Dr Bank, Cr Loan) or repaid (Dr Loan + Interest, Cr Bank).",
    GST_ADJUSTMENT: "GST set-off or payment. Debit Output GST, credit Input GST / Bank.",
    BAD_DEBT: "Amount that will not be recovered. Debit Bad Debts, credit the customer.",
};

export interface VoucherLineView {
    id: string;
    ledgerId: string;
    debit: string;
    credit: string;
    narration: string | null;
    ledger: { id: string; name: string; code: string | null; kind: LedgerKind; isActive: boolean };
}

export interface VoucherView {
    id: string;
    type: VoucherType;
    number: string | null;
    date: string;
    status: VoucherStatus;
    narration: string | null;
    reference: string | null;
    totalAmount: string;
    sourceType: string | null;
    cancelReason: string | null;
    createdAt: string;
    postedAt: string | null;
    cancelledAt: string | null;
    createdByName: string | null;
    postedByName: string | null;
    cancelledByName: string | null;
    reversalOf: { id: string; number: string | null } | null;
    reversedBy: { id: string; number: string | null; date: string } | null;
    lines: VoucherLineView[];
}

export interface VoucherListItem {
    id: string;
    type: VoucherType;
    number: string | null;
    date: string;
    status: VoucherStatus;
    narration: string | null;
    reference: string | null;
    totalAmount: string;
    sourceType: string | null;
    reversalOfId: string | null;
    reversedBy: { id: string; number: string | null } | null;
    lines: { debit: string; credit: string; ledger: { name: string } }[];
    _count: { lines: number };
}

/**
 * Converts a typed amount ("1,250.5") to whole paise (125050) so totals are added exactly.
 * Returns null if the text isn't a valid amount.
 */
export function toPaise(text: string | null | undefined): number | null {
    const clean = (text ?? "").replace(/,/g, "").trim();
    if (clean === "") return 0;
    const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(clean);
    if (!m) return null;
    return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/** Converts whole paise back to an amount string, e.g. 125050 -> "1250.50". */
export function paiseToText(paise: number): string {
    const abs = Math.abs(paise);
    return `${paise < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** Today's date as YYYY-MM-DD in the user's local time zone. */
export function todayYmd(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function formatDate(ymdOrIso: string | null | undefined): string {
    if (!ymdOrIso) return "—";
    const [y, m, d] = ymdOrIso.slice(0, 10).split("-");
    return `${d}/${m}/${y}`;
}

// ── Receipts & payments (bill settlement) ──

export type SettlementDirection = "RECEIPT" | "PAYMENT";
export type SettlementMode = "CASH" | "BANK" | "CHEQUE";

export interface OutstandingBill {
    billType: "SALE" | "PURCHASE" | "OPENING";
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

export interface Outstanding {
    ledger: { id: string; name: string; kind: LedgerKind; creditDays: number | null };
    balance: string;
    totalDue: string;
    onAccount: string;
    bills: OutstandingBill[];
}

export interface SettlementListItem {
    id: string;
    type: SettlementDirection;
    number: string | null;
    date: string;
    status: VoucherStatus;
    amount: string;
    reference: string | null;
    narration: string | null;
    party: { id: string; name: string } | null;
    mode: SettlementMode;
    account: string | null;
    cheque: { voucherId: string; chequeNumber: string; status: ChequeStatus } | null;
    allocated: string;
    billCount: number;
}

// ── Cheque register ──

export type ChequeDirection = "RECEIVED" | "ISSUED";
export type ChequeStatus = "PDC" | "IN_HAND" | "DEPOSITED" | "ISSUED" | "CLEARED" | "BOUNCED" | "CANCELLED";

export const CHEQUE_STATUS_LABELS: Record<ChequeStatus, string> = {
    PDC: "Post-dated",
    IN_HAND: "In hand",
    DEPOSITED: "Deposited",
    ISSUED: "Issued",
    CLEARED: "Cleared",
    BOUNCED: "Bounced",
    CANCELLED: "Cancelled",
};

export interface ChequeItem {
    id: string;
    direction: ChequeDirection;
    status: ChequeStatus;
    chequeNumber: string;
    chequeDate: string;
    drawerBank: string | null;
    amount: string;
    partyLedger: { id: string; name: string };
    bankLedgerId: string | null;
    bankName: string | null;
    voucherId: string | null;
    voucherNumber: string | null;
    depositDate: string | null;
    clearedDate: string | null;
    bouncedDate: string | null;
    bounceReason: string | null;
    isDue: boolean;
}

// ── Books (General Ledger, Day Book, Cash & Bank) ──

export interface SidedAmount {
    amount: string;
    side: DrCr;
}

export interface LedgerEntry {
    lineId: string;
    voucherId: string;
    date: string;
    number: string | null;
    type: VoucherType;
    particulars: string;
    narration: string | null;
    reference: string | null;
    debit: string;
    credit: string;
    balance: SidedAmount;
    cancelled: boolean;
    reversalOf: string | null;
}

export interface LedgerStatement {
    ledger: { id: string; name: string; code: string | null; kind: LedgerKind; gstin: string | null; group: { name: string; nature: AccountNature } };
    from: string;
    to: string;
    opening: SidedAmount;
    totalDebit: string;
    totalCredit: string;
    closing: SidedAmount;
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    entries: LedgerEntry[];
}

export interface DayBookVoucher {
    id: string;
    number: string | null;
    type: VoucherType;
    date: string;
    status: VoucherStatus;
    narration: string | null;
    reference: string | null;
    amount: string;
    reversalOf: string | null;
    lines: { ledgerId: string; ledger: string; debit: string; credit: string }[];
}

export interface DayBook {
    from: string;
    to: string;
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    totalAmount: string;
    vouchers: DayBookVoucher[];
}

export interface CashBankAccount {
    id: string;
    name: string;
    kind: "CASH" | "BANK" | "CHEQUES";
    isActive: boolean;
    bankName: string | null;
    accountNumber: string | null;
    opening: SidedAmount;
    inflow: string;
    outflow: string;
    closing: SidedAmount;
}

export interface CashBankSummary {
    from: string;
    to: string;
    accounts: CashBankAccount[];
    totals: { cash: SidedAmount; bank: SidedAmount; chequesInHand: SidedAmount };
}

/** "1,250.00 Dr" */
export function formatSided(s: SidedAmount | null | undefined): string {
    if (!s) return "—";
    return Number(s.amount) === 0 ? "0.00" : `${formatAmount(s.amount)} ${s.side === "DR" ? "Dr" : "Cr"}`;
}

/** 1 April of the current Indian financial year, as YYYY-MM-DD. */
export function financialYearStart(): string {
    const today = todayYmd();
    const [y, m] = today.split("-").map(Number);
    return `${m >= 4 ? y : y - 1}-04-01`;
}

// ── Financial statements ──

export interface DrCrPair { dr: string; cr: string }

export interface TrialBalanceRow {
    ledgerId: string;
    code: string | null;
    name: string;
    groupName: string;
    topGroup: string;
    nature: AccountNature;
    opening: DrCrPair;
    period: DrCrPair;
    closing: DrCrPair;
}

export interface TrialBalance {
    from: string;
    to: string;
    rows: TrialBalanceRow[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    totals: { openingDr: string; openingCr: string; periodDr: string; periodCr: string; closingDr: string; closingCr: string };
    balanced: boolean;
    openingDifference: { amount: string; side: DrCr | null };
    closingStockMemo: { value: string; source: StockSource };
}

export type StockSource = "ENTERED" | "SAVED" | "LIVE" | "ESTIMATE" | "LEDGER";

export const STOCK_SOURCE_LABELS: Record<StockSource, string> = {
    ENTERED: "entered after stock count",
    SAVED: "saved figure",
    LIVE: "current batches × cost price",
    ESTIMATE: "estimate from today's batches — enter the counted value for this date",
    LEDGER: "Stock ledger opening balance",
};

export interface StatementLine { ledgerId: string; name: string; amount: string }
export interface StatementGroup { name: string; total: string; lines: StatementLine[] }
export interface StatementSection { key: string; title: string; total: string; groups: StatementGroup[] }

export interface ProfitAndLoss {
    from: string;
    to: string;
    sections: Record<"sales" | "directIncome" | "purchases" | "directExpenses" | "otherIncome" | "operatingExpenses" | "depreciation" | "interest", StatementSection>;
    stock: { opening: { value: string; source: StockSource }; closing: { value: string; source: StockSource } };
    summary: {
        netSales: string; directIncome: string; costOfGoodsSold: string; grossProfit: string; otherIncome: string;
        operatingExpenses: string; depreciation: string; interest: string; netProfit: string;
    };
}

export interface BalanceSheet {
    asOf: string;
    capital: StatementSection;
    liabilities: StatementSection;
    profitAndLoss: { amount: string; label: string };
    openingDifference: string;
    assets: StatementSection;
    closingStock: { value: string; source: StockSource };
    totals: { liabilities: string; assets: string };
    balanced: boolean;
}

export interface ClosingStockView {
    asOf: string;
    saved: { value: string; method: "AUTO" | "MANUAL"; note: string | null; updatedAt: string } | null;
    live: { value: string; expiredValue: string; batches: number };
    history: { asOf: string; value: string; method: "AUTO" | "MANUAL"; note: string | null }[];
}

// ── Outstanding & ageing ──

export type AgeBucketKey = "notDue" | "d0_30" | "d31_60" | "d61_90" | "d90plus";

export interface OutstandingParty {
    ledgerId: string;
    name: string;
    phone: string | null;
    creditDays: number | null;
    creditLimit: string;
    overLimit: boolean;
    bills: number;
    oldestOverdueDays: number;
    totalDue: string;
    overdue: string;
    onAccount: string;
    netBalance: string;
    buckets: Record<AgeBucketKey, string>;
}

export interface OutstandingReport {
    type: "customers" | "suppliers";
    asOf: string;
    buckets: { key: AgeBucketKey; label: string }[];
    parties: OutstandingParty[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    totals: Record<AgeBucketKey, string> & { total: string; overdue: string };
    overLimitCount: number;
    salespeople: { repId: string | null; name: string; customers: number; bills: number; totalDue: string; overdue: string; buckets: Record<AgeBucketKey, string> }[];
}

// ── GST ──

export type GstHead = "IGST" | "CGST" | "SGST";

export interface GstSummary {
    from: string;
    to: string;
    heads: {
        head: GstHead;
        output: { ledgerId: string; opening: string; onSales: string; onReturns: string; paidOrAdjusted: string; closing: string };
        input: { ledgerId: string; opening: string; onPurchases: string; onReturns: string; usedOrAdjusted: string; closing: string };
        netForPeriod: string;
    }[];
    ineligibleItc: string;
    setOff: {
        asOf: string;
        steps: { credit: GstHead; liability: GstHead; amount: string }[];
        cashPayable: Record<GstHead, string>;
        creditCarriedForward: Record<GstHead, string>;
        totalCashPayable: string;
    };
    note: string;
}

// ── Bank reconciliation ──

export interface RecoEntry {
    lineId: string;
    voucherId: string;
    date: string;
    number: string | null;
    type: VoucherType;
    particulars: string;
    narration: string | null;
    reference: string | null;
    deposit: string;
    withdrawal: string;
    bankDate: string | null;
}

export interface BankReconciliation {
    bank: { id: string; name: string; bankName: string | null; accountNumber: string | null };
    asOf: string;
    bookBalance: SidedAmount;
    notCredited: string;
    notDebited: string;
    bankBalance: SidedAmount;
    difference: string | null;
    pending: RecoEntry[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    recentlyReconciled: RecoEntry[];
}

// ── Year end, audit trail ──

export interface FinancialYearRow {
    code: string;
    label: string;
    startDate: string;
    endDate: string;
    status: "OPEN" | "CLOSED";
    netProfit: string;
    closingStock: string | null;
    closingVoucherId: string | null;
    closedAt: string | null;
    reopenedAt: string | null;
    reopenReason: string | null;
    checks: { ready: boolean; items: { key: string; ok: boolean; label: string }[] } | null;
}

export interface FinancialYearList {
    booksStartDate: string | null;
    lockedUntil: string | null;
    years: FinancialYearRow[];
}

export interface AuditTrailItem {
    id: string;
    at: string;
    action: string;
    actionLabel: string;
    entity: string | null;
    entityId: string | null;
    details: unknown;
    user: { name: string; role: string | null };
    ipAddress: string | null;
}

export interface AuditTrail {
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    actions: { value: string; label: string }[];
    users: { id: string; name: string }[];
    items: AuditTrailItem[];
}

// ── Dashboard, cash flow, fixed assets ──

export type AccountingDashboard =
    | { ready: false; today: string }
    | {
        ready: true;
        today: string;
        booksStartDate: string;
        lockedUntil: string | null;
        cash: {
            cash: SidedAmount;
            bank: SidedAmount;
            chequesInHand: { amount: string; count: number };
            accounts: { id: string; name: string; kind: string; closing: SidedAmount }[];
        };
        receivables: { total: string; overdue: string; d90plus: string; overLimit: number };
        payables: { total: string; overdue: string };
        month: { from: string; sales: string; purchases: string; grossProfit: string; netProfit: string; expenses: string };
        year: { from: string; sales: string; grossProfit: string; netProfit: string };
        alerts: { level: "warning" | "info"; text: string; href: string }[];
        recent: { id: string; number: string | null; type: VoucherType; date: string; totalAmount: string; narration: string | null; status: VoucherStatus }[];
    };

export interface CashFlowSection { lines: { label: string; amount: string }[]; net: string }

export interface CashFlowStatement {
    from: string;
    to: string;
    openingCash: string;
    operating: CashFlowSection;
    investing: CashFlowSection;
    financing: CashFlowSection;
    netChange: string;
    closingCash: string;
    reconciles: boolean;
}

export interface FixedAssetItem {
    id: string;
    name: string;
    ledgerId: string;
    ledgerName: string;
    purchaseDate: string;
    cost: string;
    salvageValue: string;
    method: "SLM" | "WDV";
    ratePercent: string;
    openingAccumulated: string;
    accumulated: string;
    writtenDownValue: string;
    location: string | null;
    notes: string | null;
    status: "ACTIVE" | "DISPOSED";
    disposedDate: string | null;
    disposalNote: string | null;
    purchaseVoucherId: string | null;
    yearsCharged: string[];
}

export interface FixedAssetRegister {
    items: FixedAssetItem[];
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    totals: { cost: string; accumulated: string; writtenDownValue: string };
}

export interface DepreciationSchedule {
    fy: string;
    from: string;
    to: string;
    posted: boolean;
    voucherId: string | null;
    voucherNumber: string | null;
    total: string;
    note: string;
    rows: {
        assetId: string;
        name: string;
        ledgerId: string;
        method: "SLM" | "WDV";
        ratePercent: string;
        purchaseDate: string;
        daysHeld: number | null;
        openingWdv: string;
        depreciation: string;
        closingWdv: string;
        posted: boolean;
    }[];
}

/** Financial year code for today, e.g. "2627". */
export function currentFyCode(): string {
    const start = Number(financialYearStart().slice(0, 4));
    return `${String(start).slice(-2)}${String(start + 1).slice(-2)}`;
}
