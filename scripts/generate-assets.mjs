import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const outDir = resolve(repo, "src/generated");
mkdirSync(outDir, { recursive: true });

function assetHelperSnippet() {
  return [
    "function resolveAsset(rel: string): string {",
    "  try {",
    "    const base = import.meta.url;",
    "    if (base) {",
    '      const prefix = base.includes("/src/generated/") ? "../../" : "./";',
    "      return new URL(prefix + rel, base).href;",
    "    }",
    "  } catch { /* ignore */ }",
    "  return rel;",
    "}",
    "",
  ].join("\n");
}

writeFileSync(
  resolve(outDir, "mousey.ts"),
  `${assetHelperSnippet()}export const MOUSEY_SITTING_DATA_URL = resolveAsset("assets/branding/mousey.png");\n`,
);

writeFileSync(
  resolve(outDir, "blood.ts"),
  `${assetHelperSnippet()}export const BLOOD_POOL_DATA_URL = resolveAsset("assets/branding/blood.png");\n`,
);

writeFileSync(
  resolve(outDir, "poof.ts"),
  `${assetHelperSnippet()}export const POOF_GIF_DATA_URL = resolveAsset("assets/branding/expressions/poof.gif");\n`,
);

const exprDir = resolve(repo, "assets/branding/expressions");
const exprEntries = [];
for (const name of readdirSync(exprDir).sort()) {
  if (!name.endsWith(".webp")) continue;
  const key = name.slice(0, -5);
  exprEntries.push(`  ${JSON.stringify(key)}: resolveAsset(${JSON.stringify(`assets/branding/expressions/${name}`)}),`);
}
writeFileSync(
  resolve(outDir, "expressions.ts"),
  `${assetHelperSnippet()}export const MOUSEY_EXPRESSIONS: Record<string, string> = {\n${exprEntries.join("\n")}\n};\n`,
);

const readmePath = resolve(repo, ".github/README.md");
const docs = {};
if (existsSync(readmePath)) {
  docs["lumiagent-overview.md"] = readFileSync(readmePath, "utf8");
}
const hash = createHash("sha256");
for (const path of Object.keys(docs).sort()) hash.update(`${path}\0${docs[path]}\0`);
const version = hash.digest("hex").slice(0, 16);
writeFileSync(
  resolve(outDir, "lumiverse-docs.ts"),
  `export const LUMIVERSE_DOCS_VERSION = ${JSON.stringify(version)};\n` +
    `export const LUMIVERSE_DOCS_HOST_VERSION = "1.3.0";\n` +
    `export const LUMIVERSE_DOCS: Record<string, string> = ${JSON.stringify(docs, null, 2)};\n`,
);
