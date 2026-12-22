#!/usr/bin/env python3
"""
Adds first-time contributors to the end of the Contributors section in
README.md, between the CONTRIBUTORS:START / CONTRIBUTORS:END markers.

The list is append-only: the order in README.md is kept as is, and nobody
already listed is moved, rewritten or removed.

Required env vars:
  GITHUB_TOKEN      - GitHub token with repo read access
  GITHUB_REPOSITORY - e.g. "hubforge-labs/Knitz"
  README_PATH       - path to README.md (default: README.md)
"""
import os
import re
import sys
import time

import requests

REPO = os.environ.get("GITHUB_REPOSITORY", "hubforge-labs/Knitz")
TOKEN = os.environ.get("GITHUB_TOKEN", "")
README_PATH = os.environ.get("README_PATH", "README.md")

# Fail fast if the token is missing; the API returns 403 without it.
if not TOKEN:
    print("ERROR: GITHUB_TOKEN env var is not set.", file=sys.stderr)
    sys.exit(1)

BOT_PATTERNS = re.compile(r"\[bot\]|(-bot$)|(^bot-)", re.IGNORECASE)

MARKER_START = "<!-- CONTRIBUTORS:START -->"
MARKER_END = "<!-- CONTRIBUTORS:END -->"

AVATAR_SIZE = 64
AVATAR_MARGIN = 2

# Shared session with auth/API headers so GitHub doesn't rate-limit us as anonymous.
SESSION = requests.Session()
SESSION.headers.update(
    {
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {TOKEN}",
        "X-GitHub-Api-Version": "2022-11-28",
    }
)


def is_bot(user: dict) -> bool:
    login = user.get("login", "")
    return user.get("type") == "Bot" or bool(BOT_PATTERNS.search(login))


def _get_with_retry(url: str, params: dict, max_retries: int = 5) -> requests.Response:
    """
    Retries on transient 5xx errors and rate-limit (429/403) responses
    with exponential backoff. Raises on permanent 4xx errors.
    """
    wait = 5
    for attempt in range(1, max_retries + 1):
        resp = SESSION.get(url, params=params, timeout=20)

        if resp.status_code == 200:
            return resp

        # Rate limit: respect Retry-After if present, else back off.
        if resp.status_code in (403, 429):
            retry_after = int(resp.headers.get("Retry-After", wait))
            print(
                f"Rate limited (HTTP {resp.status_code}). "
                f"Waiting {retry_after}s before retry {attempt}/{max_retries}...",
                file=sys.stderr,
            )
            time.sleep(retry_after)
            wait = min(wait * 2, 120)
            continue

        if resp.status_code >= 500:
            print(
                f"Server error {resp.status_code} on attempt {attempt}/{max_retries}. "
                f"Retrying in {wait}s...",
                file=sys.stderr,
            )
            time.sleep(wait)
            wait = min(wait * 2, 120)
            continue

        resp.raise_for_status()

    raise RuntimeError(f"Request to {url} failed after {max_retries} retries.")


def _get_all(path: str, params: dict) -> list[dict]:
    items: list[dict] = []
    page = 1
    while True:
        resp = _get_with_retry(
            f"https://api.github.com/repos/{REPO}/{path}",
            params={**params, "per_page": 100, "page": page},
        )
        batch = resp.json()

        if not isinstance(batch, list):
            print(f"ERROR: Unexpected response from /{path}: {batch}", file=sys.stderr)
            sys.exit(1)

        if not batch:
            return items

        items.extend(batch)
        page += 1


def fetch_contributors() -> list[dict]:
    """
    Authors of PRs merged into main (oldest merge first), then anyone else
    GitHub counts as a commit author. PRs come first because /contributors
    can lag a few minutes behind a merge.
    """
    pulls = _get_all("pulls", {"state": "closed", "base": "main"})
    merged_pulls = sorted(
        (pr for pr in pulls if pr.get("merged_at")), key=lambda pr: pr["merged_at"]
    )
    users = [pr.get("user") or {} for pr in merged_pulls]
    users += _get_all("contributors", {"anon": "false"})

    unique: dict[str, dict] = {}
    for user in users:
        login = user.get("login", "")
        if login and not is_bot(user):
            unique.setdefault(login.lower(), user)
    return list(unique.values())


def build_anchor(user: dict) -> str:
    login = user["login"]
    profile = user.get("html_url") or f"https://github.com/{login}"
    return (
        f'<a href="{profile}" title="{login}">'
        f'<img src="{user["avatar_url"]}&s={AVATAR_SIZE}" '
        f'width="{AVATAR_SIZE}" height="{AVATAR_SIZE}" '
        f'alt="{login}" style="border-radius:50%;margin:{AVATAR_MARGIN}px">'
        f"</a>"
    )


def append_new_contributors(contributors: list[dict]) -> list[str]:
    """Appends anyone not yet listed and returns their logins."""
    if not os.path.isfile(README_PATH):
        print(f"ERROR: README file not found at '{README_PATH}'.", file=sys.stderr)
        sys.exit(1)

    with open(README_PATH, "r", encoding="utf-8") as f:
        content = f.read()

    block = re.search(
        re.escape(MARKER_START) + r"(.*?)" + re.escape(MARKER_END), content, re.DOTALL
    )
    if not block:
        print(
            f"ERROR: Add {MARKER_START} and {MARKER_END}, in that order, to {README_PATH}.",
            file=sys.stderr,
        )
        sys.exit(1)

    listed = {login.lower() for login in re.findall(r'<a [^>]*title="([^"]+)"', block[1])}
    new = [
        c for c in contributors
        if c["login"].lower() not in listed and c.get("avatar_url")
    ]
    if not new:
        return []

    end_of_list = block[1].rfind("</p>")
    if end_of_list == -1:
        print(f"ERROR: No </p> inside the contributors block in {README_PATH}.", file=sys.stderr)
        sys.exit(1)

    # No whitespace between anchors so GitHub doesn't render spaces between avatars.
    position = block.start(1) + len(block[1][:end_of_list].rstrip())
    anchors = "".join(build_anchor(c) for c in new)
    with open(README_PATH, "w", encoding="utf-8") as f:
        f.write(content[:position] + anchors + content[position:])

    return [c["login"] for c in new]


def main() -> None:
    print(f"Fetching contributors for {REPO}...")
    added = append_new_contributors(fetch_contributors())
    if added:
        print(f"Added {len(added)} new contributor(s): {', '.join(added)}")
    else:
        print("No new contributors.")


if __name__ == "__main__":
    main()
