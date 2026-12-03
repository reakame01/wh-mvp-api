import { ListCustomersUseCase } from './list-customers.use-case';
import { CustomerRepositoryPort } from './ports/customer.repository.port';

describe('ListCustomersUseCase', () => {
  const customers = {
    list: jest.fn(),
  } as unknown as jest.Mocked<CustomerRepositoryPort>;
  const useCase = new ListCustomersUseCase(customers);

  beforeEach(() => jest.clearAllMocks());

  it('defaults the page and omits a blank search', async () => {
    customers.list.mockResolvedValue({ items: [], total: 0 });
    const result = await useCase.execute({ search: '   ' });
    expect(customers.list).toHaveBeenCalledWith({
      page: 1,
      pageSize: 20,
      search: undefined,
      isActive: undefined,
      sort: undefined,
    });
    expect(result.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 0,
      totalPages: 0,
    });
  });

  it('treats page 0 as the first page', async () => {
    customers.list.mockResolvedValue({ items: [], total: 0 });
    await useCase.execute({ page: 0, pageSize: 20 });
    expect(customers.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, pageSize: 20 }),
    );
  });

  it('caps pageSize at 100', async () => {
    customers.list.mockResolvedValue({ items: [], total: 250 });
    const result = await useCase.execute({ page: 2, pageSize: 500 });
    expect(customers.list).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, pageSize: 100 }),
    );
    expect(result.meta.totalPages).toBe(3);
  });
});
