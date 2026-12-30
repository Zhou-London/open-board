import { useEffect, useRef } from "react";
import type { InteractiveWebWidget as InteractiveWebWidgetType } from "../../../core/types";
import { useTheme } from "../../lib/theme";

interface InteractiveWebWidgetProps {
  widget: InteractiveWebWidgetType;
  isInteractingBoard: boolean;
  onTelemetry: (widgetId: string, state: Record<string, unknown>) => void;
  onRequestExitFullscreen?: () => void;
}

export function InteractiveWebWidget({
  widget,
  isInteractingBoard,
  onTelemetry,
  onRequestExitFullscreen,
}: InteractiveWebWidgetProps) {
  const { resolved: theme } = useTheme();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;
  const onRequestExitFullscreenRef = useRef(onRequestExitFullscreen);
  onRequestExitFullscreenRef.current = onRequestExitFullscreen;

  const postThemeToIframe = (targetTheme: "light" | "dark") => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: "studio:theme", theme: targetTheme },
        "*",
      );
    } catch {
      // ignore cross-origin postMessage errors
    }
  };

  useEffect(() => {
    postThemeToIframe(theme);
  }, [theme]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const raw = event.data;
      if (!raw || typeof raw !== "object") return;

      const payload = raw as Record<string, unknown>;
      if (payload.type === "studio:escape") {
        onRequestExitFullscreenRef.current?.();
        return;
      }
      if (
        (payload.type === "studio:telemetry" || payload.type === "studio_telemetry") &&
        payload.state &&
        typeof payload.state === "object"
      ) {
        onTelemetryRef.current(widget.id, payload.state as Record<string, unknown>);
      } else if (
        payload.type === "telemetry" &&
        payload.payload &&
        typeof payload.payload === "object"
      ) {
        onTelemetryRef.current(widget.id, payload.payload as Record<string, unknown>);
      } else if (
        typeof payload.type === "string" &&
        payload.type.startsWith("studio") &&
        Object.keys(payload).length > 1
      ) {
        const { type: _ignoredType, ...rest } = payload;
        onTelemetryRef.current(widget.id, rest);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [widget.id]);

  const separator = widget.data.htmlUrl.includes("?") ? "&" : "?";
  const cacheBustedUrl = `${widget.data.htmlUrl}${separator}v=${widget.data.version}&theme=${theme}`;

  return (
    <div className="flex-1 min-h-0 flex flex-col relative">
      <div className="flex-1 min-h-0 relative">
        <iframe
          ref={iframeRef}
          title={widget.title}
          src={cacheBustedUrl}
          sandbox="allow-scripts"
          onLoad={() => postThemeToIframe(theme)}
          className="w-full h-full border-0 block bg-surface"
        />
        {isInteractingBoard ? (
          <div aria-hidden="true" className="absolute inset-0 z-10 bg-transparent" />
        ) : null}
      </div>

      {widget.data.telemetryUpdatedAt ? (
        <div className="shrink-0 ps-4 pe-8 py-2 border-t border-separator bg-surface-secondary flex items-center justify-between gap-2 text-xs text-muted">
          <span>实验状态已同步给教练</span>
          <span className="font-mono tabular-nums">v{widget.data.version}</span>
        </div>
      ) : null}
    </div>
  );
}
