import { Body, Controller, Get, Param, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { listParams } from '../common/list-query';
import { ReconciliationService } from './reconciliation.service';

@Controller('accounting/reconciliation')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_bank_reconciliation')
export class ReconciliationController {
    constructor(
        private readonly reco: ReconciliationService,
        private readonly audit: AuditLogService,
    ) { }

    @Get(':bankLedgerId')
    statement(
        @Param('bankLedgerId') bankLedgerId: string,
        @Request() req: any,
        @Query() q: Record<string, string>,
    ) {
        // ?asOf=&statementBalance=&statementSide= &page=&pageSize=&sortBy=date|number|deposit|withdrawal&sortDir=&search=
        return this.reco.statement(req.user.tenantId, bankLedgerId, { ...listParams(q), asOf: q.asOf, statementBalance: q.statementBalance, statementSide: q.statementSide });
    }

    @Post('mark')
    async mark(@Body() body: any, @Request() req: any) {
        const result = await this.reco.mark(req.user.tenantId, { lineIds: body?.lineIds, bankDate: body?.bankDate ?? null });
        await logAccounting(this.audit, req, AuditAction.UPDATE_VOUCHER, 'BankReconciliation', 'bulk', {
            lines: Array.isArray(body?.lineIds) ? body.lineIds.length : 0, bankDate: body?.bankDate ?? null,
        });
        return result;
    }
}
