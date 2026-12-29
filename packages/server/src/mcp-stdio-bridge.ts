#!/usr/bin/env node
/**
 * Transparent stdio <-> Streamable HTTP MCP bridge for ACP agents that do not
 * advertise `mcpCapabilities.http: true` (such as hermes-acp).
 *
 * Reads newline-delimited JSON-RPC messages from stdin, POSTs them to the local
 * Open Board `/mcp` endpoint, and writes responses back to stdout.
 */

const mcpUrl = process.argv[2] || process.env.OPEN_BOARD_MCP_URL;
if (!mcpUrl) {
  process.stderr.write('[open-board-mcp-bridge] Missing MCP URL argument\n');
  process.exit(1);
}

let buffer = '';

async function forwardLine(line: string): Promise<void> {
  const trimmed = line.trim();
  if (!trimmed) return;

  let parsed: { id?: unknown; method?: string };
  try {
    parsed = JSON.parse(trimmed) as { id?: unknown; method?: string };
  } catch {
    return;
  }

  try {
    const res = await fetch(mcpUrl!, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: trimmed,
    });

    if (res.status === 202 || res.status === 204) {
      return;
    }

    const bodyText = await res.text();
    if (!bodyText.trim()) return;
    process.stdout.write(`${bodyText.trim()}\n`);
  } catch (err) {
    if (parsed.id !== undefined) {
      const errorPayload = {
        jsonrpc: '2.0',
        id: parsed.id,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      };
      process.stdout.write(`${JSON.stringify(errorPayload)}\n`);
    }
  }
}

process.stdin.setEncoding('utf-8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  const lines = buffer.split('\n');
  buffer = lines.pop() ?? '';
  for (const line of lines) {
    void forwardLine(line);
  }
});

process.stdin.on('end', () => {
  if (buffer.trim()) {
    void forwardLine(buffer).finally(() => process.exit(0));
  } else {
    process.exit(0);
  }
});
