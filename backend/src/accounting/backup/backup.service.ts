import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { requireTenant } from '../common/accounting.utils';

/**
 * A complete copy of one client's accounting data (masters, vouchers, allocations, cheques, settings,
 * closing stock, financial years) as a single JSON file — for safe-keeping and for the auditor.
 * Whole-database backup and restore is done at the database host (Neon point-in-time restore).
 */
@Injectable()
export class BackupService {
    constructor(private prisma: PrismaService) { }

    async export(tenantIdArg?: string) {
        const tenantId = requireTenant(tenantIdArg);
        const where = { tenantId };
        const [tenant, settings, groups, ledgers, vouchers, lines, allocations, cheques, closingStock, years, sequences] = await Promise.all([
            this.prisma.tenantBranding.findUnique({ where: { id: tenantId }, select: { slug: true, companyName: true } }),
            this.prisma.accountingSettings.findUnique({ where }),
            this.prisma.accountGroup.findMany({ where, orderBy: { sortOrder: 'asc' } }),
            this.prisma.ledger.findMany({ where, orderBy: { name: 'asc' } }),
            this.prisma.voucher.findMany({ where, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] }),
            this.prisma.voucherLine.findMany({ where, orderBy: [{ voucherId: 'asc' }, { sortOrder: 'asc' }] }),
            this.prisma.billAllocation.findMany({ where }),
            this.prisma.cheque.findMany({ where }),
            this.prisma.closingStock.findMany({ where, orderBy: { asOf: 'asc' } }),
            this.prisma.financialYear.findMany({ where, orderBy: { startDate: 'asc' } }),
            this.prisma.voucherSequence.findMany({ where }),
        ]);
        return {
            format: 'pharmaflow-accounting-backup',
            version: 1,
            createdAt: new Date().toISOString(),
            tenant: { id: tenantId, slug: tenant?.slug ?? null, companyName: tenant?.companyName ?? null },
            counts: {
                groups: groups.length, ledgers: ledgers.length, vouchers: vouchers.length, voucherLines: lines.length,
                billAllocations: allocations.length, cheques: cheques.length, closingStock: closingStock.length, financialYears: years.length,
            },
            data: { settings, groups, ledgers, vouchers, voucherLines: lines, billAllocations: allocations, cheques, closingStock, financialYears: years, voucherSequences: sequences },
        };
    }
}
