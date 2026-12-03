import { CustomerNotFoundError } from '../../domain/master-data/master-data.errors';
import { GetCustomerUseCase } from './get-customer.use-case';
import { CustomerRepositoryPort } from './ports/customer.repository.port';

describe('GetCustomerUseCase', () => {
  const customers = {
    findById: jest.fn(),
  } as unknown as jest.Mocked<CustomerRepositoryPort>;
  const useCase = new GetCustomerUseCase(customers);

  beforeEach(() => jest.clearAllMocks());

  it('returns the customer when found', async () => {
    customers.findById.mockResolvedValue({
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
    await expect(useCase.execute('c1')).resolves.toMatchObject({ id: 'c1' });
  });

  it('throws when the customer is missing', async () => {
    customers.findById.mockResolvedValue(null);
    await expect(useCase.execute('missing')).rejects.toBeInstanceOf(
      CustomerNotFoundError,
    );
  });
});
