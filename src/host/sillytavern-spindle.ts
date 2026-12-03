import type {
  CharacterDTO,
  ChatDTO,
  ChatMessageDTO,
  ConnectionProfileDTO,
  PersonaDTO,
  RegexScriptDTO,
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
}

interface StoredNode {
  kind: "file" | "dir";
  data: Uint8Array | string;
  mtimeMs: number;
}

const IDB_NAME = "lumiagent_st_storage_v1";
const IDB_STORE = "nodes";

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

function stWorldBookNames(st: STContext): string[] {
  const raw = st.worldNames ?? st.world_names ?? [];
  const seen = new Set<string>(raw);
  for (const c of st.characters ?? []) {
    const w = c.data?.extensions?.world;
    if (typeof w === "string" && w.trim()) seen.add(w.trim());
  }
  return [...seen].filter(Boolean);
}

const ST_POSITION_TO_LV: Record<number, string> = {
  0: "before_char",
  1: "after_char",
  2: "an_top",
  3: "an_bottom",
  4: "at_depth",
  5: "before_examples",
  6: "after_examples",
};

const LV_POSITION_TO_ST: Record<string, number> = {
  before_char: 0,
  after_char: 1,
  an_top: 2,
  an_bottom: 3,
  at_depth: 4,
  before_examples: 5,
  after_examples: 6,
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
  return {
    id: `${wbId}::${uid}`,
    world_book_id: wbId,
    keys: Array.isArray(e.key) ? e.key : [],
    secondary_keys: Array.isArray(e.keysecondary) ? e.keysecondary : [],
    content: e.content ?? "",
    comment: e.comment ?? "",
    enabled: !e.disable,
    insertion_order: Number(e.order ?? 100),
    position: ST_POSITION_TO_LV[Number(e.position ?? 0)] ?? "before_char",
    selective: Boolean(e.selective),
    constant: Boolean(e.constant),
    case_sensitive: Boolean(e.caseSensitive),
    depth: Number(e.depth ?? 4),
    priority: Number(e.order ?? 100),
  } as unknown as WorldBookEntryDTO;
}

function mapStRegex(r: STRegexScript, scope: "global" | "character", scopeId?: string): RegexScriptDTO {
  return {
    id: r.id,
    name: r.scriptName,
    find_regex: r.findRegex,
    replace_string: r.replaceString,
    trim_strings: Array.isArray(r.trimStrings) ? r.trimStrings : [],
    placement: Array.isArray(r.placement) ? r.placement : [2],
    disabled: Boolean(r.disabled),
    markdown_only: Boolean(r.markdownOnly),
    prompt_only: Boolean(r.promptOnly),
    run_on_edit: Boolean(r.runOnEdit),
    substitute_regex: Number(r.substituteRegex ?? 0),
    scope,
    ...(scopeId ? { scope_id: scopeId } : {}),
  } as unknown as RegexScriptDTO;
}

function mapStMessages(msgs: readonly STChatMessage[]): ChatMessageDTO[] {
  return msgs.map((m, idx) => {
    const role = m.is_user ? "user" : m.is_system ? "system" : "assistant";
    return {
      id: `msg_${idx}`,
      role,
      name: m.name,
      content: m.mes ?? "",
      swipes: Array.isArray(m.swipes) ? m.swipes : [],
      swipe_id: Number(m.swipe_id ?? 0),
      is_user: Boolean(m.is_user),
      is_hidden: Boolean(m.is_system),
      created_at: Date.now(),
      ...(m.extra?.reasoning ? { reasoning: m.extra.reasoning } : {}),
    } as unknown as ChatMessageDTO;
  });
}

function resolveModelForSource(settings: Record<string, unknown>, source: string): string {
  const sourceModelKey: Record<string, string> = {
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
  };
  const key = sourceModelKey[source];
  if (key && typeof settings[key] === "string" && settings[key]) {
    return settings[key] as string;
  }
  return String(settings["custom_model"] ?? settings["openai_model"] ?? "default");
}

function convertMessagesForChatCompletion(
  messages: ReadonlyArray<{
    role: string;
    content: unknown;
    tool_calls?: Array<{ id: string; name: string; arguments: string }>;
    tool_call_id?: string;
    name?: string;
  }>,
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

  const eventListeners = new Map<string, Set<(payload: unknown, userId?: string) => void>>();
  const frontendReceivers = new Set<(msg: unknown) => void>();
  let frontendMessageHandler: ((msg: unknown, userId: string, frontendSessionId?: string) => void | Promise<void>) | null = null;
  const rpcHandlers = new Map<string, (req: unknown, userId?: string) => unknown>();
  const registeredMacros = new Map<string, { handler?: (ctx: unknown) => Promise<string> | string }>();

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

  async function* runSillyTavernStream(req: Record<string, unknown>): AsyncGenerator<StreamChunkDTO> {
    const st = getStContext();
    const signal = req["signal"] as AbortSignal | undefined;
    const connectionId = typeof req["connection_id"] === "string" ? req["connection_id"] : "__st_active__";
    const messages = (req["messages"] ?? []) as Array<{
      role: string;
      content: unknown;
      tool_calls?: Array<{ id: string; name: string; arguments: string }>;
      tool_call_id?: string;
      name?: string;
    }>;
    const tools = (req["tools"] ?? []) as Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
    const params = (req["parameters"] ?? {}) as Record<string, unknown>;

    const oai = { ...(st.chatCompletionSettings ?? {}) };
    let cmProfileId: string | null = null;
    let cmSecretId: string | undefined;
    if (connectionId.startsWith("cm:")) {
      cmProfileId = connectionId.slice(3);
      const profile = st.extensionSettings?.connectionManager?.profiles?.find((p) => p.id === cmProfileId);
      if (profile) {
        if (profile.api) oai["chat_completion_source"] = profile.api;
        if (profile.model) oai["custom_model"] = profile.model;
        if (profile["custom-url"]) oai["custom_url"] = profile["custom-url"];
        if (profile["proxy-preset"]) oai["reverse_proxy"] = profile["proxy-preset"];
        if (profile["secret-id"]) cmSecretId = profile["secret-id"];
      }
    }

    // ConnectionManagerRequestService omits tool_calls in its normalized stream, so reserve it for tool-free turns.
    if (cmProfileId && tools.length === 0 && st.ConnectionManagerRequestService?.sendRequest) {
      const maxTokens = Number(params["max_tokens"] ?? oai["openai_max_tokens"] ?? 4096);
      const formatted = convertMessagesForChatCompletion(messages);
      try {
        const result = await st.ConnectionManagerRequestService.sendRequest(
          cmProfileId,
          formatted,
          maxTokens,
          { stream: true, extractData: false, signal },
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
              yield { type: "token", token: text } as StreamChunkDTO;
            }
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
        if (result && typeof result === "object" && typeof (result as { content?: unknown }).content === "string") {
          const content = (result as { content: string }).content;
          if (content) yield { type: "token", token: content } as StreamChunkDTO;
          yield {
            type: "done",
            content,
            finish_reason: "stop",
            tool_calls: [],
            usage: { prompt_tokens: 0, completion_tokens: estimateTokens(content), total_tokens: estimateTokens(content) },
          } as unknown as StreamChunkDTO;
          return;
        }
      } catch {
        // Fall through to SillyTavern chat-completions endpoint
      }
    }

    const source = String(oai["chat_completion_source"] ?? "openai");
    const model = resolveModelForSource(oai, source);
    const body: Record<string, unknown> = {
      chat_completion_source: source,
      model,
      messages: convertMessagesForChatCompletion(messages),
      stream: true,
      temperature: Number(params["temperature"] ?? oai["temp_openai"] ?? 0.8),
      max_tokens: Number(params["max_tokens"] ?? oai["openai_max_tokens"] ?? 4096),
    };
    if (typeof oai["top_p_openai"] === "number") body["top_p"] = oai["top_p_openai"];
    if (typeof oai["custom_url"] === "string" && oai["custom_url"]) body["custom_url"] = oai["custom_url"];
    if (typeof oai["reverse_proxy"] === "string" && oai["reverse_proxy"]) body["reverse_proxy"] = oai["reverse_proxy"];
    if (typeof oai["proxy_password"] === "string" && oai["proxy_password"]) body["proxy_password"] = oai["proxy_password"];
    if (cmSecretId) body["secret_id"] = cmSecretId;
    if (typeof oai["use_makersuite_sysprompt"] === "boolean") body["use_makersuite_sysprompt"] = oai["use_makersuite_sysprompt"];
    if (typeof oai["claude_use_sysprompt"] === "boolean") body["claude_use_sysprompt"] = oai["claude_use_sysprompt"];
    if (typeof oai["custom_include_headers"] === "string" && oai["custom_include_headers"]) body["custom_include_headers"] = oai["custom_include_headers"];
    if (typeof oai["custom_include_body"] === "string" && oai["custom_include_body"]) body["custom_include_body"] = oai["custom_include_body"];
    if (typeof oai["custom_exclude_body"] === "string" && oai["custom_exclude_body"]) body["custom_exclude_body"] = oai["custom_exclude_body"];
    if (typeof oai["vertexai_region"] === "string" && oai["vertexai_region"]) body["vertexai_region"] = oai["vertexai_region"];
    if (typeof oai["vertexai_express_mode"] === "boolean") body["vertexai_express_mode"] = oai["vertexai_express_mode"];
    if (tools.length > 0) {
      body["tools"] = tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description.slice(0, 1024),
          parameters: t.parameters,
        },
      }));
    }

    if (!cmProfileId && st.mainApi && st.mainApi !== "openai" && st.generateRaw) {
      const sysParts: string[] = [];
      const promptParts: string[] = [];
      for (const m of messages) {
        const text = typeof m.content === "string" ? m.content : JSON.stringify(m.content);
        if (m.role === "system") sysParts.push(text);
        else promptParts.push(`${m.role.toUpperCase()}: ${text}`);
      }
      const text = await st.generateRaw({
        systemPrompt: sysParts.join("\n\n"),
        prompt: promptParts.join("\n\n"),
      });
      yield { type: "token", token: text } as StreamChunkDTO;
      yield {
        type: "done",
        content: text,
        finish_reason: "stop",
        tool_calls: [],
        usage: { prompt_tokens: 0, completion_tokens: estimateTokens(text), total_tokens: estimateTokens(text) },
      } as unknown as StreamChunkDTO;
      return;
    }

    const res = await fetch("api/backends/chat-completions/generate", {
      method: "POST",
      headers: sanitizeJsonHeaders(st),
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`SillyTavern backend error (${res.status}): ${errText}`);
    }

    const ctype = res.headers.get("content-type") ?? "";
    if (!ctype.includes("text/event-stream") || !res.body) {
      const json = (await res.json()) as Record<string, unknown>;
      const choice = (json["choices"] as Array<Record<string, unknown>> | undefined)?.[0];
      const msg = (choice?.["message"] as Record<string, unknown> | undefined) ?? {};
      const content = String(msg["content"] ?? json["content"] ?? "");
      const reasoning = msg["reasoning_content"] ? String(msg["reasoning_content"]) : undefined;
      const rawCalls = (msg["tool_calls"] as Array<{ id?: string; function?: { name?: string; arguments?: string }; name?: string; arguments?: unknown }> | undefined) ?? [];
      const toolCalls = rawCalls.map((tc, i) => ({
        id: tc.id ?? `call_${i}`,
        name: tc.function?.name ?? tc.name ?? "",
        arguments: tc.function?.arguments ?? (typeof tc.arguments === "string" ? tc.arguments : JSON.stringify(tc.arguments ?? {})),
      }));
      if (reasoning) yield { type: "reasoning", token: reasoning } as StreamChunkDTO;
      if (content) yield { type: "token", token: content } as StreamChunkDTO;
      const usageRaw = json["usage"] as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined;
      yield {
        type: "done",
        content,
        ...(reasoning ? { reasoning } : {}),
        finish_reason: toolCalls.length > 0 ? "tool_calls" : String(choice?.["finish_reason"] ?? "stop"),
        tool_calls: toolCalls,
        usage: {
          prompt_tokens: usageRaw?.prompt_tokens ?? 0,
          completion_tokens: usageRaw?.completion_tokens ?? estimateTokens(content),
          total_tokens: usageRaw?.total_tokens ?? estimateTokens(content),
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

          // OpenAI / SillyTavern normalized SSE format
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
              yield { type: "token", token: delta["content"] } as StreamChunkDTO;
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

          // Anthropic raw SSE delta fallback
          const deltaObj = parsed["delta"] as { type?: string; text?: string; thinking?: string; partial_json?: string; stop_reason?: string } | undefined;
          if (deltaObj) {
            if (deltaObj.type === "thinking_delta" && deltaObj.thinking) {
              fullReasoning += deltaObj.thinking;
              yield { type: "reasoning", token: deltaObj.thinking } as StreamChunkDTO;
            } else if (deltaObj.type === "text_delta" && deltaObj.text) {
              fullContent += deltaObj.text;
              yield { type: "token", token: deltaObj.text } as StreamChunkDTO;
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

          // Gemini raw SSE fallback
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
                  yield { type: "token", token: part.text } as StreamChunkDTO;
                }
              }
            }
          }
        } catch {
          /* ignore partial SSE JSON frames */
        }
      }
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
        /* */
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
          if (v.kind === "dir") continue;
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
      async getGallery() {
        return [];
      },
      async setAvatar() {
        return { ok: true };
      },
    },
    world_books: {
      async list(opts?: { limit?: number; offset?: number }) {
        const st = getStContext();
        const all = stWorldBookNames(st).map((name) => ({
          id: name,
          name,
          description: "",
          extensions: {},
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
        return {
          id,
          name: id,
          description: "",
          extensions: {},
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
        return {
          id: name,
          name,
          description: "",
          extensions: {},
          created_at: Date.now(),
          updated_at: Date.now(),
        } as unknown as WorldBookDTO;
      },
      async update(id: string, input: Record<string, unknown>) {
        return {
          id,
          name: String(input["name"] ?? id),
          description: String(input["description"] ?? ""),
          extensions: {},
          created_at: Date.now(),
          updated_at: Date.now(),
        } as unknown as WorldBookDTO;
      },
      async delete(id: string) {
        const st = getStContext();
        if (st.deleteWorldInfo) return st.deleteWorldInfo(id);
        return false;
      },
      async getActivated() {
        return [];
      },
      async getGlobal() {
        return [];
      },
      async activateGlobal() {
        return [];
      },
      async deactivateGlobal() {
        return [];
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
            key: Array.isArray(input["keys"]) ? (input["keys"] as string[]) : [],
            keysecondary: Array.isArray(input["secondary_keys"]) ? (input["secondary_keys"] as string[]) : [],
            comment: String(input["comment"] ?? ""),
            content: String(input["content"] ?? ""),
            constant: Boolean(input["constant"]),
            selective: Boolean(input["selective"]),
            order: Number(input["insertion_order"] ?? 100),
            position: LV_POSITION_TO_ST[String(input["position"] ?? "before_char")] ?? 0,
            disable: input["enabled"] === false,
            caseSensitive: Boolean(input["case_sensitive"]),
            depth: Number(input["depth"] ?? 4),
            probability: 100,
            useProbability: true,
          };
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
          if (Array.isArray(input["keys"])) existing.key = input["keys"] as string[];
          if (Array.isArray(input["secondary_keys"])) existing.keysecondary = input["secondary_keys"] as string[];
          if (typeof input["comment"] === "string") existing.comment = input["comment"];
          if (typeof input["content"] === "string") existing.content = input["content"];
          if (typeof input["constant"] === "boolean") existing.constant = input["constant"];
          if (typeof input["selective"] === "boolean") existing.selective = input["selective"];
          if (typeof input["enabled"] === "boolean") existing.disable = !input["enabled"];
          if (typeof input["insertion_order"] === "number") existing.order = input["insertion_order"];
          if (typeof input["position"] === "string") {
            const nextPos = LV_POSITION_TO_ST[input["position"]];
            if (nextPos !== undefined) existing.position = nextPos;
          }
          if (typeof input["case_sensitive"] === "boolean") existing.caseSensitive = input["case_sensitive"];
          if (typeof input["depth"] === "number") existing.depth = input["depth"];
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
        let all: RegexScriptDTO[] = [];
        if (!opts?.scope || opts.scope === "global") {
          all.push(...(st.extensionSettings?.regex ?? []).map((r) => mapStRegex(r, "global")));
        }
        if (!opts?.scope || opts.scope === "character") {
          for (const c of st.characters ?? []) {
            if (opts?.scopeId && c.avatar !== opts.scopeId) continue;
            const list = c.data?.extensions?.regex_scripts ?? [];
            all.push(...list.map((r) => mapStRegex(r, "character", c.avatar)));
          }
        }
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: all.slice(offset, offset + limit), total: all.length };
      },
      async get(id: string) {
        const { data } = await spindleObj.regex_scripts.list();
        return data.find((r) => r.id === id) ?? null;
      },
      async create(input: Record<string, unknown>) {
        const st = getStContext();
        const id = makeUuid();
        const script: STRegexScript = {
          id,
          scriptName: String(input["name"] ?? "Regex Script"),
          findRegex: String(input["find_regex"] ?? ""),
          replaceString: String(input["replace_string"] ?? ""),
          trimStrings: Array.isArray(input["trim_strings"]) ? (input["trim_strings"] as string[]) : [],
          placement: Array.isArray(input["placement"]) ? (input["placement"] as number[]) : [2],
          disabled: Boolean(input["disabled"]),
          markdownOnly: Boolean(input["markdown_only"]),
          promptOnly: Boolean(input["prompt_only"]),
          runOnEdit: Boolean(input["run_on_edit"]),
          substituteRegex: Number(input["substitute_regex"] ?? 0),
        };
        const scope = input["scope"] === "character" && typeof input["scope_id"] === "string" ? "character" : "global";
        if (scope === "character") {
          const { char } = findCharacter(String(input["scope_id"]));
          char.data ??= {};
          char.data.extensions ??= {};
          char.data.extensions.regex_scripts ??= [];
          char.data.extensions.regex_scripts.push(script);
          await mergeCharacterAttributes(st, char, { extensions: char.data.extensions });
          return mapStRegex(script, "character", char.avatar);
        }
        st.extensionSettings.regex ??= [];
        st.extensionSettings.regex.push(script);
        st.saveSettingsDebounced?.();
        return mapStRegex(script, "global");
      },
      async update(id: string, input: Record<string, unknown>) {
        const st = getStContext();
        const applyPatch = (target: STRegexScript) => {
          if (typeof input["name"] === "string") target.scriptName = input["name"];
          if (typeof input["find_regex"] === "string") target.findRegex = input["find_regex"];
          if (typeof input["replace_string"] === "string") target.replaceString = input["replace_string"];
          if (Array.isArray(input["trim_strings"])) target.trimStrings = input["trim_strings"] as string[];
          if (Array.isArray(input["placement"])) target.placement = input["placement"] as number[];
          if (typeof input["disabled"] === "boolean") target.disabled = input["disabled"];
          if (typeof input["markdown_only"] === "boolean") target.markdownOnly = input["markdown_only"];
          if (typeof input["prompt_only"] === "boolean") target.promptOnly = input["prompt_only"];
          if (typeof input["run_on_edit"] === "boolean") target.runOnEdit = input["run_on_edit"];
          if (typeof input["substitute_regex"] === "number") target.substituteRegex = input["substitute_regex"];
        };
        const gHit = st.extensionSettings?.regex?.find((r) => r.id === id);
        if (gHit) {
          applyPatch(gHit);
          st.saveSettingsDebounced?.();
          return mapStRegex(gHit, "global");
        }
        for (const c of st.characters ?? []) {
          const cHit = c.data?.extensions?.regex_scripts?.find((r) => r.id === id);
          if (cHit) {
            applyPatch(cHit);
            await mergeCharacterAttributes(st, c, { extensions: c.data?.extensions });
            return mapStRegex(cHit, "character", c.avatar);
          }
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
        return false;
      },
      async getActives() {
        const { data } = await spindleObj.regex_scripts.list();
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
            /* ignore if server chat list unavailable */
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
      async compareAndSetMetadata(_id: string, _expected: unknown, nextMeta: Record<string, unknown>) {
        const st = getStContext();
        st.chatMetadata = nextMeta;
        await st.saveMetadata?.();
        return { ok: true };
      },
      async getMemories() {
        return { chunks: [] };
      },
    },
    chat: {
      async getMessages(chatId: string) {
        const st = getStContext();
        const curId = activeChatId(st);
        if (chatId === curId || chatId === "current") {
          return mapStMessages(st.chat ?? []);
        }
        return [];
      },
      async updateMessages(chatId: string, updates: Array<{ id: string; [k: string]: unknown }>) {
        const st = getStContext();
        const curId = activeChatId(st);
        if (chatId !== curId && chatId !== "current") return [];
        for (const u of updates) {
          const idx = Number(u.id.replace(/^msg_/, ""));
          const msg = Number.isFinite(idx) ? st.chat[idx] : undefined;
          if (!msg) continue;
          if (typeof u["content"] === "string") msg.mes = u["content"];
          if (Array.isArray(u["swipes"])) msg.swipes = u["swipes"] as string[];
          if (typeof u["swipe_id"] === "number") msg.swipe_id = u["swipe_id"];
          if (typeof u["is_hidden"] === "boolean") msg.is_system = u["is_hidden"];
          st.updateMessageBlock?.(idx, msg);
        }
        await (st.saveChatConditional?.() ?? st.saveChat?.());
        return mapStMessages(st.chat ?? []);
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
        await spindleObj.chat.updateMessages(chatId, [{ id: messageId, is_hidden: hidden }]);
      },
      async setMessagesHidden(chatId: string, messageIds: string[], hidden: boolean) {
        await spindleObj.chat.updateMessages(
          chatId,
          messageIds.map((id) => ({ id, is_hidden: hidden })),
        );
      },
    },
    personas: {
      async list(opts?: { limit?: number; offset?: number }) {
        const st = getStContext();
        const map = st.powerUserSettings?.personas ?? {};
        const descs = st.powerUserSettings?.persona_descriptions ?? {};
        const all = Object.entries(map).map(([avatar, name]) => ({
          id: avatar,
          name: name || avatar,
          title: "",
          description: descs[avatar]?.description ?? "",
          is_default: st.userAvatar === avatar,
          attached_world_book_id: descs[avatar]?.lorebook ?? null,
          addon_block_ids: [],
        })) as unknown as PersonaDTO[];
        const offset = opts?.offset ?? 0;
        const limit = opts?.limit ?? 200;
        return { data: all.slice(offset, offset + limit), total: all.length };
      },
      async get(id: string) {
        const { data } = await spindleObj.personas.list();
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
          is_default: true,
          attached_world_book_id: null,
          addon_block_ids: [],
        } as unknown as PersonaDTO;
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
        st.powerUserSettings.persona_descriptions[id] = {
          description: String(input["description"] ?? ""),
        };
        st.saveSettingsDebounced?.();
        return (await spindleObj.personas.get(id))!;
      },
      async update(id: string, input: Record<string, unknown>) {
        const st = getStContext();
        st.powerUserSettings ??= {};
        st.powerUserSettings.personas ??= {};
        st.powerUserSettings.persona_descriptions ??= {};
        if (typeof input["name"] === "string") st.powerUserSettings.personas[id] = input["name"];
        const descObj = (st.powerUserSettings.persona_descriptions[id] ??= {});
        if (typeof input["description"] === "string") descObj.description = input["description"];
        if (typeof input["attached_world_book_id"] === "string") descObj.lorebook = input["attached_world_book_id"];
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
      async switchActive(id: string) {
        const st = getStContext();
        await st.setUserAvatar?.(id);
        return spindleObj.personas.get(id);
      },
      async getWorldBook() {
        return null;
      },
    },
    presets: {
      async list() {
        const st = getStContext();
        const mgr = st.getPresetManager?.("openai");
        const names = mgr?.getAllPresets?.() ?? ["Default"];
        const oai = st.chatCompletionSettings ?? {};
        const prompts = Array.isArray(oai["prompts"]) ? (oai["prompts"] as Array<Record<string, unknown>>) : [];
        const activeName = mgr?.getSelectedPresetName?.() ?? "Default";
        const data = names.map((name) => ({
          id: name,
          name,
          blocks: name === activeName
            ? prompts.map((p, idx) => ({
                id: String(p["identifier"] ?? `blk_${idx}`),
                name: String(p["name"] ?? p["identifier"] ?? `Block ${idx}`),
                role: String(p["role"] ?? "system"),
                content: String(p["content"] ?? ""),
                enabled: p["enabled"] !== false,
                position: idx,
              }))
            : [],
          parameters: name === activeName ? oai : {},
          prompts: {},
          metadata: {},
          created_at: Date.now(),
          updated_at: Date.now(),
        })) as unknown as UserPresetDTO[];
        return { data, total: data.length };
      },
      async get(id: string) {
        const { data } = await spindleObj.presets.list();
        return data.find((p) => p.id === id) ?? null;
      },
      async getActive() {
        const st = getStContext();
        const mgr = st.getPresetManager?.("openai");
        return { preset_id: mgr?.getSelectedPresetName?.() ?? "Default", source: "selected" };
      },
      async create(input: Record<string, unknown>) {
        return { id: String(input["name"] ?? "Custom"), name: String(input["name"] ?? "Custom"), blocks: [] } as unknown as UserPresetDTO;
      },
      async update(id: string, input: Record<string, unknown>) {
        return { id, ...input } as unknown as UserPresetDTO;
      },
      async delete() {
        return false;
      },
      blocks: {
        async list(presetId: string) {
          const p = (await spindleObj.presets.get(presetId)) as unknown as { blocks?: unknown[] } | null;
          const blocks = p?.blocks ?? [];
          return { data: blocks, total: blocks.length };
        },
        async get(presetId: string, blockId: string) {
          const { data } = await spindleObj.presets.blocks.list(presetId);
          return (data as Array<{ id: string }>).find((b) => b.id === blockId) ?? null;
        },
        async create() {
          throw new Error("Creating preset blocks requires using SillyTavern's prompt manager directly.");
        },
        async update() {
          throw new Error("Updating preset blocks requires using SillyTavern's prompt manager directly.");
        },
        async delete() {
          return false;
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
        const combined = msgs.map((m) => String((m as unknown as { content?: string }).content ?? "")).join("\n");
        const { tokens } = await spindleObj.tokens.countText(combined);
        return { tokens, breakdown: [] };
      },
    },
    connections: {
      async list() {
        const st = getStContext();
        const oai = st.chatCompletionSettings ?? {};
        const source = st.mainApi && st.mainApi !== "openai"
          ? st.mainApi
          : String(oai["chat_completion_source"] ?? "openai");
        const model = resolveModelForSource(oai, source);
        const list: ConnectionProfileDTO[] = [
          {
            id: "__st_active__",
            name: `SillyTavern Active (${source}: ${model})`,
            provider: source,
            model,
            is_default: true,
          } as unknown as ConnectionProfileDTO,
        ];
        const profiles = st.extensionSettings?.connectionManager?.profiles ?? [];
        for (const p of profiles) {
          list.push({
            id: `cm:${p.id}`,
            name: `${p.name} (${p.api ?? "openai"}: ${p.model ?? "default"})`,
            provider: p.api ?? "openai",
            model: p.model ?? "default",
            is_default: false,
          } as unknown as ConnectionProfileDTO);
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
      async listConnections() { return []; },
      async getProviders() { return []; },
      async getModels() { return []; },
      async generate() { throw new Error("Use SillyTavern's Image Generation extension (/sd) for image generation."); },
    },
    images: {
      async list() { return { data: [], total: 0 }; },
      async get() { return null; },
      async readBinary() { throw new Error("Image not found"); },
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
  };
}

export { base64ToBytes, bytesToBase64 };
