<div align="center">

<img width="100%" alt="Open Board Banner" src="https://capsule-render.vercel.app/api?type=waving&color=0:0f172a,50:1d4ed8,100:0284c7&height=220&section=header&text=Open%20Board&fontSize=56&fontColor=ffffff&fontAlignY=38&desc=Spatial%20Agent%20UI%20%E2%80%A2%20Infinite%20Component%20Whiteboard%20for%20ACP&descSize=17&descAlignY=62&animation=fadeIn" />

<p>
  <a href="https://github.com/Zhou-London/open-board">
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white" />
  </a>
  <a href="https://react.dev">
    <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react&logoColor=white" />
  </a>
  <a href="https://www.heroui.com">
    <img alt="HeroUI v3" src="https://img.shields.io/badge/HeroUI-v3-111827?style=for-the-badge&logo=nextui&logoColor=white" />
  </a>
  <a href="https://agentclientprotocol.com">
    <img alt="ACP Compatible" src="https://img.shields.io/badge/ACP-Compatible-0EA5E9?style=for-the-badge&logo=probot&logoColor=white" />
  </a>
  <a href="https://modelcontextprotocol.io">
    <img alt="MCP HTTP + stdio" src="https://img.shields.io/badge/MCP-HTTP_%2B_stdio-2563EB?style=for-the-badge&logo=modelcontextprotocol&logoColor=white" />
  </a>
</p>

<p>
  <img alt="Tailwind CSS v4" src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" />
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" />
  <img alt="Composable Library" src="https://img.shields.io/badge/Package-Composable_ESM-10B981?style=flat-square" />
  <img alt="Apple Pencil" src="https://img.shields.io/badge/Canvas-Apple_Pencil_Ready-EC4899?style=flat-square" />
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-10%2B-F69220?style=flat-square&logo=pnpm&logoColor=white" />
</p>

<p>
  <strong>Break AI agents out of a linear chat box.</strong><br/>
  Open Board connects to any <a href="https://agentclientprotocol.com">ACP-compatible</a> coding or general agent and turns every session into a live spatial whiteboard — with Markdown/LaTeX cards, pure-view syntax-highlighted file previews, live Agent-authored TypeScript widgets, freehand Apple Pencil sketching, bilingual zh/en UI, and a clean library API for building standalone domain apps on top.
</p>

<p>
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#mcp-tools">MCP Tools</a> &nbsp;·&nbsp;
  <a href="#composing-custom-apps">Composing Custom Apps</a>
</p>

</div>

---

## Features

| Capability | Details |
| :--- | :--- |
| **Multi-ACP Client Auto-Discovery** | Auto-detects local ACP clients including `agy`, `hermes-acp`, **Grok Build (`grok agent stdio`)**, `claude-agent-acp`, `codex-acp`, `gemini --acp`, `copilot --acp --stdio`, `opencode`, `goose`, `cursor-agent`, `kimi`, `kiro-cli`, `auggie`, `qwen`, `junie`, plus runtime rescan & custom profiles. |
| **Pluggable TypeScript Widgets** | Built-in `card` (Markdown/LaTeX/Callouts) and pure-view `file-preview` (zero content copied into board state), plus live Agent-authored TSX widgets compiled via `esbuild` on the fly — temporary per-board by default, promotable to the global Component Library with one click. |
| **Rich Agent Progress** | Streams ACP `agent_thought_chunk`, `plan` checklists, and detailed `tool_call` / `tool_call_update` steps with targets and durations into the `ai-chat` timeline. |
| **Native Vector Zoom** | Two-phase zoom architecture: GPU pan/pinch while moving, settling automatically to native CSS `zoom` above `100%` so text and formulas stay razor-sharp at `160%`–`240%` with zero bitmap blur. |
| **Streamable HTTP MCP + stdio Bridge** | Hosts an embedded `/mcp` server so agents directly manipulate the board. Automatically attaches `mcp-stdio-bridge.js` for ACP clients that only support stdio MCP transports. |
| **Dual Permission Modes** | Switch per-session anytime between **`auto`** (auto-approves regular actions while guarding catastrophic shell commands) and **`ask`** (auto-allows board MCP & workspace reads, prompts an interactive modal for edits/shell). |
| **Desktop, iPad & Mobile-First UI** | Built strictly on HeroUI v3 semantic tokens (Light & Dark), switchable Chinese/English localization (`System / 中文 / English`), self-hosted sliced CJK typography (Noto Sans SC / LXGW WenKai), wheel-to-zoom, double-click fullscreen, widget collapse, and a single-bar top Popover switcher at `320px`. |
| **Composable Library Architecture** | Run Open Board directly as a standalone ACP Agent UI, or import `open-board/server`, `open-board/core`, and `open-board/web` in your own standalone service to compose custom routes, MCP tools, storage adapters, widgets, and pages with zero runtime plugin boilerplate. |

---

## Architecture

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/architecture-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/architecture-light.png" />
    <img alt="Open Board Architecture Diagram" src="./docs/architecture-light.png" width="540" />
  </picture>
  <p><sub>Rendered with <a href="https://d2lang.com">D2</a> (Flagship Terrastruct Light &amp; Dark) from <a href="./docs/architecture.d2"><code>docs/architecture.d2</code></a>.</sub></p>
</div>

### Package Layout

```text
open-board/
├── prompts/      # External Markdown prompt templates (hot-reloaded & user-overridable)
├── src/
│   ├── core/     # open-board/core & open-board/core/server — shared types & extension contracts
│   ├── server/   # open-board/server — HTTP/WS server, multi-ACP manager, /mcp + stdio bridge
│   └── web/      # open-board/web — React 19 + HeroUI v3 + Tailwind v4 spatial UI components
└── tests/        # Server, MCP stdio bridge, multi-ACP runtime, prompt loader & extension tests
```

---

## Quick Start

### Prerequisites

- **Node.js** `22+`
- **pnpm** `10+` (tested on `pnpm 12`)
- At least one ACP-compatible agent installed locally (e.g. `agy`, `hermes-acp`, `claude-code-acp`, `opencode`)

### Install, Build & Run

```bash
git clone git@github.com:Zhou-London/open-board.git
cd open-board

pnpm install
pnpm build
pnpm test

# Start standalone Open Board on http://127.0.0.1:4450
pnpm start
```

### CLI & Environment Options

| Flag | Environment Variable | Default | Description |
| :--- | :--- | :--- | :--- |
| `--host` | `OPEN_BOARD_HOST` | `127.0.0.1` | Bind address for HTTP/WebSocket/MCP server |
| `--port` | `OPEN_BOARD_PORT` | `4450` | Listening port |
| `--data-dir` | `OPEN_BOARD_DATA_DIR` | `~/.open-board` | Directory storing `config.json`, board index, freeform boards, and optional `prompts/*.md` overrides |
| `--prompts-dir` | `OPEN_BOARD_PROMPTS_DIR` | `<pkg>/prompts` | Override directory for external Markdown prompt templates (`system.md`, `pen-observe.md`; hot-reloaded on change) |
| — | `OPEN_BOARD_WEB_DIST` | `dist/web` | Override static frontend build directory |

```bash
# Example: custom data directory and port
OPEN_BOARD_DATA_DIR=./.local-data OPEN_BOARD_PORT=4450 pnpm start
```

---

## MCP Tools

Open Board exposes a concise built-in MCP control surface at `http://<host>:<port>/mcp` (and automatically bridges it via `dist/server/mcp-stdio-bridge.js` when an ACP client does not advertise HTTP MCP support):

| Tool | Purpose |
| :--- | :--- |
| `board_list_widgets` | List widget types available to a board (built-in, global library, and board-local) with `propsSchema` |
| `board_call_widget` | Create, update in place (`widgetId`), or replace in place (`replaceWidgetId`) a widget instance |
| `board_define_widget` | Author or update a temporary TSX widget for the current board (compiled & validated immediately, optional `initialProps` mount) |
| `board_get_state` | Read current widget instances and layouts on the board |
| `board_focus_widget` | Smoothly pan and highlight a widget |
| `board_remove_widget` | Remove one or more unlocked widgets from the board |

> [!TIP]
> When deploying behind a reverse proxy (e.g. Caddy or Nginx), bind Open Board to a private bridge/loopback interface and block external access to `/mcp` (`403`) so only local host ACP agents can invoke MCP tools.

---

## Composing Custom Apps

Instead of dynamic runtime plugins or microfrontend hacks, downstream domain apps install `open-board` as a standard package dependency and compose both backend and frontend directly in code.

```json
{
  "dependencies": {
    "open-board": "github:Zhou-London/open-board"
  }
}
```

### 1. Server Composition (`open-board/server`)

Pass one or more [`OpenBoardExtension`](src/core/extension.ts) objects into `startOpenBoardServer()` to mount domain routes, custom MCP tools, prefixed `boardId` storage adapters, prompt hooks, and permission hooks:

```ts
import { startOpenBoardServer, type OpenBoardExtension } from 'open-board/server';

const myDomainExtension: OpenBoardExtension = {
  id: 'my-domain',
  setup(api) {
    api.registerStorageAdapter({
      prefix: 'app:',
      async resolveBoardDir(boardId) {
        return `/data/boards/${boardId.slice('app:'.length)}`;
      },
    });
    api.registerMcpTool({
      definition: { name: 'app_custom_action', description: '...', inputSchema: { type: 'object', properties: {} } },
      handler: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    });
    api.registerRouteHandler(async (ctx) => {
      if (ctx.method === 'GET' && ctx.pathname === '/api/app/summary') {
        ctx.sendJson(200, { ok: true });
        return true;
      }
      return false;
    });
  },
};

await startOpenBoardServer({
  appName: 'my-domain-app',
  port: 4460,
  webDistDir: './dist/web',
  extensions: [myDomainExtension],
});
```

### 2. Frontend Composition (`open-board/web`)

Import `open-board/web/styles.css` in your Tailwind v4 stylesheet and compose `AppShell`, `BoardPage`, `RichMarkdown`, `SketchWidget`, `SettingsProvider`, and `ThemeProvider` inside a single standard React 19 + HeroUI v3 + Vite build:

```css
/* src/web/globals.css */
@import "open-board/web/styles.css";
@source "../../node_modules/open-board/src/web";
```

```tsx
import { AppShell, BoardPage, SettingsProvider, ThemeProvider } from 'open-board/web';
import 'open-board/web/fonts';
```

---

## Development

```bash
# Typecheck server and web
pnpm typecheck

# Production build (server + web)
pnpm build

# Run server, MCP stdio bridge, multi-ACP runtime & extension tests
pnpm test
```

<div align="center">

<img width="100%" alt="Open Board Footer" src="https://capsule-render.vercel.app/api?type=waving&color=0:0284c7,50:1d4ed8,100:0f172a&height=110&section=footer" />

</div>
