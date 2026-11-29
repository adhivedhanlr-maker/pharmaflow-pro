import { Body, Controller, Get, Put, Request, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { Roles } from '../../auth/roles.decorator';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { AccountingSettingsService } from './settings.service';

@Controller('accounting/settings')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess()
export class AccountingSettingsController {
    constructor(
        private readonly settings: AccountingSettingsService,
        private readonly audit: AuditLogService,
    ) { }

    @Get()
    getSettings(@Request() req: any) {
        return this.settings.getSettings(req.user.tenantId);
    }

    @Put()
    @Roles(Role.ADMIN)
    async updateSettings(@Body() body: any, @Request() req: any) {
        const input = { booksStartDate: body?.booksStartDate, lockedUntil: body?.lockedUntil };
        const result = await this.settings.updateSettings(req.user.tenantId, input);
        await logAccounting(this.audit, req, AuditAction.UPDATE_ACCOUNTING_SETTINGS, 'AccountingSettings', result.id, input);
        return result;
    }

    @Put('payment-ledgers')
    @Roles(Role.ADMIN)
    async updatePaymentLedgers(@Body() body: any, @Request() req: any) {
        const input = { upiLedgerId: body?.upiLedgerId, cardLedgerId: body?.cardLedgerId, bankTransferLedgerId: body?.bankTransferLedgerId };
        const result = await this.settings.updatePaymentLedgers(req.user.tenantId, input);
        await logAccounting(this.audit, req, AuditAction.UPDATE_ACCOUNTING_SETTINGS, 'AccountingSettings', result.id, input);
        return result;
    }
}
