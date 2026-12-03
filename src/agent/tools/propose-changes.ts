import { z } from "zod";
import { defineTool } from "./_framework";
import { hydrateProposalBeforeSnapshots, normalizeProposedChanges } from "../proposals";

const inputSchema = z.object({
  summary: z.string().optional(),
  changes: z.array(z.record(z.string(), z.unknown())).min(1),
});

export const proposeChangesTool = defineTool({
  name: "propose_changes",
  description:
    "Stage ready-to-apply SillyTavern edits or generated chat messages on your final call so the user can Accept, Modify, or Reject each change inline. Calling this ends the current turn cleanly after presenting the staged changes.",
  inputSchema,
  jsonSchema: {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description: "Short overview of the staged changes.",
      },
      changes: {
        type: "array",
        description:
          "List of SillyTavern change objects. Supported kinds: character_field, alternate_greeting, world_book_create, world_book_update, world_book_attach, world_book_entry_create, world_book_entry_update, world_book_entry_delete, chat_message_append, chat_message_update.",
        items: {
          type: "object",
          properties: {
            kind: {
              type: "string",
              enum: [
                "character_field",
                "alternate_greeting",
                "world_book_create",
                "world_book_update",
                "world_book_attach",
                "world_book_entry_create",
                "world_book_entry_update",
                "world_book_entry_delete",
                "chat_message_append",
                "chat_message_update",
              ],
            },
            title: { type: "string" },
            summary: { type: "string" },
            characterId: { type: "string" },
            field: { type: "string" },
            value: {},
            op: { type: "string", enum: ["create", "update", "delete"] },
            index: { type: "integer" },
            bookId: { type: "string" },
            bookName: { type: "string" },
            name: { type: "string" },
            description: { type: "string" },
            attachScope: { type: "string", enum: ["character", "chat", "global", "none"] },
            scope: { type: "string", enum: ["character", "chat", "global"] },
            action: { type: "string", enum: ["attach", "detach"] },
            targetId: { type: "string" },
            entries: { type: "array", items: { type: "object" } },
            entry: { type: "object" },
            entryId: { type: "string" },
            matchCommentOrKey: { type: "string" },
            patch: { type: "object" },
            chatId: { type: "string" },
            messageId: { type: "string" },
            content: { type: "string" },
            asSwipe: { type: "boolean" },
            targetMessageId: { type: "string" },
          },
          required: ["kind"],
        },
      },
    },
    required: ["changes"],
  },
  requiresCharacter: false,
  execute: async (input, ctx) => {
    const normalized = normalizeProposedChanges(input.changes);
    if (normalized.length === 0) {
      return {
        content: "Error: [INVALID_INPUT] None of the items in `changes` matched a valid change proposal shape. Provide valid `kind` and target/content fields.",
        isError: true,
      };
    }
    const hydrated = await hydrateProposalBeforeSnapshots(
      ctx.spindle,
      ctx.userId,
      ctx.characterId || null,
      ctx.pinnedChatId,
      normalized,
    );
    ctx.stageProposals?.(hydrated);
    ctx.stopAfterTurn?.();
    return {
      content: JSON.stringify({
        ok: true,
        staged: hydrated.length,
        summary: input.summary ?? "",
        titles: hydrated.map((p) => p.title),
        note: "Changes are staged in the reply with Accept / Modify / Reject buttons. Summarize briefly for the user.",
      }),
    };
  },
});
