# Disclaimer & Terms Summary

Knitz is free, open source software released under the [GPL-3.0 license](LICENSE). Please read this disclaimer and the full [Terms of Use & Limitation of Liability](TERMS.md) before using the app.

## Software tool only — use at your own risk

Knitz **only provides the local desktop software tool** and is provided **"as is", without warranty of any kind**. **The app and its developers, authors, and contributors are not responsible or liable for anything that happens to your accounts** or for any loss, damage, or problem arising from using the app — including warnings, rate limits, restrictions, lockouts, permanent bans, lost chats, lost files, or lost work. You are solely responsible for how you use the software.

## Zero access to your data

**The app and its developers have no access to your data in any way.**

- **No servers, no accounts, no analytics, no tracking.** The developers never collect, receive, store, or see your accounts, emails, passwords, session cookies, prompts, chats, local files, or API keys.
- **Everything stays on your computer.** Your sign-ins, saved accounts, chat histories, compacted memories, settings, downloaded artifacts, and any API keys remain locally on your device.
- **Direct connection to third-party services.** When you use an AI service in Knitz, your computer talks directly to that service—just like in a web browser. That service handles your data under its own privacy policy. Do not share anything you are not allowed or comfortable to share.
- **Update checks & voluntary reports.** The app may check GitHub for a newer version without sending personal data. Nothing else is sent unless you explicitly choose to submit a public GitHub issue yourself.
- **Open source, so you can verify.** The full source code is public, and anyone can inspect it to confirm these guarantees.

## Your accounts and third-party services

- Knitz is an independent project. It is **not affiliated with, endorsed by, or sponsored by** any AI service or company it works with. All product names and trademarks belong to their owners.
- **Knitz-V1 and Unified Chat disclosure.** **Knitz-V1** is not a proprietary or Knitz-hosted AI model. It is a local conversation interface that sends your messages through hidden background browser sessions on your computer using your own signed-in **Claude, Gemini, and ChatGPT** accounts in order (`Claude → Gemini → ChatGPT`). Third-party models (**DeepSeek**, **Qwen**, and **Grok**) are never included in the Knitz-V1 rotation pool and are only contacted when you explicitly select them as standalone models.
- **Provider Terms of Service and account ban risk.** Each AI service has its own terms of use, and **you are solely responsible for following them**. Driving an AI website through background browser automation or switching across multiple accounts to continue past message or rate limits may violate a provider's terms (for example, OpenAI's terms prohibit circumventing rate limits) and may lead to warnings, temporary restrictions, or a permanent ban on your accounts. Neither Knitz nor its developers bear any responsibility if this occurs.
- Third-party services change their page layouts without notice. A change on their side can break background message routing, thinking-mode toggles, or artifact previews at any time. When a security check (CAPTCHA), 2FA challenge, or sign-in prompt appears, Knitz never attempts to bypass it — it opens that live session in a separate helper window for you to complete directly.

## Local artifact storage, previews, and Agent features

- When Unified Chat captures or downloads generated artifacts (such as HTML, SVG, code, markdown, or images), Knitz automatically saves them locally on your computer inside its dedicated `artifacts` data folder (or the custom folder you pick in Settings) and renders visual previews inside an isolated, preload-free sandbox with external network requests blocked. Review generated code or files carefully before opening or running them outside Knitz.
- When you let an AI work on a folder in Agent Mode, it can read and change files or propose commands there. Check every change before you accept it, and keep a backup of anything you care about. The app and its developers cannot promise that an AI's work is correct or safe.

See [TERMS.md](TERMS.md) for the complete Terms of Use and Limitation of Liability. If you do not agree with these terms, please do not use the app.
