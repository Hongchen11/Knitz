# What's New in Knitz

<!--
  Maintainer guide:
  Write each version's notes in plain, friendly, everyday language that non-technical users
  can understand at a glance — focus on what changed for them, not internal code or Git details.

  - Knitz automatically reads this file when checking for updates from source.
  - When publishing a new GitHub Release, copy the version's section below directly into
    the release description so packaged app users see the same clear, helpful summary.
-->

Plain-language highlights of each Knitz update.

## v2.0.0

Knitz 2.0 is a major release introducing the **Knitz-V1 Unified Chat** workspace, **per-conversation independent memories**, **consistent writing styles across every AI**, **live thinking and artifact previews**, and a **redesigned dual-column sidebar and breadcrumb top bar**.

### Highlights & New Features
- **Knitz-V1 Unified Chat Interface:** Chat directly inside Knitz's native workspace while prompts and responses route seamlessly through your local background browser sessions. When an account reaches its limit, Knitz-V1 automatically rotates across **Claude → Gemini → ChatGPT** in order and carries your conversation forward without losing context. Standalone third-party models (**DeepSeek**, **Qwen**, and **Grok**) remain separate outside the Knitz-V1 pool whenever you want to chat with them directly.
- **Live Thinking, Flavor Text & Tool Activity:** See real-time reasoning summaries, provider status lines, live tool calls, and elapsed timers while an AI works — with clean collapsible summaries saved on completed replies so you always know what happened.
- **Automatic Right-Sidebar Artifact Previews:** HTML, SVG, Markdown, code, and generated documents automatically open side by side in a sandboxed preview pane mid-stream and auto-save to your local artifacts folder (configurable in Settings).
- **Chat History, Guaranteed Fresh Chats & Independent Memories:** Every **New Chat** starts completely clean without leaking outside AI memory. Each conversation in the new **History** tab maintains its own independent, auto-compacted **Memory** summary that you can inspect, edit, or clear at any time — giving any resumed session focused context without cross-chat bleed.
- **Consistent Writing Style Across All AIs:** Choose a shared writing style preset (**Knitz Default**, **Concise**, **Detailed**, **Casual**, **Technical**, or **Off**) or add custom instructions in Settings so Claude, ChatGPT, Gemini, DeepSeek, Qwen, Grok, Website handoffs, and Agent Mode all speak in one consistent voice.
- **Redesigned Dual-Column Rail Sidebar:** A permanent `54px` far-left Activity Rail keeps Knitz's logo, `+ New chat`, section icons (**History**, **Accounts**, **Projects**, **Agent** with corner badges), active model indicator, account switcher, and Settings anchored with zero layout jump when collapsing or expanding the detail drawer. Click the active rail icon again to retract the drawer.
- **Minimal Breadcrumb Top Bar:** A streamlined `40px` Linear-style top bar aligned flush with the sidebar header (`Project / Chat title · Status`), with quick access to conversation **Memory**, routing & Website-view options (`⋯`), and window controls.
- **Dedicated Interruption Helper Window:** If a provider asks for sign-in or a security check during Unified Chat, Knitz smoothly pops out the live session into a helper window and restores it automatically once you're done.

### Reliability & Polish
- **Reliable Background Prompt Delivery:** Improved background WebView hydration, verified composer submission, and native Electron fallback ensure prompts deliver reliably even when the AI website isn't visible on screen.
- **Clean Unicode & Typography:** Filtered unsupported private-use/surrogate glyphs and replaced boxed fallback characters with crisp vector icons across the interface.
- **One-Click Privacy-Safe Layout Reporting:** If an AI website changes its layout, report it directly from Knitz with private IDs and emails automatically scrubbed.

## v1.3.2

This update makes working with Projects more reliable so you never lose your progress when switching tabs or accounts.

### Bug Fixes
- **Projects:** Fixed an issue where AI replies were sometimes not saved while working inside a project.
- **Projects:** Your active project now stays open when you check the Accounts tab, so you can switch or manage accounts without losing your place.

## v1.3.1

Knitz can now check for updates and show you what's new right inside the app.

### What's New
- **Built-in update window:** When a new version of Knitz is ready, you'll see a clear summary of what changed and can update in one click.
- **Check anytime in Settings:** Open Settings to check for updates whenever you want, or choose to skip a version and update later.

## v1.3.0

### What's New
- **Privacy & disclaimer notes:** Added clear information about how Knitz keeps your accounts, chats, and files locally on your computer.
- **Installer agreement step:** Added a clear license agreement step in the Windows installer.
