import type { WidgetManifest } from './types.js';

export const BUILTIN_WIDGET_MANIFESTS: readonly WidgetManifest[] = [
  {
    type: 'card',
    name: '富文本卡片',
    description: 'Markdown / LaTeX 公式 / 表格 / Callout 卡片或红边批注便签。',
    chrome: 'frame',
    defaultSize: { w: 464, h: 380 },
    scope: 'builtin',
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    propsSchema: {
      type: 'object',
      properties: {
        markdown: { type: 'string', description: '正文 Markdown，支持 $...$/$$...$$ 与 > [!TIP]' },
        variant: { type: 'string', enum: ['note', 'concept', 'annotation', 'summary'] },
        tags: { type: 'array', items: { type: 'string' } },
        anchorWidgetId: { type: 'string' },
      },
      required: ['markdown'],
    },
  },
  {
    type: 'file-preview',
    name: '代码文件视图',
    description: '按需读取工作目录内本地文件的只读代码高亮视图，不复制文件内容。',
    chrome: 'frame',
    defaultSize: { w: 560, h: 460 },
    scope: 'builtin',
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    propsSchema: {
      type: 'object',
      properties: {
        relPath: { type: 'string', description: '相对 cwd 的文件路径' },
        startLine: { type: 'number' },
        endLine: { type: 'number' },
        highlightLines: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[起始行, 结束行]',
        },
      },
      required: ['relPath'],
    },
  },
];

export const BUILTIN_WIDGET_TYPES = new Set(BUILTIN_WIDGET_MANIFESTS.map((m) => m.type));
export const RESERVED_WIDGET_TYPES = new Set(['ai-chat', 'ink-group', ...BUILTIN_WIDGET_TYPES]);
