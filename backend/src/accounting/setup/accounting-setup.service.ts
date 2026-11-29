import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { DrCr, LedgerKind, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DEBIT_NATURES, requireTenant } from '../common/accounting.utils';
import { DEFAULT_GROUPS, DEFAULT_LEDGERS } from './chart-defaults';

/**
 * Makes sure each tenant has the default chart of accounts, a settings row, and exactly one
 * ledger per customer and supplier. Everything here is safe to call repeatedly.
 */
@Injectable()
export class AccountingSetupService {
    private readonly logger = new Logger(AccountingSetupService.name);

    constructor(private prisma: PrismaService) { }

    /** Creates any missing default groups/ledgers, syncs party ledgers and the settings row. */
    async ensureSetup(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);

        const [groupCount, ledgerCount] = await Promise.all([
            this.prisma.accountGroup.count({ where: { tenantId, systemKey: { not: null } } }),
            this.prisma.ledger.count({ where: { tenantId, systemKey: { in: DEFAULT_LEDGERS.map((l) => l.key) } } }),
        ]);
        // Also runs when a newer version of the app adds default ledgers for tenants already set up.
        if (groupCount < DEFAULT_GROUPS.length || ledgerCount < DEFAULT_LEDGERS.length) {
            await this.createDefaults(tenantId);
        }
        await this.syncPartyLedgers(tenantId);
        await this.prisma.accountingSettings.upsert({
            where: { tenantId },
            update: {},
            create: { tenantId },
        });
    }

    private async createDefaults(tenantId: string) {
        try {
            await this.prisma.$transaction(async (tx) => {
                // Groups: parents first (DEFAULT_GROUPS is ordered parent-before-child)
                const groupIds: Record<string, string> = {};
                const existing = await tx.accountGroup.findMany({
                    where: { tenantId, systemKey: { not: null } },
                    select: { id: true, systemKey: true },
                });
                for (const g of existing) groupIds[g.systemKey!] = g.id;
                // All of this company's group names in one query (not one query per group — slow on a remote database)
                const byName = new Map(
                    (await tx.accountGroup.findMany({ where: { tenantId }, select: { id: true, name: true } })).map((g) => [g.name, g]),
                );

                for (const [index, g] of DEFAULT_GROUPS.entries()) {
                    if (groupIds[g.key]) continue;
                    const nameTaken = byName.get(g.name);
                    if (nameTaken) {
                        groupIds[g.key] = nameTaken.id;
                        continue;
                    }
                    const parentId = g.parent ? groupIds[g.parent] : null;
                    const parent = g.parent ? DEFAULT_GROUPS.find((p) => p.key === g.parent) : undefined;
                    const created = await tx.accountGroup.create({
                        data: {
                            tenantId,
                            name: g.name,
                            systemKey: g.key,
                            nature: g.nature,
                            affectsGrossProfit: g.affectsGrossProfit ?? parent?.affectsGrossProfit ?? false,
                            parentId,
                            isSystem: true,
                            sortOrder: index,
                        },
                    });
                    groupIds[g.key] = created.id;
                }

                const present = await tx.ledger.findMany({
                    where: { tenantId, OR: [{ systemKey: { not: null } }, { code: { not: null } }] },
                    select: { systemKey: true, code: true },
                });
                const presentKeys = new Set(present.map((l) => l.systemKey).filter(Boolean));
                const usedCodes = new Set(present.map((l) => l.code).filter(Boolean));

                await tx.ledger.createMany({
                    skipDuplicates: true,
                    data: DEFAULT_LEDGERS.filter((l) => !presentKeys.has(l.key)).map((l) => {
                        const group = DEFAULT_GROUPS.find((g) => g.key === l.group)!;
                        return {
                            tenantId,
                            name: l.name,
                            // If the user already gave this code to their own ledger, add ours without a code.
                            code: usedCodes.has(l.code) ? null : l.code,
                            systemKey: l.key,
                            kind: l.kind ?? 'GENERAL',
                            groupId: groupIds[l.group],
                            openingType: l.normal ?? (DEBIT_NATURES.includes(group.nature) ? 'DR' : 'CR'),
                            isSystem: l.locked ?? false,
                        };
                    }),
                });
            }, { maxWait: 15000, timeout: 60000 }); // one-time setup of ~20 groups + ~100 ledgers; a remote database needs more than the 5s default
        } catch (error) {
            // A parallel request may have created the defaults first — that's fine.
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
            this.logger.error(`Failed to create default chart for tenant ${tenantId}`, error as Error);
            throw new BadRequestException('Could not set up the chart of accounts. Please try again.');
        }
    }

    /** Creates a ledger for every customer / supplier that doesn't have one yet. */
    async syncPartyLedgers(tenantId: string) {
        const [debtors, creditors] = await Promise.all([
            this.prisma.accountGroup.findFirst({ where: { tenantId, systemKey: 'SUNDRY_DEBTORS' } }),
            this.prisma.accountGroup.findFirst({ where: { tenantId, systemKey: 'SUNDRY_CREDITORS' } }),
        ]);
        if (!debtors || !creditors) return;

        const [customers, suppliers] = await Promise.all([
            this.prisma.customer.findMany({ where: { tenantId, ledger: null }, select: { id: true, name: true, gstin: true } }),
            this.prisma.supplier.findMany({ where: { tenantId, ledger: null }, select: { id: true, name: true, gstin: true } }),
        ]);

        if (customers.length) {
            await this.prisma.ledger.createMany({
                skipDuplicates: true,
                data: customers.map((c) => ({
                    tenantId, name: c.name, gstin: c.gstin, groupId: debtors.id,
                    kind: LedgerKind.CUSTOMER, customerId: c.id, openingType: DrCr.DR,
                })),
            });
        }
        if (suppliers.length) {
            await this.prisma.ledger.createMany({
                skipDuplicates: true,
                data: suppliers.map((s) => ({
                    tenantId, name: s.name, gstin: s.gstin, groupId: creditors.id,
                    kind: LedgerKind.SUPPLIER, supplierId: s.id, openingType: DrCr.CR,
                })),
            });
        }
    }

    /**
     * Called by the Parties module after a customer/supplier is created or renamed.
     * Never throws — a missing ledger is recreated by syncPartyLedgers next time Accounting opens.
     */
    async upsertPartyLedger(tenantId: string | undefined, party: { type: 'CUSTOMER' | 'SUPPLIER'; id: string; name: string; gstin?: string | null }) {
        if (!tenantId) return;
        try {
            const link = party.type === 'CUSTOMER' ? { customerId: party.id } : { supplierId: party.id };
            const existing = await this.prisma.ledger.findFirst({ where: { tenantId, ...link } });
            if (existing) {
                await this.prisma.ledger.update({
                    where: { id: existing.id },
                    data: { name: party.name, gstin: party.gstin ?? null },
                });
                return;
            }
            const group = await this.prisma.accountGroup.findFirst({
                where: { tenantId, systemKey: party.type === 'CUSTOMER' ? 'SUNDRY_DEBTORS' : 'SUNDRY_CREDITORS' },
            });
            if (!group) return; // Accounting not set up for this tenant yet
            await this.prisma.ledger.create({
                data: {
                    tenantId, name: party.name, gstin: party.gstin ?? null, groupId: group.id, ...link,
                    kind: party.type === 'CUSTOMER' ? LedgerKind.CUSTOMER : LedgerKind.SUPPLIER,
                    openingType: party.type === 'CUSTOMER' ? DrCr.DR : DrCr.CR,
                },
            });
        } catch (error) {
            this.logger.warn(`Party ledger sync failed for ${party.type} ${party.id}: ${(error as Error).message}`);
        }
    }
}
