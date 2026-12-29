import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AcpAgentProfile, OpenBoardSettings, PermissionMode } from '@open-board/core';

export interface StoredPluginConfig {
  enabled: boolean;
  config: Record<string, unknown>;
}

export interface StoredExternalPluginEntry {
  id?: string;
  sourcePath: string;
  enabled: boolean;
  config: Record<string, unknown>;
}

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
  plugins: Record<string, StoredPluginConfig>;
  externalPlugins: StoredExternalPluginEntry[];
}

export const DEFAULT_SETTINGS: OpenBoardSettings = {
  autoObserveOnPenIdle: true,
  penIdleDelayMs: 3000,
  penOnly: false,
  theme: 'system',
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
  const autoObserveOnPenIdle =
    typeof src.autoObserveOnPenIdle === 'boolean'
      ? src.autoObserveOnPenIdle
      : base.autoObserveOnPenIdle;
  const penOnly = typeof src.penOnly === 'boolean' ? src.penOnly : base.penOnly;
  const rawDelay = Number(src.penIdleDelayMs);
  const penIdleDelayMs =
    src.penIdleDelayMs !== undefined && Number.isFinite(rawDelay)
      ? Math.min(30_000, Math.max(1_000, Math.round(rawDelay)))
      : base.penIdleDelayMs;
  const theme =
    src.theme === 'light' || src.theme === 'dark' || src.theme === 'system'
      ? src.theme
      : base.theme;
  const fontSize =
    src.fontSize === 'sm' || src.fontSize === 'md' || src.fontSize === 'lg' || src.fontSize === 'xl'
      ? src.fontSize
      : base.fontSize;
  const fontFamily =
    src.fontFamily === 'noto-sans' || src.fontFamily === 'system' || src.fontFamily === 'wenkai'
      ? src.fontFamily
      : base.fontFamily;
  const defaultAgentId =
    src.defaultAgentId === null
      ? null
      : typeof src.defaultAgentId === 'string' && src.defaultAgentId.trim()
        ? src.defaultAgentId.trim()
        : base.defaultAgentId;
  const defaultPermissionMode: PermissionMode =
    src.defaultPermissionMode === 'auto' || src.defaultPermissionMode === 'ask'
      ? src.defaultPermissionMode
      : base.defaultPermissionMode;

  return {
    autoObserveOnPenIdle,
    penIdleDelayMs,
    penOnly,
    theme,
    fontSize,
    fontFamily,
    defaultAgentId,
    defaultPermissionMode,
  };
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

  const searchDirs = [
    path.join(os.homedir(), '.local', 'bin'),
    ...(process.env.PATH ?? '').split(path.delimiter),
  ].filter(Boolean);

  for (const dir of searchDirs) {
    const full = path.join(dir, trimmed);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // continue
    }
  }

  try {
    const out = execFileSync('which', [trimmed], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export function buildBuiltinAgents(): AcpAgentProfile[] {
  const agyCmd = process.env.OPEN_BOARD_AGY_BIN || process.env.AGY_BIN || 'agy';
  const agyResolved = resolveExecutable(agyCmd);

  const hermesCmd = process.env.OPEN_BOARD_HERMES_ACP_BIN || 'hermes-acp';
  const hermesResolved = resolveExecutable(hermesCmd);

  const claudeAcpResolved = resolveExecutable('claude-code-acp');
  const codexAcpResolved = resolveExecutable('codex-acp');
  const opencodeResolved = resolveExecutable('opencode');

  const agents: AcpAgentProfile[] = [
    {
      id: 'agy',
      name: 'Antigravity (agy)',
      command: agyResolved ?? agyCmd,
      args: ['acp'],
      defaultCwd: os.homedir(),
      env: { SSH_CONNECTION: '1' },
      builtin: true,
      installed: Boolean(agyResolved),
      connected: false,
    },
    {
      id: 'hermes',
      name: 'Hermes Agent',
      command: hermesResolved ?? hermesCmd,
      args: [],
      defaultCwd: os.homedir(),
      builtin: true,
      installed: Boolean(hermesResolved),
      connected: false,
    },
  ];

  if (claudeAcpResolved) {
    agents.push({
      id: 'claude-code',
      name: 'Claude Code (ACP)',
      command: claudeAcpResolved,
      args: [],
      defaultCwd: os.homedir(),
      builtin: true,
      installed: true,
      connected: false,
    });
  }

  if (codexAcpResolved) {
    agents.push({
      id: 'codex',
      name: 'Codex (ACP)',
      command: codexAcpResolved,
      args: [],
      defaultCwd: os.homedir(),
      builtin: true,
      installed: true,
      connected: false,
    });
  }

  if (opencodeResolved) {
    agents.push({
      id: 'opencode',
      name: 'OpenCode (ACP)',
      command: opencodeResolved,
      args: ['acp'],
      defaultCwd: os.homedir(),
      builtin: true,
      installed: true,
      connected: false,
    });
  }

  return agents;
}

export function mergeAgentProfiles(custom?: PersistedAgentConfig[]): AcpAgentProfile[] {
  const map = new Map<string, AcpAgentProfile>();
  for (const agent of buildBuiltinAgents()) {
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
  return Array.from(map.values());
}

export function resolveDataDir(explicit?: string): string {
  return path.resolve(
    explicit || process.env.OPEN_BOARD_DATA_DIR || path.join(os.homedir(), '.open-board'),
  );
}

export async function loadConfigFile(dataDir: string): Promise<OpenBoardConfigFile> {
  const configPath = path.join(dataDir, 'config.json');
  const envPluginPaths = (process.env.OPEN_BOARD_PLUGIN_PATHS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((p) => path.resolve(p));

  const fallback: OpenBoardConfigFile = {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    plugins: {},
    externalPlugins: envPluginPaths.map((sourcePath) => ({
      sourcePath,
      enabled: false,
      config: {},
    })),
  };

  try {
    const raw = JSON.parse(await fsp.readFile(configPath, 'utf-8')) as Partial<OpenBoardConfigFile>;
    const plugins: Record<string, StoredPluginConfig> = {
      ...(raw.plugins ?? {}),
    };
    const existingExternal: StoredExternalPluginEntry[] = Array.isArray(raw.externalPlugins)
      ? raw.externalPlugins
          .filter((item) => item && typeof item.sourcePath === 'string' && item.sourcePath.trim())
          .map((item) => ({
            id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : undefined,
            sourcePath: path.resolve(item.sourcePath.trim()),
            enabled: Boolean(item.enabled),
            config: item.config && typeof item.config === 'object' ? { ...item.config } : {},
          }))
      : [];

    for (const sourcePath of envPluginPaths) {
      if (!existingExternal.some((e) => path.resolve(e.sourcePath) === sourcePath)) {
        existingExternal.push({ sourcePath, enabled: false, config: {} });
      }
    }

    return {
      version: 1,
      settings: normalizeSettings(raw.settings),
      agents: Array.isArray(raw.agents) ? raw.agents : undefined,
      plugins,
      externalPlugins: existingExternal,
    };
  } catch {
    return fallback;
  }
}

export async function saveConfigFile(dataDir: string, cfg: OpenBoardConfigFile): Promise<void> {
  await fsp.mkdir(dataDir, { recursive: true });
  const configPath = path.join(dataDir, 'config.json');
  const tmp = `${configPath}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(cfg, null, 2)}\n`, 'utf-8');
  await fsp.rename(tmp, configPath);
}
