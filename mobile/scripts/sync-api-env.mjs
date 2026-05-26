/**
 * Delegates to the shared web+mobile API sync script.
 * Run from mobile/: npm run setup:api
 */
import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const script = path.join(root, "scripts", "sync-dev-api.mjs");
const result = spawnSync(process.execPath, [script], { stdio: "inherit", cwd: root });
process.exit(result.status ?? 1);
