import { Role } from '../../domain/auth/role';
import {
  CategoryInactiveError,
  CategoryNotFoundError,
  InvalidMasterDataInputError,
  ProductBarcodeTakenError,
  ProductNotFoundError,
} from '../../domain/master-data/master-data.errors';
import { ProductRepositoryPort } from './ports/product.repository.port';
import { UpdateProductUseCase } from './update-product.use-case';

const sample = {
  id: 'p1',
  sku: 'SKU-1',
  barcode: null as string | null,
  name: 'Widget',
  categoryId: 'c1',
  unit: 'EA',
  reorderPoint: '0.0000',
  standardCost: '0.0000',
  imageUrl: null as string | null,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('UpdateProductUseCase', () => {
  const products: jest.Mocked<ProductRepositoryPort> = {
    findById: jest.fn(),
    findBySku: jest.fn(),
    findByBarcode: jest.fn(),
    list: jest.fn(),
    createUnderActiveCategory: jest.fn(),
    update: jest.fn(),
    updateGuardingCategory: jest.fn(),
  };
  const actor = { userId: 'user-1', role: Role.Manager };
  const useCase = new UpdateProductUseCase(products);

  beforeEach(() => jest.clearAllMocks());

  it('rejects invalid reorderPoint', async () => {
    await expect(
      useCase.execute({ id: 'p1', reorderPoint: 'abc' }, actor),
    ).rejects.toBeInstanceOf(InvalidMasterDataInputError);
  });

  it('rejects barcode taken by another product', async () => {
    products.findByBarcode.mockResolvedValue({ ...sample, id: 'other' });

    await expect(
      useCase.execute({ id: 'p1', barcode: '999' }, actor),
    ).rejects.toBeInstanceOf(ProductBarcodeTakenError);
  });

  it('guards activate against inactive category', async () => {
    products.updateGuardingCategory.mockResolvedValue({
      ok: false,
      reason: 'category_inactive',
    });

    await expect(
      useCase.execute({ id: 'p1', isActive: true }, actor),
    ).rejects.toBeInstanceOf(CategoryInactiveError);
  });

  it('maps guarded not_found and category_not_found', async () => {
    products.updateGuardingCategory.mockResolvedValueOnce({
      ok: false,
      reason: 'not_found',
    });
    await expect(
      useCase.execute({ id: 'p1', categoryId: 'c2' }, actor),
    ).rejects.toBeInstanceOf(ProductNotFoundError);

    products.updateGuardingCategory.mockResolvedValueOnce({
      ok: false,
      reason: 'category_not_found',
    });
    await expect(
      useCase.execute({ id: 'p1', categoryId: 'missing' }, actor),
    ).rejects.toBeInstanceOf(CategoryNotFoundError);
  });

  it('passes a standard cost without the category guard', async () => {
    products.findById.mockResolvedValue(sample);
    products.update.mockResolvedValue({ ...sample, standardCost: '9.9900' });

    await useCase.execute({ id: 'p1', standardCost: '9.99' }, actor);

    expect(products.update).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ standardCost: '9.99' }),
      actor,
    );
    expect(products.updateGuardingCategory).not.toHaveBeenCalled();
  });

  it('rejects a standard cost that exceeds Decimal(18,4)', async () => {
    await expect(
      useCase.execute({ id: 'p1', standardCost: '100000000000000' }, actor),
    ).rejects.toBeInstanceOf(InvalidMasterDataInputError);
  });

  it('updates without category guard when only renaming', async () => {
    products.findById.mockResolvedValue(sample);
    products.update.mockResolvedValue({ ...sample, name: 'New' });
    await useCase.execute({ id: 'p1', name: ' New ', barcode: '' }, actor);
    expect(products.update).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ name: 'New', barcode: null }),
      actor,
    );
  });

  it('throws not found on soft deactivate of missing product', async () => {
    products.findById.mockResolvedValue(null);

    await expect(
      useCase.execute({ id: 'missing', isActive: false }, actor),
    ).rejects.toBeInstanceOf(ProductNotFoundError);
  });

  it('throws not found when the row disappears under the lock', async () => {
    products.findById.mockResolvedValue(sample);
    products.update.mockResolvedValue(null);

    await expect(
      useCase.execute({ id: 'p1', name: 'New' }, actor),
    ).rejects.toBeInstanceOf(ProductNotFoundError);
  });
});
