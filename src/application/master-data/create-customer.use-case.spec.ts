import { Role } from '../../domain/auth/role';
import {
  CustomerCodeTakenError,
  InvalidMasterDataInputError,
} from '../../domain/master-data/master-data.errors';
import { CreateCustomerUseCase } from './create-customer.use-case';
import { CustomerRepositoryPort } from './ports/customer.repository.port';

describe('CreateCustomerUseCase', () => {
  const customers: jest.Mocked<CustomerRepositoryPort> = {
    findById: jest.fn(),
    findByCode: jest.fn(),
    list: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const actor = { userId: 'user-1', role: Role.Manager };
  const useCase = new CreateCustomerUseCase(customers);

  beforeEach(() => jest.clearAllMocks());

  it('creates a customer with a trimmed uppercase code and blank contact as null', async () => {
    customers.findByCode.mockResolvedValue(null);
    customers.create.mockResolvedValue({
      id: 'c1',
      code: 'CUS-001',
      name: 'Siam Retail',
      email: null,
      phone: null,
      address: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await useCase.execute(
      {
        code: ' cus-001 ',
        name: ' Siam Retail ',
        email: '  ',
      },
      actor,
    );

    expect(customers.create).toHaveBeenCalledWith(
      {
        code: 'CUS-001',
        name: 'Siam Retail',
        email: null,
        phone: null,
        address: null,
      },
      actor,
    );
  });

  it('rejects a blank code', async () => {
    await expect(
      useCase.execute({ code: '   ', name: 'Siam Retail' }, actor),
    ).rejects.toBeInstanceOf(InvalidMasterDataInputError);
    expect(customers.create).not.toHaveBeenCalled();
  });

  it('rejects a blank name', async () => {
    await expect(
      useCase.execute({ code: 'CUS-001', name: '  ' }, actor),
    ).rejects.toBeInstanceOf(InvalidMasterDataInputError);
  });

  it('rejects a duplicate code', async () => {
    customers.findByCode.mockResolvedValue({
      id: 'c1',
      code: 'CUS-001',
      name: 'Existing',
      email: null,
      phone: null,
      address: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(
      useCase.execute({ code: 'cus-001', name: 'Another' }, actor),
    ).rejects.toBeInstanceOf(CustomerCodeTakenError);
    expect(customers.create).not.toHaveBeenCalled();
  });
});
