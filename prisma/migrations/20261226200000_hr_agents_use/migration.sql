-- HR staff can use their department's agent. Live databases already have the roles; a fresh one gets this from the seed.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id" FROM "Role" r, "Permission" p WHERE r."name" = 'HR' AND p."key" = 'agents.use'
ON CONFLICT DO NOTHING;
