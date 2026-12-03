import type {
  ActivePresetDTO,
  CharacterDTO,
  ChatDTO,
  ChatGetMessageDTO,
  ChatMessageDTO,
  ConnectionProfileDTO,
  ImageDTO,
  ImageGenConnectionDTO,
  ImageGenProviderDTO,
  ImageGenResultDTO,
  PersonaDTO,
  PromptBlockCategoryGroupDTO,
  PromptBlockPositionDTO,
  PromptBlockRoleDTO,
  PromptBlockSnapshotDTO,
  RegexMacroModeDTO,
  RegexPlacementDTO,
  RegexScriptDTO,
  RegexScopeDTO,
  RegexTargetDTO,
  SpindleAPI,
  StreamChunkDTO,
  UserPresetDTO,
  WorldBookDTO,
  WorldBookEntryDTO,
} from "lumiverse-spindle-types";
import spindleManifest from "../../spindle.json";
import { base64ToBytes, bytesToBase64 } from "../lib/bytes";
import type {
  STCharacter,
  STChatMessage,
  STContext,
  STRegexScript,
  STWorldInfo,
  STWorldInfoEntry,
} from "./sillytavern-types";

export interface SillyTavernTransport {
  readonly spindle: SpindleAPI;
  hydrateStorage(): Promise<void>;
  registerFrontendReceiver(fn: (msg: unknown) => void): () => void;
  dispatchFrontendMessage(msg: unknown, frontendSessionId?: string): Promise<void>;
  stageDirectUpload(file: File, onProgress?: (fraction: number) => void): Promise<string>;
  getStagedDownloadUrl(fileId: string): { fileName: string; url: string } | null;
  exportBackupJson(): Promise<string>;
  importBackupJson(rawJson: string): Promise<{ nodes: number }>;
}

interface StoredNode {
  kind: "file" | "dir";
  data: Uint8Array | string;
  mtimeMs: number;
}

interface StoredImageRecord {
  dto: ImageDTO;
  bytes: Uint8Array;
  dataUrl: string;
}

const IDB_NAME = "lumiagent_st_storage_v1";
const IDB_STORE = "nodes";
const WB_META_PATH = "__st_meta/worldbooks.json";
const MAX_CACHED_IMAGES = 24;

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function normPath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === "string" ? new TextEncoder().encode(data) : data;
}

function toText(data: Uint8Array | string): string {
  return typeof data === "string" ? data : new TextDecoder().decode(data);
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function sanitizeJsonHeaders(st: STContext): Record<string, string> {
  const base = st.getRequestHeaders?.() ?? {};
  return { ...base, "Content-Type": "application/json" };
}

function sanitizeUploadHeaders(st: STContext): Record<string, string> {
  const base = { ...(st.getRequestHeaders?.() ?? {}) };
  delete base["Content-Type"];
  delete base["content-type"];
  return base;
}

const ST_SOURCE_ALIASES: Record<string, string> = {
  openai: "openai",
  oai: "openai",
  claude: "claude",
  anthropic: "claude",
  openrouter: "openrouter",
  makersuite: "makersuite",
  google: "makersuite",
  gemini: "makersuite",
  google_ai_studio: "makersuite",
  aistudio: "makersuite",
  vertexai: "vertexai",
  google_vertex: "vertexai",
  vertex: "vertexai",
  ai21: "ai21",
  mistralai: "mistralai",
  mistral: "mistralai",
  cohere: "cohere",
  perplexity: "perplexity",
  groq: "groq",
  deepseek: "deepseek",
  xai: "xai",
  grok: "xai",
  "x.ai": "xai",
  nanogpt: "nanogpt",
  pollinations: "pollinations",
  custom: "custom",
  "openai-compatible": "custom",
  openai_compatible: "custom",
  custom_openai: "custom",
  aimlapi: "aimlapi",
  moonshot: "moonshot",
  kimi: "moonshot",
  fireworks: "fireworks",
  cometapi: "cometapi",
  azure_openai: "azure_openai",
  "azure-openai": "azure_openai",
  azure: "azure_openai",
  zai: "zai",
  "z.ai": "zai",
  zhipu: "zai",
  zai_coding: "zai",
  chutes: "chutes",
  electronhub: "electronhub",
  siliconflow: "siliconflow",
};

const TEXT_COMPLETION_APIS = new Set([
  "textgenerationwebui",
  "kobold",
  "koboldhorde",
  "koboldcpp",
  "novel",
  "horde",
  "ollama",
  "ooba",
  "aphrodite",
  "tabby",
  "llamacpp",
  "vllm",
  "mancer",
  "together",
  "infermaticai",
  "dreamgen",
  "featherless",
  "generic",
]);

function normalizeStSource(raw: unknown): string {
  const s = String(raw ?? "openai").trim();
  if (!s) return "openai";
  const lower = s.toLowerCase();
  if (ST_SOURCE_ALIASES[lower]) return ST_SOURCE_ALIASES[lower]!;
  return lower;
}

function toCanonicalProvider(stSource: string): string {
  const s = normalizeStSource(stSource);
  if (s === "makersuite") return "google";
  if (s === "vertexai") return "google_vertex";
  if (s === "claude") return "anthropic";
  return s;
}

function isTextCompletionApi(raw: string): boolean {
  return TEXT_COMPLETION_APIS.has(raw.trim().toLowerCase());
}

const SOURCE_MODEL_KEY: Record<string, string> = {
  openai: "openai_model",
  claude: "claude_model",
  openrouter: "openrouter_model",
  makersuite: "makersuite_model",
  vertexai: "vertexai_model",
  ai21: "ai21_model",
  mistralai: "mistralai_model",
  cohere: "cohere_model",
  perplexity: "perplexity_model",
  groq: "groq_model",
  deepseek: "deepseek_model",
  xai: "xai_model",
  nanogpt: "nanogpt_model",
  pollinations: "pollinations_model",
  custom: "custom_model",
  aimlapi: "aimlapi_model",
  moonshot: "moonshot_model",
  fireworks: "fireworks_model",
  cometapi: "cometapi_model",
  azure_openai: "azure_openai_model",
  zai: "zai_model",
  chutes: "chutes_model",
  electronhub: "electronhub_model",
  siliconflow: "siliconflow_model",
};

function resolveModelForSource(settings: Record<string, unknown>, source: string, explicitModel?: string): string {
  if (explicitModel && explicitModel.trim().length > 0) return explicitModel.trim();
  const key = SOURCE_MODEL_KEY[source];
  if (key && typeof settings[key] === "string" && (settings[key] as string).trim().length > 0) {
    return settings[key] as string;
  }
  const fallback = settings["custom_model"] ?? settings["openai_model"];
  return typeof fallback === "string" && fallback.trim().length > 0 ? fallback : "default";
}

function isUnsupportedSourceError(errText: string, status: number): boolean {
  const lower = errText.toLowerCase();
  return (
    status === 404 ||
    lower.includes("not supported") ||
    lower.includes("unsupported") ||
    lower.includes("unknown source") ||
    lower.includes("does not support") ||
    lower.includes("tools are not") ||
    lower.includes("function calling") ||
    lower.includes("tool_choice") ||
    lower.includes("tool use")
  );
}

interface WireMessageIn {
  role: string;
  content: unknown;
  tool_calls?: Array<{ id: string; name: string; arguments: string }>;
  tool_call_id?: string;
  name?: string;
}

interface WireToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

const GOOGLE_UNSUPPORTED_SCHEMA_KEYS = new Set([
  "additionalProperties",
  "$schema",
  "$id",
  "$ref",
  "$defs",
  "definitions",
  "patternProperties",
  "unevaluatedProperties",
  "propertyNames",
  "title",
  "$comment",
  "default",
  "examples",
  "readOnly",
  "writeOnly",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "uniqueItems",
]);

const GOOGLE_ALLOWED_FORMATS = new Set([
  "float",
  "double",
  "int32",
  "int64",
  "enum",
  "date-time",
]);

function sanitizeToolSchemaForGoogle(node: unknown, isRoot = false): Record<string, unknown> | undefined {
  if (!node || typeof node !== "object" || Array.isArray(node)) return undefined;
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(src)) {
    if (GOOGLE_UNSUPPORTED_SCHEMA_KEYS.has(k)) continue;
    if (k === "format") {
      if (typeof v === "string" && GOOGLE_ALLOWED_FORMATS.has(v)) out["format"] = v;
      continue;
    }
    if (k === "const") {
      out["enum"] = [v];
      continue;
    }
    if (k === "type" && Array.isArray(v)) {
      const nonNull = v.filter((t) => t !== "null");
      out["type"] = String(nonNull[0] ?? "string");
      if (v.includes("null")) out["nullable"] = true;
      continue;
    }
    if ((k === "anyOf" || k === "oneOf") && Array.isArray(v)) {
      const nonNullBranches: Record<string, unknown>[] = [];
      let sawNull = false;
      for (const branch of v) {
        if (branch && typeof branch === "object" && (branch as { type?: unknown }).type === "null") {
          sawNull = true;
          continue;
        }
        const cleaned = sanitizeToolSchemaForGoogle(branch, false);
        if (cleaned) nonNullBranches.push(cleaned);
      }
      if (nonNullBranches.length === 1) {
        Object.assign(out, nonNullBranches[0]);
        if (sawNull) out["nullable"] = true;
      } else if (nonNullBranches.length > 1) {
        out["anyOf"] = nonNullBranches;
      }
      continue;
    }
    if (k === "allOf" && Array.isArray(v)) {
      const branches = v.map((b) => sanitizeToolSchemaForGoogle(b, false)).filter((b): b is Record<string, unknown> => Boolean(b));
      if (branches.length > 0) out["allOf"] = branches;
      continue;
    }
    if (k === "properties" && v && typeof v === "object" && !Array.isArray(v)) {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        const cleaned = sanitizeToolSchemaForGoogle(pv, false);
        if (cleaned) props[pk] = cleaned;
      }
      out["properties"] = props;
      continue;
    }
    if (k === "items") {
      const cleaned = sanitizeToolSchemaForGoogle(v, false);
      if (cleaned) out["items"] = cleaned;
      continue;
    }
    out[k] = v;
  }

  if (out["type"] === "null") {
    out["type"] = "string";
    out["nullable"] = true;
  }

  if (out["type"] === "object") {
    const props = out["properties"] as Record<string, unknown> | undefined;
    if (!props || Object.keys(props).length === 0) {
      if (isRoot) return undefined;
      const desc = typeof out["description"] === "string" && out["description"]
        ? `${out["description"]} (JSON object string)`
        : "JSON object string";
      return {
        type: "string",
        description: desc,
        ...(out["nullable"] ? { nullable: true } : {}),
      };
    }
  }

  return out;
}

function normalizeWireTools(rawTools: unknown): WireToolDef[] {
  if (!Array.isArray(rawTools)) return [];
  const out: WireToolDef[] = [];
  for (const item of rawTools) {
    if (!item || typeof item !== "object") continue;
    const rec = item as {
      name?: unknown;
      description?: unknown;
      parameters?: unknown;
      function?: { name?: unknown; description?: unknown; parameters?: unknown };
    };
    const fn = rec.function && typeof rec.function === "object" ? rec.function : rec;
    const name = typeof fn.name === "string" ? fn.name.trim() : "";
    if (!name) continue;
    out.push({
      name,
      description: typeof fn.description === "string" ? fn.description : "",
      parameters: fn.parameters && typeof fn.parameters === "object"
        ? (fn.parameters as Record<string, unknown>)
        : { type: "object", properties: {} },
    });
  }
  return out;
}

function flattenTextContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content
    .map((part: { type?: string; text?: string }) => (part?.type === "image" ? "[image]" : String(part?.text ?? "")))
    .join("");
}

function buildToolBridgeSystemText(tools: readonly WireToolDef[]): string {
  const compact = tools.map((t) => ({
    name: t.name,
    description: (t.description ?? "").slice(0, 320),
    parameters: t.parameters,
  }));
  return [
    "TOOLS AVAILABLE (XML bridge):",
    "To invoke a tool, emit one or more <tool_call> blocks and wait for results before continuing.",
    'Format: <tool_call>{"name":"TOOL_NAME","arguments":{...}}</tool_call>',
    `Tools: ${JSON.stringify(compact)}`,
  ].join("\n");
}

function convertMessagesForToolBridge(
  messages: ReadonlyArray<WireMessageIn>,
  tools: ReadonlyArray<WireToolDef>,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (tools.length > 0) {
    out.push({ role: "system", content: buildToolBridgeSystemText(tools) });
  }
  for (const m of messages) {
    if (m.role === "assistant") {
      const parts: string[] = [];
      const txt = flattenTextContent(m.content).trim();
      if (txt) parts.push(txt);
      for (const tc of m.tool_calls ?? []) {
        parts.push(`<tool_call>${JSON.stringify({ name: tc.name, arguments: tc.arguments })}</tool_call>`);
      }
      out.push({ role: "assistant", content: parts.join("\n") || "" });
      continue;
    }
    if (m.role === "tool") {
      out.push({
        role: "user",
        content: `<tool_result name="${m.name ?? "tool"}" id="${m.tool_call_id ?? ""}">${flattenTextContent(m.content)}</tool_result>`,
      });
      continue;
    }
    out.push({ role: m.role, content: flattenTextContent(m.content) });
  }
  return out;
}

function extractToolCallsFromText(rawText: string): {
  cleanText: string;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
} {
  const toolCalls: Array<{ id: string; name: string; arguments: string }> = [];
  const re = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
  let idx = 0;
  const cleanText = rawText
    .replace(re, (_full, inner: string) => {
      const cleaned = inner.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      try {
        const parsed = JSON.parse(cleaned) as { name?: unknown; arguments?: unknown };
        if (typeof parsed.name === "string" && parsed.name.trim()) {
          const args =
            typeof parsed.arguments === "string"
              ? parsed.arguments
              : JSON.stringify(parsed.arguments ?? {});
          toolCalls.push({
            id: `call_bridge_${idx++}_${makeUuid().slice(0, 6)}`,
            name: parsed.name.trim(),
            arguments: args,
          });
          return "";
        }
      } catch {
        /* preserve malformed blocks so the model output is visible */
      }
      return _full;
    })
    .trim();
  return { cleanText, toolCalls };
}

function stWorldBookNames(st: STContext): string[] {
  const raw = st.worldNames ?? st.world_names ?? [];
  const seen = new Set<string>(raw);
  for (const c of st.characters ?? []) {
    const w = c.data?.extensions?.world;
    if (typeof w === "string" && w.trim()) seen.add(w.trim());
  }
  return [...seen].filter(Boolean);
}

const ST_ROLE_TO_LV: Record<number, "system" | "user" | "assistant"> = {
  0: "system",
  1: "user",
  2: "assistant",
};

const LV_ROLE_TO_ST: Record<string, number> = {
  system: 0,
  user: 1,
  assistant: 2,
};

function mapStCharacter(c: STCharacter): CharacterDTO {
  const d = c.data ?? {};
  const worldName = typeof d.extensions?.world === "string" && d.extensions.world.trim()
    ? d.extensions.world.trim()
    : null;
  const tags = Array.isArray(d.tags)
    ? d.tags
    : Array.isArray(c.tags)
      ? c.tags
      : [];
  const now = typeof c.create_date === "number" ? c.create_date : Date.now();
  return {
    id: c.avatar,
    name: d.name ?? c.name ?? c.avatar,
    description: d.description ?? c.description ?? "",
    personality: d.personality ?? c.personality ?? "",
    scenario: d.scenario ?? c.scenario ?? "",
    first_mes: d.first_mes ?? c.first_mes ?? "",
    alternate_greetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings : [],
    system_prompt: d.system_prompt ?? "",
    post_history_instructions: d.post_history_instructions ?? "",
    mes_example: d.mes_example ?? c.mes_example ?? "",
    creator_notes: d.creator_notes ?? c.creatorcomment ?? "",
    tags,
    world_book_ids: worldName ? [worldName] : [],
    creator: d.creator ?? "",
    character_version: d.character_version ?? "1.0.0",
    extensions: d.extensions ?? {},
    created_at: now,
    updated_at: Date.now(),
  } as unknown as CharacterDTO;
}

function mapStWorldEntry(wbId: string, uid: string, e: STWorldInfoEntry): WorldBookEntryDTO {
  const raw = e as Record<string, unknown>;
  const ext = raw["extensions"] && typeof raw["extensions"] === "object"
    ? { ...(raw["extensions"] as Record<string, unknown>) }
    : {};
  if (typeof raw["outletName"] === "string" && ext["outlet_name"] === undefined) {
    ext["outlet_name"] = raw["outletName"];
  }
  const roleVal = e.role === 0 || e.role === 1 || e.role === 2 ? ST_ROLE_TO_LV[e.role]! : null;
  const scanRaw = raw["scanDepth"];
  const scanDepth = typeof scanRaw === "number" && Number.isFinite(scanRaw) ? scanRaw : null;
  return {
    id: `${wbId}::${uid}`,
    world_book_id: wbId,
    uid: String(e.uid ?? uid),
    key: Array.isArray(e.key) ? e.key : [],
    keysecondary: Array.isArray(e.keysecondary) ? e.keysecondary : [],
    content: e.content ?? "",
    comment: e.comment ?? "",
    position: Number(e.position ?? 0),
    depth: Number(e.depth ?? 4),
    role: roleVal,
    order_value: Number(e.order ?? 100),
    selective: Boolean(e.selective),
    constant: Boolean(e.constant),
    disabled: Boolean(e.disable),
    group_name: typeof raw["group"] === "string" ? (raw["group"] as string) : "",
    group_override: Boolean(raw["groupOverride"]),
    group_weight: Number(raw["groupWeight"] ?? 100),
    probability: Number(e.probability ?? 100),
    scan_depth: scanDepth,
    exclude_greeting: Boolean(raw["excludeGreeting"]),
    case_sensitive: Boolean(e.caseSensitive),
    match_whole_words: Boolean(raw["matchWholeWords"]),
    automation_id: typeof raw["automationId"] === "string" && raw["automationId"] ? (raw["automationId"] as string) : null,
    use_regex: Boolean(raw["useRegex"]),
    prevent_recursion: Boolean(e.preventRecursion),
    exclude_recursion: Boolean(e.excludeRecursion),
    delay_until_recursion: Boolean(raw["delayUntilRecursion"]),
    priority: Number(raw["priority"] ?? e.order ?? 100),
    sticky: Number(raw["sticky"] ?? 0),
    cooldown: Number(raw["cooldown"] ?? 0),
    delay: Number(raw["delay"] ?? 0),
    selective_logic: Number(e.selectiveLogic ?? 0),
    use_probability: e.useProbability !== false,
    vectorized: Boolean(raw["vectorized"]),
    extensions: ext,
    created_at: Date.now(),
    updated_at: Date.now(),
  };
}

function applyWorldEntryPatch(target: STWorldInfoEntry, input: Record<string, unknown>): void {
  const raw = target as Record<string, unknown>;
  if (Array.isArray(input["key"])) target.key = input["key"] as string[];
  else if (Array.isArray(input["keys"])) target.key = input["keys"] as string[];
  if (Array.isArray(input["keysecondary"])) target.keysecondary = input["keysecondary"] as string[];
  else if (Array.isArray(input["secondary_keys"])) target.keysecondary = input["secondary_keys"] as string[];
  if (typeof input["comment"] === "string") target.comment = input["comment"];
  if (typeof input["content"] === "string") target.content = input["content"];
  if (typeof input["constant"] === "boolean") target.constant = input["constant"];
  if (typeof input["selective"] === "boolean") target.selective = input["selective"];
  if (typeof input["disabled"] === "boolean") target.disable = input["disabled"];
  else if (typeof input["enabled"] === "boolean") target.disable = !input["enabled"];
  if (typeof input["order_value"] === "number") target.order = input["order_value"];
  else if (typeof input["insertion_order"] === "number") target.order = input["insertion_order"];
  if (typeof input["position"] === "number") target.position = input["position"];
  if (typeof input["depth"] === "number") target.depth = input["depth"];
  if (input["role"] === null) target.role = null;
  else if (typeof input["role"] === "string" && LV_ROLE_TO_ST[input["role"]] !== undefined) {
    target.role = LV_ROLE_TO_ST[input["role"]]!;
  } else if (typeof input["role"] === "number") {
    target.role = input["role"];
  }
  if (typeof input["case_sensitive"] === "boolean") target.caseSensitive = input["case_sensitive"];
  if (typeof input["match_whole_words"] === "boolean") raw["matchWholeWords"] = input["match_whole_words"];
  if (typeof input["use_regex"] === "boolean") raw["useRegex"] = input["use_regex"];
  if (typeof input["prevent_recursion"] === "boolean") target.preventRecursion = input["prevent_recursion"];
  if (typeof input["exclude_recursion"] === "boolean") target.excludeRecursion = input["exclude_recursion"];
  if (typeof input["delay_until_recursion"] === "boolean") raw["delayUntilRecursion"] = input["delay_until_recursion"];
  if (typeof input["selective_logic"] === "number") target.selectiveLogic = input["selective_logic"];
  if (typeof input["group_name"] === "string") raw["group"] = input["group_name"];
  if (typeof input["group_override"] === "boolean") raw["groupOverride"] = input["group_override"];
  if (typeof input["group_weight"] === "number") raw["groupWeight"] = input["group_weight"];
  if (typeof input["probability"] === "number") target.probability = input["probability"];
  if (typeof input["use_probability"] === "boolean") target.useProbability = input["use_probability"];
  if (input["scan_depth"] === null || typeof input["scan_depth"] === "number") raw["scanDepth"] = input["scan_depth"];
  if (typeof input["exclude_greeting"] === "boolean") raw["excludeGreeting"] = input["exclude_greeting"];
  if (input["automation_id"] === null || typeof input["automation_id"] === "string") raw["automationId"] = input["automation_id"];
  if (typeof input["priority"] === "number") raw["priority"] = input["priority"];
  if (typeof input["sticky"] === "number") raw["sticky"] = input["sticky"];
  if (typeof input["cooldown"] === "number") raw["cooldown"] = input["cooldown"];
  if (typeof input["delay"] === "number") raw["delay"] = input["delay"];
  if (typeof input["vectorized"] === "boolean") raw["vectorized"] = input["vectorized"];
  if (input["extensions"] && typeof input["extensions"] === "object") {
    raw["extensions"] = {
      ...(raw["extensions"] && typeof raw["extensions"] === "object" ? (raw["extensions"] as Record<string, unknown>) : {}),
      ...(input["extensions"] as Record<string, unknown>),
    };
  }
  if (input["outlet_name"] !== undefined) {
    raw["outletName"] = input["outlet_name"];
    const ext = ((raw["extensions"] as Record<string, unknown> | undefined) ??= {});
    if (input["outlet_name"] === null) delete ext["outlet_name"];
    else ext["outlet_name"] = input["outlet_name"];
  }
}

const ST_PLACEMENT_TO_LV: Record<number, RegexPlacementDTO> = {
  1: "user_input",
  2: "ai_output",
  5: "world_info",
  6: "reasoning",
};

const LV_PLACEMENT_TO_ST: Record<string, number> = {
  user_input: 1,
  ai_output: 2,
  world_info: 5,
  reasoning: 6,
};

const ST_MACRO_TO_LV: Record<number, RegexMacroModeDTO> = {
  0: "none",
  1: "raw",
  2: "escaped",
};

const LV_MACRO_TO_ST: Record<string, number> = {
  none: 0,
  raw: 1,
  escaped: 2,
  find: 1,
  after: 1,
};

function parseFindRegexFlags(raw: string): { pattern: string; flags: string } {
  const m = /^\/([\s\S]*)\/([dgimsuvy]*)$/.exec(raw);
  if (m) return { pattern: m[1]!, flags: m[2] || "g" };
  return { pattern: raw, flags: "g" };
}

function mapStRegex(r: STRegexScript, scope: RegexScopeDTO, scopeId: string | null): RegexScriptDTO {
  const raw = r as Record<string, unknown>;
  const { flags } = parseFindRegexFlags(r.findRegex ?? "");
  const placementNums = Array.isArray(r.placement) ? r.placement : [2];
  const placements = placementNums
    .map((n) => ST_PLACEMENT_TO_LV[n])
    .filter((v): v is RegexPlacementDTO => Boolean(v));
  const target: RegexTargetDTO = r.markdownOnly ? "display" : r.promptOnly ? "prompt" : "response";
  const subMode = typeof raw["substituteMode"] === "string"
    ? (raw["substituteMode"] as RegexMacroModeDTO)
    : (ST_MACRO_TO_LV[Number(r.substituteRegex ?? 0)] ?? "none");
  return {
    id: r.id,
    can_mutate: true,
    name: r.scriptName ?? "",
    script_id: r.id,
    find_regex: r.findRegex ?? "",
    replace_string: r.replaceString ?? "",
    flags: typeof raw["flags"] === "string" ? (raw["flags"] as string) : flags,
    placement: placements.length > 0 ? placements : ["ai_output"],
    scope,
    scope_id: scopeId,
    target,
    min_depth: typeof r.minDepth === "number" ? r.minDepth : null,
    max_depth: typeof r.maxDepth === "number" ? r.maxDepth : null,
    trim_strings: Array.isArray(r.trimStrings) ? r.trimStrings : [],
    run_on_edit: Boolean(r.runOnEdit),
    substitute_macros: subMode,
    disabled: Boolean(r.disabled),
    sort_order: Number(raw["sortOrder"] ?? 0),
    description: typeof raw["description"] === "string" ? (raw["description"] as string) : "",
    folder: typeof raw["folder"] === "string" ? (raw["folder"] as string) : "",
    metadata: raw["metadata"] && typeof raw["metadata"] === "object" ? (raw["metadata"] as Record<string, unknown>) : {},
    created_at: Number(raw["createdAt"] ?? Date.now()),
    updated_at: Date.now(),
  };
}

function applyRegexPatch(target: STRegexScript, input: Record<string, unknown>): void {
  const raw = target as Record<string, unknown>;
  if (typeof input["name"] === "string") target.scriptName = input["name"];
  if (typeof input["find_regex"] === "string") target.findRegex = input["find_regex"];
  if (typeof input["replace_string"] === "string") target.replaceString = input["replace_string"];
  if (typeof input["flags"] === "string") raw["flags"] = input["flags"];
  if (Array.isArray(input["trim_strings"])) target.trimStrings = input["trim_strings"] as string[];
  if (Array.isArray(input["placement"])) {
    target.placement = (input["placement"] as unknown[])
      .map((p) => (typeof p === "number" ? p : LV_PLACEMENT_TO_ST[String(p)]))
      .filter((n): n is number => typeof n === "number");
    if (target.placement.length === 0) target.placement = [2];
  }
  if (typeof input["disabled"] === "boolean") target.disabled = input["disabled"];
  if (input["target"] !== undefined) {
    const t = Array.isArray(input["target"]) ? String(input["target"][0] ?? "response") : String(input["target"]);
    target.markdownOnly = t === "display";
    target.promptOnly = t === "prompt";
  } else {
    if (typeof input["markdown_only"] === "boolean") target.markdownOnly = input["markdown_only"];
    if (typeof input["prompt_only"] === "boolean") target.promptOnly = input["prompt_only"];
  }
  if (typeof input["run_on_edit"] === "boolean") target.runOnEdit = input["run_on_edit"];
  if (typeof input["substitute_macros"] === "string") {
    raw["substituteMode"] = input["substitute_macros"];
    target.substituteRegex = LV_MACRO_TO_ST[input["substitute_macros"]] ?? 0;
  } else if (typeof input["substitute_regex"] === "number") {
    target.substituteRegex = input["substitute_regex"];
  }
  if (input["min_depth"] === null || typeof input["min_depth"] === "number") target.minDepth = input["min_depth"];
  if (input["max_depth"] === null || typeof input["max_depth"] === "number") target.maxDepth = input["max_depth"];
  if (typeof input["sort_order"] === "number") raw["sortOrder"] = input["sort_order"];
  if (typeof input["description"] === "string") raw["description"] = input["description"];
  if (typeof input["folder"] === "string") raw["folder"] = input["folder"];
  if (input["metadata"] && typeof input["metadata"] === "object") {
    raw["metadata"] = {
      ...(raw["metadata"] && typeof raw["metadata"] === "object" ? (raw["metadata"] as Record<string, unknown>) : {}),
      ...(input["metadata"] as Record<string, unknown>),
    };
  }
}

function mapStMessage(m: STChatMessage, idx: number, chatId: string): ChatGetMessageDTO {
  const extra = m.extra && typeof m.extra === "object" ? { ...m.extra } : {};
  const swipes = Array.isArray(m.swipes) && m.swipes.length > 0 ? [...m.swipes] : [m.mes ?? ""];
  const swipeId = Number(m.swipe_id ?? 0);
  const sendDate = typeof m.send_date === "number" ? m.send_date : Math.floor(Date.now() / 1000);
  const swipeDates = Array.isArray(m["swipe_dates"])
    ? (m["swipe_dates"] as number[])
    : swipes.map(() => sendDate);
  const role: "system" | "user" | "assistant" = m.is_user ? "user" : m.is_system ? "system" : "assistant";
  const hidden = Boolean(extra["hidden"] ?? m.is_system);
  const spindleMeta = extra["_spindle"] && typeof extra["_spindle"] === "object"
    ? (extra["_spindle"] as Record<string, unknown>)
    : {};
  return {
    id: `msg_${idx}`,
    chat_id: chatId,
    index_in_chat: idx,
    is_user: Boolean(m.is_user),
    role,
    name: m.name ?? (m.is_user ? "User" : "Character"),
    content: m.mes ?? "",
    send_date: sendDate,
    swipe_id: swipeId,
    swipes,
    swipe_dates: swipeDates,
    extra,
    hidden,
    metadata: spindleMeta,
    parent_message_id: null,
    branch_id: null,
    created_at: sendDate * 1000,
  };
}

function mapStMessages(msgs: readonly STChatMessage[], chatId: string): ChatGetMessageDTO[] {
  return msgs.map((m, idx) => mapStMessage(m, idx, chatId));
}

function convertMessagesForChatCompletion(
  messages: ReadonlyArray<WireMessageIn>,
): Array<Record<string, unknown>> {
  return messages.map((m) => {
    if (m.role === "tool") {
      return {
        role: "tool",
        tool_call_id: m.tool_call_id ?? "",
        ...(m.name ? { name: m.name } : {}),
        content: typeof m.content === "string" ? m.content : JSON.stringify(m.content),
      };
    }
    let content: unknown = m.content;
    if (Array.isArray(m.content)) {
      content = m.content.map((part: { type?: string; text?: string; data?: string; mime_type?: string }) => {
        if (part.type === "image" && part.data && part.mime_type) {
          return {
            type: "image_url",
            image_url: { url: `data:${part.mime_type};base64,${part.data}` },
          };
        }
        return { type: "text", text: part.text ?? "" };
      });
    }
    const out: Record<string, unknown> = {
      role: m.role,
      content: content ?? "",
    };
    if (m.role === "assistant" && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
      out["tool_calls"] = m.tool_calls.map((tc) => ({
        id: tc.id,
        type: "function",
        function: { name: tc.name, arguments: tc.arguments },
      }));
    }
    return out;
  });
}

function stSamplersToLumiverse(oai: Record<string, unknown>): Record<string, unknown> {
  const num = (k: string): number | undefined => (typeof oai[k] === "number" && Number.isFinite(oai[k] as number) ? (oai[k] as number) : undefined);
  const out: Record<string, unknown> = {};
  if (num("temp_openai") !== undefined) out["temperature"] = num("temp_openai");
  if (num("openai_max_tokens") !== undefined) out["max_tokens"] = num("openai_max_tokens");
  if (num("openai_max_context") !== undefined) out["context_size"] = num("openai_max_context");
  if (num("top_p_openai") !== undefined) out["top_p"] = num("top_p_openai");
  if (num("min_p_openai") !== undefined) out["min_p"] = num("min_p_openai");
  if (num("top_k_openai") !== undefined) out["top_k"] = num("top_k_openai");
  if (num("freq_pen_openai") !== undefined) out["frequency_penalty"] = num("freq_pen_openai");
  if (num("pres_pen_openai") !== undefined) out["presence_penalty"] = num("pres_pen_openai");
  if (num("rep_pen_openai") !== undefined) out["repetition_penalty"] = num("rep_pen_openai");
  return out;
}

function applyLumiverseSamplersToSt(oai: Record<string, unknown>, samplers: Record<string, unknown>): void {
  const setIfNum = (stKey: string, val: unknown) => {
    if (typeof val === "number" && Number.isFinite(val)) oai[stKey] = val;
  };
  setIfNum("temp_openai", samplers["temperature"]);
  setIfNum("openai_max_tokens", samplers["max_tokens"] ?? samplers["maxTokens"]);
  setIfNum("openai_max_context", samplers["context_size"] ?? samplers["contextSize"]);
  setIfNum("top_p_openai", samplers["top_p"] ?? samplers["topP"]);
  setIfNum("min_p_openai", samplers["min_p"] ?? samplers["minP"]);
  setIfNum("top_k_openai", samplers["top_k"] ?? samplers["topK"]);
  setIfNum("freq_pen_openai", samplers["frequency_penalty"] ?? samplers["frequencyPenalty"]);
  setIfNum("pres_pen_openai", samplers["presence_penalty"] ?? samplers["presencePenalty"]);
  setIfNum("rep_pen_openai", samplers["repetition_penalty"] ?? samplers["repetitionPenalty"]);
}

function mapStPromptBlocks(oai: Record<string, unknown>): PromptBlockSnapshotDTO[] {
  const rawPrompts = Array.isArray(oai["prompts"]) ? (oai["prompts"] as Array<Record<string, unknown>>) : [];
  const rawOrderRoot = Array.isArray(oai["prompt_order"]) ? (oai["prompt_order"] as Array<Record<string, unknown>>) : [];
  const orderMap = new Map<string, { index: number; enabled: boolean }>();

  // SillyTavern stores per-character or global (100000) prompt_order buckets.
  const bucket = rawOrderRoot.find((b) => Number(b["character_id"]) === 100000 && Array.isArray(b["order"]))
    ?? rawOrderRoot.find((b) => Array.isArray(b["order"]));
  const orderList = bucket
    ? (bucket["order"] as Array<Record<string, unknown>>)
    : rawOrderRoot;
  orderList.forEach((entry, idx) => {
    const id = typeof entry["identifier"] === "string" ? entry["identifier"] : typeof entry["id"] === "string" ? entry["id"] : "";
    if (id) orderMap.set(id, { index: idx, enabled: entry["enabled"] !== false });
  });

  const blocks: PromptBlockSnapshotDTO[] = rawPrompts.map((p, idx) => {
    const id = String(p["identifier"] ?? p["id"] ?? `blk_${idx}`);
    const orderInfo = orderMap.get(id);
    const injPos = Number(p["injection_position"] ?? 0);
    const position: PromptBlockPositionDTO = injPos === 1
      ? "in_history"
      : p["position"] === "post_history" || p["position"] === "pre_history" || p["position"] === "in_history"
        ? (p["position"] as PromptBlockPositionDTO)
        : "pre_history";
    const roleRaw = String(p["role"] ?? "system");
    const role: PromptBlockRoleDTO = (["system", "user", "assistant", "user_append", "assistant_append"].includes(roleRaw)
      ? roleRaw
      : "system") as PromptBlockRoleDTO;
    return {
      id,
      name: String(p["name"] ?? id),
      content: String(p["content"] ?? ""),
      role,
      enabled: orderInfo ? orderInfo.enabled : p["enabled"] !== false,
      position,
      depth: Number(p["injection_depth"] ?? p["depth"] ?? 4),
      marker: typeof p["marker"] === "string" ? p["marker"] : p["marker"] === true ? id : null,
      isLocked: Boolean(p["system_prompt"] || p["isLocked"]),
      color: typeof p["color"] === "string" ? p["color"] : null,
      injectionTrigger: Array.isArray(p["injection_trigger"])
        ? (p["injection_trigger"] as string[])
        : Array.isArray(p["injectionTrigger"])
          ? (p["injectionTrigger"] as string[])
          : [],
      group: typeof p["group"] === "string" ? p["group"] : null,
    };
  });

  if (orderMap.size > 0) {
    blocks.sort((a, b) => {
      const ia = orderMap.get(a.id)?.index ?? 999999;
      const ib = orderMap.get(b.id)?.index ?? 999999;
      return ia - ib;
    });
  }
  return blocks;
}

function writePromptBlocksToStOai(oai: Record<string, unknown>, blocks: readonly PromptBlockSnapshotDTO[]): void {
  const existingPrompts = Array.isArray(oai["prompts"]) ? (oai["prompts"] as Array<Record<string, unknown>>) : [];
  const byId = new Map<string, Record<string, unknown>>();
  for (const p of existingPrompts) {
    const id = String(p["identifier"] ?? p["id"] ?? "");
    if (id) byId.set(id, p);
  }
  const nextPrompts: Array<Record<string, unknown>> = blocks.map((b) => {
    const prev = byId.get(b.id) ?? {};
    return {
      ...prev,
      identifier: b.id,
      name: b.name,
      role: b.role,
      content: b.content,
      enabled: b.enabled !== false,
      injection_position: b.position === "in_history" ? 1 : 0,
      injection_depth: Number(b.depth ?? 4),
      position: b.position,
      depth: Number(b.depth ?? 4),
      ...(b.marker ? { marker: b.marker === "category" ? "category" : true } : { marker: false }),
      ...(Array.isArray(b.injectionTrigger) ? { injection_trigger: b.injectionTrigger } : {}),
      ...(b.color !== null ? { color: b.color } : {}),
      ...(b.group !== null ? { group: b.group } : {}),
    };
  });
  oai["prompts"] = nextPrompts;

  const orderItems = blocks.map((b) => ({ identifier: b.id, enabled: b.enabled !== false }));
  const rawOrder = Array.isArray(oai["prompt_order"]) ? [...(oai["prompt_order"] as Array<Record<string, unknown>>)] : [];
  const bucketIdx = rawOrder.findIndex((b) => Number(b["character_id"]) === 100000);
  if (bucketIdx >= 0) {
    rawOrder[bucketIdx] = { ...rawOrder[bucketIdx], order: orderItems };
    oai["prompt_order"] = rawOrder;
  } else if (rawOrder.length > 0 && Array.isArray(rawOrder[0]?.["order"])) {
    rawOrder[0] = { ...rawOrder[0], order: orderItems };
    oai["prompt_order"] = rawOrder;
  } else {
    oai["prompt_order"] = [{ character_id: 100000, order: orderItems }];
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function createSillyTavernSpindle(getStContext: () => STContext): SillyTavernTransport {
  const storage = new Map<string, StoredNode>();
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  const getDb = () => (dbPromise ??= openIdb());

  const idbPut = async (key: string, node: StoredNode): Promise<void> => {
    const db = await getDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(node, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  };

  const idbDelete = async (key: string): Promise<void> => {
    const db = await getDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  };

  const ensureParentDirs = (norm: string): void => {
    const parts = norm.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      if (!storage.has(dir)) {
        const node: StoredNode = { kind: "dir", data: new Uint8Array(0), mtimeMs: Date.now() };
        storage.set(dir, node);
        void idbPut(dir, node);
      }
    }
  };

  const stagedUploads = new Map<string, { name: string; bytes: Uint8Array }>();
  const stagedFiles = new Map<string, { fileName: string; size: number; bytes: Uint8Array; finished: boolean }>();
  const downloadUrls = new Map<string, { fileName: string; url: string }>();
  const imageStore = new Map<string, StoredImageRecord>();
  const presetRevisions = new Map<string, number>();

  const revokeDownloadUrl = (fileId: string): void => {
    const entry = downloadUrls.get(fileId);
    if (!entry) return;
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      /* ignore non-browser env */
    }
    downloadUrls.delete(fileId);
  };

  const cacheImage = (record: StoredImageRecord): void => {
    imageStore.set(record.dto.id, record);
    if (imageStore.size > MAX_CACHED_IMAGES) {
      const oldest = imageStore.keys().next().value;
      if (oldest) imageStore.delete(oldest);
    }
  };

  const eventListeners = new Map<string, Set<(payload: unknown, userId?: string) => void>>();
  const frontendReceivers = new Set<(msg: unknown) => void>();
  let frontendMessageHandler: ((msg: unknown, userId: string, frontendSessionId?: string) => void | Promise<void>) | null = null;
  const rpcHandlers = new Map<string, (req: unknown, userId?: string) => unknown>();
  const registeredMacros = new Map<string, { handler?: (ctx: unknown) => Promise<string> | string }>();

  const readWbMeta = (): Record<string, { description?: string; metadata?: Record<string, unknown> }> => {
    const node = storage.get(WB_META_PATH);
    if (!node || node.kind !== "file") return {};
    try {
      return JSON.parse(toText(node.data)) as Record<string, { description?: string; metadata?: Record<string, unknown> }>;
    } catch {
      return {};
    }
  };

  const writeWbMeta = async (map: Record<string, { description?: string; metadata?: Record<string, unknown> }>): Promise<void> => {
    const norm = normPath(WB_META_PATH);
    ensureParentDirs(norm);
    const node: StoredNode = { kind: "file", data: JSON.stringify(map), mtimeMs: Date.now() };
    storage.set(norm, node);
    await idbPut(norm, node);
  };

  const findCharacter = (id: string): { st: STContext; idx: number; char: STCharacter } => {
    const st = getStContext();
    const list = st.characters ?? [];
    const idx = list.findIndex((c) => c.avatar === id || c.name === id);
    if (idx < 0 || !list[idx]) throw new Error(`Character not found: ${id}`);
    return { st, idx, char: list[idx]! };
  };

  const activeChatId = (st: STContext): string => {
    return st.getCurrentChatId?.() ?? st.chatId ?? "current";
  };

  const refreshStCharacterDomIfActive = (st: STContext, idx: number, char: STCharacter): void => {
    if (typeof document === "undefined") return;
    if (String(st.characterId ?? "") !== String(idx)) return;
    const setVal = (sel: string, val: string | undefined) => {
      if (val === undefined) return;
      const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel);
      if (el && el.value !== val) el.value = val;
    };
    setVal("#character_name_pole", char.name);
    setVal("#description_textarea", char.data?.description ?? char.description);
    setVal("#personality_textarea", char.data?.personality ?? char.personality);
    setVal("#scenario_textarea", char.data?.scenario ?? char.scenario);
    setVal("#firstmessage_textarea", char.data?.first_mes ?? char.first_mes);
    setVal("#mes_example_textarea", char.data?.mes_example ?? char.mes_example);
    setVal("#system_prompt_textarea", char.data?.system_prompt);
    setVal("#post_history_instructions_textarea", char.data?.post_history_instructions);
    setVal("#creator_notes_textarea", char.data?.creator_notes ?? char.creatorcomment);
    const eventTypes = st.eventTypes ?? st.event_types ?? {};
    if (eventTypes["CHARACTER_EDITED"]) {
      st.eventSource?.emit?.(eventTypes["CHARACTER_EDITED"], { detail: { id: idx, character: char } });
    }
  };

  const mergeCharacterAttributes = async (st: STContext, char: STCharacter, patch: Record<string, unknown>): Promise<void> => {
    const body: Record<string, unknown> = {
      avatar: char.avatar,
      name: patch["name"] ?? char.name,
    };
    const topKeys = ["description", "personality", "scenario", "first_mes", "mes_example", "tags"] as const;
    for (const k of topKeys) {
      if (patch[k] !== undefined) body[k] = patch[k];
    }
    if (patch["creator_notes"] !== undefined) body["creatorcomment"] = patch["creator_notes"];

    const dataPatch: Record<string, unknown> = {};
    const dataKeys = [
      "name",
      "description",
      "personality",
      "scenario",
      "first_mes",
      "alternate_greetings",
      "system_prompt",
      "post_history_instructions",
      "mes_example",
      "creator_notes",
      "tags",
      "creator",
      "character_version",
      "extensions",
    ] as const;
    for (const k of dataKeys) {
      if (patch[k] !== undefined) dataPatch[k] = patch[k];
    }
    if (Array.isArray(patch["world_book_ids"])) {
      const wb = (patch["world_book_ids"] as string[])[0] ?? "";
      dataPatch["extensions"] = {
        ...(char.data?.extensions ?? {}),
        ...((dataPatch["extensions"] as Record<string, unknown> | undefined) ?? {}),
        world: wb,
      };
    }
    if (Object.keys(dataPatch).length > 0) {
      body["data"] = dataPatch;
    }

    const res = await fetch("api/characters/merge-attributes", {
      method: "POST",
      headers: sanitizeJsonHeaders(st),
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Failed to save character (${res.status}): ${errText}`);
    }
  };

  function* emitBridgeChunks(rawText: string, toolsPresent: boolean, finishReason = "stop"): Generator<StreamChunkDTO> {
    if (!toolsPresent) {
      if (rawText) yield { type: "token", token: rawText } as StreamChunkDTO;
      yield {
        type: "done",
        content: rawText,
        finish_reason: finishReason,
        tool_calls: [],
        usage: { prompt_tokens: 0, completion_tokens: estimateTokens(rawText), total_tokens: estimateTokens(rawText) },
      } as unknown as StreamChunkDTO;
      return;
    }
    const { cleanText, toolCalls } = extractToolCallsFromText(rawText);
    if (cleanText) yield { type: "token", token: cleanText } as StreamChunkDTO;
    yield {
      type: "done",
      content: cleanText,
      finish_reason: toolCalls.length > 0 ? "tool_calls" : finishReason,
      tool_calls: toolCalls,
      usage: { prompt_tokens: 0, completion_tokens: estimateTokens(rawText), total_tokens: estimateTokens(rawText) },
    } as unknown as StreamChunkDTO;
  }

  async function* runToolBridgeViaConnectionManager(
    st: STContext,
    profileId: string,
    messages: ReadonlyArray<WireMessageIn>,
    tools: ReadonlyArray<WireToolDef>,
    maxTokens: number,
    signal?: AbortSignal,
    streamAllowed = true,
  ): AsyncGenerator<StreamChunkDTO> {
    if (!st.ConnectionManagerRequestService?.sendRequest) {
      throw new Error("ConnectionManagerRequestService unavailable");
    }
    const promptMsgs = tools.length > 0
      ? convertMessagesForToolBridge(messages, tools)
      : convertMessagesForChatCompletion(messages);
    const result = await st.ConnectionManagerRequestService.sendRequest(
      profileId,
      promptMsgs,
      maxTokens,
      { stream: streamAllowed && tools.length === 0, extractData: false, ...(signal ? { signal } : {}) },
    );
    if (result && typeof (result as AsyncIterable<unknown>)[Symbol.asyncIterator] === "function") {
      let fullText = "";
      let fullReasoning = "";
      for await (const rawChunk of result as AsyncIterable<Record<string, unknown>>) {
        const text = String(rawChunk["text"] ?? rawChunk["content"] ?? "");
        const reasoning = String(rawChunk["reasoning"] ?? "");
        if (reasoning) {
          fullReasoning += reasoning;
          yield { type: "reasoning", token: reasoning } as StreamChunkDTO;
        }
        if (text) {
          fullText += text;
          if (tools.length === 0) yield { type: "token", token: text } as StreamChunkDTO;
        }
      }
      if (tools.length > 0) {
        const { cleanText, toolCalls } = extractToolCallsFromText(fullText);
        if (cleanText) yield { type: "token", token: cleanText } as StreamChunkDTO;
        yield {
          type: "done",
          content: cleanText,
          ...(fullReasoning ? { reasoning: fullReasoning } : {}),
          finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop",
          tool_calls: toolCalls,
          usage: { prompt_tokens: 0, completion_tokens: estimateTokens(fullText), total_tokens: estimateTokens(fullText) },
        } as unknown as StreamChunkDTO;
        return;
      }
      yield {
        type: "done",
        content: fullText,
        ...(fullReasoning ? { reasoning: fullReasoning } : {}),
        finish_reason: "stop",
        tool_calls: [],
        usage: { prompt_tokens: 0, completion_tokens: estimateTokens(fullText), total_tokens: estimateTokens(fullText) },
      } as unknown as StreamChunkDTO;
      return;
    }
    let content = "";
    if (result && typeof result === "object") {
      const r = result as Record<string, unknown>;
      if (typeof r["content"] === "string") {
        content = r["content"];
      } else if (typeof r["text"] === "string") {
        content = r["text"];
      } else if (Array.isArray(r["choices"])) {
        const msg = ((r["choices"] as Array<Record<string, unknown>>)[0]?.["message"] as Record<string, unknown> | undefined);
        if (typeof msg?.["content"] === "string") content = msg["content"];
      } else if (Array.isArray(r["content"])) {
        for (const blk of r["content"] as Array<Record<string, unknown>>) {
          if (blk["type"] === "text" && typeof blk["text"] === "string") content += blk["text"];
        }
      } else if (Array.isArray(r["candidates"])) {
        const parts = (r["candidates"] as Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>)[0]?.content?.parts ?? [];
        for (const p of parts) {
          if (!p.thought && typeof p.text === "string") content += p.text;
        }
      }
    }
    yield* emitBridgeChunks(content, tools.length > 0);
  }

  async function* runSillyTavernStream(req: Record<string, unknown>): AsyncGenerator<StreamChunkDTO> {
    const st = getStContext();
    const signal = req["signal"] as AbortSignal | undefined;
    const connectionId = typeof req["connection_id"] === "string" ? req["connection_id"] : "__st_active__";
    const messages = (req["messages"] ?? []) as WireMessageIn[];
    const tools = normalizeWireTools(req["tools"]);
    const params = (req["parameters"] ?? {}) as Record<string, unknown>;
    const lumiCfg = st.extensionSettings?.["lumiagent"] as { disableStreaming?: boolean } | undefined;
    const shouldStream =
      req["stream"] !== false &&
      params["stream"] !== false &&
      lumiCfg?.disableStreaming !== true;

    const oai = { ...(st.chatCompletionSettings ?? {}) };
    let cmProfileId: string | null = null;
    let cmSecretId: string | undefined;
    let cmRawApi = "";
    let cmModel: string | undefined;

    if (connectionId.startsWith("cm:")) {
      cmProfileId = connectionId.slice(3);
      const profile = st.extensionSettings?.connectionManager?.profiles?.find((p) => p.id === cmProfileId);
      if (profile) {
        if (profile.api) {
          cmRawApi = profile.api;
          const mapped = normalizeStSource(profile.api);
          oai["chat_completion_source"] = mapped;
          if (profile.model) {
            cmModel = profile.model;
            const modelKey = SOURCE_MODEL_KEY[mapped];
            if (modelKey) oai[modelKey] = profile.model;
            oai["custom_model"] = profile.model;
          }
        } else if (profile.model) {
          cmModel = profile.model;
          oai["custom_model"] = profile.model;
        }
        if (profile["custom-url"]) oai["custom_url"] = profile["custom-url"];
        if (profile["proxy-preset"]) oai["reverse_proxy"] = profile["proxy-preset"];
        if (profile["secret-id"]) cmSecretId = profile["secret-id"];
      }
    }

    const maxTokens = Number(params["max_tokens"] ?? oai["openai_max_tokens"] ?? 4096);
    const activeApi = cmProfileId ? cmRawApi : String(st.mainApi ?? "openai");

    // Non-chat-completion APIs route via ConnectionManager or generateRaw with the XML tool bridge.
    if (isTextCompletionApi(activeApi) || (!cmProfileId && activeApi && activeApi !== "openai")) {
      if (cmProfileId && st.ConnectionManagerRequestService?.sendRequest) {
        yield* runToolBridgeViaConnectionManager(st, cmProfileId, messages, tools, maxTokens, signal, shouldStream);
        return;
      }
      if (st.generateRaw) {
        const bridged = convertMessagesForToolBridge(messages, tools);
        const sysParts: string[] = [];
        const promptParts: string[] = [];
        for (const m of bridged) {
          const text = String(m["content"] ?? "");
          if (m["role"] === "system") sysParts.push(text);
          else promptParts.push(`${String(m["role"]).toUpperCase()}: ${text}`);
        }
        const text = await st.generateRaw({
          systemPrompt: sysParts.join("\n\n"),
          prompt: promptParts.join("\n\n"),
          responseLength: maxTokens,
        });
        yield* emitBridgeChunks(text ?? "", tools.length > 0);
        return;
      }
    }

    const source = normalizeStSource(oai["chat_completion_source"] ?? "openai");
    const model = resolveModelForSource(oai, source, cmModel);

    // Seed with SillyTavern's native request builder when available so source-specific auth fields survive.
    let baseData: Record<string, unknown> = {};
    try {
      if (!cmProfileId && st.ChatCompletionService?.createRequestData) {
        baseData = { ...st.ChatCompletionService.createRequestData({ stream: shouldStream }) };
      }
    } catch {
      baseData = {};
    }

    const buildBody = (useToolBridge: boolean): Record<string, unknown> => {
      const msgs = useToolBridge
        ? convertMessagesForToolBridge(messages, tools)
        : convertMessagesForChatCompletion(messages);
      const modelLower = model.toLowerCase();
      const isOpenAiReasoning =
        (source === "openai" || source === "azure_openai") &&
        /^(o\d|gpt-5)/.test(modelLower);

      const body: Record<string, unknown> = {
        ...baseData,
        chat_completion_source: source,
        model,
        messages: msgs,
        stream: shouldStream,
        max_tokens: maxTokens,
      };
      if (!shouldStream) delete body["stream_options"];
      if (!isOpenAiReasoning) {
        const rawTemp = Number(params["temperature"] ?? oai["temp_openai"] ?? 0.8);
        body["temperature"] = source === "claude" ? Math.min(1, Math.max(0, rawTemp)) : rawTemp;
      }

      const optNum = (paramKey: string, oaiKey: string, wireKey: string) => {
        const v = params[paramKey] ?? oai[oaiKey];
        if (typeof v === "number" && Number.isFinite(v)) body[wireKey] = v;
      };

      const isClaude = source === "claude";
      const isGoogle = source === "makersuite" || source === "vertexai";
      const isOpenAiOnly = source === "openai" || source === "azure_openai";

      // Anthropic newer models reject sending both temperature and top_p together.
      if (!isOpenAiReasoning && !isClaude) {
        optNum("top_p", "top_p_openai", "top_p");
      }
      if (!isOpenAiOnly && !isOpenAiReasoning) {
        optNum("top_k", "top_k_openai", "top_k");
      }
      if (!isClaude && !isGoogle && !isOpenAiOnly) {
        optNum("min_p", "min_p_openai", "min_p");
        optNum("repetition_penalty", "rep_pen_openai", "repetition_penalty");
      }
      if (!isClaude && !isGoogle && !isOpenAiReasoning) {
        optNum("frequency_penalty", "freq_pen_openai", "frequency_penalty");
        optNum("presence_penalty", "pres_pen_openai", "presence_penalty");
      }

      const passthroughKeys = [
        "custom_url",
        "reverse_proxy",
        "proxy_password",
        "use_makersuite_sysprompt",
        "claude_use_sysprompt",
        "custom_include_headers",
        "custom_include_body",
        "custom_exclude_body",
        "vertexai_region",
        "vertexai_express_mode",
        "azure_base_url",
        "azure_deployment_name",
        "azure_api_version",
        "zai_endpoint",
        "show_thoughts",
        "reasoning_effort",
        "openrouter_allow_fallbacks",
        "openrouter_providers",
      ] as const;
      for (const k of passthroughKeys) {
        if (oai[k] !== undefined && oai[k] !== "") body[k] = oai[k];
      }
      if (cmSecretId) body["secret_id"] = cmSecretId;
      const isGoogleSource =
        source === "makersuite" ||
        source === "vertexai" ||
        model.toLowerCase().includes("gemini");
      if (!useToolBridge && tools.length > 0) {
        body["tools"] = tools.map((t) => {
          const paramsSchema = isGoogleSource
            ? sanitizeToolSchemaForGoogle(t.parameters, true)
            : t.parameters;
          return {
            type: "function",
            function: {
              name: t.name,
              description: (t.description ?? "").slice(0, 1024),
              ...(paramsSchema ? { parameters: paramsSchema } : {}),
            },
          };
        });
      } else {
        delete body["tools"];
        delete body["tool_choice"];
      }
      return body;
    };

    const callBackend = async (useToolBridge: boolean): Promise<Response> => {
      return fetch("api/backends/chat-completions/generate", {
        method: "POST",
        headers: sanitizeJsonHeaders(st),
        body: JSON.stringify(buildBody(useToolBridge)),
        ...(signal ? { signal } : {}),
      });
    };

    let usingToolBridge = false;
    let res = await callBackend(false);

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      const retryable = isUnsupportedSourceError(errText, res.status);

      if (cmProfileId && st.ConnectionManagerRequestService?.sendRequest) {
        try {
          yield* runToolBridgeViaConnectionManager(st, cmProfileId, messages, tools, maxTokens, signal, shouldStream);
          return;
        } catch {
          /* continue to additional fallbacks */
        }
      }

      if (retryable && tools.length > 0) {
        const retryRes = await callBackend(true);
        if (retryRes.ok) {
          usingToolBridge = true;
          res = retryRes;
        }
      }

      if (!res.ok && !cmProfileId && st.ChatCompletionService?.sendRequest) {
        try {
          const reqData = buildBody(tools.length > 0);
          reqData["stream"] = false;
          const out = await st.ChatCompletionService.sendRequest(reqData, false, signal) as Record<string, unknown> | undefined;
          const choice = (out?.["choices"] as Array<Record<string, unknown>> | undefined)?.[0];
          const msg = (choice?.["message"] as Record<string, unknown> | undefined) ?? {};
          const text = String(msg["content"] ?? out?.["content"] ?? "");
          yield* emitBridgeChunks(text, tools.length > 0);
          return;
        } catch {
          /* fall through to generateRaw or surface the original error */
        }
      }

      if (!res.ok && !cmProfileId && retryable && st.generateRaw) {
        const bridged = convertMessagesForToolBridge(messages, tools);
        const sysParts: string[] = [];
        const promptParts: string[] = [];
        for (const m of bridged) {
          const text = String(m["content"] ?? "");
          if (m["role"] === "system") sysParts.push(text);
          else promptParts.push(`${String(m["role"]).toUpperCase()}: ${text}`);
        }
        const text = await st.generateRaw({
          systemPrompt: sysParts.join("\n\n"),
          prompt: promptParts.join("\n\n"),
          responseLength: maxTokens,
        });
        yield* emitBridgeChunks(text ?? "", tools.length > 0);
        return;
      }

      if (!res.ok) {
        throw new Error(`SillyTavern backend error (${res.status}): ${errText}`);
      }
    }

    const ctype = res.headers.get("content-type") ?? "";
    if (!ctype.includes("text/event-stream") || !res.body) {
      const json = (await res.json()) as Record<string, unknown>;
      const choice = (json["choices"] as Array<Record<string, unknown>> | undefined)?.[0];
      const msg = (choice?.["message"] as Record<string, unknown> | undefined) ?? {};
      let content = "";
      const rawReasoning = msg["reasoning_content"] ?? msg["reasoning"];
      let reasoning: string | undefined = typeof rawReasoning === "string" && rawReasoning.length > 0 ? rawReasoning : undefined;
      let geminiFinishReason: string | undefined;
      const toolCalls: Array<{ id: string; name: string; arguments: string }> = [];

      if (Array.isArray(json["content"])) {
        for (const blk of json["content"] as Array<Record<string, unknown>>) {
          if (blk["type"] === "thinking" && typeof blk["thinking"] === "string") {
            reasoning = (reasoning ?? "") + blk["thinking"];
          } else if (blk["type"] === "text" && typeof blk["text"] === "string") {
            content += blk["text"];
          } else if (blk["type"] === "tool_use") {
            toolCalls.push({
              id: String(blk["id"] ?? `call_${toolCalls.length}`),
              name: String(blk["name"] ?? ""),
              arguments: JSON.stringify(blk["input"] ?? {}),
            });
          }
        }
      } else if (Array.isArray(json["candidates"])) {
        const cand0 = (json["candidates"] as Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean; functionCall?: { name: string; args?: unknown } }> } }>)[0];
        if (cand0?.finishReason) geminiFinishReason = cand0.finishReason.toLowerCase();
        for (const part of cand0?.content?.parts ?? []) {
          if (part.functionCall) {
            toolCalls.push({
              id: `call_${toolCalls.length}`,
              name: part.functionCall.name,
              arguments: JSON.stringify(part.functionCall.args ?? {}),
            });
          } else if (typeof part.text === "string") {
            if (part.thought) reasoning = (reasoning ?? "") + part.text;
            else content += part.text;
          }
        }
      } else {
        content = String(msg["content"] ?? json["content"] ?? "");
        const rawCalls = (msg["tool_calls"] as Array<{ id?: string; function?: { name?: string; arguments?: string }; name?: string; arguments?: unknown }> | undefined) ?? [];
        for (let i = 0; i < rawCalls.length; i++) {
          const tc = rawCalls[i]!;
          toolCalls.push({
            id: tc.id ?? `call_${i}`,
            name: tc.function?.name ?? tc.name ?? "",
            arguments: tc.function?.arguments ?? (typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments ?? {})),
          });
        }
      }

      if (reasoning) yield { type: "reasoning", token: reasoning } as StreamChunkDTO;
      if (usingToolBridge) {
        yield* emitBridgeChunks(content, tools.length > 0, String(choice?.["finish_reason"] ?? geminiFinishReason ?? "stop"));
        return;
      }
      if (content) yield { type: "token", token: content } as StreamChunkDTO;
      const usageRaw = json["usage"] as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; input_tokens?: number; output_tokens?: number } | undefined;
      const gemUsage = json["usageMetadata"] as { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } | undefined;
      const promptTk = usageRaw?.prompt_tokens ?? usageRaw?.input_tokens ?? gemUsage?.promptTokenCount ?? 0;
      const completionTk = usageRaw?.completion_tokens ?? usageRaw?.output_tokens ?? gemUsage?.candidatesTokenCount ?? estimateTokens(content);
      const totalTk = usageRaw?.total_tokens ?? gemUsage?.totalTokenCount ?? (promptTk + completionTk);
      yield {
        type: "done",
        content,
        ...(reasoning ? { reasoning } : {}),
        finish_reason: toolCalls.length > 0 ? "tool_calls" : String(choice?.["finish_reason"] ?? json["stop_reason"] ?? geminiFinishReason ?? "stop"),
        tool_calls: toolCalls,
        usage: {
          prompt_tokens: promptTk,
          completion_tokens: completionTk,
          total_tokens: totalTk,
        },
      } as unknown as StreamChunkDTO;
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let fullContent = "";
    let fullReasoning = "";
    let finishReason = "stop";
    let promptTokens = 0;
    let completionTokens = 0;
    const toolMap = new Map<number, { id: string; name: string; arguments: string }>();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";

      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        try {
          const parsed = JSON.parse(payload) as Record<string, unknown>;
          const usage = parsed["usage"] as { prompt_tokens?: number; completion_tokens?: number } | undefined;
          if (usage) {
            promptTokens = usage.prompt_tokens ?? promptTokens;
            completionTokens = usage.completion_tokens ?? completionTokens;
          }

          const choice = (parsed["choices"] as Array<Record<string, unknown>> | undefined)?.[0];
          if (choice) {
            if (typeof choice["finish_reason"] === "string" && choice["finish_reason"]) {
              finishReason = choice["finish_reason"];
            }
            const delta = (choice["delta"] as Record<string, unknown> | undefined) ?? {};
            const rTok = delta["reasoning_content"] ?? delta["reasoning"];
            if (typeof rTok === "string" && rTok.length > 0) {
              fullReasoning += rTok;
              yield { type: "reasoning", token: rTok } as StreamChunkDTO;
            }
            if (typeof delta["content"] === "string" && delta["content"].length > 0) {
              fullContent += delta["content"];
              if (!usingToolBridge) yield { type: "token", token: delta["content"] } as StreamChunkDTO;
            }
            const deltaCalls = delta["tool_calls"] as
              | Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>
              | undefined;
            if (Array.isArray(deltaCalls)) {
              for (const tc of deltaCalls) {
                const idx = tc.index ?? 0;
                const entry = toolMap.get(idx) ?? { id: tc.id ?? `call_${idx}`, name: "", arguments: "" };
                if (tc.id) entry.id = tc.id;
                if (tc.function?.name) entry.name += tc.function.name;
                if (tc.function?.arguments) entry.arguments += tc.function.arguments;
                toolMap.set(idx, entry);
              }
            }
            continue;
          }

          const deltaObj = parsed["delta"] as { type?: string; text?: string; thinking?: string; partial_json?: string; stop_reason?: string } | undefined;
          if (deltaObj) {
            if (deltaObj.type === "thinking_delta" && deltaObj.thinking) {
              fullReasoning += deltaObj.thinking;
              yield { type: "reasoning", token: deltaObj.thinking } as StreamChunkDTO;
            } else if (deltaObj.type === "text_delta" && deltaObj.text) {
              fullContent += deltaObj.text;
              if (!usingToolBridge) yield { type: "token", token: deltaObj.text } as StreamChunkDTO;
            } else if (deltaObj.type === "input_json_delta" && deltaObj.partial_json) {
              const lastIdx = Math.max(0, toolMap.size - 1);
              const entry = toolMap.get(lastIdx);
              if (entry) entry.arguments += deltaObj.partial_json;
            } else if (deltaObj.stop_reason) {
              finishReason = deltaObj.stop_reason;
            }
            continue;
          }

          const cb = parsed["content_block"] as { type?: string; id?: string; name?: string } | undefined;
          if (parsed["type"] === "content_block_start" && cb?.type === "tool_use") {
            const idx = toolMap.size;
            toolMap.set(idx, { id: cb.id ?? `call_${idx}`, name: cb.name ?? "", arguments: "" });
            continue;
          }

          const cand = (parsed["candidates"] as Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean; functionCall?: { name: string; args?: Record<string, unknown> } }> } }> | undefined)?.[0];
          if (cand) {
            if (cand.finishReason) finishReason = cand.finishReason.toLowerCase();
            for (const part of cand.content?.parts ?? []) {
              if (part.functionCall) {
                toolMap.set(toolMap.size, {
                  id: `call_${makeUuid().slice(0, 8)}`,
                  name: part.functionCall.name,
                  arguments: JSON.stringify(part.functionCall.args ?? {}),
                });
              } else if (typeof part.text === "string" && part.text.length > 0) {
                if (part.thought) {
                  fullReasoning += part.text;
                  yield { type: "reasoning", token: part.text } as StreamChunkDTO;
                } else {
                  fullContent += part.text;
                  if (!usingToolBridge) yield { type: "token", token: part.text } as StreamChunkDTO;
                }
              }
            }
          }
        } catch {
          /* ignore partial SSE JSON frames */
        }
      }
    }

    if (usingToolBridge) {
      const { cleanText, toolCalls } = extractToolCallsFromText(fullContent);
      if (cleanText) yield { type: "token", token: cleanText } as StreamChunkDTO;
      yield {
        type: "done",
        content: cleanText,
        ...(fullReasoning ? { reasoning: fullReasoning } : {}),
        finish_reason: toolCalls.length > 0 ? "tool_calls" : finishReason,
        tool_calls: toolCalls,
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens || estimateTokens(fullContent),
          total_tokens: promptTokens + (completionTokens || estimateTokens(fullContent)),
        },
      } as unknown as StreamChunkDTO;
      return;
    }

    const toolCalls = [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
    yield {
      type: "done",
      content: fullContent,
      ...(fullReasoning ? { reasoning: fullReasoning } : {}),
      finish_reason: toolCalls.length > 0 ? "tool_calls" : finishReason,
      tool_calls: toolCalls,
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens || estimateTokens(fullContent),
        total_tokens: promptTokens + (completionTokens || estimateTokens(fullContent)),
      },
    } as unknown as StreamChunkDTO;
  }

  const varBag = (scope: "chat" | "global") => ({
    async has(_chatId: string, key: string): Promise<boolean> {
      const st = getStContext();
      if (scope === "chat") {
        const vars = (st.chatMetadata?.["variables"] as Record<string, string> | undefined) ?? {};
        return Object.prototype.hasOwnProperty.call(vars, key);
      }
      const gvars = st.extensionSettings?.variables?.global ?? {};
      return Object.prototype.hasOwnProperty.call(gvars, key);
    },
    async get(_chatId: string, key: string): Promise<string | null> {
      const st = getStContext();
      if (scope === "chat") {
        const vars = (st.chatMetadata?.["variables"] as Record<string, string> | undefined) ?? {};
        return vars[key] ?? null;
      }
      return st.extensionSettings?.variables?.global?.[key] ?? null;
    },
    async set(_chatId: string, key: string, value: string): Promise<void> {
      const st = getStContext();
      if (scope === "chat") {
        if (!st.chatMetadata) st.chatMetadata = {};
        const vars = ((st.chatMetadata["variables"] as Record<string, string> | undefined) ??= {});
        vars[key] = value;
        await st.saveMetadata?.();
      } else {
        st.extensionSettings.variables ??= {};
        st.extensionSettings.variables.global ??= {};
        st.extensionSettings.variables.global[key] = value;
        st.saveSettingsDebounced?.();
      }
    },
    async delete(_chatId: string, key: string): Promise<void> {
      const st = getStContext();
      if (scope === "chat") {
        const vars = st.chatMetadata?.["variables"] as Record<string, string> | undefined;
        if (vars) {
          delete vars[key];
          await st.saveMetadata?.();
        }
      } else if (st.extensionSettings?.variables?.global) {
        delete st.extensionSettings.variables.global[key];
        st.saveSettingsDebounced?.();
      }
    },
    async list(): Promise<Record<string, string>> {
      const st = getStContext();
      if (scope === "chat") {
        return { ...((st.chatMetadata?.["variables"] as Record<string, string> | undefined) ?? {}) };
      }
      return { ...(st.extensionSettings?.variables?.global ?? {}) };
    },
  });

  const localVars = new Map<string, Map<string, string>>();

  const getGlobalWorldSelect = (st: STContext): string[] => {
    const a = st.extensionSettings?.world_info?.globalSelect;
    if (Array.isArray(a)) return [...a];
    const b = st.worldInfo?.globalSelect;
    if (Array.isArray(b)) return [...b];
    return [];
  };

  const setGlobalWorldSelect = (st: STContext, next: string[]): string[] => {
    const unique = [...new Set(next.filter(Boolean))];
    st.extensionSettings ??= {};
    st.extensionSettings.world_info ??= {};
    st.extensionSettings.world_info.globalSelect = unique;
    if (st.worldInfo) st.worldInfo.globalSelect = [...unique];
    st.saveSettingsDebounced?.();
    return unique;
  };

  const getPresetRawSettings = (st: STContext, presetName: string): { oai: Record<string, unknown>; isActive: boolean } => {
    const mgr = st.getPresetManager?.("openai");
    const activeName = mgr?.getSelectedPresetName?.() ?? "Default";
    const isActive = presetName === activeName;
    if (isActive) {
      return { oai: st.chatCompletionSettings ?? {}, isActive: true };
    }
    const fromMethod = mgr?.getCompletionPresetByName?.(presetName);
    if (fromMethod && typeof fromMethod === "object") {
      return { oai: fromMethod, isActive: false };
    }
    const listObj = mgr?.getPresetList?.();
    const presetsMap = listObj?.presets;
    const presetNames = listObj?.preset_names;
    if (presetsMap && presetNames && presetNames[presetName] !== undefined) {
      const idx = String(presetNames[presetName]);
      const entry = presetsMap[idx];
      if (entry && typeof entry === "object") return { oai: entry as Record<string, unknown>, isActive: false };
    }
    return { oai: st.chatCompletionSettings ?? {}, isActive: true };
  };

  const buildPresetDto = (name: string, oai: Record<string, unknown>, st: STContext): UserPresetDTO => {
    const blocks = mapStPromptBlocks(oai);
    const mgr = st.getPresetManager?.("openai");
    const meta = (oai["_lumiagent_meta"] && typeof oai["_lumiagent_meta"] === "object"
      ? { ...(oai["_lumiagent_meta"] as Record<string, unknown>) }
      : {}) as Record<string, unknown>;
    if (!presetRevisions.has(name)) presetRevisions.set(name, 1);
    const activeName = mgr?.getSelectedPresetName?.() ?? "Default";
    const source = normalizeStSource(oai["chat_completion_source"] ?? "openai");
    return {
      id: name,
      name,
      provider: toCanonicalProvider(source),
      engine: source,
      parameters: {
        ...oai,
        samplerOverrides: stSamplersToLumiverse(oai),
      },
      prompt_order: blocks,
      prompts: oai["prompts_map"] && typeof oai["prompts_map"] === "object"
        ? (oai["prompts_map"] as Record<string, unknown>)
        : {
            system_prompt: String(blocks.find((b) => b.id === "main")?.content ?? ""),
            jailbreak: String(blocks.find((b) => b.id === "jailbreak")?.content ?? ""),
          },
      metadata: {
        ...meta,
        isDefault: name === activeName,
      },
      cache_revision: presetRevisions.get(name) ?? 1,
      created_at: Date.now(),
      updated_at: Date.now(),
    };
  };

  const persistPresetOai = async (st: STContext, name: string, oai: Record<string, unknown>, isActive: boolean): Promise<void> => {
    if (isActive) {
      st.chatCompletionSettings = oai;
    }
    const mgr = st.getPresetManager?.("openai");
    if (mgr?.savePreset) {
      await mgr.savePreset(name, oai, { skipUpdate: !isActive });
    }
    presetRevisions.set(name, (presetRevisions.get(name) ?? 1) + 1);
    st.saveSettingsDebounced?.();
  };

  const spindleObj = {
    host: { capabilities: { "theme-authoring-v2": 1, "file-transfers-v1": 1, "uuid-v1": 1 } },
    frontendCapabilities: { declare: () => () => {} },
    uuid: { v4: () => makeUuid() },
    log: {
      info: (m: string) => console.log(`[lumiagent] ${m}`),
      warn: (m: string) => console.warn(`[lumiagent] ${m}`),
      error: (m: string) => console.error(`[lumiagent] ${m}`),
    },
    permissions: {
      getGranted: async () => [...spindleManifest.permissions],
      onChanged: () => () => {},
    },
    version: {
      getBackend: async () => "1.3.0",
      getFrontend: async () => "1.3.0",
    },
    on(event: string, handler: (payload: unknown, userId?: string) => void) {
      let set = eventListeners.get(event);
      if (!set) {
        set = new Set();
        eventListeners.set(event, set);
      }
      set.add(handler);
      return () => {
        set?.delete(handler);
      };
    },
    onFrontendMessage(handler: (msg: unknown, userId: string, frontendSessionId?: string) => void | Promise<void>) {
      frontendMessageHandler = handler;
    },
    sendToFrontend(msg: unknown) {
      for (const fn of frontendReceivers) {
        try {
          fn(msg);
        } catch (err) {
          console.error("[lumiagent] frontend receiver error:", err);
        }
      }
    },
    registerMacro(def: { name: string; handler?: (ctx: unknown) => Promise<string> | string }) {
      registeredMacros.set(def.name, def);
      try {
        const st = getStContext();
        st.registerMacro?.(def.name, () => {
          const val = def.handler?.({ args: [], env: {} });
          return typeof val === "string" ? val : "";
        });
      } catch {
        /* ignore if macro parser unavailable */
      }
    },
    unregisterMacro(name: string) {
      registeredMacros.delete(name);
      try {
        getStContext().unregisterMacro?.(name);
      } catch {
        /* ignore cleanup error */
      }
    },
    updateMacroValue() {},
    registerInterceptor() {
      return () => {};
    },
    promptRegex: { setOwnedChats() {} },
    rpcPool: {
      handle(name: string, fn: (req: unknown, userId?: string) => unknown) {
        rpcHandlers.set(name, fn);
        return () => {
          rpcHandlers.delete(name);
        };
      },
      async read() {
        return null;
      },
      async sync() {
        return {};
      },
    },
    userStorage: {
      async read(path: string): Promise<string> {
        const node = storage.get(normPath(path));
        if (!node || node.kind !== "file") throw new Error(`File not found: ${path}`);
        return toText(node.data);
      },
      async readBinary(path: string): Promise<Uint8Array> {
        const node = storage.get(normPath(path));
        if (!node || node.kind !== "file") throw new Error(`File not found: ${path}`);
        return toBytes(node.data);
      },
      async write(path: string, content: string): Promise<void> {
        const norm = normPath(path);
        ensureParentDirs(norm);
        const node: StoredNode = { kind: "file", data: content, mtimeMs: Date.now() };
        storage.set(norm, node);
        await idbPut(norm, node);
      },
      async writeBinary(path: string, data: Uint8Array): Promise<void> {
        const norm = normPath(path);
        ensureParentDirs(norm);
        const node: StoredNode = { kind: "file", data: new Uint8Array(data), mtimeMs: Date.now() };
        storage.set(norm, node);
        await idbPut(norm, node);
      },
      async getJson<T>(path: string, opts?: { fallback?: T }): Promise<T> {
        const node = storage.get(normPath(path));
        if (!node || node.kind !== "file") return opts?.fallback as T;
        try {
          return JSON.parse(toText(node.data)) as T;
        } catch {
          return opts?.fallback as T;
        }
      },
      async setJson(path: string, value: unknown): Promise<void> {
        await spindleObj.userStorage.write(path, JSON.stringify(value));
      },
      async exists(path: string): Promise<boolean> {
        return storage.has(normPath(path));
      },
      async stat(path: string) {
        const norm = normPath(path);
        if (norm === "") {
          return { exists: true, isDirectory: true, sizeBytes: 0, modifiedAt: new Date().toISOString() };
        }
        const node = storage.get(norm);
        if (!node) return { exists: false, isDirectory: false, sizeBytes: 0, modifiedAt: null };
        return {
          exists: true,
          isDirectory: node.kind === "dir",
          sizeBytes: node.kind === "dir" ? 0 : toBytes(node.data).byteLength,
          modifiedAt: new Date(node.mtimeMs).toISOString(),
        };
      },
      async mkdir(path: string): Promise<void> {
        const norm = normPath(path);
        if (!norm) return;
        ensureParentDirs(norm);
        if (!storage.has(norm)) {
          const node: StoredNode = { kind: "dir", data: new Uint8Array(0), mtimeMs: Date.now() };
          storage.set(norm, node);
          await idbPut(norm, node);
        }
      },
      async list(prefix: string): Promise<string[]> {
        const normPrefix = normPath(prefix);
        const out: string[] = [];
        for (const [k, v] of storage) {
          if (v.kind === "dir" || k === WB_META_PATH) continue;
          if (!normPrefix) {
            out.push(k);
          } else if (k.startsWith(`${normPrefix}/`)) {
            out.push(k.slice(normPrefix.length + 1));
          }
        }
        return out.sort();
      },
      async move(from: string, to: string): Promise<void> {
        const a = normPath(from);
        const b = normPath(to);
        const direct = storage.get(a);
        if (!direct) throw new Error(`Source not found: ${from}`);
        if (direct.kind === "file") {
          ensureParentDirs(b);
          storage.set(b, direct);
          storage.delete(a);
          await idbPut(b, direct);
          await idbDelete(a);
          return;
        }
        const entries = [...storage.entries()].filter(([k]) => k === a || k.startsWith(`${a}/`));
        for (const [k, v] of entries) {
          const nextKey = `${b}${k.slice(a.length)}`;
          ensureParentDirs(nextKey);
          storage.set(nextKey, v);
          storage.delete(k);
          await idbPut(nextKey, v);
          await idbDelete(k);
        }
      },
      async delete(path: string): Promise<void> {
        const norm = normPath(path);
        for (const k of [...storage.keys()]) {
          if (k === norm || k.startsWith(`${norm}/`)) {
            storage.delete(k);
            await idbDelete(k);
          }
        }
      },
    },
    characters: {
      async list(opts?: { limit?: number; offset?: number }) {
        const st = getStContext();
        const all = (st.characters ?? []).map(mapStCharacter);
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: all.slice(offset, offset + limit), total: all.length };
      },
      async get(id: string) {
        const st = getStContext();
        const hit = (st.characters ?? []).find((c) => c.avatar === id || c.name === id);
        return hit ? mapStCharacter(hit) : null;
      },
      async create(input: Record<string, unknown>) {
        const st = getStContext();
        const form = new FormData();
        form.append("ch_name", String(input["name"] ?? "New Character"));
        form.append("description", String(input["description"] ?? ""));
        form.append("personality", String(input["personality"] ?? ""));
        form.append("scenario", String(input["scenario"] ?? ""));
        form.append("first_mes", String(input["first_mes"] ?? ""));
        form.append("mes_example", String(input["mes_example"] ?? ""));
        form.append("system_prompt", String(input["system_prompt"] ?? ""));
        form.append("post_history_instructions", String(input["post_history_instructions"] ?? ""));
        form.append("creator_notes", String(input["creator_notes"] ?? ""));
        if (Array.isArray(input["tags"])) form.append("tags", (input["tags"] as string[]).join(","));
        const res = await fetch("api/characters/create", {
          method: "POST",
          headers: sanitizeUploadHeaders(st),
          body: form,
        });
        if (!res.ok) throw new Error(`Failed to create character (${res.status})`);
        await st.getCharacters?.();
        const createdName = String(input["name"] ?? "New Character");
        const hit = (st.characters ?? []).find((c) => c.name === createdName) ?? st.characters?.[st.characters.length - 1];
        return hit ? mapStCharacter(hit) : ({ ...input, id: createdName } as unknown as CharacterDTO);
      },
      async update(id: string, input: Record<string, unknown>) {
        const { st, idx, char } = findCharacter(id);
        char.data ??= {};
        if (typeof input["name"] === "string") { char.name = input["name"]; char.data.name = input["name"]; }
        if (typeof input["description"] === "string") { char.description = input["description"]; char.data.description = input["description"]; }
        if (typeof input["personality"] === "string") { char.personality = input["personality"]; char.data.personality = input["personality"]; }
        if (typeof input["scenario"] === "string") { char.scenario = input["scenario"]; char.data.scenario = input["scenario"]; }
        if (typeof input["first_mes"] === "string") { char.first_mes = input["first_mes"]; char.data.first_mes = input["first_mes"]; }
        if (typeof input["mes_example"] === "string") { char.mes_example = input["mes_example"]; char.data.mes_example = input["mes_example"]; }
        if (typeof input["creator_notes"] === "string") { char.creatorcomment = input["creator_notes"]; char.data.creator_notes = input["creator_notes"]; }
        if (typeof input["system_prompt"] === "string") { char.data.system_prompt = input["system_prompt"]; }
        if (typeof input["post_history_instructions"] === "string") { char.data.post_history_instructions = input["post_history_instructions"]; }
        if (Array.isArray(input["alternate_greetings"])) { char.data.alternate_greetings = input["alternate_greetings"] as string[]; }
        if (Array.isArray(input["tags"])) { char.tags = input["tags"] as string[]; char.data.tags = input["tags"] as string[]; }
        if (typeof input["creator"] === "string") { char.data.creator = input["creator"]; }
        if (typeof input["character_version"] === "string") { char.data.character_version = input["character_version"]; }
        if (input["extensions"] && typeof input["extensions"] === "object") {
          char.data.extensions = { ...(char.data.extensions ?? {}), ...(input["extensions"] as Record<string, unknown>) };
        }
        if (Array.isArray(input["world_book_ids"])) {
          char.data.extensions ??= {};
          const wb = (input["world_book_ids"] as string[])[0];
          if (wb) char.data.extensions.world = wb;
          else delete char.data.extensions.world;
        }
        await mergeCharacterAttributes(st, char, input);
        refreshStCharacterDomIfActive(st, idx, char);
        return mapStCharacter(char);
      },
      async delete() {
        throw new Error("Character deletion is disabled for safety.");
      },
      async getGallery(id: string) {
        return [...imageStore.values()]
          .filter((r) => r.dto.owner_character_id === id)
          .map((r) => r.dto);
      },
      async setAvatar(id: string, upload: { data: Uint8Array; filename?: string; mime_type?: string }) {
        const { st, idx, char } = findCharacter(id);
        const form = new FormData();
        form.append("avatar_url", char.avatar);
        form.append("ch_name", char.name);
        const blob = new Blob([upload.data as unknown as BlobPart], { type: upload.mime_type || "image/png" });
        form.append("avatar", blob, upload.filename || char.avatar);
        const res = await fetch("api/characters/edit", {
          method: "POST",
          headers: sanitizeUploadHeaders(st),
          body: form,
        });
        if (!res.ok) {
          throw new Error(`Failed to update character avatar (${res.status})`);
        }
        await st.getCharacters?.();
        refreshStCharacterDomIfActive(st, idx, char);
        return mapStCharacter(char);
      },
    },
    world_books: {
      async list(opts?: { limit?: number; offset?: number }) {
        const st = getStContext();
        const metaMap = readWbMeta();
        const all = stWorldBookNames(st).map((name) => ({
          id: name,
          name,
          description: metaMap[name]?.description ?? "",
          metadata: metaMap[name]?.metadata ?? {},
          created_at: Date.now(),
          updated_at: Date.now(),
        })) as unknown as WorldBookDTO[];
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: all.slice(offset, offset + limit), total: all.length };
      },
      async get(id: string) {
        const st = getStContext();
        if (!stWorldBookNames(st).includes(id)) return null;
        const metaMap = readWbMeta();
        return {
          id,
          name: id,
          description: metaMap[id]?.description ?? "",
          metadata: metaMap[id]?.metadata ?? {},
          created_at: Date.now(),
          updated_at: Date.now(),
        } as unknown as WorldBookDTO;
      },
      async create(input: Record<string, unknown>) {
        const st = getStContext();
        const name = String(input["name"] ?? `Lorebook_${makeUuid().slice(0, 6)}`);
        if (st.createNewWorldInfo) {
          await st.createNewWorldInfo(name, { interactive: false });
        } else if (st.saveWorldInfo) {
          await st.saveWorldInfo(name, { entries: {} }, true);
        }
        const metaMap = readWbMeta();
        metaMap[name] = {
          description: String(input["description"] ?? ""),
          metadata: (input["metadata"] as Record<string, unknown> | undefined) ?? {},
        };
        await writeWbMeta(metaMap);
        return {
          id: name,
          name,
          description: metaMap[name]!.description ?? "",
          metadata: metaMap[name]!.metadata ?? {},
          created_at: Date.now(),
          updated_at: Date.now(),
        } as unknown as WorldBookDTO;
      },
      async update(id: string, input: Record<string, unknown>) {
        const st = getStContext();
        const nextName = typeof input["name"] === "string" && input["name"].trim() ? input["name"].trim() : id;
        const metaMap = readWbMeta();
        let finalId = id;

        if (nextName !== id) {
          const data = (await st.loadWorldInfo?.(id)) ?? { entries: {} };
          if (st.createNewWorldInfo && !stWorldBookNames(st).includes(nextName)) {
            await st.createNewWorldInfo(nextName, { interactive: false });
          }
          await st.saveWorldInfo?.(nextName, data, true);
          await st.deleteWorldInfo?.(id);
          // Re-link any characters, personas, or global selections referencing the old name.
          for (const c of st.characters ?? []) {
            if (c.data?.extensions?.world === id) {
              c.data.extensions.world = nextName;
              await mergeCharacterAttributes(st, c, { world_book_ids: [nextName] });
            }
          }
          const pDescs = st.powerUserSettings?.persona_descriptions ?? {};
          for (const d of Object.values(pDescs)) {
            if (d?.lorebook === id) d.lorebook = nextName;
          }
          const gSel = getGlobalWorldSelect(st);
          if (gSel.includes(id)) {
            setGlobalWorldSelect(st, gSel.map((w) => (w === id ? nextName : w)));
          }
          metaMap[nextName] = { ...(metaMap[id] ?? {}) };
          delete metaMap[id];
          finalId = nextName;
        }

        const entryMeta = (metaMap[finalId] ??= {});
        if (typeof input["description"] === "string") entryMeta.description = input["description"];
        if (input["metadata"] && typeof input["metadata"] === "object") {
          entryMeta.metadata = { ...(entryMeta.metadata ?? {}), ...(input["metadata"] as Record<string, unknown>) };
        }
        await writeWbMeta(metaMap);

        return {
          id: finalId,
          name: finalId,
          description: entryMeta.description ?? "",
          metadata: entryMeta.metadata ?? {},
          created_at: Date.now(),
          updated_at: Date.now(),
        } as unknown as WorldBookDTO;
      },
      async delete(id: string) {
        const st = getStContext();
        const ok = st.deleteWorldInfo ? await st.deleteWorldInfo(id) : false;
        const metaMap = readWbMeta();
        if (metaMap[id]) {
          delete metaMap[id];
          await writeWbMeta(metaMap);
        }
        return ok;
      },
      async getActivated() {
        const st = getStContext();
        const ids = new Set<string>(getGlobalWorldSelect(st));
        const curCharIdx = st.characterId !== undefined ? Number(st.characterId) : -1;
        const curChar = curCharIdx >= 0 ? st.characters?.[curCharIdx] : undefined;
        const charWb = curChar?.data?.extensions?.world;
        if (typeof charWb === "string" && charWb) ids.add(charWb);
        const personaWb = st.userAvatar ? st.powerUserSettings?.persona_descriptions?.[st.userAvatar]?.lorebook : undefined;
        if (typeof personaWb === "string" && personaWb) ids.add(personaWb);
        const chatWb = st.chatMetadata?.["chat_world_book_ids"];
        if (Array.isArray(chatWb)) {
          for (const w of chatWb) if (typeof w === "string" && w) ids.add(w);
        }
        return [...ids];
      },
      async getGlobal() {
        return getGlobalWorldSelect(getStContext());
      },
      async activateGlobal(wbId: string) {
        const st = getStContext();
        const cur = getGlobalWorldSelect(st);
        if (!cur.includes(wbId)) cur.push(wbId);
        return setGlobalWorldSelect(st, cur);
      },
      async deactivateGlobal(wbId: string) {
        const st = getStContext();
        return setGlobalWorldSelect(st, getGlobalWorldSelect(st).filter((id) => id !== wbId));
      },
      entries: {
        async list(wbId: string, opts?: { limit?: number; offset?: number }) {
          const st = getStContext();
          const data = await st.loadWorldInfo?.(wbId);
          const entriesObj = data?.entries ?? {};
          const all = Object.entries(entriesObj).map(([uid, e]) => mapStWorldEntry(wbId, uid, e));
          const offset = opts?.offset ?? 0;
          const limit = opts?.limit ?? 200;
          return { data: all.slice(offset, offset + limit), total: all.length };
        },
        async get(entryId: string) {
          const sep = entryId.lastIndexOf("::");
          if (sep < 0) return null;
          const wbId = entryId.slice(0, sep);
          const uid = entryId.slice(sep + 2);
          const data = await getStContext().loadWorldInfo?.(wbId);
          const hit = data?.entries?.[uid];
          return hit ? mapStWorldEntry(wbId, uid, hit) : null;
        },
        async create(wbId: string, input: Record<string, unknown>) {
          const st = getStContext();
          const data: STWorldInfo = (await st.loadWorldInfo?.(wbId)) ?? { entries: {} };
          const existingUids = Object.keys(data.entries).map((k) => Number(k)).filter(Number.isFinite);
          const uidNum = existingUids.length > 0 ? Math.max(...existingUids) + 1 : 0;
          const uid = String(uidNum);
          const entry: STWorldInfoEntry = {
            uid: uidNum,
            key: [],
            keysecondary: [],
            comment: "",
            content: "",
            constant: false,
            selective: false,
            order: 100,
            position: 0,
            disable: false,
            caseSensitive: false,
            depth: 4,
            probability: 100,
            useProbability: true,
          };
          applyWorldEntryPatch(entry, input);
          data.entries[uid] = entry;
          await st.saveWorldInfo?.(wbId, data, true);
          return mapStWorldEntry(wbId, uid, entry);
        },
        async update(entryId: string, input: Record<string, unknown>) {
          const sep = entryId.lastIndexOf("::");
          if (sep < 0) throw new Error(`WorldBookEntry not found: ${entryId}`);
          const wbId = entryId.slice(0, sep);
          const uid = entryId.slice(sep + 2);
          const st = getStContext();
          const data = await st.loadWorldInfo?.(wbId);
          const existing = data?.entries?.[uid];
          if (!data || !existing) throw new Error(`WorldBookEntry not found: ${entryId}`);
          applyWorldEntryPatch(existing, input);
          await st.saveWorldInfo?.(wbId, data, true);
          return mapStWorldEntry(wbId, uid, existing);
        },
        async delete(entryId: string) {
          const sep = entryId.lastIndexOf("::");
          if (sep < 0) return false;
          const wbId = entryId.slice(0, sep);
          const uid = entryId.slice(sep + 2);
          const st = getStContext();
          const data = await st.loadWorldInfo?.(wbId);
          if (!data || !data.entries?.[uid]) return false;
          delete data.entries[uid];
          await st.saveWorldInfo?.(wbId, data, true);
          return true;
        },
      },
    },
    regex_scripts: {
      async list(opts?: { scope?: string; scopeId?: string; limit?: number; offset?: number }) {
        const st = getStContext();
        const all: RegexScriptDTO[] = [];
        if (!opts?.scope || opts.scope === "global") {
          all.push(...(st.extensionSettings?.regex ?? []).map((r) => mapStRegex(r, "global", null)));
        }
        if (!opts?.scope || opts.scope === "character") {
          for (const c of st.characters ?? []) {
            if (opts?.scopeId && c.avatar !== opts.scopeId) continue;
            const list = c.data?.extensions?.regex_scripts ?? [];
            all.push(...list.map((r) => mapStRegex(r, "character", c.avatar)));
          }
        }
        if (!opts?.scope || opts.scope === "chat") {
          const curChat = activeChatId(st);
          if (!opts?.scopeId || opts.scopeId === curChat) {
            const list = Array.isArray(st.chatMetadata?.regex_scripts) ? st.chatMetadata!.regex_scripts : [];
            all.push(...list.map((r) => mapStRegex(r, "chat", curChat)));
          }
        }
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: all.slice(offset, offset + limit), total: all.length };
      },
      async get(id: string) {
        const { data } = await spindleObj.regex_scripts.list({ limit: 1000, offset: 0 });
        return data.find((r) => r.id === id) ?? null;
      },
      async create(input: Record<string, unknown>) {
        const st = getStContext();
        const id = typeof input["script_id"] === "string" && input["script_id"] ? input["script_id"] : makeUuid();
        const script: STRegexScript = {
          id,
          scriptName: String(input["name"] ?? "Regex Script"),
          findRegex: String(input["find_regex"] ?? ""),
          replaceString: String(input["replace_string"] ?? ""),
          trimStrings: [],
          placement: [2],
          disabled: false,
          markdownOnly: false,
          promptOnly: false,
          runOnEdit: false,
          substituteRegex: 0,
        };
        applyRegexPatch(script, input);
        const scope = input["scope"] === "character" && typeof input["scope_id"] === "string"
          ? "character"
          : input["scope"] === "chat"
            ? "chat"
            : "global";
        if (scope === "character") {
          const { char } = findCharacter(String(input["scope_id"]));
          char.data ??= {};
          char.data.extensions ??= {};
          char.data.extensions.regex_scripts ??= [];
          char.data.extensions.regex_scripts.push(script);
          await mergeCharacterAttributes(st, char, { extensions: char.data.extensions });
          return mapStRegex(script, "character", char.avatar);
        }
        if (scope === "chat") {
          st.chatMetadata ??= {};
          st.chatMetadata.regex_scripts ??= [];
          st.chatMetadata.regex_scripts.push(script);
          await st.saveMetadata?.();
          return mapStRegex(script, "chat", activeChatId(st));
        }
        st.extensionSettings.regex ??= [];
        st.extensionSettings.regex.push(script);
        st.saveSettingsDebounced?.();
        return mapStRegex(script, "global", null);
      },
      async update(id: string, input: Record<string, unknown>) {
        const st = getStContext();
        const gHit = st.extensionSettings?.regex?.find((r) => r.id === id);
        if (gHit) {
          applyRegexPatch(gHit, input);
          st.saveSettingsDebounced?.();
          return mapStRegex(gHit, "global", null);
        }
        for (const c of st.characters ?? []) {
          const cHit = c.data?.extensions?.regex_scripts?.find((r) => r.id === id);
          if (cHit) {
            applyRegexPatch(cHit, input);
            await mergeCharacterAttributes(st, c, { extensions: c.data?.extensions });
            return mapStRegex(cHit, "character", c.avatar);
          }
        }
        const chatHit = Array.isArray(st.chatMetadata?.regex_scripts)
          ? st.chatMetadata!.regex_scripts.find((r) => r.id === id)
          : undefined;
        if (chatHit) {
          applyRegexPatch(chatHit, input);
          await st.saveMetadata?.();
          return mapStRegex(chatHit, "chat", activeChatId(st));
        }
        throw new Error(`RegexScript not found: ${id}`);
      },
      async delete(id: string) {
        const st = getStContext();
        if (st.extensionSettings?.regex) {
          const before = st.extensionSettings.regex.length;
          st.extensionSettings.regex = st.extensionSettings.regex.filter((r) => r.id !== id);
          if (st.extensionSettings.regex.length !== before) {
            st.saveSettingsDebounced?.();
            return true;
          }
        }
        for (const c of st.characters ?? []) {
          const list = c.data?.extensions?.regex_scripts;
          if (!list) continue;
          const next = list.filter((r) => r.id !== id);
          if (next.length !== list.length) {
            c.data!.extensions!.regex_scripts = next;
            await mergeCharacterAttributes(st, c, { extensions: c.data?.extensions });
            return true;
          }
        }
        if (Array.isArray(st.chatMetadata?.regex_scripts)) {
          const before = st.chatMetadata!.regex_scripts.length;
          st.chatMetadata!.regex_scripts = st.chatMetadata!.regex_scripts.filter((r) => r.id !== id);
          if (st.chatMetadata!.regex_scripts.length !== before) {
            await st.saveMetadata?.();
            return true;
          }
        }
        return false;
      },
      async getActives() {
        const { data } = await spindleObj.regex_scripts.list({ limit: 500, offset: 0 });
        return data;
      },
    },
    chats: {
      async list(opts?: { characterId?: string; limit?: number; offset?: number }) {
        const st = getStContext();
        const curCharIdx = st.characterId !== undefined ? Number(st.characterId) : -1;
        const curChar = curCharIdx >= 0 ? st.characters?.[curCharIdx] : undefined;
        const out: ChatDTO[] = [];
        const curId = activeChatId(st);
        if (curChar && (!opts?.characterId || opts.characterId === curChar.avatar)) {
          out.push({
            id: curId,
            character_id: curChar.avatar,
            name: curId,
            metadata: { ...(st.chatMetadata ?? {}), pinned_character_id: curChar.avatar },
            created_at: Date.now(),
            updated_at: Date.now(),
          } as unknown as ChatDTO);
        }
        if (opts?.characterId) {
          try {
            const res = await fetch("api/characters/chats", {
              method: "POST",
              headers: sanitizeJsonHeaders(st),
              body: JSON.stringify({ avatar_url: opts.characterId }),
            });
            if (res.ok) {
              const rows = (await res.json()) as Array<{ file_name?: string; last_mes?: number }>;
              for (const row of rows) {
                const fid = (row.file_name ?? "").replace(/\.jsonl$/i, "");
                if (!fid || fid === curId) continue;
                out.push({
                  id: fid,
                  character_id: opts.characterId,
                  name: fid,
                  metadata: {},
                  created_at: row.last_mes ?? Date.now(),
                  updated_at: row.last_mes ?? Date.now(),
                } as unknown as ChatDTO);
              }
            }
          } catch {
            /* ignore when server chat list unavailable */
          }
        }
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: out.slice(offset, offset + limit), total: out.length };
      },
      async get(id: string) {
        const st = getStContext();
        const curCharIdx = st.characterId !== undefined ? Number(st.characterId) : -1;
        const curChar = curCharIdx >= 0 ? st.characters?.[curCharIdx] : undefined;
        const curId = activeChatId(st);
        if (id === curId || id === "current") {
          return {
            id: curId,
            character_id: curChar?.avatar ?? "",
            name: curId,
            metadata: st.chatMetadata ?? {},
            created_at: Date.now(),
            updated_at: Date.now(),
          } as unknown as ChatDTO;
        }
        return null;
      },
      async getActive() {
        const st = getStContext();
        const curCharIdx = st.characterId !== undefined ? Number(st.characterId) : -1;
        const curChar = curCharIdx >= 0 ? st.characters?.[curCharIdx] : undefined;
        const curId = activeChatId(st);
        if (!curChar) return null;
        return {
          id: curId,
          character_id: curChar.avatar,
          name: curId,
          metadata: st.chatMetadata ?? {},
          created_at: Date.now(),
          updated_at: Date.now(),
        } as unknown as ChatDTO;
      },
      async update(id: string, input: Record<string, unknown>) {
        const st = getStContext();
        if (input["metadata"] && typeof input["metadata"] === "object") {
          st.chatMetadata = { ...(st.chatMetadata ?? {}), ...(input["metadata"] as Record<string, unknown>) };
          await st.saveMetadata?.();
        }
        return { id, name: String(input["name"] ?? id), metadata: st.chatMetadata ?? {} } as unknown as ChatDTO;
      },
      async compareAndSetMetadata(
        _id: string,
        arg2: { expected_metadata?: Record<string, unknown>; metadata?: Record<string, unknown> } | Record<string, unknown>,
        arg3?: string | Record<string, unknown>,
      ): Promise<boolean> {
        const st = getStContext();
        const expected = arg2 && typeof arg2 === "object" && "expected_metadata" in arg2
          ? (arg2.expected_metadata ?? {})
          : (arg2 as Record<string, unknown>);
        const nextMeta = arg2 && typeof arg2 === "object" && "metadata" in arg2
          ? (arg2.metadata ?? {})
          : typeof arg3 === "object" && arg3 !== null
            ? (arg3 as Record<string, unknown>)
            : {};
        const current = st.chatMetadata ?? {};
        for (const [k, v] of Object.entries(expected)) {
          if (JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)) {
            return false;
          }
        }
        st.chatMetadata = { ...nextMeta };
        await st.saveMetadata?.();
        return true;
      },
      async getMemories() {
        return { chunks: [] };
      },
    },
    chat: {
      async getMessages(chatId: string, opts?: { limit?: number; offset?: number; tail?: number }) {
        const st = getStContext();
        const curId = activeChatId(st);
        if (chatId !== curId && chatId !== "current") return [];
        const all = mapStMessages(st.chat ?? [], curId);
        if (typeof opts?.tail === "number" && opts.tail > 0) {
          return all.slice(-opts.tail);
        }
        if (typeof opts?.limit === "number") {
          const off = opts.offset ?? 0;
          return all.slice(off, off + opts.limit);
        }
        return all;
      },
      async updateMessage(chatId: string, messageId: string, patch: Record<string, unknown>) {
        const st = getStContext();
        const curId = activeChatId(st);
        if (chatId !== curId && chatId !== "current") {
          throw new Error(`Chat ${chatId} is not the active chat.`);
        }
        const idx = Number(messageId.replace(/^msg_/, ""));
        const msg = Number.isFinite(idx) ? st.chat?.[idx] : undefined;
        if (!msg) throw new Error(`Message not found: ${messageId}`);

        if (typeof patch["content"] === "string") {
          msg.mes = patch["content"];
          if (Array.isArray(msg.swipes)) {
            const sIdx = Number(msg.swipe_id ?? 0);
            msg.swipes[sIdx] = patch["content"];
          }
        }
        if (Array.isArray(patch["swipes"])) msg.swipes = patch["swipes"] as string[];
        if (typeof patch["swipe_id"] === "number") {
          msg.swipe_id = patch["swipe_id"];
          if (Array.isArray(msg.swipes) && typeof msg.swipes[msg.swipe_id] === "string") {
            msg.mes = msg.swipes[msg.swipe_id]!;
          }
        }
        if (Array.isArray(patch["swipe_dates"])) msg["swipe_dates"] = patch["swipe_dates"];
        if (typeof patch["name"] === "string") msg.name = patch["name"];
        if (typeof patch["hidden"] === "boolean") {
          msg.is_system = patch["hidden"];
          msg.extra = { ...(msg.extra ?? {}), hidden: patch["hidden"] };
        } else if (typeof patch["is_hidden"] === "boolean") {
          msg.is_system = patch["is_hidden"];
          msg.extra = { ...(msg.extra ?? {}), hidden: patch["is_hidden"] };
        }
        if (patch["extra"] && typeof patch["extra"] === "object") {
          msg.extra = { ...(msg.extra ?? {}), ...(patch["extra"] as Record<string, unknown>) };
        }
        if (patch["metadata"] && typeof patch["metadata"] === "object") {
          msg.extra = {
            ...(msg.extra ?? {}),
            _spindle: {
              ...((msg.extra?.["_spindle"] as Record<string, unknown> | undefined) ?? {}),
              ...(patch["metadata"] as Record<string, unknown>),
            },
          };
        }

        st.updateMessageBlock?.(idx, msg);
        await (st.saveChatConditional?.() ?? st.saveChat?.());
        return mapStMessage(msg, idx, curId);
      },
      async appendMessage(chatId: string, input: Record<string, unknown>) {
        const st = getStContext();
        const curId = activeChatId(st);
        if (chatId !== curId && chatId !== "current") {
          throw new Error(`Chat ${chatId} is not the active chat.`);
        }
        const role = String(input["role"] ?? (input["is_user"] ? "user" : "assistant"));
        const isUser = role === "user" || Boolean(input["is_user"]);
        const isSys = role === "system" || Boolean(input["hidden"]);
        const content = String(input["content"] ?? "");
        const newMsg: STChatMessage = {
          name: String(input["name"] ?? (isUser ? st.name1 ?? "User" : st.name2 ?? "Character")),
          is_user: isUser,
          is_system: isSys,
          mes: content,
          send_date: Date.now(),
          swipes: Array.isArray(input["swipes"]) ? (input["swipes"] as string[]) : [content],
          swipe_id: Number(input["swipe_id"] ?? 0),
          extra: input["extra"] && typeof input["extra"] === "object" ? (input["extra"] as Record<string, unknown>) : {},
        };
        st.chat.push(newMsg);
        await (st.saveChatConditional?.() ?? st.saveChat?.());
        await st.reloadCurrentChat?.();
        return mapStMessage(newMsg, st.chat.length - 1, curId);
      },
      async updateMessages(chatId: string, updates: Array<{ id: string; [k: string]: unknown }>) {
        const out: ChatMessageDTO[] = [];
        for (const u of updates) {
          try {
            out.push(await spindleObj.chat.updateMessage(chatId, u.id, u));
          } catch {
            /* skip missing ids */
          }
        }
        return out;
      },
      async deleteMessages(chatId: string, ids: string[]) {
        const st = getStContext();
        const curId = activeChatId(st);
        if (chatId !== curId && chatId !== "current") return { deleted: 0 };
        const idxs = new Set(ids.map((id) => Number(id.replace(/^msg_/, ""))).filter(Number.isFinite));
        st.chat.splice(0, st.chat.length, ...st.chat.filter((_, i) => !idxs.has(i)));
        await (st.saveChatConditional?.() ?? st.saveChat?.());
        await st.reloadCurrentChat?.();
        return { deleted: idxs.size };
      },
      async setMessageHidden(chatId: string, messageId: string, hidden: boolean) {
        await spindleObj.chat.updateMessage(chatId, messageId, { hidden });
      },
      async setMessagesHidden(chatId: string, messageIds: string[], hidden: boolean) {
        for (const id of messageIds) {
          await spindleObj.chat.updateMessage(chatId, id, { hidden });
        }
      },
    },
    personas: {
      async list(opts?: { limit?: number; offset?: number }) {
        const st = getStContext();
        const map = st.powerUserSettings?.personas ?? {};
        const descs = st.powerUserSettings?.persona_descriptions ?? {};
        const all = Object.entries(map).map(([avatar, name]) => {
          const info = descs[avatar] ?? {};
          const rawInfo = info as Record<string, unknown>;
          return {
            id: avatar,
            name: name || avatar,
            title: typeof info.title === "string" ? info.title : "",
            description: info.description ?? "",
            image_id: null,
            attached_world_book_id: info.lorebook || null,
            folder: typeof rawInfo["folder"] === "string" ? (rawInfo["folder"] as string) : "",
            is_default: st.userAvatar === avatar,
            metadata: rawInfo["metadata"] && typeof rawInfo["metadata"] === "object"
              ? (rawInfo["metadata"] as Record<string, unknown>)
              : {},
            created_at: Date.now(),
            updated_at: Date.now(),
          } satisfies PersonaDTO;
        });
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: all.slice(offset, offset + limit), total: all.length };
      },
      async get(id: string) {
        const { data } = await spindleObj.personas.list({ limit: 500, offset: 0 });
        return data.find((p) => p.id === id) ?? null;
      },
      async getActive() {
        const st = getStContext();
        const id = st.userAvatar ?? "";
        const hit = id ? await spindleObj.personas.get(id) : null;
        if (hit) return hit;
        return {
          id: "default",
          name: st.name1 ?? "User",
          title: "",
          description: "",
          image_id: null,
          attached_world_book_id: null,
          folder: "",
          is_default: true,
          metadata: {},
          created_at: Date.now(),
          updated_at: Date.now(),
        } satisfies PersonaDTO;
      },
      async getDefault() {
        return spindleObj.personas.getActive();
      },
      async create(input: Record<string, unknown>) {
        const st = getStContext();
        const id = `${String(input["name"] ?? "persona").toLowerCase().replace(/[^a-z0-9_-]/g, "_")}.png`;
        st.powerUserSettings ??= {};
        st.powerUserSettings.personas ??= {};
        st.powerUserSettings.persona_descriptions ??= {};
        st.powerUserSettings.personas[id] = String(input["name"] ?? "Persona");
        const entry: Record<string, unknown> = {
          description: String(input["description"] ?? ""),
          ...(typeof input["title"] === "string" ? { title: input["title"] } : {}),
          ...(typeof input["folder"] === "string" ? { folder: input["folder"] } : {}),
          ...(typeof input["attached_world_book_id"] === "string" && input["attached_world_book_id"]
            ? { lorebook: input["attached_world_book_id"] }
            : {}),
          ...(input["metadata"] && typeof input["metadata"] === "object" ? { metadata: input["metadata"] } : {}),
        };
        st.powerUserSettings.persona_descriptions[id] = entry;
        if (input["is_default"] === true) {
          await st.setUserAvatar?.(id);
        }
        st.saveSettingsDebounced?.();
        return (await spindleObj.personas.get(id))!;
      },
      async update(id: string, input: Record<string, unknown>) {
        const st = getStContext();
        st.powerUserSettings ??= {};
        st.powerUserSettings.personas ??= {};
        st.powerUserSettings.persona_descriptions ??= {};
        if (typeof input["name"] === "string") st.powerUserSettings.personas[id] = input["name"];
        const descObj = ((st.powerUserSettings.persona_descriptions[id] ??= {}) as Record<string, unknown>);
        if (typeof input["description"] === "string") descObj["description"] = input["description"];
        if (typeof input["title"] === "string") descObj["title"] = input["title"];
        if (typeof input["folder"] === "string") descObj["folder"] = input["folder"];
        if (typeof input["attached_world_book_id"] === "string") {
          if (input["attached_world_book_id"] === "") delete descObj["lorebook"];
          else descObj["lorebook"] = input["attached_world_book_id"];
        }
        if (input["metadata"] && typeof input["metadata"] === "object") {
          descObj["metadata"] = {
            ...(descObj["metadata"] && typeof descObj["metadata"] === "object" ? (descObj["metadata"] as Record<string, unknown>) : {}),
            ...(input["metadata"] as Record<string, unknown>),
          };
        }
        if (input["is_default"] === true) {
          await st.setUserAvatar?.(id);
        }
        st.saveSettingsDebounced?.();
        return (await spindleObj.personas.get(id))!;
      },
      async delete(id: string) {
        const st = getStContext();
        if (st.powerUserSettings?.personas?.[id] !== undefined) {
          delete st.powerUserSettings.personas[id];
          delete st.powerUserSettings.persona_descriptions?.[id];
          st.saveSettingsDebounced?.();
          return true;
        }
        return false;
      },
      async switchActive(id: string | null) {
        const st = getStContext();
        if (id) await st.setUserAvatar?.(id);
        return id ? spindleObj.personas.get(id) : null;
      },
      async getWorldBook(personaId: string) {
        const p = await spindleObj.personas.get(personaId);
        if (!p?.attached_world_book_id) return null;
        return spindleObj.world_books.get(p.attached_world_book_id);
      },
    },
    presets: {
      async list(opts?: { limit?: number; offset?: number }) {
        const st = getStContext();
        const mgr = st.getPresetManager?.("openai");
        const names = mgr?.getAllPresets?.() ?? ["Default"];
        const data = names.map((name) => {
          const { oai } = getPresetRawSettings(st, name);
          return buildPresetDto(name, oai, st);
        });
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: data.slice(offset, offset + limit), total: data.length };
      },
      async get(id: string) {
        const { data } = await spindleObj.presets.list({ limit: 500, offset: 0 });
        return data.find((p) => p.id === id || p.name === id) ?? null;
      },
      async getActive(): Promise<ActivePresetDTO> {
        const st = getStContext();
        const mgr = st.getPresetManager?.("openai");
        const activeName = mgr?.getSelectedPresetName?.() ?? "Default";
        const blocks = mapStPromptBlocks(st.chatCompletionSettings ?? {});
        const blockStates: Record<string, boolean> = {};
        for (const b of blocks) blockStates[b.id] = b.enabled;
        return {
          preset_id: activeName,
          source: "defaults",
          source_id: null,
          block_states: blockStates,
        };
      },
      async create(input: Record<string, unknown>) {
        const st = getStContext();
        const name = String(input["name"] ?? `Preset_${makeUuid().slice(0, 6)}`);
        const base = structuredClone(st.chatCompletionSettings ?? {});
        if (input["engine"] && typeof input["engine"] === "string") {
          base["chat_completion_source"] = normalizeStSource(input["engine"]);
        }
        if (input["parameters"] && typeof input["parameters"] === "object") {
          const params = input["parameters"] as Record<string, unknown>;
          Object.assign(base, params);
          if (params["samplerOverrides"] && typeof params["samplerOverrides"] === "object") {
            applyLumiverseSamplersToSt(base, params["samplerOverrides"] as Record<string, unknown>);
          }
        }
        if (Array.isArray(input["prompt_order"])) {
          writePromptBlocksToStOai(base, input["prompt_order"] as PromptBlockSnapshotDTO[]);
        }
        if (input["prompts"] && typeof input["prompts"] === "object") {
          base["prompts_map"] = input["prompts"];
        }
        if (input["metadata"] && typeof input["metadata"] === "object") {
          base["_lumiagent_meta"] = input["metadata"];
        }
        const mgr = st.getPresetManager?.("openai");
        await mgr?.savePreset?.(name, base, { skipUpdate: true });
        presetRevisions.set(name, 1);
        st.saveSettingsDebounced?.();
        return buildPresetDto(name, base, st);
      },
      async update(id: string, input: Record<string, unknown>) {
        const st = getStContext();
        const currentRev = presetRevisions.get(id) ?? 1;
        if (typeof input["expected_cache_revision"] === "number" && input["expected_cache_revision"] !== currentRev) {
          throw new Error(`Preset ${id} was modified concurrently (expected rev ${input["expected_cache_revision"]}, current ${currentRev}).`);
        }
        const { oai, isActive } = getPresetRawSettings(st, id);
        const nextOai = { ...oai };
        if (typeof input["engine"] === "string") {
          nextOai["chat_completion_source"] = normalizeStSource(input["engine"]);
        }
        if (input["parameters"] && typeof input["parameters"] === "object") {
          const params = input["parameters"] as Record<string, unknown>;
          for (const [k, v] of Object.entries(params)) {
            if (k !== "samplerOverrides") nextOai[k] = v;
          }
          if (params["samplerOverrides"] && typeof params["samplerOverrides"] === "object") {
            applyLumiverseSamplersToSt(nextOai, params["samplerOverrides"] as Record<string, unknown>);
          }
        }
        if (Array.isArray(input["prompt_order"])) {
          writePromptBlocksToStOai(nextOai, input["prompt_order"] as PromptBlockSnapshotDTO[]);
        }
        if (input["prompts"] && typeof input["prompts"] === "object") {
          nextOai["prompts_map"] = input["prompts"];
        }
        if (input["metadata"] && typeof input["metadata"] === "object") {
          nextOai["_lumiagent_meta"] = {
            ...(nextOai["_lumiagent_meta"] && typeof nextOai["_lumiagent_meta"] === "object"
              ? (nextOai["_lumiagent_meta"] as Record<string, unknown>)
              : {}),
            ...(input["metadata"] as Record<string, unknown>),
          };
        }
        await persistPresetOai(st, id, nextOai, isActive);
        return buildPresetDto(id, nextOai, st);
      },
      async delete(id: string) {
        const st = getStContext();
        const mgr = st.getPresetManager?.("openai");
        if (mgr?.deletePreset) {
          await mgr.deletePreset(id);
          presetRevisions.delete(id);
          return true;
        }
        return false;
      },
      categories: {
        async list(presetId: string): Promise<PromptBlockCategoryGroupDTO[]> {
          const p = await spindleObj.presets.get(presetId);
          const blocks = p?.prompt_order ?? [];
          const groups: PromptBlockCategoryGroupDTO[] = [];
          let current: PromptBlockCategoryGroupDTO = { categoryBlock: null, children: [] };
          for (const b of blocks) {
            if (b.marker === "category") {
              if (current.categoryBlock !== null || current.children.length > 0) groups.push(current);
              current = { categoryBlock: b, children: [] };
            } else {
              current.children.push(b);
            }
          }
          if (current.categoryBlock !== null || current.children.length > 0) groups.push(current);
          return groups;
        },
      },
      blocks: {
        async list(presetId: string) {
          const p = await spindleObj.presets.get(presetId);
          return p?.prompt_order ?? [];
        },
        async get(presetId: string, blockId: string) {
          const blocks = await spindleObj.presets.blocks.list(presetId);
          return blocks.find((b) => b.id === blockId) ?? null;
        },
        async create(presetId: string, input: Record<string, unknown>, opts?: { index?: number }) {
          const st = getStContext();
          const { oai, isActive } = getPresetRawSettings(st, presetId);
          const nextOai = { ...oai };
          const blocks = mapStPromptBlocks(nextOai);
          const id = typeof input["id"] === "string" && input["id"] ? input["id"] : `blk_${makeUuid().slice(0, 8)}`;
          const newBlock: PromptBlockSnapshotDTO = {
            id,
            name: String(input["name"] ?? "New Block"),
            content: String(input["content"] ?? ""),
            role: (String(input["role"] ?? "system") as PromptBlockRoleDTO),
            enabled: input["enabled"] !== false,
            position: (String(input["position"] ?? "pre_history") as PromptBlockPositionDTO),
            depth: Number(input["depth"] ?? 4),
            marker: input["marker"] === undefined ? null : (input["marker"] as string | null),
            isLocked: Boolean(input["isLocked"]),
            color: typeof input["color"] === "string" ? input["color"] : null,
            injectionTrigger: Array.isArray(input["injectionTrigger"]) ? (input["injectionTrigger"] as string[]) : [],
            group: typeof input["group"] === "string" ? input["group"] : null,
          };
          const idx = typeof opts?.index === "number"
            ? Math.max(0, Math.min(blocks.length, opts.index))
            : blocks.length;
          blocks.splice(idx, 0, newBlock);
          writePromptBlocksToStOai(nextOai, blocks);
          await persistPresetOai(st, presetId, nextOai, isActive);
          return newBlock;
        },
        async update(presetId: string, blockId: string, input: Record<string, unknown>) {
          const st = getStContext();
          const { oai, isActive } = getPresetRawSettings(st, presetId);
          const nextOai = { ...oai };
          const blocks = mapStPromptBlocks(nextOai);
          const idx = blocks.findIndex((b) => b.id === blockId);
          if (idx < 0) throw new Error(`Preset block not found: ${presetId}:${blockId}`);
          const prev = blocks[idx]!;
          const updated: PromptBlockSnapshotDTO = {
            ...prev,
            ...(typeof input["name"] === "string" ? { name: input["name"] } : {}),
            ...(typeof input["content"] === "string" ? { content: input["content"] } : {}),
            ...(typeof input["role"] === "string" ? { role: input["role"] as PromptBlockRoleDTO } : {}),
            ...(typeof input["enabled"] === "boolean" ? { enabled: input["enabled"] } : {}),
            ...(typeof input["position"] === "string" ? { position: input["position"] as PromptBlockPositionDTO } : {}),
            ...(typeof input["depth"] === "number" ? { depth: input["depth"] } : {}),
            ...(input["marker"] !== undefined ? { marker: input["marker"] as string | null } : {}),
            ...(typeof input["isLocked"] === "boolean" ? { isLocked: input["isLocked"] } : {}),
            ...(input["color"] !== undefined ? { color: input["color"] as string | null } : {}),
            ...(Array.isArray(input["injectionTrigger"]) ? { injectionTrigger: input["injectionTrigger"] as string[] } : {}),
            ...(input["group"] !== undefined ? { group: input["group"] as string | null } : {}),
          };
          blocks[idx] = updated;
          writePromptBlocksToStOai(nextOai, blocks);
          await persistPresetOai(st, presetId, nextOai, isActive);
          return updated;
        },
        async delete(presetId: string, blockId: string) {
          const st = getStContext();
          const { oai, isActive } = getPresetRawSettings(st, presetId);
          const nextOai = { ...oai };
          const blocks = mapStPromptBlocks(nextOai);
          const filtered = blocks.filter((b) => b.id !== blockId);
          if (filtered.length === blocks.length) return false;
          writePromptBlocksToStOai(nextOai, filtered);
          await persistPresetOai(st, presetId, nextOai, isActive);
          return true;
        },
      },
    },
    databanks: {
      async list() { return { data: [], total: 0 }; },
      async get() { return null; },
      async create(input: Record<string, unknown>) { return { id: makeUuid(), ...input }; },
      async update(id: string, input: Record<string, unknown>) { return { id, ...input }; },
      async delete() { return false; },
      documents: {
        async list() { return { data: [], total: 0 }; },
        async get() { return null; },
        async getContents() { return null; },
        async create(_id: string, input: Record<string, unknown>) { return { id: makeUuid(), ...input }; },
        async update(id: string, input: Record<string, unknown>) { return { id, ...input }; },
        async delete() { return false; },
        async reprocess() { return { ok: true }; },
      },
    },
    memories: {
      entities: {
        async list() { return { data: [], total: 0 }; },
        async get() { return null; },
        async findByName() { return null; },
        async upsert(input: Record<string, unknown>) { return { id: makeUuid(), ...input }; },
        async updateStatus() { return { ok: true }; },
        async addFacts() { return { ok: true }; },
        async getFacts() { return []; },
      },
      relations: { async forEntity() { return []; } },
      vaults: {
        async list() { return { data: [], total: 0 }; },
        async get() { return null; },
        async create(input: Record<string, unknown>) { return { id: makeUuid(), ...input }; },
        async rename() { return { ok: true }; },
        async delete() { return true; },
        async getChunks() { return []; },
      },
      links: {
        async list() { return []; },
        async attach() { return { ok: true }; },
        async remove() { return true; },
        async toggle() { return { ok: true }; },
      },
      consolidations: { async latestArc() { return null; } },
      cortex: { async getConfig() { return {}; }, async invalidateCache() {} },
      stats: { async ingestionStatus() { return { pending: 0 }; }, async usage() { return { entities: 0, facts: 0 }; } },
    },
    global_addons: {
      async list() { return { data: [], total: 0 }; },
      async get() { return null; },
      async update(id: string, input: Record<string, unknown>) { return { id, ...input }; },
    },
    variables: {
      chat: varBag("chat"),
      global: varBag("global"),
      local: {
        async has(chatId: string, key: string) { return localVars.get(chatId)?.has(key) ?? false; },
        async get(chatId: string, key: string) { return localVars.get(chatId)?.get(key) ?? null; },
        async set(chatId: string, key: string, value: string) {
          let m = localVars.get(chatId);
          if (!m) { m = new Map(); localVars.set(chatId, m); }
          m.set(key, value);
        },
        async delete(chatId: string, key: string) { localVars.get(chatId)?.delete(key); },
        async list(chatId: string) {
          const m = localVars.get(chatId);
          return m ? Object.fromEntries(m.entries()) : {};
        },
      },
    },
    macros: {
      async resolve(template: string) {
        const st = getStContext();
        const text = st.substituteParams ? st.substituteParams(template) : template;
        return { text, diagnostics: [] };
      },
    },
    tokens: {
      async countText(text: string) {
        const st = getStContext();
        const tokens = st.getTokenCountAsync
          ? await st.getTokenCountAsync(text)
          : st.getTokenCount
            ? st.getTokenCount(text)
            : estimateTokens(text);
        return { tokens };
      },
      async countChat(chatId: string) {
        const msgs = await spindleObj.chat.getMessages(chatId);
        const combined = msgs.map((m) => m.content ?? "").join("\n");
        const { tokens } = await spindleObj.tokens.countText(combined);
        return { tokens, breakdown: [] };
      },
    },
    connections: {
      async list() {
        const st = getStContext();
        const oai = st.chatCompletionSettings ?? {};
        const rawSource = st.mainApi && st.mainApi !== "openai"
          ? st.mainApi
          : String(oai["chat_completion_source"] ?? "openai");
        const normSource = normalizeStSource(rawSource);
        const model = resolveModelForSource(oai, normSource);
        const list: ConnectionProfileDTO[] = [
          {
            id: "__st_active__",
            name: `SillyTavern Active (${rawSource}: ${model})`,
            provider: toCanonicalProvider(normSource),
            api_url: String(oai["custom_url"] ?? oai["reverse_proxy"] ?? ""),
            model,
            preset_id: st.getPresetManager?.("openai")?.getSelectedPresetName?.() ?? null,
            is_default: true,
            has_api_key: true,
            metadata: { st_source: normSource, raw_source: rawSource },
            reasoning_bindings: null,
            created_at: Date.now(),
            updated_at: Date.now(),
          },
        ];
        const profiles = st.extensionSettings?.connectionManager?.profiles ?? [];
        for (const p of profiles) {
          const rawApi = p.api ?? "openai";
          const mappedApi = normalizeStSource(rawApi);
          list.push({
            id: `cm:${p.id}`,
            name: `${p.name} (${rawApi}: ${p.model ?? "default"})`,
            provider: toCanonicalProvider(mappedApi),
            api_url: String(p["custom-url"] ?? p["proxy-preset"] ?? ""),
            model: p.model ?? resolveModelForSource(oai, mappedApi),
            preset_id: p.preset ?? null,
            is_default: false,
            has_api_key: Boolean(p["secret-id"] ?? true),
            metadata: { st_source: mappedApi, raw_source: rawApi },
            reasoning_bindings: null,
            created_at: Date.now(),
            updated_at: Date.now(),
          });
        }
        return list;
      },
      async get(id: string) {
        const all = await spindleObj.connections.list();
        return all.find((c) => c.id === id) ?? null;
      },
    },
    generate: {
      quietStream(req: Record<string, unknown>) {
        return runSillyTavernStream(req);
      },
      async dryRun(req: { chatId: string }) {
        const { tokens } = await spindleObj.tokens.countChat(req.chatId);
        return { messages: [], tokenCount: { total: tokens, breakdown: [] } };
      },
    },
    imageGen: {
      async listConnections(): Promise<ImageGenConnectionDTO[]> {
        const st = getStContext();
        const sd = st.extensionSettings?.sd;
        if (!sd || typeof sd !== "object") return [];
        return [
          {
            id: "st_sd",
            name: `SillyTavern SD (${sd.source ?? "configured"})`,
            provider: String(sd.source ?? "st_sd"),
            api_url: "",
            model: String(sd.model ?? "default"),
            is_default: true,
            has_api_key: true,
            default_parameters: {
              steps: sd.steps ?? 20,
              cfg_scale: sd.cfg_scale ?? 7,
              width: sd.width ?? 512,
              height: sd.height ?? 512,
            },
            metadata: {},
            created_at: Date.now(),
            updated_at: Date.now(),
          },
        ];
      },
      async getProviders(): Promise<ImageGenProviderDTO[]> {
        const st = getStContext();
        const sd = st.extensionSettings?.sd;
        if (!sd || typeof sd !== "object") return [];
        const src = String(sd.source ?? "st_sd");
        return [
          {
            id: src,
            name: `SillyTavern SD (${src})`,
            capabilities: {
              apiKeyRequired: false,
              modelListStyle: "dynamic",
              defaultUrl: "",
              parameters: {
                width: { type: "integer", default: sd.width ?? 512, min: 64, max: 2048, description: "Image width in pixels" },
                height: { type: "integer", default: sd.height ?? 512, min: 64, max: 2048, description: "Image height in pixels" },
                steps: { type: "integer", default: sd.steps ?? 20, min: 1, max: 150, description: "Sampling steps" },
                cfg_scale: { type: "number", default: sd.cfg_scale ?? 7, min: 1, max: 30, description: "CFG guidance scale" },
              },
            },
          },
        ];
      },
      async getModels() {
        const st = getStContext();
        const sd = st.extensionSettings?.sd ?? {};
        const source = String(sd.source ?? "auto");
        try {
          const res = await fetch(`api/sd/models`, {
            method: "POST",
            headers: sanitizeJsonHeaders(st),
            body: JSON.stringify({ source }),
          });
          if (!res.ok) return sd.model ? [{ id: String(sd.model), label: String(sd.model) }] : [];
          const list = (await res.json()) as Array<{ value?: string; text?: string } | string>;
          return list.map((item) =>
            typeof item === "string"
              ? { id: item, label: item }
              : { id: String(item.value ?? item.text ?? ""), label: String(item.text ?? item.value ?? "") },
          );
        } catch {
          return sd.model ? [{ id: String(sd.model), label: String(sd.model) }] : [];
        }
      },
      async generate(req: {
        prompt: string;
        negativePrompt?: string;
        model?: string;
        parameters?: Record<string, unknown>;
        owner_character_id?: string;
        owner_chat_id?: string;
        includeDataUrl?: boolean;
      }): Promise<ImageGenResultDTO> {
        const st = getStContext();
        const sd = st.extensionSettings?.sd ?? {};
        const params = req.parameters ?? {};
        const payload = {
          prompt: [sd.prompt_prefix, req.prompt].filter(Boolean).join(", "),
          negative_prompt: [sd.negative_prefix, req.negativePrompt].filter(Boolean).join(", "),
          sampler_name: params["sampler"] ?? sd.sampler ?? "Euler a",
          scheduler: params["scheduler"] ?? sd.scheduler ?? "normal",
          steps: Number(params["steps"] ?? sd.steps ?? 20),
          cfg_scale: Number(params["cfg_scale"] ?? sd.cfg_scale ?? 7),
          width: Number(params["width"] ?? sd.width ?? 512),
          height: Number(params["height"] ?? sd.height ?? 512),
          model: req.model ?? sd.model ?? "",
          source: sd.source ?? "auto",
        };
        const res = await fetch("api/sd/generate", {
          method: "POST",
          headers: sanitizeJsonHeaders(st),
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => res.statusText);
          throw new Error(`SillyTavern SD backend error (${res.status}): ${errText}`);
        }
        const json = (await res.json()) as { data?: string; format?: string; image?: string };
        const base64Raw = json.data ?? json.image ?? "";
        if (!base64Raw) throw new Error("SillyTavern SD backend returned no image data.");
        const format = json.format || "png";
        const mime = `image/${format === "jpg" ? "jpeg" : format}`;
        const cleanB64 = base64Raw.includes(",") ? base64Raw.split(",")[1]! : base64Raw;
        const dataUrl = `data:${mime};base64,${cleanB64}`;
        const bytes = base64ToBytes(cleanB64);
        const imageId = `img_${makeUuid()}`;
        const dto: ImageDTO = {
          id: imageId,
          original_filename: `${imageId}.${format}`,
          mime_type: mime,
          width: payload.width,
          height: payload.height,
          has_thumbnail: false,
          url: dataUrl,
          specificity: "full",
          owner_extension_identifier: spindleManifest.identifier,
          owner_character_id: req.owner_character_id ?? null,
          owner_chat_id: req.owner_chat_id ?? null,
          created_at: Date.now(),
        };
        cacheImage({ dto, bytes, dataUrl });
        return {
          imageDataUrl: req.includeDataUrl === false ? "" : dataUrl,
          model: String(payload.model || "sd"),
          provider: String(sd.source ?? "st_sd"),
          imageId,
          imageUrl: dataUrl,
        };
      },
    },
    images: {
      async list(opts?: { characterId?: string; chatId?: string; limit?: number; offset?: number }) {
        const all = [...imageStore.values()]
          .map((r) => r.dto)
          .filter((d) => (!opts?.characterId || d.owner_character_id === opts.characterId)
            && (!opts?.chatId || d.owner_chat_id === opts.chatId));
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 100;
        return { data: all.slice(offset, offset + limit), total: all.length };
      },
      async get(id: string) {
        return imageStore.get(id)?.dto ?? null;
      },
      async readBinary(id: string) {
        const hit = imageStore.get(id);
        if (!hit) throw new Error(`Image not found: ${id}`);
        return hit.bytes;
      },
      async upload(input: { data: Uint8Array; filename?: string; mime_type?: string; owner_character_id?: string; owner_chat_id?: string }) {
        const id = `img_${makeUuid()}`;
        const mime = input.mime_type || "image/png";
        const dataUrl = `data:${mime};base64,${bytesToBase64(input.data)}`;
        const dto: ImageDTO = {
          id,
          original_filename: input.filename || `${id}.png`,
          mime_type: mime,
          width: null,
          height: null,
          has_thumbnail: false,
          url: dataUrl,
          specificity: "full",
          owner_extension_identifier: spindleManifest.identifier,
          owner_character_id: input.owner_character_id ?? null,
          owner_chat_id: input.owner_chat_id ?? null,
          created_at: Date.now(),
        };
        cacheImage({ dto, bytes: new Uint8Array(input.data), dataUrl });
        return dto;
      },
    },
    mcp: {
      servers: {
        async list() { return []; },
        async get() { return null; },
        async create() { throw new Error("MCP servers are unavailable in SillyTavern browser mode."); },
        async connect() { throw new Error("MCP servers are unavailable in SillyTavern browser mode."); },
        async status() { return { connected: false }; },
      },
      tools: {
        async list() { return []; },
        async call() { throw new Error("MCP servers are unavailable in SillyTavern browser mode."); },
      },
    },
    webSearch: {
      async getSettings() { return { enabled: false }; },
      async query() { throw new Error("Web search is unavailable in SillyTavern browser mode."); },
    },
    theme: {
      async getCurrent() { return { name: "SillyTavern Active Theme", variables: {} }; },
      async apply() {},
      async applyPalettes() {},
      async clear() {},
      async extractColors() { return { dominant: [], palette: [] }; },
      authoring: { async getState() { return { revision: 1 }; } },
      references: { async search() { return { items: [], total: 0 }; } },
    },
    ui: {
      async getDrawerTab() { return { active: true }; },
      async getSettingsTab() { return null; },
      async openDrawerTab() {},
      async openSettings() {},
    },
    users: {
      async getRoles() { return ["owner"]; },
      async isVisible() { return true; },
    },
    push: {
      async getStatus() { return { supported: false, subscribed: false }; },
      async send() {},
    },
    council: {
      async getSettings() { return { enabled: false }; },
      async getMembers() { return []; },
      async getAvailableLumiaItems() { return []; },
    },
    dlc: { async getCatalog() { return { packs: [] }; } },
    cors: {
      async fetch(url: string, init?: RequestInit) { return fetch(url, init); },
    },
    files: {
      async create(opts: { fileName: string; size: number }) {
        const fileId = `file_${makeUuid()}`;
        stagedFiles.set(fileId, { fileName: opts.fileName, size: opts.size, bytes: new Uint8Array(opts.size), finished: false });
        return { fileId, fileName: opts.fileName, size: opts.size };
      },
      async writeChunk(fileId: string, offset: number, chunk: Uint8Array) {
        const entry = stagedFiles.get(fileId);
        if (!entry) throw new Error(`File not found: ${fileId}`);
        entry.bytes.set(chunk, offset);
      },
      async finish(fileId: string) {
        const entry = stagedFiles.get(fileId);
        if (!entry) throw new Error(`File not found: ${fileId}`);
        entry.finished = true;
        const blob = new Blob([entry.bytes as unknown as BlobPart], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        downloadUrls.set(fileId, { fileName: entry.fileName, url });
        return { fileId, fileName: entry.fileName, size: entry.size };
      },
      async readChunk(source: { uploadId?: string; fileId?: string }, offset: number) {
        const maxChunk = 256 * 1024;
        if (source.uploadId) {
          const up = stagedUploads.get(source.uploadId);
          if (!up) throw new Error(`Upload not found: ${source.uploadId}`);
          const slice = up.bytes.subarray(offset, offset + maxChunk);
          return { data: slice, eof: offset + slice.length >= up.bytes.length };
        }
        if (source.fileId) {
          const f = stagedFiles.get(source.fileId);
          if (!f) throw new Error(`File not found: ${source.fileId}`);
          const slice = f.bytes.subarray(offset, offset + maxChunk);
          return { data: slice, eof: offset + slice.length >= f.bytes.length };
        }
        return { data: new Uint8Array(0), eof: true };
      },
      async delete(fileId: string) {
        stagedFiles.delete(fileId);
        revokeDownloadUrl(fileId);
      },
    },
    archives: {
      async create(entries: Array<{ name: string; source: { fileId: string } }>, opts: { fileName: string }) {
        const { buildZip } = await import("../state/zip");
        const zipEntries = entries.map((e) => {
          const f = stagedFiles.get(e.source.fileId);
          return { path: e.name, bytes: f ? f.bytes : new Uint8Array(0) };
        });
        const zipBytes = buildZip(zipEntries);
        const fileId = `zip_${makeUuid()}`;
        const url = URL.createObjectURL(new Blob([zipBytes as unknown as BlobPart], { type: "application/zip" }));
        downloadUrls.set(fileId, { fileName: opts.fileName, url });
        return { fileId, fileName: opts.fileName, size: zipBytes.byteLength };
      },
    },
    uploads: {
      async delete(uploadId: string) {
        stagedUploads.delete(uploadId);
      },
    },
  };

  return {
    spindle: spindleObj as unknown as SpindleAPI,
    async hydrateStorage() {
      const db = await getDb();
      if (!db) return;
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, "readonly");
          const store = tx.objectStore(IDB_STORE);
          const req = store.openCursor();
          req.onsuccess = () => {
            const cursor = req.result;
            if (!cursor) {
              resolve();
              return;
            }
            const key = String(cursor.key);
            const val = cursor.value as StoredNode;
            if (val && typeof val === "object" && (val.kind === "file" || val.kind === "dir")) {
              storage.set(key, val);
            }
            cursor.continue();
          };
          req.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    },
    registerFrontendReceiver(fn: (msg: unknown) => void) {
      frontendReceivers.add(fn);
      return () => {
        frontendReceivers.delete(fn);
      };
    },
    async dispatchFrontendMessage(msg: unknown, frontendSessionId?: string) {
      if (!frontendMessageHandler) return;
      await frontendMessageHandler(msg, "local", frontendSessionId);
    },
    async stageDirectUpload(file: File, onProgress?: (fraction: number) => void) {
      onProgress?.(0.2);
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const uploadId = makeUuid();
      stagedUploads.set(uploadId, { name: file.name, bytes });
      onProgress?.(1);
      return uploadId;
    },
    getStagedDownloadUrl(fileId: string) {
      return downloadUrls.get(fileId) ?? null;
    },
    async exportBackupJson() {
      const nodes: Array<{ path: string; kind: "file" | "dir"; encoding: "utf8" | "base64"; data: string; mtimeMs: number }> = [];
      for (const [path, val] of storage) {
        if (typeof val.data === "string") {
          nodes.push({ path, kind: val.kind, encoding: "utf8", data: val.data, mtimeMs: val.mtimeMs });
        } else {
          nodes.push({ path, kind: val.kind, encoding: "base64", data: bytesToBase64(val.data), mtimeMs: val.mtimeMs });
        }
      }
      let extensionConfig: Record<string, unknown> = {};
      try {
        const st = getStContext();
        extensionConfig = (st.extensionSettings?.["lumiagent"] as Record<string, unknown> | undefined) ?? {};
      } catch {
        extensionConfig = {};
      }
      const localPrefs: Record<string, string> = {};
      if (typeof localStorage !== "undefined") {
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith("lumiagent.")) {
              const v = localStorage.getItem(k);
              if (v !== null) localPrefs[k] = v;
            }
          }
        } catch {
          /* ignore restricted storage */
        }
      }
      return JSON.stringify({
        format: "lumiagent-st-backup-v1",
        exportedAt: new Date().toISOString(),
        extensionConfig,
        localPrefs,
        nodes,
      });
    },
    async importBackupJson(rawJson: string) {
      const parsed = JSON.parse(rawJson) as {
        format?: string;
        extensionConfig?: Record<string, unknown>;
        localPrefs?: Record<string, string>;
        nodes?: Array<{ path: string; kind: "file" | "dir"; encoding: "utf8" | "base64"; data: string; mtimeMs?: number }>;
      };
      if (parsed.format !== "lumiagent-st-backup-v1" || !Array.isArray(parsed.nodes)) {
        throw new Error("Invalid LumiAgent backup format.");
      }
      storage.clear();
      const db = await getDb();
      if (db) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(IDB_STORE, "readwrite");
            tx.objectStore(IDB_STORE).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      }
      let count = 0;
      for (const item of parsed.nodes) {
        const norm = normPath(item.path);
        const node: StoredNode = {
          kind: item.kind === "dir" ? "dir" : "file",
          data: item.encoding === "base64" ? base64ToBytes(item.data) : item.data,
          mtimeMs: Number(item.mtimeMs ?? Date.now()),
        };
        storage.set(norm, node);
        await idbPut(norm, node);
        count++;
      }
      if (parsed.extensionConfig && typeof parsed.extensionConfig === "object") {
        try {
          const st = getStContext();
          st.extensionSettings ??= {};
          st.extensionSettings["lumiagent"] = { ...parsed.extensionConfig };
          st.saveSettingsDebounced?.();
        } catch {
          /* ignore if ST context not ready */
        }
      }
      if (parsed.localPrefs && typeof localStorage !== "undefined") {
        try {
          for (const [k, v] of Object.entries(parsed.localPrefs)) {
            if (k.startsWith("lumiagent.")) localStorage.setItem(k, String(v));
          }
        } catch {
          /* ignore restricted storage */
        }
      }
      return { nodes: count };
    },
  };
}

export { base64ToBytes, bytesToBase64 };
