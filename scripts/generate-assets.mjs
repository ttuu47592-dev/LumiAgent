import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const outDir = resolve(repo, "src/generated");
mkdirSync(outDir, { recursive: true });

function toDataUrl(filePath, mimeType) {
  const bytes = readFileSync(filePath);
  return `data:${mimeType};base64,${bytes.toString("base64")}`;
}

const mouseyUrl = toDataUrl(resolve(repo, "assets/branding/mousey.png"), "image/png");
writeFileSync(
  resolve(outDir, "mousey.ts"),
  `export const MOUSEY_SITTING_DATA_URL = ${JSON.stringify(mouseyUrl)};\n`,
);

const bloodUrl = toDataUrl(resolve(repo, "assets/branding/blood.png"), "image/png");
writeFileSync(
  resolve(outDir, "blood.ts"),
  `export const BLOOD_POOL_DATA_URL = ${JSON.stringify(bloodUrl)};\n`,
);

const poofUrl = toDataUrl(resolve(repo, "assets/branding/expressions/poof.gif"), "image/gif");
writeFileSync(
  resolve(outDir, "poof.ts"),
  `export const POOF_GIF_DATA_URL = ${JSON.stringify(poofUrl)};\n`,
);

const exprDir = resolve(repo, "assets/branding/expressions");
const exprMap = {};
for (const name of readdirSync(exprDir).sort()) {
  if (!name.endsWith(".webp")) continue;
  const key = name.slice(0, -5);
  exprMap[key] = toDataUrl(resolve(exprDir, name), "image/webp");
}
writeFileSync(
  resolve(outDir, "expressions.ts"),
  `export const MOUSEY_EXPRESSIONS: Record<string, string> = ${JSON.stringify(exprMap, null, 2)};\n`,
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
