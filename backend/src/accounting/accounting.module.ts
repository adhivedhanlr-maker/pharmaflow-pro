import { Module } from '@nestjs/common';
import { AuditLogModule } from '../audit/audit-log.module';
import { BooksController } from './books/books.controller';
import { BooksService } from './books/books.service';
import { StatementsController } from './statements/statements.controller';
import { StatementsService } from './statements/statements.service';
import { OutstandingController } from './outstanding/outstanding.controller';
import { OutstandingService } from './outstanding/outstanding.service';
import { GstController } from './gst/gst.controller';
import { GstService } from './gst/gst.service';
import { ReconciliationController } from './reconciliation/reconciliation.controller';
import { ReconciliationService } from './reconciliation/reconciliation.service';
import { FinancialYearsController } from './financial-years/financial-years.controller';
import { FinancialYearsService } from './financial-years/financial-years.service';
import { AuditTrailController } from './audit-trail/audit-trail.controller';
import { AuditTrailService } from './audit-trail/audit-trail.service';
import { BackupController } from './backup/backup.controller';
import { BackupService } from './backup/backup.service';
import { FixedAssetsController } from './fixed-assets/fixed-assets.controller';
import { FixedAssetsService } from './fixed-assets/fixed-assets.service';
import { CashFlowController } from './cash-flow/cash-flow.controller';
import { CashFlowService } from './cash-flow/cash-flow.service';
import { AccountingDashboardController } from './dashboard/dashboard.controller';
import { AccountingDashboardService } from './dashboard/dashboard.service';
import { ChequesController } from './cheques/cheques.controller';
import { ChequesService } from './cheques/cheques.service';
import { SettlementsController } from './settlements/settlements.controller';
import { SettlementsService } from './settlements/settlements.service';
import { GroupsController } from './groups/groups.controller';
import { GroupsService } from './groups/groups.service';
import { LedgersController } from './ledgers/ledgers.controller';
import { LedgersService } from './ledgers/ledgers.service';
import { PostingController } from './posting/posting.controller';
import { InvoicePostingService } from './posting/invoice-posting.service';
import { AccountingSettingsController } from './settings/settings.controller';
import { AccountingSettingsService } from './settings/settings.service';
import { AccountingSetupService } from './setup/accounting-setup.service';
import { VouchersController } from './vouchers/vouchers.controller';
import { VouchersService } from './vouchers/vouchers.service';

/**
 * Accounting module. Each part lives in its own folder:
 *   setup/     default chart of accounts + one ledger per customer/supplier
 *   groups/    Chart of Accounts (account groups)        → /accounting/groups
 *   ledgers/   Ledger Masters                            → /accounting/ledgers
 *   settings/  books start, lock date, payment ledgers   → /accounting/settings
 *   vouchers/  double-entry voucher engine               → /accounting/vouchers
 *   posting/   sales / purchase / return posting         → /accounting/posting
 *   settlements/ customer receipts & supplier payments   → /accounting/settlements
 *   cheques/   cheque register (deposit, clear, bounce)  → /accounting/cheques
 *   books/     General Ledger, Day Book, Cash & Bank      → /accounting/books
 *   statements/ Trial Balance, P&L, Balance Sheet, stock   → /accounting/statements
 *   outstanding/ receivables & payables ageing            → /accounting/outstanding
 *   gst/       GST summary and set-off                    → /accounting/gst
 *   reconciliation/ bank reconciliation                   → /accounting/reconciliation
 *   financial-years/ year-end closing / reopening         → /accounting/financial-years
 *   audit-trail/ who changed what in the books            → /accounting/audit-trail
 *   backup/    full accounting data export (admin)        → /accounting/backup
 *   fixed-assets/ asset register & depreciation           → /accounting/fixed-assets
 *   cash-flow/ cash flow statement                        → /accounting/cash-flow
 *   dashboard/ accounting summary                         → /accounting/dashboard
 *   common/    shared helpers (money, dates, audit log)
 */
@Module({
    imports: [AuditLogModule],
    providers: [
        AccountingSetupService,
        GroupsService,
        AccountingSettingsService,
        LedgersService,
        VouchersService,
        InvoicePostingService,
        SettlementsService,
        ChequesService,
        BooksService,
        StatementsService,
        OutstandingService,
        GstService,
        ReconciliationService,
        FinancialYearsService,
        AuditTrailService,
        BackupService,
        FixedAssetsService,
        CashFlowService,
        AccountingDashboardService,
    ],
    controllers: [
        GroupsController,
        LedgersController,
        AccountingSettingsController,
        VouchersController,
        PostingController,
        SettlementsController,
        ChequesController,
        BooksController,
        StatementsController,
        OutstandingController,
        GstController,
        ReconciliationController,
        FinancialYearsController,
        AuditTrailController,
        BackupController,
        FixedAssetsController,
        CashFlowController,
        AccountingDashboardController,
    ],
    // Used by Parties (party ledgers) and Sales / Purchases / Returns (automatic posting).
    exports: [AccountingSetupService, VouchersService, InvoicePostingService],
})
export class AccountingModule { }
