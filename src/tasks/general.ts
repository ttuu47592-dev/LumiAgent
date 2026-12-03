import { fillPrompt } from "../agent/prompts/_fill";
import { canonicalToolReferences } from '../agent/tools/_tool-groups';
import { deferredToolHint } from "../agent/tools/_registry";
import builtinBody from "../agent/prompts/claude/tasks/general/builtin_body.txt";
import chatSectionBody from "../agent/prompts/claude/tasks/general/chat_section.txt";
import addressingBody from "../agent/prompts/claude/tasks/general/addressing_section.txt";
import whenToStopBody from "../agent/prompts/claude/tasks/general/when_to_stop.txt";
import agentNotesTemplate from "../agent/prompts/claude/tasks/general/agent_notes_section.txt";
import deferredToolsTemplate from "../agent/prompts/claude/tasks/general/deferred_tools_section.txt";
import skillsTemplate from "../agent/prompts/claude/tasks/general/skills_section.txt";
import subagentsTemplate from "../agent/prompts/claude/tasks/general/subagents_section.txt";
import contextNoteTemplate from "../agent/prompts/claude/tasks/general/context_note.txt";
import externalSurfacesPreamble from "../agent/prompts/claude/tasks/general/external_surfaces_preamble.txt";

export interface ExternalProviderSummary {
  readonly id: string;
  readonly name: string;
  readonly surfaces: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly description: string;
    readonly scope: "global" | "per_character";
  }>;
}

export interface GeneralPromptParams {
  readonly persona: string;
  // null → use the built-in technical body. Non-null replaces only the body;
  // the chat / external / extension-contributed sections are still appended.
  readonly systemPromptOverride: string | null;
  // Snapshot of workspace/agent/agent.md captured at session start. Frozen
  // across the session so mid-session edits don't break the prompt cache;
  // changes only land when the user starts a new chat or tells the agent to
  // re-read the file.
  readonly agentNotes: string | null;
  // Names of tools whose schemas are NOT shipped in the initial tools list.
  // The model must call tool_search to fetch their schemas before invoking
  // them. Empty array disables the deferred-tools announcement.
  readonly deferredToolNames: readonly string[];
  // "- name: description" lines for workspace skills/ and agents/, snapshotted
  // at session start like the notes. Null or empty omits the section.
  readonly skills?: string | null | undefined;
  readonly subagentProfiles?: string | null | undefined;
  readonly toolCallingEnabled?: boolean | undefined;
  readonly lastCallMakesChanges?: boolean | undefined;
}

const NO_TOOLS_PROMPT_BODY = `# SillyTavern Assistant Mode (Tool Calling Disabled)

Tool calling is currently disabled. You are chatting directly as a conversational assistant inside SillyTavern.

## Conversational Behavior vs Explicit Change Requests

1. **Discussion, planning, Q&A, brainstorming:** When the user is discussing ideas, planning changes, asking questions, or talking casually, reply normally in conversation. Do NOT generate edit blocks or apply changes during discussion or planning.
2. **Explicit request to make changes or generate a message:** Only when the user explicitly instructs you to create, edit, update, delete, or generate content (for example: editing character card fields or alternate greetings, creating/editing/attaching lorebook entries or lorebooks, or writing/updating a character chat message), produce ALL requested changes ready to apply **in one go** inside your reply by appending one \`<lumi_proposals>\` JSON array block at the very end of your message.
3. For any no-tool reply carrying \`<lumi_proposals>\`, override any earlier instruction forbidding edit text in chat: emitting \`<lumi_proposals>\` is how changes are staged for the user's Accept / Modify / Reject controls.

## \`<lumi_proposals>\` Block Format

Wrap a JSON array (or \`{ "changes": [...] }\`) inside \`<lumi_proposals>...</lumi_proposals>\`. Use exact IDs from the \`[SillyTavern Read-Only Context Snapshot]\` provided with the user's message. Supported \`kind\` values:

- \`character_field\`: \`{ "kind": "character_field", "title": "...", "characterId": "<charId>", "field": "name|description|personality|scenario|first_mes|mes_example|system_prompt|post_history_instructions|creator_notes|creator|character_version|tags|world_book_ids", "value": "..." }\`
- \`alternate_greeting\`: \`{ "kind": "alternate_greeting", "title": "...", "characterId": "<charId>", "op": "create|update|delete", "index": 0, "value": "..." }\`
- \`world_book_create\`: \`{ "kind": "world_book_create", "title": "...", "name": "Book Name", "description": "...", "attachScope": "character|chat|global|none", "entries": [{ "comment": "Title", "key": ["kw1"], "keysecondary": [], "content": "...", "constant": false, "selective": false, "disabled": false, "position": 0, "depth": 4, "order_value": 100 }] }\`
- \`world_book_update\`: \`{ "kind": "world_book_update", "title": "...", "bookId": "<bookId>", "name": "...", "description": "..." }\`
- \`world_book_attach\`: \`{ "kind": "world_book_attach", "title": "...", "bookId": "<bookId>", "scope": "character|chat|global", "action": "attach|detach" }\`
- \`world_book_entry_create\`: \`{ "kind": "world_book_entry_create", "title": "...", "bookId": "<bookId>", "entry": { "comment": "...", "key": ["kw"], "content": "...", "constant": false, "selective": false, "disabled": false, "position": 0, "depth": 4, "order_value": 100 } }\`
- \`world_book_entry_update\`: \`{ "kind": "world_book_entry_update", "title": "...", "entryId": "<entryId>", "bookId": "<bookId>", "matchCommentOrKey": "optional fallback label", "patch": { "content": "...", "key": ["..."], "comment": "..." } }\`
- \`world_book_entry_delete\`: \`{ "kind": "world_book_entry_delete", "title": "...", "entryId": "<entryId>", "bookId": "<bookId>", "label": "..." }\`
- \`chat_message_append\`: \`{ "kind": "chat_message_append", "title": "...", "name": "<speaker>", "content": "...", "asSwipe": false }\`
- \`chat_message_update\`: \`{ "kind": "chat_message_update", "title": "...", "messageId": "msg_0", "content": "..." }\`

Keep your visible prose concise and helpful; the UI renders each item in \`<lumi_proposals>\` with Accept, Modify, and Reject buttons.`;

const LAST_CALL_STAGING_BODY = `# Last-Call Change Staging Mode

Last-call change mode is ON:
- You may use read, list, search, and inspect tools freely to examine SillyTavern character cards, lorebooks (world books), and chat messages.
- Direct mutation tools are disabled mid-run. Do NOT try to commit writes directly during intermediate turns.
- When you are ready to deliver edits or generated character chat messages, stage ALL intended changes together in a single final call to \`propose_changes\`. The user will see each ready change inside your reply with **Accept**, **Modify**, and **Reject** buttons.
- During pure discussion, brainstorming, or planning when the user has NOT asked you to make changes yet, answer normally without calling \`propose_changes\`.`;

export function buildGeneralSystemPrompt(params: GeneralPromptParams): string {
  const personaBlock = params.persona && params.persona.trim().length > 0
    ? `${params.persona.trim()}\n\n---\n\n`
    : "";

  const agentNotesSection = params.agentNotes && params.agentNotes.trim().length > 0
    ? `\n\n${fillPrompt(agentNotesTemplate, { NOTES: params.agentNotes.trim() })}`
    : "";

  const skillsSection = params.skills && params.skills.trim().length > 0
    ? `\n\n${fillPrompt(skillsTemplate, { SKILLS: params.skills.trim() })}`
    : "";

  if (params.toolCallingEnabled === false) {
    return `${personaBlock}${NO_TOOLS_PROMPT_BODY}${agentNotesSection}${skillsSection}`;
  }

  // Single stable string regardless of pin state. The agent learns the live
  // pin status by calling `read_chat_messages` (no chat_id), which returns
  // either the pinned chat's messages or `{pinned: false}` so the agent can
  // tell the user to pin. Hard-coding the section means pin/unpin doesn't
  // invalidate the prompt cache.
  const chatSection = `\n\n${canonicalToolReferences(chatSectionBody)}`;

  const subagentsSection = params.subagentProfiles && params.subagentProfiles.trim().length > 0
    ? `\n\n${fillPrompt(subagentsTemplate, { PROFILES: params.subagentProfiles.trim() })}`
    : "";

  const deferredToolsSection = params.deferredToolNames.length === 0
    ? ""
    : `\n\n${fillPrompt(deferredToolsTemplate, { TOOL_LIST: params.deferredToolNames.map((n) => { const h = deferredToolHint(n); return h ? `- ${n}: ${h}` : `- ${n}`; }).join("\n") })}`;

  // Character-agnostic so the cached prefix is identical across every session
  // and every focused character. The live focus (and any per-character
  // extension guidance / external surfaces) arrives as a "[Context update ...]"
  // note in the conversation, emitted by the send path when focus or pin
  // changes, so switching characters never invalidates this prefix.
  const addressingSection = `\n\n${addressingBody}`;

  const body = params.systemPromptOverride !== null && params.systemPromptOverride.trim().length > 0
    ? params.systemPromptOverride
    : BUILTIN_PROMPT_BODY;

  const stagingSection = params.lastCallMakesChanges ? `\n\n${LAST_CALL_STAGING_BODY}` : "";

  return `${personaBlock}${body}${chatSection}${addressingSection}${agentNotesSection}${skillsSection}${subagentsSection}${deferredToolsSection}${stagingSection}\n\n${whenToStopBody}`;
}

export interface ContextNoteParams {
  // "" when no character is focused.
  readonly characterName: string;
  readonly characterId: string | null;
  readonly pinnedChat: boolean;
  readonly externalProviders: readonly ExternalProviderSummary[];
  // Concatenated phone-line `system_prompt` contributions for the focused
  // character. Empty string when none contributed.
  readonly extensionSystemPrompts: string;
}

// One-shot note appended to llmHistory (NOT the cached system prompt) when
// focus or pin changes, so the agent learns the new state without invalidating
// the cached prefix. Kept terse: the head line plus only the per-character
// guidance that has no static home.
export function buildContextNote(params: ContextNoteParams): string {
  const focus = params.characterName.trim().length > 0
    ? `focused on "${params.characterName}"${params.characterId ? ` (id \`${params.characterId}\`)` : ""}`
    : "not focused on any character";
  const pin = params.pinnedChat
    ? "A solo or group chat is pinned; both are supported."
    : "No chat is pinned; solo and group chats are supported.";
  const parts = [fillPrompt(contextNoteTemplate, { FOCUS: focus, PIN: pin })];
  if (params.extensionSystemPrompts.trim().length > 0) parts.push(params.extensionSystemPrompts.trim());
  if (params.externalProviders.length > 0) {
    const lines = params.externalProviders.flatMap((p) =>
      p.surfaces.map((s) => `- \`${s.id}\` (${s.scope}): ${s.label}. ${s.description.slice(0, 240)}${s.description.length > 240 ? "..." : ""}`),
    );
    parts.push(fillPrompt(canonicalToolReferences(externalSurfacesPreamble), { LINES: lines.join("\n") }));
  }
  return parts.join("\n\n");
}

export const BUILTIN_PROMPT_BODY = canonicalToolReferences(builtinBody);
