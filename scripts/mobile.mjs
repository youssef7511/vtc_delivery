import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const [role, ...platforms] = process.argv.slice(2);
if (!["customer", "courier"].includes(role) || platforms.some((platform) => !["android", "ios"].includes(platform))) {
  throw new Error("Utilisation : npm run mobile:prepare -- customer|courier android [ios]");
}
const project = path.join(root, "native", role);
const env = { ...process.env, VITE_DELIVERY_ROLE: role.toUpperCase(),
  VITE_DELIVERY_API_URL: process.env.VITE_DELIVERY_API_URL ?? process.env.DELIVERY_ORIGIN };
function run(script, args, cwd) {
  const result = spawnSync(process.execPath, [path.join(root, script), ...args], { cwd, env, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
run("node_modules/vite/bin/vite.js", ["build","--config","mobile/vite.config.ts","--outDir",path.join(project,"www"),"--emptyOutDir"], root);
for (const platform of platforms.length ? platforms : ["android","ios"]) {
  if (!existsSync(path.join(project, platform))) {
    run("node_modules/@capacitor/cli/bin/capacitor", ["add",platform], project);
  }
  run("node_modules/@capacitor/cli/bin/capacitor", ["sync",platform], project);
}
