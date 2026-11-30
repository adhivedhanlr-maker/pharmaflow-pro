import { Body, Controller, Get, Param, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { listParams } from '../common/list-query';
import { ChequesService } from './cheques.service';

@Controller('accounting/cheques')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_cheques')
export class ChequesController {
    constructor(
        private readonly cheques: ChequesService,
        private readonly audit: AuditLogService,
    ) { }

    /** ?page=&pageSize=&sortBy=date|number|party|amount|status&sortDir=&search=&direction=&status=&from=&to= */
    @Get()
    list(@Request() req: any, @Query() q: Record<string, string>) {
        return this.cheques.list(req.user.tenantId, { ...listParams(q), direction: q.direction, status: q.status, from: q.from, to: q.to });
    }

    @Post(':id/accept')
    async accept(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const result = await this.cheques.accept(req.user.tenantId, req.user.userId, id, { date: body?.date });
        await this.log(req, id, 'accept', { date: body?.date ?? null });
        return result;
    }

    @Post(':id/deposit')
    async deposit(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const result = await this.cheques.deposit(req.user.tenantId, id, { bankLedgerId: body?.bankLedgerId, date: body?.date });
        await this.log(req, id, 'deposit', { bankLedgerId: body?.bankLedgerId, date: body?.date ?? null });
        return result;
    }

    @Post(':id/clear')
    async clear(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const result = await this.cheques.clear(req.user.tenantId, req.user.userId, id, { bankLedgerId: body?.bankLedgerId, date: body?.date });
        await this.log(req, id, 'clear', { bankLedgerId: body?.bankLedgerId ?? null, date: body?.date ?? null });
        return result;
    }

    @Post(':id/bounce')
    async bounce(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const result = await this.cheques.bounce(req.user.tenantId, req.user.userId, id, { date: body?.date, reason: body?.reason });
        await this.log(req, id, 'bounce', { date: body?.date ?? null, reason: body?.reason ?? null });
        return result;
    }

    @Post(':id/cancel')
    async cancel(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const result = await this.cheques.cancelPdc(req.user.tenantId, id, { reason: body?.reason });
        await this.log(req, id, 'cancel', { reason: body?.reason ?? null });
        return result;
    }

    private log(req: any, id: string, step: string, details: Record<string, unknown>) {
        return logAccounting(this.audit, req, AuditAction.UPDATE_VOUCHER, 'Cheque', id, { step, ...details });
    }
}
