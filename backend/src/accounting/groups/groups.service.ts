import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { cleanText, requireTenant } from '../common/accounting.utils';
import { AccountingSetupService } from '../setup/accounting-setup.service';

/** Chart of Accounts: account groups (Capital, Sundry Debtors, Indirect Expenses …) and their sub-groups. */
@Injectable()
export class GroupsService {
    constructor(
        private prisma: PrismaService,
        private setup: AccountingSetupService,
    ) { }

    async getChart(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);
        await this.setup.ensureSetup(tenantId);
        const groups = await this.prisma.accountGroup.findMany({
            where: { tenantId },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            include: { _count: { select: { ledgers: true } } },
        });
        return groups.map(({ _count, ...g }) => ({ ...g, ledgerCount: _count.ledgers }));
    }

    async createGroup(tenantIdArg: string | undefined, body: { name?: string; parentId?: string }) {
        const tenantId = requireTenant(tenantIdArg);
        const name = cleanText(body.name, 100);
        if (!name) throw new BadRequestException('Group name is required');
        if (!body.parentId) throw new BadRequestException('Choose the parent group');

        const parent = await this.prisma.accountGroup.findFirst({ where: { id: body.parentId, tenantId } });
        if (!parent) throw new NotFoundException('Parent group not found');
        await this.assertGroupNameFree(tenantId, name);

        const maxSort = await this.prisma.accountGroup.aggregate({ where: { tenantId }, _max: { sortOrder: true } });
        return this.prisma.accountGroup.create({
            data: {
                tenantId, name, parentId: parent.id, nature: parent.nature,
                affectsGrossProfit: parent.affectsGrossProfit,
                sortOrder: (maxSort._max.sortOrder ?? 0) + 1,
            },
        });
    }

    async updateGroup(tenantIdArg: string | undefined, id: string, body: { name?: string; parentId?: string; isActive?: boolean }) {
        const tenantId = requireTenant(tenantIdArg);
        const group = await this.prisma.accountGroup.findFirst({ where: { id, tenantId } });
        if (!group) throw new NotFoundException('Group not found');

        const data: Prisma.AccountGroupUpdateInput = {};

        if (body.name !== undefined) {
            const name = cleanText(body.name, 100);
            if (!name) throw new BadRequestException('Group name is required');
            if (group.isSystem && name !== group.name) throw new BadRequestException('Built-in groups cannot be renamed');
            if (name !== group.name) await this.assertGroupNameFree(tenantId, name, id);
            data.name = name;
        }

        if (body.parentId !== undefined && body.parentId !== group.parentId) {
            if (group.isSystem) throw new BadRequestException('Built-in groups cannot be moved');
            const parent = await this.prisma.accountGroup.findFirst({ where: { id: body.parentId, tenantId } });
            if (!parent) throw new NotFoundException('Parent group not found');
            if (parent.nature !== group.nature) {
                throw new BadRequestException('A group can only be moved under a parent of the same type (asset, liability, income, expense, capital)');
            }
            await this.assertNotDescendant(tenantId, id, parent.id);
            data.parent = { connect: { id: parent.id } };
            data.affectsGrossProfit = parent.affectsGrossProfit;
        }

        if (body.isActive !== undefined) {
            if (group.isSystem && body.isActive === false) throw new BadRequestException('Built-in groups cannot be deactivated');
            if (body.isActive === false) {
                const activeLedgers = await this.prisma.ledger.count({ where: { tenantId, groupId: id, isActive: true } });
                if (activeLedgers > 0) throw new BadRequestException('Deactivate or move the ledgers in this group first');
            }
            data.isActive = Boolean(body.isActive);
        }

        return this.prisma.accountGroup.update({ where: { id }, data });
    }

    /** All group ids under (and including) a group — used to filter ledgers by group. */
    async descendantGroupIds(tenantId: string, rootId: string): Promise<string[]> {
        const all = await this.prisma.accountGroup.findMany({ where: { tenantId }, select: { id: true, parentId: true } });
        const ids = new Set<string>([rootId]);
        let grew = true;
        while (grew) {
            grew = false;
            for (const g of all) {
                if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) {
                    ids.add(g.id);
                    grew = true;
                }
            }
        }
        return [...ids];
    }

    private async assertGroupNameFree(tenantId: string, name: string, exceptId?: string) {
        const clash = await this.prisma.accountGroup.findFirst({
            where: { tenantId, name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
        });
        if (clash) throw new BadRequestException(`A group named "${clash.name}" already exists`);
    }

    private async assertNotDescendant(tenantId: string, groupId: string, candidateParentId: string) {
        let cursor: string | null = candidateParentId;
        for (let depth = 0; cursor && depth < 50; depth++) {
            if (cursor === groupId) throw new BadRequestException('A group cannot be moved under itself');
            const node: { parentId: string | null } | null = await this.prisma.accountGroup.findFirst({
                where: { id: cursor, tenantId }, select: { parentId: true },
            });
            cursor = node?.parentId ?? null;
        }
    }
}
