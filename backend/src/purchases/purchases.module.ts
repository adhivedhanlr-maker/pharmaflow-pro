import { Module } from '@nestjs/common';
import { PurchasesService } from './purchases.service';
import { PurchasesController } from './purchases.controller';
import { AuditLogModule } from '../audit/audit-log.module';
import { AccountingModule } from '../accounting/accounting.module';

@Module({
    imports: [AuditLogModule, AccountingModule],
    providers: [PurchasesService],
    controllers: [PurchasesController],
    exports: [PurchasesService],
})
export class PurchasesModule { }
