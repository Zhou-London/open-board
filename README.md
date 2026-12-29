# Open Board

**Spatial Agent UI & Infinite Component Whiteboard** for any ACP-compatible AI agent, built with HeroUI v3 + React 19 + Tailwind CSS v4 + Streamable HTTP MCP (+ automatic stdio MCP bridge), with a dynamic external plugin system.

## Architecture

```text
open-board/
└── packages/
    ├── core/     # @open-board/core — shared board, widget, ACP & plugin manifest contracts
    ├── server/   # @open-board/server — multi-ACP runtime, local MCP (+ stdio bridge), storage & dynamic PluginHost
    └── web/      # @open-board/web — HeroUI v3 spatial canvas, native zoom, CJK typography, Host SDK & dynamic plugin loader
```

### Core Capabilities
- **Multi-ACP Client Support**: Auto-detects local ACP clients (`agy acp`, `hermes-acp`, plus configurable custom agents); loads existing sessions grouped by project (`cwd`) via `session/list` & `session/load`, or starts new sessions.
- **Universal Local MCP + Short System Prompt**: Exposes `board_get_state`, `board_upsert_card`, `board_render_web_widget`, `board_open_file`, `board_focus_widget`, and `board_remove_widget` over Streamable HTTP (`/mcp`) with an automatic `stdio <-> HTTP` bridge for agents without HTTP MCP.
- **5 Core Spatial Widgets**: `ai-chat` (with per-session `auto` / `ask` permission toggle), `card` (Markdown + LaTeX + GFM tables + Obsidian Callouts + annotations), `interactive-web` (strict CSP HTML/JS labs), `ink-group` + freehand Apple Pencil canvas, and `file-preview` (read-only syntax-highlighted code/file viewer).
- **Dynamic External Plugin Runtime**: Load any external domain plugin directory containing `open-board-plugin.json` (or `.ops/board-plugin/open-board-plugin.json`) via Settings or `OPEN_BOARD_PLUGIN_PATHS`. Plugins register backend routes, MCP tools, storage adapters, permission/prompt hooks, and frontend ESM + layered CSS bundles sharing the host React/HeroUI runtime — with graceful degraded boot and live enable/disable/removal.

## Development & Usage

```bash
pnpm install
pnpm typecheck
pnpm build
pnpm test

# Start standalone Open Board (pure ACP Agent UI)
pnpm start

# Optional: pre-register external plugin directories (disabled by default until enabled in Settings)
OPEN_BOARD_PLUGIN_PATHS=/path/to/your-plugin pnpm start
```
