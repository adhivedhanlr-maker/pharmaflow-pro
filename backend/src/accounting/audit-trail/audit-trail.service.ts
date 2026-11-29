import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditAction } from '../../audit/audit-log.service';
import { parseYmd, requireTenant } from '../common/accounting.utils';
import { ListQueryInput, pageMeta, parseListQuery } from '../common/list-query';

/** Actions that change the books or the documents behind them. */
export const ACCOUNTING_AUDIT_ACTIONS: string[] = [
    AuditAction.CREATE_ACCOUNT_GROUP, AuditAction.UPDATE_ACCOUNT_GROUP,
    AuditAction.CREATE_LEDGER, AuditAction.UPDATE_LEDGER, AuditAction.FILL_PARTY_OPENING_BALANCES,
    AuditAction.UPDATE_ACCOUNTING_SETTINGS,
    AuditAction.CREATE_VOUCHER, AuditAction.UPDATE_VOUCHER, AuditAction.POST_VOUCHER, AuditAction.CANCEL_VOUCHER,
    AuditAction.CLOSE_FINANCIAL_YEAR, AuditAction.REOPEN_FINANCIAL_YEAR, AuditAction.DOWNLOAD_ACCOUNTING_BACKUP,
    // Documents that post to / reverse from the books
    AuditAction.DELETE_SALE, AuditAction.CREATE_PURCHASE, AuditAction.UPDATE_PURCHASE, AuditAction.DELETE_PURCHASE,
];

export const AUDIT_ACTION_LABELS: Record<string, string> = {
    CREATE_ACCOUNT_GROUP: 'Group created',
    UPDATE_ACCOUNT_GROUP: 'Group changed',
    CREATE_LEDGER: 'Ledger created',
    UPDATE_LEDGER: 'Ledger changed',
    FILL_PARTY_OPENING_BALANCES: 'Party opening balances filled',
    UPDATE_ACCOUNTING_SETTINGS: 'Accounting settings / closing stock changed',
    CREATE_VOUCHER: 'Draft voucher saved',
    UPDATE_VOUCHER: 'Voucher / cheque / reconciliation updated',
    POST_VOUCHER: 'Voucher posted',
    CANCEL_VOUCHER: 'Voucher cancelled (reversed)',
    CLOSE_FINANCIAL_YEAR: 'Financial year closed',
    REOPEN_FINANCIAL_YEAR: 'Financial year reopened',
    DOWNLOAD_ACCOUNTING_BACKUP: 'Accounting backup downloaded',
    DELETE_SALE: 'Sales invoice cancelled',
    CREATE_PURCHASE: 'Purchase bill created',
    UPDATE_PURCHASE: 'Purchase bill edited',
    DELETE_PURCHASE: 'Purchase bill cancelled',
};

@Injectable()
export class AuditTrailService {
    constructor(private prisma: PrismaService) { }

    async list(tenantIdArg: string | undefined, q: ListQueryInput & { from?: string; to?: string; action?: string; userId?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const lq = parseListQuery(q, ['at', 'action'] as const, 'at', 'desc');
        const where: Prisma.AuditLogWhereInput = {
            tenantId,
            action: q.action && ACCOUNTING_AUDIT_ACTIONS.includes(q.action) ? q.action : { in: ACCOUNTING_AUDIT_ACTIONS },
        };
        if (q.userId) where.userId = q.userId;
        if (q.from || q.to) {
            where.createdAt = {
                ...(q.from ? { gte: new Date(parseYmd(q.from, 'From date').getTime() - 330 * 60000) } : {}),
                ...(q.to ? { lt: new Date(parseYmd(q.to, 'To date').getTime() + 86400000 - 330 * 60000) } : {}),
            };
        }
        const search = lq.search;
        if (search) {
            where.OR = [
                { entityId: { contains: search, mode: 'insensitive' } },
                { details: { string_contains: search } },
            ];
        }

        const [rows, total] = await Promise.all([
            this.prisma.auditLog.findMany({
                where, skip: lq.skip, take: lq.take,
                orderBy: lq.sortBy === 'action' ? [{ action: lq.sortDir }, { createdAt: 'desc' }] : [{ createdAt: lq.sortDir }],
            }),
            this.prisma.auditLog.count({ where }),
        ]);
        const userIds = [...new Set(rows.map((r) => r.userId))];
        const users = userIds.length
            ? await this.prisma.user.findMany({ where: { id: { in: userIds }, tenantId }, select: { id: true, name: true, role: true } })
            : [];
        const tenantUsers = await this.prisma.user.findMany({ where: { tenantId }, select: { id: true, name: true }, orderBy: { name: 'asc' } });

        return {
            ...pageMeta(lq, total),
            actions: ACCOUNTING_AUDIT_ACTIONS.map((a) => ({ value: a, label: AUDIT_ACTION_LABELS[a] ?? a })),
            users: tenantUsers,
            items: rows.map((r) => {
                const u = users.find((x) => x.id === r.userId);
                return {
                    id: r.id, at: r.createdAt, action: r.action, actionLabel: AUDIT_ACTION_LABELS[r.action] ?? r.action,
                    entity: r.entity, entityId: r.entityId, details: r.details,
                    user: u ? { name: u.name, role: u.role } : { name: 'Unknown user', role: null },
                    ipAddress: r.ipAddress,
                };
            }),
        };
    }
}
