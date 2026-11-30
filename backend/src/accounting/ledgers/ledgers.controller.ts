import { Body, Controller, Get, Param, Patch, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { Roles } from '../../auth/roles.decorator';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { listParams } from '../common/list-query';
import { LedgerInput, LedgersService } from './ledgers.service';

function pickLedgerInput(body: any): LedgerInput {
    const {
        name, code, groupId, openingBalance, openingType,
        bankName, accountNumber, ifsc, branch, gstin, creditDays, notes,
    } = body ?? {};
    return { name, code, groupId, openingBalance, openingType, bankName, accountNumber, ifsc, branch, gstin, creditDays, notes };
}

@Controller('accounting/ledgers')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_ledgers')
export class LedgersController {
    constructor(
        private readonly ledgers: LedgersService,
        private readonly audit: AuditLogService,
    ) { }

    /** ?page=&pageSize=10|25|50|100&sortBy=name|code|group|kind|openingBalance&sortDir=asc|desc&search=&groupId=&kind=&status=active|inactive|all */
    @Get()
    @AccountingAccess()
    listLedgers(@Request() req: any, @Query() q: Record<string, string>) {
        return this.ledgers.listLedgers(req.user.tenantId, {
            ...listParams(q), groupId: q.groupId, kind: q.kind, status: q.status ?? (q.includeInactive === 'true' ? 'all' : undefined),
        });
    }

    // Fixed routes must stay above ':id' so they are not treated as an id.
    @Get('opening-summary')
    openingSummary(@Request() req: any) {
        return this.ledgers.openingSummary(req.user.tenantId);
    }

    @Post('fill-party-openings')
    @Roles(Role.ADMIN)
    @Throttle({ default: { ttl: 60000, limit: 5 } })
    async fillPartyOpenings(@Request() req: any) {
        const result = await this.ledgers.fillPartyOpeningsFromBalances(req.user.tenantId);
        await logAccounting(this.audit, req, AuditAction.FILL_PARTY_OPENING_BALANCES, 'Ledger', 'bulk', result);
        return result;
    }

    @Get(':id')
    @AccountingAccess()
    getLedger(@Param('id') id: string, @Request() req: any) {
        return this.ledgers.getLedger(req.user.tenantId, id);
    }

    @Post()
    @AccountingAccess('acc_ledgers', 'acc_chart_of_accounts')
    async createLedger(@Body() body: any, @Request() req: any) {
        const input = pickLedgerInput(body);
        const ledger = await this.ledgers.createLedger(req.user.tenantId, input);
        await logAccounting(this.audit, req, AuditAction.CREATE_LEDGER, 'Ledger', ledger.id, input);
        return ledger;
    }

    @Put(':id')
    async updateLedger(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const input = pickLedgerInput(body);
        const before = await this.ledgers.getLedger(req.user.tenantId, id);
        const ledger = await this.ledgers.updateLedger(req.user.tenantId, id, input);
        await logAccounting(this.audit, req, AuditAction.UPDATE_LEDGER, 'Ledger', id, {
            changes: input,
            before: { name: before.name, groupId: before.groupId, openingBalance: before.openingBalance.toString(), openingType: before.openingType },
        });
        return ledger;
    }

    @Patch(':id/active')
    async setLedgerActive(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const isActive = body?.isActive === true;
        const ledger = await this.ledgers.setLedgerActive(req.user.tenantId, id, isActive);
        await logAccounting(this.audit, req, AuditAction.UPDATE_LEDGER, 'Ledger', id, { isActive });
        return ledger;
    }
}
