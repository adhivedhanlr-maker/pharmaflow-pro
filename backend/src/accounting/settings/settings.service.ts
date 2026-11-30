import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { requireTenant } from '../common/accounting.utils';
import { AccountingSetupService } from '../setup/accounting-setup.service';

/** Books start date, period lock, and which ledgers non-cash sales are posted to. */
@Injectable()
export class AccountingSettingsService {
    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
    ) { }

    async getSettings(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        return this.prisma.accountingSettings.findUnique({ where: { tenantId } });
    }

    async updateSettings(tenantIdArg: string | undefined, body: { booksStartDate?: string | null; lockedUntil?: string | null }) {
        const tenantId = requireTenant(tenantIdArg);
        const parseDate = (value: string | null | undefined, label: string): Date | null | undefined => {
            if (value === undefined) return undefined;
            if (value === null || value === '') return null;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException(`${label}: use the date format YYYY-MM-DD`);
            const date = new Date(`${value}T00:00:00.000Z`);
            if (Number.isNaN(date.getTime())) throw new BadRequestException(`${label}: invalid date`);
            return date;
        };
        const booksStartDate = parseDate(body.booksStartDate, 'Books start date');
        const lockedUntil = parseDate(body.lockedUntil, 'Lock date');

        const current = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        const changingStart = booksStartDate !== undefined && booksStartDate?.getTime() !== current?.booksStartDate?.getTime();

        if (changingStart) {
            const posted = await this.prisma.voucher.findFirst({
                where: { tenantId, postedAt: { not: null } },
                orderBy: { date: 'asc' },
                select: { date: true },
            });
            if (posted && (!booksStartDate || booksStartDate > posted.date)) {
                throw new BadRequestException(
                    `Vouchers are already posted from ${posted.date.toISOString().slice(0, 10)}. The books start date must stay on or before that day.`,
                );
            }
            const effectiveLock = lockedUntil !== undefined ? lockedUntil : current?.lockedUntil;
            if (current?.booksStartDate && effectiveLock && effectiveLock >= current.booksStartDate) {
                throw new BadRequestException('The books are locked. Remove the lock date before changing the books start date.');
            }
        }

        const data = {
            ...(booksStartDate !== undefined ? { booksStartDate } : {}),
            ...(lockedUntil !== undefined ? { lockedUntil } : {}),
        };
        return this.prisma.accountingSettings.upsert({
            where: { tenantId },
            update: data,
            create: { tenantId, ...data },
        });
    }

    /** Sets which Cash/Bank ledger receives UPI, card and bank-transfer sales (null = built-in collections ledger). */
    async updatePaymentLedgers(tenantIdArg: string | undefined, body: { upiLedgerId?: string | null; cardLedgerId?: string | null; bankTransferLedgerId?: string | null }) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const data: Record<string, string | null> = {};
        for (const key of ['upiLedgerId', 'cardLedgerId', 'bankTransferLedgerId'] as const) {
            const value = body[key];
            if (value === undefined) continue;
            if (value === null || value === '') {
                data[key] = null;
                continue;
            }
            const ledger = await this.prisma.ledger.findFirst({ where: { id: value, tenantId, kind: { in: ['BANK', 'CASH'] }, isActive: true } });
            if (!ledger) throw new BadRequestException('Choose an active Cash or Bank ledger.');
            data[key] = ledger.id;
        }
        return this.prisma.accountingSettings.update({ where: { tenantId }, data });
    }

    /** True once the period containing the books start date is locked — opening balances are then frozen. */
    async openingsLocked(tenantId: string): Promise<boolean> {
        const s = await this.prisma.accountingSettings.findUnique({ where: { tenantId } });
        return Boolean(s?.booksStartDate && s.lockedUntil && s.lockedUntil >= s.booksStartDate);
    }
}
