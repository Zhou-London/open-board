import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as HeroUI from "@heroui/react";
import { Alert, Button, Skeleton } from "@heroui/react";
import type { Widget, WidgetManifest } from "../../core/types";
import { api } from "../lib/api";
import { formatMessage, type ResolvedLocale } from "../lib/i18n";
import { RichMarkdown } from "../components/RichMarkdown";
import { CardWidget } from "../components/widgets/CardWidget";
import { FilePreviewWidget } from "../components/widgets/FilePreviewWidget";
import type { WidgetComponent, WidgetComponentMap, WidgetHost } from "./sdk";

declare global {
  interface Window {
    __OPEN_BOARD_RUNTIME__?: Record<string, unknown>;
  }
}

let runtimeInstalled = false;

export function installWidgetRuntime(): void {
  if (runtimeInstalled || typeof window === "undefined") return;
  window.__OPEN_BOARD_RUNTIME__ = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "react/jsx-dev-runtime": jsxRuntime,
    "@heroui/react": HeroUI,
    "open-board/widget": { RichMarkdown },
  };
  runtimeInstalled = true;
}

const BUILTIN_WIDGET_COMPONENTS: Record<string, WidgetComponent<never>> = {
  card: CardWidget as WidgetComponent<never>,
  "file-preview": FilePreviewWidget as WidgetComponent<never>,
};

const moduleCache = new Map<string, Promise<WidgetComponent>>();

function loadDynamicWidget(
  boardId: string,
  manifest: WidgetManifest,
  locale: ResolvedLocale,
): Promise<WidgetComponent> {
  installWidgetRuntime();
  const key = `${boardId}:${manifest.type}@${manifest.version}:${manifest.updatedAt}`;
  const cached = moduleCache.get(key);
  if (cached) return cached;

  const bundleUrl = `${api.getWidgetBundleUrl(boardId, manifest.type, manifest.version)}&t=${encodeURIComponent(manifest.updatedAt)}`;
  const promise = import(/* @vite-ignore */ bundleUrl).then((mod) => {
    const comp = mod?.default;
    if (typeof comp !== "function") {
      throw new Error(formatMessage(locale, "widget.invalidExportError", { type: manifest.type }));
    }
    return comp as WidgetComponent;
  });
  promise.catch(() => {
    moduleCache.delete(key);
  });
  moduleCache.set(key, promise);
  return promise;
}

interface ErrorBoundaryProps {
  resetKey: string;
  locale: ResolvedLocale;
  onRetry: () => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class WidgetErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div className="p-4">
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content className="flex flex-col gap-3">
              <Alert.Title>{formatMessage(this.props.locale, "widget.renderErrorTitle")}</Alert.Title>
              <Alert.Description className="text-xs font-mono break-words">
                {this.state.error.message}
              </Alert.Description>
              <div>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    this.setState({ error: null });
                    this.props.onRetry();
                  }}
                >
                  {formatMessage(this.props.locale, "widget.renderRetry")}
                </Button>
              </div>
            </Alert.Content>
          </Alert>
        </div>
      );
    }
    return this.props.children;
  }
}

interface WidgetPluginRendererProps {
  widget: Widget;
  manifest?: WidgetManifest;
  host: WidgetHost;
  widgets?: WidgetComponentMap;
}

export function WidgetPluginRenderer({
  widget,
  manifest,
  host,
  widgets,
}: WidgetPluginRendererProps) {
  const staticComp = (widgets?.[widget.type] ??
    BUILTIN_WIDGET_COMPONENTS[widget.type]) as WidgetComponent | undefined;
  const [loadedComp, setLoadedComp] = React.useState<WidgetComponent | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [retryTick, setRetryTick] = React.useState(0);

  React.useEffect(() => {
    if (staticComp) return;
    if (!manifest) {
      setLoadedComp(null);
      setLoadError(formatMessage(host.locale, "widget.notFoundError", { type: widget.type }));
      return;
    }

    let cancelled = false;
    setLoadError(null);
    loadDynamicWidget(host.boardId, manifest, host.locale)
      .then((comp) => {
        if (!cancelled) setLoadedComp(() => comp);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadedComp(null);
          setLoadError(
            err instanceof Error ? err.message : formatMessage(host.locale, "widget.loadBundleError"),
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [staticComp, host.boardId, host.locale, manifest, widget.type, retryTick]);

  const Component = staticComp ?? loadedComp;

  if (!staticComp && loadError) {
    return (
      <div className="p-4">
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content className="flex flex-col gap-3">
            <Alert.Title>{formatMessage(host.locale, "widget.loadErrorTitle")}</Alert.Title>
            <Alert.Description className="text-xs">{loadError}</Alert.Description>
            <div>
              <Button size="sm" variant="secondary" onPress={() => setRetryTick((n) => n + 1)}>
                {formatMessage(host.locale, "common.reload")}
              </Button>
            </div>
          </Alert.Content>
        </Alert>
      </div>
    );
  }

  if (!Component) {
    return (
      <div className="flex-1 p-4 flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-5 w-1/2 rounded-lg" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  const resetKey = `${widget.id}:${manifest?.version ?? 1}:${manifest?.updatedAt ?? ""}:${retryTick}`;

  return (
    <WidgetErrorBoundary
      resetKey={resetKey}
      locale={host.locale}
      onRetry={() => setRetryTick((n) => n + 1)}
    >
      <Component
        data={(widget.data ?? {}) as Record<string, unknown>}
        title={widget.title}
        host={host}
      />
    </WidgetErrorBoundary>
  );
}
