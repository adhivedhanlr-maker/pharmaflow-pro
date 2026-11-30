import { Module } from '@nestjs/common';
import { SalesService } from './sales.service';
import { SalesController } from './sales.controller';
import { SalesGateway } from './sales.gateway';
import { NotificationsModule } from '../notifications/notifications.module';
import { AccountingModule } from '../accounting/accounting.module';

@Module({
    imports: [NotificationsModule, AccountingModule],
    providers: [SalesService, SalesGateway],
    controllers: [SalesController],
    exports: [SalesService, SalesGateway],
})
export class SalesModule { }
