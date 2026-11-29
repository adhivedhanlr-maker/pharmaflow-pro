/** One permission per Accounting page, in sidebar order (same list as the backend's ACCOUNTING_PERMISSIONS) */
export const ACCOUNTING_PERMISSION_KEYS: string[] = [
    'acc_dashboard', 'acc_chart_of_accounts', 'acc_ledgers',
    'acc_voucher_entry', 'acc_vouchers', 'acc_receipts_payments', 'acc_cheques',
    'acc_day_book', 'acc_cash_book', 'acc_bank_book', 'acc_general_ledger', 'acc_customer_ledger', 'acc_supplier_ledger', 'acc_cash_bank_summary',
    'acc_trial_balance', 'acc_profit_loss', 'acc_balance_sheet', 'acc_cash_flow', 'acc_closing_stock',
    'acc_outstanding', 'acc_bank_reconciliation', 'acc_gst', 'acc_fixed_assets', 'acc_year_end', 'acc_audit_trail', 'acc_settings',
];

export const PERMISSIONS = {
    BILLING: 'billing',
    PURCHASES: 'purchases',
    STOCK: 'stock',
    REPORTS: 'reports',
    PARTIES: 'parties',
    RETURNS: 'returns',
    SALES_HISTORY: 'sales_history',
} as const;

export type Permission = typeof PERMISSIONS[keyof typeof PERMISSIONS];

export const PERMISSION_LABELS: Record<Permission, { label: string; description: string }> = {
    billing: { label: 'Create Bills / Invoices', description: 'Access the billing page and create invoices' },
    purchases: { label: 'Make Purchases', description: 'Add and manage purchase entries' },
    stock: { label: 'Manage Stock', description: 'View and manage inventory stock' },
    reports: { label: 'View Reports', description: 'Access reports and download GST statements' },
    parties: { label: 'Manage Parties', description: 'Add and edit customers and suppliers' },
    returns: { label: 'Process Returns', description: 'Handle product returns' },
    sales_history: { label: 'View Sales History', description: 'View past invoices and sales records' },
};

export const ALL_PERMISSIONS = Object.values(PERMISSIONS) as Permission[];

/** Hardcoded role defaults — used as fallback if backend returns no custom config */
export const ROLE_DEFAULTS: Record<string, Permission[]> = {
    ADMIN: [...ALL_PERMISSIONS, ...ACCOUNTING_PERMISSION_KEYS] as Permission[],
    DEVELOPER: [...ALL_PERMISSIONS, ...ACCOUNTING_PERMISSION_KEYS] as Permission[],
    // Accounting: money collection and customer follow-up (keep in step with the backend's ROLE_DEFAULTS)
    BILLING_OPERATOR: ['billing', 'parties', 'sales_history', 'returns', 'acc_receipts_payments', 'acc_cheques', 'acc_customer_ledger', 'acc_outstanding'] as Permission[],
    WAREHOUSE_MANAGER: ['purchases', 'stock', 'returns'],
    ACCOUNTANT: ['reports', 'sales_history', 'parties', ...ACCOUNTING_PERMISSION_KEYS] as Permission[],
    SALES_REP: [],
};

/**
 * Returns the effective permissions for a user.
 * - If user has a non-empty `permissions` array, use those (per-user override).
 * - Otherwise fall back to the role's permissions map from the server (or hardcoded defaults).
 */
export function getEffectivePermissions(
    userPermissions: string[],
    role: string,
    rolePermissionsMap: Record<string, string[]>,
): Permission[] {
    if (userPermissions && userPermissions.length > 0) {
        return userPermissions as Permission[];
    }
    return (rolePermissionsMap[role] ?? ROLE_DEFAULTS[role] ?? []) as Permission[];
}

export function hasPermission(
    permission: Permission,
    userPermissions: string[],
    role: string,
    rolePermissionsMap: Record<string, string[]>,
): boolean {
    if (role === 'ADMIN' || role === 'DEVELOPER') return true;
    const effective = getEffectivePermissions(userPermissions, role, rolePermissionsMap);
    return effective.includes(permission);
}
