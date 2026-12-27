// `next build` leaves static assets out of the standalone server folder. The Dockerfile does the same copy.
import { cpSync, existsSync } from "node:fs";

cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
if (existsSync("public")) cpSync("public", ".next/standalone/public", { recursive: true });
// Windows without Developer Mode cannot make the links Next uses for Prisma, so their files are copied instead.
if (existsSync(".next/node_modules")) cpSync(".next/node_modules", ".next/standalone/.next/node_modules", { recursive: true, dereference: true, force: true });
