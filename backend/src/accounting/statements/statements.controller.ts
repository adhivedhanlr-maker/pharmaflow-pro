import { Body, Controller, Delete, Get, Put, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { listParams } from '../common/list-query';
import { StatementsService } from './statements.service';

@Controller('accounting/statements')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_trial_balance')
export class StatementsController {
    constructor(
        private readonly statements: StatementsService,
        private readonly audit: AuditLogService,
    ) { }

    @Get('trial-balance')
    @AccountingAccess('acc_trial_balance')
    trialBalance(@Request() req: any, @Query() q: Record<string, string>) {
        // ?page=&pageSize=&sortBy=code|name|group|opening|debit|credit|closing&sortDir=&search=&from=&to=&includeZero=
        return this.statements.trialBalance(req.user.tenantId, { ...listParams(q), from: q.from, to: q.to, includeZero: q.includeZero === 'true' });
    }

    @Get('profit-and-loss')
    @AccountingAccess('acc_profit_loss')
    profitAndLoss(@Request() req: any, @Query('from') from?: string, @Query('to') to?: string) {
        return this.statements.profitAndLoss(req.user.tenantId, { from, to });
    }

    @Get('balance-sheet')
    @AccountingAccess('acc_balance_sheet')
    balanceSheet(@Request() req: any, @Query('asOf') asOf?: string) {
        return this.statements.balanceSheet(req.user.tenantId, { asOf });
    }

    @Get('closing-stock')
    @AccountingAccess('acc_closing_stock')
    getClosingStock(@Request() req: any, @Query('asOf') asOf?: string) {
        return this.statements.getClosingStock(req.user.tenantId, asOf);
    }

    @Put('closing-stock')
    @AccountingAccess('acc_closing_stock')
    async saveClosingStock(@Body() body: any, @Request() req: any) {
        const input = { asOf: body?.asOf, value: body?.value, useLive: body?.useLive === true, note: body?.note };
        const result = await this.statements.saveClosingStock(req.user.tenantId, req.user.userId, input);
        await logAccounting(this.audit, req, AuditAction.UPDATE_ACCOUNTING_SETTINGS, 'ClosingStock', result.asOf, result);
        return result;
    }

    @Delete('closing-stock')
    @AccountingAccess('acc_closing_stock')
    async deleteClosingStock(@Request() req: any, @Query('asOf') asOf?: string) {
        const result = await this.statements.deleteClosingStock(req.user.tenantId, asOf);
        await logAccounting(this.audit, req, AuditAction.UPDATE_ACCOUNTING_SETTINGS, 'ClosingStock', asOf ?? '', { deleted: true });
        return result;
    }
}
