import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditTrailService } from './audit-trail.service';
import { listParams } from '../common/list-query';

@Controller('accounting/audit-trail')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_audit_trail')
export class AuditTrailController {
    constructor(private readonly trail: AuditTrailService) { }

    /** ?page=&pageSize=&sortBy=at|action&sortDir=&search=&from=&to=&action=&userId= */
    @Get()
    list(@Request() req: any, @Query() q: Record<string, string>) {
        return this.trail.list(req.user.tenantId, { ...listParams(q), from: q.from, to: q.to, action: q.action, userId: q.userId });
    }
}
