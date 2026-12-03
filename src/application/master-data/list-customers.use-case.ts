import { Inject, Injectable } from '@nestjs/common';
import type { Customer } from '../../domain/master-data/customer';
import {
  buildPageMeta,
  normalizePageQuery,
  type PagedResult,
} from '../../domain/master-data/pagination';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
} from './ports/customer.repository.port';

@Injectable()
export class ListCustomersUseCase {
  constructor(
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customers: CustomerRepositoryPort,
  ) {}

  async execute(input: {
    page?: number;
    pageSize?: number;
    search?: string;
    isActive?: boolean;
    sort?: string;
  }): Promise<PagedResult<Customer>> {
    const { page, pageSize } = normalizePageQuery(input.page, input.pageSize);
    const { items, total } = await this.customers.list({
      page,
      pageSize,
      search: input.search?.trim() || undefined,
      isActive: input.isActive,
      sort: input.sort,
    });
    return {
      data: items,
      meta: buildPageMeta(page, pageSize, total),
    };
  }
}
