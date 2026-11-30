import { Body, Controller, Get, Param, Post, Request, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { Roles } from '../../auth/roles.decorator';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { FinancialYearsService } from './financial-years.service';

@Controller('accounting/financial-years')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess()
export class FinancialYearsController {
    constructor(
        private readonly years: FinancialYearsService,
        private readonly audit: AuditLogService,
    ) { }

    @Get()
    list(@Request() req: any) {
        return this.years.list(req.user.tenantId);
    }

    @Post(':code/close')
    @Roles(Role.ADMIN)
    @Throttle({ default: { ttl: 60000, limit: 5 } })
    async close(@Param('code') code: string, @Request() req: any) {
        const result = await this.years.close(req.user.tenantId, req.user.userId, code);
        await logAccounting(this.audit, req, AuditAction.CLOSE_FINANCIAL_YEAR, 'FinancialYear', code, result);
        return result;
    }

    @Post(':code/reopen')
    @Roles(Role.ADMIN)
    @Throttle({ default: { ttl: 60000, limit: 5 } })
    async reopen(@Param('code') code: string, @Body() body: any, @Request() req: any) {
        const result = await this.years.reopen(req.user.tenantId, req.user.userId, code, body?.reason);
        await logAccounting(this.audit, req, AuditAction.REOPEN_FINANCIAL_YEAR, 'FinancialYear', code, { ...result, reason: body?.reason ?? null });
        return result;
    }
}
