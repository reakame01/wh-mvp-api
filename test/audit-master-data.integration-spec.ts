import { Prisma } from '@prisma/client';
import { CreateCategoryUseCase } from '../src/application/master-data/create-category.use-case';
import { CreateCustomerUseCase } from '../src/application/master-data/create-customer.use-case';
import { CreateLocationUseCase } from '../src/application/master-data/create-location.use-case';
import { CreateProductUseCase } from '../src/application/master-data/create-product.use-case';
import { CreateSupplierUseCase } from '../src/application/master-data/create-supplier.use-case';
import { CreateWarehouseUseCase } from '../src/application/master-data/create-warehouse.use-case';
import { UpdateCategoryUseCase } from '../src/application/master-data/update-category.use-case';
import { UpdateLocationUseCase } from '../src/application/master-data/update-location.use-case';
import { UpdateProductUseCase } from '../src/application/master-data/update-product.use-case';
import { UpdateSupplierUseCase } from '../src/application/master-data/update-supplier.use-case';
import { UpdateWarehouseUseCase } from '../src/application/master-data/update-warehouse.use-case';
import type { AuditActor } from '../src/application/audit/audit-entry';
import { Role } from '../src/domain/auth/role';
import {
  CategoryHasActiveProductsError,
  WarehouseHasActiveLocationsError,
} from '../src/domain/master-data/master-data.errors';
import { PrismaCategoryRepository } from '../src/infrastructure/master-data/prisma-category.repository';
import { PrismaCustomerRepository } from '../src/infrastructure/master-data/prisma-customer.repository';
import { PrismaLocationRepository } from '../src/infrastructure/master-data/prisma-location.repository';
import { PrismaProductRepository } from '../src/infrastructure/master-data/prisma-product.repository';
import { PrismaSupplierRepository } from '../src/infrastructure/master-data/prisma-supplier.repository';
import { PrismaWarehouseRepository } from '../src/infrastructure/master-data/prisma-warehouse.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('audit master data (integration)', () => {
  const prisma = new PrismaService();
  const categories = new PrismaCategoryRepository(prisma);
  const suppliers = new PrismaSupplierRepository(prisma);
  const customers = new PrismaCustomerRepository(prisma);
  const warehouses = new PrismaWarehouseRepository(prisma);
  const locations = new PrismaLocationRepository(prisma);
  const products = new PrismaProductRepository(prisma);
  const createCategory = new CreateCategoryUseCase(categories);
  const updateCategory = new UpdateCategoryUseCase(categories);
  const createSupplier = new CreateSupplierUseCase(suppliers);
  const updateSupplier = new UpdateSupplierUseCase(suppliers);
  const createCustomer = new CreateCustomerUseCase(customers);
  const createWarehouse = new CreateWarehouseUseCase(warehouses);
  const updateWarehouse = new UpdateWarehouseUseCase(warehouses);
  const createLocation = new CreateLocationUseCase(locations);
  const updateLocation = new UpdateLocationUseCase(locations);
  const createProduct = new CreateProductUseCase(products);
  const updateProduct = new UpdateProductUseCase(products);

  const runId = `md-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Manager };

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@audit-master.test`,
        passwordHash: 'unused',
        fullName: 'Master data audit',
        role: 'Manager',
      },
    });
    actor.userId = user.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('audits a category create, a sent field, an empty patch, and skips a rejected deactivate', async () => {
    const category = await createCategory.execute(
      { code: `C-${runId}`.slice(0, 32), name: 'Parts' },
      actor,
    );
    const created = await audits(category.id, 'CATEGORY_CREATED');
    expect(created).toHaveLength(1);
    expect(created[0].before).toBeNull();
    expect(created[0].after).toMatchObject({
      code: category.code,
      name: 'Parts',
      isActive: true,
    });
    expect(created[0].actorUserId).toBe(actor.userId);

    await updateCategory.execute({ id: category.id, name: 'Parts' }, actor);
    const same = await audits(category.id, 'CATEGORY_UPDATED');
    expect(same).toHaveLength(1);
    expect(same[0].before).toEqual({ name: 'Parts' });
    expect(same[0].after).toEqual({ name: 'Parts' });

    await updateCategory.execute({ id: category.id }, actor);
    const patches = await audits(category.id, 'CATEGORY_UPDATED');
    expect(patches).toHaveLength(2);
    expect(patches[1].before).toEqual({});
    expect(patches[1].after).toEqual({});

    await prisma.product.create({
      data: {
        sku: `P-${runId}`.slice(0, 32),
        name: 'Blocks deactivate',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: new Prisma.Decimal('1'),
      },
    });
    await expect(
      updateCategory.execute({ id: category.id, isActive: false }, actor),
    ).rejects.toBeInstanceOf(CategoryHasActiveProductsError);
    expect(await audits(category.id, 'CATEGORY_UPDATED')).toHaveLength(2);
  });

  it('audits supplier and customer contact fields and rolls back a duplicate customer', async () => {
    const supplier = await createSupplier.execute(
      {
        code: `S-${runId}`.slice(0, 32),
        name: 'Acme',
        email: 'a@acme.test',
      },
      actor,
    );
    await updateSupplier.execute({ id: supplier.id, email: null }, actor);
    const supplierRows = await audits(supplier.id, 'SUPPLIER_UPDATED');
    expect(supplierRows[0].before).toEqual({ email: 'a@acme.test' });
    expect(supplierRows[0].after).toEqual({ email: null });

    const code = `U-${runId}`.slice(0, 32);
    const customer = await createCustomer.execute(
      { code, name: 'Buyer' },
      actor,
    );
    expect(await audits(customer.id, 'CUSTOMER_CREATED')).toHaveLength(1);
    await expect(
      customers.create({ code: customer.code, name: 'Other' }, actor),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(await audits(customer.id, 'CUSTOMER_CREATED')).toHaveLength(1);
    const duplicateRows = await prisma.auditLog.findMany({
      where: {
        action: 'CUSTOMER_CREATED',
        after: { path: ['code'], equals: customer.code },
      },
    });
    expect(duplicateRows).toHaveLength(1);
  });

  it('audits warehouse, location, and product changes and skips a blocked warehouse deactivate', async () => {
    const warehouse = await createWarehouse.execute(
      { code: `W-${runId}`.slice(0, 32), name: 'Main' },
      actor,
    );
    const location = await createLocation.execute(
      { warehouseId: warehouse.id, code: 'A-01', name: 'Aisle' },
      actor,
    );
    expect(await audits(location.id, 'LOCATION_CREATED')).toHaveLength(1);

    await expect(
      updateWarehouse.execute({ id: warehouse.id, isActive: false }, actor),
    ).rejects.toBeInstanceOf(WarehouseHasActiveLocationsError);
    expect(await audits(warehouse.id, 'WAREHOUSE_UPDATED')).toHaveLength(0);

    await updateLocation.execute({ id: location.id, name: 'Aisle 1' }, actor);
    const locationRows = await audits(location.id, 'LOCATION_UPDATED');
    expect(locationRows[0].before).toEqual({ name: 'Aisle' });
    expect(locationRows[0].after).toEqual({ name: 'Aisle 1' });

    const category = await createCategory.execute(
      { code: `PC-${runId}`.slice(0, 32), name: 'Product cat' },
      actor,
    );
    const product = await createProduct.execute(
      {
        sku: `SKU-${runId}`.slice(0, 32),
        name: 'Bolt',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: '10',
      },
      actor,
    );
    const created = await audits(product.id, 'PRODUCT_CREATED');
    expect(created[0].after).toMatchObject({ reorderPoint: '10.0000' });

    await updateProduct.execute(
      { id: product.id, reorderPoint: '5', imageUrl: null },
      actor,
    );
    const updated = await audits(product.id, 'PRODUCT_UPDATED');
    expect(updated[0].before).toEqual({
      reorderPoint: '10.0000',
      imageUrl: null,
    });
    expect(updated[0].after).toEqual({
      reorderPoint: '5.0000',
      imageUrl: null,
    });
  });

  async function audits(entityId: string, action: string) {
    return prisma.auditLog.findMany({
      where: { entityId, action },
      orderBy: { occurredAt: 'asc' },
    });
  }
});
