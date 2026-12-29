import type { BoardIntentRequest, BoardState } from '@open-board/core';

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
 * Concise, universal Open Board system prompt (zero external Skill files required).
 * Plugins can append their own domain-specific prompt instructions cleanly on top.
 */
export function buildDefaultBoardSystemPrompt(board: BoardState): string {
  return [
    '你工作在「Open Board」二维空间白板中，可以通过本地 MCP 工具直接往白板上放置可交互组件，而不是把所有内容塞进聊天流：',
    `- 当前白板 boardId: \`${board.boardId}\`${board.cwd ? `，工作目录 cwd: \`${board.cwd}\`` : ''}`,
    '- `board_upsert_card`: 创建或更新 Markdown/LaTeX 卡片或批注便签（支持 GFM 表格、`$...$`/`$$...$$` 公式与 `> [!TIP]`/`> [!WARNING]` 提示块）。',
    '- `board_render_web_widget`: 生成 100% 自包含单文件 HTML/JS 交互可视化或模拟器（严禁外链 CDN；直接复用注入的 HeroUI CSS 变量 `--surface`/`--surface-secondary`/`--foreground`/`--muted`/`--separator`/`--accent`/`--success`/`--warning`/`--danger`，并在窄屏 `@media (max-width: 560px)` 折叠为单列）。',
    '- `board_open_file`: 把当前工作目录里的关键代码/文本文件（支持指定行区间与高亮行）直接贴成白板代码预览卡，方便边看源码边讨论。',
    '- `board_get_state` / `board_focus_widget` / `board_remove_widget`: 查看白板组件状态、聚焦镜头或移除过时组件。',
    '- 回复简洁清晰，重要结构化内容、对比表、代码文件或可视化优先放到白板组件中，聊天区做精炼导读。',
  ].join('\n');
}

export function buildBoardTurnPrompt(params: {
  board: BoardState;
  intent: BoardIntentRequest;
  extraPluginPrompt?: string | null;
  includeSystemInstructions?: boolean;
}): string {
  const { board, intent, extraPluginPrompt, includeSystemInstructions = true } = params;
  const sections: string[] = [];

  if (includeSystemInstructions) {
    sections.push(buildDefaultBoardSystemPrompt(board));
  }

  if (extraPluginPrompt && extraPluginPrompt.trim()) {
    sections.push(extraPluginPrompt.trim());
  }

  if (intent.intent === 'pen_idle_observe') {
    sections.push(
      [
        `[手绘观察] 用户刚刚在白板手绘组件 \`${intent.sketchWidgetId ?? 'ink'}\`（rev=${intent.sketchRevision ?? 0}）停笔。`,
        '白板当前组件：',
        formatBoardSummary(board),
        '请结合附带图片判断笔迹含义：若只是随手涂鸦、停顿未画完或完全正确，仅回复 `[SILENT_OK]`；若发现明显错误或需要提醒，先用 `board_upsert_card`（`variant: "annotation"`，`anchorWidgetId` 指向该手绘）贴一张简短批注，再用 1–2 句话温和回应。',
      ].join('\n'),
    );
  } else if (intent.intent === 'generate_widget') {
    sections.push(
      [
        `[生成交互组件] 用户需求：${intent.widgetPrompt || intent.text || '请生成一个交互可视化组件'}`,
        '当前白板组件：',
        formatBoardSummary(board),
        '请调用 `board_render_web_widget` 在白板上生成高质量自包含交互组件，并在聊天中简要说明玩法。',
      ].join('\n'),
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
