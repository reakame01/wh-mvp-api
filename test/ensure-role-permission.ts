import { Prisma, Role } from '@prisma/client';
import { PrismaService } from './../src/infrastructure/prisma/prisma.service';

/**
 * CI migrates without seeding, and e2e files run in parallel on one database.
 * Prisma upsert is a read then insert, so two files granting the same pair
 * can both insert and one hits the unique index. That conflict means the row
 * is already there.
 */
export async function ensureRolePermission(
  prisma: PrismaService,
  role: Role,
  code: string,
  description: string = code,
): Promise<void> {
  const permission = await prisma.permission
    .upsert({
      where: { code },
      update: {},
      create: { code, description },
    })
    .catch(async (error: unknown) => {
      if (!isUniqueConflict(error)) {
        throw error;
      }
      return prisma.permission.findUniqueOrThrow({ where: { code } });
    });

  await prisma.rolePermission
    .upsert({
      where: {
        role_permissionId: { role, permissionId: permission.id },
      },
      update: {},
      create: { role, permissionId: permission.id },
    })
    .catch((error: unknown) => {
      if (!isUniqueConflict(error)) {
        throw error;
      }
    });
}

function isUniqueConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
