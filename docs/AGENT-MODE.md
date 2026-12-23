# Let the AI work on a folder (Agent)

> **Use at your own risk.** Knitz is provided as is, without warranty. Read the [disclaimer](../DISCLAIMER.md).

> **Check every change.** The AI can change files in the folder you choose. Review each change before you accept it and keep a backup of important files.

The **Agent** lets Claude, ChatGPT or Gemini read the files in one folder on your computer and change them for you. You see every change before it is saved, and you can undo it.

The AI can only touch files inside the folder you choose. Nothing else on your computer.

## Table of Contents

- [Step 1: Choose a folder](#step-1-choose-a-folder)
- [Step 2: Chat like you always do](#step-2-chat-like-you-always-do)
- [Step 3 (optional): Use Agent chat](#step-3-optional-use-agent-chat)
- [Step 4: Choose what the Agent may do](#step-4-choose-what-the-agent-may-do)
- [Check a change, then keep it or undo it](#check-a-change-then-keep-it-or-undo-it)
- [When the Agent wants to run a command](#when-the-agent-wants-to-run-a-command)
- [Edit or copy a message you sent](#edit-or-copy-a-message-you-sent)
- [Something is not working?](#something-is-not-working)
- [For advanced users](#for-advanced-users)

## Step 1: Choose a folder

1. Click the **Agent** tab (`>_` icon) on the far-left rail. This opens **Agent chat** automatically.
2. Click **Choose a folder** and pick a folder on your computer.

<img src="images/agent-1-choose-folder.png" width="850" alt="The Agent tab open on the left. Under Your folders it says No folders yet, and the Choose a folder button is inside a red box">

## Step 2: Chat like you always do

You can use **Agent chat** right away, or click **Back to Claude** (or ChatGPT, or Gemini) at the top to type on the AI website like you always do. The first time you write, the app tells the AI which folder it may work on.

The top bar above the chat shows:

- your folder's name and how many files it has
- what the Agent is doing: **Ready**, **Working...** or **Paused**
- **Ask first**: what the Agent may do on its own (see Step 4)
- **Agent on**: click it to pause the Agent. It then says **Agent paused**, and this chat cannot touch your folder. Click it again to turn it back on.
- **Agent chat**: switches back to the dedicated chat for your folder (see Step 3)
- **`⋯`**: more Agent settings (your own AI key, saving messages, and saving code from the website)

<img src="images/agent-2-direct-chat.png" width="850" alt="The bakery-website folder is open in website chat mode. The top bar, inside a red box, shows bakery-website, 3 files, 525 B, Ask first, Agent on, Agent chat and the options menu">

## Step 3 (optional): Use Agent chat

**Agent chat** is a chat window made only for your folder. You can ask things like *"Summarize this project"* or *"Fix the spelling on the home page"*.

- Type at the bottom and press `Enter` to send. `Shift` + `Enter` starts a new line.
- Click **+** to attach files or a folder.
- If you type while the Agent is still working, your message waits and sends when it is done.
- To go back, click **Back to Claude** (or ChatGPT, or Gemini) at the top.
- Want to see the AI website at the same time? Click **Show Claude**. Click **Hide Claude** to hide it again.

<img src="images/agent-3-agent-chat.png" width="850" alt="Agent chat is open for the bakery-website folder. The Back to Claude button at the top right is inside a red box. Next to it is Show Claude">

Each folder and each chat keeps its own unsent text, so a half-written message never moves to another folder by mistake.

### Your folders and chats

On the left, under **Your folders**:

- Click **New chat** to start a new Agent chat in the folder that is open.
- The folder you worked on most recently is at the top, then the others. Opening a folder does not move it. Only sending a message does.
- Click a folder's name to show or hide its chats.
- Click the **⋮** button next to a folder to start a new chat, open the folder, look for new files, close it, or remove it from the list. Removing it from the list does not delete any files.
- Click the **⋮** button next to a chat to **Pin**, **Rename** or **Delete** it. Pinned chats stay at the top.
- Click the search button to find a folder or chat by name.

## Step 4: Choose what the Agent may do

Click **Ask first** (in the bar above the chat, or at the bottom of Agent chat) and pick one:

| Choice | What it means |
| :--- | :--- |
| **Ask first** | Asks you before it changes a file or runs anything. Best if you are new. |
| **Auto-edit** | Changes files on its own. Asks you before most commands. |
| **Full auto** | Does everything on its own. Still asks before risky steps, like deleting files. |

<img src="images/agent-4-permissions.png" width="850" alt="The Ask first menu is open, inside a red box. It lists Ask first, Auto-edit and Full auto, each with one line that explains it">

## Check a change, then keep it or undo it

- When the Agent wants to change files, a card shows what will change. Click **Apply changes** to save it, or **Reject** to say no.
- After a change, a small card shows which files changed. Click **Review** to see each change line by line. Press `Esc` to close it.
- Click **Undo** to put the files back the way they were. If you changed a file yourself after that, the app does not overwrite your work.

## When the Agent wants to run a command

Some jobs need a command, like `npm test`. The Agent always shows you the command first.

- Click **Run** to allow it, or **Reject** to say no.
- If the command could be dangerous (for example, it deletes folders or needs administrator rights), you see a red warning with the reason, and the app asks you a second time.
- After it runs, the card says **Done**, **Failed** or **Took too long**. Click the card to see what the command printed.

On Windows, commands run in **PowerShell**. On Mac and Linux they run in the normal terminal shell.

## Edit or copy a message you sent

Move your mouse over a message you sent in Agent chat:

- **Copy** copies it.
- **Edit** lets you change it and send it again. Press `Ctrl` + `Enter` (`Cmd` + `Enter` on Mac) to send, or `Esc` to cancel. Everything after that message is removed, and the AI starts again from your new message.

## Something is not working?

- **The Agent does not react to my chat.** Check the button at the top right. If it says **Agent paused**, click it.
- **I can't type in Agent chat.** Choose a folder on the left first, then click **New chat**.
- **The folder says "Missing".** The folder was moved or deleted. Click **⋮** next to it and choose **Remove from list**, then choose the folder again.
- **It still doesn't work.** Open **Settings** and choose **Help**, then **Report a problem** to email `support@hubforge.tech`, or [tell us what happened on GitHub](https://github.com/hubforge-labs/Knitz/issues/new?template=bug_report.yml). A screenshot helps.

---

## For advanced users

### More settings (the `⋯` menu)

The **`⋯`** menu at the top right of the Agent bar has these options:

- **Use fewer messages** (on by default) makes your free messages last longer: it sends small files with your first message, stops after a change is saved instead of asking the AI again, and shortens long file and command output.
- **Offer to save code from website**: when the AI website writes code files, the app offers to save them into your folder.
- **Use my own API key**: use an API key (Groq, Ollama on your computer, OpenAI, OpenRouter, FreeLLMAPI or the Gemini API) instead of the AI websites. Keys are encrypted with your system's password storage when it is available.
  The API endpoint and selected model must support OpenAI-compatible function/tool calling for workspace actions; a plain chat-completions endpoint can answer questions but cannot run Agent tools.
- **Sent**: shows everything the app sent to the AI, and how big it was.

### Extra tools and returned-file cards

- **Extra tools (MCP):** Click **Extra tools** at the top of the Agent panel to connect add-ons called MCP servers. There are ready-made ones for Files, Memory, Thinking and Browser, and developers can add their own. The Agent asks for your approval before using any of them.

<img src="images/agent-5-extra-tools.png" width="850" alt="The Extra tools window with ready-made Files, Memory, Thinking and Browser tools">
- **Returned-file cards:** Files created or returned during Agent sessions appear as interactive cards in chat with inline image previews, zoom controls, and a context menu to copy, download, or reveal the file in your file manager.

### Several AIs in one job

When more than one AI is signed in, the Agent can use them together:

- **Pictures:** ask for an image, for example *"Use Gemini for the pictures and let Claude write the code"*. The Agent gets the picture from Gemini or ChatGPT, saves it in your folder (such as `assets/hero.png`) and tells the coding AI where it is.
- **Office and PDF files:** the AI can read `.docx`, `.xlsx`, `.pptx`, `.odt` and `.pdf` files in your folder, write `.docx` reports (with Undo), or attach files to the chat (up to 25 MB).
- **Helpers:** the main AI can ask another signed-in AI for writing, research or a code review.
- **Out of messages:** if your AI runs out, the Agent moves to your next ready account, or to another AI, and keeps your folder's state.

### Safety details

- **Only your folder:** the Agent cannot read, write, move or delete anything outside the folder you chose, and it never touches system or app folders.
- **Tried first:** every change is tried on a copy before it touches your files, and a backup is kept for Undo.
- **Your secrets stay out:** commands run without passwords and keys from your environment (`*_TOKEN`, `*_SECRET`, `AWS_*`, `GITHUB_*`, ...). If a build needs one, run it yourself in your own terminal.
- **A record of commands:** every command you allow, reject or run is written to `agent-command-audit.jsonl` in the app's data folder.

---

[Back to the main page](../README.md). See also: [How to use the app](HOW-TO-USE.md) · [Continue your work](CONTINUE-YOUR-WORK.md) · [Advanced setup](ADVANCED-SETUP.md).
