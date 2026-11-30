import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ZERO, indiaDay, requireTenant, ymd } from '../common/accounting.utils';
import { BooksService } from '../books/books.service';
import { OutstandingService } from '../outstanding/outstanding.service';
import { InvoicePostingService } from '../posting/invoice-posting.service';
import { AccountingSetupService } from '../setup/accounting-setup.service';
import { StatementsService } from '../statements/statements.service';

/**
 * One-screen summary of the books. Every figure comes from the same services as the full reports,
 * so the dashboard always agrees with them.
 */
@Injectable()
export class AccountingDashboardService {
    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
        private books: BooksService,
        private outstanding: OutstandingService,
        private statements: StatementsService,
        private posting: InvoicePostingService,
    ) { }

    async summary(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const today = indiaDay(new Date());
        const settings = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        if (!settings?.booksStartDate) {
            return { ready: false as const, today: ymd(today) };
        }

        const fyStartYear = today.getUTCMonth() + 1 >= 4 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
        const fyStart = new Date(Date.UTC(fyStartYear, 3, 1));
        const yearFrom = fyStart < settings.booksStartDate ? settings.booksStartDate : fyStart;
        const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
        const monthFrom = monthStart < settings.booksStartDate ? settings.booksStartDate : monthStart;

        const [cash, receivables, payables, month, year, pending, drafts, chequesInHand, pdcDue, recent] = await Promise.all([
            this.books.cashBankSummary(tenantId, { from: ymd(yearFrom), to: ymd(today) }),
            this.outstanding.report(tenantId, { type: 'customers' }),
            this.outstanding.report(tenantId, { type: 'suppliers' }),
            this.statements.computeProfitAndLoss(tenantId, monthFrom, today),
            this.statements.computeProfitAndLoss(tenantId, yearFrom, today),
            this.posting.pendingSummary(tenantId),
            this.prisma.voucher.count({ where: { tenantId, status: 'DRAFT' } }),
            this.prisma.cheque.aggregate({ where: { tenantId, direction: 'RECEIVED', status: { in: ['IN_HAND', 'DEPOSITED'] } }, _sum: { amount: true }, _count: true }),
            this.prisma.cheque.count({ where: { tenantId, status: 'PDC', chequeDate: { lte: today } } }),
            this.prisma.voucher.findMany({
                where: { tenantId, postedAt: { not: null }, reversalOfId: null },
                orderBy: { postedAt: 'desc' },
                take: 8,
                select: { id: true, number: true, type: true, date: true, totalAmount: true, narration: true, status: true },
            }),
        ]);

        const pendingCount = pending.sales + pending.purchases + pending.salesReturns + pending.purchaseReturns;
        const alerts: { level: 'warning' | 'info'; text: string; href: string }[] = [];
        if (pendingCount > 0) alerts.push({ level: 'warning', text: `${pendingCount} invoice(s) / return(s) since the books start date are not posted yet`, href: '/app/accounting/settings' });
        if (Number(receivables.totals.overdue) > 0) alerts.push({ level: 'warning', text: `₹${receivables.totals.overdue} overdue from customers`, href: '/app/accounting/outstanding' });
        if (receivables.overLimitCount > 0) alerts.push({ level: 'warning', text: `${receivables.overLimitCount} customer(s) over their credit limit`, href: '/app/accounting/outstanding' });
        if (pdcDue > 0) alerts.push({ level: 'info', text: `${pdcDue} post-dated cheque(s) are due — accept them`, href: '/app/accounting/cheques' });
        if (drafts > 0) alerts.push({ level: 'info', text: `${drafts} draft voucher(s) not posted`, href: '/app/accounting/vouchers' });
        if (year.stock.closing.source === 'ESTIMATE' || year.stock.closing.source === 'LIVE') {
            alerts.push({ level: 'info', text: 'Profit uses today\'s stock value. Save the closing stock at month / year end for exact figures.', href: '/app/accounting/statements/closing-stock' });
        }

        return {
            ready: true as const,
            today: ymd(today),
            booksStartDate: ymd(settings.booksStartDate),
            lockedUntil: settings.lockedUntil ? ymd(settings.lockedUntil) : null,
            cash: {
                cash: cash.totals.cash,
                bank: cash.totals.bank,
                chequesInHand: { amount: (chequesInHand._sum.amount ?? ZERO).toFixed(2), count: chequesInHand._count },
                accounts: cash.accounts.filter((a) => a.kind !== 'CHEQUES').map((a) => ({ id: a.id, name: a.name, kind: a.kind, closing: a.closing })),
            },
            receivables: { total: receivables.totals.total, overdue: receivables.totals.overdue, d90plus: receivables.totals.d90plus, overLimit: receivables.overLimitCount },
            payables: { total: payables.totals.total, overdue: payables.totals.overdue },
            month: { from: ymd(monthFrom), sales: month.summary.netSales, purchases: month.sections.purchases.total, grossProfit: month.summary.grossProfit, netProfit: month.summary.netProfit, expenses: month.summary.operatingExpenses },
            year: { from: ymd(yearFrom), sales: year.summary.netSales, grossProfit: year.summary.grossProfit, netProfit: year.summary.netProfit },
            alerts,
            recent: recent.map((v) => ({ ...v, date: ymd(v.date), totalAmount: v.totalAmount.toFixed(2) })),
        };
    }
}
