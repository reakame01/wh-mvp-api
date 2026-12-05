import type { AuditActor } from '../../audit/audit-entry';
import { Customer } from '../../../domain/master-data/customer';

export const CUSTOMER_REPOSITORY = Symbol('CUSTOMER_REPOSITORY');

export type CustomerListQuery = {
  page: number;
  pageSize: number;
  search?: string;
  isActive?: boolean;
  sort?: string;
};

export type CustomerCreateInput = {
  code: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
};

export type CustomerUpdateInput = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  isActive?: boolean;
};

export interface CustomerRepositoryPort {
  findById(id: string): Promise<Customer | null>;
  findByCode(code: string): Promise<Customer | null>;
  list(query: CustomerListQuery): Promise<{ items: Customer[]; total: number }>;
  create(input: CustomerCreateInput, actor: AuditActor): Promise<Customer>;
  update(
    id: string,
    input: CustomerUpdateInput,
    actor: AuditActor,
  ): Promise<Customer | null>;
}
