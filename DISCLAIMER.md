# Disclaimer

Knitz is free, open source software released under the [GPL-3.0 license](LICENSE). Please read this before you use it.

## Use it at your own risk

The app is provided **"as is", without warranty of any kind**. The authors and contributors are not responsible for any loss, damage or problem that comes from using it, including lost chats, lost files, lost work or a locked or limited account. You are responsible for what you do with it.

## Your accounts and third-party services

- Knitz is an independent project. It is **not affiliated with, endorsed by or sponsored by** any AI service or company it works with. All product names and trademarks belong to their owners.
- **Knitz-V1 and Unified Chat disclosure.** **Knitz-V1** is not a proprietary or Knitz-hosted AI model. It is a local conversation interface that sends your messages through hidden background browser sessions on your computer using your own signed-in **Claude, Gemini, and ChatGPT** accounts in order (`Claude → Gemini → ChatGPT`). Third-party models (**DeepSeek**, **Qwen**, and **Grok**) are never included in the Knitz-V1 rotation pool and are only contacted when you explicitly select them as standalone models.
- **Provider Terms of Service and account ban risk.** Each AI service has its own terms of use, and **you are responsible for following them**. Driving an AI website through background browser automation or switching across multiple accounts to continue past message or rate limits may violate a provider's terms (for example, OpenAI's terms prohibit circumventing rate limits) and may lead to warnings, temporary restrictions, or a permanent ban on your accounts.
- Third-party services change their page layouts without notice. A change on their side can break background message routing, thinking-mode toggles, or artifact previews at any time. When a security check (CAPTCHA), 2FA challenge, or sign-in prompt appears, Knitz never attempts to bypass it — it opens that live session in a separate helper window for you to complete directly.

## Local artifact storage and previews

- When Unified Chat captures or downloads generated artifacts (such as HTML, SVG, code, markdown, or images), Knitz automatically saves them locally on your computer inside its dedicated `artifacts` data folder (or the custom folder you pick in Settings) and renders visual previews inside an isolated, preload-free sandbox with external network requests blocked. Review generated code or files carefully before opening or running them outside Knitz.

## Agent features

When you let an AI work on a folder, it can read and change files there. Check every change before you accept it, and keep a backup of anything you care about. The app cannot promise that an AI's work is correct or safe.

## Your data and privacy

We do not collect your data. The project has no servers, no accounts, no analytics and no tracking, and the developers never receive or have access to your accounts, passwords, chats, files or keys.

- **Everything stays on your computer.** Your sign-ins, saved accounts, chats, settings and any API keys are stored locally on your device. Sign-in cookies stay inside the app, and the app does not send them to us.
- **You talk directly to the services you choose.** When you use a third-party AI service in the app, your messages and files go to that service, the same as if you used it in a browser. That service handles them under its own privacy policy. Don't share anything you are not allowed or not comfortable to share.
- **Update checks.** The app may check GitHub for a newer version. This is the only background connection it makes on its own, and it sends no personal data.
- **Reporting a problem is your choice.** Nothing is sent unless you choose to open an issue yourself. Check what you write or attach before you post it, because issues on GitHub are public.
- **Open source, so you can check.** The full source code is public, and anyone can read it to confirm this.

If you do not agree with this, please do not use the app.
