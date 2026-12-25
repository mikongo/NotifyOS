// Runs the standalone server from a copy outside the project, as a deployment does. Inside the project, a file the build
// failed to pack is still found in the project's node_modules, and the tests pass on something that crashes when live.
import { cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const target = path.join(tmpdir(), "notify-os-standalone");
rmSync(target, { recursive: true, force: true });
cpSync(".next/standalone", target, { recursive: true, dereference: true });
await import(pathToFileURL(path.join(target, "server.js")).href);
