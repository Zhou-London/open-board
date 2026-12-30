#!/usr/bin/env node
import { startOpenBoardServer } from './index.js';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : undefined;
}

const dataDir = parseArg('--data-dir') ?? process.env.OPEN_BOARD_DATA_DIR;
const promptsDir = parseArg('--prompts-dir') ?? process.env.OPEN_BOARD_PROMPTS_DIR;
const host = parseArg('--host') ?? process.env.OPEN_BOARD_HOST ?? '127.0.0.1';
const portArg = parseArg('--port') ?? process.env.OPEN_BOARD_PORT;
const port = portArg !== undefined ? Number(portArg) : 4450;

const handle = await startOpenBoardServer({ dataDir, promptsDir, host, port });

console.log(
  `[open-board] listening on http://${handle.host}:${handle.port} (dataDir=${handle.dataDir})`,
);

const shutdown = async () => {
  await handle.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
