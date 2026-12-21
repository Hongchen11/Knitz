# Knitz download site

This folder holds the public landing/download page for Knitz. It is a
static site: no framework and no build dependencies beyond Node.js for
the optional generation step described below. You can edit it without
installing or starting the Electron desktop app.

## Files

| File | What it does |
| --- | --- |
| `index.html` | The page itself: hero, features, download table, and release-notes sections. Release-specific values are `{{token}}` placeholders (for example `{{version}}`, `{{hero_url}}`, `{{files_rows}}`, `{{notes}}`) that `build.mjs` fills in; opened directly, they stay literal. |
| `styles.css` | All styling for the page, including the light/dark themes and the responsive layout. |
| `main.js` | Small progressive-enhancement script: points the hero download button at the build for the visitor's operating system (using the `release-data` JSON embedded by the build), the light/dark theme toggle, the mobile navigation menu, and copy-to-clipboard for download checksums. The page still reads fine with JavaScript disabled. |
| `build.mjs` | Node script that generates the deployable site into `_site/` (see below). |
| `images/` | Screenshots and the social-preview image referenced by `index.html`. |

## Building the site

From the repository root:

```bash
node site/build.mjs
```

The script reads the latest GitHub release (version, date, download
files, sizes, SHA-256 checksums, and release notes) and replaces every
`{{token}}` placeholder in `site/index.html` with those values. An
unknown placeholder is a build error, so a typo cannot ship silently.
It then recreates `_site/` with:

- the generated `index.html`,
- copies of `styles.css`, `main.js`, the repository `icon.png`, and
  `images/`,
- `release.json` with the version, release URL, and per-file name,
  size, checksum, and download URL,
- an empty `.nojekyll` file for GitHub Pages.

Without network access, or to avoid GitHub API rate limits:

```bash
node site/build.mjs --offline
```

`--offline` makes no network calls and builds the same preview from
the `package.json` version with placeholder release metadata. Any
other option is rejected with a usage error. If the release lookup
fails outside CI, the build warns and falls back to `package.json`
only; in CI it fails instead. `GITHUB_REPOSITORY`, `GITHUB_TOKEN`,
and `SITE_URL` environment variables can override the repository, API
authentication, and public site address used for absolute social
preview URLs.

## Previewing locally

No desktop app or `npm install` is needed:

- Quick look: open `site/index.html` in a browser. Layout, text, and
  images work, but the `{{token}}` placeholders (version, download
  links, release notes) show literally.
- Realistic preview: run `node site/build.mjs --offline` (or without
  `--offline` for live release data) and open `_site/index.html`.
