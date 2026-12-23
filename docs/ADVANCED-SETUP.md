# Advanced setup

> **Use at your own risk.** Knitz is provided as is, without warranty. Read the [disclaimer](../DISCLAIMER.md).

This page is for Linux users and developers.

On Windows and just want to use the app? Follow the [simple steps](../README.md#get-started) instead.

## Table of Contents

- [Ready-made downloads](#ready-made-downloads)
- [Updating the app](#updating-the-app)
- [Run from the source code](#run-from-the-source-code)
- [Google sign-in](#google-sign-in)
- [Where your data is saved](#where-your-data-is-saved)
- [Tests and packages](#tests-and-packages)

## Ready-made downloads

Get them from the [download page](https://hubforge-labs.github.io/Knitz/). It always has the latest version, with file sizes and SHA-256 checksums. Older versions are on the [releases page](https://github.com/hubforge-labs/Knitz/releases). You don't need Node.js, npm or Python for these.

### Windows (64-bit)

- **Installer:** adds the app to your Start menu and Desktop.
- **Portable:** one `.exe` that runs without installing.

### Linux (x64)

**AppImage:**

```bash
chmod +x AI*.AppImage
./AI*.AppImage
```

**Archive (`.tar.gz`):**

```bash
sha256sum -c SHA256SUMS.txt --ignore-missing
tar -xzf <archive>.tar.gz
cd <extracted-folder>
./knitz
```

## Updating the app

Updates never force a restart or auto-install on quit. The app checks in the background and, when a newer feature or major release is ready to install, shows a **Restart to update** button at the bottom of the sidebar (minor patch updates stay quiet in the background). Click it whenever you are ready to apply the update and relaunch. The Windows installer and Linux AppImage download the update quietly in the background before showing the button; the portable Windows executable does not support in-place updates, so download the latest portable build instead.

When running from source, **Restart to update** appears only on a clean `main` branch that tracks the repository's `main` branch. Clicking it fast-forwards the checkout and restarts; commit or stash local changes first.

## Run from the source code

You need [Node.js](https://nodejs.org/) 18 or newer, and Git.

### Windows

```powershell
git clone https://github.com/hubforge-labs/Knitz.git
cd knitz
npm install
npm start
```

### Linux

```bash
git clone https://github.com/hubforge-labs/Knitz.git
cd knitz
npm install
./knitz   # or: npm start
```

To add the app to your applications menu and Desktop:

```bash
./knitz --install
```

## Google sign-in

Google sign-in opens in a browser you already have: Chrome, Edge, Brave, Vivaldi, Chromium or Firefox. With Firefox, you can also copy logins from your saved profiles and containers.

## Where your data is saved

| System | Folder |
| :--- | :--- |
| Windows | `%APPDATA%\knitz` |
| Linux | `~/.config/knitz` |
| macOS | `~/Library/Application Support/knitz` |

To use a different folder:

```bash
./knitz --data-dir=/path/to/folder
# or
KNITZ_DATA_DIR=/path/to/folder ./knitz
```

```powershell
$env:KNITZ_DATA_DIR="C:\path\to\folder"; npm start
```

Inside that data folder, the **Project Agent** stores:

- `agent-config.json` — linked workspace path, recent folders, Token-Saver settings, and an encrypted personal API key (protected with Electron `safeStorage` when available).
- `agent-journal/` — per-transaction backups used for one-click Undo.

## Tests and packages

```powershell
# Run all unit, IPC wiring, permission, and UI contract tests
npm test

# Run TypeScript checking (checkJs)
npm run typecheck

# Build Windows installer (NSIS) and portable .exe into dist/
npm run dist:win
```

For Linux (`npm run dist:linux`) or macOS (`npm run dist:mac`), run the matching package script. See [the Agent guide](AGENT-MODE.md) for working on a folder, website chat vs. Agent chat, and Token-Saver options. Detailed testing, packaging, and guide-image instructions are in [CONTRIBUTING.md](../CONTRIBUTING.md#running-tests).
