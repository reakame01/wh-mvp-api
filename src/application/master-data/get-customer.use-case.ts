import { Inject, Injectable } from '@nestjs/common';
import { CustomerNotFoundError } from '../../domain/master-data/master-data.errors';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
} from './ports/customer.repository.port';

@Injectable()
export class GetCustomerUseCase {
  constructor(
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customers: CustomerRepositoryPort,
  ) {}

  async execute(id: string) {
    const customer = await this.customers.findById(id);
    if (!customer) {
      throw new CustomerNotFoundError();
    }
    return customer;
  }
}
