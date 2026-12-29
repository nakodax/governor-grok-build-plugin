// grok-build/src/run-setup.ts
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// grok-build/src/user-hooks.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var userHooksFile = () => path.join(os.homedir(), ".cursor", "hooks.json");
var FROM_USER_HOOKS = "user-hooks";
var OURS = /[\\/]scripts[\\/](?:prompt|tool|reply|session)-[a-z]+\.mjs" user-hooks$/;
var isOurs = (e) => typeof e?.command === "string" && OURS.test(e.command);
function read(file) {
  if (!fs.existsSync(file)) return {};
  const content = JSON.parse(fs.readFileSync(file, "utf8"));
  const lists = Object.values(content?.hooks ?? {});
  if (typeof content !== "object" || content === null || Array.isArray(content) || !lists.every(Array.isArray)) throw new Error("not a hooks file");
  return content;
}
function without(hooks) {
  return Object.fromEntries(Object.entries(hooks).map(([event, list]) => [event, list.filter((e) => !isOurs(e))]).filter(([, list]) => list.length > 0));
}
function setUp(root, remove, file = userHooksFile()) {
  if (remove && !fs.existsSync(file)) return;
  const content = read(file);
  const hooks = without(content.hooks ?? {});
  if (!remove) {
    const own = JSON.parse(fs.readFileSync(path.join(root, "hooks", "hooks.json"), "utf8"));
    for (const [event, list] of Object.entries(own.hooks)) {
      const added = list.map((e) => ({ ...e, command: `node "${path.join(root, "scripts", path.basename(e.command))}" ${FROM_USER_HOOKS}` }));
      hooks[event] = [...hooks[event] ?? [], ...added];
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...content, version: content.version ?? 1, hooks }, null, 2)}
`);
}

// grok-build/src/run-setup.ts
var [action] = process.argv.slice(2);
if (action !== void 0 && action !== "remove") {
  console.error("Usage: node setup.mjs [remove]");
  process.exit(2);
}
try {
  setUp(path2.join(path2.dirname(fileURLToPath(import.meta.url)), ".."), action === "remove");
  console.log(action === "remove" ? "Governor hooks removed from ~/.cursor/hooks.json." : "Governor hooks added to ~/.cursor/hooks.json. Restart Grok Build, then start a new chat.");
} catch (e) {
  console.error(`Nothing changed: ~/.cursor/hooks.json could not be read or written (${e instanceof Error ? e.message : "error"}).`);
  process.exit(1);
}
