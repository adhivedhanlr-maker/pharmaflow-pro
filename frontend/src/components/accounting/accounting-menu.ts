import {
    ArrowDownUp, ArrowLeftRight, Banknote, BookOpen, BookText, Boxes, Building, Building2, CalendarCheck, CalendarDays,
    Clock, FilePlus2, FileText, History, Landmark, Layers, LayoutDashboard, PieChart, Receipt, Scale, ScrollText,
    Settings2, TrendingUp, Truck, UserRound, Wallet, type LucideIcon,
} from "lucide-react";

/** One page of the ACCOUNTING section: sidebar label + icon, and the heading/description shown on the page. */
export interface AccountingPage {
    label: string;
    href: string;
    /** Permission that opens this page (Settings → Role Permissions → Accounting) */
    permission: string;
    icon: LucideIcon;
    description: string;
    /** Heading on the page when it differs from the sidebar label. */
    title?: string;
}

/** The ACCOUNTING sub-menu shown in the sidebar, in groups. Each page is shown only to users with its permission. */
export const ACCOUNTING_MENU: { section: string; items: AccountingPage[] }[] = [
    {
        section: "Masters",
        items: [
            { label: "Dashboard", title: "Accounting Dashboard", href: "/app/accounting", permission: "acc_dashboard", icon: LayoutDashboard, description: "Cash, bank, receivables, payables and profit at a glance." },
            { label: "Chart of Accounts", href: "/app/accounting/chart-of-accounts", permission: "acc_chart_of_accounts", icon: Layers, description: "Account groups that organise every ledger — capital, assets, income and expenses." },
            { label: "Ledger Masters", href: "/app/accounting/ledgers", permission: "acc_ledgers", icon: BookOpen, description: "Every ledger with its group and opening balance — banks, expenses, customers, suppliers." },
        ],
    },
    {
        section: "Entries",
        items: [
            { label: "Voucher Entry", href: "/app/accounting/vouchers/new", permission: "acc_voucher_entry", icon: FilePlus2, description: "Record a receipt, payment, journal or other entry — debits must equal credits." },
            { label: "Vouchers", href: "/app/accounting/vouchers", permission: "acc_vouchers", icon: FileText, description: "All accounting entries — open, post drafts, or cancel with a reversal." },
            { label: "Receipts & Payments", href: "/app/accounting/settlements", permission: "acc_receipts_payments", icon: ArrowLeftRight, description: "Money received from customers and paid to suppliers, settled against their bills." },
            { label: "Cheques", title: "Cheque Register", href: "/app/accounting/cheques", permission: "acc_cheques", icon: ScrollText, description: "Track cheques received and issued — deposit, clear, bounce and post-dated." },
        ],
    },
    {
        section: "Books",
        items: [
            { label: "Day Book", title: "Day Book & Registers", href: "/app/accounting/books/day-book", permission: "acc_day_book", icon: CalendarDays, description: "Every voucher for a day or period — or one type, like the Sales Register." },
            { label: "Cash Book", href: "/app/accounting/books/cash-book", permission: "acc_cash_book", icon: Banknote, description: "Every cash receipt and payment with the running cash balance." },
            { label: "Bank Book", href: "/app/accounting/books/bank-book", permission: "acc_bank_book", icon: Building2, description: "Every deposit and withdrawal for a bank account with the running balance." },
            { label: "General Ledger", href: "/app/accounting/books/ledger", permission: "acc_general_ledger", icon: BookText, description: "Entries and running balance for any ledger over any period." },
            { label: "Customer Ledger", href: "/app/accounting/books/customer-ledger", permission: "acc_customer_ledger", icon: UserRound, description: "A customer's full statement — invoices, receipts, returns and balance." },
            { label: "Supplier Ledger", href: "/app/accounting/books/supplier-ledger", permission: "acc_supplier_ledger", icon: Truck, description: "A supplier's full statement — bills, payments, returns and balance." },
            { label: "Cash & Bank Summary", href: "/app/accounting/books/cash-bank", permission: "acc_cash_bank_summary", icon: Wallet, description: "Opening, money in, money out and closing for every cash and bank account." },
        ],
    },
    {
        section: "Statements",
        items: [
            { label: "Trial Balance", href: "/app/accounting/statements/trial-balance", permission: "acc_trial_balance", icon: Scale, description: "Opening, period and closing balances of every account — debits must equal credits." },
            { label: "Profit and Loss", title: "Profit & Loss", href: "/app/accounting/statements/profit-and-loss", permission: "acc_profit_loss", icon: TrendingUp, description: "Sales, cost of goods sold, expenses and the net profit for a period." },
            { label: "Balance Sheet", href: "/app/accounting/statements/balance-sheet", permission: "acc_balance_sheet", icon: PieChart, description: "What the business owns and owes on a date, with the profit carried in." },
            { label: "Cash Flow", title: "Cash Flow Statement", href: "/app/accounting/statements/cash-flow", permission: "acc_cash_flow", icon: ArrowDownUp, description: "Where cash came from and went — operating, investing and financing." },
            { label: "Closing Stock", href: "/app/accounting/statements/closing-stock", permission: "acc_closing_stock", icon: Boxes, description: "Stock value at period end — from batches or from a physical count." },
        ],
    },
    {
        section: "Reports & control",
        items: [
            { label: "Outstanding Reports", title: "Outstanding & Ageing", href: "/app/accounting/outstanding", permission: "acc_outstanding", icon: Clock, description: "Who owes you and whom you owe — by age, with credit limits and salesperson view." },
            { label: "Bank Reconciliation", href: "/app/accounting/bank-reconciliation", permission: "acc_bank_reconciliation", icon: Landmark, description: "Match your bank entries with the bank statement, date by date." },
            { label: "GST Accounting", href: "/app/accounting/gst", permission: "acc_gst", icon: Receipt, description: "Output tax, input credit, set-off and cash payable — from the books." },
            { label: "Fixed Assets", href: "/app/accounting/fixed-assets", permission: "acc_fixed_assets", icon: Building, description: "Asset register and yearly depreciation schedule." },
            { label: "Financial Year Closing", title: "Year End", href: "/app/accounting/financial-years", permission: "acc_year_end", icon: CalendarCheck, description: "Close a year: profit to Retained Earnings, closing stock carried forward, year locked." },
            { label: "Audit Trail", href: "/app/accounting/audit-trail", permission: "acc_audit_trail", icon: History, description: "Who changed what in the books, and when." },
            { label: "Accounting Settings", href: "/app/accounting/settings", permission: "acc_settings", icon: Settings2, description: "Books start date, period lock, payment accounts, posting and backup." },
        ],
    },
];

/** Pages reached from inside other pages (not listed in the sidebar). */
const EXTRA_PAGES: AccountingPage[] = [
    { label: "Receipt / Payment", title: "New Receipt / Payment", href: "/app/accounting/settlements/new", permission: "acc_receipts_payments", icon: ArrowLeftRight, description: "Record money received or paid and settle it against unpaid bills." },
];

const ALL_PAGES = [...ACCOUNTING_MENU.flatMap((g) => g.items), ...EXTRA_PAGES];

/** Every Accounting page permission, in menu order */
export { ACCOUNTING_PERMISSION_KEYS } from "@/lib/permissions";

/**
 * The permission needed to open an Accounting page, or null when any Accounting permission is enough
 * (index pages that just forward elsewhere).
 */
export function accountingPermissionFor(pathname: string): string | null {
    const exact = ALL_PAGES.find((p) => p.href === pathname);
    const page = exact ?? ALL_PAGES
        .filter((p) => p.href !== "/app/accounting" && pathname.startsWith(`${p.href}/`))
        .sort((a, b) => b.href.length - a.href.length)[0];
    return page?.permission ?? null;
}

/** Heading and description for the current accounting page. */
export function accountingPageFor(pathname: string): { title: string; description: string } {
    const exact = ALL_PAGES.find((p) => p.href === pathname);
    const page = exact ?? ALL_PAGES
        .filter((p) => p.href !== "/app/accounting" && pathname.startsWith(`${p.href}/`))
        .sort((a, b) => b.href.length - a.href.length)[0];
    return page ? { title: page.title ?? page.label, description: page.description } : { title: "Accounting", description: "Books of account." };
}
