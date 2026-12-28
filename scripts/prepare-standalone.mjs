// `next build` leaves static assets out of the standalone server folder. The Dockerfile does the same copy.
import { cpSync, existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";

cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
if (existsSync("public")) cpSync("public", ".next/standalone/public", { recursive: true });
// Windows without Developer Mode cannot make the links Next uses for Prisma, so those are copied instead. Only the
// missing ones: where the link exists (Linux, CI, Docker), copying over it fails.
function copyMissing(from, to) {
  if (!existsSync(to)) return cpSync(realpathSync(from), to, { recursive: true, dereference: true });
  if (basename(from).startsWith("@")) for (const name of readdirSync(from)) copyMissing(join(from, name), join(to, name));
}
const modules = ".next/node_modules";
if (existsSync(modules)) for (const name of readdirSync(modules)) copyMissing(join(modules, name), join(".next/standalone", modules, name));
