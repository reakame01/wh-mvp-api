import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CreateCustomerUseCase } from '../../application/master-data/create-customer.use-case';
import { GetCustomerUseCase } from '../../application/master-data/get-customer.use-case';
import { ListCustomersUseCase } from '../../application/master-data/list-customers.use-case';
import { UpdateCustomerUseCase } from '../../application/master-data/update-customer.use-case';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { ListQueryDto } from '../common/dto/list-query.dto';
import { CreateCustomerDto } from './dto/create-customer.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';

@Controller('customers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CustomersController {
  constructor(
    private readonly createCustomer: CreateCustomerUseCase,
    private readonly listCustomers: ListCustomersUseCase,
    private readonly getCustomer: GetCustomerUseCase,
    private readonly updateCustomer: UpdateCustomerUseCase,
  ) {}

  @Get()
  @RequirePermissions('customers:read')
  list(@Query() query: ListQueryDto) {
    return this.listCustomers.execute(query);
  }

  @Post()
  @RequirePermissions('customers:write')
  create(@Body() dto: CreateCustomerDto) {
    return this.createCustomer.execute(dto);
  }

  @Get(':id')
  @RequirePermissions('customers:read')
  get(@Param('id') id: string) {
    return this.getCustomer.execute(id);
  }

  @Patch(':id')
  @RequirePermissions('customers:write')
  update(@Param('id') id: string, @Body() dto: UpdateCustomerDto) {
    return this.updateCustomer.execute({ id, ...dto });
  }
}
