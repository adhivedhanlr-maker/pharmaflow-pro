import { Module } from '@nestjs/common';
import { PartiesService } from './parties.service';
import { PartiesController } from './parties.controller';
import { AuditLogModule } from '../audit/audit-log.module';
import { AccountingModule } from '../accounting/accounting.module';

@Module({
    imports: [AuditLogModule, AccountingModule],
    providers: [PartiesService],
    controllers: [PartiesController],
    exports: [PartiesService],
})
export class PartiesModule { }
