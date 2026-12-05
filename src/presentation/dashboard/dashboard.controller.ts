import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { GetDashboardSummaryUseCase } from '../../application/dashboard/get-dashboard-summary.use-case';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { DashboardSummaryQueryDto } from './dto/dashboard-summary-query.dto';

@Controller('dashboard')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class DashboardController {
  constructor(private readonly getSummary: GetDashboardSummaryUseCase) {}

  @Get('summary')
  @RequirePermissions('stock:read')
  summary(@Query() query: DashboardSummaryQueryDto) {
    return this.getSummary.execute({ warehouseId: query.warehouseId });
  }
}
