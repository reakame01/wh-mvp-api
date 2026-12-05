import { Role } from '../../domain/auth/role';
import {
  CustomerNotFoundError,
  InvalidMasterDataInputError,
} from '../../domain/master-data/master-data.errors';
import { CustomerRepositoryPort } from './ports/customer.repository.port';
import { UpdateCustomerUseCase } from './update-customer.use-case';

const stored = {
  id: 'c1',
  code: 'CUS-001',
  name: 'Siam Retail',
  email: null,
  phone: '0800000000',
  address: null,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('UpdateCustomerUseCase', () => {
  const customers: jest.Mocked<CustomerRepositoryPort> = {
    findById: jest.fn(),
    findByCode: jest.fn(),
    list: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const actor = { userId: 'user-1', role: Role.Manager };
  const useCase = new UpdateCustomerUseCase(customers);

  beforeEach(() => jest.clearAllMocks());

  it('throws when the customer is missing', async () => {
    customers.findById.mockResolvedValue(null);
    await expect(
      useCase.execute({ id: 'missing', name: 'X' }, actor),
    ).rejects.toBeInstanceOf(CustomerNotFoundError);
    expect(customers.update).not.toHaveBeenCalled();
  });

  it('deactivates and clears a blank phone without touching omitted fields', async () => {
    customers.findById.mockResolvedValue(stored);
    customers.update.mockResolvedValue({
      ...stored,
      isActive: false,
      phone: null,
    });

    await useCase.execute({ id: 'c1', phone: '  ', isActive: false }, actor);

    expect(customers.update).toHaveBeenCalledWith(
      'c1',
      {
        name: undefined,
        email: undefined,
        phone: null,
        address: undefined,
        isActive: false,
      },
      actor,
    );
  });

  it('trims a new name and stores an explicit null email', async () => {
    customers.findById.mockResolvedValue(stored);
    customers.update.mockResolvedValue({
      ...stored,
      name: 'New Name',
      email: null,
    });

    await useCase.execute({ id: 'c1', name: ' New Name ', email: null }, actor);

    expect(customers.update).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ name: 'New Name', email: null }),
      actor,
    );
  });

  it('rejects a blank name', async () => {
    customers.findById.mockResolvedValue(stored);
    await expect(
      useCase.execute({ id: 'c1', name: '  ' }, actor),
    ).rejects.toBeInstanceOf(InvalidMasterDataInputError);
  });

  it('throws not found when the row disappears under the lock', async () => {
    customers.findById.mockResolvedValue(stored);
    customers.update.mockResolvedValue(null);

    await expect(
      useCase.execute({ id: 'c1', name: 'New' }, actor),
    ).rejects.toBeInstanceOf(CustomerNotFoundError);
  });
});
