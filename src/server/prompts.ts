import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_WIDGET_MANIFESTS, type BoardIntentRequest, type BoardState } from '../core/index.js';

interface CachedTemplate {
  filePath: string;
  mtimeMs: number;
  size: number;
  content: string;
}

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

export function resolvePackagePromptsDir(
  importMetaUrl: string,
  sentinelFile = 'system.md',
): string {
  let current = path.dirname(fileURLToPath(importMetaUrl));
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(current, 'prompts');
    if (fs.existsSync(path.join(candidate, sentinelFile))) return candidate;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(`Could not locate prompts directory containing "${sentinelFile}" from ${importMetaUrl}`);
}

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
      if (fs.existsSync(candidate)) return candidate;
    }
    const fallback = path.join(this.defaultDir, safeName);
    if (fs.existsSync(fallback)) return fallback;
    throw new Error(`Prompt template "${safeName}" not found in ${this.defaultDir}`);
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
    this.cache.set(filename, { filePath, mtimeMs: stat.mtimeMs, size: stat.size, content });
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
  return new PromptLoader({
    defaultDir: DEFAULT_OPEN_BOARD_PROMPTS_DIR,
    overrideDirs: [
      options?.promptsDir ?? envDir,
      options?.dataDir ? path.join(options.dataDir, 'prompts') : null,
    ],
  });
}

export function formatBoardSummary(board: BoardState): string {
  if (board.widgets.length === 0) return '空';
  return board.widgets
    .map((w) => {
      if (w.type === 'file-preview') {
        const data = w.data as { relPath?: string; startLine?: number; endLine?: number };
        const range = data.startLine ? ` L${data.startLine}-${data.endLine ?? ''}` : '';
        return `- [${w.id}] file-preview「${data.relPath ?? w.title}」${range} (${w.layout.x},${w.layout.y})`;
      }
      if (w.type === 'ink-group') {
        const data = w.data as { strokes?: unknown[]; revision?: number };
        return `- [${w.id}] ink-group「${w.title}」(${data.strokes?.length ?? 0}笔, rev=${data.revision ?? 0}) (${w.layout.x},${w.layout.y})`;
      }
      return `- [${w.id}] ${w.type}「${w.title}」(${w.layout.x},${w.layout.y})`;
    })
    .join('\n');
}

export function buildDefaultBoardSystemPrompt(
  board: BoardState,
  loader: PromptLoader = defaultPromptLoader,
  availableWidgetTypes?: string[],
): string {
  const types =
    availableWidgetTypes && availableWidgetTypes.length > 0
      ? availableWidgetTypes
      : BUILTIN_WIDGET_MANIFESTS.map((m) => m.type);
  return loader.render('system.md', {
    boardId: board.boardId,
    cwdClause: board.cwd ? `, cwd: \`${board.cwd}\`` : '',
    availableWidgets: types.join(', '),
  });
}

export function buildBoardTurnPrompt(params: {
  board: BoardState;
  intent: BoardIntentRequest;
  availableWidgetTypes?: string[];
  extraPluginPrompt?: string | null;
  includeSystemInstructions?: boolean;
  promptLoader?: PromptLoader;
}): string {
  const {
    board,
    intent,
    availableWidgetTypes,
    extraPluginPrompt,
    includeSystemInstructions = true,
    promptLoader = defaultPromptLoader,
  } = params;
  const sections: string[] = [];

  if (includeSystemInstructions) {
    sections.push(buildDefaultBoardSystemPrompt(board, promptLoader, availableWidgetTypes));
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
  } else {
    const userText = (intent.text ?? '').trim();
    if (includeSystemInstructions || extraPluginPrompt) {
      sections.push(`白板组件：\n${formatBoardSummary(board)}`);
      sections.push(userText || '（语音/图片输入）');
    } else {
      sections.push(userText || '（语音/图片输入）');
    }
  }

  return sections.join('\n\n');
}
