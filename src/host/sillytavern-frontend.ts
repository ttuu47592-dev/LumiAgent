import type {
  SpindleConfirmOptions,
  SpindleConfirmResult,
  SpindleContextMenuOptions,
  SpindleContextMenuResult,
  SpindleDrawerTabHandle,
  SpindleDrawerTabOptions,
  SpindleFrontendContext,
  SpindleManifest,
  SpindleModalHandle,
  SpindleModalOptions,
  SpindleUploadFile,
} from "lumiverse-spindle-types";
import spindleManifest from "../../spindle.json";
import { ICON_LUMIAGENT } from "../ui/icons";
import type { SillyTavernTransport } from "./sillytavern-spindle";
import type { STContext } from "./sillytavern-types";

const HOST_CSS = `
:root {
  --lumiverse-bg: color-mix(in srgb, var(--SmartThemeChatTintColor, #121216) 92%, #121216);
  --lumiverse-bg-dark: color-mix(in srgb, var(--SmartThemeChatTintColor, #0c0c10) 96%, #08080c);
  --lumiverse-bg-deep: #09090d;
  --lumiverse-bg-elevated: color-mix(in srgb, var(--SmartThemeBlurTintColor, #191920) 92%, #191920);
  --lumiverse-bg-hover: rgba(255, 255, 255, 0.08);
  --lumiverse-bg-subtle: color-mix(in srgb, var(--SmartThemeBlurTintColor, #16161c) 88%, #16161c);
  --lumiverse-surface-alt: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 16%, transparent);

  --lumiverse-border: var(--SmartThemeBorderColor, rgba(255, 255, 255, 0.14));
  --lumiverse-border-hover: rgba(255, 255, 255, 0.28);
  --lumiverse-border-light: var(--SmartThemeBorderColor, rgba(255, 255, 255, 0.2));
  --lumiverse-border-subtle: rgba(255, 255, 255, 0.07);

  --lumiverse-primary: var(--SmartThemeQuoteColor, #9370db);
  --lumiverse-primary-hover: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 84%, #ffffff);
  --lumiverse-primary-muted: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 55%, transparent);
  --lumiverse-primary-text: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 60%, #ffffff);
  --lumiverse-primary-contrast: #ffffff;
  --lumiverse-primary-010: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 10%, transparent);
  --lumiverse-primary-015: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 15%, transparent);
  --lumiverse-primary-020: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 20%, transparent);

  --lumiverse-secondary: #6c63ff;
  --lumiverse-success: #46c97a;
  --lumiverse-success-015: rgba(70, 201, 122, 0.15);
  --lumiverse-warning: #f0a04b;
  --lumiverse-danger: #ef6368;
  --lumiverse-danger-015: rgba(239, 99, 104, 0.15);
  --lumiverse-danger-050: rgba(239, 99, 104, 0.50);

  --lumiverse-text: var(--SmartThemeBodyColor, #ececf1);
  --lumiverse-text-secondary: var(--SmartThemeEmColor, #b4b4c4);
  --lumiverse-text-muted: color-mix(in srgb, var(--SmartThemeBodyColor, #ececf1) 62%, transparent);
  --lumiverse-text-dim: color-mix(in srgb, var(--SmartThemeBodyColor, #ececf1) 42%, transparent);

  --lumiverse-fill: rgba(255, 255, 255, 0.08);
  --lumiverse-fill-subtle: rgba(255, 255, 255, 0.04);

  --lumiverse-prose-blockquote: color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 45%, transparent);
  --lumiverse-prose-italic: color-mix(in srgb, var(--SmartThemeEmColor, #d5c9f5) 85%, #ffffff);

  --lumiverse-font-family: var(--mainFontFamily, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif);
  --lumiverse-font-mono: var(--monoFontFamily, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);
  --lumiverse-mono: var(--monoFontFamily, ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace);

  --lumiverse-radius-sm: 6px;
  --lumiverse-radius: 8px;
  --lumiverse-radius-md: 10px;
  --lumiverse-radius-lg: 12px;
  --lumiverse-radius-xl: 16px;

  --lumiverse-shadow-sm: 0 2px 8px rgba(0, 0, 0, 0.35);
  --lumiverse-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.5);
  --lumiverse-transition-fast: 140ms ease;
}

.la-st-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 9997;
  opacity: 0;
  pointer-events: none;
  transition: opacity 180ms ease;
}

.la-st-backdrop.is-open {
  opacity: 1;
  pointer-events: auto;
}

.la-st-drawer-shell {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(490px, 100vw);
  z-index: 9998;
  display: flex;
  flex-direction: column;
  background: var(--lumiverse-bg);
  color: var(--lumiverse-text);
  border-left: 1px solid var(--lumiverse-border);
  box-shadow: -12px 0 36px rgba(0, 0, 0, 0.48);
  backdrop-filter: blur(var(--SmartThemeBlurStrength, 8px));
  transform: translateX(102%);
  transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}

.la-st-drawer-shell.is-open {
  transform: translateX(0);
  pointer-events: auto;
}

.la-st-drawer-chrome {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 34px;
  padding: 0 10px 0 12px;
  background: var(--lumiverse-bg-dark);
  border-bottom: 1px solid var(--lumiverse-border-subtle);
  font-family: var(--lumiverse-font-family);
  font-size: 12px;
  font-weight: 600;
  color: var(--lumiverse-text-secondary);
  flex-shrink: 0;
}

.la-st-drawer-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.la-st-drawer-brand svg {
  width: 15px;
  height: 15px;
  color: var(--lumiverse-primary);
  flex-shrink: 0;
}

.la-st-drawer-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 5px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--lumiverse-text-muted);
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
}

.la-st-drawer-close:hover {
  background: var(--lumiverse-bg-hover);
  color: var(--lumiverse-text);
}

.la-st-drawer-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.la-st-drawer-body > [data-spindle-extension-root] {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.la-drawer,
.la-drawer *,
.la-drawer *::before,
.la-drawer *::after,
.spindle-modal,
.spindle-modal *,
.spindle-ctx-menu,
.spindle-ctx-menu * {
  box-sizing: border-box;
}

#la_st_topbar_btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 4px;
  border-radius: 6px;
  color: var(--SmartThemeBodyColor, #e8e8ef);
  cursor: pointer;
  opacity: 0.78;
  flex-shrink: 0;
  transition: opacity 120ms ease, color 120ms ease, background 120ms ease;
}

#la_st_topbar_btn:hover,
#la_st_topbar_btn.is-active {
  opacity: 1;
  color: var(--SmartThemeQuoteColor, #9370db);
  background: rgba(255, 255, 255, 0.06);
}

#la_st_topbar_btn svg {
  width: 20px;
  height: 20px;
  display: block;
}

#la_st_floating_btn {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 9996;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 9px 13px;
  border-radius: 999px;
  border: 1px solid var(--lumiverse-border-light);
  background: var(--lumiverse-bg-elevated);
  color: var(--lumiverse-text);
  font-family: var(--lumiverse-font-family);
  font-size: 13px;
  font-weight: 600;
  box-shadow: var(--lumiverse-shadow-md);
  cursor: pointer;
}

#la_st_floating_btn:hover {
  border-color: var(--lumiverse-primary);
}

#la_st_floating_btn svg {
  width: 17px;
  height: 17px;
  color: var(--lumiverse-primary);
}

.la-st-ext-icon svg {
  width: 16px;
  height: 16px;
  display: block;
}

.la-st-settings-controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 8px 4px;
}

.la-st-settings-btn {
  padding: 7px 12px;
  border-radius: 6px;
  border: 1px solid var(--lumiverse-border);
  background: var(--lumiverse-primary-015);
  color: var(--lumiverse-text);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  align-self: flex-start;
}

.la-st-settings-btn:hover {
  background: var(--lumiverse-primary-020);
  border-color: var(--lumiverse-primary);
}

.la-st-settings-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
}

.la-st-settings-hint {
  margin: 0;
  font-size: 12px;
  opacity: 0.78;
}

.spindle-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.62);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  z-index: 10003;
}

.spindle-modal {
  width: 420px;
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
  background: var(--lumiverse-bg-elevated);
  color: var(--lumiverse-text);
  border: 1px solid var(--lumiverse-border-light);
  border-radius: var(--lumiverse-radius-lg);
  box-shadow: var(--lumiverse-shadow-md);
  overflow: hidden;
  font-family: var(--lumiverse-font-family);
}

.spindle-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--lumiverse-border);
  background: var(--lumiverse-bg-subtle);
  flex-shrink: 0;
}

.spindle-modal-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--lumiverse-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.spindle-modal-close {
  background: transparent;
  border: 1px solid transparent;
  color: var(--lumiverse-text-muted);
  width: 28px;
  height: 28px;
  border-radius: var(--lumiverse-radius-sm);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.spindle-modal-close:hover {
  background: var(--lumiverse-bg-hover);
  color: var(--lumiverse-text);
}

.spindle-modal-body {
  padding: 14px 16px;
  overflow-y: auto;
  min-height: 0;
  flex: 1 1 auto;
}

.spindle-confirm-message {
  margin: 0 0 16px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--lumiverse-text-secondary);
  white-space: pre-wrap;
}

.spindle-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.spindle-confirm-btn {
  border-radius: var(--lumiverse-radius-sm);
  padding: 6px 14px;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  border: 1px solid var(--lumiverse-border);
  background: transparent;
  color: var(--lumiverse-text);
}

.spindle-confirm-cancel:hover {
  background: var(--lumiverse-bg-hover);
}

.spindle-confirm-ok.is-info {
  background: var(--lumiverse-primary);
  border-color: var(--lumiverse-primary);
  color: var(--lumiverse-primary-contrast);
}

.spindle-confirm-ok.is-warning {
  background: var(--lumiverse-warning);
  border-color: var(--lumiverse-warning);
  color: #141210;
}

.spindle-confirm-ok.is-danger {
  background: var(--lumiverse-danger);
  border-color: var(--lumiverse-danger);
  color: #ffffff;
}

.spindle-confirm-ok.is-success {
  background: var(--lumiverse-success);
  border-color: var(--lumiverse-success);
  color: #0e1711;
}

.spindle-ctx-menu {
  position: fixed;
  z-index: 10005;
  min-width: 170px;
  padding: 5px;
  background: var(--lumiverse-bg-elevated);
  border: 1px solid var(--lumiverse-border-light);
  border-radius: var(--lumiverse-radius-md);
  box-shadow: var(--lumiverse-shadow-md);
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--lumiverse-font-family);
}

.spindle-ctx-item {
  text-align: left;
  background: transparent;
  border: 0;
  color: var(--lumiverse-text);
  padding: 7px 10px;
  border-radius: var(--lumiverse-radius-sm);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
}

.spindle-ctx-item:hover:not(:disabled) {
  background: var(--lumiverse-bg-hover);
}

.spindle-ctx-item.is-active {
  background: var(--lumiverse-primary-015);
  color: var(--lumiverse-primary-text);
}

.spindle-ctx-item.is-danger {
  color: var(--lumiverse-danger);
}

.spindle-ctx-item:disabled {
  opacity: 0.45;
  cursor: default;
}

.spindle-ctx-divider {
  height: 1px;
  margin: 4px 6px;
  background: var(--lumiverse-border);
}
`;

function makeUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createSillyTavernFrontend(
  transport: SillyTavernTransport,
  getStContext: () => STContext,
): {
  ctx: SpindleFrontendContext;
  cleanup(): void;
} {
  const clientId = makeUuid();
  const messageListeners = new Set<(payload: unknown) => void>();
  const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  const activeStyles = new Set<HTMLStyleElement>();
  const openModals: Array<{ backdrop: HTMLElement; dismiss: () => void; persistent: boolean }> = [];
  const activateHandlers = new Set<() => void>();
  let disposed = false;
  let drawerOpen = false;

  // Route staged workspace uploads through in-memory browser staging.
  (globalThis as Record<string, unknown>).__lumiagentStageUpload = (
    file: File,
    onProgress?: (fraction: number) => void,
  ) => transport.stageDirectUpload(file, onProgress);

  const hostStyle = document.createElement("style");
  hostStyle.id = "lumiagent-st-host-style";
  hostStyle.textContent = HOST_CSS;
  document.head.appendChild(hostStyle);
  activeStyles.add(hostStyle);

  const backdrop = document.createElement("div");
  backdrop.className = "la-st-backdrop";
  backdrop.id = "lumiagent-st-backdrop";

  const drawerShell = document.createElement("aside");
  drawerShell.className = "la-st-drawer-shell";
  drawerShell.id = "lumiagent-st-drawer";
  drawerShell.setAttribute("aria-label", "LumiAgent Drawer");
  drawerShell.setAttribute("data-lumiagent-capture-exclude", "");

  const chrome = document.createElement("div");
  chrome.className = "la-st-drawer-chrome";
  const brand = document.createElement("div");
  brand.className = "la-st-drawer-brand";
  brand.innerHTML = `${ICON_LUMIAGENT}<span>LumiAgent</span>`;
  const drawerCloseBtn = document.createElement("button");
  drawerCloseBtn.type = "button";
  drawerCloseBtn.className = "la-st-drawer-close";
  drawerCloseBtn.setAttribute("aria-label", "Close LumiAgent drawer");
  drawerCloseBtn.textContent = "×";
  chrome.append(brand, drawerCloseBtn);

  const drawerBody = document.createElement("div");
  drawerBody.className = "la-st-drawer-body";
  drawerShell.append(chrome, drawerBody);

  document.body.append(backdrop, drawerShell);

  let topbarBtn: HTMLElement | null = null;
  let extMenuItem: HTMLElement | null = null;
  let settingsDrawer: HTMLElement | null = null;
  let floatingBtn: HTMLButtonElement | null = null;

  const setDrawerOpen = (next: boolean): void => {
    drawerOpen = next;
    drawerShell.classList.toggle("is-open", next);
    backdrop.classList.toggle("is-open", next);
    topbarBtn?.classList.toggle("is-active", next);
    topbarBtn?.classList.toggle("selected", next);
    if (next) {
      for (const fn of activateHandlers) {
        try {
          fn();
        } catch {
          /* */
        }
      }
    }
  };

  const toggleDrawer = (): void => setDrawerOpen(!drawerOpen);
  drawerCloseBtn.addEventListener("click", () => setDrawerOpen(false));
  backdrop.addEventListener("click", () => setDrawerOpen(false));

  const mountSillyTavernLaunchers = (): void => {
    const topHolder = document.querySelector("#top-settings-holder");
    if (topHolder) {
      if (floatingBtn) {
        floatingBtn.remove();
        floatingBtn = null;
      }
      if (!document.getElementById("la_st_topbar_btn")) {
        const btn = document.createElement("div");
        btn.id = "la_st_topbar_btn";
        btn.className = "drawer-icon interactable";
        btn.title = "LumiAgent";
        btn.setAttribute("role", "button");
        btn.setAttribute("tabindex", "0");
        btn.setAttribute("aria-label", "Toggle LumiAgent Drawer");
        btn.innerHTML = ICON_LUMIAGENT;
        btn.addEventListener("click", toggleDrawer);
        btn.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            toggleDrawer();
          }
        });
        topHolder.appendChild(btn);
        topbarBtn = btn;
      }
    } else if (!document.getElementById("la_st_floating_btn")) {
      const fb = document.createElement("button");
      fb.id = "la_st_floating_btn";
      fb.type = "button";
      fb.innerHTML = `${ICON_LUMIAGENT}<span>LumiAgent</span>`;
      fb.addEventListener("click", toggleDrawer);
      document.body.appendChild(fb);
      floatingBtn = fb;
    }

    const extMenu = document.querySelector("#extensionsMenu");
    if (extMenu && !document.getElementById("la_st_ext_menu_item")) {
      const item = document.createElement("div");
      item.id = "la_st_ext_menu_item";
      item.className = "list-group-item flex-container flexGap5 interactable";
      const iconWrap = document.createElement("span");
      iconWrap.className = "la-st-ext-icon";
      iconWrap.innerHTML = ICON_LUMIAGENT;
      const label = document.createElement("span");
      label.textContent = "LumiAgent";
      item.append(iconWrap, label);
      item.addEventListener("click", () => setDrawerOpen(true));
      extMenu.appendChild(item);
      extMenuItem = item;
    }

    const settingsRoot =
      document.querySelector("#extensions_settings2") ??
      document.querySelector("#extensions_settings");
    if (settingsRoot && !document.getElementById("la_st_settings_drawer")) {
      const st = getStContext();
      st.extensionSettings ??= {};
      const extCfg = ((st.extensionSettings["lumiagent"] as { openOnStartup?: boolean } | undefined) ??= {});
      const wrap = document.createElement("div");
      wrap.id = "la_st_settings_drawer";
      wrap.className = "extension_container";

      const inline = document.createElement("div");
      inline.className = "inline-drawer";

      const header = document.createElement("div");
      header.className = "inline-drawer-toggle inline-drawer-header";
      header.innerHTML = `<b>LumiAgent</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>`;

      const content = document.createElement("div");
      content.className = "inline-drawer-content";
      content.style.display = "none";

      const controls = document.createElement("div");
      controls.className = "la-st-settings-controls";

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "menu_button la-st-settings-btn";
      openBtn.textContent = "Open LumiAgent Workbench";
      openBtn.addEventListener("click", () => setDrawerOpen(true));

      const checkLabel = document.createElement("label");
      checkLabel.className = "la-st-settings-check";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = Boolean(extCfg.openOnStartup);
      checkbox.addEventListener("change", () => {
        const curSt = getStContext();
        const cfg = ((curSt.extensionSettings["lumiagent"] as { openOnStartup?: boolean } | undefined) ??= {});
        cfg.openOnStartup = checkbox.checked;
        curSt.saveSettingsDebounced?.();
      });
      const checkText = document.createElement("span");
      checkText.textContent = "Open LumiAgent drawer on startup";
      checkLabel.append(checkbox, checkText);

      const hint = document.createElement("p");
      hint.className = "la-st-settings-hint";
      hint.textContent = "Tip: run /lumiagent in chat or click the LumiAgent icon in the top bar.";

      controls.append(openBtn, checkLabel, hint);
      content.appendChild(controls);

      header.addEventListener("click", () => {
        const open = content.style.display !== "none";
        content.style.display = open ? "none" : "block";
      });

      inline.append(header, content);
      wrap.appendChild(inline);
      settingsRoot.appendChild(wrap);
      settingsDrawer = wrap;
    }
  };

  mountSillyTavernLaunchers();

  // Register slash command /lumiagent when SillyTavern's command parser is available.
  const initialSt = getStContext();
  try {
    if (typeof initialSt.registerSlashCommand === "function") {
      initialSt.registerSlashCommand(
        "lumiagent",
        () => {
          toggleDrawer();
          return "";
        },
        [],
        "Toggle the LumiAgent workbench drawer",
      );
    } else if (typeof initialSt.SlashCommandParser?.addCommandObject === "function") {
      initialSt.SlashCommandParser.addCommandObject({
        name: "lumiagent",
        callback: () => {
          toggleDrawer();
          return "";
        },
        helpString: "Toggle the LumiAgent workbench drawer",
      });
    }
  } catch {
    /* command registration is optional */
  }

  initialSt.extensionSettings ??= {};
  const openOnStartup = Boolean(
    (initialSt.extensionSettings["lumiagent"] as { openOnStartup?: boolean } | undefined)?.openOnStartup,
  );
  if (openOnStartup) {
    setDrawerOpen(true);
  }

  const offBackend = transport.registerFrontendReceiver((msg) => {
    for (const fn of messageListeners) {
      try {
        fn(msg);
      } catch (err) {
        console.error("[lumiagent] message listener error:", err);
      }
    }
  });

  const emitFrontendEvent = (event: string, payload: unknown): void => {
    const set = eventListeners.get(event);
    if (!set) return;
    for (const fn of set) {
      try {
        fn(payload);
      } catch (err) {
        console.error("[lumiagent] event handler error:", err);
      }
    }
  };

  // Forward SillyTavern context switches into LumiAgent.
  const stCleanups: Array<() => void> = [];
  const bindStEvent = (evName: string | undefined, handler: () => void): void => {
    if (!evName || !initialSt.eventSource?.on) return;
    initialSt.eventSource.on(evName, handler);
    stCleanups.push(() => {
      initialSt.eventSource?.removeListener?.(evName, handler);
    });
  };

  const stEventTypes = initialSt.eventTypes ?? initialSt.event_types ?? {};
  const onChatOrCharChanged = (): void => {
    const st = getStContext();
    const charIdx = st.characterId !== undefined && st.characterId !== null && st.characterId !== ""
      ? Number(st.characterId)
      : -1;
    const ch = Number.isFinite(charIdx) && charIdx >= 0 ? st.characters?.[charIdx] : undefined;
    emitFrontendEvent("CHAT_SWITCHED", {
      chatId: st.getCurrentChatId?.() ?? st.chatId ?? null,
      characterId: ch?.avatar ?? null,
    });
    void transport.dispatchFrontendMessage({ type: "list_characters" }, clientId);
    void transport.dispatchFrontendMessage({ type: "list_connections" }, clientId);
  };

  bindStEvent(stEventTypes["CHAT_CHANGED"] ?? "chat_id_changed", onChatOrCharChanged);
  bindStEvent(stEventTypes["CHARACTER_PAGE_LOADED"] ?? "character_page_loaded", onChatOrCharChanged);
  bindStEvent(stEventTypes["SETTINGS_UPDATED"] ?? "settings_updated", () => {
    void transport.dispatchFrontendMessage({ type: "list_connections" }, clientId);
  });
  bindStEvent(stEventTypes["APP_READY"] ?? "app_ready", () => {
    mountSillyTavernLaunchers();
    onChatOrCharChanged();
  });

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Escape") return;
    if (openModals.length > 0) {
      const top = openModals[openModals.length - 1];
      if (top && !top.persistent) {
        e.stopPropagation();
        top.dismiss();
      }
      return;
    }
    if (drawerOpen && !drawerShell.querySelector(".la-drawer-expanded")) {
      setDrawerOpen(false);
    }
  };
  document.addEventListener("keydown", onKeyDown);

  const showModal = (options: SpindleModalOptions): SpindleModalHandle => {
    if (openModals.length >= 2) {
      throw new Error("Maximum of 2 stacked modals reached");
    }
    const modalId = makeUuid();
    const persistent = options.persistent ?? false;
    const dismissHandlers = new Set<() => void>();
    let closed = false;

    const modalBackdrop = document.createElement("div");
    modalBackdrop.className = "spindle-modal-backdrop";
    modalBackdrop.style.zIndex = String(10003 + openModals.length);

    const dialog = document.createElement("div");
    dialog.className = "spindle-modal";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    if (options.width) {
      dialog.style.width = `${Math.min(options.width, Math.max(280, window.innerWidth - 32))}px`;
    }
    if (options.maxHeight) {
      dialog.style.maxHeight = `${Math.min(options.maxHeight, Math.max(240, window.innerHeight - 32))}px`;
    }

    const header = document.createElement("div");
    header.className = "spindle-modal-header";
    const titleEl = document.createElement("h3");
    titleEl.className = "spindle-modal-title";
    titleEl.textContent = options.title;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "spindle-modal-close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.textContent = "×";
    header.append(titleEl, closeBtn);

    const body = document.createElement("div");
    body.className = "spindle-modal-body";
    dialog.append(header, body);
    modalBackdrop.appendChild(dialog);

    const dismiss = (): void => {
      if (closed) return;
      closed = true;
      const idx = openModals.findIndex((m) => m.backdrop === modalBackdrop);
      if (idx >= 0) openModals.splice(idx, 1);
      modalBackdrop.remove();
      for (const fn of dismissHandlers) {
        try {
          fn();
        } catch {
          /* */
        }
      }
      dismissHandlers.clear();
    };

    closeBtn.addEventListener("click", dismiss);
    if (!persistent) {
      modalBackdrop.addEventListener("click", (ev) => {
        if (ev.target === modalBackdrop) dismiss();
      });
    }

    openModals.push({ backdrop: modalBackdrop, dismiss, persistent });
    document.body.appendChild(modalBackdrop);

    return {
      root: body,
      modalId,
      dismiss,
      setTitle(title: string) {
        titleEl.textContent = title;
      },
      onDismiss(handler: () => void) {
        dismissHandlers.add(handler);
        return () => {
          dismissHandlers.delete(handler);
        };
      },
    };
  };

  const showConfirm = (options: SpindleConfirmOptions): Promise<SpindleConfirmResult> => {
    return new Promise((resolve) => {
      let resolved = false;
      const finish = (confirmed: boolean): void => {
        if (resolved) return;
        resolved = true;
        resolve({ confirmed });
      };

      const modal = showModal({ title: options.title, width: 420 });
      const msgEl = document.createElement("p");
      msgEl.className = "spindle-confirm-message";
      msgEl.textContent = options.message;

      const actions = document.createElement("div");
      actions.className = "spindle-confirm-actions";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "spindle-confirm-btn spindle-confirm-cancel";
      cancelBtn.textContent = options.cancelLabel ?? "Cancel";

      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      const variant = options.variant ?? "info";
      confirmBtn.className = `spindle-confirm-btn spindle-confirm-ok is-${variant}`;
      confirmBtn.textContent = options.confirmLabel ?? "Confirm";

      cancelBtn.addEventListener("click", () => {
        finish(false);
        modal.dismiss();
      });
      confirmBtn.addEventListener("click", () => {
        finish(true);
        modal.dismiss();
      });
      modal.onDismiss(() => finish(false));

      actions.append(cancelBtn, confirmBtn);
      modal.root.append(msgEl, actions);
      queueMicrotask(() => confirmBtn.focus());
    });
  };

  const showContextMenu = (options: SpindleContextMenuOptions): Promise<SpindleContextMenuResult> => {
    return new Promise((resolve) => {
      let settled = false;
      const menu = document.createElement("div");
      menu.className = "spindle-ctx-menu";
      menu.setAttribute("role", "menu");

      const finish = (selectedKey: string | null): void => {
        if (settled) return;
        settled = true;
        document.removeEventListener("pointerdown", onOutside, true);
        document.removeEventListener("keydown", onEsc, true);
        menu.remove();
        resolve({ selectedKey });
      };

      const onOutside = (e: Event): void => {
        if (!menu.contains(e.target as Node)) finish(null);
      };
      const onEsc = (e: KeyboardEvent): void => {
        if (e.key === "Escape") {
          e.stopPropagation();
          finish(null);
        }
      };

      for (const item of options.items) {
        if (item.type === "divider") {
          const sep = document.createElement("div");
          sep.className = "spindle-ctx-divider";
          menu.appendChild(sep);
          continue;
        }
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "spindle-ctx-item";
        if (item.danger) btn.classList.add("is-danger");
        if (item.active) btn.classList.add("is-active");
        btn.disabled = Boolean(item.disabled);
        btn.textContent = item.label;
        btn.addEventListener("click", () => finish(item.key));
        menu.appendChild(btn);
      }

      document.body.appendChild(menu);
      const rect = menu.getBoundingClientRect();
      const left = Math.max(8, Math.min(options.position.x, window.innerWidth - rect.width - 8));
      const top = Math.max(8, Math.min(options.position.y, window.innerHeight - rect.height - 8));
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;

      window.setTimeout(() => {
        if (!settled) {
          document.addEventListener("pointerdown", onOutside, true);
          document.addEventListener("keydown", onEsc, true);
        }
      }, 0);
    });
  };

  const ctx = {
    uuid: { v4: makeUuid },
    frontendSessionId: clientId,
    files: {
      download(fileId: string): void {
        const entry = transport.getStagedDownloadUrl(fileId);
        if (!entry) return;
        const a = document.createElement("a");
        a.href = entry.url;
        a.download = entry.fileName;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        a.remove();
      },
    },
    host: {
      descriptorVersion: 1 as const,
      lumiverseVersion: "1.3.0",
      extensionInstallationId: "lumiagent-sillytavern",
      capabilities: {
        "theme-authoring-v2": 1,
        "file-transfers-v1": 1,
        "uuid-v1": 1,
        "frontend-uuid-v1": 1,
      },
    },
    locale: {
      get: () => "en" as const,
      subscribe: () => () => {},
    },
    theme: {
      openEditor: () => false,
      assets: {
        getActiveBundleId: () => null,
        createBundle: () => makeUuid(),
        list: async () => [],
        upload: async () => { throw new Error("Theme asset upload unavailable in SillyTavern mode"); },
        update: async () => { throw new Error("Theme asset update unavailable in SillyTavern mode"); },
        delete: async () => {},
        optimizeWebp: async () => { throw new Error("Theme asset optimization unavailable in SillyTavern mode"); },
        getBytes: async () => new Uint8Array(0),
      },
      packs: {
        exportDraft: async () => new Uint8Array(0),
        importArchive: async () => { throw new Error("Theme packs unavailable in SillyTavern mode"); },
        installDraft: async () => { throw new Error("Theme packs unavailable in SillyTavern mode"); },
      },
      catalog: {
        listComponents: () => [],
        listVariables: () => [],
      },
    },
    dom: {
      addStyle(css: string): () => void {
        const style = document.createElement("style");
        style.textContent = css;
        document.head.appendChild(style);
        activeStyles.add(style);
        return () => {
          activeStyles.delete(style);
          style.remove();
        };
      },
      inject(target: string | Element, html: string, position: InsertPosition = "beforeend"): Element {
        const host = typeof target === "string" ? document.querySelector(target) : target;
        const wrap = document.createElement("div");
        wrap.innerHTML = html;
        host?.insertAdjacentElement(position, wrap);
        return wrap;
      },
      uninject(el: Element): void {
        el.remove();
      },
      createElement<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Record<string, string>) {
        const el = document.createElement(tag);
        if (attrs) {
          for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
        }
        return el;
      },
      createSandboxFrame() {
        throw new Error("Sandbox frames unavailable in SillyTavern mode");
      },
      query: (selector: string) => drawerBody.querySelector(selector),
      queryAll: (selector: string) => Array.from(drawerBody.querySelectorAll(selector)),
      getMessageId: () => null,
      findMessageElement: () => null,
      listMessageElements: () => [],
      cleanup(): void {
        for (const s of activeStyles) s.remove();
        activeStyles.clear();
      },
    },
    events: {
      on(event: string, handler: (payload: unknown) => void): () => void {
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
      emit: emitFrontendEvent,
    },
    ui: {
      registerDrawerTab(options: SpindleDrawerTabOptions): SpindleDrawerTabHandle {
        const root = document.createElement("div");
        root.setAttribute("data-spindle-extension-root", "");
        root.dataset["tabId"] = options.id;
        drawerBody.replaceChildren(root);
        return {
          root,
          tabId: options.id,
          setTitle() {},
          setShortName() {},
          setBadge() {},
          activate() {
            setDrawerOpen(true);
          },
          destroy() {
            activateHandlers.clear();
            root.remove();
          },
          onActivate(handler: () => void) {
            activateHandlers.add(handler);
            return () => {
              activateHandlers.delete(handler);
            };
          },
        };
      },
      showModal,
      showConfirm,
      showContextMenu,
    },
    uploads: {
      pickFile(options?: {
        accept?: string[];
        multiple?: boolean;
        maxSizeBytes?: number;
      }): Promise<SpindleUploadFile[]> {
        return new Promise((resolve) => {
          const input = document.createElement("input");
          input.type = "file";
          input.style.display = "none";
          if (options?.accept && options.accept.length > 0) {
            input.accept = options.accept.join(",");
          }
          if (options?.multiple) input.multiple = true;

          let settled = false;
          const cleanupInput = (): void => {
            window.removeEventListener("focus", onWindowFocus, true);
            input.remove();
          };
          const done = (files: SpindleUploadFile[]): void => {
            if (settled) return;
            settled = true;
            cleanupInput();
            resolve(files);
          };
          const onWindowFocus = (): void => {
            window.setTimeout(() => {
              if (!settled && (!input.files || input.files.length === 0)) {
                done([]);
              }
            }, 350);
          };

          input.addEventListener("change", async () => {
            const list = Array.from(input.files ?? []);
            const out: SpindleUploadFile[] = [];
            for (const f of list) {
              if (options?.maxSizeBytes && f.size > options.maxSizeBytes) continue;
              const buf = await f.arrayBuffer();
              out.push({
                name: f.name,
                mimeType: f.type || "application/octet-stream",
                sizeBytes: f.size,
                bytes: new Uint8Array(buf),
              });
            }
            done(out);
          });

          window.addEventListener("focus", onWindowFocus, true);
          document.body.appendChild(input);
          input.click();
        });
      },
    },
    permissions: {
      getGranted: async () => [...spindleManifest.permissions],
      request: async (perms: string[]) => perms,
    },
    getActiveChat: () => {
      const st = getStContext();
      const idx = st.characterId !== undefined && st.characterId !== null && st.characterId !== ""
        ? Number(st.characterId)
        : -1;
      const char = Number.isFinite(idx) && idx >= 0 ? st.characters?.[idx] : undefined;
      return {
        chatId: st.getCurrentChatId?.() ?? st.chatId ?? null,
        characterId: char?.avatar ?? null,
      };
    },
    ready() {},
    deferReady() {},
    sendToBackend(payload: unknown): void {
      if (disposed) return;
      void transport.dispatchFrontendMessage(payload, clientId).catch((err) => {
        console.error("[lumiagent] sendToBackend failed:", err);
      });
    },
    onBackendMessage(handler: (payload: unknown) => void): () => void {
      messageListeners.add(handler);
      return () => {
        messageListeners.delete(handler);
      };
    },
    manifest: spindleManifest as unknown as SpindleManifest,
  };

  return {
    ctx: ctx as unknown as SpindleFrontendContext,
    cleanup() {
      disposed = true;
      offBackend();
      for (const unbind of stCleanups) unbind();
      document.removeEventListener("keydown", onKeyDown);
      for (const m of [...openModals]) m.dismiss();
      for (const s of activeStyles) s.remove();
      activeStyles.clear();
      topbarBtn?.remove();
      extMenuItem?.remove();
      settingsDrawer?.remove();
      floatingBtn?.remove();
      drawerShell.remove();
      backdrop.remove();
      messageListeners.clear();
      eventListeners.clear();
      activateHandlers.clear();
    },
  };
}
