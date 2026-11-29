import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { listParams } from '../common/list-query';
import { OutstandingService } from './outstanding.service';

@Controller('accounting/outstanding')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_outstanding')
export class OutstandingController {
    constructor(private readonly outstanding: OutstandingService) { }

    /** ?type=customers|suppliers &groupBy=salesperson &overdueOnly=true &page=&pageSize=&sortBy=name|totalDue|overdue|notDue|d0_30|d31_60|d61_90|d90plus|onAccount|oldest&sortDir=&search= */
    @Get()
    report(@Request() req: any, @Query() q: Record<string, string>) {
        return this.outstanding.report(req.user.tenantId, { ...listParams(q), type: q.type, groupBy: q.groupBy, overdueOnly: q.overdueOnly === 'true' });
    }
}
