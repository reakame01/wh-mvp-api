import { Role } from '@prisma/client';
import { PrismaService } from '../src/infrastructure/prisma/prisma.service';
import { ensureRolePermission } from './ensure-role-permission';

describe('ensureRolePermission (integration)', () => {
  const prisma = new PrismaService();
  const code = `race-${Date.now()}`;

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    const permission = await prisma.permission.findUnique({ where: { code } });
    if (permission) {
      await prisma.rolePermission.deleteMany({
        where: { permissionId: permission.id },
      });
      await prisma.permission.delete({ where: { id: permission.id } });
    }
    await prisma.$disconnect();
  });

  it('keeps one row when the same grant runs concurrently', async () => {
    await Promise.all(
      Array.from({ length: 12 }, () =>
        ensureRolePermission(prisma, Role.Staff, code, 'race'),
      ),
    );

    const permissions = await prisma.permission.findMany({ where: { code } });
    const grants = await prisma.rolePermission.findMany({
      where: { role: Role.Staff, permission: { code } },
    });
    expect(permissions).toHaveLength(1);
    expect(grants).toHaveLength(1);
  });
});
