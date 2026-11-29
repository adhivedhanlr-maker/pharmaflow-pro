import { Module } from '@nestjs/common';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { InventoryModule } from './inventory/inventory.module';
import { SalesModule } from './sales/sales.module';
import { PartiesModule } from './parties/parties.module';
import { PurchasesModule } from './purchases/purchases.module';
import { StockModule } from './stock/stock.module';
import { ReportsModule } from './reports/reports.module';
import { ReturnsModule } from './returns/returns.module';
import { AlertsModule } from './alerts/alerts.module';
import { UsersModule } from './users/users.module';
import { ScheduleModule } from '@nestjs/schedule';
import { MailerModule } from '@nestjs-modules/mailer';
import { BusinessProfileModule } from './business-profile/business-profile.module';
import { AuditLogModule } from './audit/audit-log.module';
import { VisitsModule } from './visits/visits.module';
import { OrdersModule } from './orders/orders.module';
import { RoutesModule } from './routes/routes.module';
import { TenantBrandingModule } from './tenant-branding/tenant-branding.module';
import { PermissionsModule } from './permissions/permissions.module';
import { ExportModule } from './export/export.module';
import { WebAuthnModule } from './webauthn/webauthn.module';
import { AccountingModule } from './accounting/accounting.module';


@Module({
  imports: [
    // General limit per page action per user IP. Login, 2FA, backup, posting etc. keep their own stricter limits.
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 120 }]),
    PrismaModule,
    AuthModule,
    InventoryModule,
    SalesModule,
    PartiesModule,
    PurchasesModule,
    StockModule,
    ReportsModule,
    ReturnsModule,
    AlertsModule,
    UsersModule,
    VisitsModule,
    OrdersModule,
    RoutesModule,
    TenantBrandingModule,
    PermissionsModule,
    ExportModule,
    WebAuthnModule,
    AccountingModule,

    ScheduleModule.forRoot(),
    MailerModule.forRoot({
      transport: {
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || '587'),
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      },
      defaults: {
        from: process.env.SMTP_FROM,
      },
    }),
    BusinessProfileModule,
    AuditLogModule,
  ],

  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
  ],
})
export class AppModule { }
