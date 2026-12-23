# Top Todo

[简体中文](./README.md) | English

**A lightweight macOS notch-resident app for todos, quick notes, weekly reports, and AI coding assistant notifications.**

Jot down tasks and progress right from your Mac's notch, automatically compile weekly reports every Friday, and receive unobtrusive drop-down notifications when AI coding agents (Claude Code, Codex, Gemini CLI, Antigravity, etc.) finish a task or wait for your input. Everything stays local on your machine.

---

## Download & Install (Recommended)

Download the pre-built `.dmg` installer directly from the **[Latest Release](https://github.com/xiaoxiaomei0420-cmd/TopTodo/releases/latest)** page:

- **Apple Silicon (M1 / M2 / M3 / M4)**: `TopTodo-x.x.x-arm64.dmg`
- **Intel Mac**: `TopTodo-x.x.x-x64.dmg`

### Installation
1. Open the downloaded `.dmg` and drag **Top Todo** (`NotchTodo.app`) into **Applications**.
2. Because the app is not notarized with an Apple Developer certificate, if macOS blocks the first launch ("app is damaged" or "unidentified developer"), run this once in Terminal:
   ```bash
   xattr -dr com.apple.quarantine /Applications/NotchTodo.app
   ```
3. Launch **Top Todo**, then click your Mac's notch area or press `⌥ Space` to toggle the panel.

---

## Key Features

- **Native Notch Integration**: Matches your Mac's physical notch dimensions (gracefully falls back to a slim top bar on non-notch Macs). Click the notch, use the menu bar icon, or press `⌥ Space` to toggle smoothly.
- **Work / Study Todos with Image Attachments**: Supports inline timestamps, `#project` tags, and direct `⌘V` screenshot/image pasting with hover previews. Includes a one-click "Study Mode" terminology preset in Settings.
- **Quick Notes**: Capture ideas and meeting notes with timestamps, convert any note into a todo, include `#tagged` notes in weekly reports, and set per-note reminders.
- **Weekly Reports & AI Polish**: Automatically archives past weeks and generates structured drafts. Optionally connect DeepSeek or any OpenAI / Claude-compatible Chat Completions endpoint to polish drafts (API keys are encrypted via macOS system encryption in `ai-keys.enc`, separate from plain JSON backups).
- **AI Coding Agent Notifications**: One-click hook setup for **Claude Code, Codex, Gemini CLI, and Antigravity** (with automatic config backups and clean removal), plus a local-only HTTP webhook (`http://127.0.0.1:43822/agent/<tool>/<event>`) for Aider, opencode, or custom scripts.
- **Life Todos & Quick Links**: Dedicated personal todo card with custom categories, quick website bookmarks with built-in icons, and optional automatic Work/Life view switching by time of day.
- **Local-First & Private**: Stored locally at `~/Library/Application Support/NotchTodo/data.json` with automatic 7-day rolling daily backups.

---

## Getting Started

### Requirements

- **OS**: macOS 11+ (Apple Silicon & Intel)
- **Runtime**: [Node.js](https://nodejs.org/) 18+ (LTS recommended)

### Install & Run

```bash
# 1. Clone the repository
git clone https://github.com/xiaoxiaomei0420-cmd/TopTodo.git
cd TopTodo

# 2. Install dependencies
npm install

# 3. Start in development mode
npm start
```

### Build macOS `.dmg`

```bash
npm run dist
```

The generated `.dmg` installer will appear in `dist/`. Drag **Top Todo** (`NotchTodo.app`) into `Applications`.

> Because the app is not notarized with an Apple Developer certificate, if macOS blocks the first launch, run:
> ```bash
> xattr -dr com.apple.quarantine /Applications/NotchTodo.app
> ```

### Run Tests

```bash
npm test
```

---

## Shortcuts & Interactions

| Action | How |
| --- | --- |
| Toggle panel | Click the notch area / press `⌥ Space` / click the menu bar icon / press `Esc` |
| Add todo or progress | Type in the bottom input bar (`#project` tags and dates supported) |
| Attach image | Press `⌘V` directly in the input bar |
| Edit / Delete | Double-click text to edit; hover and click `×` to delete (with undo) |
| Connect AI agents | Open the **AI Assistants** tab and click **Connect**, then restart the agent app |

---

## Documentation

- [User Guide (Chinese)](./使用说明.md)
- [Integrating Other AI Tools (Chinese)](./其他%20AI%20工具怎么接入.md)

---

## Project Structure

```text
.
├── main.js                   # Electron main process (windows, notch placement, storage, IPC)
├── preload.js                # Main window preload script
├── index.html                # Main panel UI and renderer logic
├── trigger.html / trigger.js # Notch trigger overlay & AI notification card
├── trigger-preload.js        # Trigger overlay preload script
├── notch-geometry.js         # Physical notch & multi-display geometry calculations
├── agents.js                 # AI agent process detection, hook management & local HTTP listener
├── ai-client.js              # Weekly report AI polish client (OpenAI / Claude compatible)
├── build/                    # Menu bar icons & bundled site icons
├── docs/                     # Bundled HTML user guide & integration docs
└── tests/                    # Native Node.js unit tests
```

---

## License

Released under the [MIT License](./LICENSE).
