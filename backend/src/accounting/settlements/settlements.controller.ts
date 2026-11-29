import { Body, Controller, Get, Param, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { listParams } from '../common/list-query';
import { SettlementDirection, SettlementInput, SettlementsService } from './settlements.service';

function pickSettlementInput(body: any): SettlementInput {
    const { partyLedgerId, date, mode, moneyLedgerId, amount, reference, narration, cheque, allocations } = body ?? {};
    return {
        partyLedgerId, date, mode, moneyLedgerId, amount, reference, narration,
        cheque: cheque ? { number: cheque.number, date: cheque.date, drawerBank: cheque.drawerBank } : undefined,
        allocations: Array.isArray(allocations)
            ? allocations.map((a: any) => ({ billType: a?.billType, billId: a?.billId, amount: a?.amount }))
            : undefined,
    };
}

@Controller('accounting/settlements')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_receipts_payments')
export class SettlementsController {
    constructor(
        private readonly settlements: SettlementsService,
        private readonly audit: AuditLogService,
    ) { }

    /** ?page=&pageSize=&sortBy=date|number|type|amount&sortDir=&search=&direction=&partyLedgerId=&from=&to= */
    @Get()
    list(@Request() req: any, @Query() q: Record<string, string>) {
        return this.settlements.list(req.user.tenantId, { ...listParams(q), direction: q.direction, partyLedgerId: q.partyLedgerId, from: q.from, to: q.to });
    }

    /** Open bills, due dates and balance for a customer or supplier ledger. */
    @Get('outstanding/:ledgerId')
    outstanding(@Param('ledgerId') ledgerId: string, @Request() req: any) {
        return this.settlements.outstanding(req.user.tenantId, ledgerId);
    }

    @Post('receipt')
    receipt(@Body() body: any, @Request() req: any) {
        return this.record('RECEIPT', body, req);
    }

    @Post('payment')
    payment(@Body() body: any, @Request() req: any) {
        return this.record('PAYMENT', body, req);
    }

    @Post(':voucherId/cancel')
    async cancel(@Param('voucherId') voucherId: string, @Body() body: any, @Request() req: any) {
        const result = await this.settlements.cancel(req.user.tenantId, req.user.userId, voucherId, body?.reason);
        await logAccounting(this.audit, req, AuditAction.CANCEL_VOUCHER, 'Voucher', voucherId, { settlement: true, reason: body?.reason ?? null });
        return result;
    }

    private async record(direction: SettlementDirection, body: any, req: any) {
        const input = pickSettlementInput(body);
        const result = await this.settlements.record(req.user.tenantId, req.user.userId, direction, input);
        await logAccounting(this.audit, req, AuditAction.POST_VOUCHER, result.voucherId ? 'Voucher' : 'Cheque', result.voucherId ?? result.chequeId ?? '', {
            direction, partyLedgerId: input.partyLedgerId, amount: input.amount, mode: input.mode,
            chequeNumber: input.cheque?.number ?? null, postDated: result.postDated, bills: input.allocations?.length ?? 0,
        });
        return result;
    }
}
