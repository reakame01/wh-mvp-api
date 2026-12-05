import { CreateCategoryUseCase } from '../src/application/master-data/create-category.use-case';
import { CreateProductUseCase } from '../src/application/master-data/create-product.use-case';
import { GetProductUseCase } from '../src/application/master-data/get-product.use-case';
import { ListProductsUseCase } from '../src/application/master-data/list-products.use-case';
import { UpdateProductUseCase } from '../src/application/master-data/update-product.use-case';
import type { AuditActor } from '../src/application/audit/audit-entry';
import { Role } from '../src/domain/auth/role';
import { InvalidMasterDataInputError } from '../src/domain/master-data/master-data.errors';
import { PrismaCategoryRepository } from '../src/infrastructure/master-data/prisma-category.repository';
import { PrismaProductRepository } from '../src/infrastructure/master-data/prisma-product.repository';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';

describe('product standard cost (integration)', () => {
  const prisma = new PrismaService();
  const products = new PrismaProductRepository(prisma);
  const createCategory = new CreateCategoryUseCase(
    new PrismaCategoryRepository(prisma),
  );
  const createProduct = new CreateProductUseCase(products);
  const updateProduct = new UpdateProductUseCase(products);
  const getProduct = new GetProductUseCase(products);
  const listProducts = new ListProductsUseCase(products);
  const runId = `sc-${Date.now()}`;
  const actor: AuditActor = { userId: '', role: Role.Manager };

  beforeAll(async () => {
    await prisma.$connect();
    const user = await prisma.user.create({
      data: {
        email: `${runId}@standard-cost.test`,
        passwordHash: 'unused',
        fullName: 'Standard cost',
        role: 'Manager',
      },
    });
    actor.userId = user.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('defaults a missing standard cost to 0.0000 and keeps a supplied cost at four places', async () => {
    const category = await createCategory.execute(
      { code: `SC-${runId}`.slice(0, 32), name: 'Cost' },
      actor,
    );
    const plain = await createProduct.execute(
      {
        sku: `SC0-${runId}`.slice(0, 32),
        name: 'Plain',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: '0',
      },
      actor,
    );
    expect(plain.standardCost).toBe('0.0000');
    const created = await prisma.auditLog.findFirst({
      where: { entityId: plain.id, action: 'PRODUCT_CREATED' },
    });
    expect(created?.after).toMatchObject({ standardCost: '0.0000' });

    const priced = await createProduct.execute(
      {
        sku: `SC1-${runId}`.slice(0, 32),
        name: 'Priced',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: '1',
        standardCost: '12.5',
      },
      actor,
    );
    expect((await getProduct.execute(priced.id)).standardCost).toBe('12.5000');
    const page = await listProducts.execute({
      page: 1,
      pageSize: 20,
      search: priced.sku,
    });
    expect(page.data[0]?.standardCost).toBe('12.5000');
  });

  it('patches only the standard cost and audits the previous value', async () => {
    const category = await createCategory.execute(
      { code: `SP-${runId}`.slice(0, 32), name: 'Patch' },
      actor,
    );
    const product = await createProduct.execute(
      {
        sku: `SP-${runId}`.slice(0, 32),
        name: 'Patch me',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: '2',
        standardCost: '1',
      },
      actor,
    );
    const updated = await updateProduct.execute(
      { id: product.id, standardCost: '9.99' },
      actor,
    );
    expect(updated.name).toBe('Patch me');
    expect(updated.standardCost).toBe('9.9900');
    const row = await prisma.auditLog.findFirst({
      where: { entityId: product.id, action: 'PRODUCT_UPDATED' },
      orderBy: { occurredAt: 'desc' },
    });
    expect(row?.before).toEqual({ standardCost: '1.0000' });
    expect(row?.after).toEqual({ standardCost: '9.9900' });
  });

  it('rejects a negative standard cost in the use case and in the database', async () => {
    const category = await createCategory.execute(
      { code: `SN-${runId}`.slice(0, 32), name: 'Negative' },
      actor,
    );
    const product = await createProduct.execute(
      {
        sku: `SN-${runId}`.slice(0, 32),
        name: 'Guarded',
        categoryId: category.id,
        unit: 'EA',
        reorderPoint: '0',
      },
      actor,
    );
    await expect(
      updateProduct.execute({ id: product.id, standardCost: '-1' }, actor),
    ).rejects.toBeInstanceOf(InvalidMasterDataInputError);

    await expect(
      prisma.$executeRaw`UPDATE "products" SET "standard_cost" = -1 WHERE "id" = ${product.id}`,
    ).rejects.toThrow(/products_standard_cost_check/);
    expect((await getProduct.execute(product.id)).standardCost).toBe('0.0000');
  });
});
