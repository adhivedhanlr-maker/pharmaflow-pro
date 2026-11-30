import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export const ALL_PERMISSIONS = [
    'billing',
    'purchases',
    'stock',
    'reports',
    'parties',
    'returns',
    'sales_history',
] as const;

export type Permission = typeof ALL_PERMISSIONS[number];

/** One permission per Accounting page (same pages as the Accounting sidebar menu) */
export const ACCOUNTING_PERMISSIONS = [
    'acc_dashboard', 'acc_chart_of_accounts', 'acc_ledgers',
    'acc_voucher_entry', 'acc_vouchers', 'acc_receipts_payments', 'acc_cheques',
    'acc_day_book', 'acc_cash_book', 'acc_bank_book', 'acc_general_ledger', 'acc_customer_ledger', 'acc_supplier_ledger', 'acc_cash_bank_summary',
    'acc_trial_balance', 'acc_profit_loss', 'acc_balance_sheet', 'acc_cash_flow', 'acc_closing_stock',
    'acc_outstanding', 'acc_bank_reconciliation', 'acc_gst', 'acc_fixed_assets', 'acc_year_end', 'acc_audit_trail', 'acc_settings',
] as const;

export type AccountingPermission = typeof ACCOUNTING_PERMISSIONS[number];

/**
 * Saved with every permission list edited on the Role Permissions page once Accounting switches exist.
 * A saved list WITHOUT it is older than the Accounting switches, so its Accounting part comes from the defaults
 * (Accountants keep full Accounting after this update, with no data migration needed).
 */
export const ACCOUNTING_CONFIGURED = 'acc_configured';

/** Roles whose permissions can be configured (Admin and Developer always have everything) */
export const EDITABLE_ROLES = ['BILLING_OPERATOR', 'WAREHOUSE_MANAGER', 'ACCOUNTANT', 'SALES_REP'];

/** Hardcoded defaults — used when no DB entry exists for a role */
export const ROLE_DEFAULTS: Record<string, string[]> = {
    ADMIN: [...ALL_PERMISSIONS, ...ACCOUNTING_PERMISSIONS],
    DEVELOPER: [...ALL_PERMISSIONS, ...ACCOUNTING_PERMISSIONS],
    // Accounting: money collection and customer follow-up
    BILLING_OPERATOR: ['billing', 'parties', 'sales_history', 'returns', 'acc_receipts_payments', 'acc_cheques', 'acc_customer_ledger', 'acc_outstanding'],
    WAREHOUSE_MANAGER: ['purchases', 'stock', 'returns'],
    ACCOUNTANT: ['reports', 'sales_history', 'parties', ...ACCOUNTING_PERMISSIONS],
    SALES_REP: [],
};

const isAccounting = (p: string) => (ACCOUNTING_PERMISSIONS as readonly string[]).includes(p);
const isAdminLike = (role?: string | null) => role === 'ADMIN' || role === 'DEVELOPER';

/** Gives an older saved list (without the marker) the role's default Accounting permissions. */
function withAccounting(list: string[], role: string): string[] {
    if (list.includes(ACCOUNTING_CONFIGURED)) return list.filter((p) => p !== ACCOUNTING_CONFIGURED);
    const defaults = (ROLE_DEFAULTS[role] ?? []).filter(isAccounting);
    return [...list.filter((p) => !isAccounting(p)), ...defaults];
}

@Injectable()
export class PermissionsService {
    constructor(private prisma: PrismaService) { }

    /** Returns the effective permissions map for all roles for a tenant */
    async getRolePermissions(tenantId: string): Promise<Record<string, string[]>> {
        const stored = await this.prisma.rolePermission.findMany({
            where: { tenantId },
        });

        const map: Record<string, string[]> = { ...ROLE_DEFAULTS };
        for (const entry of stored) {
            map[entry.role] = withAccounting(entry.permissions, entry.role);
        }
        return map;
    }

    /**
     * What this user may actually use.
     * - Billing, stock, etc.: their own per-user list if one is set (Users page), else their role's list.
     * - Accounting pages: always from their role (Settings → Role Permissions), unless a per-user list was
     *   saved with Accounting switches.
     */
    async effectivePermissions(tenantId: string | null | undefined, userId: string | null | undefined, role: string | null | undefined): Promise<string[]> {
        if (!role) return [];
        if (isAdminLike(role)) return [...ALL_PERMISSIONS, ...ACCOUNTING_PERMISSIONS];
        if (!tenantId) return [];

        const [user, stored] = await Promise.all([
            userId ? this.prisma.user.findFirst({ where: { id: userId, tenantId }, select: { permissions: true } }) : null,
            this.prisma.rolePermission.findFirst({ where: { tenantId, role }, select: { permissions: true } }),
        ]);
        const roleList = withAccounting(stored ? stored.permissions : (ROLE_DEFAULTS[role] ?? []), role);
        const userList = user?.permissions ?? [];
        if (!userList.length) return roleList;

        const general = userList.filter((p) => !isAccounting(p) && p !== ACCOUNTING_CONFIGURED);
        const accounting = userList.includes(ACCOUNTING_CONFIGURED) ? userList.filter(isAccounting) : roleList.filter(isAccounting);
        return [...general, ...accounting];
    }

    /** Upserts permissions for a single role */
    async updateRolePermissions(tenantId: string, role: string, permissions: string[]) {
        if (!EDITABLE_ROLES.includes(role)) throw new BadRequestException('This role cannot be changed');
        const known: readonly string[] = [...ALL_PERMISSIONS, ...ACCOUNTING_PERMISSIONS];
        const clean = [...new Set(permissions.filter((p) => known.includes(p))), ACCOUNTING_CONFIGURED];
        const saved = await this.prisma.rolePermission.upsert({
            where: { tenantId_role: { tenantId, role } },
            update: { permissions: clean },
            create: { tenantId, role, permissions: clean },
        });
        return { ...saved, permissions: withAccounting(saved.permissions, role) };
    }

    /** Resets a role back to system defaults by deleting the DB override */
    async resetRolePermissions(tenantId: string, role: string) {
        if (!EDITABLE_ROLES.includes(role)) throw new BadRequestException('This role cannot be changed');
        await this.prisma.rolePermission.deleteMany({
            where: { tenantId, role },
        });
        return { role, permissions: ROLE_DEFAULTS[role] ?? [] };
    }
}
