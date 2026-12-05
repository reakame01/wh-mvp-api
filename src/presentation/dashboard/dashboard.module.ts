import { Module } from '@nestjs/common';
import { GetDashboardSummaryUseCase } from '../../application/dashboard/get-dashboard-summary.use-case';
import { DASHBOARD_REPOSITORY } from '../../application/dashboard/ports/dashboard.repository.port';
import { PrismaDashboardRepository } from '../../infrastructure/dashboard/prisma-dashboard.repository';
import { AuthModule } from '../auth/auth.module';
import { DashboardController } from './dashboard.controller';

@Module({
  imports: [AuthModule],
  controllers: [DashboardController],
  providers: [
    GetDashboardSummaryUseCase,
    { provide: DASHBOARD_REPOSITORY, useClass: PrismaDashboardRepository },
  ],
})
export class DashboardModule {}
