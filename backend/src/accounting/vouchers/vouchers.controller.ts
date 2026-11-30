import { Body, Controller, Get, Param, Post, Put, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { RolesGuard } from '../../auth/roles.guard';
import { AccountingAccess, AccountingAccessGuard } from '../common/accounting-access.guard';
import { AuditAction, AuditLogService } from '../../audit/audit-log.service';
import { logAccounting } from '../common/accounting-audit';
import { listParams } from '../common/list-query';
import { VoucherInput, VouchersService } from './vouchers.service';

function pickVoucherInput(body: any): VoucherInput {
    const { type, date, narration, reference, lines } = body ?? {};
    return {
        type, date, narration, reference,
        lines: Array.isArray(lines)
            ? lines.map((l: any) => ({ ledgerId: l?.ledgerId, debit: l?.debit, credit: l?.credit, narration: l?.narration }))
            : lines,
    };
}

@Controller('accounting/vouchers')
@UseGuards(JwtAuthGuard, AccountingAccessGuard, RolesGuard)
@AccountingAccess('acc_vouchers')
export class VouchersController {
    constructor(
        private readonly vouchers: VouchersService,
        private readonly audit: AuditLogService,
    ) { }

    private log(req: any, action: AuditAction, id: string, details: unknown) {
        return logAccounting(this.audit, req, action, 'Voucher', id, details);
    }

    /** ?page=&pageSize=10|25|50|100&sortBy=date|number|type|amount|status&sortDir=&search=&type=&status=&from=&to= */
    @Get()
    list(@Request() req: any, @Query() q: Record<string, string>) {
        return this.vouchers.list(req.user.tenantId, { ...listParams(q), type: q.type, status: q.status, from: q.from, to: q.to });
    }

    @Get(':id')
    @AccountingAccess()
    get(@Param('id') id: string, @Request() req: any) {
        return this.vouchers.get(req.user.tenantId, id);
    }

    /** body.action: "post" to post immediately, anything else saves a draft. */
    @Post()
    @AccountingAccess('acc_voucher_entry', 'acc_vouchers')
    async create(@Body() body: any, @Request() req: any) {
        const post = body?.action === 'post';
        const input = pickVoucherInput(body);
        const voucher = await this.vouchers.create(req.user.tenantId, req.user.userId, input, post);
        await this.log(req, post ? AuditAction.POST_VOUCHER : AuditAction.CREATE_VOUCHER, voucher.id, {
            number: voucher.number, type: voucher.type, date: input.date, total: voucher.totalAmount.toString(), status: voucher.status,
        });
        return voucher;
    }

    @Put(':id')
    @AccountingAccess('acc_voucher_entry', 'acc_vouchers')
    async update(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const input = pickVoucherInput(body);
        const voucher = await this.vouchers.updateDraft(req.user.tenantId, id, input);
        await this.log(req, AuditAction.UPDATE_VOUCHER, id, { type: voucher.type, date: input.date, total: voucher.totalAmount.toString() });
        return voucher;
    }

    @Post(':id/post')
    @AccountingAccess('acc_voucher_entry', 'acc_vouchers')
    async post(@Param('id') id: string, @Request() req: any) {
        const voucher = await this.vouchers.postDraft(req.user.tenantId, req.user.userId, id);
        await this.log(req, AuditAction.POST_VOUCHER, id, { number: voucher.number, total: voucher.totalAmount.toString() });
        return voucher;
    }

    @Post(':id/cancel')
    async cancel(@Param('id') id: string, @Body() body: any, @Request() req: any) {
        const voucher = await this.vouchers.cancel(req.user.tenantId, req.user.userId, id, body?.reason, body?.reversalDate);
        await this.log(req, AuditAction.CANCEL_VOUCHER, id, {
            number: voucher.number, reason: body?.reason ?? null, reversal: voucher.reversedBy?.number ?? null,
        });
        return voucher;
    }
}
