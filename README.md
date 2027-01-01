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
| **Composable Custom Apps** | Run Open Board standalone, or install it as a library and build your own domain app with just **your own UI + your own TypeScript widgets** — agents automatically discover and call your widgets through the built-in MCP meta-tools. |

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

To build a domain app on top of Open Board, **you only need your own UI and your own widgets**. Open Board already handles ACP agent management, streaming progress, infinite canvas, board persistence, bilingual UI, and MCP tool exposure — agents automatically discover and control your widgets via `board_list_widgets` and `board_call_widget`.

```json
{
  "dependencies": {
    "open-board": "github:Zhou-London/open-board"
  }
}
```

### 1. Define Your Widgets (`open-board/core` + `open-board/web`)

Declare a manifest (shared with the server so agents know its `propsSchema`) and write a standard React component — with full access to your own npm dependencies (charts, 3D, audio, domain editors, etc.):

```ts
// src/shared/widgets.ts
import type { AppWidgetManifest } from 'open-board/core';

export const metricChartManifest: AppWidgetManifest = {
  type: 'metric-chart',
  name: 'Metric Chart',
  description: 'Interactive time-series chart for a workspace metric',
  propsSchema: {
    type: 'object',
    properties: {
      series: { type: 'array', items: { type: 'number' } },
      unit: { type: 'string' },
    },
    required: ['series'],
  },
  defaultSize: { w: 560, h: 360 },
};
```

```tsx
// src/web/widgets/MetricChartWidget.tsx
import type { WidgetComponentProps } from 'open-board/web';

export function MetricChartWidget({
  data,
  host,
}: WidgetComponentProps<{ series: number[]; unit?: string }>) {
  return (
    <div className="p-4 flex flex-col gap-2">
      <span className="text-xs text-muted">{host.locale === 'zh' ? '实时指标' : 'Live metric'}</span>
      <div className="font-mono text-lg tabular-nums">
        {data.series.at(-1) ?? 0} {data.unit ?? ''}
      </div>
    </div>
  );
}
```

### 2. Compose Your UI (`open-board/web`)

Import `open-board/web/styles.css` in your Tailwind v4 stylesheet and pass your widget components into `BoardPage` (alongside any custom pages, navigation, or chrome you build with `AppShell`, `SettingsProvider`, `ThemeProvider`, and `useI18n`):

```css
/* src/web/globals.css */
@import "open-board/web/styles.css";
@source "../../node_modules/open-board/src/web";
```

```tsx
// src/web/App.tsx
import { BoardPage, SettingsProvider, ThemeProvider } from 'open-board/web';
import 'open-board/web/fonts';
import { MetricChartWidget } from './widgets/MetricChartWidget';

const APP_WIDGETS = {
  'metric-chart': MetricChartWidget,
};

export function App() {
  return (
    <ThemeProvider>
      <SettingsProvider>
        <BoardPage widgets={APP_WIDGETS} />
      </SettingsProvider>
    </ThemeProvider>
  );
}
```

### 3. Boot the Server (`open-board/server`)

Pass your built frontend directory and widget manifests into `startOpenBoardServer()` — no custom MCP tools or glue routes required:

```ts
// src/server/main.ts
import { startOpenBoardServer } from 'open-board/server';
import { metricChartManifest } from '../shared/widgets.js';

await startOpenBoardServer({
  appName: 'my-domain-app',
  port: 4460,
  webDistDir: './dist/web',
  widgets: [metricChartManifest],
});
```

Agents on any board can now call your bundled `metric-chart` widget **and** still author temporary TSX widgets on the fly via `board_define_widget`.

> [!NOTE]
> Need custom backend HTTP routes, prefixed `boardId` storage adapters, or non-widget domain MCP tools? Pass optional [`extensions: [OpenBoardExtension]`](src/core/extension.ts) to `startOpenBoardServer()`.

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
