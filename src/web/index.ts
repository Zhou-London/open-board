export { AppShell, type AppShellOverflowItem } from "./components/AppShell";
export { RichMarkdown } from "./components/RichMarkdown";
export { FramelessWidgetFrame } from "./components/canvas/FramelessWidgetFrame";
export { InfiniteBoard, type FocusWidgetRequest } from "./components/canvas/InfiniteBoard";
export { InkGroupFrame, InkGroupMobileView } from "./components/canvas/InkGroupFrame";
export { PaletteWidget, type BoardTool, type StrokeWidthTier } from "./components/canvas/PaletteWidget";
export { WidgetFrame, type OverflowMenuItem } from "./components/canvas/WidgetFrame";
export { AiChatWidget } from "./components/widgets/AiChatWidget";
export { CardWidget } from "./components/widgets/CardWidget";
export { FilePreviewWidget } from "./components/widgets/FilePreviewWidget";
export { SketchWidget } from "./components/widgets/SketchWidget";
export { FilePickerModal } from "./components/modals/FilePickerModal";
export { NewCardModal } from "./components/modals/NewCardModal";
export { NewSessionModal } from "./components/modals/NewSessionModal";
export { PermissionModal } from "./components/modals/PermissionModal";
export { PromoteWidgetModal } from "./components/modals/PromoteWidgetModal";
export { SettingsModal } from "./components/modals/SettingsModal";
export { WidgetLibraryModal } from "./components/modals/WidgetLibraryModal";
export { BoardPage, type BoardPageProps } from "./pages/BoardPage";
export { SessionsHomePage } from "./pages/SessionsHomePage";
export { ApiError, api, requestJson } from "./lib/api";
export {
  formatMessage,
  getLocalizedToolLabel,
  resolveLocale,
  useI18n,
  type MessageKey,
  type ResolvedLocale,
} from "./lib/i18n";
export {
  formatDurationMs,
  formatRelativeTime,
  formatShortDate,
  getObserveStateLabel,
  getPermissionModeLabel,
  getWidgetTypeLabel,
} from "./lib/labels";
export {
  boundsIntersect,
  computeStrokesBounds,
  renderInkGroupToPngDataUrl,
  renderSketchToPngDataUrl,
  shiftStroke,
  strokeHitByEraser,
  useIsDesktopBoard,
} from "./lib/media";
export {
  DEFAULT_SETTINGS,
  SettingsProvider,
  useOpenBoardSettings,
} from "./lib/settings";
export { ThemeProvider, useTheme } from "./lib/theme";
export { useBoardSocket } from "./lib/ws";
export { WidgetPluginRenderer, installWidgetRuntime } from "./widgets/runtime";
export type {
  WidgetComponent,
  WidgetComponentMap,
  WidgetComponentProps,
  WidgetHost,
} from "./widgets/sdk";
