import { createSillyTavernSpindle } from "./host/sillytavern-spindle";
import { createSillyTavernFrontend } from "./host/sillytavern-frontend";
import type { STContext } from "./host/sillytavern-types";

function getStContext(): STContext {
  const st = window.SillyTavern?.getContext?.();
  if (!st) {
    throw new Error("SillyTavern context is not initialized.");
  }
  return st;
}

function waitForDomReady(): Promise<void> {
  if (document.readyState !== "loading") return Promise.resolve();
  return new Promise((resolve) => {
    document.addEventListener("DOMContentLoaded", () => resolve(), { once: true });
  });
}

async function waitForSillyTavernContext(timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (typeof window.SillyTavern?.getContext === "function") {
      try {
        const ctx = window.SillyTavern.getContext();
        if (ctx && typeof ctx === "object") return;
      } catch {
        /* retry until SillyTavern finishes initializing */
      }
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Timed out waiting for SillyTavern.getContext().");
}

async function boot(): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  if (g["__lumiagentInitialized"]) return;
  g["__lumiagentInitialized"] = true;

  await waitForDomReady();
  await waitForSillyTavernContext();

  const transport = createSillyTavernSpindle(getStContext);
  let hydratePromise: Promise<void> | null = null;
  const ensureHydrated = (): Promise<void> => {
    if (!hydratePromise) hydratePromise = transport.hydrateStorage();
    return hydratePromise;
  };

  g["__lumiagentBackup"] = {
    exportJson: async () => {
      await ensureHydrated();
      return transport.exportBackupJson();
    },
    importJson: async (rawJson: string) => {
      await ensureHydrated();
      return transport.importBackupJson(rawJson);
    },
  };

  let teardown: (() => void) | null = null;
  let runtimePromise: Promise<void> | null = null;
  const ensureRuntimeReady = (): Promise<void> => {
    if (!runtimePromise) {
      runtimePromise = (async () => {
        await ensureHydrated();
        // Backend modules register top-level listeners against globalThis.spindle on import.
        g["spindle"] = transport.spindle;
        await import("./backend");
        const { setup } = await import("./frontend");
        teardown = setup(ctx);
      })();
    }
    return runtimePromise;
  };

  const { ctx, cleanup } = createSillyTavernFrontend(transport, getStContext, { ensureRuntimeReady });

  window.addEventListener("pagehide", () => {
    try {
      teardown?.();
    } finally {
      cleanup();
    }
  });
}

boot().catch((err) => {
  console.error("[lumiagent] SillyTavern extension startup failed:", err);
});
