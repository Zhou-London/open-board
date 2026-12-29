import { useEffect, useMemo, useState, type ComponentType } from "react";
import type { PluginStateSummary } from "@open-board/core";

export interface ExternalWebPluginRoute {
  path: string;
  element: ComponentType;
}

export interface ExternalWebPluginModule {
  id: string;
  routes: ExternalWebPluginRoute[];
}

export interface LoadedPluginEntry {
  pluginId: string;
  webEntryUrl: string;
  routes: ExternalWebPluginRoute[];
}

function syncPluginStylesheets(activePlugins: PluginStateSummary[]): void {
  if (typeof document === "undefined") return;
  const desired = new Map<string, string>();
  for (const p of activePlugins) {
    if (p.cssEntryUrl) desired.set(p.id, p.cssEntryUrl);
  }

  const existing = document.querySelectorAll<HTMLLinkElement>("link[data-open-board-plugin-css]");
  existing.forEach((link) => {
    const id = link.getAttribute("data-open-board-plugin-css") ?? "";
    const wantHref = desired.get(id);
    if (!wantHref) {
      link.remove();
    } else if (link.getAttribute("href") !== wantHref) {
      link.setAttribute("href", wantHref);
      desired.delete(id);
    } else {
      desired.delete(id);
    }
  });

  for (const [id, href] of desired) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.setAttribute("data-open-board-plugin-css", id);
    document.head.appendChild(link);
  }
}

/**
 * Dynamically loads ESM frontend bundles & stylesheets for active external plugins,
 * and cleans up routes & CSS links automatically when a plugin is disabled or removed.
 */
export function useLoadedPlugins(plugins: PluginStateSummary[]): {
  routes: Array<ExternalWebPluginRoute & { pluginId: string }>;
  loading: boolean;
  errors: Record<string, string>;
} {
  const activeWithWeb = useMemo(
    () => plugins.filter((p) => p.status === "active" && Boolean(p.webEntryUrl)),
    [plugins],
  );

  const [loadedMap, setLoadedMap] = useState<Record<string, LoadedPluginEntry>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    syncPluginStylesheets(activeWithWeb);
  }, [activeWithWeb]);

  useEffect(() => {
    let cancelled = false;
    const activeIds = new Set(activeWithWeb.map((p) => p.id));

    // Prune deactivated or removed plugins immediately
    setLoadedMap((prev) => {
      let changed = false;
      const next: Record<string, LoadedPluginEntry> = {};
      for (const [id, entry] of Object.entries(prev)) {
        if (activeIds.has(id)) {
          next[id] = entry;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    setErrors((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [id, msg] of Object.entries(prev)) {
        if (activeIds.has(id)) next[id] = msg;
        else changed = true;
      }
      return changed ? next : prev;
    });

    for (const plugin of activeWithWeb) {
      const url = plugin.webEntryUrl!;
      const existing = loadedMap[plugin.id];
      if (existing && existing.webEntryUrl === url) continue;

      void (async () => {
        try {
          const imported = (await import(/* @vite-ignore */ url)) as {
            default?: ExternalWebPluginModule;
            plugin?: ExternalWebPluginModule;
            routes?: ExternalWebPluginRoute[];
          };
          const mod = imported.default ?? imported.plugin ?? (imported.routes ? { id: plugin.id, routes: imported.routes } : null);
          if (!mod || !Array.isArray(mod.routes)) {
            throw new Error(`插件 ${plugin.id} 未导出合法的 routes 列表`);
          }
          if (cancelled) return;
          setLoadedMap((prev) => ({
            ...prev,
            [plugin.id]: {
              pluginId: plugin.id,
              webEntryUrl: url,
              routes: mod.routes,
            },
          }));
          setErrors((prev) => {
            if (!(plugin.id in prev)) return prev;
            const next = { ...prev };
            delete next[plugin.id];
            return next;
          });
        } catch (err) {
          if (cancelled) return;
          setErrors((prev) => ({
            ...prev,
            [plugin.id]: err instanceof Error ? err.message : String(err),
          }));
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [activeWithWeb, loadedMap]);

  const loading = useMemo(
    () =>
      activeWithWeb.some((p) => {
        const loaded = loadedMap[p.id];
        const hasErr = Boolean(errors[p.id]);
        return !hasErr && (!loaded || loaded.webEntryUrl !== p.webEntryUrl);
      }),
    [activeWithWeb, loadedMap, errors],
  );

  const routes = useMemo(() => {
    const out: Array<ExternalWebPluginRoute & { pluginId: string }> = [];
    for (const p of activeWithWeb) {
      const entry = loadedMap[p.id];
      if (!entry) continue;
      for (const route of entry.routes) {
        out.push({ ...route, pluginId: p.id });
      }
    }
    return out;
  }, [activeWithWeb, loadedMap]);

  return { routes, loading, errors };
}
