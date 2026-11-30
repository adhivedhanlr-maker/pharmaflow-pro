import { Body, Controller, Get, Param, Patch, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { GroupsService } from './groups.service';

@Controller('accounting/groups')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_chart_of_accounts')
export class GroupsController {
    constructor(
        private readonly groups: GroupsService,
        private readonly audit: AuditLogService,
    ) { }

    @Get()
    @AccountingAccess()
    getChart(@Request() req: any) {
        return this.groups.getChart(req.user.tenantId);
    }

    @Post()
    async createGroup(@Body() body: any, @Request() req: any) {
        const group = await this.groups.createGroup(req.user.tenantId, { name: body?.name, parentId: body?.parentId });
        await logAccounting(this.audit, req, AuditAction.CREATE_ACCOUNT_GROUP, 'AccountGroup', group.id, { name: group.name, parentId: group.parentId });
        return group;
    }

    @Patch(':id')
    async updateGroup(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const input = { name: body?.name, parentId: body?.parentId, isActive: body?.isActive };
        const group = await this.groups.updateGroup(req.user.tenantId, id, input);
        await logAccounting(this.audit, req, AuditAction.UPDATE_ACCOUNT_GROUP, 'AccountGroup', id, input);
        return group;
    }
}
