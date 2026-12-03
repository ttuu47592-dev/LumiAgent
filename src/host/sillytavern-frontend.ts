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

const WIDGET_POS_KEY = "lumiagent.floatingWidgetPos.v1";
const WIDGET_SIZE = 48;
const WIDGET_MARGIN = 10;

interface SavedWidgetPos {
  edge: "left" | "right";
  yRatio: number;
}

interface LumiAgentStExtensionSettings {
  openOnStartup?: boolean;
  showFloatingWidget?: boolean;
  autoFollowCharacter?: boolean;
  autoPinChat?: boolean;
  reduceMotion?: boolean;
  disableStreaming?: boolean;
}

export interface SillyTavernFrontendOptions {
  ensureRuntimeReady?: () => Promise<void>;
}

const HOST_CSS = `
:root {
  --la-vv-top: 0px;
  --la-vv-left: 0px;
  --la-vv-width: 100vw;
  --la-vv-height: 100dvh;

  --lumiverse-bg: color-mix(in srgb, var(--SmartThemeChatTintColor, #121216) 94%, #121216);
  --lumiverse-bg-dark: color-mix(in srgb, var(--SmartThemeChatTintColor, #0c0c10) 97%, #08080c);
  --lumiverse-bg-deep: #09090d;
  --lumiverse-bg-elevated: color-mix(in srgb, var(--SmartThemeBlurTintColor, #191920) 94%, #191920);
  --lumiverse-bg-hover: rgba(255, 255, 255, 0.08);
  --lumiverse-bg-subtle: color-mix(in srgb, var(--SmartThemeBlurTintColor, #16161c) 90%, #16161c);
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

.la-drawer,
.la-drawer *,
.la-drawer *::before,
.la-drawer *::after,
.spindle-modal,
.spindle-modal *,
.spindle-ctx-menu,
.spindle-ctx-menu *,
.la-st-window-shell,
.la-st-window-shell * {
  box-sizing: border-box;
}

.la-st-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.48);
  backdrop-filter: blur(2px);
  z-index: 9997;
  opacity: 0;
  pointer-events: none;
  transition: opacity 180ms ease;
}

.la-st-backdrop.is-open {
  opacity: 1;
  pointer-events: auto;
}

.la-st-window-shell {
  position: fixed;
  top: 50%;
  left: 50%;
  width: min(500px, calc(100vw - 32px));
  height: min(680px, calc(100dvh - 48px));
  z-index: 9998;
  display: flex;
  flex-direction: column;
  background: var(--lumiverse-bg);
  color: var(--lumiverse-text);
  border: 1px solid var(--lumiverse-border-light);
  border-radius: 16px;
  box-shadow: 0 20px 56px rgba(0, 0, 0, 0.58);
  backdrop-filter: blur(var(--SmartThemeBlurStrength, 10px));
  overflow: hidden;
  visibility: hidden;
  opacity: 0;
  transform: translate(-50%, calc(-50% + 12px)) scale(0.96);
  transition: opacity 170ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 180ms;
  pointer-events: none;
}

.la-st-window-shell.has-custom-pos {
  transform: translateY(12px) scale(0.96);
}

.la-st-window-shell.is-open {
  visibility: visible;
  opacity: 1;
  transform: translate(-50%, -50%) scale(1);
  transition: opacity 170ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s;
  pointer-events: auto;
}

.la-st-window-shell.is-open.has-custom-pos {
  transform: none;
}

@media (max-width: 640px) {
  .la-st-window-shell,
  .la-st-window-shell.has-custom-pos {
    top: calc(var(--la-vv-top, 0px) + max(8px, env(safe-area-inset-top, 0px))) !important;
    left: calc(var(--la-vv-left, 0px) + max(8px, env(safe-area-inset-left, 0px))) !important;
    width: calc(var(--la-vv-width, 100vw) - max(16px, env(safe-area-inset-left, 0px) + env(safe-area-inset-right, 0px))) !important;
    height: calc(var(--la-vv-height, 100dvh) - max(16px, env(safe-area-inset-top, 0px) + env(safe-area-inset-bottom, 0px))) !important;
    border-radius: 16px;
    transform: translateY(14px) scale(0.97);
  }

  .la-st-window-shell.is-open,
  .la-st-window-shell.is-open.has-custom-pos {
    transform: none;
  }

  .la-drawer.la-drawer-expanded {
    top: var(--la-vv-top, 0px) !important;
    left: var(--la-vv-left, 0px) !important;
    width: var(--la-vv-width, 100vw) !important;
    height: var(--la-vv-height, 100dvh) !important;
    bottom: auto !important;
    right: auto !important;
  }
}

.la-st-window-chrome {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 40px;
  padding: 0 8px 0 14px;
  background: var(--lumiverse-bg-dark);
  border-bottom: 1px solid var(--lumiverse-border-subtle);
  font-family: var(--lumiverse-font-family);
  font-size: 13px;
  font-weight: 600;
  color: var(--lumiverse-text-secondary);
  flex-shrink: 0;
  user-select: none;
  touch-action: none;
}

@media (min-width: 641px) {
  .la-st-window-chrome {
    cursor: grab;
  }
  .la-st-window-chrome.is-dragging {
    cursor: grabbing;
  }
}

.la-st-window-brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.la-st-window-brand svg {
  width: 17px;
  height: 17px;
  color: var(--lumiverse-primary);
  flex-shrink: 0;
}

.la-st-window-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.la-st-window-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--lumiverse-text-muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

.la-st-window-close:hover {
  background: var(--lumiverse-bg-hover);
  color: var(--lumiverse-text);
}

.la-st-window-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.la-st-window-body > [data-spindle-extension-root] {
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
}

@keyframes la-st-orb-pulse {
  0%, 100% {
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45), 0 0 0 2px color-mix(in srgb, var(--lumiverse-primary) 65%, transparent);
  }
  50% {
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.5), 0 0 0 5px color-mix(in srgb, var(--lumiverse-primary) 28%, transparent);
  }
}

#la_st_floating_widget {
  position: fixed;
  width: ${WIDGET_SIZE}px;
  height: ${WIDGET_SIZE}px;
  z-index: 9996;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--SmartThemeQuoteColor, #9370db) 55%, var(--lumiverse-border-light));
  background: color-mix(in srgb, var(--SmartThemeBlurTintColor, #1a1a24) 94%, #1a1a24);
  color: var(--lumiverse-text);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.06) inset;
  backdrop-filter: blur(var(--SmartThemeBlurStrength, 8px));
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: transform 150ms ease, opacity 150ms ease, box-shadow 150ms ease, left 180ms ease, top 180ms ease;
}

#la_st_floating_widget:hover {
  transform: scale(1.06);
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.55), 0 0 0 2px var(--lumiverse-primary-020);
}

#la_st_floating_widget.is-dragging {
  transition: none;
  transform: scale(1.08);
  cursor: grabbing;
}

#la_st_floating_widget.is-hidden {
  opacity: 0;
  pointer-events: none;
  transform: scale(0.8);
}

#la_st_floating_widget.is-working {
  border-color: var(--lumiverse-primary);
  animation: la-st-orb-pulse 1.6s ease-in-out infinite;
}

#la_st_floating_widget.is-attention {
  border-color: var(--lumiverse-warning);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5), 0 0 0 2px color-mix(in srgb, var(--lumiverse-warning) 55%, transparent);
}

#la_st_floating_widget.is-error {
  border-color: var(--lumiverse-danger);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.5), 0 0 0 2px color-mix(in srgb, var(--lumiverse-danger) 60%, transparent);
}

#la_st_floating_widget .la-st-widget-badge {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 11px;
  height: 11px;
  border-radius: 999px;
  background: var(--lumiverse-warning);
  border: 2px solid var(--lumiverse-bg-dark);
  display: none;
  pointer-events: none;
}

#la_st_floating_widget.has-unread .la-st-widget-badge {
  display: block;
}

#la_st_floating_widget.is-error .la-st-widget-badge {
  background: var(--lumiverse-danger);
}

#la_st_floating_widget svg {
  width: 24px;
  height: 24px;
  color: var(--lumiverse-primary);
  pointer-events: none;
}

.la-st-window-loading {
  margin: auto;
  padding: 20px;
  text-align: center;
  font-family: var(--lumiverse-font-family);
  font-size: 13px;
  color: var(--lumiverse-text-muted);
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
  padding: 8px 12px;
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

.la-st-settings-btn-secondary {
  background: transparent;
  font-weight: 500;
}

.la-st-settings-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
}

.la-st-settings-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.la-st-settings-hint {
  margin: 0;
  font-size: 12px;
  opacity: 0.78;
}

.la-st-settings-status {
  margin: 0;
  font-size: 12px;
  color: var(--lumiverse-primary-text);
  min-height: 16px;
}

@media (max-width: 640px), (pointer: coarse) {
  .la-st-backdrop,
  .la-st-window-shell,
  #la_st_floating_widget,
  .spindle-modal-backdrop {
    backdrop-filter: none !important;
  }
}

body.la-reduce-motion .la-st-backdrop,
body.la-reduce-motion .la-st-window-shell,
body.la-reduce-motion #la_st_floating_widget,
body.la-reduce-motion .spindle-modal-backdrop {
  backdrop-filter: none !important;
}

body.la-reduce-motion .la-drawer,
body.la-reduce-motion .la-drawer *,
body.la-reduce-motion .la-st-window-shell,
body.la-reduce-motion #la_st_floating_widget,
body.la-reduce-motion .la-st-backdrop {
  transition-duration: 0.01ms !important;
  animation-duration: 0.01ms !important;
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
  max-height: calc(var(--la-vv-height, 100dvh) - 32px);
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

@media (max-width: 640px) {
  .spindle-modal-backdrop {
    top: var(--la-vv-top, 0px);
    left: var(--la-vv-left, 0px);
    width: var(--la-vv-width, 100vw);
    height: var(--la-vv-height, 100dvh);
    bottom: auto;
    right: auto;
    padding: 8px;
  }

  .spindle-modal {
    width: calc(var(--la-vv-width, 100vw) - 16px) !important;
    max-width: calc(var(--la-vv-width, 100vw) - 16px);
    max-height: calc(var(--la-vv-height, 100dvh) - 16px) !important;
    border-radius: 14px;
  }

  .spindle-modal-body {
    padding: 12px;
  }
}

.spindle-modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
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
  width: 34px;
  height: 34px;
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
  -webkit-overflow-scrolling: touch;
  min-height: 0;
  flex: 1 1 auto;
}

.spindle-modal-body:has(> .la-diff-modal-root) {
  padding: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.spindle-modal-body > .la-diff-modal-root {
  flex: 1 1 auto;
  min-height: 0;
  height: 100% !important;
  max-height: 100% !important;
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
  padding: 8px 14px;
  font-size: 13px;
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
  max-width: calc(100vw - 16px);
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
  padding: 9px 12px;
  border-radius: var(--lumiverse-radius-sm);
  font-size: 13px;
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

function loadWidgetPos(): SavedWidgetPos {
  try {
    const raw = localStorage.getItem(WIDGET_POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedWidgetPos>;
      const edge = parsed.edge === "left" ? "left" : "right";
      const yRatio = typeof parsed.yRatio === "number" && Number.isFinite(parsed.yRatio)
        ? Math.max(0.05, Math.min(0.95, parsed.yRatio))
        : 0.82;
      return { edge, yRatio };
    }
  } catch {
    /* ignore storage unavailability */
  }
  return { edge: "right", yRatio: 0.82 };
}

function saveWidgetPos(pos: SavedWidgetPos): void {
  try {
    localStorage.setItem(WIDGET_POS_KEY, JSON.stringify(pos));
  } catch {
    /* ignore storage unavailability */
  }
}

function getLumiAgentExtCfg(st: STContext): LumiAgentStExtensionSettings {
  st.extensionSettings ??= {};
  const existing = st.extensionSettings["lumiagent"];
  if (!existing || typeof existing !== "object") {
    const fresh: LumiAgentStExtensionSettings = {};
    st.extensionSettings["lumiagent"] = fresh;
    return fresh;
  }
  return existing as LumiAgentStExtensionSettings;
}

export function createSillyTavernFrontend(
  transport: SillyTavernTransport,
  getStContext: () => STContext,
  options?: SillyTavernFrontendOptions,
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
  let windowOpen = false;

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

  // Sync visual viewport CSS vars so the mobile window stays above the soft keyboard.
  const syncVisualViewport = (): void => {
    const vv = window.visualViewport;
    const rootStyle = document.documentElement.style;
    if (vv) {
      rootStyle.setProperty("--la-vv-top", `${Math.round(vv.offsetTop)}px`);
      rootStyle.setProperty("--la-vv-left", `${Math.round(vv.offsetLeft)}px`);
      rootStyle.setProperty("--la-vv-width", `${Math.round(vv.width)}px`);
      rootStyle.setProperty("--la-vv-height", `${Math.round(vv.height)}px`);
    } else {
      rootStyle.setProperty("--la-vv-top", "0px");
      rootStyle.setProperty("--la-vv-left", "0px");
      rootStyle.setProperty("--la-vv-width", `${window.innerWidth}px`);
      rootStyle.setProperty("--la-vv-height", `${window.innerHeight}px`);
    }
  };
  syncVisualViewport();
  window.visualViewport?.addEventListener("resize", syncVisualViewport);
  window.visualViewport?.addEventListener("scroll", syncVisualViewport);
  window.addEventListener("resize", syncVisualViewport);

  const backdrop = document.createElement("div");
  backdrop.className = "la-st-backdrop";
  backdrop.id = "lumiagent-st-backdrop";

  const windowShell = document.createElement("aside");
  windowShell.className = "la-st-window-shell";
  windowShell.id = "lumiagent-st-window";
  windowShell.setAttribute("aria-label", "LumiAgent Floating Window");
  windowShell.setAttribute("data-lumiagent-capture-exclude", "");

  const chrome = document.createElement("div");
  chrome.className = "la-st-window-chrome";
  const brand = document.createElement("div");
  brand.className = "la-st-window-brand";
  brand.innerHTML = `${ICON_LUMIAGENT}<span>LumiAgent</span>`;

  const actions = document.createElement("div");
  actions.className = "la-st-window-actions";
  const windowCloseBtn = document.createElement("button");
  windowCloseBtn.type = "button";
  windowCloseBtn.className = "la-st-window-close";
  windowCloseBtn.setAttribute("aria-label", "Minimize LumiAgent window");
  windowCloseBtn.title = "Minimize to floating widget";
  windowCloseBtn.textContent = "×";
  actions.appendChild(windowCloseBtn);
  chrome.append(brand, actions);

  const windowBody = document.createElement("div");
  windowBody.className = "la-st-window-body";
  windowShell.append(chrome, windowBody);

  const windowLoading = document.createElement("div");
  windowLoading.className = "la-st-window-loading";
  windowLoading.textContent = "Loading LumiAgent...";

  const floatingWidget = document.createElement("button");
  floatingWidget.id = "la_st_floating_widget";
  floatingWidget.type = "button";
  floatingWidget.setAttribute("aria-label", "Open LumiAgent floating window");
  floatingWidget.title = "Open LumiAgent (drag to move, hold or right-click for actions)";
  floatingWidget.innerHTML = `${ICON_LUMIAGENT}<span class="la-st-widget-badge" aria-hidden="true"></span>`;

  document.body.append(floatingWidget, backdrop, windowShell);

  let widgetPos = loadWidgetPos();
  let widgetEnabled = true;
  let orbWorking = false;
  let orbAttention = false;
  let orbError = false;
  let orbUnread = false;
  const activeWorkingSessions = new Set<string>();
  const activePendingRpcs = new Set<string>();

  const syncOrbClasses = (): void => {
    floatingWidget.classList.toggle("is-working", orbWorking);
    floatingWidget.classList.toggle("is-attention", !orbWorking && !orbError && orbAttention);
    floatingWidget.classList.toggle("is-error", !orbWorking && orbError);
    floatingWidget.classList.toggle("has-unread", orbUnread);
  };

  const clearOrbAttention = (): void => {
    orbUnread = false;
    orbError = false;
    if (activePendingRpcs.size === 0) orbAttention = false;
    syncOrbClasses();
  };

  const positionFloatingWidget = (): void => {
    const vv = window.visualViewport;
    const vw = vv ? vv.width : window.innerWidth;
    const vh = vv ? vv.height : window.innerHeight;
    const vLeft = vv ? vv.offsetLeft : 0;
    const vTop = vv ? vv.offsetTop : 0;

    const minX = vLeft + WIDGET_MARGIN;
    const maxX = Math.max(minX, vLeft + vw - WIDGET_SIZE - WIDGET_MARGIN);
    const minY = vTop + 56;
    const maxY = Math.max(minY, vTop + vh - WIDGET_SIZE - 16);

    const x = widgetPos.edge === "left" ? minX : maxX;
    const y = Math.round(minY + (maxY - minY) * widgetPos.yRatio);
    floatingWidget.style.left = `${x}px`;
    floatingWidget.style.top = `${Math.max(minY, Math.min(maxY, y))}px`;
  };

  const syncFloatingWidgetVisibility = (): void => {
    const hide = !widgetEnabled || windowOpen;
    floatingWidget.classList.toggle("is-hidden", hide);
  };

  positionFloatingWidget();
  window.addEventListener("resize", positionFloatingWidget);
  window.visualViewport?.addEventListener("resize", positionFloatingWidget);

  let topbarBtn: HTMLElement | null = null;
  let extMenuItem: HTMLElement | null = null;
  let settingsDrawer: HTMLElement | null = null;
  let runtimeBooted = !options?.ensureRuntimeReady;
  let runtimeBootPromise: Promise<void> | null = null;

  const ensureRuntimeLoaded = async (): Promise<void> => {
    if (runtimeBooted) return;
    if (!runtimeBootPromise) {
      if (windowBody.childElementCount === 0) {
        windowBody.appendChild(windowLoading);
      }
      runtimeBootPromise = Promise.resolve(options?.ensureRuntimeReady?.())
        .then(() => {
          runtimeBooted = true;
        })
        .catch((err) => {
          windowLoading.textContent = `Startup failed: ${(err as Error).message}`;
          runtimeBootPromise = null;
          throw err;
        });
    }
    await runtimeBootPromise;
  };

  const setWindowOpenAsync = async (next: boolean): Promise<void> => {
    windowOpen = next;
    syncVisualViewport();
    windowShell.classList.toggle("is-open", next);
    backdrop.classList.toggle("is-open", next);
    topbarBtn?.classList.toggle("is-active", next);
    topbarBtn?.classList.toggle("selected", next);
    syncFloatingWidgetVisibility();
    if (next) {
      clearOrbAttention();
      await ensureRuntimeLoaded();
      for (const fn of activateHandlers) {
        try {
          fn();
        } catch {
          /* */
        }
      }
    }
  };

  const setWindowOpen = (next: boolean): void => {
    void setWindowOpenAsync(next).catch((err) => {
      console.error("[lumiagent] failed to open window:", err);
    });
  };

  const toggleWindow = (): void => setWindowOpen(!windowOpen);
  windowCloseBtn.addEventListener("click", () => setWindowOpen(false));
  backdrop.addEventListener("click", () => setWindowOpen(false));

  const runQuickAction = async (
    action: "audit_card_chat" | "open_workshop" | "toggle_pin" | "open_settings",
  ): Promise<void> => {
    await setWindowOpenAsync(true);
    emitFrontendEvent("LUMIAGENT_QUICK_ACTION", { action });
  };

  let lastQuickMenuAt = 0;
  const openWidgetQuickMenu = async (x: number, y: number): Promise<void> => {
    const now = Date.now();
    if (now - lastQuickMenuAt < 450) return;
    lastQuickMenuAt = now;
    const res = await showContextMenu({
      position: { x, y },
      items: [
        { type: "item", key: "open", label: "Open LumiAgent" },
        { type: "item", key: "audit_card_chat", label: "Audit active card & chat" },
        { type: "item", key: "open_workshop", label: "Open Workshop (edits & files)" },
        { type: "item", key: "toggle_pin", label: "Pin / switch chat" },
        { type: "item", key: "open_settings", label: "LumiAgent settings" },
        { type: "divider", key: "div_1", label: "" },
        { type: "item", key: "hide_widget", label: "Hide widget for this session", danger: true },
      ],
    });
    if (!res.selectedKey) return;
    if (res.selectedKey === "open") {
      setWindowOpen(true);
    } else if (
      res.selectedKey === "audit_card_chat" ||
      res.selectedKey === "open_workshop" ||
      res.selectedKey === "toggle_pin" ||
      res.selectedKey === "open_settings"
    ) {
      await runQuickAction(res.selectedKey);
    } else if (res.selectedKey === "hide_widget") {
      widgetEnabled = false;
      syncFloatingWidgetVisibility();
    }
  };

  // Drag vs tap vs long-press handling for the floating orb.
  let dragPointerId: number | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOriginX = 0;
  let dragOriginY = 0;
  let didDrag = false;
  let longPressTriggered = false;
  let longPressTimer: number | null = null;

  const clearLongPress = (): void => {
    if (longPressTimer !== null) {
      window.clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  };

  floatingWidget.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 && ev.pointerType === "mouse") return;
    dragPointerId = ev.pointerId;
    dragStartX = ev.clientX;
    dragStartY = ev.clientY;
    const rect = floatingWidget.getBoundingClientRect();
    dragOriginX = rect.left;
    dragOriginY = rect.top;
    didDrag = false;
    longPressTriggered = false;
    clearLongPress();
    longPressTimer = window.setTimeout(() => {
      longPressTimer = null;
      if (dragPointerId !== ev.pointerId || didDrag) return;
      longPressTriggered = true;
      dragPointerId = null;
      floatingWidget.classList.remove("is-dragging");
      void openWidgetQuickMenu(ev.clientX, ev.clientY);
    }, 460);
    floatingWidget.setPointerCapture(ev.pointerId);
  });

  floatingWidget.addEventListener("pointermove", (ev) => {
    if (dragPointerId !== ev.pointerId) return;
    const dx = ev.clientX - dragStartX;
    const dy = ev.clientY - dragStartY;
    if (!didDrag && Math.hypot(dx, dy) > 6) {
      didDrag = true;
      clearLongPress();
      floatingWidget.classList.add("is-dragging");
    }
    if (!didDrag) return;
    const vv = window.visualViewport;
    const vw = vv ? vv.width : window.innerWidth;
    const vh = vv ? vv.height : window.innerHeight;
    const vLeft = vv ? vv.offsetLeft : 0;
    const vTop = vv ? vv.offsetTop : 0;
    const nextX = Math.max(vLeft + WIDGET_MARGIN, Math.min(vLeft + vw - WIDGET_SIZE - WIDGET_MARGIN, dragOriginX + dx));
    const nextY = Math.max(vTop + 12, Math.min(vTop + vh - WIDGET_SIZE - 12, dragOriginY + dy));
    floatingWidget.style.left = `${nextX}px`;
    floatingWidget.style.top = `${nextY}px`;
  });

  const endWidgetDrag = (ev: PointerEvent): void => {
    clearLongPress();
    if (dragPointerId !== ev.pointerId) return;
    dragPointerId = null;
    floatingWidget.classList.remove("is-dragging");
    if (longPressTriggered) {
      longPressTriggered = false;
      return;
    }
    if (didDrag) {
      const rect = floatingWidget.getBoundingClientRect();
      const vv = window.visualViewport;
      const vw = vv ? vv.width : window.innerWidth;
      const vh = vv ? vv.height : window.innerHeight;
      const vLeft = vv ? vv.offsetLeft : 0;
      const vTop = vv ? vv.offsetTop : 0;
      const edge: "left" | "right" = rect.left + WIDGET_SIZE / 2 < vLeft + vw / 2 ? "left" : "right";
      const minY = vTop + 56;
      const maxY = Math.max(minY + 1, vTop + vh - WIDGET_SIZE - 16);
      const yRatio = Math.max(0, Math.min(1, (rect.top - minY) / (maxY - minY)));
      widgetPos = { edge, yRatio };
      saveWidgetPos(widgetPos);
      positionFloatingWidget();
      return;
    }
    setWindowOpen(true);
  };

  floatingWidget.addEventListener("pointerup", endWidgetDrag);
  floatingWidget.addEventListener("pointercancel", () => {
    clearLongPress();
    dragPointerId = null;
    longPressTriggered = false;
    floatingWidget.classList.remove("is-dragging");
  });
  floatingWidget.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    clearLongPress();
    dragPointerId = null;
    floatingWidget.classList.remove("is-dragging");
    void openWidgetQuickMenu(ev.clientX, ev.clientY);
  });

  // Desktop window header drag so users can reposition the floating window.
  let winDragId: number | null = null;
  let winStartX = 0;
  let winStartY = 0;
  let winOriginLeft = 0;
  let winOriginTop = 0;

  chrome.addEventListener("pointerdown", (ev) => {
    if (window.innerWidth <= 640) return;
    if ((ev.target as HTMLElement)?.closest("button")) return;
    winDragId = ev.pointerId;
    const rect = windowShell.getBoundingClientRect();
    winStartX = ev.clientX;
    winStartY = ev.clientY;
    winOriginLeft = rect.left;
    winOriginTop = rect.top;
    windowShell.classList.add("has-custom-pos");
    windowShell.style.left = `${rect.left}px`;
    windowShell.style.top = `${rect.top}px`;
    chrome.classList.add("is-dragging");
    chrome.setPointerCapture(ev.pointerId);
  });

  chrome.addEventListener("pointermove", (ev) => {
    if (winDragId !== ev.pointerId) return;
    const rect = windowShell.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - 48);
    const nextLeft = Math.max(8, Math.min(maxLeft, winOriginLeft + (ev.clientX - winStartX)));
    const nextTop = Math.max(8, Math.min(maxTop, winOriginTop + (ev.clientY - winStartY)));
    windowShell.style.left = `${nextLeft}px`;
    windowShell.style.top = `${nextTop}px`;
  });

  const endWinDrag = (ev: PointerEvent): void => {
    if (winDragId !== ev.pointerId) return;
    winDragId = null;
    chrome.classList.remove("is-dragging");
  };
  chrome.addEventListener("pointerup", endWinDrag);
  chrome.addEventListener("pointercancel", endWinDrag);

  const mountSillyTavernLaunchers = (): void => {
    const topHolder = document.querySelector("#top-settings-holder");
    if (topHolder && !document.getElementById("la_st_topbar_btn")) {
      const btn = document.createElement("div");
      btn.id = "la_st_topbar_btn";
      btn.className = "drawer-icon interactable";
      btn.title = "LumiAgent";
      btn.setAttribute("role", "button");
      btn.setAttribute("tabindex", "0");
      btn.setAttribute("aria-label", "Toggle LumiAgent floating window");
      btn.innerHTML = ICON_LUMIAGENT;
      btn.addEventListener("click", toggleWindow);
      btn.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          toggleWindow();
        }
      });
      topHolder.appendChild(btn);
      topbarBtn = btn;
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
      item.addEventListener("click", () => setWindowOpen(true));
      extMenu.appendChild(item);
      extMenuItem = item;
    }

    const settingsRoot =
      document.querySelector("#extensions_settings2") ??
      document.querySelector("#extensions_settings");
    if (settingsRoot && !document.getElementById("la_st_settings_drawer")) {
      const st = getStContext();
      const extCfg = getLumiAgentExtCfg(st);
      if (extCfg.showFloatingWidget === false) {
        widgetEnabled = false;
        syncFloatingWidgetVisibility();
      }
      document.body.classList.toggle("la-reduce-motion", Boolean(extCfg.reduceMotion));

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
      openBtn.textContent = "Open LumiAgent Window";
      openBtn.addEventListener("click", () => setWindowOpen(true));

      const makeToggle = (labelText: string, checked: boolean, onChange: (checked: boolean, stCtx: STContext) => void): HTMLLabelElement => {
        const lbl = document.createElement("label");
        lbl.className = "la-st-settings-check";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = checked;
        cb.addEventListener("change", () => {
          const curSt = getStContext();
          onChange(cb.checked, curSt);
          curSt.saveSettingsDebounced?.();
        });
        lbl.append(cb, Object.assign(document.createElement("span"), { textContent: labelText }));
        return lbl;
      };

      const widgetLabel = makeToggle("Show floating chat widget", extCfg.showFloatingWidget !== false, (checked, curSt) => {
        getLumiAgentExtCfg(curSt).showFloatingWidget = checked;
        widgetEnabled = checked;
        syncFloatingWidgetVisibility();
      });

      const startupLabel = makeToggle("Open window on startup", Boolean(extCfg.openOnStartup), (checked, curSt) => {
        getLumiAgentExtCfg(curSt).openOnStartup = checked;
      });

      const autoFollowLabel = makeToggle("Auto-follow active SillyTavern character", extCfg.autoFollowCharacter !== false, (checked, curSt) => {
        getLumiAgentExtCfg(curSt).autoFollowCharacter = checked;
      });

      const autoPinLabel = makeToggle("Auto-pin active SillyTavern chat", extCfg.autoPinChat !== false, (checked, curSt) => {
        getLumiAgentExtCfg(curSt).autoPinChat = checked;
      });

      const reduceMotionLabel = makeToggle("Low-RAM / reduce motion mode (Termux)", Boolean(extCfg.reduceMotion), (checked, curSt) => {
        getLumiAgentExtCfg(curSt).reduceMotion = checked;
        document.body.classList.toggle("la-reduce-motion", checked);
      });

      const disableStreamingLabel = makeToggle("Disable streaming for models", Boolean(extCfg.disableStreaming), (checked, curSt) => {
        getLumiAgentExtCfg(curSt).disableStreaming = checked;
      });

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "menu_button la-st-settings-btn la-st-settings-btn-secondary";
      resetBtn.textContent = "Reset widget position";
      resetBtn.addEventListener("click", () => {
        widgetPos = { edge: "right", yRatio: 0.82 };
        saveWidgetPos(widgetPos);
        positionFloatingWidget();
      });

      const backupRow = document.createElement("div");
      backupRow.className = "la-st-settings-row";
      const exportBtn = document.createElement("button");
      exportBtn.type = "button";
      exportBtn.className = "menu_button la-st-settings-btn la-st-settings-btn-secondary";
      exportBtn.textContent = "Export backup JSON";
      const importBtn = document.createElement("button");
      importBtn.type = "button";
      importBtn.className = "menu_button la-st-settings-btn la-st-settings-btn-secondary";
      importBtn.textContent = "Restore backup JSON";
      backupRow.append(exportBtn, importBtn);

      const backupStatus = document.createElement("p");
      backupStatus.className = "la-st-settings-status";

      type BackupBridge = { exportJson?: () => Promise<string>; importJson?: (raw: string) => Promise<{ nodes: number }> };
      const getBackupBridge = (): BackupBridge | undefined => (globalThis as { __lumiagentBackup?: BackupBridge }).__lumiagentBackup;

      exportBtn.addEventListener("click", async () => {
        const bridge = getBackupBridge();
        if (!bridge?.exportJson) {
          backupStatus.textContent = "Backup bridge unavailable.";
          return;
        }
        exportBtn.disabled = true;
        try {
          const json = await bridge.exportJson();
          const blob = new Blob([json], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `lumiagent-backup-${new Date().toISOString().slice(0, 10)}.json`;
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          backupStatus.textContent = `Exported ${(json.length / 1024).toFixed(1)} KB backup.`;
        } catch (err) {
          backupStatus.textContent = `Export failed: ${(err as Error).message}`;
        } finally {
          exportBtn.disabled = false;
        }
      });

      importBtn.addEventListener("click", () => {
        const bridge = getBackupBridge();
        if (!bridge?.importJson) {
          backupStatus.textContent = "Backup bridge unavailable.";
          return;
        }
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".json,application/json";
        input.style.display = "none";
        input.addEventListener("change", async () => {
          const file = input.files?.[0];
          input.remove();
          if (!file) return;
          const confirmRes = await showConfirm({
            title: "Restore LumiAgent backup?",
            message: "Restoring replaces LumiAgent sessions, workspace files, edit ledgers, and extension settings with the backup file.",
            variant: "warning",
            confirmLabel: "Restore backup",
          });
          if (!confirmRes.confirmed) return;
          importBtn.disabled = true;
          try {
            const raw = await file.text();
            const res = await bridge.importJson!(raw);
            backupStatus.textContent = `Restored ${res.nodes} stored records. Reload to apply sessions.`;
          } catch (err) {
            backupStatus.textContent = `Restore failed: ${(err as Error).message}`;
          } finally {
            importBtn.disabled = false;
          }
        });
        document.body.appendChild(input);
        input.click();
      });

      const hint = document.createElement("p");
      hint.className = "la-st-settings-hint";
      hint.textContent = "Drag the floating widget to dock on either edge, hold/right-click for quick actions, or run /lumiagent in chat.";

      controls.append(
        openBtn,
        widgetLabel,
        startupLabel,
        autoFollowLabel,
        autoPinLabel,
        reduceMotionLabel,
        disableStreamingLabel,
        resetBtn,
        backupRow,
        backupStatus,
        hint,
      );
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
          toggleWindow();
          return "";
        },
        [],
        "Toggle the LumiAgent floating window",
      );
    } else if (typeof initialSt.SlashCommandParser?.addCommandObject === "function") {
      initialSt.SlashCommandParser.addCommandObject({
        name: "lumiagent",
        callback: () => {
          toggleWindow();
          return "";
        },
        helpString: "Toggle the LumiAgent floating window",
      });
    }
  } catch {
    /* command registration is optional */
  }

  const initCfg = getLumiAgentExtCfg(initialSt);
  if (initCfg.showFloatingWidget === false) {
    widgetEnabled = false;
  }
  document.body.classList.toggle("la-reduce-motion", Boolean(initCfg.reduceMotion));
  syncFloatingWidgetVisibility();
  if (Boolean(initCfg.openOnStartup)) {
    queueMicrotask(() => setWindowOpen(true));
  }

  const offBackend = transport.registerFrontendReceiver((msg) => {
    if (msg && typeof msg === "object") {
      const m = msg as {
        type?: string;
        sessionId?: string;
        rpcId?: string;
        op?: string;
        status?: { sessionId?: string; phase?: string; lastAssistantStatus?: string | null };
      };
      if (m.type === "session_status" && m.status?.sessionId) {
        if (m.status.phase === "generating" || m.status.phase === "compacting") {
          activeWorkingSessions.add(m.status.sessionId);
        } else {
          activeWorkingSessions.delete(m.status.sessionId);
        }
        orbWorking = activeWorkingSessions.size > 0;
        syncOrbClasses();
      } else if (m.type === "compaction_started" && m.sessionId) {
        activeWorkingSessions.add(m.sessionId);
        orbWorking = true;
        syncOrbClasses();
      } else if (m.type === "compaction_completed" && m.sessionId) {
        activeWorkingSessions.delete(m.sessionId);
        orbWorking = activeWorkingSessions.size > 0;
        if (!windowOpen) {
          orbAttention = true;
          orbUnread = true;
        }
        syncOrbClasses();
      } else if (m.type === "generation_done") {
        if (m.sessionId) activeWorkingSessions.delete(m.sessionId);
        orbWorking = activeWorkingSessions.size > 0;
        if (!windowOpen) {
          orbAttention = true;
          orbUnread = true;
        }
        syncOrbClasses();
      } else if (m.type === "generation_cancelled") {
        if (m.sessionId) activeWorkingSessions.delete(m.sessionId);
        orbWorking = activeWorkingSessions.size > 0;
        syncOrbClasses();
      } else if (m.type === "generation_error") {
        if (m.sessionId) activeWorkingSessions.delete(m.sessionId);
        orbWorking = activeWorkingSessions.size > 0;
        if (!windowOpen) {
          orbError = true;
          orbUnread = true;
        }
        syncOrbClasses();
      } else if (m.type === "frontend_rpc_request" && m.rpcId && (m.op === "ask_user_question" || m.op === "approve_change")) {
        activePendingRpcs.add(m.rpcId);
        orbAttention = true;
        if (!windowOpen) orbUnread = true;
        syncOrbClasses();
      } else if (m.type === "frontend_rpc_cancel" && m.rpcId) {
        activePendingRpcs.delete(m.rpcId);
        if (activePendingRpcs.size === 0) orbAttention = false;
        syncOrbClasses();
      }
    }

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
    if (!runtimeBooted) return;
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
    if (runtimeBooted) void transport.dispatchFrontendMessage({ type: "list_connections" }, clientId);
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
    if (windowOpen && !windowShell.querySelector(".la-drawer-expanded")) {
      setWindowOpen(false);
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
      dialog.style.width = `${Math.min(options.width, Math.max(280, window.innerWidth - 24))}px`;
    }
    if (options.maxHeight) {
      dialog.style.maxHeight = `${Math.min(options.maxHeight, Math.max(240, window.innerHeight - 24))}px`;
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

      const actionsEl = document.createElement("div");
      actionsEl.className = "spindle-confirm-actions";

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

      actionsEl.append(cancelBtn, confirmBtn);
      modal.root.append(msgEl, actionsEl);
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
      query: (selector: string) => windowBody.querySelector(selector),
      queryAll: (selector: string) => Array.from(windowBody.querySelectorAll(selector)),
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
        windowBody.replaceChildren(root);
        return {
          root,
          tabId: options.id,
          setTitle() {},
          setShortName() {},
          setBadge() {},
          activate() {
            setWindowOpen(true);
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
      if (payload && typeof payload === "object") {
        const p = payload as { type?: string; rpcId?: string };
        if (p.type === "frontend_rpc_response" && p.rpcId) {
          activePendingRpcs.delete(p.rpcId);
          if (activePendingRpcs.size === 0) orbAttention = false;
          syncOrbClasses();
        }
      }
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
      clearLongPress();
      offBackend();
      for (const unbind of stCleanups) unbind();
      window.removeEventListener("resize", syncVisualViewport);
      window.removeEventListener("resize", positionFloatingWidget);
      window.visualViewport?.removeEventListener("resize", syncVisualViewport);
      window.visualViewport?.removeEventListener("scroll", syncVisualViewport);
      window.visualViewport?.removeEventListener("resize", positionFloatingWidget);
      document.removeEventListener("keydown", onKeyDown);
      for (const m of [...openModals]) m.dismiss();
      for (const s of activeStyles) s.remove();
      activeStyles.clear();
      topbarBtn?.remove();
      extMenuItem?.remove();
      settingsDrawer?.remove();
      floatingWidget.remove();
      windowShell.remove();
      backdrop.remove();
      messageListeners.clear();
      eventListeners.clear();
      activateHandlers.clear();
    },
  };
}
