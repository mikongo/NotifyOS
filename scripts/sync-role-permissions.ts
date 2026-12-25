// Makes the database's built-in roles match permissions.ts. The seed only ever adds, so taking access away needs this.
// Custom roles are left alone. Prints what would change; pass --apply to change it.
import { PrismaClient } from "@prisma/client";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "../packages/services/src/permissions";

const prisma = new PrismaClient();
const apply = process.argv.includes("--apply");

async function main() {
  console.log(apply ? "Applying changes:" : "Preview only. Nothing is changed without --apply.");
  for (const key of ["*", ...PERMISSIONS]) if (apply) await prisma.permission.upsert({ where: { key }, update: {}, create: { key } });
  for (const name of ROLES) {
    const wanted = new Set<string>(ROLE_PERMISSIONS[name]);
    const role = await prisma.role.findUnique({ where: { name }, include: { permissions: { include: { permission: true } } } });
    const held = new Set(role?.permissions.map((row) => row.permission.key));
    const add = [...wanted].filter((key) => !held.has(key));
    const remove = [...held].filter((key) => !wanted.has(key));
    if (!add.length && !remove.length) continue;
    console.log(`${name}${role ? "" : " (new role)"}: add [${add.join(", ")}] remove [${remove.join(", ")}]`);
    if (!apply) continue;
    await prisma.$transaction(async (tx) => {
      const { id: roleId } = await tx.role.upsert({ where: { name }, update: {}, create: { name } });
      await tx.rolePermission.deleteMany({ where: { roleId, permission: { key: { in: remove } } } });
      const permissions = await tx.permission.findMany({ where: { key: { in: add } } });
      await tx.rolePermission.createMany({ data: permissions.map((permission) => ({ roleId, permissionId: permission.id })) });
      await tx.auditLog.create({ data: { action: "role.permissions_sync", entity: "Role", entityId: roleId, meta: { added: add, removed: remove } } });
    });
  }
}

main().finally(() => prisma.$disconnect());
