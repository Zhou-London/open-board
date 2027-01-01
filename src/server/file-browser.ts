import fs from 'node:fs/promises';
import path from 'node:path';
import type { FileListResponse, FileReadResponse, FileTreeEntry } from '../core/index.js';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.venv',
  '__pycache__',
  '.cache',
]);

const EXT_LANGUAGE_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.py': 'python',
  '.sh': 'bash',
  '.bash': 'bash',
  '.zsh': 'bash',
  '.css': 'css',
  '.scss': 'scss',
  '.html': 'xml',
  '.htm': 'xml',
  '.xml': 'xml',
  '.svg': 'xml',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.toml': 'ini',
  '.ini': 'ini',
  '.sql': 'sql',
  '.go': 'go',
  '.rs': 'rust',
  '.java': 'java',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.hpp': 'cpp',
  '.dockerfile': 'dockerfile',
  '.txt': 'plaintext',
};

const MAX_READ_BYTES = 512 * 1024;
const MAX_DISPLAY_LINES = 600;
const BINARY_PROBE_BYTES = 4096;

export function detectLanguage(relPath: string): string {
  const base = path.basename(relPath).toLowerCase();
  if (base === 'dockerfile') return 'dockerfile';
  if (base === 'makefile') return 'makefile';
  return EXT_LANGUAGE_MAP[path.extname(base)] ?? 'plaintext';
}

export function resolveSafeSubpath(rootDir: string, relPath: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const candidate = path.resolve(resolvedRoot, relPath || '.');
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`路径越界：仅允许访问工作目录 ${resolvedRoot} 内的文件`);
  }
  const gitDir = path.join(resolvedRoot, '.git');
  if (candidate === gitDir || candidate.startsWith(`${gitDir}${path.sep}`)) {
    throw new Error('不允许读取 .git 内部目录');
  }
  return candidate;
}

async function assertTextFile(absPath: string, relPath: string): Promise<number> {
  const stat = await fs.stat(absPath);
  if (!stat.isFile()) {
    throw new Error(`目标不是普通文件：${relPath}`);
  }
  const probeSize = Math.min(stat.size, BINARY_PROBE_BYTES);
  if (probeSize > 0) {
    const fh = await fs.open(absPath, 'r');
    try {
      const probe = Buffer.alloc(probeSize);
      await fh.read(probe, 0, probeSize, 0);
      for (let i = 0; i < probe.length; i += 1) {
        if (probe[i] === 0) {
          throw new Error(`该文件为二进制格式，暂不支持文本预览：${relPath}`);
        }
      }
    } finally {
      await fh.close();
    }
  }
  return stat.size;
}

export async function validateWorkspaceFile(
  cwd: string,
  relPath: string,
): Promise<{ relPath: string; language: string }> {
  if (!relPath || !relPath.trim()) {
    throw new Error('请指定要预览的相对文件路径');
  }
  const resolvedRoot = path.resolve(cwd);
  const absPath = resolveSafeSubpath(resolvedRoot, relPath.trim());
  await assertTextFile(absPath, relPath);
  const cleanRel = path.relative(resolvedRoot, absPath).split(path.sep).join('/');
  return { relPath: cleanRel, language: detectLanguage(cleanRel) };
}

export async function listWorkspaceFiles(
  cwd: string,
  subDir = '',
): Promise<FileListResponse> {
  const resolvedRoot = path.resolve(cwd);
  const targetDir = resolveSafeSubpath(resolvedRoot, subDir);
  const stat = await fs.stat(targetDir);
  if (!stat.isDirectory()) {
    throw new Error(`不是有效目录：${subDir}`);
  }

  const dirents = await fs.readdir(targetDir, { withFileTypes: true });
  const entries: FileTreeEntry[] = [];

  for (const dirent of dirents) {
    if (IGNORED_DIRS.has(dirent.name)) continue;
    if (dirent.name.startsWith('.') && dirent.name !== '.env.example') continue;

    const abs = path.join(targetDir, dirent.name);
    const rel = path.relative(resolvedRoot, abs).split(path.sep).join('/');

    if (dirent.isDirectory()) {
      entries.push({ name: dirent.name, relPath: rel, kind: 'directory' });
    } else if (dirent.isFile()) {
      let size: number | undefined;
      try {
        size = (await fs.stat(abs)).size;
      } catch {
        // Skip inaccessible stat metadata
      }
      entries.push({
        name: dirent.name,
        relPath: rel,
        kind: 'file',
        size,
        language: detectLanguage(rel),
      });
    }
  }

  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  const cleanDir = path.relative(resolvedRoot, targetDir).split(path.sep).join('/');
  return {
    cwd: resolvedRoot,
    dir: cleanDir === '.' ? '' : cleanDir,
    entries: entries.slice(0, 300),
  };
}

export async function readWorkspaceFile(
  cwd: string,
  relPath: string,
  startLine?: number,
  endLine?: number,
): Promise<FileReadResponse> {
  if (!relPath || !relPath.trim()) {
    throw new Error('请指定要预览的相对文件路径');
  }
  const resolvedRoot = path.resolve(cwd);
  const absPath = resolveSafeSubpath(resolvedRoot, relPath.trim());
  const fileSize = await assertTextFile(absPath, relPath);

  const readSize = Math.min(fileSize, MAX_READ_BYTES);
  const fh = await fs.open(absPath, 'r');
  let buffer: Buffer;
  try {
    buffer = Buffer.alloc(readSize);
    await fh.read(buffer, 0, readSize, 0);
  } finally {
    await fh.close();
  }

  const allLines = buffer.toString('utf-8').split(/\r?\n/);
  const totalLines = allLines.length;

  const effStart = Math.max(1, Math.min(totalLines, Math.floor(startLine ?? 1)));
  const requestedEnd =
    endLine !== undefined
      ? Math.max(effStart, Math.min(totalLines, Math.floor(endLine)))
      : Math.min(totalLines, effStart + MAX_DISPLAY_LINES - 1);
  const effEnd = Math.min(requestedEnd, effStart + MAX_DISPLAY_LINES - 1);

  const cleanRel = path.relative(resolvedRoot, absPath).split(path.sep).join('/');
  return {
    cwd: resolvedRoot,
    relPath: cleanRel,
    language: detectLanguage(cleanRel),
    content: allLines.slice(effStart - 1, effEnd).join('\n'),
    totalLines,
    startLine: effStart,
    endLine: effEnd,
    truncated: fileSize > MAX_READ_BYTES || effEnd < totalLines,
  };
}
