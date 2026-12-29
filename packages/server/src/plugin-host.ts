import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  PluginConfigField,
  PluginManifest,
  PluginStateSummary,
  PluginStatus,
} from '@open-board/core';
import type {
  BoardStorageAdapter,
  McpToolRegistration,
  PermissionHookInput,
  PermissionHookResult,
  PluginRouteContext,
  PromptHookInput,
  ServerBoardPlugin,
  ServerBoardPluginFactory,
  ServerPluginRuntimeApi,
} from '@open-board/core/server';
import type { BoardStore } from './board-store.js';
import type { StoredExternalPluginEntry } from './config.js';
import type { OpenBoardMcpServer } from './mcp-server.js';

const PLUGIN_ASSET_MIME: Record<string, string> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const MANIFEST_FILENAME = 'open-board-plugin.json';

interface DiscoveredPlugin {
  sourcePath: string;
  pluginDir: string;
  manifest: PluginManifest;
  serverAbsPath: string;
  webRelPath?: string;
  cssRelPath?: string;
}

interface ManagedPluginRecord {
  id: string;
  name: string;
  version?: string;
  description: string;
  navLabel?: string;
  basePath?: string;
  configFields?: PluginConfigField[];
  external: boolean;
  sourcePath?: string;
  pluginDir?: string;
  serverAbsPath?: string;
  webRelPath?: string;
  cssRelPath?: string;
  webEntryUrl?: string;
  cssEntryUrl?: string;
  loadedAt?: number;
  plugin: ServerBoardPlugin | null;
  enabled: boolean;
  status: PluginStatus;
  error?: string;
  config: Record<string, unknown>;
  storagePrefixes: string[];
  mcpToolNames: string[];
  permissionHooks: Array<(input: PermissionHookInput) => PermissionHookResult | null>;
  promptHooks: Array<(input: PromptHookInput) => Promise<string | null> | string | null>;
  routeHandlers: Array<(ctx: PluginRouteContext) => Promise<boolean>>;
}

function resolveContained(rootDir: string, relPath: string): string | null {
  const clean = relPath.replace(/^\/+/, '');
  const full = path.resolve(rootDir, clean);
  const rel = path.relative(rootDir, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return full;
}

function makeBrokenId(sourcePath: string): string {
  const slug = path
    .basename(sourcePath)
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  const hash = crypto.createHash('sha1').update(sourcePath).digest('hex').slice(0, 6);
  return `ext-${slug || 'plugin'}-${hash}`;
}

export async function discoverExternalPlugin(sourcePathInput: string): Promise<DiscoveredPlugin> {
  const trimmed = sourcePathInput.trim();
  if (!trimmed) {
    throw new Error('插件目录路径不能为空');
  }
  const sourcePath = path.resolve(trimmed);
  const stat = await fs.stat(sourcePath).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`目录不存在或不是有效文件夹：${sourcePath}`);
  }

  const candidates = [
    path.join(sourcePath, MANIFEST_FILENAME),
    path.join(sourcePath, '.ops', 'board-plugin', MANIFEST_FILENAME),
  ];

  let manifestPath: string | null = null;
  for (const candidate of candidates) {
    const s = await fs.stat(candidate).catch(() => null);
    if (s && s.isFile()) {
      manifestPath = candidate;
      break;
    }
  }

  if (!manifestPath) {
    throw new Error(
      `该目录下未找到 ${MANIFEST_FILENAME}（支持插件根目录或 .ops/board-plugin/ 子目录）`,
    );
  }

  const pluginDir = path.dirname(manifestPath);
  let manifest: PluginManifest;
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, 'utf-8')) as PluginManifest;
  } catch (err) {
    throw new Error(
      `解析 ${MANIFEST_FILENAME} 失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!manifest || typeof manifest.id !== 'string' || !/^[a-z0-9][a-z0-9-_]{1,63}$/i.test(manifest.id)) {
    throw new Error(`${MANIFEST_FILENAME} 缺少合法的 id 字段`);
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
    throw new Error(`${MANIFEST_FILENAME} 缺少合法的 name 字段`);
  }
  if (typeof manifest.server !== 'string' || !manifest.server.trim()) {
    throw new Error(`${MANIFEST_FILENAME} 缺少 server 入口字段`);
  }

  const serverAbsPath = resolveContained(pluginDir, manifest.server);
  if (!serverAbsPath) {
    throw new Error(`${MANIFEST_FILENAME} 的 server 路径超出插件目录范围`);
  }
  const serverStat = await fs.stat(serverAbsPath).catch(() => null);
  if (!serverStat || !serverStat.isFile()) {
    throw new Error(`插件服务端产物未构建：${serverAbsPath}（请在插件目录执行 pnpm build）`);
  }

  let webRelPath: string | undefined;
  if (manifest.web) {
    const webAbs = resolveContained(pluginDir, manifest.web);
    if (!webAbs) throw new Error(`${MANIFEST_FILENAME} 的 web 路径超出插件目录范围`);
    const ws = await fs.stat(webAbs).catch(() => null);
    if (!ws || !ws.isFile()) {
      throw new Error(`插件前端产物未构建：${webAbs}（请在插件目录执行 pnpm build）`);
    }
    webRelPath = path.relative(pluginDir, webAbs).replace(/\\/g, '/');
  }

  let cssRelPath: string | undefined;
  if (manifest.css) {
    const cssAbs = resolveContained(pluginDir, manifest.css);
    if (!cssAbs) throw new Error(`${MANIFEST_FILENAME} 的 css 路径超出插件目录范围`);
    const cs = await fs.stat(cssAbs).catch(() => null);
    if (cs && cs.isFile()) {
      cssRelPath = path.relative(pluginDir, cssAbs).replace(/\\/g, '/');
    }
  }

  return {
    sourcePath,
    pluginDir,
    manifest,
    serverAbsPath,
    webRelPath,
    cssRelPath,
  };
}

async function importServerPluginModule(serverAbsPath: string): Promise<ServerBoardPlugin> {
  const st = await fs.stat(serverAbsPath);
  const url = `${pathToFileURL(serverAbsPath).href}?v=${Math.round(st.mtimeMs)}`;
  const mod = (await import(url)) as {
    createPlugin?: ServerBoardPluginFactory;
    default?: ServerBoardPluginFactory | ServerBoardPlugin;
  };
  const factoryOrObj = mod.createPlugin ?? mod.default;
  const plugin = typeof factoryOrObj === 'function' ? factoryOrObj() : factoryOrObj;
  if (
    !plugin ||
    typeof plugin !== 'object' ||
    typeof plugin.id !== 'string' ||
    typeof plugin.activate !== 'function' ||
    typeof plugin.validateConfig !== 'function'
  ) {
    throw new Error(`插件服务端入口未导出合法的 createPlugin() 工厂函数：${serverAbsPath}`);
  }
  return plugin;
}

export class PluginHost {
  private readonly records = new Map<string, ManagedPluginRecord>();
  private readonly store: BoardStore;
  private readonly mcpServer: OpenBoardMcpServer;
  private readonly baseApiFactory: (rec: ManagedPluginRecord) => ServerPluginRuntimeApi;

  constructor(options: {
    store: BoardStore;
    mcpServer: OpenBoardMcpServer;
    createBaseApi: (registrations: {
      registerStorageAdapter: (adapter: BoardStorageAdapter) => void;
      registerMcpTool: (tool: McpToolRegistration) => void;
      registerPermissionHook: (
        hook: (input: PermissionHookInput) => PermissionHookResult | null,
      ) => void;
      registerPromptHook: (
        hook: (input: PromptHookInput) => Promise<string | null> | string | null,
      ) => void;
      registerRouteHandler: (handler: (ctx: PluginRouteContext) => Promise<boolean>) => void;
    }) => ServerPluginRuntimeApi;
  }) {
    this.store = options.store;
    this.mcpServer = options.mcpServer;
    this.baseApiFactory = (rec) =>
      options.createBaseApi({
        registerStorageAdapter: (adapter) => {
          this.store.registerAdapter(adapter);
          if (!rec.storagePrefixes.includes(adapter.prefix)) {
            rec.storagePrefixes.push(adapter.prefix);
          }
        },
        registerMcpTool: (tool) => {
          this.mcpServer.registerTool(tool);
          if (!rec.mcpToolNames.includes(tool.definition.name)) {
            rec.mcpToolNames.push(tool.definition.name);
          }
        },
        registerPermissionHook: (hook) => {
          rec.permissionHooks.push(hook);
        },
        registerPromptHook: (hook) => {
          rec.promptHooks.push(hook);
        },
        registerRouteHandler: (handler) => {
          rec.routeHandlers.push(handler);
        },
      });
  }

  /** Register an in-process plugin directly (used by unit tests or embedded host extensions). */
  register(plugin: ServerBoardPlugin): void {
    this.records.set(plugin.id, {
      id: plugin.id,
      name: plugin.name,
      version: plugin.version,
      description: plugin.description,
      navLabel: plugin.navLabel,
      basePath: plugin.basePath,
      configFields: plugin.configFields,
      external: false,
      plugin,
      enabled: false,
      status: 'disabled',
      config: {},
      storagePrefixes: [],
      mcpToolNames: [],
      permissionHooks: [],
      promptHooks: [],
      routeHandlers: [],
    });
  }

  /**
   * Loads persisted configs for in-process + external plugins on startup.
   * Broken or invalid external plugins degrade cleanly to `status: 'error'` so pure Open Board always boots!
   */
  async bootAll(): Promise<void> {
    // 1. In-process registered plugins
    for (const rec of this.records.values()) {
      if (rec.external) continue;
      const persisted = await this.store.getPluginConfig(rec.id);
      await this.applyState(rec.id, persisted.enabled, persisted.config, false);
    }

    // 2. External plugins declared in config.json / OPEN_BOARD_PLUGIN_PATHS
    const externalEntries = await this.store.listExternalPlugins();
    for (const entry of externalEntries) {
      await this.loadExternalEntry(entry, false);
    }
  }

  private applyManifestDefaults(
    manifest: PluginManifest,
    sourcePath: string,
    config: Record<string, unknown>,
  ): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...config };
    for (const field of manifest.configFields ?? []) {
      if (field.defaultFromSourceDir && (merged[field.key] === undefined || merged[field.key] === '')) {
        merged[field.key] = sourcePath;
      }
    }
    return merged;
  }

  private async loadExternalEntry(
    entry: StoredExternalPluginEntry,
    persist: boolean,
  ): Promise<PluginStateSummary> {
    const normalizedSource = path.resolve(entry.sourcePath);
    try {
      const discovered = await discoverExternalPlugin(normalizedSource);
      const { manifest } = discovered;
      const existing = this.records.get(manifest.id);
      if (existing) {
        await this.tearDownRecord(existing);
      }

      const nextConfig = this.applyManifestDefaults(manifest, normalizedSource, entry.config);
      const rec: ManagedPluginRecord = {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description,
        navLabel: manifest.navLabel,
        basePath: manifest.basePath,
        configFields: manifest.configFields,
        external: true,
        sourcePath: normalizedSource,
        pluginDir: discovered.pluginDir,
        serverAbsPath: discovered.serverAbsPath,
        webRelPath: discovered.webRelPath,
        cssRelPath: discovered.cssRelPath,
        plugin: null,
        enabled: entry.enabled,
        status: 'disabled',
        config: nextConfig,
        storagePrefixes: [],
        mcpToolNames: [],
        permissionHooks: [],
        promptHooks: [],
        routeHandlers: [],
      };
      this.records.set(rec.id, rec);

      if (persist) {
        await this.store.upsertExternalPlugin({
          id: rec.id,
          sourcePath: normalizedSource,
          enabled: entry.enabled,
          config: nextConfig,
        });
      }

      return await this.applyState(rec.id, entry.enabled, nextConfig, persist);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const fallbackId = entry.id || makeBrokenId(normalizedSource);
      const rec: ManagedPluginRecord = {
        id: fallbackId,
        name: path.basename(normalizedSource) || fallbackId,
        description: `外部插件 (${normalizedSource})`,
        external: true,
        sourcePath: normalizedSource,
        plugin: null,
        enabled: entry.enabled,
        status: entry.enabled ? 'error' : 'disabled',
        error: errorMsg,
        config: { ...entry.config },
        storagePrefixes: [],
        mcpToolNames: [],
        permissionHooks: [],
        promptHooks: [],
        routeHandlers: [],
      };
      this.records.set(rec.id, rec);
      if (persist) {
        await this.store.upsertExternalPlugin({
          id: rec.id,
          sourcePath: normalizedSource,
          enabled: entry.enabled,
          config: rec.config,
        });
      }
      return this.toSummary(rec);
    }
  }

  /** Register a new external plugin directory at runtime from Settings or CLI. */
  async registerExternalPlugin(params: {
    sourcePath: string;
    enabled?: boolean;
    config?: Record<string, unknown>;
  }): Promise<PluginStateSummary> {
    const normalizedSource = path.resolve(params.sourcePath.trim());
    // Discover strictly upfront when registering via UI so invalid paths fail fast with clear explanation
    const discovered = await discoverExternalPlugin(normalizedSource);
    const existing = this.records.get(discovered.manifest.id);
    if (existing && existing.sourcePath !== normalizedSource) {
      await this.tearDownRecord(existing);
    }
    const mergedConfig = this.applyManifestDefaults(
      discovered.manifest,
      normalizedSource,
      params.config ?? existing?.config ?? {},
    );
    return await this.loadExternalEntry(
      {
        id: discovered.manifest.id,
        sourcePath: normalizedSource,
        enabled: params.enabled ?? false,
        config: mergedConfig,
      },
      true,
    );
  }

  async removePlugin(pluginId: string): Promise<void> {
    const rec = this.records.get(pluginId);
    if (!rec) {
      throw new Error(`未找到插件：${pluginId}`);
    }
    if (!rec.external) {
      throw new Error('内置插件不支持移除，可选择停用');
    }
    await this.tearDownRecord(rec);
    this.records.delete(pluginId);
    await this.store.removeExternalPlugin(pluginId, rec.sourcePath);
  }

  private async tearDownRecord(rec: ManagedPluginRecord): Promise<void> {
    for (const prefix of rec.storagePrefixes) {
      this.store.unregisterAdapter(prefix);
    }
    for (const name of rec.mcpToolNames) {
      this.mcpServer.unregisterTool(name);
    }
    rec.storagePrefixes = [];
    rec.mcpToolNames = [];
    rec.permissionHooks = [];
    rec.promptHooks = [];
    rec.routeHandlers = [];
    rec.webEntryUrl = undefined;
    rec.cssEntryUrl = undefined;
    if (rec.plugin?.deactivate) {
      try {
        await rec.plugin.deactivate();
      } catch {
        // non-fatal cleanup
      }
    }
  }

  async configurePlugin(
    pluginId: string,
    patch: { enabled?: boolean; config?: Record<string, unknown>; sourcePath?: string },
  ): Promise<PluginStateSummary> {
    const rec = this.records.get(pluginId);
    if (!rec) {
      throw new Error(`未找到插件：${pluginId}`);
    }

    const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : rec.enabled;
    const nextConfig =
      patch.config !== undefined ? { ...rec.config, ...patch.config } : { ...rec.config };

    if (rec.external) {
      const nextSource = patch.sourcePath ? path.resolve(patch.sourcePath.trim()) : rec.sourcePath!;
      // Re-discover manifest & bundles on enable or path update so rebuilt plugins hot-reload cleanly!
      if (nextEnabled || patch.sourcePath) {
        return await this.loadExternalEntry(
          {
            id: rec.id,
            sourcePath: nextSource,
            enabled: nextEnabled,
            config: nextConfig,
          },
          true,
        );
      }
    }

    return await this.applyState(pluginId, nextEnabled, nextConfig, true);
  }

  private async computeWebUrls(rec: ManagedPluginRecord): Promise<void> {
    rec.webEntryUrl = undefined;
    rec.cssEntryUrl = undefined;
    if (!rec.external || !rec.pluginDir) return;
    if (rec.webRelPath) {
      const webAbs = resolveContained(rec.pluginDir, rec.webRelPath);
      if (webAbs) {
        const st = await fs.stat(webAbs).catch(() => null);
        if (st && st.isFile()) {
          rec.webEntryUrl = `/api/plugins/${encodeURIComponent(rec.id)}/assets/${rec.webRelPath}?v=${Math.round(st.mtimeMs)}`;
        }
      }
    }
    if (rec.cssRelPath) {
      const cssAbs = resolveContained(rec.pluginDir, rec.cssRelPath);
      if (cssAbs) {
        const st = await fs.stat(cssAbs).catch(() => null);
        if (st && st.isFile()) {
          rec.cssEntryUrl = `/api/plugins/${encodeURIComponent(rec.id)}/assets/${rec.cssRelPath}?v=${Math.round(st.mtimeMs)}`;
        }
      }
    }
  }

  private async applyState(
    pluginId: string,
    enabled: boolean,
    config: Record<string, unknown>,
    persist: boolean,
  ): Promise<PluginStateSummary> {
    const rec = this.records.get(pluginId);
    if (!rec) {
      throw new Error(`未找到插件：${pluginId}`);
    }

    await this.tearDownRecord(rec);
    rec.enabled = enabled;
    rec.config = { ...config };
    rec.error = undefined;

    if (persist) {
      if (rec.external && rec.sourcePath) {
        await this.store.upsertExternalPlugin({
          id: rec.id,
          sourcePath: rec.sourcePath,
          enabled,
          config: rec.config,
        });
      } else {
        await this.store.savePluginConfig(pluginId, { enabled, config: rec.config });
      }
    }

    if (!enabled) {
      rec.status = 'disabled';
      return this.toSummary(rec);
    }

    if (rec.external) {
      if (!rec.serverAbsPath) {
        rec.status = 'error';
        rec.error = rec.error || '插件服务端入口不可用';
        return this.toSummary(rec);
      }
      try {
        rec.plugin = await importServerPluginModule(rec.serverAbsPath);
      } catch (err) {
        rec.status = 'error';
        rec.error = err instanceof Error ? err.message : String(err);
        return this.toSummary(rec);
      }
    }

    if (!rec.plugin) {
      rec.status = 'error';
      rec.error = '插件服务端模块未就绪';
      return this.toSummary(rec);
    }

    const validation = await rec.plugin.validateConfig(rec.config);
    if (!validation.ok) {
      rec.status = 'error';
      rec.error = validation.error;
      return this.toSummary(rec);
    }

    try {
      const api = this.baseApiFactory(rec);
      await rec.plugin.activate(api, rec.config);
      await this.computeWebUrls(rec);
      rec.status = 'active';
      rec.error = undefined;
      rec.loadedAt = Date.now();
    } catch (err) {
      await this.tearDownRecord(rec);
      rec.status = 'error';
      rec.error = err instanceof Error ? err.message : String(err);
    }

    return this.toSummary(rec);
  }

  /** Serves built frontend ESM / CSS / asset files belonging to an active external plugin. */
  async servePluginAsset(
    pluginId: string,
    assetRelPath: string,
    res: ServerResponse,
  ): Promise<boolean> {
    const rec = this.records.get(pluginId);
    if (!rec || !rec.external || rec.status !== 'active' || !rec.pluginDir) {
      return false;
    }
    const safePath = resolveContained(rec.pluginDir, assetRelPath);
    if (!safePath) return false;
    try {
      const st = await fs.stat(safePath);
      if (!st.isFile()) return false;
      const data = await fs.readFile(safePath);
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': PLUGIN_ASSET_MIME[ext] ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(data);
      return true;
    } catch {
      return false;
    }
  }

  private toSummary(rec: ManagedPluginRecord): PluginStateSummary {
    return {
      id: rec.id,
      name: rec.name,
      version: rec.version,
      description: rec.description,
      enabled: rec.enabled,
      status: rec.status,
      error: rec.error,
      config: { ...rec.config },
      navLabel: rec.navLabel,
      basePath: rec.basePath,
      sourcePath: rec.sourcePath,
      pluginDir: rec.pluginDir,
      configFields: rec.configFields,
      webEntryUrl: rec.status === 'active' ? rec.webEntryUrl : undefined,
      cssEntryUrl: rec.status === 'active' ? rec.cssEntryUrl : undefined,
      loadedAt: rec.loadedAt,
    };
  }

  listSummaries(): PluginStateSummary[] {
    return Array.from(this.records.values()).map((r) => this.toSummary(r));
  }

  getActivePermissionHooks(): Array<(input: PermissionHookInput) => PermissionHookResult | null> {
    const hooks: Array<(input: PermissionHookInput) => PermissionHookResult | null> = [];
    for (const rec of this.records.values()) {
      if (rec.status === 'active') hooks.push(...rec.permissionHooks);
    }
    return hooks;
  }

  async collectExtraPrompts(input: PromptHookInput): Promise<string[]> {
    const parts: string[] = [];
    for (const rec of this.records.values()) {
      if (rec.status !== 'active') continue;
      for (const hook of rec.promptHooks) {
        const text = await hook(input);
        if (text && text.trim()) parts.push(text.trim());
      }
    }
    return parts;
  }

  async dispatchRoute(ctx: PluginRouteContext): Promise<boolean> {
    for (const rec of this.records.values()) {
      if (rec.status !== 'active') continue;
      for (const handler of rec.routeHandlers) {
        if (await handler(ctx)) return true;
      }
    }
    return false;
  }

  async shutdown(): Promise<void> {
    for (const rec of this.records.values()) {
      await this.tearDownRecord(rec);
    }
  }
}
