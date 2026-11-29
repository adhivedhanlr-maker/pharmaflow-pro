import { Controller, Get, Request, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { Roles } from '../../auth/roles.decorator';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { BackupService } from './backup.service';

@Controller('accounting/backup')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class BackupController {
    constructor(
        private readonly backup: BackupService,
        private readonly audit: AuditLogService,
    ) { }

    /** Admin only: full JSON copy of this client's accounting data. */
    @Get()
    @Throttle({ default: { ttl: 60000, limit: 3 } })
    async download(@Request() req: any) {
        const result = await this.backup.export(req.user.tenantId);
        await logAccounting(this.audit, req, AuditAction.DOWNLOAD_ACCOUNTING_BACKUP, 'Backup', 'accounting', result.counts);
        return result;
    }
}
