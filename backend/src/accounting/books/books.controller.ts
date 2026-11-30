import { Controller, Get, Param, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { listParams } from '../common/list-query';
import { BooksService } from './books.service';


@Controller('accounting/books')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_general_ledger')
export class BooksController {
    constructor(private readonly books: BooksService) { }

    /** General Ledger / party statement for one ledger. */
    @Get('ledger/:ledgerId')
    @AccountingAccess('acc_general_ledger', 'acc_cash_book', 'acc_bank_book', 'acc_customer_ledger', 'acc_supplier_ledger')
    ledger(
        @Param('ledgerId') ledgerId: string,
        @Request() req: any,
        @Query() q: Record<string, string>,
    ) {
        // ?page=&pageSize=&sortBy=date|number|debit|credit&sortDir=&search=&from=&to=&showCancelled=
        return this.books.ledgerStatement(req.user.tenantId, ledgerId, { ...listParams(q), from: q.from, to: q.to, showCancelled: q.showCancelled === 'true' });
    }

    /** Day Book; with ?type= it is that voucher type's register (Sales Register, Receipt Register…). */
    @Get('day-book')
    @AccountingAccess('acc_day_book')
    dayBook(@Request() req: any, @Query() q: Record<string, string>) {
        // ?page=&pageSize=&sortBy=date|number|type|amount&sortDir=&search=&from=&to=&type=&showCancelled=
        return this.books.dayBook(req.user.tenantId, { ...listParams(q), from: q.from, to: q.to, type: q.type, showCancelled: q.showCancelled === 'true' });
    }

    /** Cash, bank and cheques-in-hand accounts with opening, in, out and closing. */
    @Get('cash-bank')
    @AccountingAccess('acc_cash_bank_summary')
    cashBank(@Request() req: any, @Query('from') from?: string, @Query('to') to?: string) {
        return this.books.cashBankSummary(req.user.tenantId, { from, to });
    }
}
