import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import esbuild from 'esbuild';
import {
  BUILTIN_WIDGET_MANIFESTS,
  RESERVED_WIDGET_TYPES,
  type AppWidgetManifest,
  type PromoteWidgetRequest,
  type WidgetChrome,
  type WidgetDefinition,
  type WidgetManifest,
  type WidgetScope,
} from '../core/index.js';
import type { BoardStore } from './board-store.js';

const WIDGET_TYPE_RE = /^[a-z][a-z0-9-]{1,47}$/;

export const ALLOWED_WIDGET_IMPORTS = new Set([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  '@heroui/react',
  'open-board/widget',
]);

export interface DefineWidgetInput {
  type: string;
  name: string;
  description: string;
  propsSchema?: Record<string, unknown>;
  code: string;
  chrome?: WidgetChrome;
  defaultSize?: { w: number; h: number };
}

interface StoredWidgetMeta {
  type: string;
  name: string;
  description: string;
  chrome: WidgetChrome;
  defaultSize: { w: number; h: number };
  propsSchema: Record<string, unknown>;
  version: number;
  updatedAt: string;
}

function assertValidWidgetType(raw: string): string {
  const type = raw.trim().toLowerCase();
  if (!WIDGET_TYPE_RE.test(type)) {
    throw new Error('组件 type 必须为 2–48 位小写字母、数字或连字符，且以字母开头。');
  }
  if (RESERVED_WIDGET_TYPES.has(type)) {
    throw new Error(`组件类型 "${type}" 为内置保留名，请更换其他名称。`);
  }
  return type;
}

function clampDimension(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmp, content, 'utf-8');
  await fs.rename(tmp, filePath);
}

export async function compileWidgetTsx(type: string, sourceCode: string): Promise<string> {
  if (!sourceCode.trim()) {
    throw new Error('组件代码不能为空。');
  }

  let result: esbuild.BuildResult;
  try {
    result = await esbuild.build({
      stdin: {
        contents: sourceCode,
        loader: 'tsx',
        sourcefile: `${type}.tsx`,
      },
      bundle: true,
      write: false,
      format: 'cjs',
      jsx: 'automatic',
      target: 'es2022',
      logLevel: 'silent',
      plugins: [
        {
          name: 'open-board-widget-allowlist',
          setup(build) {
            build.onResolve({ filter: /.*/ }, (args) => {
              if (args.kind === 'entry-point') return null;
              if (ALLOWED_WIDGET_IMPORTS.has(args.path)) {
                return { path: args.path, external: true };
              }
              return {
                errors: [
                  {
                    text: `不允许导入 "${args.path}"；仅允许导入：react、@heroui/react、open-board/widget`,
                  },
                ],
              };
            });
          },
        },
      ],
    });
  } catch (err) {
    const failure = err as { errors?: esbuild.Message[] };
    if (Array.isArray(failure.errors) && failure.errors.length > 0) {
      const formatted = failure.errors
        .slice(0, 5)
        .map((e) => {
          const loc = e.location ? `第 ${e.location.line} 行第 ${e.location.column + 1} 列: ` : '';
          return `${loc}${e.text}`;
        })
        .join('\n');
      throw new Error(`组件 TypeScript 编译失败：\n${formatted}`);
    }
    throw err;
  }

  const output = result.outputFiles?.[0]?.text ?? '';
  if (!output.includes('default') && !output.includes('module.exports')) {
    throw new Error('组件必须使用 export default 导出 React 组件函数。');
  }

  return [
    'const __rt = globalThis.__OPEN_BOARD_RUNTIME__;',
    'const __req = (id) => {',
    '  if (!__rt || !__rt[id]) throw new Error("Open Board widget runtime missing: " + id);',
    '  return __rt[id];',
    '};',
    'const __mod = { exports: {} };',
    '((require, module, exports) => {',
    output,
    '})(__req, __mod, __mod.exports);',
    'const __exp = __mod.exports;',
    'export default __exp?.default ?? __exp;',
  ].join('\n');
}

export class WidgetRegistry {
  private readonly store: BoardStore;
  private readonly appWidgets = new Map<string, WidgetManifest>();

  constructor(store: BoardStore, appWidgets: readonly AppWidgetManifest[] = []) {
    this.store = store;
    const now = new Date().toISOString();
    for (const item of appWidgets) {
      const type = assertValidWidgetType(item.type);
      this.appWidgets.set(type, {
        type,
        name: item.name.trim() || type,
        description: item.description.trim() || item.name.trim() || type,
        chrome: item.chrome === 'frameless' ? 'frameless' : 'frame',
        defaultSize: {
          w: clampDimension(item.defaultSize?.w, 520, 240, 1200),
          h: clampDimension(item.defaultSize?.h, 400, 180, 1000),
        },
        propsSchema:
          item.propsSchema && typeof item.propsSchema === 'object'
            ? item.propsSchema
            : { type: 'object', properties: {} },
        scope: 'builtin',
        version: Number(item.version) || 1,
        updatedAt: now,
      });
    }
  }

  private assertWritableWidgetType(raw: string): string {
    const type = assertValidWidgetType(raw);
    if (this.appWidgets.has(type)) {
      throw new Error(`组件类型 "${type}" 已由宿主应用内置注册，请更换其他名称。`);
    }
    return type;
  }

  private libraryRoot(): string {
    return path.join(this.store.dataDir, 'widget-library');
  }

  private async boardWidgetsRoot(boardId: string): Promise<string> {
    return path.join(await this.store.resolveBoardDir(boardId), 'custom-widgets');
  }

  private async readStoredManifest(
    dir: string,
    scope: WidgetScope,
    boardId?: string,
  ): Promise<WidgetManifest | null> {
    try {
      const raw = JSON.parse(
        await fs.readFile(path.join(dir, 'manifest.json'), 'utf-8'),
      ) as StoredWidgetMeta;
      if (!raw?.type || !raw?.name) return null;
      return {
        type: raw.type,
        name: raw.name,
        description: raw.description || raw.name,
        chrome: raw.chrome === 'frameless' ? 'frameless' : 'frame',
        defaultSize: {
          w: clampDimension(raw.defaultSize?.w, 520, 240, 1200),
          h: clampDimension(raw.defaultSize?.h, 400, 180, 1000),
        },
        propsSchema:
          raw.propsSchema && typeof raw.propsSchema === 'object'
            ? raw.propsSchema
            : { type: 'object', properties: {} },
        scope,
        ...(scope === 'board' && boardId ? { boardId } : {}),
        version: Number(raw.version) || 1,
        updatedAt: raw.updatedAt || new Date().toISOString(),
      };
    } catch {
      return null;
    }
  }

  private async listFromDir(
    rootDir: string,
    scope: WidgetScope,
    boardId?: string,
  ): Promise<WidgetManifest[]> {
    let entries;
    try {
      entries = await fs.readdir(rootDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const manifests: WidgetManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifest = await this.readStoredManifest(
        path.join(rootDir, entry.name),
        scope,
        boardId,
      );
      if (manifest) manifests.push(manifest);
    }
    return manifests.sort((a, b) => a.type.localeCompare(b.type));
  }

  async listLibraryManifests(): Promise<WidgetManifest[]> {
    return this.listFromDir(this.libraryRoot(), 'library');
  }

  async listBoardLocalManifests(boardId: string): Promise<WidgetManifest[]> {
    return this.listFromDir(await this.boardWidgetsRoot(boardId), 'board', boardId);
  }

  async listManifests(boardId?: string): Promise<WidgetManifest[]> {
    const map = new Map<string, WidgetManifest>();
    for (const builtin of BUILTIN_WIDGET_MANIFESTS) {
      map.set(builtin.type, builtin);
    }
    for (const appWidget of this.appWidgets.values()) {
      map.set(appWidget.type, appWidget);
    }
    for (const lib of await this.listLibraryManifests()) {
      map.set(lib.type, lib);
    }
    if (boardId) {
      for (const local of await this.listBoardLocalManifests(boardId)) {
        map.set(local.type, local);
      }
    }
    return Array.from(map.values());
  }

  private async resolveStoredDir(
    type: string,
    boardId?: string,
  ): Promise<{ dir: string; scope: WidgetScope; boardId?: string } | null> {
    if (!WIDGET_TYPE_RE.test(type)) return null;
    if (boardId) {
      const localDir = path.join(await this.boardWidgetsRoot(boardId), type);
      try {
        await fs.access(path.join(localDir, 'manifest.json'));
        return { dir: localDir, scope: 'board', boardId };
      } catch {
        // Fall through to library
      }
    }
    const libDir = path.join(this.libraryRoot(), type);
    try {
      await fs.access(path.join(libDir, 'manifest.json'));
      return { dir: libDir, scope: 'library' };
    } catch {
      return null;
    }
  }

  async getManifest(type: string, boardId?: string): Promise<WidgetManifest | null> {
    const builtin = BUILTIN_WIDGET_MANIFESTS.find((m) => m.type === type) ?? this.appWidgets.get(type);
    if (builtin) return builtin;
    const loc = await this.resolveStoredDir(type, boardId);
    if (!loc) return null;
    return this.readStoredManifest(loc.dir, loc.scope, loc.boardId);
  }

  async getDefinition(type: string, boardId?: string): Promise<WidgetDefinition | null> {
    const builtin = BUILTIN_WIDGET_MANIFESTS.find((m) => m.type === type) ?? this.appWidgets.get(type);
    if (builtin) return builtin;
    const loc = await this.resolveStoredDir(type, boardId);
    if (!loc) return null;
    const manifest = await this.readStoredManifest(loc.dir, loc.scope, loc.boardId);
    if (!manifest) return null;
    const code = await fs.readFile(path.join(loc.dir, 'widget.tsx'), 'utf-8').catch(() => '');
    return { ...manifest, code };
  }

  async defineBoardWidget(boardId: string, input: DefineWidgetInput): Promise<WidgetDefinition> {
    const type = this.assertWritableWidgetType(input.type);
    const name = input.name.trim() || type;
    const description = input.description.trim() || name;
    const compiled = await compileWidgetTsx(type, input.code);

    const targetDir = path.join(await this.boardWidgetsRoot(boardId), type);
    const existing = await this.readStoredManifest(targetDir, 'board', boardId);
    const now = new Date().toISOString();

    const meta: StoredWidgetMeta = {
      type,
      name,
      description,
      chrome: input.chrome === 'frameless' ? 'frameless' : 'frame',
      defaultSize: {
        w: clampDimension(input.defaultSize?.w, existing?.defaultSize.w ?? 520, 240, 1200),
        h: clampDimension(input.defaultSize?.h, existing?.defaultSize.h ?? 400, 180, 1000),
      },
      propsSchema:
        input.propsSchema && typeof input.propsSchema === 'object'
          ? input.propsSchema
          : { type: 'object', properties: {} },
      version: (existing?.version ?? 0) + 1,
      updatedAt: now,
    };

    await atomicWrite(path.join(targetDir, 'manifest.json'), `${JSON.stringify(meta, null, 2)}\n`);
    await atomicWrite(path.join(targetDir, 'widget.tsx'), input.code);
    await atomicWrite(path.join(targetDir, '.bundle.mjs'), compiled);

    return {
      ...meta,
      scope: 'board',
      boardId,
      code: input.code,
    };
  }

  async readCompiledBundle(
    type: string,
    boardId?: string,
  ): Promise<{ bundle: string; version: number } | null> {
    const loc = await this.resolveStoredDir(type, boardId);
    if (!loc) return null;
    const manifest = await this.readStoredManifest(loc.dir, loc.scope, loc.boardId);
    if (!manifest) return null;

    const srcPath = path.join(loc.dir, 'widget.tsx');
    const bundlePath = path.join(loc.dir, '.bundle.mjs');
    const [srcStat, bundleStat] = await Promise.all([
      fs.stat(srcPath),
      fs.stat(bundlePath).catch(() => null),
    ]);

    if (bundleStat && bundleStat.mtimeMs >= srcStat.mtimeMs) {
      const bundle = await fs.readFile(bundlePath, 'utf-8');
      return { bundle, version: manifest.version };
    }

    const source = await fs.readFile(srcPath, 'utf-8');
    const compiled = await compileWidgetTsx(type, source);
    await atomicWrite(bundlePath, compiled);
    return { bundle: compiled, version: manifest.version };
  }

  async promoteToLibrary(
    boardId: string,
    sourceType: string,
    options: PromoteWidgetRequest = {},
  ): Promise<{ manifest: WidgetManifest; previousType: string }> {
    const cleanSource = assertValidWidgetType(sourceType);
    const localDir = path.join(await this.boardWidgetsRoot(boardId), cleanSource);
    const existingLocal = await this.readStoredManifest(localDir, 'board', boardId);
    if (!existingLocal) {
      throw new Error(`当前白板未找到临时组件：${cleanSource}`);
    }

    const targetType = this.assertWritableWidgetType(options.targetType?.trim() || cleanSource);
    const libDir = path.join(this.libraryRoot(), targetType);
    const existingLib = await this.readStoredManifest(libDir, 'library');
    if (existingLib && !options.overwrite) {
      throw new Error(`组件库中已存在同名组件 "${targetType}"，请更换标识或勾选覆盖保存。`);
    }

    const code = await fs.readFile(path.join(localDir, 'widget.tsx'), 'utf-8');
    const compiled = await compileWidgetTsx(targetType, code);
    const now = new Date().toISOString();
    const meta: StoredWidgetMeta = {
      type: targetType,
      name: options.name?.trim() || existingLocal.name,
      description: options.description?.trim() || existingLocal.description,
      chrome: existingLocal.chrome,
      defaultSize: existingLocal.defaultSize,
      propsSchema: existingLocal.propsSchema,
      version: (existingLib?.version ?? 0) + 1,
      updatedAt: now,
    };

    await atomicWrite(path.join(libDir, 'manifest.json'), `${JSON.stringify(meta, null, 2)}\n`);
    await atomicWrite(path.join(libDir, 'widget.tsx'), code);
    await atomicWrite(path.join(libDir, '.bundle.mjs'), compiled);
    await fs.rm(localDir, { recursive: true, force: true });

    return {
      previousType: cleanSource,
      manifest: { ...meta, scope: 'library' },
    };
  }

  async deleteLibraryWidget(type: string): Promise<boolean> {
    const cleanType = assertValidWidgetType(type);
    const libDir = path.join(this.libraryRoot(), cleanType);
    try {
      await fs.access(libDir);
    } catch {
      return false;
    }
    await fs.rm(libDir, { recursive: true, force: true });
    return true;
  }

  async deleteBoardWidget(boardId: string, type: string): Promise<boolean> {
    const cleanType = assertValidWidgetType(type);
    const localDir = path.join(await this.boardWidgetsRoot(boardId), cleanType);
    try {
      await fs.access(localDir);
    } catch {
      return false;
    }
    await fs.rm(localDir, { recursive: true, force: true });
    return true;
  }
}
