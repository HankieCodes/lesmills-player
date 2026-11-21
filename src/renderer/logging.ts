export type UiLogLevel = "info" | "warn" | "error";

function detailText(detail: unknown): unknown {
  if (detail instanceof Error) return detail.stack ?? detail.message;
  return detail;
}

/**
 * Renderer-side logging. Chromium already forwards the renderer console to main.log with the
 * matching level, so a line here lands there too; the "[ui]" prefix keeps it traceable.
 */
export function uiLog(level: UiLogLevel, message: string, detail?: unknown): void {
  if (detail === undefined) console[level](`[ui] ${message}`);
  else console[level](`[ui] ${message}`, detailText(detail));
}

/** Log uncaught renderer errors through the same channel (main.log). */
export function installGlobalLogging(): void {
  window.addEventListener("error", (event) => {
    uiLog("error", `uncaught ${event.message} (${event.filename}:${event.lineno})`, event.error);
  });
  window.addEventListener("unhandledrejection", (event) => {
    uiLog("error", "unhandled promise rejection", event.reason);
  });
}
