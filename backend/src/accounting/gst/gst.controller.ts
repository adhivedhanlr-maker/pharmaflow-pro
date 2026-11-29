import { Body, Controller, Get, Post, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { GstService } from './gst.service';

@Controller('accounting/gst')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_gst')
export class GstController {
    constructor(
        private readonly gst: GstService,
        private readonly audit: AuditLogService,
    ) { }

    @Get('summary')
    summary(@Request() req: any, @Query('from') from?: string, @Query('to') to?: string) {
        return this.gst.summary(req.user.tenantId, { from, to });
    }

    @Post('set-off')
    async setOff(@Body() body: any, @Request() req: any) {
        const voucher = await this.gst.postSetOff(req.user.tenantId, req.user.userId, { to: body?.to });
        await logAccounting(this.audit, req, AuditAction.POST_VOUCHER, 'Voucher', voucher.id, { gstSetOff: true, to: body?.to, number: voucher.number });
        return voucher;
    }
}
