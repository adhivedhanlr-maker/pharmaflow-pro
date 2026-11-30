import { BadRequestException } from '@nestjs/common';
import { AccountNature, Prisma } from '@prisma/client';

/** Asset and expense accounts normally carry a debit balance; the rest a credit balance. */
export const DEBIT_NATURES: AccountNature[] = ['ASSET', 'EXPENSE'];

export const ZERO = new Prisma.Decimal(0);

export function requireTenant(tenantId?: string): string {
    if (!tenantId) throw new BadRequestException('Tenant context required');
    return tenantId;
}

/** Parses a rupee amount into an exact Decimal. Rejects negatives, >2 decimals and absurd sizes. */
export function parseMoney(value: unknown, field = 'Amount'): Prisma.Decimal {
    if (value === undefined || value === null || value === '') return new Prisma.Decimal(0);
    const text = typeof value === 'number' ? value.toString() : String(value).trim();
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(text)) {
        throw new BadRequestException(`${field} must be a positive amount with at most 2 decimal places.`);
    }
    return new Prisma.Decimal(text);
}

/** Trims text and cuts it to a maximum length. Empty text becomes null. */
export function cleanText(value: unknown, max = 200): string | null {
    if (value === undefined || value === null) return null;
    const text = String(value).trim();
    return text ? text.slice(0, max) : null;
}

/** Indian financial year code for a date, e.g. 2026-11-06 -> "2627". */
export function financialYearOf(date: Date): string {
    const month = date.getUTCMonth() + 1;
    const year = date.getUTCFullYear();
    const start = month >= 4 ? year : year - 1;
    return `${String(start).slice(-2)}${String(start + 1).slice(-2)}`;
}

/** Parses "YYYY-MM-DD" into a UTC midnight Date. */
export function parseYmd(value: unknown, label = 'Date'): Date {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new BadRequestException(`${label} is required (YYYY-MM-DD)`);
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
        throw new BadRequestException(`${label}: invalid date`);
    }
    return date;
}

/** Formats a Date as YYYY-MM-DD. */
export const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** The calendar day in India (IST, UTC+5:30) for a timestamp, as UTC midnight. */
export function indiaDay(at: Date): Date {
    const ist = new Date(at.getTime() + 330 * 60 * 1000);
    return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
}
