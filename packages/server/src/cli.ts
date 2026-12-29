import { startOpenBoardServer } from './index.js';

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : undefined;
}

function parseMultiArgs(flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < process.argv.length - 1; i += 1) {
    if (process.argv[i] === flag) out.push(process.argv[i + 1]);
  }
  return out;
}

const dataDir = parseArg('--data-dir') ?? process.env.OPEN_BOARD_DATA_DIR;
const host = parseArg('--host') ?? process.env.OPEN_BOARD_HOST ?? '127.0.0.1';
const portArg = parseArg('--port') ?? process.env.OPEN_BOARD_PORT;
const port = portArg !== undefined ? Number(portArg) : 4450;

const handle = await startOpenBoardServer({ dataDir, host, port });

for (const pluginPath of parseMultiArgs('--plugin')) {
  try {
    await handle.pluginHost.registerExternalPlugin({ sourcePath: pluginPath, enabled: false });
  } catch (err) {
    console.warn(`[open-board] failed to pre-register plugin ${pluginPath}:`, err);
  }
}

const activePlugins = handle.pluginHost
  .listSummaries()
  .filter((p) => p.status === 'active')
  .map((p) => p.id);

console.log(
  `[open-board] listening on http://${handle.host}:${handle.port} (dataDir=${handle.dataDir}, activePlugins=${activePlugins.join(',') || 'none'})`,
);

const shutdown = async () => {
  await handle.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
