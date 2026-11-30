import { AccountNature, DrCr, LedgerKind } from '@prisma/client';

/**
 * Default Chart of Accounts created for every tenant the first time Accounting is opened.
 * `key` values are stable identifiers the posting engine uses to find ledgers, so users can
 * rename ledgers safely. `locked` ledgers are required by automatic posting and cannot be
 * deactivated or moved to another group.
 */

export interface DefaultGroup {
    key: string;
    name: string;
    nature: AccountNature;
    parent?: string;
    affectsGrossProfit?: boolean;
}

export interface DefaultLedger {
    key: string;
    name: string;
    group: string;
    code: string;
    kind?: LedgerKind;
    locked?: boolean;
    normal?: DrCr;
}

export const DEFAULT_GROUPS: DefaultGroup[] = [
    // Capital & Liabilities
    { key: 'CAPITAL', name: 'Capital Account', nature: 'EQUITY' },
    { key: 'RESERVES', name: 'Reserves & Surplus', nature: 'EQUITY', parent: 'CAPITAL' },
    { key: 'LOANS_LIABILITY', name: 'Loans (Liability)', nature: 'LIABILITY' },
    { key: 'CURRENT_LIABILITIES', name: 'Current Liabilities', nature: 'LIABILITY' },
    { key: 'SUNDRY_CREDITORS', name: 'Sundry Creditors', nature: 'LIABILITY', parent: 'CURRENT_LIABILITIES' },
    { key: 'DUTIES_TAXES', name: 'Duties & Taxes', nature: 'LIABILITY', parent: 'CURRENT_LIABILITIES' },

    // Assets
    { key: 'FIXED_ASSETS', name: 'Fixed Assets', nature: 'ASSET' },
    { key: 'CURRENT_ASSETS', name: 'Current Assets', nature: 'ASSET' },
    { key: 'CASH_IN_HAND', name: 'Cash-in-Hand', nature: 'ASSET', parent: 'CURRENT_ASSETS' },
    { key: 'BANK_ACCOUNTS', name: 'Bank Accounts', nature: 'ASSET', parent: 'CURRENT_ASSETS' },
    { key: 'SUNDRY_DEBTORS', name: 'Sundry Debtors', nature: 'ASSET', parent: 'CURRENT_ASSETS' },
    { key: 'STOCK_IN_HAND', name: 'Stock-in-Hand', nature: 'ASSET', parent: 'CURRENT_ASSETS' },
    { key: 'INPUT_TAX', name: 'Input Tax Credits', nature: 'ASSET', parent: 'CURRENT_ASSETS' },
    { key: 'LOANS_ADVANCES_ASSET', name: 'Loans & Advances (Asset)', nature: 'ASSET', parent: 'CURRENT_ASSETS' },

    // Income
    { key: 'SALES_ACCOUNTS', name: 'Sales Accounts', nature: 'INCOME', affectsGrossProfit: true },
    { key: 'DIRECT_INCOMES', name: 'Direct Incomes', nature: 'INCOME', affectsGrossProfit: true },
    { key: 'INDIRECT_INCOMES', name: 'Indirect Incomes', nature: 'INCOME' },

    // Expenses
    { key: 'PURCHASE_ACCOUNTS', name: 'Purchase Accounts', nature: 'EXPENSE', affectsGrossProfit: true },
    { key: 'DIRECT_EXPENSES', name: 'Direct Expenses', nature: 'EXPENSE', affectsGrossProfit: true },
    { key: 'INDIRECT_EXPENSES', name: 'Indirect Expenses', nature: 'EXPENSE' },
];

export const DEFAULT_LEDGERS: DefaultLedger[] = [
    // A. Capital and Liabilities (3xxx equity, 2xxx liabilities)
    { key: 'CAPITAL', name: 'Capital Account', group: 'CAPITAL', code: '3001' },
    { key: 'PROPRIETOR_CAPITAL', name: "Proprietor's Capital", group: 'CAPITAL', code: '3002' },
    { key: 'DRAWINGS', name: 'Drawings', group: 'CAPITAL', code: '3003' },
    { key: 'OPENING_CAPITAL', name: 'Opening Capital', group: 'CAPITAL', code: '3004' },
    { key: 'OPENING_ADJ', name: 'Opening Balance Adjustment', group: 'CAPITAL', code: '3005', locked: true },
    { key: 'RETAINED_EARNINGS', name: 'Retained Earnings', group: 'RESERVES', code: '3101', locked: true },

    { key: 'BANK_LOAN', name: 'Bank Loan', group: 'LOANS_LIABILITY', code: '2001' },
    { key: 'VEHICLE_LOAN', name: 'Vehicle Loan', group: 'LOANS_LIABILITY', code: '2002' },
    { key: 'BUSINESS_LOAN', name: 'Business Loan', group: 'LOANS_LIABILITY', code: '2003' },
    { key: 'OUTSTANDING_EXPENSES', name: 'Outstanding Expenses', group: 'CURRENT_LIABILITIES', code: '2101' },
    { key: 'SALARY_PAYABLE', name: 'Salary Payable', group: 'CURRENT_LIABILITIES', code: '2102' },
    { key: 'RENT_PAYABLE', name: 'Rent Payable', group: 'CURRENT_LIABILITIES', code: '2103' },
    { key: 'CUSTOMER_ADVANCES', name: 'Advance from Customers', group: 'CURRENT_LIABILITIES', code: '2104' },
    { key: 'OTHER_CURRENT_LIABILITIES', name: 'Other Current Liabilities', group: 'CURRENT_LIABILITIES', code: '2105' },
    { key: 'OUTPUT_CGST', name: 'Output CGST', group: 'DUTIES_TAXES', code: '2201', kind: 'TAX', locked: true },
    { key: 'OUTPUT_SGST', name: 'Output SGST', group: 'DUTIES_TAXES', code: '2202', kind: 'TAX', locked: true },
    { key: 'OUTPUT_IGST', name: 'Output IGST', group: 'DUTIES_TAXES', code: '2203', kind: 'TAX', locked: true },
    { key: 'TDS_PAYABLE', name: 'TDS Payable', group: 'DUTIES_TAXES', code: '2204', kind: 'TAX' },

    // B. Assets (1xxx)
    { key: 'FURNITURE', name: 'Furniture and Fixtures', group: 'FIXED_ASSETS', code: '1001' },
    { key: 'COMPUTERS', name: 'Computer and Printer', group: 'FIXED_ASSETS', code: '1002' },
    { key: 'VEHICLES', name: 'Vehicles', group: 'FIXED_ASSETS', code: '1003' },
    { key: 'MACHINERY', name: 'Machinery and Equipment', group: 'FIXED_ASSETS', code: '1004' },
    { key: 'ACCUMULATED_DEPRECIATION', name: 'Accumulated Depreciation', group: 'FIXED_ASSETS', code: '1005', normal: 'CR' },
    { key: 'CASH', name: 'Cash in Hand', group: 'CASH_IN_HAND', code: '1101', kind: 'CASH', locked: true },
    { key: 'PETTY_CASH', name: 'Petty Cash', group: 'CASH_IN_HAND', code: '1102', kind: 'CASH' },
    { key: 'PAYMENT_CLEARING', name: 'UPI / Card Collections', group: 'BANK_ACCOUNTS', code: '1103', kind: 'BANK', locked: true },
    { key: 'CHEQUES_IN_HAND', name: 'Cheques in Hand', group: 'CURRENT_ASSETS', code: '1201', locked: true },
    { key: 'STOCK', name: 'Stock / Inventory', group: 'STOCK_IN_HAND', code: '1301', kind: 'STOCK', locked: true },
    { key: 'INPUT_CGST', name: 'Input CGST', group: 'INPUT_TAX', code: '1401', kind: 'TAX', locked: true },
    { key: 'INPUT_SGST', name: 'Input SGST', group: 'INPUT_TAX', code: '1402', kind: 'TAX', locked: true },
    { key: 'INPUT_IGST', name: 'Input IGST', group: 'INPUT_TAX', code: '1403', kind: 'TAX', locked: true },
    { key: 'GST_REFUND', name: 'GST Refund Receivable', group: 'INPUT_TAX', code: '1404', kind: 'TAX' },
    { key: 'SUPPLIER_ADVANCES', name: 'Advance to Suppliers', group: 'LOANS_ADVANCES_ASSET', code: '1501' },
    { key: 'SECURITY_DEPOSIT', name: 'Security Deposit', group: 'LOANS_ADVANCES_ASSET', code: '1502' },
    { key: 'PREPAID_EXPENSES', name: 'Prepaid Expenses', group: 'CURRENT_ASSETS', code: '1601' },
    { key: 'OTHER_CURRENT_ASSETS', name: 'Other Current Assets', group: 'CURRENT_ASSETS', code: '1602' },

    // C. Direct Income (4xxx)
    { key: 'SALES', name: 'Sales Account', group: 'SALES_ACCOUNTS', code: '4001' },
    { key: 'SALES_LOCAL', name: 'Local Sales', group: 'SALES_ACCOUNTS', code: '4002', locked: true },
    { key: 'SALES_INTERSTATE', name: 'Interstate Sales', group: 'SALES_ACCOUNTS', code: '4003', locked: true },
    { key: 'SALES_RETURN', name: 'Sales Return', group: 'SALES_ACCOUNTS', code: '4004', locked: true, normal: 'DR' },
    { key: 'SALES_DISCOUNT', name: 'Sales Discount', group: 'SALES_ACCOUNTS', code: '4005', locked: true, normal: 'DR' },
    { key: 'OTHER_DIRECT_INCOME', name: 'Other Direct Income', group: 'DIRECT_INCOMES', code: '4101' },

    // D. Indirect Income (42xx)
    { key: 'INTEREST_RECEIVED', name: 'Interest Received', group: 'INDIRECT_INCOMES', code: '4201' },
    { key: 'DISCOUNT_RECEIVED', name: 'Discount Received', group: 'INDIRECT_INCOMES', code: '4202' },
    { key: 'COMMISSION_RECEIVED', name: 'Commission Received', group: 'INDIRECT_INCOMES', code: '4203' },
    { key: 'DELIVERY_RECOVERED', name: 'Delivery Charges Recovered', group: 'INDIRECT_INCOMES', code: '4204' },
    { key: 'OTHER_INCOME', name: 'Other Income', group: 'INDIRECT_INCOMES', code: '4205' },

    // E. Direct Expenses (5xxx)
    { key: 'PURCHASES', name: 'Purchases Account', group: 'PURCHASE_ACCOUNTS', code: '5001' },
    { key: 'PURCHASE_LOCAL', name: 'Local Purchases', group: 'PURCHASE_ACCOUNTS', code: '5002', locked: true },
    { key: 'PURCHASE_INTERSTATE', name: 'Interstate Purchases', group: 'PURCHASE_ACCOUNTS', code: '5003', locked: true },
    { key: 'PURCHASE_RETURN', name: 'Purchase Return', group: 'PURCHASE_ACCOUNTS', code: '5004', locked: true, normal: 'CR' },
    { key: 'FREIGHT_INWARD', name: 'Freight Inward', group: 'DIRECT_EXPENSES', code: '5101' },
    { key: 'LOADING_UNLOADING', name: 'Loading and Unloading', group: 'DIRECT_EXPENSES', code: '5102' },
    { key: 'DIRECT_LABOUR', name: 'Direct Labour', group: 'DIRECT_EXPENSES', code: '5103' },
    { key: 'OTHER_DIRECT_EXPENSES', name: 'Other Direct Expenses', group: 'DIRECT_EXPENSES', code: '5104' },

    // F. Indirect Expenses (52xx)
    { key: 'SALARY_WAGES', name: 'Salary and Wages', group: 'INDIRECT_EXPENSES', code: '5201' },
    { key: 'OFFICE_RENT', name: 'Office Rent', group: 'INDIRECT_EXPENSES', code: '5202' },
    { key: 'ELECTRICITY', name: 'Electricity Charges', group: 'INDIRECT_EXPENSES', code: '5203' },
    { key: 'TELEPHONE_INTERNET', name: 'Telephone and Internet', group: 'INDIRECT_EXPENSES', code: '5204' },
    { key: 'PRINTING_STATIONERY', name: 'Printing and Stationery', group: 'INDIRECT_EXPENSES', code: '5205' },
    { key: 'CONVEYANCE', name: 'Conveyance and Travelling', group: 'INDIRECT_EXPENSES', code: '5206' },
    { key: 'VEHICLE_FUEL', name: 'Vehicle Fuel and Maintenance', group: 'INDIRECT_EXPENSES', code: '5207' },
    { key: 'DELIVERY_EXPENSES', name: 'Delivery Expenses', group: 'INDIRECT_EXPENSES', code: '5208' },
    { key: 'PACKING_MATERIALS', name: 'Packing Materials', group: 'INDIRECT_EXPENSES', code: '5209' },
    { key: 'REPAIRS', name: 'Repairs and Maintenance', group: 'INDIRECT_EXPENSES', code: '5210' },
    { key: 'BANK_CHARGES', name: 'Bank Charges', group: 'INDIRECT_EXPENSES', code: '5211', locked: true },
    { key: 'INTEREST_ON_LOAN', name: 'Interest on Loan', group: 'INDIRECT_EXPENSES', code: '5212' },
    { key: 'PROFESSIONAL_FEES', name: 'Professional Fees', group: 'INDIRECT_EXPENSES', code: '5213' },
    { key: 'SOFTWARE_EXPENSES', name: 'Accounting Software Expenses', group: 'INDIRECT_EXPENSES', code: '5214' },
    { key: 'ADVERTISEMENT', name: 'Advertisement and Marketing', group: 'INDIRECT_EXPENSES', code: '5215' },
    { key: 'INSURANCE', name: 'Insurance Expenses', group: 'INDIRECT_EXPENSES', code: '5216' },
    { key: 'DEPRECIATION', name: 'Depreciation', group: 'INDIRECT_EXPENSES', code: '5217', locked: true },
    { key: 'STAFF_WELFARE', name: 'Staff Welfare', group: 'INDIRECT_EXPENSES', code: '5218' },
    { key: 'BAD_DEBTS', name: 'Bad Debts', group: 'INDIRECT_EXPENSES', code: '5219', locked: true },
    { key: 'DISCOUNT_ALLOWED', name: 'Discount Allowed', group: 'INDIRECT_EXPENSES', code: '5220', locked: true },
    { key: 'COMMISSION_PAID', name: 'Commission Paid', group: 'INDIRECT_EXPENSES', code: '5221' },
    { key: 'ROUND_OFF', name: 'Round Off', group: 'INDIRECT_EXPENSES', code: '5222', locked: true },
    { key: 'OTHER_EXPENSES', name: 'Other Expenses', group: 'INDIRECT_EXPENSES', code: '5223' },
];
