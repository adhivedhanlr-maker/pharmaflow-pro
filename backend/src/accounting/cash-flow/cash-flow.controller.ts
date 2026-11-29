import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { CashFlowService } from './cash-flow.service';

@Controller('accounting/cash-flow')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_cash_flow')
export class CashFlowController {
    constructor(private readonly cashFlow: CashFlowService) { }

    @Get()
    statement(@Request() req: any, @Query('from') from?: string, @Query('to') to?: string) {
        return this.cashFlow.statement(req.user.tenantId, { from, to });
    }
}
