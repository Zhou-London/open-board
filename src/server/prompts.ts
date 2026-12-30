import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BoardIntentRequest, BoardState } from '../core/index.js';

interface CachedTemplate {
  filePath: string;
  mtimeMs: number;
  size: number;
  content: string;
}

/**
 * Single-pass `{{var}}` placeholder renderer.
 * Values inserted from `vars` are never re-scanned, preventing template injection.
 */
export function renderPromptTemplate(
  template: string,
  vars: Record<string, string | number | undefined | null>,
): string {
  const rendered = template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key: string) => {
    const val = vars[key];
    return val === undefined || val === null ? '' : String(val);
  });
  return rendered.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Walks up from a module URL to locate the nearest `<pkgRoot>/prompts` directory
 * containing `sentinelFile` (works across `src/`, `dist/server/`, `dist-tests/`, and `node_modules/`).
 */
export function resolvePackagePromptsDir(
  importMetaUrl: string,
  sentinelFile = 'system.md',
): string {
  let current = path.dirname(fileURLToPath(importMetaUrl));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(current, 'prompts');
    if (fs.existsSync(path.join(candidate, sentinelFile))) {
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`Could not locate prompts directory containing "${sentinelFile}" from ${importMetaUrl}`);
}

/**
 * Hot-reloading Markdown prompt template loader with layered override directories.
 * Checks `overrideDirs` in order before falling back to `defaultDir`, caching reads by `(path, mtimeMs, size)`.
 */
export class PromptLoader {
  readonly defaultDir: string;
  readonly overrideDirs: string[];
  private readonly cache = new Map<string, CachedTemplate>();

  constructor(options: { defaultDir: string; overrideDirs?: Array<string | null | undefined> }) {
    this.defaultDir = path.resolve(options.defaultDir);
    this.overrideDirs = (options.overrideDirs ?? [])
      .filter((dir): dir is string => typeof dir === 'string' && dir.trim().length > 0)
      .map((dir) => path.resolve(dir));
  }

  private assertSafeFilename(filename: string): string {
    const trimmed = filename.trim();
    if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) {
      throw new Error(`Invalid prompt template filename: ${filename}`);
    }
    return trimmed;
  }

  resolveTemplatePath(filename: string): string {
    const safeName = this.assertSafeFilename(filename);
    for (const dir of this.overrideDirs) {
      const candidate = path.join(dir, safeName);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    const fallback = path.join(this.defaultDir, safeName);
    if (fs.existsSync(fallback)) {
      return fallback;
    }
    throw new Error(
      `Prompt template "${safeName}" not found in overrideDirs or defaultDir (${this.defaultDir})`,
    );
  }

  load(filename: string): string {
    const filePath = this.resolveTemplatePath(filename);
    const stat = fs.statSync(filePath);
    const cached = this.cache.get(filename);
    if (
      cached &&
      cached.filePath === filePath &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      return cached.content;
    }
    const content = fs.readFileSync(filePath, 'utf-8');
    this.cache.set(filename, {
      filePath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      content,
    });
    return content;
  }

  render(filename: string, vars: Record<string, string | number | undefined | null> = {}): string {
    return renderPromptTemplate(this.load(filename), vars);
  }
}

const DEFAULT_OPEN_BOARD_PROMPTS_DIR = resolvePackagePromptsDir(import.meta.url, 'system.md');
const defaultPromptLoader = new PromptLoader({ defaultDir: DEFAULT_OPEN_BOARD_PROMPTS_DIR });

export function createOpenBoardPromptLoader(options?: {
  dataDir?: string;
  promptsDir?: string;
}): PromptLoader {
  const envDir = process.env.OPEN_BOARD_PROMPTS_DIR?.trim() || null;
  const overrideDirs = [
    options?.promptsDir ?? envDir,
    options?.dataDir ? path.join(options.dataDir, 'prompts') : null,
  ];
  return new PromptLoader({
    defaultDir: DEFAULT_OPEN_BOARD_PROMPTS_DIR,
    overrideDirs,
  });
}

export function formatBoardSummary(board: BoardState): string {
  const activeWidgets = board.widgets.filter((w) => !w.collapsed);
  if (activeWidgets.length === 0) return '当前白板为空。';
  return activeWidgets
    .map((w) => {
      if (w.type === 'ai-chat') {
        return `- [${w.id}] 对话「${w.title}」位置(${w.layout.x},${w.layout.y})`;
      }
      if (w.type === 'card' || w.type === 'knowledge-card') {
        const data = w.data as { variant?: string; masteryStatus?: string };
        const extra = data.masteryStatus ? `, 状态=${data.masteryStatus}` : '';
        return `- [${w.id}] 卡片「${w.title}」(${data.variant ?? 'note'}${extra}) 位置(${w.layout.x},${w.layout.y})`;
      }
      if (w.type === 'interactive-web') {
        const data = w.data as { telemetry?: Record<string, unknown> };
        const telem = data.telemetry
          ? ` 状态=${JSON.stringify(data.telemetry).slice(0, 160)}`
          : '';
        return `- [${w.id}] 交互组件「${w.title}」位置(${w.layout.x},${w.layout.y})${telem}`;
      }
      if (w.type === 'file-preview') {
        const data = w.data as { relPath?: string; startLine?: number; endLine?: number };
        return `- [${w.id}] 代码文件「${data.relPath ?? w.title}」行 ${data.startLine ?? 1}-${data.endLine ?? '?'} 位置(${w.layout.x},${w.layout.y})`;
      }
      if (w.type === 'ink-group' || w.type === 'sketch') {
        const data = w.data as { strokes?: unknown[]; revision?: number };
        return `- [${w.id}] 手绘「${w.title}」(${data.strokes?.length ?? 0} 笔, rev=${data.revision ?? 0}) 位置(${w.layout.x},${w.layout.y})`;
      }
      return `- [${w.id}] ${w.type}「${w.title}」位置(${w.layout.x},${w.layout.y})`;
    })
    .join('\n');
}

/**
 * Renders the universal Open Board system prompt from `prompts/system.md`
 * (overridable via `promptsDir`, `OPEN_BOARD_PROMPTS_DIR`, or `<dataDir>/prompts/system.md`).
 */
export function buildDefaultBoardSystemPrompt(
  board: BoardState,
  loader: PromptLoader = defaultPromptLoader,
): string {
  return loader.render('system.md', {
    boardId: board.boardId,
    cwdClause: board.cwd ? `，工作目录 cwd: \`${board.cwd}\`` : '',
  });
}

export function buildBoardTurnPrompt(params: {
  board: BoardState;
  intent: BoardIntentRequest;
  extraPluginPrompt?: string | null;
  includeSystemInstructions?: boolean;
  promptLoader?: PromptLoader;
}): string {
  const {
    board,
    intent,
    extraPluginPrompt,
    includeSystemInstructions = true,
    promptLoader = defaultPromptLoader,
  } = params;
  const sections: string[] = [];

  if (includeSystemInstructions) {
    sections.push(buildDefaultBoardSystemPrompt(board, promptLoader));
  }

  if (extraPluginPrompt && extraPluginPrompt.trim()) {
    sections.push(extraPluginPrompt.trim());
  }

  if (intent.intent === 'pen_idle_observe') {
    sections.push(
      promptLoader.render('pen-observe.md', {
        sketchWidgetId: intent.sketchWidgetId ?? 'ink',
        sketchRevision: intent.sketchRevision ?? 0,
        boardSummary: formatBoardSummary(board),
      }),
    );
  } else if (intent.intent === 'generate_widget') {
    sections.push(
      promptLoader.render('generate-widget.md', {
        widgetPrompt: intent.widgetPrompt || intent.text || '请生成一个交互可视化组件',
        boardSummary: formatBoardSummary(board),
      }),
    );
  } else {
    const userText = (intent.text ?? '').trim();
    if (includeSystemInstructions || extraPluginPrompt) {
      sections.push(`当前白板组件：\n${formatBoardSummary(board)}`);
      sections.push(`用户消息：\n${userText || '（用户发送了语音/图片输入）'}`);
    } else {
      sections.push(userText || '（用户发送了语音/图片输入）');
    }
  }

  return sections.join('\n\n');
}
