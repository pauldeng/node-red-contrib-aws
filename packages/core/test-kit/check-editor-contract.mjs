#!/usr/bin/env node
// Source checks for conventional static registrations (no browser, no Node-RED). Not a JS parser: the e2e tests
// prove that each control persists and that the editor and the runtime agree. This script fails on:
//   - a missing paired .html, a missing template (data-template-name) or help (data-help-name) block
//   - duplicate element ids inside one template, or an id with a dot
//   - a registered type without a `defaults` object, or a secret-like name in `defaults` (exported with the flow)
// Usage: node check-editor-contract.mjs [package-dir]      exit 1 on FAIL
import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? ".");
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const entries = Object.values(pkg["node-red"]?.nodes ?? {});
if (!entries.length) {
  console.error("package.json has no node-red.nodes");
  process.exit(2);
}
const res = { fail: [], warn: [], pass: [] };
const F = (m) => res.fail.push(m),
  W = (m) => res.warn.push(m),
  P = (m) => res.pass.push(m);

const stripComments = (js) => js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
function balancedBlock(src, from) {
  // src[from] === "{" -> returns the block text
  let depth = 0,
    i = from,
    inStr = null;
  for (; i < src.length; i++) {
    const c = src[i],
      prev = src[i - 1];
    if (inStr) {
      if (c === inStr && prev !== "\\") inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      inStr = c;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return src.slice(from, i + 1);
  }
  return src.slice(from);
}

for (const rel of entries) {
  const html = join(dir, rel).replace(/\.js$/, ".html");
  if (!existsSync(html)) {
    F(`${rel}: no paired .html`);
    continue;
  }
  const raw = readFileSync(html, "utf8");
  // comments removed inside <script type="text/javascript"> blocks only (help/markdown must stay intact)
  const src = raw.replace(
    /(<script[^>]*type=["']text\/javascript["'][^>]*>)([\s\S]*?)(<\/script>)/g,
    (_, a, b, c) => a + stripComments(b) + c,
  );

  // duplicate ids inside one template (only one template is in the DOM at a time)
  for (const t of src.matchAll(/data-template-name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/script>/g)) {
    const ids = [...t[2].matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]);
    const dupes = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
    dupes.length ? F(`${t[1]}: duplicate ids in template: ${dupes.join(", ")}`) : P(`${t[1]}: template ids unique`);
    const dotted = ids.find((id) => id.includes("."));
    dotted && F(`${t[1]}: id "${dotted}" contains a dot; jQuery reads #a.b as id plus class`);
  }

  // per registered type
  for (const m of src.matchAll(/RED\.nodes\.registerType\(\s*["'`]([^"'`]+)["'`]\s*,\s*{/g)) {
    const type = m[1];
    const def = balancedBlock(src, m.index + m[0].length - 1);
    const dm = def.match(/\bdefaults\s*:\s*{/);
    if (!dm) {
      F(`${type}: no defaults object`);
      continue;
    }
    const defaultsBlock = balancedBlock(def, dm.index + dm[0].length - 1);
    const keys = [...defaultsBlock.matchAll(/(?:^|[,{])\s*["']?([A-Za-z_$][\w$]*)["']?\s*:\s*{/gm)].map((k) => k[1]);
    const tmplMatch = src.match(
      new RegExp(
        `data-template-name=["']${type.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>([\\s\\S]*?)<\\/script>`,
      ),
    );
    tmplMatch ? P(`${type}: template present`) : F(`${type}: no data-template-name template`);
    const helpRe = new RegExp(`data-help-name=["']${type.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`);
    helpRe.test(src) ? P(`${type}: help present`) : F(`${type}: no data-help-name help block`);
    // Node-RED renders a ": name (type) : text" line as a property list only at column 0.
    const block = src.match(new RegExp(`<script[^>]*text/markdown[^>]*${helpRe.source}[^>]*>([\\s\\S]*?)<\\/script>`));
    const help = (block?.[1] ?? "").replace(/^```[\s\S]*?^```/gm, ""); // Markdown help only, without code blocks
    if (/^[ \t]+: [^:]+ : /m.test(help))
      F(`${type}: an indented ": name (type) : text" line in the help renders as text, not as a property list`);
    const secretInDefaults = keys.find((k) => /^(password|secret|token|apiKey|passphrase)$/i.test(k));
    secretInDefaults &&
      (src.includes("allow-secret-default:") ? W : F)(
        `${type}: defaults.${secretInDefaults} looks like a secret in defaults (exported with the flow); move it to credentials or document a migration with an allow-secret-default: comment`,
      );
    P(`${type}: ${keys.length} defaults`);
  }
}

for (const l of res.pass) console.log(`PASS ${l}`);
for (const l of res.warn) console.log(`WARN ${l}`);
for (const l of res.fail) console.log(`FAIL ${l}`);
console.log(`\n${res.pass.length} pass, ${res.warn.length} warn, ${res.fail.length} fail`);
process.exit(res.fail.length ? 1 : 0);
