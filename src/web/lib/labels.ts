import type { ObserveState, PermissionMode, WidgetType } from "../../core/types";

export function getObserveStateLabel(state: ObserveState | undefined): string {
  switch (state) {
    case "watching":
      return "看图中";
    case "seen":
      return "已看";
    case "annotated":
      return "已批注";
    default:
      return "";
  }
}

export function getWidgetTypeLabel(type: WidgetType): string {
  switch (type) {
    case "ai-chat":
      return "AI 对话";
    case "sketch":
      return "手绘板";
    case "ink-group":
      return "手绘笔记";
    case "card":
    case "knowledge-card":
      return "卡片";
    case "interactive-web":
      return "交互实验";
    case "file-preview":
      return "代码预览";
    case "quiz":
      return "测试";
    case "note":
      return "笔记";
    default:
      return String(type);
  }
}

export function getPermissionModeLabel(mode: PermissionMode | undefined): string {
  return mode === "ask" ? "逐项审批" : "自动放行";
}

export function formatShortDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${Number(match[2])}月${Number(match[3])}日`;
  return dateStr;
}

export function formatRelativeTime(isoStr: string | null | undefined): string {
  if (!isoStr) return "";
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return formatShortDate(isoStr);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay} 天前`;
  return formatShortDate(isoStr);
}
