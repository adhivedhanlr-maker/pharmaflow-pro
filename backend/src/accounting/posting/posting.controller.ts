import { Controller, Get, Post, Request, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { Roles } from '../../auth/roles.decorator';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { InvoicePostingService } from './invoice-posting.service';

@Controller('accounting/posting')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_settings')
export class PostingController {
    constructor(
        private readonly posting: InvoicePostingService,
        private readonly audit: AuditLogService,
    ) { }

    /** How many sales / purchases / returns since the books start date have no voucher yet. */
    @Get('pending')
    pending(@Request() req: any) {
        return this.posting.pendingSummary(req.user.tenantId);
    }

    /** Posts everything pending (each document only once). */
    @Post('run')
    @Roles(Role.ADMIN)
    @Throttle({ default: { ttl: 60000, limit: 3 } })
    async run(@Request() req: any) {
        const result = await this.posting.postPending(req.user.tenantId, req.user.userId);
        await logAccounting(this.audit, req, AuditAction.POST_VOUCHER, 'Voucher', 'catch-up', {
            posted: result.posted, skipped: result.skipped, failed: result.failed.length,
        });
        return result;
    }
}
