import { Controller, Get, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AccountingDashboardService } from './dashboard.service';

@Controller('accounting/dashboard')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_dashboard')
export class AccountingDashboardController {
    constructor(private readonly dashboard: AccountingDashboardService) { }

    @Get()
    summary(@Request() req: any) {
        return this.dashboard.summary(req.user.tenantId);
    }
}
