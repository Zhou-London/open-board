const OPEN_BOARD_MCP_PREFIX_RE = /^(?:mcp__)?open[-_]board(?:__|_|[:/.])([a-z0-9_-]+)$/i;
const BACKTICK_TOKEN_RE = /`([^`\s]+)`/g;
const SINGLE_TOOL_TOKEN_RE = /^[a-z0-9_.:/-]+$/i;

export const CORE_MCP_TOOL_NAMES: ReadonlySet<string> = new Set([
  'board_list_widgets',
  'board_call_widget',
  'board_define_widget',
  'board_get_state',
  'board_focus_widget',
  'board_remove_widget',
]);

export interface ParsedToolName {
  bareName: string;
  isOpenBoardMcp: boolean;
}

function unwrapBackticks(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('`') && trimmed.endsWith('`')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function parseSingleToken(token: string): ParsedToolName | null {
  const clean = unwrapBackticks(token);
  if (!clean) return null;

  const prefixed = clean.match(OPEN_BOARD_MCP_PREFIX_RE);
  if (prefixed) {
    return { bareName: prefixed[1].toLowerCase(), isOpenBoardMcp: true };
  }

  if (!SINGLE_TOOL_TOKEN_RE.test(clean)) return null;
  const lower = clean.toLowerCase();
  return { bareName: lower, isOpenBoardMcp: CORE_MCP_TOOL_NAMES.has(lower) };
}

export function parseToolName(raw: string): ParsedToolName {
  const direct = parseSingleToken(raw);
  if (direct) return direct;

  for (const match of raw.matchAll(BACKTICK_TOKEN_RE)) {
    const parsed = parseSingleToken(match[1]);
    if (parsed?.isOpenBoardMcp) return parsed;
  }

  const tokens = raw.trim().split(/\s+/);
  if (tokens.length > 1 && tokens.length <= 4) {
    for (const token of tokens) {
      const cleaned = token.replace(/^[(["'`]+|[)\]"'`:.,;]+$/g, '');
      const parsed = parseSingleToken(cleaned);
      if (parsed?.isOpenBoardMcp) return parsed;
    }
  }

  return { bareName: unwrapBackticks(raw).toLowerCase(), isOpenBoardMcp: false };
}

export function isOpenBoardServerName(serverName?: string): boolean {
  if (!serverName) return false;
  const normalized = serverName.trim().toLowerCase();
  return normalized === 'open-board' || normalized === 'open_board';
}
