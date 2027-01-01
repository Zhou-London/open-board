import type { ObserveState, PermissionMode, WidgetManifest, WidgetType } from "../../core/types";
import { formatMessage, type ResolvedLocale } from "./i18n";

export function getObserveStateLabel(
  state: ObserveState | undefined,
  locale: ResolvedLocale = "zh",
): string {
  switch (state) {
    case "watching":
      return formatMessage(locale, "observe.watching");
    case "seen":
      return formatMessage(locale, "observe.seen");
    case "annotated":
      return formatMessage(locale, "observe.annotated");
    default:
      return "";
  }
}

export function getWidgetTypeLabel(
  type: WidgetType,
  locale: ResolvedLocale = "zh",
  manifests?: Map<string, WidgetManifest>,
): string {
  switch (type) {
    case "ai-chat":
      return formatMessage(locale, "widget.aiChat");
    case "ink-group":
      return formatMessage(locale, "widget.inkGroup");
    case "card":
      return formatMessage(locale, "widget.card");
    case "file-preview":
      return formatMessage(locale, "widget.filePreview");
    default:
      return manifests?.get(type)?.name ?? String(type);
  }
}

export function getPermissionModeLabel(
  mode: PermissionMode | undefined,
  locale: ResolvedLocale = "zh",
): string {
  return formatMessage(locale, mode === "ask" ? "settings.permissionAsk" : "settings.permissionAuto");
}

export function formatDurationMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60);
  return `${min}m ${rem}s`;
}

export function formatShortDate(
  dateStr: string | null | undefined,
  locale: ResolvedLocale = "zh",
): string {
  if (!dateStr) return "";
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return formatMessage(locale, "time.shortDate", {
      month: Number(match[2]),
      day: Number(match[3]),
    });
  }
  return dateStr;
}

export function formatRelativeTime(
  isoStr: string | null | undefined,
  locale: ResolvedLocale = "zh",
): string {
  if (!isoStr) return "";
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return formatShortDate(isoStr, locale);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return formatMessage(locale, "time.justNow");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return formatMessage(locale, "time.minutesAgo", { count: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return formatMessage(locale, "time.hoursAgo", { count: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return formatMessage(locale, "time.daysAgo", { count: diffDay });
  return formatShortDate(isoStr, locale);
}
