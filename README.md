<div align="center">

<img width="100%" alt="Open Board Banner" src="https://capsule-render.vercel.app/api?type=waving&color=0:0f172a,50:1d4ed8,100:0284c7&height=220&section=header&text=Open%20Board&fontSize=56&fontColor=ffffff&fontAlignY=38&desc=Spatial%20Agent%20UI%20%26%20Infinite%20Component%20Whiteboard%20for%20ACP&descSize=17&descAlignY=62&animation=fadeIn" />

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
  <a href="https://tailwindcss.com">
    <img alt="Tailwind CSS v4" src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" />
  </a>
  <a href="https://modelcontextprotocol.io">
    <img alt="MCP Streamable HTTP + stdio" src="https://img.shields.io/badge/MCP-HTTP_%2B_stdio-2563EB?style=for-the-badge&logo=modelcontextprotocol&logoColor=white" />
  </a>
  <a href="https://agentclientprotocol.com">
    <img alt="ACP Compatible" src="https://img.shields.io/badge/Protocol-ACP-0EA5E9?style=for-the-badge&logo=probot&logoColor=white" />
  </a>
</p>

<p>
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-22%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" />
  <img alt="pnpm Workspace" src="https://img.shields.io/badge/pnpm-Monorepo-F69220?style=flat-square&logo=pnpm&logoColor=white" />
  <img alt="Responsive" src="https://img.shields.io/badge/Responsive-320px_to_Desktop-6366F1?style=flat-square" />
  <img alt="Apple Pencil" src="https://img.shields.io/badge/Canvas-Apple_Pencil_Ready-EC4899?style=flat-square" />
  <img alt="Plugins" src="https://img.shields.io/badge/Plugins-Dynamic_External_ESM-10B981?style=flat-square" />
</p>

<p>
  <strong>Break AI agents out of a linear chat box.</strong><br/>
  Open Board connects to any <a href="https://agentclientprotocol.com">ACP-compatible</a> coding or general agent and turns every session into a live spatial whiteboard — with Markdown/LaTeX cards, syntax-highlighted code previews, sandboxed interactive web labs, freehand Apple Pencil sketching, and a zero-coupling external plugin runtime.
</p>

<p>
  <a href="#features">Features</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a> &nbsp;·&nbsp;
  <a href="#mcp-tools">MCP Tools</a> &nbsp;·&nbsp;
  <a href="#external-plugin-system">External Plugins</a>
</p>

</div>

---

## Features

| Capability | Details |
| :--- | :--- |
| **Multi-ACP Client Runtime** | Auto-detects local ACP clients (`agy acp`, `hermes-acp`, `claude-code-acp`, `codex-acp`, `opencode acp`, plus custom profiles). Lists existing CLI/IDE sessions grouped by project (`cwd`) via `session/list` and replays history into the whiteboard via `session/load`. |
| **5 Core Spatial Primitives** | `ai-chat` (streaming + voice input + tool timeline), `card` (GFM Markdown, KaTeX math, tables, Obsidian-style callouts, annotations), `file-preview` (read-only syntax-highlighted code with line numbers & highlight bands), `interactive-web` (strict CSP HTML/JS labs with live theme bridge), and `ink-group` (background freehand Apple Pencil strokes with auto pen-idle vision observe). |
| **Native Vector Zoom** | Two-phase zoom architecture: GPU pan/pinch while moving, settling automatically to native CSS `zoom` above `100%` so text and formulas stay razor-sharp at `160%`–`240%` with zero bitmap blur. |
| **Streamable HTTP MCP + stdio Bridge** | Hosts an embedded `/mcp` server so agents directly manipulate the board. Automatically attaches `mcp-stdio-bridge.js` for ACP clients that only support stdio MCP transports. |
| **Dual Permission Modes** | Switch per-session anytime between **`auto`** (auto-approves regular actions while guarding catastrophic shell commands) and **`ask`** (auto-allows board MCP & workspace reads, prompts an interactive modal for edits/shell). |
| **Desktop, iPad & Mobile-First UI** | Built strictly on HeroUI v3 semantic tokens (Light & Dark), self-hosted sliced CJK typography (Noto Sans SC / LXGW WenKai), wheel-to-zoom, double-click fullscreen, widget collapse, and a single-bar top Popover switcher at `320px`. |
| **Dynamic External Plugins** | Pure host platform with zero domain lock-in. Register any local directory containing `open-board-plugin.json` (or `.ops/board-plugin/open-board-plugin.json`) in Settings to hot-load backend routes, MCP tools, storage adapters, prompt hooks, and frontend ESM + layered CSS bundles. |

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["Any ACP-Compatible Agent"]
    AGY["Antigravity (agy acp)"]
    HERMES["Hermes (hermes-acp)"]
    OTHER["Custom ACP Agents"]
  end

  subgraph Host["Open Board Host (pnpm Monorepo)"]
    SRV["@open-board/server\nMulti-ACP Runtime · Permission Guard\nStreamable HTTP /mcp + stdio Bridge\nWorkspace File Browser · PluginHost"]
    WEB["@open-board/web\nHeroUI v3 · 5 Spatial Primitives\nTwo-Phase Native Zoom · Host SDK"]
    CORE["@open-board/core\nShared Board, Widget & Plugin Contracts"]
  end

  subgraph Ext["Optional External Plugins (Loaded at Runtime)"]
    MANIFEST["open-board-plugin.json"]
    P_SRV["Server ESM\nRoutes · MCP · Storage · Hooks"]
    P_WEB["Web ESM + Layered CSS\nReuses Host React & HeroUI"]
  end

  AGY <-->|"ACP stdio + HTTP MCP"| SRV
  HERMES <-->|"ACP stdio + mcp-stdio-bridge"| SRV
  OTHER <-->|"ACP stdio"| SRV
  SRV <-->|"REST + WebSocket"| WEB
  CORE -.-> SRV
  CORE -.-> WEB
  SRV -.->|"Dynamic import() + Asset Proxy"| MANIFEST
  MANIFEST --> P_SRV
  MANIFEST --> P_WEB
  P_WEB -.->|"window.__OPEN_BOARD_HOST__"| WEB
```

### Workspace Layout

```text
open-board/
└── packages/
    ├── core/     # @open-board/core — shared board state, widget types, ACP & plugin manifest contracts
    ├── server/   # @open-board/server — HTTP/WS server, multi-ACP manager, /mcp + stdio bridge, PluginHost
    └── web/      # @open-board/web — React 19 + HeroUI v3 + Tailwind v4 spatial UI & dynamic plugin loader
```

---

## Quick Start

### Prerequisites

- **Node.js** `22+`
- **pnpm** `10+` (workspace tested on `pnpm 12`)
- At least one ACP-compatible agent installed locally (e.g. `agy`, `hermes-acp`, `claude-code-acp`, `opencode`)

### Install, Build & Run

```bash
git clone git@github.com:Zhou-London/open-board.git
cd open-board

pnpm install
pnpm build
pnpm test

# Start Open Board on http://127.0.0.1:4450
pnpm start
```

### CLI & Environment Options

| Flag | Environment Variable | Default | Description |
| :--- | :--- | :--- | :--- |
| `--host` | `OPEN_BOARD_HOST` | `127.0.0.1` | Bind address for HTTP/WebSocket/MCP server |
| `--port` | `OPEN_BOARD_PORT` | `4450` | Listening port |
| `--data-dir` | `OPEN_BOARD_DATA_DIR` | `~/.open-board` | Directory storing `config.json`, board index, and freeform boards |
| `--plugin <dir>` | `OPEN_BOARD_PLUGIN_PATHS` | *(empty)* | Comma-separated external plugin directories to pre-register (disabled until enabled in Settings) |
| — | `OPEN_BOARD_WEB_DIST` | `packages/web/dist` | Override static frontend build directory |

```bash
# Example: custom data directory + pre-registered external plugin (disabled by default)
OPEN_BOARD_DATA_DIR=./.local-data \
OPEN_BOARD_PLUGIN_PATHS=/path/to/your-plugin \
pnpm start
```

---

## MCP Tools

Open Board exposes a concise built-in MCP control surface at `http://<host>:<port>/mcp` (and automatically bridges it via `packages/server/dist/src/mcp-stdio-bridge.js` when an ACP client does not advertise HTTP MCP support):

| Tool | Purpose |
| :--- | :--- |
| `board_get_state` | Inspect current widgets, layouts, viewport, and metadata for the active board |
| `board_upsert_card` | Create or update a Markdown / LaTeX / callout `card` (or compact `annotation` sticky note) |
| `board_render_web_widget` | Mount a self-contained HTML/CSS/JS interactive lab inside a strict CSP sandbox with live light/dark theme sync |
| `board_open_file` | Pin a read-only syntax-highlighted file slice from the session workspace (`cwd`) with optional highlight line ranges |
| `board_focus_widget` | Smoothly pan the user's canvas viewport to highlight a specific widget |
| `board_remove_widget` | Remove an obsolete widget from the board |

> [!TIP]
> When deploying behind a reverse proxy (e.g. Caddy or Nginx), bind Open Board to a private bridge/loopback interface and block external access to `/mcp` (`403`) so only local host ACP agents can invoke MCP tools.

---

## External Plugin System

Open Board stays 100% domain-agnostic by loading external plugins dynamically from disk at runtime — no fork or host rebuild required.

### 1. Manifest (`open-board-plugin.json`)

Place `open-board-plugin.json` either in the plugin's root directory or under `.ops/board-plugin/open-board-plugin.json`:

```json
{
  "id": "my-domain-plugin",
  "name": "My Domain Workspace",
  "version": "0.1.0",
  "description": "Adds custom widgets, routes, MCP tools, and prompt hooks to Open Board.",
  "navLabel": "My Workspace",
  "basePath": "/my-workspace",
  "server": "./dist/server/index.js",
  "web": "./dist/web/web.js",
  "css": "./dist/web/web.css",
  "configFields": [
    {
      "key": "workspaceRoot",
      "label": "Workspace Directory",
      "placeholder": "/path/to/workspace",
      "type": "path",
      "defaultFromSourceDir": true
    }
  ]
}
```

### 2. Runtime Integration

- **Backend**: Export `createPlugin()` matching [`ServerBoardPlugin`](packages/core/src/plugin.ts) to validate configuration, register HTTP routes under `/api/plugins/<id>/*`, add custom MCP tools, map prefixed `boardId` storage adapters, and inject permission or prompt hooks.
- **Frontend**: Build an ESM bundle exporting `{ id, routes }` that reads shared `React`, `ReactDOM`, `ReactRouterDOM`, `HeroUI`, `AppShell`, `BoardPage`, and `RichMarkdown` from `window.__OPEN_BOARD_HOST__` (zero duplicate React instances). Responsive Tailwind v4 utilities use breakpoint cascade layers (`utilities < bp-xs < bp-sm < bp-md < bp-lg < bp-xl`) to avoid stylesheet collisions.
- **Safe Degraded Boot**: Invalid paths or misconfigured plugins never crash Open Board — they stay isolated with a clear inline error in **Settings → External Plugins** until fixed or toggled on.

---

## Development

```bash
# Typecheck all workspace packages
pnpm typecheck

# Production build (core + server + web)
pnpm build

# Run server, MCP bridge, ACP runtime & dynamic plugin integration tests
pnpm test
```

<div align="center">

<img width="100%" alt="Open Board Footer" src="https://capsule-render.vercel.app/api?type=waving&color=0:0284c7,50:1d4ed8,100:0f172a&height=110&section=footer" />

</div>
