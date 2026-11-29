import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { InvoicePostingService } from '../accounting/posting/invoice-posting.service';

@Injectable()
export class PurchasesService {
    constructor(private prisma: PrismaService, private posting: InvoicePostingService) { }

    async createPurchase(data: any, tenantId?: string, userId?: string) {
        const { supplierId, billNumber, items, invoiceDate, dueDate, roundOff } = data;
        const itcEligible = data.itcEligible !== false;

        return this.prisma.$transaction(async (tx) => {
            // 1. Verify Supplier
            const supplier = await tx.supplier.findFirst({ where: { id: supplierId, ...(tenantId ? { tenantId } : {}) } });
            if (!supplier) throw new NotFoundException('Supplier not found');

            let totalAmount = 0;
            let totalGst = 0;

            const purchaseItems = [];

            for (const item of items) {
                if (!item.quantity || item.quantity <= 0) {
                    throw new BadRequestException('Each purchase item must have a quantity greater than 0.');
                }
                if (!item.purchasePrice || item.purchasePrice <= 0) {
                    throw new BadRequestException('Each purchase item must have a purchase price greater than 0.');
                }
                // 2. Find or Create Product
                let product;
                if (item.productId) {
                    product = await tx.product.findFirst({ where: { id: item.productId, ...(tenantId ? { tenantId } : {}) } });
                    if (!product) throw new NotFoundException(`Product ${item.productId} not found`);

                    // Update existing product composition, packing and hsnCode if provided
                    if (item.composition || item.packing || item.hsnCode) {
                        product = await tx.product.update({
                            where: { id: product.id },
                            data: {
                                composition: item.composition || product.composition,
                                packing: item.packing || product.packing,
                                hsnCode: item.hsnCode || product.hsnCode,
                            }
                        });
                    }
                } else if (item.name) {
                    // Search by name
                    product = await tx.product.findFirst({
                        where: {
                            name: { equals: item.name, mode: 'insensitive' },
                            ...(tenantId ? { tenantId } : {})
                        }
                    });

                    // If still not found, create it
                    if (!product) {
                        product = await tx.product.create({
                            data: {
                                tenantId,
                                name: item.name,
                                composition: item.composition || "",
                                hsnCode: item.hsnCode || "",
                                packing: item.packing || "",
                                gstRate: item.gstPercent || 12,
                                company: "General",
                                mrp: item.salePrice || 0,
                            }
                        });
                    }
                } else {
                    throw new Error("Each item must have a productId or a name");
                }

                // Check if batch exists for this product + batch number (supplier-agnostic)
                // This prevents duplicates when the same batch was previously added without a supplier
                let batch = await tx.batch.findFirst({
                    where: {
                        productId: product.id,
                        batchNumber: item.batchNumber,
                        ...(tenantId ? { tenantId } : {}),
                    },
                });

                if (batch) {
                    // Update existing batch stock and prices (quantity + free goods both go into physical stock)
                    batch = await tx.batch.update({
                        where: { id: batch.id },
                        data: {
                            currentStock: { increment: item.quantity + (item.freeQty || 0) },
                            purchasePrice: item.purchasePrice,
                            mrp: item.salePrice,
                            salePrice: item.salePrice,
                            ptr: item.ptr,
                            pts: item.pts,
                            nr: item.nr,
                            expiryDate: new Date(item.expiryDate),
                            supplierId: supplierId,
                        },
                    });
                } else {
                    // Create new batch — same batch number from different suppliers → separate records
                    batch = await tx.batch.create({
                        data: {
                            tenantId,
                            productId: product.id,
                            batchNumber: item.batchNumber,
                            supplierId: supplierId,
                            expiryDate: new Date(item.expiryDate),
                            currentStock: item.quantity + (item.freeQty || 0),
                            purchasePrice: item.purchasePrice,
                            mrp: item.salePrice,
                            salePrice: item.salePrice,
                            ptr: item.ptr,
                            pts: item.pts,
                            nr: item.nr,
                        },
                    });
                }

                const freeQty = item.freeQty || 0;
                const discountPct = item.discountPct || 0;
                const itemGross = item.quantity * item.purchasePrice;
                const itemDiscount = (itemGross * discountPct) / 100;
                const itemTaxable = itemGross - itemDiscount;
                const itemGst = (itemTaxable * product.gstRate) / 100;

                totalAmount += itemTaxable;
                totalGst += itemGst;

                purchaseItems.push({
                    productId: product.id,
                    tenantId,
                    batchId: batch.id,
                    quantity: item.quantity,
                    freeQty,
                    discountPct,
                    purchasePrice: item.purchasePrice,
                    gstRate: product.gstRate,
                    gstAmount: itemGst,
                    totalAmount: itemTaxable + itemGst,
                });
            }

            const roundOffAmount = roundOff || 0;
            const netAmount = totalAmount + totalGst + roundOffAmount;

            // 3. Update Supplier Balance
            await tx.supplier.update({
                where: { id: supplierId },
                data: { currentBalance: { increment: netAmount } },
            });

            // 4. Create Purchase Record
            const purchase = await tx.purchase.create({
                data: {
                    tenantId,
                    billNumber,
                    supplierId,
                    totalAmount,
                    gstAmount: totalGst,
                    roundOff: roundOffAmount,
                    netAmount,
                    itcEligible,
                    ...(invoiceDate ? { invoiceDate: new Date(invoiceDate) } : {}),
                    ...(dueDate ? { dueDate: new Date(dueDate) } : {}),
                    items: {
                        create: purchaseItems,
                    },
                },
                include: {
                    items: true,
                    supplier: true,
                },
            });

            // 5. Accounting: post the purchase voucher (skipped until the books start date is set)
            if (tenantId) await this.posting.postPurchase(tx, tenantId, purchase.id, userId);

            return purchase;
        }, { timeout: 20000 });
    }

    async findAll(tenantId?: string, startDate?: string, endDate?: string) {
        const where: any = tenantId ? { tenantId, cancelledAt: null } : { cancelledAt: null };
        if (startDate && endDate) {
            where.date = {
                gte: new Date(startDate),
                lte: new Date(endDate + 'T23:59:59'),
            };
        }
        return this.prisma.purchase.findMany({
            where,
            include: { supplier: true, items: { include: { product: true, batch: true } } },
            orderBy: { createdAt: 'desc' },
        });
    }

    async updatePurchase(id: string, data: any, tenantId?: string, userId?: string) {
        const old = await this.prisma.purchase.findFirst({
            where: { id, ...(tenantId ? { tenantId } : {}) },
            include: { items: true },
        });
        if (!old) throw new NotFoundException('Purchase not found');
        if (old.cancelledAt) throw new BadRequestException('This purchase bill has been cancelled and cannot be edited.');
        const returnCount = await this.prisma.purchaseReturn.count({ where: { purchaseId: id, ...(tenantId ? { tenantId } : {}) } });
        if (returnCount > 0) {
            throw new BadRequestException(`Purchase bill ${old.billNumber} has ${returnCount} return(s) / debit note(s) against it and cannot be edited.`);
        }

        const { supplierId, billNumber, items, invoiceDate, dueDate, roundOff } = data;
        const itcEligible = data.itcEligible === undefined ? old.itcEligible : data.itcEligible !== false;

        return this.prisma.$transaction(async (tx) => {
            // 0. Accounting: reverse the old voucher; a fresh one is posted for the edited bill below
            if (tenantId) await this.posting.reversePurchase(tx, tenantId, id, `Purchase bill ${old.billNumber} edited`, userId);

            // 1. Reverse old stock (quantity + freeQty — both were added to physical stock on create)
            for (const item of old.items) {
                if (item.batchId) {
                    await tx.batch.update({
                        where: { id: item.batchId },
                        data: { currentStock: { decrement: item.quantity + (item.freeQty || 0) } },
                    });
                }
            }
            // 2. Reverse old supplier balance
            await tx.supplier.update({
                where: { id: old.supplierId },
                data: { currentBalance: { decrement: old.netAmount } },
            });
            // 3. Delete old items
            await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });

            // 4. Process new items (same logic as create)
            const supplier = await tx.supplier.findFirst({ where: { id: supplierId, ...(tenantId ? { tenantId } : {}) } });
            if (!supplier) throw new NotFoundException('Supplier not found');

            let totalAmount = 0;
            let totalGst = 0;
            const purchaseItems: any[] = [];

            for (const item of items) {
                if (!item.quantity || item.quantity <= 0) {
                    throw new BadRequestException('Each purchase item must have a quantity greater than 0.');
                }
                if (!item.purchasePrice || item.purchasePrice <= 0) {
                    throw new BadRequestException('Each purchase item must have a purchase price greater than 0.');
                }
                let product: any;
                if (item.productId) {
                    product = await tx.product.findFirst({ where: { id: item.productId, ...(tenantId ? { tenantId } : {}) } });
                    if (!product) throw new NotFoundException(`Product ${item.productId} not found`);
                    if (item.composition || item.packing || item.hsnCode) {
                        product = await tx.product.update({
                            where: { id: product.id },
                            data: { composition: item.composition || product.composition, hsnCode: item.hsnCode || product.hsnCode, packing: item.packing || product.packing },
                        });
                    }
                } else if (item.name) {
                    product = await tx.product.findFirst({ where: { name: { equals: item.name, mode: 'insensitive' }, ...(tenantId ? { tenantId } : {}) } });
                    if (!product) {
                        product = await tx.product.create({
                            data: { tenantId, name: item.name, composition: item.composition || '', hsnCode: item.hsnCode || '', packing: item.packing || '', gstRate: item.gstPercent || 12, company: 'General', mrp: item.salePrice || 0 },
                        });
                    }
                } else {
                    throw new Error('Each item must have a productId or a name');
                }

                let batch = await tx.batch.findFirst({ where: { productId: product.id, batchNumber: item.batchNumber, ...(tenantId ? { tenantId } : {}) } });
                if (batch) {
                    batch = await tx.batch.update({ where: { id: batch.id }, data: { currentStock: { increment: item.quantity + (item.freeQty || 0) }, purchasePrice: item.purchasePrice, mrp: item.salePrice, salePrice: item.salePrice, ptr: item.ptr, pts: item.pts, nr: item.nr, expiryDate: new Date(item.expiryDate) } });
                } else {
                    batch = await tx.batch.create({ data: { tenantId, productId: product.id, batchNumber: item.batchNumber, expiryDate: new Date(item.expiryDate), currentStock: item.quantity + (item.freeQty || 0), purchasePrice: item.purchasePrice, mrp: item.salePrice, salePrice: item.salePrice, ptr: item.ptr, pts: item.pts, nr: item.nr } });
                }

                const freeQty = item.freeQty || 0;
                const discountPct = item.discountPct || 0;
                const itemGross = item.quantity * item.purchasePrice;
                const itemDiscount = (itemGross * discountPct) / 100;
                const itemTaxable = itemGross - itemDiscount;
                const itemGst = (itemTaxable * product.gstRate) / 100;
                totalAmount += itemTaxable;
                totalGst += itemGst;
                purchaseItems.push({ productId: product.id, tenantId, batchId: batch.id, quantity: item.quantity, freeQty, discountPct, purchasePrice: item.purchasePrice, gstRate: product.gstRate, gstAmount: itemGst, totalAmount: itemTaxable + itemGst });
            }

            const roundOffAmount = roundOff || 0;
            const netAmount = totalAmount + totalGst + roundOffAmount;

            // 5. Update new supplier balance
            await tx.supplier.update({ where: { id: supplierId }, data: { currentBalance: { increment: netAmount } } });

            // 6. Update purchase record
            const updated = await tx.purchase.update({
                where: { id },
                data: {
                    billNumber, supplierId, totalAmount, gstAmount: totalGst, roundOff: roundOffAmount, netAmount, itcEligible,
                    ...(invoiceDate ? { invoiceDate: new Date(invoiceDate) } : {}),
                    ...(dueDate ? { dueDate: new Date(dueDate) } : {}),
                    items: { create: purchaseItems }
                },
                include: { items: true, supplier: true },
            });

            // 7. Accounting: post the voucher for the edited bill
            if (tenantId) await this.posting.postPurchase(tx, tenantId, id, userId);

            return updated;
        }, { timeout: 20000 });
    }

    /**
     * "Deleting" a purchase bill cancels it: the bill is kept (marked cancelled), stock and the supplier's
     * balance are reversed, and its accounting voucher is reversed. Cancelled bills are hidden from lists.
     */
    async deletePurchase(id: string, tenantId?: string, userId?: string, reason?: string) {
        const purchase = await this.prisma.purchase.findFirst({
            where: { id, ...(tenantId ? { tenantId } : {}) },
            include: { items: true, returns: { select: { id: true } } },
        });
        if (!purchase) throw new NotFoundException('Purchase not found');
        if (purchase.cancelledAt) throw new BadRequestException(`Purchase bill ${purchase.billNumber} is already cancelled.`);
        if (purchase.returns.length > 0) {
            throw new BadRequestException(`Purchase bill ${purchase.billNumber} has ${purchase.returns.length} return(s) / debit note(s) against it and cannot be cancelled.`);
        }
        const cancelReason = (reason ?? '').trim().slice(0, 300) || 'Purchase bill cancelled';

        return this.prisma.$transaction(async (tx) => {
            // 0. Mark cancelled (guarded against double cancellation)
            const marked = await tx.purchase.updateMany({ where: { id: purchase.id, cancelledAt: null }, data: { cancelledAt: new Date(), cancelReason } });
            if (marked.count !== 1) throw new BadRequestException(`Purchase bill ${purchase.billNumber} is already cancelled.`);

            // 1. Reverse stock for each item (quantity + freeQty — both were added on create)
            for (const item of purchase.items) {
                if (item.batchId) {
                    await tx.batch.update({
                        where: { id: item.batchId },
                        data: { currentStock: { decrement: item.quantity + (item.freeQty || 0) } },
                    });
                }
            }

            // 2. Reverse supplier balance
            await tx.supplier.update({
                where: { id: purchase.supplierId },
                data: { currentBalance: { decrement: purchase.netAmount } },
            });

            // 3. Accounting: reverse the purchase voucher (kept in the books with its reversal)
            if (tenantId) {
                await this.posting.reversePurchase(tx, tenantId, purchase.id, `Purchase bill ${purchase.billNumber} cancelled: ${cancelReason}`, userId);
            }

            return tx.purchase.findUniqueOrThrow({ where: { id: purchase.id } });
        }, { timeout: 20000 });
    }
}
