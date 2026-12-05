import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AllocateSalesOrderUseCase } from '../../application/outbound/allocate-sales-order.use-case';
import { CancelSalesOrderUseCase } from '../../application/outbound/cancel-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../../application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../../application/outbound/create-sales-order.use-case';
import { GetPickListUseCase } from '../../application/outbound/get-pick-list.use-case';
import { GetSalesOrderUseCase } from '../../application/outbound/get-sales-order.use-case';
import { ListSalesOrdersUseCase } from '../../application/outbound/list-sales-orders.use-case';
import { PickSalesOrderUseCase } from '../../application/outbound/pick-sales-order.use-case';
import { ShipSalesOrderUseCase } from '../../application/outbound/ship-sales-order.use-case';
import { toAuditActor } from '../common/to-audit-actor';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { RequestUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { ListSalesOrdersQueryDto } from './dto/list-sales-orders-query.dto';

@Controller('sales-orders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SalesOrdersController {
  constructor(
    private readonly createSalesOrder: CreateSalesOrderUseCase,
    private readonly confirmSalesOrder: ConfirmSalesOrderUseCase,
    private readonly allocateSalesOrder: AllocateSalesOrderUseCase,
    private readonly pickSalesOrder: PickSalesOrderUseCase,
    private readonly shipSalesOrder: ShipSalesOrderUseCase,
    private readonly cancelSalesOrder: CancelSalesOrderUseCase,
    private readonly listSalesOrders: ListSalesOrdersUseCase,
    private readonly getSalesOrder: GetSalesOrderUseCase,
    private readonly getPickList: GetPickListUseCase,
  ) {}

  @Post()
  @RequirePermissions('outbound:write')
  async create(
    @Body() dto: CreateSalesOrderDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.createSalesOrder.execute({
      customerId: dto.customerId,
      warehouseId: dto.warehouseId,
      requestedShipAt: dto.requestedShipAt,
      lines: dto.lines,
      actor: toAuditActor(user),
      idempotencyKey: idempotencyKey ?? '',
    });
    res.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Post(':id/confirm')
  @RequirePermissions('outbound:write')
  confirm(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.confirmSalesOrder.execute(id, toAuditActor(user));
  }

  @Post(':id/allocate')
  @RequirePermissions('outbound:write')
  allocate(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.allocateSalesOrder.execute(id, toAuditActor(user));
  }

  @Post(':id/pick')
  @RequirePermissions('outbound:fulfil')
  pick(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.pickSalesOrder.execute(id, toAuditActor(user));
  }

  @Post(':id/ship')
  @RequirePermissions('outbound:fulfil')
  ship(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.shipSalesOrder.execute(id, toAuditActor(user));
  }

  @Post(':id/cancel')
  @RequirePermissions('outbound:write')
  cancel(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.cancelSalesOrder.execute(id, toAuditActor(user));
  }

  @Get()
  @RequirePermissions('outbound:read')
  list(@Query() query: ListSalesOrdersQueryDto) {
    return this.listSalesOrders.execute(query);
  }

  @Get(':id/pick-list')
  @RequirePermissions('outbound:read')
  pickList(@Param('id') id: string) {
    return this.getPickList.execute(id);
  }

  @Get(':id')
  @RequirePermissions('outbound:read')
  get(@Param('id') id: string) {
    return this.getSalesOrder.execute(id);
  }
}
