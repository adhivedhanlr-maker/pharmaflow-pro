import { Body, Controller, Delete, Get, Param, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { listParams } from '../common/list-query';
import { AssetInput, FixedAssetsService } from './fixed-assets.service';

function pickAsset(body: any): AssetInput {
    const { name, assetLedgerId, purchaseDate, cost, salvageValue, method, ratePercent, openingAccumulated, location, notes, paidFromLedgerId } = body ?? {};
    return { name, assetLedgerId, purchaseDate, cost, salvageValue, method, ratePercent, openingAccumulated, location, notes, paidFromLedgerId };
}

@Controller('accounting/fixed-assets')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_fixed_assets')
export class FixedAssetsController {
    constructor(
        private readonly assets: FixedAssetsService,
        private readonly audit: AuditLogService,
    ) { }

    @Get()
    register(@Request() req: any, @Query() q: Record<string, string>) {
        // ?page=&pageSize=&sortBy=name|ledger|purchaseDate|cost|accumulated|writtenDownValue&sortDir=&search=&includeDisposed=
        return this.assets.register(req.user.tenantId, { ...listParams(q), includeDisposed: q.includeDisposed === 'true' });
    }

    @Get('schedule')
    schedule(@Request() req: any, @Query('fy') fy?: string) {
        return this.assets.schedule(req.user.tenantId, fy);
    }

    @Post('depreciation')
    async postDepreciation(@Body() body: any, @Request() req: any) {
        const result = await this.assets.postDepreciation(req.user.tenantId, req.user.userId, body?.fy);
        await logAccounting(this.audit, req, AuditAction.POST_VOUCHER, 'Voucher', result.voucherId, { depreciation: true, ...result });
        return result;
    }

    @Delete('depreciation')
    async undoDepreciation(@Request() req: any, @Query('fy') fy?: string, @Query('reason') reason?: string) {
        const result = await this.assets.undoDepreciation(req.user.tenantId, req.user.userId, fy, reason);
        await logAccounting(this.audit, req, AuditAction.CANCEL_VOUCHER, 'Voucher', `DEPRECIATION:${fy}`, { reason: reason ?? null });
        return result;
    }

    @Post()
    async create(@Body() body: any, @Request() req: any) {
        const input = pickAsset(body);
        const asset = await this.assets.create(req.user.tenantId, req.user.userId, input);
        await logAccounting(this.audit, req, AuditAction.CREATE_LEDGER, 'FixedAsset', asset.id, input);
        return asset;
    }

    @Put(':id')
    async update(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const input = pickAsset(body);
        const asset = await this.assets.update(req.user.tenantId, id, input);
        await logAccounting(this.audit, req, AuditAction.UPDATE_LEDGER, 'FixedAsset', id, input);
        return asset;
    }

    @Post(':id/dispose')
    async dispose(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const asset = await this.assets.dispose(req.user.tenantId, id, { date: body?.date, note: body?.note });
        await logAccounting(this.audit, req, AuditAction.UPDATE_LEDGER, 'FixedAsset', id, { disposed: true, date: body?.date, note: body?.note ?? null });
        return asset;
    }
}
