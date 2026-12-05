import { Inject, Injectable } from '@nestjs/common';
import type { AuditActor } from '../audit/audit-entry';
import { CustomerCodeTakenError } from '../../domain/master-data/master-data.errors';
import {
  normalizeOptionalString,
  requireTrimmedNonEmpty,
} from '../../domain/master-data/normalize';
import {
  CUSTOMER_REPOSITORY,
  type CustomerRepositoryPort,
} from './ports/customer.repository.port';

export type CreateCustomerInput = {
  code: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
};

@Injectable()
export class CreateCustomerUseCase {
  constructor(
    @Inject(CUSTOMER_REPOSITORY)
    private readonly customers: CustomerRepositoryPort,
  ) {}

  async execute(input: CreateCustomerInput, actor: AuditActor) {
    const code = requireTrimmedNonEmpty(input.code, 'code').toUpperCase();
    const name = requireTrimmedNonEmpty(input.name, 'name');
    const existing = await this.customers.findByCode(code);
    if (existing) {
      throw new CustomerCodeTakenError();
    }
    return this.customers.create(
      {
        code,
        name,
        email: optionalField(input.email),
        phone: optionalField(input.phone),
        address: optionalField(input.address),
      },
      actor,
    );
  }
}

function optionalField(value: string | null | undefined): string | null {
  const normalized = normalizeOptionalString(value);
  return normalized === undefined ? null : normalized;
}
