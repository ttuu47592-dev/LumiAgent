import type {
  CharacterDTO,
  CharacterUpdateDTO,
  ChatGetMessageDTO,
  SpindleAPI,
  WorldBookDTO,
  WorldBookEntryCreateDTO,
  WorldBookEntryDTO,
  WorldBookEntryUpdateDTO,
} from "lumiverse-spindle-types";
import type {
  EditLogEntry,
  EditRecord,
  LlmMessage,
  ProposedChange,
  ProposedChangePayload,
  ProposedCharacterFieldName,
  ProposedWorldBookEntryDraft,
  ScopeRef,
} from "../types";
import { characterScope } from "../types";
import type { AgentSettings } from "../state/settings";
import { encodeScalar, newEditEntry } from "../state/edit-log";
import { appendEntries } from "../state/ledger";
import { updateChatMetadataKey } from "../state/chat-global-vars";
import { runLlmStream } from "./llm";
import { wbLabel, coerceKeyList } from "./tools/_surfaces";

function makeProposalId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === "function") return `prop_${c.randomUUID()}`;
  return `prop_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

const CHARACTER_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "description",
  "personality",
  "scenario",
  "first_mes",
  "mes_example",
  "system_prompt",
  "post_history_instructions",
  "creator_notes",
  "creator",
  "character_version",
  "tags",
  "world_book_ids",
]);

function normText(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function asStringArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === "string") return coerceKeyList(v);
  return [];
}

function asBool(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") {
    const t = v.trim().toLowerCase();
    if (t === "true") return true;
    if (t === "false") return false;
  }
  return undefined;
}

function asNum(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return undefined;
}

function normalizeEntryDraft(raw: unknown): ProposedWorldBookEntryDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const content = typeof r["content"] === "string" ? r["content"] : "";
  const comment = typeof r["comment"] === "string"
    ? r["comment"]
    : typeof r["title"] === "string"
      ? r["title"]
      : typeof r["name"] === "string"
        ? r["name"]
        : undefined;
  const key = asStringArray(r["key"] ?? r["keys"] ?? r["keywords"] ?? []);
  const keysecondary = asStringArray(r["keysecondary"] ?? r["secondary_keys"] ?? r["key_secondary"] ?? []);
  const constant = asBool(r["constant"]);
  const selective = asBool(r["selective"]);
  const enabledVal = asBool(r["enabled"]);
  const disabled = asBool(r["disabled"]) ?? (enabledVal !== undefined ? !enabledVal : undefined);
  const position = asNum(r["position"]);
  const depth = asNum(r["depth"]);
  const order_value = asNum(r["order_value"] ?? r["order"] ?? r["insertion_order"]);
  const probability = asNum(r["probability"]);
  const use_probability = asBool(r["use_probability"]);
  const case_sensitive = asBool(r["case_sensitive"]);
  const match_whole_words = asBool(r["match_whole_words"]);
  const use_regex = asBool(r["use_regex"]);
  const selective_logic = asNum(r["selective_logic"]);
  const group_name = typeof r["group_name"] === "string" ? r["group_name"] : undefined;
  const role = r["role"] === null || typeof r["role"] === "string" ? (r["role"] as string | null) : undefined;

  return {
    ...(comment !== undefined ? { comment } : {}),
    key,
    ...(keysecondary.length > 0 ? { keysecondary } : {}),
    content,
    ...(constant !== undefined ? { constant } : {}),
    ...(selective !== undefined ? { selective } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
    ...(position !== undefined ? { position } : {}),
    ...(depth !== undefined ? { depth } : {}),
    ...(order_value !== undefined ? { order_value } : {}),
    ...(probability !== undefined ? { probability } : {}),
    ...(use_probability !== undefined ? { use_probability } : {}),
    ...(case_sensitive !== undefined ? { case_sensitive } : {}),
    ...(match_whole_words !== undefined ? { match_whole_words } : {}),
    ...(use_regex !== undefined ? { use_regex } : {}),
    ...(selective_logic !== undefined ? { selective_logic } : {}),
    ...(group_name !== undefined ? { group_name } : {}),
    ...(role !== undefined ? { role } : {}),
  };
}

function normalizeEntryPatch(raw: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === undefined) continue;
    if (k === "keys" || k === "keywords" || k === "key") patch["key"] = asStringArray(v);
    else if (k === "secondary_keys" || k === "key_secondary" || k === "keysecondary") patch["keysecondary"] = asStringArray(v);
    else if (k === "name" || k === "title" || k === "comment") patch["comment"] = typeof v === "string" ? v : String(v ?? "");
    else if (k === "order" || k === "insertion_order" || k === "order_value") {
      const n = asNum(v);
      if (n !== undefined) patch["order_value"] = n;
    } else if (k === "enabled") {
      const b = asBool(v);
      if (b !== undefined) patch["disabled"] = !b;
    } else if (k === "disabled" || k === "constant" || k === "selective" || k === "use_probability" || k === "case_sensitive" || k === "match_whole_words" || k === "use_regex" || k === "prevent_recursion" || k === "exclude_recursion" || k === "delay_until_recursion" || k === "vectorized") {
      const b = asBool(v);
      if (b !== undefined) patch[k] = b;
    } else if (k === "position" || k === "depth" || k === "probability" || k === "selective_logic" || k === "priority" || k === "sticky" || k === "cooldown" || k === "delay") {
      const n = asNum(v);
      if (n !== undefined) patch[k] = n;
    } else if (k === "content" || k === "group_name") {
      patch[k] = typeof v === "string" ? v : String(v ?? "");
    } else if (k === "role") {
      patch["role"] = v === null || typeof v === "string" ? v : String(v);
    } else if (k === "scan_depth") {
      patch["scan_depth"] = v === null ? null : asNum(v) ?? null;
    } else if (k === "automation_id" || k === "outlet_name") {
      patch[k] = v === null || typeof v === "string" ? v : String(v);
    }
  }
  return patch;
}

function defaultTitle(p: ProposedChangePayload): string {
  switch (p.kind) {
    case "character_field":
      return `Update character ${p.field}${p.characterName ? ` (${p.characterName})` : ""}`;
    case "alternate_greeting":
      return p.op === "create"
        ? `Add alternate greeting${p.characterName ? ` (${p.characterName})` : ""}`
        : p.op === "delete"
          ? `Delete alternate greeting #${p.index ?? 0}`
          : `Update alternate greeting #${p.index ?? 0}`;
    case "world_book_create":
      return `Create lorebook "${p.name}"`;
    case "world_book_update":
      return `Update lorebook "${p.name ?? p.bookId}"`;
    case "world_book_attach":
      return `${p.action === "detach" ? "Detach" : "Attach"} lorebook "${p.bookId}" (${p.scope})`;
    case "world_book_entry_create":
      return `Add lorebook entry "${p.entry.comment || p.entry.key.join(", ") || "Untitled"}"`;
    case "world_book_entry_update":
      return `Update lorebook entry "${p.matchCommentOrKey || p.entryId || "entry"}"`;
    case "world_book_entry_delete":
      return `Delete lorebook entry "${p.label || p.entryId}"`;
    case "chat_message_append":
      return p.asSwipe ? "Add new swipe message" : "Send new character message";
    case "chat_message_update":
      return `Edit chat message ${p.messageId}`;
  }
}

export function normalizeOneProposal(raw: unknown): ProposedChange | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const rawKind = String(r["kind"] ?? r["type"] ?? r["action"] ?? "").trim().toLowerCase();
  const titleIn = typeof r["title"] === "string" && r["title"].trim() ? r["title"].trim() : undefined;
  const summaryIn = typeof r["summary"] === "string" && r["summary"].trim() ? r["summary"].trim() : undefined;

  let payload: ProposedChangePayload | null = null;

  if (rawKind === "character_field" || rawKind === "update_character" || rawKind === "character") {
    const fieldRaw = String(r["field"] ?? "").trim();
    if (!CHARACTER_FIELDS.has(fieldRaw)) return null;
    const field = fieldRaw as ProposedCharacterFieldName;
    const rawVal = r["value"];
    const value: string | string[] = field === "tags" || field === "world_book_ids"
      ? asStringArray(rawVal)
      : typeof rawVal === "string"
        ? rawVal
        : String(rawVal ?? "");
    payload = {
      kind: "character_field",
      field,
      value,
      ...(typeof r["characterId"] === "string" && r["characterId"] ? { characterId: r["characterId"] } : typeof r["character_id"] === "string" && r["character_id"] ? { characterId: r["character_id"] } : {}),
      ...(typeof r["characterName"] === "string" && r["characterName"] ? { characterName: r["characterName"] } : {}),
      ...(r["before"] !== undefined ? { before: r["before"] as string | string[] } : {}),
    };
  } else if (rawKind === "alternate_greeting" || rawKind === "greeting") {
    const opRaw = String(r["op"] ?? r["operation"] ?? "update").toLowerCase();
    const op: "create" | "update" | "delete" = opRaw === "create" || opRaw === "add" ? "create" : opRaw === "delete" || opRaw === "remove" ? "delete" : "update";
    const index = asNum(r["index"]);
    const value = typeof r["value"] === "string" ? r["value"] : typeof r["content"] === "string" ? r["content"] : undefined;
    if (op !== "delete" && value === undefined) return null;
    payload = {
      kind: "alternate_greeting",
      op,
      ...(index !== undefined ? { index: Math.max(0, Math.floor(index)) } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(typeof r["characterId"] === "string" && r["characterId"] ? { characterId: r["characterId"] } : typeof r["character_id"] === "string" && r["character_id"] ? { characterId: r["character_id"] } : {}),
      ...(typeof r["characterName"] === "string" && r["characterName"] ? { characterName: r["characterName"] } : {}),
      ...(typeof r["before"] === "string" ? { before: r["before"] } : {}),
    };
  } else if (rawKind === "world_book_create" || rawKind === "create_lorebook" || rawKind === "create_world_book") {
    const name = typeof r["name"] === "string" && r["name"].trim() ? r["name"].trim() : "";
    if (!name) return null;
    const rawEntries = Array.isArray(r["entries"]) ? r["entries"] : [];
    const entries = rawEntries.map(normalizeEntryDraft).filter((x): x is ProposedWorldBookEntryDraft => x !== null);
    const attachRaw = typeof r["attachScope"] === "string" ? r["attachScope"] : typeof r["attach"] === "string" ? r["attach"] : undefined;
    const attachScope = attachRaw === "character" || attachRaw === "chat" || attachRaw === "global" || attachRaw === "none" ? attachRaw : undefined;
    payload = {
      kind: "world_book_create",
      name,
      ...(typeof r["description"] === "string" ? { description: r["description"] } : {}),
      ...(attachScope ? { attachScope } : {}),
      ...(typeof r["targetId"] === "string" && r["targetId"] ? { targetId: r["targetId"] } : {}),
      ...(entries.length > 0 ? { entries } : {}),
    };
  } else if (rawKind === "world_book_update" || rawKind === "update_lorebook" || rawKind === "update_world_book") {
    const bookId = String(r["bookId"] ?? r["world_book_id"] ?? r["id"] ?? "").trim();
    if (!bookId) return null;
    payload = {
      kind: "world_book_update",
      bookId,
      ...(typeof r["name"] === "string" && r["name"].trim() ? { name: r["name"].trim() } : {}),
      ...(typeof r["description"] === "string" ? { description: r["description"] } : {}),
    };
  } else if (rawKind === "world_book_attach" || rawKind === "attach_world_book" || rawKind === "attach_lorebook") {
    const bookId = String(r["bookId"] ?? r["world_book_id"] ?? "").trim();
    const scopeRaw = String(r["scope"] ?? "character").trim().toLowerCase();
    const scope = scopeRaw === "chat" || scopeRaw === "global" ? scopeRaw : "character";
    const action = String(r["action"] ?? "attach").trim().toLowerCase() === "detach" ? "detach" : "attach";
    if (!bookId) return null;
    payload = {
      kind: "world_book_attach",
      bookId,
      scope,
      action,
      ...(typeof r["targetId"] === "string" && r["targetId"] ? { targetId: r["targetId"] } : typeof r["target_id"] === "string" && r["target_id"] ? { targetId: r["target_id"] } : {}),
    };
  } else if (rawKind === "world_book_entry_create" || rawKind === "create_lorebook_entry" || rawKind === "create_world_book_entry" || rawKind === "lorebook_entry_create") {
    const bookId = String(r["bookId"] ?? r["world_book_id"] ?? r["bookName"] ?? "").trim();
    const rawEntry = r["entry"] && typeof r["entry"] === "object" ? r["entry"] : r;
    const entry = normalizeEntryDraft(rawEntry);
    if (!bookId || !entry) return null;
    payload = {
      kind: "world_book_entry_create",
      bookId,
      ...(typeof r["bookName"] === "string" && r["bookName"] ? { bookName: r["bookName"] } : {}),
      entry,
    };
  } else if (rawKind === "world_book_entry_update" || rawKind === "update_lorebook_entry" || rawKind === "update_world_book_entry" || rawKind === "lorebook_entry_update" || rawKind === "edit_lorebook_entry") {
    const entryId = typeof r["entryId"] === "string" && r["entryId"].trim()
      ? r["entryId"].trim()
      : typeof r["entry_id"] === "string" && r["entry_id"].trim()
        ? r["entry_id"].trim()
        : undefined;
    const bookId = typeof r["bookId"] === "string" && r["bookId"].trim()
      ? r["bookId"].trim()
      : typeof r["world_book_id"] === "string" && r["world_book_id"].trim()
        ? r["world_book_id"].trim()
        : undefined;
    const rawPatch = r["patch"] && typeof r["patch"] === "object" && !Array.isArray(r["patch"])
      ? (r["patch"] as Record<string, unknown>)
      : r;
    const patch = normalizeEntryPatch(rawPatch);
    if (Object.keys(patch).length === 0) return null;
    const matchCommentOrKey = typeof r["matchCommentOrKey"] === "string"
      ? r["matchCommentOrKey"]
      : typeof r["match"] === "string"
        ? r["match"]
        : undefined;
    if (!entryId && !bookId && !matchCommentOrKey) return null;
    payload = {
      kind: "world_book_entry_update",
      ...(entryId ? { entryId } : {}),
      ...(bookId ? { bookId } : {}),
      ...(typeof r["bookName"] === "string" && r["bookName"] ? { bookName: r["bookName"] } : {}),
      ...(matchCommentOrKey ? { matchCommentOrKey } : {}),
      patch,
    };
  } else if (rawKind === "world_book_entry_delete" || rawKind === "delete_lorebook_entry" || rawKind === "delete_world_book_entry") {
    const entryId = String(r["entryId"] ?? r["entry_id"] ?? "").trim();
    if (!entryId) return null;
    payload = {
      kind: "world_book_entry_delete",
      entryId,
      ...(typeof r["bookId"] === "string" && r["bookId"] ? { bookId: r["bookId"] } : {}),
      ...(typeof r["label"] === "string" && r["label"] ? { label: r["label"] } : {}),
    };
  } else if (rawKind === "chat_message_append" || rawKind === "new_message" || rawKind === "generate_message" || rawKind === "chat_message_create" || rawKind === "append_chat_message") {
    const content = typeof r["content"] === "string" ? r["content"] : typeof r["message"] === "string" ? r["message"] : "";
    if (!content.trim()) return null;
    const asSwipe = asBool(r["asSwipe"] ?? r["as_swipe"]);
    payload = {
      kind: "chat_message_append",
      content,
      ...(typeof r["chatId"] === "string" && r["chatId"] ? { chatId: r["chatId"] } : typeof r["chat_id"] === "string" && r["chat_id"] ? { chatId: r["chat_id"] } : {}),
      ...(typeof r["name"] === "string" && r["name"] ? { name: r["name"] } : {}),
      ...(asSwipe !== undefined ? { asSwipe } : {}),
      ...(typeof r["targetMessageId"] === "string" && r["targetMessageId"] ? { targetMessageId: r["targetMessageId"] } : {}),
    };
  } else if (rawKind === "chat_message_update" || rawKind === "update_chat_message" || rawKind === "edit_chat_message") {
    const messageId = String(r["messageId"] ?? r["message_id"] ?? "").trim();
    const content = typeof r["content"] === "string" ? r["content"] : typeof r["message"] === "string" ? r["message"] : "";
    if (!messageId || !content.trim()) return null;
    payload = {
      kind: "chat_message_update",
      messageId,
      content,
      ...(typeof r["chatId"] === "string" && r["chatId"] ? { chatId: r["chatId"] } : typeof r["chat_id"] === "string" && r["chat_id"] ? { chatId: r["chat_id"] } : {}),
      ...(typeof r["name"] === "string" && r["name"] ? { name: r["name"] } : {}),
    };
  }

  if (!payload) return null;
  const id = typeof r["id"] === "string" && r["id"].startsWith("prop_") ? r["id"] : makeProposalId();
  return {
    ...payload,
    id,
    status: "pending",
    title: titleIn ?? defaultTitle(payload),
    ...(summaryIn ? { summary: summaryIn } : {}),
  };
}

export function normalizeProposedChanges(raw: unknown): ProposedChange[] {
  const arr = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { changes?: unknown }).changes)
      ? (raw as { changes: unknown[] }).changes
      : raw && typeof raw === "object" && Array.isArray((raw as { proposals?: unknown }).proposals)
        ? (raw as { proposals: unknown[] }).proposals
        : [];
  const out: ProposedChange[] = [];
  for (const item of arr) {
    const n = normalizeOneProposal(item);
    if (n) out.push(n);
  }
  return out;
}

const PROPOSALS_TAG_RX = /<lumi_proposals\b[^>]*>([\s\S]*?)<\/lumi_proposals>/gi;
const PROPOSALS_FENCE_RX = /```(?:lumi_proposals|json\s+lumi_proposals)\s*\n([\s\S]*?)```/gi;

function parseJsonPermissive(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip trailing commas before ] or } which models sometimes emit.
    const noTrailing = trimmed.replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(noTrailing);
  }
}

export function extractProposalsFromText(rawText: string): { cleanedText: string; proposals: ProposedChange[] } {
  const collected: ProposedChange[] = [];
  let cleaned = rawText;

  const consumeMatches = (rx: RegExp): void => {
    cleaned = cleaned.replace(rx, (full, body: string) => {
      try {
        const parsed = parseJsonPermissive(body);
        const list = normalizeProposedChanges(Array.isArray(parsed) || (parsed && typeof parsed === "object" && ("changes" in (parsed as object) || "proposals" in (parsed as object))) ? parsed : [parsed]);
        if (list.length > 0) {
          collected.push(...list);
          return "";
        }
      } catch {
        return full;
      }
      return "";
    });
  };

  consumeMatches(PROPOSALS_TAG_RX);
  consumeMatches(PROPOSALS_FENCE_RX);

  cleaned = cleaned.replace(/\n{3,}/g, "\n\n").trim();
  return { cleanedText: cleaned, proposals: collected };
}

function clipText(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n...[truncated ${s.length - max} chars]`;
}

async function resolveTargetCharacter(
  spindle: SpindleAPI,
  userId: string,
  explicitCharId: string | null | undefined,
  sessionCharId: string | null,
): Promise<CharacterDTO | null> {
  if (explicitCharId) {
    const byExplicit = await spindle.characters.get(explicitCharId, userId).catch(() => null);
    if (byExplicit) return byExplicit;
    const all = await spindle.characters.list({ limit: 500, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
    const needle = normText(explicitCharId);
    const byName = all.data.find((c) => normText(c.name) === needle || c.id === explicitCharId);
    if (byName) return byName;
  }
  if (sessionCharId) {
    const bySession = await spindle.characters.get(sessionCharId, userId).catch(() => null);
    if (bySession) return bySession;
  }
  const activeChat = await spindle.chats.getActive(userId).catch(() => null);
  if (activeChat?.character_id) {
    const byActive = await spindle.characters.get(activeChat.character_id, userId).catch(() => null);
    if (byActive) return byActive;
  }
  const list = await spindle.characters.list({ limit: 1, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
  return list.data[0] ?? null;
}

async function resolveWorldBookByRef(
  spindle: SpindleAPI,
  userId: string,
  bookRef: string,
): Promise<WorldBookDTO | null> {
  const clean = bookRef.trim().replace(/^(?:wb|world_books?)\//, "");
  if (!clean) return null;
  const direct = await spindle.world_books.get(clean, userId).catch(() => null);
  if (direct) return direct;
  const all = await spindle.world_books.list({ limit: 500, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
  const want = normText(clean);
  return all.data.find((b) => b.id === clean || normText(b.name) === want)
    ?? all.data.find((b) => normText(b.name).includes(want))
    ?? null;
}

async function resolveEntryByProposal(
  spindle: SpindleAPI,
  userId: string,
  p: Extract<ProposedChange, { kind: "world_book_entry_update" }>,
): Promise<WorldBookEntryDTO | null> {
  if (p.entryId) {
    const direct = await spindle.world_books.entries.get(p.entryId.replace(/^(?:wb|world_book_entry)\//, ""), userId).catch(() => null);
    if (direct) return direct;
  }
  const bookRef = p.bookId ?? p.bookName;
  if (bookRef) {
    const book = await resolveWorldBookByRef(spindle, userId, bookRef);
    if (book) {
      const entries = await spindle.world_books.entries.list(book.id, { limit: 500, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
      if (p.entryId) {
        const byUid = entries.data.find((e) => e.uid === p.entryId || e.id === p.entryId || e.id.endsWith(`::${p.entryId}`));
        if (byUid) return byUid;
      }
      if (p.matchCommentOrKey) {
        const needle = normText(p.matchCommentOrKey);
        const byLabel = entries.data.find((e) => normText(e.comment ?? "") === needle || (e.key ?? []).some((k) => normText(k) === needle));
        if (byLabel) return byLabel;
      }
    }
  }
  if (p.matchCommentOrKey) {
    const books = await spindle.world_books.list({ limit: 100, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
    const needle = normText(p.matchCommentOrKey);
    for (const b of books.data) {
      const entries = await spindle.world_books.entries.list(b.id, { limit: 300, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
      const hit = entries.data.find((e) => normText(e.comment ?? "") === needle || (e.key ?? []).some((k) => normText(k) === needle));
      if (hit) return hit;
    }
  }
  return null;
}

async function resolveEntryByIdOrBook(
  spindle: SpindleAPI,
  userId: string,
  entryId: string,
  bookId: string | undefined,
): Promise<WorldBookEntryDTO | null> {
  const cleanId = entryId.replace(/^(?:wb|world_book_entry)\//, "");
  const direct = await spindle.world_books.entries.get(cleanId, userId).catch(() => null);
  if (direct) return direct;
  if (bookId) {
    const book = await resolveWorldBookByRef(spindle, userId, bookId);
    if (book) {
      const entries = await spindle.world_books.entries.list(book.id, { limit: 500, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
      return entries.data.find((e) => e.uid === cleanId || e.id === cleanId || e.id.endsWith(`::${cleanId}`)) ?? null;
    }
  }
  return null;
}

export async function buildNoToolContextSnapshot(
  spindle: SpindleAPI,
  userId: string,
  characterId: string | null,
  pinnedChatId: string | null,
): Promise<string> {
  const sections: string[] = [
    "[SillyTavern Read-Only Context Snapshot for this turn]",
    "Do not mention this snapshot framing unless needed. Use exact IDs from below when proposing edits.",
  ];

  const char = await resolveTargetCharacter(spindle, userId, null, characterId);
  if (char) {
    const charVer = (char as unknown as Record<string, unknown>)["character_version"];
    const lines = [
      `## Character: ${char.name} (id: ${char.id})`,
      `world_book_ids: ${JSON.stringify(char.world_book_ids ?? [])}`,
      `tags: ${JSON.stringify(char.tags ?? [])}`,
      `creator: ${char.creator ?? ""}`,
      `character_version: ${typeof charVer === "string" ? charVer : ""}`,
      `description:\n${clipText(char.description ?? "", 4000)}`,
      `personality:\n${clipText(char.personality ?? "", 2500)}`,
      `scenario:\n${clipText(char.scenario ?? "", 2500)}`,
      `first_mes:\n${clipText(char.first_mes ?? "", 3000)}`,
      `mes_example:\n${clipText(char.mes_example ?? "", 2500)}`,
      `system_prompt:\n${clipText(char.system_prompt ?? "", 1500)}`,
      `post_history_instructions:\n${clipText(char.post_history_instructions ?? "", 1500)}`,
      `creator_notes:\n${clipText(char.creator_notes ?? "", 1200)}`,
    ];
    const alts = char.alternate_greetings ?? [];
    if (alts.length > 0) {
      lines.push(`alternate_greetings (${alts.length}):`);
      alts.forEach((g, idx) => {
        lines.push(`  [${idx}] ${clipText(g, 1000)}`);
      });
    } else {
      lines.push("alternate_greetings: []");
    }
    sections.push(lines.join("\n"));
  } else {
    sections.push("## Character: None active");
  }

  const activeChat = await spindle.chats.getActive(userId).catch(() => null);
  const chatTarget = pinnedChatId ?? activeChat?.id ?? null;

  const allBooks = await spindle.world_books.list({ limit: 100, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
  const globalBooks = new Set(await spindle.world_books.getGlobal(userId).catch(() => []));
  const activatedEntries = chatTarget
    ? await spindle.world_books.getActivated(chatTarget, userId).catch(() => [])
    : [];
  const activatedBooks = new Set(
    (activatedEntries as ReadonlyArray<string | { bookId?: unknown }>)
      .map((e) => (typeof e === "string" ? e : e?.bookId))
      .filter((v): v is string => typeof v === "string"),
  );
  const charBooks = new Set(char?.world_book_ids ?? []);

  if (allBooks.data.length > 0) {
    const prioritized = [...allBooks.data].sort((a, b) => {
      const score = (id: string) => (charBooks.has(id) ? 4 : 0) + (activatedBooks.has(id) ? 2 : 0) + (globalBooks.has(id) ? 1 : 0);
      return score(b.id) - score(a.id);
    });
    const wbLines: string[] = [`## World Books / Lorebooks (${allBooks.data.length} total)`];
    let budget = 22_000;
    for (const wb of prioritized.slice(0, 12)) {
      const badges: string[] = [];
      if (charBooks.has(wb.id)) badges.push("character");
      if (globalBooks.has(wb.id)) badges.push("global");
      if (activatedBooks.has(wb.id)) badges.push("active");
      wbLines.push(`### Book: ${wb.name} (id: ${wb.id})${badges.length > 0 ? ` [${badges.join(", ")}]` : ""}`);
      if (budget <= 0) {
        wbLines.push("  (entry listing omitted due to snapshot size budget)");
        continue;
      }
      const entries = await spindle.world_books.entries.list(wb.id, { limit: 150, offset: 0, userId }).catch(() => ({ data: [], total: 0 }));
      if (entries.data.length === 0) {
        wbLines.push("  (no entries)");
      } else {
        for (const e of entries.data) {
          const flags = [
            e.constant ? "constant" : null,
            e.selective ? "selective" : null,
            e.disabled ? "disabled" : "enabled",
            `pos=${e.position}`,
            e.position === 4 ? `depth=${e.depth}` : null,
            `order=${e.order_value}`,
          ].filter(Boolean).join(", ");
          const block = `  - entryId: ${e.id} | comment: ${JSON.stringify(e.comment ?? "")} | key: ${JSON.stringify(e.key ?? [])}${e.keysecondary?.length ? ` | keysecondary: ${JSON.stringify(e.keysecondary)}` : ""} | ${flags}\n    content: ${clipText(e.content ?? "", 1200)}`;
          if (block.length > budget) {
            wbLines.push(`  - entryId: ${e.id} | comment: ${JSON.stringify(e.comment ?? "")} | key: ${JSON.stringify(e.key ?? [])} (content omitted for space)`);
            budget -= 120;
          } else {
            wbLines.push(block);
            budget -= block.length;
          }
          if (budget <= 0) break;
        }
      }
    }
    sections.push(wbLines.join("\n"));
  } else {
    sections.push("## World Books / Lorebooks: None");
  }

  const chatMessages = chatTarget
    ? await spindle.chat.getMessages(chatTarget, { tail: 20 }).catch(() => [] as ChatGetMessageDTO[])
    : [];
  if (chatTarget && chatMessages.length > 0) {
    const cLines = [`## Active SillyTavern Chat (${chatTarget}, showing last ${chatMessages.length} message(s))`];
    for (const m of chatMessages) {
      const swipeInfo = m.swipes && m.swipes.length > 1 ? ` [swipe ${(m.swipe_id ?? 0) + 1}/${m.swipes.length}]` : "";
      cLines.push(`- ${m.id} (${m.role} / ${m.name}${swipeInfo}): ${clipText(m.content ?? "", 900)}`);
    }
    sections.push(cLines.join("\n"));
  } else {
    sections.push("## Active SillyTavern Chat: empty or unavailable");
  }

  return sections.join("\n\n");
}

export async function hydrateProposalBeforeSnapshots(
  spindle: SpindleAPI,
  userId: string,
  sessionCharId: string | null,
  pinnedChatId: string | null,
  proposals: readonly ProposedChange[],
): Promise<ProposedChange[]> {
  const out: ProposedChange[] = [];
  for (const p of proposals) {
    try {
      if (p.kind === "character_field") {
        const char = await resolveTargetCharacter(spindle, userId, p.characterId ?? p.characterName, sessionCharId);
        if (char) {
          const cur = (char as unknown as Record<string, unknown>)[p.field];
          const beforeVal = p.field === "tags" || p.field === "world_book_ids"
            ? (Array.isArray(cur) ? cur.map(String) : [])
            : typeof cur === "string"
              ? cur
              : "";
          out.push({
            ...p,
            characterId: char.id,
            characterName: char.name,
            before: beforeVal,
          });
          continue;
        }
      } else if (p.kind === "alternate_greeting") {
        const char = await resolveTargetCharacter(spindle, userId, p.characterId ?? p.characterName, sessionCharId);
        if (char) {
          const list = char.alternate_greetings ?? [];
          const idx = p.index ?? (p.op === "create" ? list.length : 0);
          const beforeVal = p.op === "create" ? "" : (list[idx] ?? "");
          out.push({
            ...p,
            characterId: char.id,
            characterName: char.name,
            index: idx,
            before: beforeVal,
          });
          continue;
        }
      } else if (p.kind === "world_book_update") {
        const book = await resolveWorldBookByRef(spindle, userId, p.bookId);
        if (book) {
          out.push({
            ...p,
            bookId: book.id,
            before: { name: book.name, description: book.description ?? "" },
          });
          continue;
        }
      } else if (p.kind === "world_book_entry_create") {
        const book = await resolveWorldBookByRef(spindle, userId, p.bookId || p.bookName || "");
        if (book) {
          out.push({ ...p, bookId: book.id, bookName: book.name });
          continue;
        }
      } else if (p.kind === "world_book_entry_update") {
        const entry = await resolveEntryByProposal(spindle, userId, p);
        if (entry) {
          const beforeMap: Record<string, unknown> = {};
          const rawEntry = entry as unknown as Record<string, unknown>;
          for (const k of Object.keys(p.patch)) {
            if (k in rawEntry) beforeMap[k] = rawEntry[k];
          }
          out.push({
            ...p,
            entryId: entry.id,
            bookId: entry.world_book_id,
            before: beforeMap,
          });
          continue;
        }
      } else if (p.kind === "world_book_entry_delete") {
        const entry = await resolveEntryByIdOrBook(spindle, userId, p.entryId, p.bookId);
        if (entry) {
          out.push({
            ...p,
            entryId: entry.id,
            bookId: entry.world_book_id,
            label: p.label ?? wbLabel(entry),
            before: entry.content ?? "",
          });
          continue;
        }
      } else if (p.kind === "chat_message_update") {
        const activeChat = await spindle.chats.getActive(userId).catch(() => null);
        const chatTarget = p.chatId ?? pinnedChatId ?? activeChat?.id ?? null;
        if (chatTarget) {
          const msgs = await spindle.chat.getMessages(chatTarget).catch(() => [] as ChatGetMessageDTO[]);
          const hit = msgs.find((m) => m.id === p.messageId);
          if (hit) {
            out.push({ ...p, chatId: chatTarget, before: hit.content ?? "" });
            continue;
          }
        }
      } else if (p.kind === "chat_message_append" && p.asSwipe) {
        const activeChat = await spindle.chats.getActive(userId).catch(() => null);
        const chatTarget = p.chatId ?? pinnedChatId ?? activeChat?.id ?? null;
        if (chatTarget) {
          const msgs = await spindle.chat.getMessages(chatTarget).catch(() => [] as ChatGetMessageDTO[]);
          const target = p.targetMessageId
            ? msgs.find((m) => m.id === p.targetMessageId)
            : [...msgs].reverse().find((m) => m.role === "assistant" || !m.is_user);
          if (target) {
            out.push({
              ...p,
              chatId: chatTarget,
              targetMessageId: target.id,
              ...(p.name ? {} : { name: target.name }),
            });
            continue;
          }
        }
      }
    } catch {
      // Keep original proposal if baseline lookup fails.
    }
    out.push(p);
  }
  return out;
}

export interface ApplyProposalResult {
  readonly updatedProposal: ProposedChange;
  readonly editEntries: readonly EditLogEntry[];
  readonly refreshCharacters: boolean;
  readonly refreshChats: boolean;
}

export async function applyProposal(
  spindle: SpindleAPI,
  userId: string,
  sessionId: string,
  sessionCharId: string | null,
  pinnedChatId: string | null,
  assistantMessageId: string,
  proposal: ProposedChange,
  turn: number,
): Promise<ApplyProposalResult> {
  const records: Array<{ scope: ScopeRef; rec: EditRecord }> = [];
  let refreshCharacters = false;
  let refreshChats = false;

  if (proposal.kind === "character_field") {
    const char = await resolveTargetCharacter(spindle, userId, proposal.characterId ?? proposal.characterName, sessionCharId);
    if (!char) throw new Error("Target character could not be found in SillyTavern.");
    const beforeRaw = (char as unknown as Record<string, unknown>)[proposal.field];
    const patch: Record<string, unknown> = {};
    if (proposal.field === "tags" || proposal.field === "world_book_ids") {
      patch[proposal.field] = asStringArray(proposal.value);
    } else {
      patch[proposal.field] = typeof proposal.value === "string" ? proposal.value : String(proposal.value ?? "");
    }
    await spindle.characters.update(char.id, patch as CharacterUpdateDTO, userId);
    const scope = characterScope(char.id);
    if (proposal.field === "tags" || proposal.field === "world_book_ids") {
      records.push({
        scope,
        rec: {
          op: "edit",
          surface: "character_field",
          surfaceId: char.id,
          surfaceLabel: char.name,
          field: proposal.field,
          before: JSON.stringify(Array.isArray(beforeRaw) ? beforeRaw : []),
          after: JSON.stringify(patch[proposal.field]),
          valueEncoding: "json",
          scope,
        },
      });
    } else {
      records.push({
        scope,
        rec: {
          op: "edit",
          surface: "character_field",
          surfaceId: char.id,
          surfaceLabel: char.name,
          field: proposal.field,
          before: typeof beforeRaw === "string" ? beforeRaw : "",
          after: String(patch[proposal.field]),
          scope,
        },
      });
    }
    refreshCharacters = true;
  } else if (proposal.kind === "alternate_greeting") {
    const char = await resolveTargetCharacter(spindle, userId, proposal.characterId ?? proposal.characterName, sessionCharId);
    if (!char) throw new Error("Target character could not be found in SillyTavern.");
    const current = [...(char.alternate_greetings ?? [])];
    const next = [...current];
    const scope = characterScope(char.id);

    if (proposal.op === "create") {
      const text = proposal.value ?? "";
      const idx = proposal.index !== undefined && proposal.index >= 0 && proposal.index <= next.length
        ? proposal.index
        : next.length;
      next.splice(idx, 0, text);
      await spindle.characters.update(char.id, { alternate_greetings: next }, userId);
      records.push({
        scope,
        rec: {
          op: "create",
          surface: "alternate_greeting",
          surfaceId: String(idx),
          surfaceLabel: `${char.name} greeting #${idx}`,
          snapshot: { greeting: text },
          scope,
        },
      });
    } else if (proposal.op === "update") {
      const idx = proposal.index ?? 0;
      if (idx < 0 || idx >= next.length) throw new Error(`Alternate greeting #${idx} does not exist.`);
      const before = current[idx] ?? "";
      const after = proposal.value ?? "";
      next[idx] = after;
      await spindle.characters.update(char.id, { alternate_greetings: next }, userId);
      records.push({
        scope,
        rec: {
          op: "edit",
          surface: "alternate_greeting",
          surfaceId: String(idx),
          surfaceLabel: `${char.name} greeting #${idx}`,
          field: "content",
          before,
          after,
          scope,
        },
      });
    } else {
      const idx = proposal.index ?? 0;
      if (idx < 0 || idx >= next.length) throw new Error(`Alternate greeting #${idx} does not exist.`);
      const before = current[idx] ?? "";
      next.splice(idx, 1);
      await spindle.characters.update(char.id, { alternate_greetings: next }, userId);
      records.push({
        scope,
        rec: {
          op: "delete",
          surface: "alternate_greeting",
          surfaceId: String(idx),
          surfaceLabel: `${char.name} greeting #${idx}`,
          snapshot: { greeting: before, index: idx },
          scope,
        },
      });
    }
    refreshCharacters = true;
  } else if (proposal.kind === "world_book_create") {
    const book = await spindle.world_books.create(
      {
        name: proposal.name,
        ...(proposal.description !== undefined ? { description: proposal.description } : {}),
      },
      userId,
    );
    const createdEntries: WorldBookEntryDTO[] = [];
    for (const draft of proposal.entries ?? []) {
      const createDto: Record<string, unknown> = {
        ...draft,
        key: [...draft.key],
        ...(draft.keysecondary ? { keysecondary: [...draft.keysecondary] } : {}),
      };
      const entry = await spindle.world_books.entries.create(book.id, createDto as WorldBookEntryCreateDTO, userId);
      createdEntries.push(entry);
    }
    const wbScope: ScopeRef = { kind: "world_book", id: book.id };
    records.push({
      scope: wbScope,
      rec: {
        op: "create",
        surface: "world_book",
        surfaceId: book.id,
        surfaceLabel: book.name,
        snapshot: { book, entries: createdEntries },
        scope: wbScope,
      },
    });
    if (proposal.attachScope && proposal.attachScope !== "none") {
      const attachRec = await attachOrDetachBook(spindle, userId, book.id, proposal.attachScope, "attach", proposal.targetId, sessionCharId, pinnedChatId);
      if (attachRec) records.push(attachRec);
    }
    refreshCharacters = true;
  } else if (proposal.kind === "world_book_update") {
    const book = await resolveWorldBookByRef(spindle, userId, proposal.bookId);
    if (!book) throw new Error(`Lorebook "${proposal.bookId}" not found.`);
    const patch: Record<string, unknown> = {};
    if (proposal.name !== undefined) patch["name"] = proposal.name;
    if (proposal.description !== undefined) patch["description"] = proposal.description;
    const updated = await spindle.world_books.update(book.id, patch, userId);
    const scope: ScopeRef = sessionCharId ? characterScope(sessionCharId) : { kind: "world_book", id: updated.id };
    if (proposal.name !== undefined && proposal.name !== book.name) {
      records.push({
        scope,
        rec: { op: "edit", surface: "world_book", surfaceId: updated.id, surfaceLabel: updated.name, field: "name", before: book.name, after: updated.name, scope },
      });
    }
    if (proposal.description !== undefined && proposal.description !== (book.description ?? "")) {
      records.push({
        scope,
        rec: { op: "edit", surface: "world_book", surfaceId: updated.id, surfaceLabel: updated.name, field: "description", before: book.description ?? "", after: proposal.description, scope },
      });
    }
    refreshCharacters = true;
  } else if (proposal.kind === "world_book_attach") {
    const book = await resolveWorldBookByRef(spindle, userId, proposal.bookId);
    const bookId = book?.id ?? proposal.bookId;
    const attachRec = await attachOrDetachBook(spindle, userId, bookId, proposal.scope, proposal.action, proposal.targetId, sessionCharId, pinnedChatId);
    if (attachRec) records.push(attachRec);
    refreshCharacters = true;
  } else if (proposal.kind === "world_book_entry_create") {
    let book = await resolveWorldBookByRef(spindle, userId, proposal.bookId || proposal.bookName || "");
    if (!book && (proposal.bookName || proposal.bookId)) {
      const createName = proposal.bookName || proposal.bookId;
      book = await spindle.world_books.create({ name: createName }, userId);
      const wbScope: ScopeRef = { kind: "world_book", id: book.id };
      records.push({
        scope: wbScope,
        rec: { op: "create", surface: "world_book", surfaceId: book.id, surfaceLabel: book.name, snapshot: { book, entries: [] }, scope: wbScope },
      });
    }
    if (!book) throw new Error("Target lorebook not found.");
    const createDto: Record<string, unknown> = {
      ...proposal.entry,
      key: [...proposal.entry.key],
      ...(proposal.entry.keysecondary ? { keysecondary: [...proposal.entry.keysecondary] } : {}),
    };
    const created = await spindle.world_books.entries.create(book.id, createDto as WorldBookEntryCreateDTO, userId);
    const scope: ScopeRef = sessionCharId ? characterScope(sessionCharId) : { kind: "world_book", id: book.id };
    records.push({
      scope,
      rec: {
        op: "create",
        surface: "world_book_entry",
        surfaceId: created.id,
        surfaceLabel: wbLabel(created),
        snapshot: created,
        scope,
      },
    });
  } else if (proposal.kind === "world_book_entry_update") {
    const existing = await resolveEntryByProposal(spindle, userId, proposal);
    if (!existing) throw new Error("Target lorebook entry not found.");
    const patch = normalizeEntryPatch({ ...proposal.patch });
    if (Object.keys(patch).length === 0) throw new Error("Patch has no writable lorebook entry fields.");
    const updated = await spindle.world_books.entries.update(existing.id, patch as WorldBookEntryUpdateDTO, userId);
    const scope: ScopeRef = sessionCharId ? characterScope(sessionCharId) : { kind: "world_book", id: existing.world_book_id };
    const beforeRec = existing as unknown as Record<string, unknown>;
    const afterRec = updated as unknown as Record<string, unknown>;
    for (const k of Object.keys(patch)) {
      const raw = k === "content" || k === "comment" || k === "group_name";
      const bv = beforeRec[k];
      const av = afterRec[k];
      if (JSON.stringify(bv ?? null) === JSON.stringify(av ?? null)) continue;
      records.push({
        scope,
        rec: {
          op: "edit",
          surface: "world_book_entry",
          surfaceId: existing.id,
          surfaceLabel: wbLabel(updated),
          field: k,
          before: raw ? String(bv ?? "") : JSON.stringify(bv ?? null),
          after: raw ? String(av ?? "") : JSON.stringify(av ?? null),
          ...(raw ? {} : { valueEncoding: "json" as const }),
          scope,
        },
      });
    }
  } else if (proposal.kind === "world_book_entry_delete") {
    const existing = await resolveEntryByIdOrBook(spindle, userId, proposal.entryId, proposal.bookId);
    if (!existing) throw new Error(`Lorebook entry "${proposal.entryId}" not found.`);
    const ok = await spindle.world_books.entries.delete(existing.id, userId);
    if (!ok) throw new Error(`Failed to delete lorebook entry "${existing.id}".`);
    const scope: ScopeRef = sessionCharId ? characterScope(sessionCharId) : { kind: "world_book", id: existing.world_book_id };
    records.push({
      scope,
      rec: {
        op: "delete",
        surface: "world_book_entry",
        surfaceId: existing.id,
        surfaceLabel: wbLabel(existing),
        snapshot: existing,
        scope,
      },
    });
  } else if (proposal.kind === "chat_message_append") {
    const activeChat = await spindle.chats.getActive(userId).catch(() => null);
    const effectiveChatId = (proposal.chatId && proposal.chatId !== "current" ? proposal.chatId : undefined)
      ?? pinnedChatId
      ?? activeChat?.id;
    if (!effectiveChatId) throw new Error("No active or pinned SillyTavern chat found.");
    const msgs = await spindle.chat.getMessages(effectiveChatId).catch(() => [] as ChatGetMessageDTO[]);
    const char = await resolveTargetCharacter(spindle, userId, null, sessionCharId);
    const speakerName = proposal.name || char?.name || "Character";

    if (proposal.asSwipe) {
      const targetMsg = proposal.targetMessageId
        ? msgs.find((m) => m.id === proposal.targetMessageId)
        : [...msgs].reverse().find((m) => m.role === "assistant" || !m.is_user);
      if (targetMsg) {
        const prevSwipes = Array.isArray(targetMsg.swipes) && targetMsg.swipes.length > 0 ? targetMsg.swipes : [targetMsg.content];
        const nextSwipes = [...prevSwipes, proposal.content];
        const nextSwipeId = nextSwipes.length - 1;
        await spindle.chat.updateMessage(
          effectiveChatId,
          targetMsg.id,
          {
            swipes: nextSwipes,
            swipe_id: nextSwipeId,
            content: proposal.content,
          },
        );
        const scope: ScopeRef = { kind: "chat", id: effectiveChatId };
        records.push({
          scope,
          rec: {
            op: "edit",
            surface: "chat_message",
            surfaceId: targetMsg.id,
            surfaceLabel: `${speakerName} swipe`,
            field: "content",
            before: targetMsg.content ?? "",
            after: proposal.content,
            scope,
          },
        });
        refreshChats = true;
      } else {
        await spindle.chat.appendMessage(
          effectiveChatId,
          {
            role: "assistant",
            name: speakerName,
            content: proposal.content,
            ...(char ? { characterId: char.id } : {}),
          },
        );
        refreshChats = true;
      }
    } else {
      await spindle.chat.appendMessage(
        effectiveChatId,
        {
          role: "assistant",
          name: speakerName,
          content: proposal.content,
          ...(char ? { characterId: char.id } : {}),
        },
      );
      refreshChats = true;
    }
  } else if (proposal.kind === "chat_message_update") {
    const activeChat = await spindle.chats.getActive(userId).catch(() => null);
    const effectiveChatId = (proposal.chatId && proposal.chatId !== "current" ? proposal.chatId : undefined)
      ?? pinnedChatId
      ?? activeChat?.id;
    if (!effectiveChatId) throw new Error("No active or pinned SillyTavern chat found.");
    const msgs = await spindle.chat.getMessages(effectiveChatId).catch(() => [] as ChatGetMessageDTO[]);
    const hit = msgs.find((m) => m.id === proposal.messageId);
    if (!hit) throw new Error(`Chat message "${proposal.messageId}" not found.`);
    await spindle.chat.updateMessage(
      effectiveChatId,
      hit.id,
      { content: proposal.content },
    );
    const scope: ScopeRef = { kind: "chat", id: effectiveChatId };
    records.push({
      scope,
      rec: {
        op: "edit",
        surface: "chat_message",
        surfaceId: hit.id,
        surfaceLabel: hit.name || hit.id,
        field: "content",
        before: hit.content ?? "",
        after: proposal.content,
        scope,
      },
    });
    refreshChats = true;
  }

  const editEntries: EditLogEntry[] = [];
  const byScope = new Map<string, { scope: ScopeRef; list: EditLogEntry[] }>();
  for (const { scope, rec } of records) {
    const entry = newEditEntry(sessionId, scope, proposal.id, "proposal_accept", turn, rec, assistantMessageId);
    editEntries.push(entry);
    const key = `${scope.kind}:${scope.id}`;
    const bucket = byScope.get(key) ?? { scope, list: [] };
    bucket.list.push(entry);
    byScope.set(key, bucket);
  }
  for (const { scope, list } of byScope.values()) {
    await appendEntries(spindle, scope, list, userId);
  }

  const updatedProposal: ProposedChange = {
    ...proposal,
    status: "accepted",
    appliedEditIds: editEntries.map((e) => e.id),
    updatedAt: Date.now(),
  };
  delete updatedProposal.error;

  return { updatedProposal, editEntries, refreshCharacters, refreshChats };
}

async function attachOrDetachBook(
  spindle: SpindleAPI,
  userId: string,
  bookId: string,
  scope: "character" | "chat" | "global",
  action: "attach" | "detach",
  targetId: string | undefined,
  sessionCharId: string | null,
  pinnedChatId: string | null,
): Promise<{ scope: ScopeRef; rec: EditRecord } | null> {
  if (scope === "character") {
    const char = await resolveTargetCharacter(spindle, userId, targetId, sessionCharId);
    if (!char) throw new Error("No target character found to attach lorebook.");
    const current = (char.world_book_ids ?? []).filter((v): v is string => typeof v === "string");
    const next = action === "attach"
      ? (current.includes(bookId) ? current : [...current, bookId])
      : current.filter((x) => x !== bookId);
    if (JSON.stringify(current) === JSON.stringify(next)) return null;
    await spindle.characters.update(char.id, { world_book_ids: next }, userId);
    const sc = characterScope(char.id);
    return {
      scope: sc,
      rec: {
        op: "edit",
        surface: "character_field",
        surfaceId: char.id,
        surfaceLabel: char.name,
        field: "world_book_ids",
        before: JSON.stringify(current),
        after: JSON.stringify(next),
        valueEncoding: "json",
        scope: sc,
      },
    };
  }
  if (scope === "chat") {
    const active = await spindle.chats.getActive(userId).catch(() => null);
    const chatId = targetId ?? pinnedChatId ?? active?.id;
    if (!chatId) throw new Error("No active chat found to attach lorebook.");
    const chat = await spindle.chats.get(chatId, userId);
    if (!chat) throw new Error(`Chat "${chatId}" not found.`);
    const idsOf = (raw: unknown) => (Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : []);
    const current = idsOf((chat.metadata ?? {})["chat_world_book_ids"]);
    const next = action === "attach"
      ? (current.includes(bookId) ? current : [...current, bookId])
      : current.filter((x) => x !== bookId);
    if (JSON.stringify(current) === JSON.stringify(next)) return null;
    await updateChatMetadataKey(spindle, chatId, "chat_world_book_ids", () => next, userId);
    const sc: ScopeRef = { kind: "chat", id: chatId };
    return {
      scope: sc,
      rec: {
        op: "edit",
        surface: "chat_message",
        surfaceId: chatId,
        surfaceLabel: "Chat lorebooks",
        field: "world_book_ids",
        before: encodeScalar("world_book_ids", current),
        after: encodeScalar("world_book_ids", next),
        valueEncoding: "json",
        scope: sc,
      },
    };
  }

  const current = await spindle.world_books.getGlobal(userId);
  const has = current.includes(bookId);
  if (action === "attach" && !has) {
    const next = await spindle.world_books.activateGlobal(bookId, userId);
    const sc: ScopeRef = { kind: "settings", id: "global-lorebooks" };
    return {
      scope: sc,
      rec: {
        op: "edit",
        surface: "world_book",
        surfaceId: "global-lorebooks",
        surfaceLabel: "Global lorebooks",
        field: "world_book_ids",
        before: JSON.stringify(current),
        after: JSON.stringify(next),
        valueEncoding: "json",
        scope: sc,
      },
    };
  }
  if (action === "detach" && has) {
    const next = await spindle.world_books.deactivateGlobal(bookId, userId);
    const sc: ScopeRef = { kind: "settings", id: "global-lorebooks" };
    return {
      scope: sc,
      rec: {
        op: "edit",
        surface: "world_book",
        surfaceId: "global-lorebooks",
        surfaceLabel: "Global lorebooks",
        field: "world_book_ids",
        before: JSON.stringify(current),
        after: JSON.stringify(next),
        valueEncoding: "json",
        scope: sc,
      },
    };
  }
  return null;
}

export interface ReviseProposalParams {
  readonly spindle: SpindleAPI;
  readonly userId: string;
  readonly sessionCharId: string | null;
  readonly pinnedChatId: string | null;
  readonly settings: AgentSettings;
  readonly proposal: ProposedChange;
  readonly instructions: string;
  readonly connectionId?: string | undefined;
  readonly parameters?: Record<string, unknown> | undefined;
  readonly reasoning?: import("lumiverse-spindle-types").GenerationReasoningOverrideDTO | undefined;
}

export async function reviseProposalWithAi(params: ReviseProposalParams): Promise<ProposedChange> {
  const { spindle, userId, sessionCharId, pinnedChatId, proposal, instructions } = params;
  const char = await resolveTargetCharacter(spindle, userId, null, sessionCharId);
  const contextLine = char
    ? `Active character: ${char.name} (id: ${char.id}).`
    : "No character focused.";
  const systemMsg = [
    "You are revising a single staged SillyTavern edit proposal based on the user's custom instructions.",
    "Preserve the exact `kind` and target identifiers (`characterId`, `bookId`, `entryId`, `messageId`, `index`, `field`, etc.) unless the instructions explicitly require changing them.",
    "Return ONLY one JSON object representing the revised proposal wrapped in <lumi_proposal> and </lumi_proposal> tags, with no extra markdown commentary.",
    contextLine,
  ].join("\n");

  const userPrompt = [
    "Current proposed change JSON:",
    JSON.stringify(proposal, null, 2),
    "",
    "User modification instructions:",
    instructions.trim(),
    "",
    "Output the revised JSON inside <lumi_proposal>...</lumi_proposal>.",
  ].join("\n");

  const messages: LlmMessage[] = [
    { role: "system", content: systemMsg },
    { role: "user", content: userPrompt },
  ];

  let fullText = "";
  for await (const ev of runLlmStream(spindle, {
    messages,
    tools: [],
    ...(params.connectionId ? { connectionId: params.connectionId } : {}),
    ...(params.parameters ? { parameters: params.parameters } : {}),
    ...(params.reasoning ? { reasoning: params.reasoning } : {}),
    stream: params.settings.streamResponses,
    userId,
  })) {
    if (ev.type === "done") {
      fullText = ev.response.content;
    }
  }

  const tagMatch = /<lumi_proposal\b[^>]*>([\s\S]*?)<\/lumi_proposal>/i.exec(fullText)
    ?? /```(?:json)?\s*\n?([\s\S]*?)```/i.exec(fullText);
  const rawJson = (tagMatch ? tagMatch[1] : fullText) ?? "";
  let parsed: unknown;
  try {
    parsed = parseJsonPermissive(rawJson);
  } catch (err) {
    throw new Error(`Could not parse revised proposal JSON: ${(err as Error).message}`);
  }
  const normalized = normalizeOneProposal(parsed);
  if (!normalized) {
    throw new Error("The AI returned a proposal shape that could not be applied.");
  }
  const hydratedList = await hydrateProposalBeforeSnapshots(spindle, userId, sessionCharId, pinnedChatId, [normalized]);
  const revised = hydratedList[0] ?? normalized;
  return {
    ...revised,
    id: proposal.id,
    status: "pending",
    updatedAt: Date.now(),
  };
}
