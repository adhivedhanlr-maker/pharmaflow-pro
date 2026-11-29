import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AccountNature, DrCr, LedgerKind, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DEBIT_NATURES, cleanText, parseMoney, requireTenant } from '../common/accounting.utils';
import { ListQueryInput, pageMeta, parseListQuery } from '../common/list-query';
import { GroupsService } from '../groups/groups.service';
import { AccountingSettingsService } from '../settings/settings.service';
import { AccountingSetupService } from '../setup/accounting-setup.service';

export interface LedgerInput {
    name?: string;
    code?: string;
    groupId?: string;
    openingBalance?: string | number;
    openingType?: string;
    bankName?: string;
    accountNumber?: string;
    ifsc?: string;
    branch?: string;
    gstin?: string;
    creditDays?: number | string | null;
    notes?: string;
}

const LEDGER_SORTS = ['name', 'code', 'group', 'kind', 'openingBalance'] as const;

const OPENINGS_LOCKED = 'Opening balances are locked because the first period of the books is locked.';

/** Ledger Masters: create, edit, deactivate ledgers and manage opening balances. */
@Injectable()
export class LedgersService {
    private readonly logger = new Logger(LedgersService.name);

    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
        private groups: GroupsService,
        private settings: AccountingSettingsService,
    ) { }

    async listLedgers(tenantIdArg: string | undefined, q: ListQueryInput & { groupId?: string; kind?: string; status?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const lq = parseListQuery(q, LEDGER_SORTS, 'name', 'asc');

        const where: Prisma.LedgerWhereInput = { tenantId };
        // Status filter: active (default) / inactive / all
        const status = q.status === 'inactive' || q.status === 'all' ? q.status : 'active';
        if (status !== 'all') where.isActive = status === 'active';
        if (q.kind && (Object.values(LedgerKind) as string[]).includes(q.kind)) where.kind = q.kind as LedgerKind;
        // Only ledgers placed directly in the chosen group (sub-groups have their own entry)
        if (q.groupId) where.groupId = q.groupId;
        if (lq.search) {
            where.OR = [
                { name: { contains: lq.search, mode: 'insensitive' } },
                { code: { contains: lq.search, mode: 'insensitive' } },
                { gstin: { contains: lq.search, mode: 'insensitive' } },
            ];
        }

        const dir = lq.sortDir;
        const orderBy: Prisma.LedgerOrderByWithRelationInput[] = {
            name: [{ name: dir }],
            code: [{ code: { sort: dir, nulls: 'last' } }, { name: 'asc' }],
            group: [{ group: { name: dir } }, { name: 'asc' }],
            kind: [{ kind: dir }, { name: 'asc' }],
            openingBalance: [{ openingBalance: dir }, { name: 'asc' }],
        }[lq.sortBy] as Prisma.LedgerOrderByWithRelationInput[];
        // "All" lists inactive ledgers first so they are visible straight away, not lost on a later page
        if (status === 'all') orderBy.unshift({ isActive: 'asc' });

        const [items, total] = await Promise.all([
            this.prisma.ledger.findMany({
                where, skip: lq.skip, take: lq.take, orderBy,
                include: { group: { select: { id: true, name: true, nature: true } } },
            }),
            this.prisma.ledger.count({ where }),
        ]);
        return { items, ...pageMeta(lq, total) };
    }

    async getLedger(tenantIdArg: string | undefined, id: string) {
        const tenantId = requireTenant(tenantIdArg);
        const ledger = await this.prisma.ledger.findFirst({
            where: { id, tenantId },
            include: { group: { select: { id: true, name: true, nature: true } } },
        });
        if (!ledger) throw new NotFoundException('Ledger not found');
        return ledger;
    }

    async createLedger(tenantIdArg: string | undefined, body: LedgerInput) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        if (body.openingBalance && !parseMoney(body.openingBalance, 'Opening balance').isZero() && await this.settings.openingsLocked(tenantId)) {
            throw new BadRequestException(`${OPENINGS_LOCKED} Create the ledger with ₹0 and record the amount with a voucher.`);
        }

        const name = cleanText(body.name, 150);
        if (!name) throw new BadRequestException('Ledger name is required');
        if (!body.groupId) throw new BadRequestException('Choose the account group');

        const group = await this.prisma.accountGroup.findFirst({ where: { id: body.groupId, tenantId, isActive: true } });
        if (!group) throw new NotFoundException('Account group not found');

        await this.assertLedgerNameFree(tenantId, name);
        const code = cleanText(body.code, 20);
        if (code) await this.assertLedgerCodeFree(tenantId, code);

        const kind = await this.kindForGroup(tenantId, group.id);
        if (kind === 'CUSTOMER' || kind === 'SUPPLIER') {
            throw new BadRequestException('Customer and supplier ledgers are created automatically from Parties. Add the customer or supplier there.');
        }

        return this.prisma.ledger.create({
            data: {
                tenantId, name, code, groupId: group.id, kind,
                ...this.openingFields(body, group.nature),
                ...this.detailFields(body),
            },
            include: { group: { select: { id: true, name: true, nature: true } } },
        });
    }

    async updateLedger(tenantIdArg: string | undefined, id: string, body: LedgerInput) {
        const tenantId = requireTenant(tenantIdArg);
        const ledger = await this.prisma.ledger.findFirst({ where: { id, tenantId }, include: { group: true } });
        if (!ledger) throw new NotFoundException('Ledger not found');

        const isParty = Boolean(ledger.customerId || ledger.supplierId);
        const data: Prisma.LedgerUpdateInput = {};

        if (body.name !== undefined) {
            const name = cleanText(body.name, 150);
            if (!name) throw new BadRequestException('Ledger name is required');
            if (name !== ledger.name) {
                if (isParty) throw new BadRequestException('Rename this customer/supplier from the Parties page');
                await this.assertLedgerNameFree(tenantId, name, id);
                data.name = name;
            }
        }

        if (body.code !== undefined) {
            const code = cleanText(body.code, 20);
            if (code && code !== ledger.code) await this.assertLedgerCodeFree(tenantId, code, id);
            data.code = code;
        }

        let nature = ledger.group.nature;
        if (body.groupId !== undefined && body.groupId !== ledger.groupId) {
            if (ledger.isSystem || isParty) throw new BadRequestException('This ledger is used by automatic posting and cannot be moved to another group');
            const group = await this.prisma.accountGroup.findFirst({ where: { id: body.groupId, tenantId, isActive: true } });
            if (!group) throw new NotFoundException('Account group not found');
            const kind = await this.kindForGroup(tenantId, group.id);
            if (kind === 'CUSTOMER' || kind === 'SUPPLIER') {
                throw new BadRequestException('Only Parties can be placed under Sundry Debtors / Sundry Creditors');
            }
            data.group = { connect: { id: group.id } };
            data.kind = kind;
            nature = group.nature;
        }

        if (body.openingBalance !== undefined || body.openingType !== undefined) {
            const next = this.openingFields({
                openingBalance: body.openingBalance ?? ledger.openingBalance.toString(),
                openingType: body.openingType ?? ledger.openingType,
            }, nature);
            const changed = !next.openingBalance.equals(ledger.openingBalance) || (!next.openingBalance.isZero() && next.openingType !== ledger.openingType);
            if (changed && await this.settings.openingsLocked(tenantId)) throw new BadRequestException(OPENINGS_LOCKED);
            Object.assign(data, next);
        }

        Object.assign(data, this.detailFields(body, isParty));

        return this.prisma.ledger.update({
            where: { id },
            data,
            include: { group: { select: { id: true, name: true, nature: true } } },
        });
    }

    async setLedgerActive(tenantIdArg: string | undefined, id: string, isActive: boolean) {
        const tenantId = requireTenant(tenantIdArg);
        const ledger = await this.prisma.ledger.findFirst({ where: { id, tenantId } });
        if (!ledger) throw new NotFoundException('Ledger not found');
        if (!isActive && ledger.isSystem) {
            throw new BadRequestException('This ledger is required for automatic posting and cannot be deactivated');
        }
        return this.prisma.ledger.update({ where: { id }, data: { isActive } });
    }

    /** Sum of all opening balances. Debit total must equal credit total for the books to balance. */
    async openingSummary(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);
        const rows = await this.prisma.ledger.groupBy({
            by: ['openingType'],
            where: { tenantId },
            _sum: { openingBalance: true },
        });
        const dr = rows.find((r) => r.openingType === 'DR')?._sum.openingBalance ?? new Prisma.Decimal(0);
        const cr = rows.find((r) => r.openingType === 'CR')?._sum.openingBalance ?? new Prisma.Decimal(0);
        const difference = dr.minus(cr);
        return {
            totalDebit: dr.toFixed(2),
            totalCredit: cr.toFixed(2),
            difference: difference.abs().toFixed(2),
            differenceSide: difference.isZero() ? null : difference.isPositive() ? 'DR' : 'CR',
        };
    }

    /**
     * One-time helper for the cut-over: copies each party's current balance (from Parties) into
     * its ledger's opening balance — only for ledgers whose opening balance is still zero.
     */
    async fillPartyOpeningsFromBalances(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        if (await this.settings.openingsLocked(tenantId)) throw new BadRequestException(OPENINGS_LOCKED);

        const ledgers = await this.prisma.ledger.findMany({
            where: { tenantId, openingBalance: 0, OR: [{ customerId: { not: null } }, { supplierId: { not: null } }] },
            include: { customer: { select: { currentBalance: true } }, supplier: { select: { currentBalance: true } } },
        });

        let updated = 0;
        await this.prisma.$transaction(async (tx) => {
            for (const l of ledgers) {
                const raw = l.customer?.currentBalance ?? l.supplier?.currentBalance ?? 0;
                const amount = new Prisma.Decimal(raw.toFixed(2));
                if (amount.isZero()) continue;
                const isCustomer = Boolean(l.customerId);
                // Customer balance > 0 means they owe us (Dr); supplier balance > 0 means we owe them (Cr).
                const positiveSide: DrCr = isCustomer ? 'DR' : 'CR';
                const negativeSide: DrCr = isCustomer ? 'CR' : 'DR';
                await tx.ledger.update({
                    where: { id: l.id },
                    data: { openingBalance: amount.abs(), openingType: amount.isPositive() ? positiveSide : negativeSide },
                });
                updated++;
            }
        }, { maxWait: 15000, timeout: 60000 }).catch((error) => { // one update per party; allow time on a remote database
            this.logger.error('fillPartyOpeningsFromBalances failed', error);
            throw new BadRequestException('Could not copy party balances. No changes were saved.');
        });
        return { updated };
    }

    // ── Helpers ──────────────────────────────────────────────────────────

    private openingFields(body: LedgerInput, nature: AccountNature) {
        const openingBalance = parseMoney(body.openingBalance, 'Opening balance');
        let openingType: DrCr;
        if (body.openingType === 'DR' || body.openingType === 'CR') openingType = body.openingType;
        else if (body.openingType === undefined || body.openingType === null || body.openingType === '') {
            openingType = DEBIT_NATURES.includes(nature) ? 'DR' : 'CR';
        } else throw new BadRequestException('Opening balance side must be Dr or Cr');
        return { openingBalance, openingType };
    }

    private detailFields(body: LedgerInput, isParty = false) {
        const data: Record<string, unknown> = {};
        for (const key of ['bankName', 'accountNumber', 'ifsc', 'branch', 'notes'] as const) {
            if (body[key] !== undefined) data[key] = cleanText(body[key], key === 'notes' ? 500 : 100);
        }
        // Party GSTIN is managed on the Parties page and synced automatically.
        if (body.gstin !== undefined && !isParty) {
            const gstin = cleanText(body.gstin, 15)?.toUpperCase() ?? null;
            if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) throw new BadRequestException('GSTIN must be 15 characters');
            data.gstin = gstin;
        }
        if (body.creditDays !== undefined) {
            if (body.creditDays === null || body.creditDays === '') data.creditDays = null;
            else {
                const days = Number(body.creditDays);
                if (!Number.isInteger(days) || days < 0 || days > 365) throw new BadRequestException('Credit days must be between 0 and 365');
                data.creditDays = days;
            }
        }
        return data;
    }

    private async assertLedgerNameFree(tenantId: string, name: string, exceptId?: string) {
        const clash = await this.prisma.ledger.findFirst({
            where: {
                tenantId, name: { equals: name, mode: 'insensitive' },
                customerId: null, supplierId: null,
                ...(exceptId ? { id: { not: exceptId } } : {}),
            },
        });
        if (clash) throw new BadRequestException(`A ledger named "${clash.name}" already exists`);
    }

    private async assertLedgerCodeFree(tenantId: string, code: string, exceptId?: string) {
        const clash = await this.prisma.ledger.findFirst({ where: { tenantId, code, ...(exceptId ? { id: { not: exceptId } } : {}) } });
        if (clash) throw new BadRequestException(`Code ${code} is already used by "${clash.name}"`);
    }

    /** Works out the ledger kind from the built-in group it sits under (directly or via sub-groups). */
    private async kindForGroup(tenantId: string, groupId: string): Promise<LedgerKind> {
        let cursor: string | null = groupId;
        for (let depth = 0; cursor && depth < 50; depth++) {
            const g: { systemKey: string | null; parentId: string | null } | null = await this.prisma.accountGroup.findFirst({
                where: { id: cursor, tenantId }, select: { systemKey: true, parentId: true },
            });
            if (!g) break;
            switch (g.systemKey) {
                case 'BANK_ACCOUNTS': return 'BANK';
                case 'CASH_IN_HAND': return 'CASH';
                case 'SUNDRY_DEBTORS': return 'CUSTOMER';
                case 'SUNDRY_CREDITORS': return 'SUPPLIER';
                case 'DUTIES_TAXES':
                case 'INPUT_TAX': return 'TAX';
                case 'STOCK_IN_HAND': return 'STOCK';
            }
            cursor = g.parentId;
        }
        return 'GENERAL';
    }
}
