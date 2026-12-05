import {
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './infrastructure/prisma/prisma.module';
import { AuditModule } from './presentation/audit/audit.module';
import { DashboardModule } from './presentation/dashboard/dashboard.module';
import { AuthModule } from './presentation/auth/auth.module';
import { RequestIdMiddleware } from './presentation/common/middleware/request-id.middleware';
import { HealthModule } from './presentation/health/health.module';
import { InboundModule } from './presentation/inbound/inbound.module';
import { MasterDataModule } from './presentation/master-data/master-data.module';
import { OutboundModule } from './presentation/outbound/outbound.module';
import { StockModule } from './presentation/stock/stock.module';
import { TransferModule } from './presentation/transfer/transfer.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env'],
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    AuditModule,
    DashboardModule,
    MasterDataModule,
    StockModule,
    InboundModule,
    OutboundModule,
    TransferModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes({
      path: '*path',
      method: RequestMethod.ALL,
    });
  }
}
