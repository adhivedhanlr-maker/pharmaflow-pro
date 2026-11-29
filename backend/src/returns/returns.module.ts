import { Module } from '@nestjs/common';
import { ReturnsService } from './returns.service';
import { ReturnsController } from './returns.controller';
import { AccountingModule } from '../accounting/accounting.module';

@Module({
    imports: [AccountingModule],
    providers: [ReturnsService],
    controllers: [ReturnsController],
    exports: [ReturnsService],
})
export class ReturnsModule { }
