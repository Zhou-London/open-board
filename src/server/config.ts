import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AcpAgentProfile, OpenBoardSettings, PermissionMode } from '../core/index.js';

export interface PersistedAgentConfig {
  id: string;
  name: string;
  command: string;
  args: string[];
  defaultCwd?: string;
  env?: Record<string, string>;
}

export interface OpenBoardConfigFile {
  version: 1;
  settings: OpenBoardSettings;
  agents?: PersistedAgentConfig[];
}

interface BuiltinAgentPreset {
  id: string;
  name: string;
  envOverride?: string[];
  candidates: Array<{ bin: string; args: string[] }>;
  env?: Record<string, string>;
}

const BUILTIN_ACP_PRESETS: readonly BuiltinAgentPreset[] = [
  {
    id: 'agy',
    name: 'Antigravity (agy)',
    envOverride: ['OPEN_BOARD_AGY_BIN', 'AGY_BIN'],
    candidates: [{ bin: 'agy', args: ['acp'] }],
    env: { SSH_CONNECTION: '1' },
  },
  {
    id: 'hermes',
    name: 'Hermes Agent',
    envOverride: ['OPEN_BOARD_HERMES_ACP_BIN'],
    candidates: [{ bin: 'hermes-acp', args: [] }],
  },
  {
    id: 'grok-build',
    name: 'Grok Build',
    envOverride: ['OPEN_BOARD_GROK_BIN'],
    candidates: [
      { bin: 'grok', args: ['agent', 'stdio'] },
      { bin: 'grok-build', args: ['agent', 'stdio'] },
    ],
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    candidates: [
      { bin: 'claude-agent-acp', args: [] },
      { bin: 'claude-code-acp', args: [] },
    ],
  },
  {
    id: 'codex',
    name: 'Codex',
    candidates: [{ bin: 'codex-acp', args: [] }],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    candidates: [{ bin: 'gemini', args: ['--acp'] }],
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    candidates: [{ bin: 'copilot', args: ['--acp', '--stdio'] }],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    candidates: [{ bin: 'opencode', args: ['acp'] }],
  },
  {
    id: 'goose',
    name: 'Goose',
    candidates: [{ bin: 'goose', args: ['acp'] }],
  },
  {
    id: 'cursor-agent',
    name: 'Cursor Agent',
    candidates: [{ bin: 'cursor-agent', args: ['acp'] }],
  },
  {
    id: 'kimi',
    name: 'Kimi CLI',
    candidates: [{ bin: 'kimi', args: ['acp'] }],
  },
  {
    id: 'kiro',
    name: 'Kiro CLI',
    candidates: [{ bin: 'kiro-cli', args: ['acp'] }],
  },
  {
    id: 'auggie',
    name: 'Augment (Auggie)',
    candidates: [{ bin: 'auggie', args: ['--acp'] }],
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    candidates: [{ bin: 'qwen', args: ['--acp'] }],
  },
  {
    id: 'junie',
    name: 'JetBrains Junie',
    candidates: [{ bin: 'junie', args: ['--acp', 'true'] }],
  },
];

export const DEFAULT_SETTINGS: OpenBoardSettings = {
  autoObserveOnPenIdle: true,
  penIdleDelayMs: 3000,
  penOnly: false,
  theme: 'system',
  locale: 'system',
  fontSize: 'md',
  fontFamily: 'noto-sans',
  defaultAgentId: null,
  defaultPermissionMode: 'auto',
};

export function normalizeSettings(
  raw: Partial<OpenBoardSettings> | null | undefined,
  base: OpenBoardSettings = DEFAULT_SETTINGS,
): OpenBoardSettings {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawDelay = Number(src.penIdleDelayMs);
  return {
    autoObserveOnPenIdle:
      typeof src.autoObserveOnPenIdle === 'boolean'
        ? src.autoObserveOnPenIdle
        : base.autoObserveOnPenIdle,
    penIdleDelayMs:
      src.penIdleDelayMs !== undefined && Number.isFinite(rawDelay)
        ? Math.min(30_000, Math.max(1_000, Math.round(rawDelay)))
        : base.penIdleDelayMs,
    penOnly: typeof src.penOnly === 'boolean' ? src.penOnly : base.penOnly,
    theme:
      src.theme === 'light' || src.theme === 'dark' || src.theme === 'system'
        ? src.theme
        : base.theme,
    locale:
      src.locale === 'zh' || src.locale === 'en' || src.locale === 'system'
        ? src.locale
        : base.locale,
    fontSize:
      src.fontSize === 'sm' || src.fontSize === 'md' || src.fontSize === 'lg' || src.fontSize === 'xl'
        ? src.fontSize
        : base.fontSize,
    fontFamily:
      src.fontFamily === 'noto-sans' || src.fontFamily === 'system' || src.fontFamily === 'wenkai'
        ? src.fontFamily
        : base.fontFamily,
    defaultAgentId:
      src.defaultAgentId === null
        ? null
        : typeof src.defaultAgentId === 'string' && src.defaultAgentId.trim()
          ? src.defaultAgentId.trim()
          : base.defaultAgentId,
    defaultPermissionMode:
      src.defaultPermissionMode === 'auto' || src.defaultPermissionMode === 'ask'
        ? (src.defaultPermissionMode as PermissionMode)
        : base.defaultPermissionMode,
  };
}

function getExecutableSearchDirs(): string[] {
  const home = os.homedir();
  const dirs = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, 'go', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.local', 'share', 'pnpm'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...(process.env.PATH ?? '').split(path.delimiter),
  ].filter(Boolean);
  return Array.from(new Set(dirs));
}

export function resolveExecutable(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  if (trimmed.includes('/')) {
    try {
      fs.accessSync(trimmed, fs.constants.X_OK);
      return trimmed;
    } catch {
      return null;
    }
  }

  for (const dir of getExecutableSearchDirs()) {
    const full = path.join(dir, trimmed);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // Try next directory
    }
  }

  try {
    const out = execFileSync('which', [trimmed], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function discoverBuiltinAgents(): AcpAgentProfile[] {
  const home = os.homedir();
  const discovered: AcpAgentProfile[] = [];

  for (const preset of BUILTIN_ACP_PRESETS) {
    const overrideBin = preset.envOverride
      ?.map((envKey) => process.env[envKey]?.trim())
      .find(Boolean);

    const candidates = overrideBin
      ? [{ bin: overrideBin, args: preset.candidates[0]?.args ?? [] }, ...preset.candidates]
      : preset.candidates;

    let resolvedPath: string | null = null;
    let matched = candidates[0];

    for (const candidate of candidates) {
      const found = resolveExecutable(candidate.bin);
      if (found) {
        resolvedPath = found;
        matched = candidate;
        break;
      }
    }

    discovered.push({
      id: preset.id,
      name: preset.name,
      command: resolvedPath ?? matched.bin,
      args: matched.args,
      defaultCwd: home,
      env: preset.env,
      builtin: true,
      installed: Boolean(resolvedPath),
      connected: false,
    });
  }

  return discovered.sort((a, b) => Number(b.installed) - Number(a.installed));
}

export function mergeAgentProfiles(custom?: PersistedAgentConfig[]): AcpAgentProfile[] {
  const map = new Map<string, AcpAgentProfile>();
  for (const agent of discoverBuiltinAgents()) {
    map.set(agent.id, agent);
  }
  if (Array.isArray(custom)) {
    for (const item of custom) {
      if (!item?.id || !item?.command) continue;
      const resolved = resolveExecutable(item.command);
      map.set(item.id, {
        id: item.id,
        name: item.name || item.id,
        command: resolved ?? item.command,
        args: Array.isArray(item.args) ? item.args.map(String) : [],
        defaultCwd: item.defaultCwd || os.homedir(),
        env: item.env,
        builtin: false,
        installed: Boolean(resolved),
        connected: false,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => Number(b.installed) - Number(a.installed));
}

export function resolveDataDir(explicit?: string): string {
  return path.resolve(
    explicit || process.env.OPEN_BOARD_DATA_DIR || path.join(os.homedir(), '.open-board'),
  );
}

export async function loadConfigFile(dataDir: string): Promise<OpenBoardConfigFile> {
  const configPath = path.join(dataDir, 'config.json');
  try {
    const raw = JSON.parse(await fsp.readFile(configPath, 'utf-8')) as Partial<OpenBoardConfigFile>;
    return {
      version: 1,
      settings: normalizeSettings(raw.settings),
      agents: Array.isArray(raw.agents) ? raw.agents : undefined,
    };
  } catch {
    return {
      version: 1,
      settings: { ...DEFAULT_SETTINGS },
    };
  }
}

export async function saveConfigFile(dataDir: string, cfg: OpenBoardConfigFile): Promise<void> {
  await fsp.mkdir(dataDir, { recursive: true });
  const configPath = path.join(dataDir, 'config.json');
  const tmp = `${configPath}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(cfg, null, 2)}\n`, 'utf-8');
  await fsp.rename(tmp, configPath);
}
