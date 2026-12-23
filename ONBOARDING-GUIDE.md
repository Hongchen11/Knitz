# Onboarding Guide: Knitz

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Key Entry Points](#key-entry-points)
- [Request Lifecycle](#request-lifecycle)
- [Directory Map](#directory-map)
- [Conventions](#conventions)
- [Common Tasks](#common-tasks)
- [Where to Look](#where-to-look)

## Overview
Knitz is a multi-account workspace for Claude, ChatGPT, Gemini, DeepSeek, Qwen and Grok with usage tracking and cooldown rotation. It allows users to manage and switch between multiple AI accounts seamlessly, with automatic rate limit detection and smart account switching.

## Tech Stack
| Layer | Technology | Version |
|-------|-----------|---------|
| Language | JavaScript (ES2022) | Node.js 18+ |
| Framework | Electron | 45.x |
| Build Tools | esbuild, electron-builder, c8 | - |
| Type Checking | TypeScript (opt-in JSDoc) | 5.x |
| Testing | Node.js built-in test runner | -- |
| Packaging | electron-builder | -- |

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                    Electron Main Process                          │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │  main.js    │  │  store.js   │  │ context-    │              │
│  │  (Entry)    │  │ (Account    │  │ engine.js   │              │
│  │             │  │  Store)     │  │ (Projects   │              │
│  │ IPC Handlers│  │             │  │  & Handoff) │              │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘              │
│         │                │                │                      │
│         └──────┬─────────┴─────────┬──────┘                      │
│                │                   │                             │
│     ┌──────────▼─────────┐  ┌──────▼──────────┐                 │
│     │   Agent Module     │  │    View Pool    │                 │
│     │                   │  │  (LRU 8 max)    │                 │
│     │ - agent-          │  │                 │                 │
│     │   controller.js   │  │ - WebContents   │                 │
│     │ - agent-session.js│  │   Views by      │                 │
│     │ - plan-engine.js  │  │   provider::acc │                 │
│     └──────────────────┘  └─────────────────┘                 │
│                          │                                     │
│     ┌────────────────────▼─────────────────────┐             │
│     │          Isolated Browser Partitions     │             │
│     │   persist:acct_1, persist:acct_N, ...     │             │
│     └────────────────────────────────────────────┘             │
└────────────────────────────┬──────────────────────────────────┘
                             │ IPC (guarded)
┌────────────────────────────▼────────────────────────────┐     │
│                    Renderer Process                       │     │
│  ┌─────────────────┐  ┌─────────────────┐  ┌────────────┐│     │
│  │ index.html      │  │ renderer.js     │  │ modern.css ││     │
│  │ (Shell UI)      │  │ (UI handlers,   │  │ (styles)   ││     │
│  └─────────────────┘  │  state sync)    │  └────────────┘│     │
│                       └─────────────────┘                │     │
│                             │                            │     │
│                             ▼                            │     │
│  ┌────────────────────────────────────────────────────────┐   │
│  │           Sandboxed AI Views (preload-ai.js)           │   │
│  │              (Observing AI pages, injecting handoff)   │   │
│  └────────────────────────────────────────────────────────┘   │
└──────────────────────────────────────────────────────────────────┘
```

## Key Entry Points

| Component | Path | Purpose |
|-----------|------|---------|
| Application Entry | `src/main.js` | Electron main process, IPC handlers, view pool management |
| Account Store | `src/store.js` | Account CRUD, usage tracking, cooldown rotation |
| Project Context | `src/context-engine.js` | Projects, shared context, handoff compilation |
| Knitz Chat | `src/unified-chat/unified-controller.js` | Knitz-V1 routing, streaming, artifact previews, history |
| Writing Style | `src/writing-style.js` | Shared writing style presets and directives |
| AI View Preload | `src/preload-ai.js` | Sandboxed observation of AI pages (bundled) |
| Shell Preload | `src/preload-shell.js` | IPC bridge for renderer process |
| Agent Core | `src/agent/agent-controller.js` | Direct-chat, split-panel, workspace orchestration |
| MCP Integration | `src/agent/mcp-manager.js` | External MCP server lifecycle and tool routing |
| Build Script | `src/agent/plan-engine.js` | File system overlay, plan simulation |
| Provider Selectors | `src/providers/selectors.js` | CSS selectors, DOM heuristics, signed manifest hotfixes |
| Web Security | `src/web-security.js` | Navigation guards, permission policies for AI views |
| Update Service | `src/update-service.js` | Packaged and source-checkout update checks |
| UI Renderer | `src/ui/renderer.js` | Shell UI state management, IPC handlers |
| UI Theme | `src/ui/theme.js` | Theme tokens and appearance customization |
| Shell UI | `src/ui/index.html` | HTML templates, modals, dual-column rail layouts |

## Request Lifecycle

1. **Startup**: `main.js` creates `AccountStore` and `ContextEngine`, initializes `mainWindow`
2. **Account Switch**: IPC `knitz:select-account` → `showActiveProviderAccount()` → `getOrCreateView()`
3. **View Creation**: `WebContentsView` with partitioned session, preload args, auth cookies
4. **Message Tracking**: `webRequest.onCompleted` detects 2xx/429 responses → `store.recordMessageSent()` or rate limit handling
5. **Handoff**: `injectAndContinueOnView()` → `contextEngine.compileHandoffForView()` → AI view prompt injection
6. **Agent Session**: `agent-controller.js` orchestrates tool calls, file operations, multi-AI fallback

## Directory Map

| Directory | Purpose |
|-----------|---------|
| `src/` | Main source code |
| `src/agent/` | Project Agent module (controller, session, tools, MCP, plan engine) |
| `src/handoff/` | Cross-AI context compilation utilities |
| `src/providers/` | AI provider mappings (selectors, DOM heuristics, network patterns) |
| `src/unified-chat/` | Knitz Chat controller, DOM reporting, artifact store |
| `src/ui/` | Renderer process (HTML, CSS, JS, themes, bundled fonts) |
| `test/` | Unit tests using Node.js test runner |
| `docs/` | User documentation and guides |
| `site/` | GitHub Pages download site |
| `scripts/` | Build scripts (preload bundler, screenshot capture) |

## Conventions

- **File naming**: kebab-case (`agent-controller.js`, `context-engine.js`)
- **Test files**: `*.test.js` (Node.js built-in test runner)
- **Type checking**: Opt-in per file with `// @ts-check` and listed in `tsconfig.json`
- **Error handling**: Use `try/catch` in async functions; never silently ignore errors
- **Git workflow**: Branch naming `feat/description` or `fix/description`; Conventional Commits
- **IPC naming**: `knitz:*` for shell UI, `ai-view:*` for AI views (enforced by `ipc-guard.js`)

## Common Tasks

- **Run dev server**: `npm start` (Electron app)
- **Run tests**: `npm test`
- **Run tests with coverage**: `npm run coverage`
- **Type check**: `npm run typecheck`
- **Build preload bundle**: `npm run build:preload`
- **Check selectors**: `npm run canary:selectors` (requires internet)
- **Build distributables**: `npm run dist:win`, `npm run dist:linux`, `npm run dist:mac`
- **Capture screenshots**: `npm run screenshots`

## Where to Look

| I want to... | Look at... |
|--------------|-----------|
| Add an account provider | `src/store.js` (PROVIDERS object) and `src/providers/selectors.js` |
| Add CSS selectors | `src/providers/selectors.js` - update SELECTORS object |
| Handle rate limits | `src/main.js` - `handleDetectedRateLimit()` and `performSmartSwitch()` |
| Add IPC handler | `src/main.js` - `registerIpcHandlers()` via `createGuardedIpc()` |
| Add workspace tool | `src/agent/workspace-tools.js` - path-jailed utilities |
| Modify handoff text | `src/handoff/compiler.js` and `src/context-engine.js` |
| Add UI component | `src/ui/index.html` and `src/ui/renderer.js` |
| Add project feature | `src/context-engine.js` - project CRUD methods |
| Add agent capability | `src/agent/` directory (multi-ai-router, chat-client, etc.) |
| Fix security issue | `src/ipc-guard.js`, `src/web-security.js`, `test/security.test.js` |
| Add test | `test/` directory matching source structure |
