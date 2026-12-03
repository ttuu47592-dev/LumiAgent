import express from "express";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

interface OpenAIMessage {
  role: string;
  content: unknown;
  tool_calls?: Array<{ id: string; function?: { name: string; arguments: string } }>;
  tool_call_id?: string;
  name?: string;
}

interface OpenAITool {
  type?: string;
  function?: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

function sendOpenAISseChunk(
  res: express.Response,
  delta: Record<string, unknown>,
  finishReason: string | null = null,
): void {
  const payload = {
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function sanitizeSchemaForGemini(schema: unknown): unknown {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeSchemaForGemini);
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const allowed = new Set([
    "type",
    "description",
    "enum",
    "items",
    "properties",
    "required",
    "nullable",
  ]);
  for (const [k, v] of Object.entries(src)) {
    if (!allowed.has(k)) continue;
    if (k === "type" && Array.isArray(v)) {
      const nonNull = v.find((t) => t !== "null") ?? "string";
      out["type"] = String(nonNull);
      if (v.includes("null")) out["nullable"] = true;
      continue;
    }
    if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = sanitizeSchemaForGemini(pv);
      }
      out[k] = props;
      continue;
    }
    out[k] = k === "items" ? sanitizeSchemaForGemini(v) : v;
  }
  return out;
}

function toGeminiContents(messages: readonly OpenAIMessage[]): {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
} {
  const systemTexts: string[] = [];
  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];
  const callNames = new Map<string, string>();

  for (const m of messages) {
    if (m.role === "system") {
      const txt = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
      if (txt) systemTexts.push(txt);
      continue;
    }
    if (m.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (typeof m.content === "string" && m.content) parts.push({ text: m.content });
      for (const tc of m.tool_calls ?? []) {
        const fnName = tc.function?.name ?? "";
        if (!fnName) continue;
        if (tc.id) callNames.set(tc.id, fnName);
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(tc.function?.arguments ?? "{}") as Record<string, unknown>;
        } catch {
          args = {};
        }
        parts.push({ functionCall: { name: fnName, args } });
      }
      if (parts.length > 0) contents.push({ role: "model", parts });
      continue;
    }
    if (m.role === "tool") {
      const fnName = m.name ?? (m.tool_call_id ? callNames.get(m.tool_call_id) : undefined) ?? "tool";
      const resultText = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
      contents.push({
        role: "user",
        parts: [{ functionResponse: { name: fnName, response: { result: resultText } } }],
      });
      continue;
    }
    const parts: Array<Record<string, unknown>> = [];
    if (typeof m.content === "string") {
      parts.push({ text: m.content });
    } else if (Array.isArray(m.content)) {
      for (const item of m.content as Array<{ type?: string; text?: string; image_url?: { url?: string } }>) {
        if (item.type === "image_url" && item.image_url?.url?.startsWith("data:")) {
          const comma = item.image_url.url.indexOf(",");
          const meta = item.image_url.url.slice(5, comma);
          const mimeType = meta.split(";")[0] ?? "image/png";
          const data = item.image_url.url.slice(comma + 1);
          parts.push({ inlineData: { mimeType, data } });
        } else {
          parts.push({ text: item.text ?? "" });
        }
      }
    }
    if (parts.length > 0) contents.push({ role: "user", parts });
  }

  return {
    ...(systemTexts.length > 0 ? { systemInstruction: { parts: [{ text: systemTexts.join("\n\n") }] } } : {}),
    contents,
  };
}

async function handleChatCompletion(req: express.Request, res: express.Response): Promise<void> {
  const body = (req.body ?? {}) as {
    messages?: OpenAIMessage[];
    tools?: OpenAITool[];
    model?: string;
    temperature?: number;
    max_tokens?: number;
  };
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey) {
    const notice =
      "LumiAgent is running inside the SillyTavern preview harness without an upstream API key. " +
      "Install this repository as a SillyTavern extension to run directly against your SillyTavern API connections.";
    sendOpenAISseChunk(res, { content: notice });
    sendOpenAISseChunk(res, {}, "stop");
    res.write("data: [DONE]\n\n");
    res.end();
    return;
  }

  const rawModel = String(body.model ?? "");
  const model = rawModel.startsWith("gemini") ? rawModel : "gemini-2.5-flash";
  const { systemInstruction, contents } = toGeminiContents(body.messages ?? []);
  const functionDeclarations = (body.tools ?? [])
    .filter((t) => t.function?.name)
    .map((t) => ({
      name: t.function!.name,
      description: (t.function!.description ?? "").slice(0, 1024),
      parameters: sanitizeSchemaForGemini(t.function!.parameters ?? { type: "object", properties: {} }),
    }));

  const geminiPayload: Record<string, unknown> = {
    contents,
    ...(systemInstruction ? { systemInstruction } : {}),
    ...(functionDeclarations.length > 0 ? { tools: [{ functionDeclarations }] } : {}),
    generationConfig: {
      temperature: typeof body.temperature === "number" ? body.temperature : 0.7,
      maxOutputTokens: typeof body.max_tokens === "number" ? body.max_tokens : 4096,
    },
  };

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const upstream = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(geminiPayload),
  });

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => upstream.statusText);
    sendOpenAISseChunk(res, { content: `Upstream model error (${upstream.status}): ${errText}` });
    sendOpenAISseChunk(res, {}, "stop");
    res.write("data: [DONE]\n\n");
    res.end();
    return;
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let toolIndex = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const raw = line.slice(5).trim();
      if (!raw || raw === "[DONE]") continue;
      try {
        const parsed = JSON.parse(raw) as {
          candidates?: Array<{
            finishReason?: string;
            content?: { parts?: Array<{ text?: string; thought?: boolean; functionCall?: { name: string; args?: Record<string, unknown> } }> };
          }>;
        };
        const cand = parsed.candidates?.[0];
        if (!cand) continue;
        for (const part of cand.content?.parts ?? []) {
          if (part.functionCall) {
            const idx = toolIndex++;
            sendOpenAISseChunk(res, {
              tool_calls: [{
                index: idx,
                id: `call_${idx}_${Date.now().toString(36)}`,
                type: "function",
                function: {
                  name: part.functionCall.name,
                  arguments: JSON.stringify(part.functionCall.args ?? {}),
                },
              }],
            });
          } else if (typeof part.text === "string" && part.text.length > 0) {
            if (part.thought) sendOpenAISseChunk(res, { reasoning_content: part.text });
            else sendOpenAISseChunk(res, { content: part.text });
          }
        }
      } catch {
        /* ignore incomplete SSE lines */
      }
    }
  }

  sendOpenAISseChunk(res, {}, toolIndex > 0 ? "tool_calls" : "stop");
  res.write("data: [DONE]\n\n");
  res.end();
}

async function main(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: "15mb" }));

  const here = dirname(fileURLToPath(import.meta.url));
  const rootDir = resolve(here, "..");
  const publicDir = resolve(rootDir, "public");

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, mode: "sillytavern-preview" });
  });

  app.get("/manifest.json", (_req, res) => {
    res.sendFile(resolve(rootDir, "manifest.json"));
  });

  app.use("/assets", express.static(resolve(rootDir, "assets")));

  app.get("/index.js", (_req, res) => {
    const bundlePath = resolve(rootDir, "index.js");
    if (!existsSync(bundlePath)) {
      res.status(404).send("Missing index.js bundle");
      return;
    }
    res.type("application/javascript; charset=utf-8");
    res.sendFile(bundlePath);
  });

  // SillyTavern endpoint stubs for browser harness compatibility.
  app.post("/api/characters/merge-attributes", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/characters/edit", (_req, res) => {
    res.json({ ok: true });
  });

  app.post("/api/characters/create", (_req, res) => {
    res.json({ avatar: `char_${Date.now().toString(36)}.png` });
  });

  app.post("/api/characters/chats", (_req, res) => {
    res.json([]);
  });

  app.post("/api/sd/models", (_req, res) => {
    res.json([{ value: "preview-sdxl", text: "Preview SDXL" }]);
  });

  app.post("/api/sd/generate", (_req, res) => {
    res.json({
      format: "png",
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    });
  });

  app.post("/api/backends/chat-completions/generate", (req, res) => {
    void handleChatCompletion(req, res).catch((err) => {
      console.error("[lumiagent] chat completion error:", err);
      if (!res.headersSent) res.status(500).json({ error: (err as Error).message });
      else res.end();
    });
  });

  app.use(express.static(publicDir));

  app.get(/.*/, (_req, res) => {
    res.sendFile(resolve(publicDir, "index.html"));
  });

  const port = Number(process.env["PORT"] ?? 3000);
  app.listen(port, "0.0.0.0", () => {
    console.log(`[lumiagent] SillyTavern preview server listening on http://0.0.0.0:${port}`);
  });
}

main().catch((err) => {
  console.error("[lumiagent] fatal startup error:", err);
  process.exit(1);
});
