import { cpSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** The last migration on the live database when features began going live ahead of theirs. */
export const BEFORE_FEATURE_UPDATE = "20261217100000_sekani_memory";

/** A temporary copy of the schema holding only the migrations up to `last`, to build a database that is behind the code. */
export function schemaUpTo(last: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "notify-os-migrations-"));
  cpSync("prisma", dir, { recursive: true, filter: (source) => { const name = path.basename(source); return !/^\d{14}_/.test(name) || name <= last; } });
  return path.join(dir, "schema.prisma");
}
