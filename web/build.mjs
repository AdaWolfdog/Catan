import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { loadAssets } from "./assets.mjs";

const projectId = process.argv[2];
if (!projectId?.startsWith("appgprj_")) throw new Error("Pass the Sites project ID to npm run build:web.");
const root = new URL("../", import.meta.url);
const dist = new URL("dist/", root);

await Promise.all([
  mkdir(new URL(".openai/", dist), { recursive: true }),
  mkdir(new URL("server/drizzle/", dist), { recursive: true }),
]);
const manifest = {
  project_id: projectId,
  d1: "DB",
  r2: null,
};
await writeFile(new URL(".openai/hosting.json", dist), JSON.stringify(manifest, null, 2) + "\n");
const migrations = await readdir(new URL("drizzle/", root));
await Promise.all(migrations.filter(name => name.endsWith(".sql")).map(name => (
  copyFile(new URL(`drizzle/${name}`, root), new URL(`server/drizzle/${name}`, dist))
)));
await build({
  bundle: true,
  format: "esm",
  platform: "browser",
  stdin: {
    contents: `import { createWebGame } from "./web/worker.js";
      const assets = new Map(${JSON.stringify([...await loadAssets()])});
      export default createWebGame(assets);`,
    resolveDir: fileURLToPath(root),
    sourcefile: "web-entry.js",
  },
  outfile: fileURLToPath(new URL("server/index.js", dist)),
});
