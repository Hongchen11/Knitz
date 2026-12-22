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

## v2.1.0

Knitz 2.1 introduces a **dedicated Unified Chat tab & centered fresh-chat home screen**, **file & image attachments and inline writing styles**, **MCP tools and returned-file cards in Agent Mode**, **customizable app themes**, a **streamlined top bar and sidebar**, **confirmation dialogs for all destructive actions**, and **clear Terms of Use & Privacy Disclosures**.

### Unified Chat & New Home Experience
- **Dedicated Unified Chat Tab:** Unified Chat now has its own sidebar button right at the top of the rail, with the familiar AI model dropdown and a simple, clickable list of your chats so you can jump back into your work without visiting the Accounts tab.
- **Centered Fresh-Chat Home Screen:** Opening a new chat presents a clean centered workspace featuring the active model header, composer, quick prompt starters (**Debug · Review · Explain · Plan**), a live account-availability strip (**Claude · Gemini · GPT**), and a **Recent** chats list to resume right where you left off.
- **File & Image Attachments in Unified Chat:** Attach files or images via the **`+`** button, **drag-and-drop**, or **clipboard paste**, with inline image thumbnails, file chips, and one-click removal.
- **Inline Writing Styles & Project Picker:** Switch writing styles (**Default**, **Academic**, **Researcher**, **Jolly**, or **Custom…**) and link or switch **Projects** directly inside the Unified Chat composer toolbar.
- **Cleaner AI Model Dropdown:** Active models display concise flavor text (`3 Web AI`, `by Anthropic`, `by OpenAI`, etc.), while ready-account counts appear only on inactive models in the dropdown list.

### Agent Mode, MCP Tools & Custom Themes
- **MCP Tool Support:** Connect external MCP tool servers (with one-click presets for Files, Sequential Thinking, and Playwright Browser, or add your own custom servers) directly from the Agent tab, with approval prompts before any tool runs.
- **Returned-File Cards & Image Preview:** Files created or returned during Agent sessions appear as interactive cards with inline image preview, zoom controls, and a right-click menu to copy, download, or reveal in your file manager.
- **Appearance & Theme Customization:** Personalize colors, accent highlights, typography scale, and styles in **Settings → Theme → Customize appearance…**, backed by the bundled **Inter** typeface.
- **Markdown Tables:** AI replies containing Markdown tables now render cleanly with horizontal scrolling when wide.

### Sidebar, Top Bar & Safety Polish
- **Simple-List History with Long-Hover Summaries:** The History tab now uses a clean list layout with hover-only actions (Memory, Rename, Delete) and a long-hover summary preview popover.
- **Streamlined Top Bar & Combined Agent Bar:** Removed the Back and Forward buttons, moved **Reload** to the furthest left side, moved **Add account** and **Settings** to the top bar, moved the **Update available** button to the sidebar, and combined Agent's controls into a single top bar cleanly separated from Unified Chat.
- **Consistent Spacing, Typography & Modals:** Harmonized font sizes, weights, safe sidebar padding, thin scrollbars, and modal styling across every tab and dialog.
- **Confirmation Modals Everywhere:** Every destructive action—deleting chats, accounts, projects, files, scripts, MCP servers, clearing API keys, undoing edits, or running high-risk commands—now prompts with a consistent in-app confirmation modal.

### Legal & Privacy Transparency
- **Clear Disclosures & Full Terms of Use:** Added full Terms of Use, Privacy Disclosure, and Limitation of Liability (readable anytime in Settings, the Unified Chat menu, and the first-use disclosure) clearly stating that Knitz is a local software tool only, neither the app nor its developers have any access to your data, and neither are responsible or liable for anything that happens to your third-party accounts.

### Bug Fixes & Safety
- **Stronger Command & Filename Safety:** Flagged additional destructive shell commands for explicit confirmation and sanitized unsafe characters in saved Windows filenames.
- **Shared Browser Sign-In Fix:** Stopped auto-closing the sign-in window when authenticating through a shared browser profile.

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
