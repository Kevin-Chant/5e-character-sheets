// Read and edit a character sheet from the command line, as a joiner of its
// live session. The code is src/lib/agent; Vite resolves its `src/...` imports.
//
//   node scripts/sheet.mjs --help
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { createServer } from "vite";

// autobahn logs connection chatter to stdout, which has to stay parseable.
console.log = console.warn = () => {};

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vite = await createServer({
  root,
  appType: "custom",
  logLevel: "error",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
const { main } = await vite.ssrLoadModule("/src/lib/agent/cli.ts");
process.exitCode = await main(
  process.argv.slice(2),
  join(root, ".sheet-edits"),
);
await vite.close();
