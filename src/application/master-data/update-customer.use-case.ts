import { Inject, Injectable } from '@nestjs/common';
import { CustomerNotFoundError } from '../../domain/master-data/master-data.errors';
import {
  normalizeOptionalString,
  requireTrimmedNonEmpty,
} from '../../domain/master-data/normalize';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
} from './ports/customer.repository.port';

export type UpdateCustomerInput = {
  id: string;
  name?: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  isActive?: boolean;
};

@Injectable()
export class UpdateCustomerUseCase {
  constructor(
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customers: CustomerRepositoryPort,
  ) {}

  async execute(input: UpdateCustomerInput) {
    const existing = await this.customers.findById(input.id);
    if (!existing) {
      throw new CustomerNotFoundError();
    }

    const name =
      input.name !== undefined
        ? requireTrimmedNonEmpty(input.name, 'name')
        : undefined;

    return this.customers.update(input.id, {
      name,
      email: fieldOrUndefined(input.email),
      phone: fieldOrUndefined(input.phone),
      address: fieldOrUndefined(input.address),
      isActive: input.isActive,
    });
  }
}

function fieldOrUndefined(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  return normalizeOptionalString(value) ?? null;
}
