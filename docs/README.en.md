# Antigravity Suite

[简体中文](../README.md) · **English** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md)

> **Make Google Antigravity on macOS & Windows smoother to use: instant Simplified Chinese UI, Dock alerts when away, ultra-fast mobile remote with native question/permission cards, and anti-freeze compaction.**
> **Loads purely in memory at runtime — never alters the official app bundle or Apple code signatures, safe across official updates, and instant to turn off.**

<p align="center">
  <img src="../assets/mac-preview.png" alt="Antigravity Suite macOS desktop preview" width="100%">
</p>
<p align="center"><sub>Desktop overview: localized UI, quick conversation switching, top quota telemetry, composer shortcuts, and floating navigator</sub></p>

Quick links: [Core Highlights](#core-highlights) · [1-Minute Install](#1-minute-install-macos) · [Daily Commands & Uninstall](#daily-commands--uninstall) · [Security Principles](#security-principles) · [Advanced & Developer Notes](#advanced--developer-notes)

---

## Core Highlights

### 1. 🇨🇳 Instant Chinese / English UI Toggle (Zero-Token Local Translation)

- Automatically translates menus, dialogs, errors, Thinking blocks, and system-generated English chat titles using local cache — **zero model tokens consumed**.
- In Chinese mode, **Auto-Persist Chinese Chat Titles** is enabled by default (toggleable in **`⚙️` → `🌐 Language & Appearance`**): system-generated English summaries are automatically translated and saved into official conversation titles so desktop titlebars, search, and mobile remote stay synced in Chinese, while manually renamed titles (including custom English titles) are never overwritten or auto-translated.
- Keeps expanded Thinking blocks open during new messages.
- Switch back anytime via **`⚙️` → `🌐 Language & Appearance` → `English`**, taking effect immediately without restarting.

### 2. 🔔 macOS Dock Unread & Status Alerts

> **Check AI progress while browsing or messaging elsewhere — one glance at the Dock icon shows everything.**

<p align="center">
  <img src="../assets/dock-preview.jpg" alt="macOS Dock unread badge and frosted status capsule preview" width="86%">
</p>

| Status | Top Badge | Bottom Capsule | At a Glance |
| :--- | :--- | :--- | :--- |
| Generating with no new unread | — | 🔵 `Working` | Running in background |
| Completed replies waiting | 🔵 Blue counter | 🔵 `Unread` | Synced with sidebar counts (multi-window deduplicated) |
| Action or prompt needs input | 🔴 Red counter | 🔴 `Approve` | Waiting for your decision |
| High-risk command flagged | 🔴 Red alert | 🚨 `High Risk` | Highest priority until handled |

- **Auto-clear unread, never miss approvals**: Returning to Antigravity clears blue unread badges while keeping red approval badges until resolved (or switch to **Badge Only** in **`⚙️` → `🌐 Language & Appearance`**).
- **Standalone signed helper (`macOS 13.0+`)**: Uses a dedicated signed helper (`AntigravityDockOverlay.app`) so Accessibility permission persists across official app updates and restarts. Click **Grant Access** in **`⚙️` → `🌐 Language & Appearance`**, enable **`AntigravityDockOverlay`** under System Settings → Accessibility (if missing from the list, click **Reveal in Finder** below and drag it in, or **Copy App Path** and paste with `⌘⇧G`; if an existing entry stops working after a helper update, select it, click `-` to remove, and drag it back), and preview anytime with **Test Alert**.
- **One-click Dock Enhanced Launcher (zero-patch)**: Pin, refresh, reveal in Finder, or remove (and delete the `~/Applications` bundle) a dedicated purple-badged `Antigravity 增强启动器.app` right next to Antigravity in **`⚙️` → `🌐 Language & Appearance`** → **macOS Dock Enhanced Launcher** (or run `ag-context-meter install-launcher`). Clicking it launches with CDP, prompts to restart if CDP is off, or hot-restarts plugins when already active.

### 3. 📱 Ultra-Fast Mobile & Desktop Remote Control (Much Faster Than Official)

> **Monitor progress, reply, and tap question/permission cards from anywhere — instant over local Wi-Fi, automatic encrypted fallback away from home.**

<p align="center">
  <img src="../assets/mobile-preview.jpg" alt="Mobile PWA remote control preview" width="88%">
</p>

- **Scan and go, feels like a native app**: Scan the QR code under **`📱 Remote`** and add to your iOS/Android Home Screen for full-screen use, swipe between chats, one-tap copy for replies and code blocks, send images/files, and receive Web Push alerts with Home Screen badges (with optional content privacy hiding).
- **Zero-lag multi-chat switching**: Direct millisecond connection on local Wi-Fi and fast encrypted routing outside; switch smoothly across long conversations without interrupting active desktop tasks.
- **Tap real question & permission cards on mobile**: Answer single-select, multi-select, custom write-in questions, and permission prompts directly from your phone — standard prompts start collapsed as a compact bar so you can read the transcript first (preserving drafts across collapse/expand), while high-risk approvals expand by default with a manual collapse toggle — **even when your desktop window is open on a different conversation**.
- **Workspaces, projects & standalone chats**: Group and reorder projects (empty projects and projects inactive for 48 hours auto-collapse by default), create or edit multi-folder projects, start new chats directly inside Standalone Chats, view friendly names for scheduled automation runs, and access cloud chats seamlessly; mobile remembers your last active conversation across restarts without snapping back to desktop focus.
- **File/media preview & edit/recall**: Preview documents, code, and web pages plus **stream audio and video directly** (with seek support); switch models and reasoning depth, **edit & resend or recall sent messages** (reverts conversation turns only by default to keep local file edits, with two-step confirmation for optional file rollback), keep thinking blocks collapsed by default and translate to Chinese only when clicking "译文" (sharing the desktop local cache with original/translated toggle, while keeping thinking-only cards visible as collapsed entries with a one-click "补出正文" recovery banner on terminal empty-reply turns), and manage queued messages (adaptive multi-column tablet/desktop view with dockable sidebars; `Enter` for newline, `Cmd/Ctrl + Enter` to send, customizable in Settings).
- **Quick follow-ups, search & task tracking**: Each chat row's `⋯` menu (or long-press on mobile) supports rename, pin, unread/read toggle, copy chat ID, archive/restore, and confirmed permanent delete; includes project-filtered cross-project full-text search (`Cmd/Ctrl + K`), `/` & `@` autocomplete, **selection Quote follow-up**, **BTW Side Question** (`/btw`, with live waiting/running/error/new-update badges in the sidebar that jump straight to the BTW panel), and a live **Subagents & Background Tasks countdown** drawer.
- **Compact mobile topbar & unified Remote Settings**: Mobile merges context and **Quota / Usage / Projects** into a compact drawer (source filters, input/cache/output breakdown, daily/weekly/monthly trends, and persistent per-project totals including archived chats); the bottom-right sidebar entry opens unified **Remote Settings** (appearance, synced composer shortcuts, send-key & per-device display overrides, plus synced auto-compaction and Safe Auto-Accept switches).

### 4. ⚡ Composer Shortcuts & Prompt Optimization

<p align="center">
  <img src="../assets/composer-preview.png" alt="Composer shortcuts, optimization and next-step suggestions" width="96%">
</p>

- **Ready-to-use templates**: Includes 14 built-in commands + 10 popular templates, customizable in **`⚙️` → `⚡ Chat & Efficiency`**.
- **Insert vs ⚡Send**: **`Insert`** places text in the composer so you can attach logs; **`⚡Send`** submits right away (draft protection automatically prevents accidental sends when text is present; **`⌘/Ctrl + click`** inverts).
- **One-click polish & next-step suggestions**: Click **Optimize** (`↩ Undo` supported) to clarify rough prompts, or press **`Tab` / `→`** (`↑/↓` to cycle) to accept context-aware follow-up suggestions.

### 5. 📊 Anti-Freeze Compaction, Quota Telemetry & High-Risk Guard

<p align="center">
  <img src="../assets/quota-preview.png" alt="Top context ring, quota capsules and bottom status bar" width="84%">
</p>

- **Compact early before chats freeze**: Warns ahead of long-context slowdowns with a one-click **`⚡ /compact`** action and default idle auto-compaction (toggle anytime in **`⚙️` → `⚡ Chat & Efficiency`**).
- **Quotas & telemetry at a glance**: Shows context usage, **Gemini 4 & Claude / GPT** 5-hour and weekly quota reset timers (automatically falling back to weekly quota when the 5-hour window is disabled, with new models grouped into their shared pools), live output speed, and estimated API cost by default, with **Token Stats / By Project / API Cost** views inside the Usage panel (summarizing active, archived, and historical chats per project with range/source filters and expandable details) — or switch to a minimal layout in **`⚙️` → `🌐 Language & Appearance`** (configure plans in **`⚙️` → `📊 Plan & Subscription`**).
- **Strict safety boundaries**: Destructive commands (such as recursive delete, forced git reset, sudo, or modifying/deleting password vault items) are highlighted with red warning frames and blocked until you confirm; **even with Safe Auto-Accept enabled, high-risk commands, interactive question cards, and permission prompts are never clicked automatically**.

### 6. 🧰 Handy Desktop Tools & One-Click Upgrade

<p align="center">
  <img src="../assets/shortcuts-preview.png" alt="Cmd+1..9 instant switcher and floating navigator" width="58%">
</p>

| Tool | Shortcut / Location | What It Saves You |
| :--- | :--- | :--- |
| **Instant chat switch** | `⌘1`–`⌘9` / `⌘⇧[` / `⌘⇧]` / `⌃Tab` | Hold `⌘` for badges and jump across your top 9 chats |
| **Auto folding** | **`⚙️` → `⚡ Chat & Efficiency`** | Enables **long message & code block folding** for older replies (latest stays open), synced with mobile |
| **Floating message navigator** | Right edge of chat | Jump to top, bottom, or previous/next turn in one click |
| **Inline document editing** | Preview sidebar `Edit` + `⌘S` | Edit Markdown specs or source files directly and refresh cleanly |
| **File link right-click context menu** | Right-click file/folder links in chat | Preview full decoded local path, grouped into **Reveal in Finder / Open with Default App** and **Copy File (paste directly into messaging apps) / Copy File Path** (includes `path:line` when line numbers are present) |
| **Project groups & chat folders (dual toggles)** | Desktop sidebar / Mobile drawer / **`⚙️` → `🌐 Language & Appearance` → `Desktop Feature Toggles`** | Both default OFF for a clean out-of-the-box UI (existing non-empty folders auto-preserved on upgrade) and sync across desktop & mobile: **Project Groups** fold projects by category; **Chat Folders** bookmark cross-project chats in a dedicated mobile tab, both backed by anti-wipe dual local backups |
| **Unified settings & themes** | Top-right **`⚙️`** | Centralized controls with 5 built-in themes synced to mobile |

- **Zero-restart updates**: When GitHub has a new release, **`⚙️`** lights up a red dot — click **Update Now** (or run `ag-context-meter update`) to apply live (`git clone` installs only).

---

## 1-Minute Install (macOS)

Compatible with **macOS / Windows** + **Google Antigravity (`2.32.x–2.41+`)** and **Node.js `22.4.0+`** (Dock alerts are macOS-only).

```bash
git clone https://github.com/iamvicliu/antigravity-suite.git ~/.local/share/antigravity-suite
cd ~/.local/share/antigravity-suite
./scripts/setup-macos-cdp.sh
```

Add `~/.local/bin` to your shell `PATH` if needed and verify:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
ag-context-meter status
```

> If `📱 Remote` and `⚙️` do not appear right away, **press `⌘Q` to quit and reopen Antigravity once** (or run `ag-context-meter restart`).

---

## Daily Commands & Uninstall

> **Quick note**: `stop` unloads enhancements **only for the current session**; `auto-off` stops automatic loading on future launches.

| Command | Purpose |
| :--- | :--- |
| `ag-context-meter status` | Check active components and verify the official app is untouched |
| `ag-context-meter remote` | Show pairing URLs, QR code, and tunnel status in terminal |
| `ag-context-meter update` | Pull latest updates and hot-reload without restarting |
| `ag-context-meter stop` | Temporarily unload enhancements for this session |
| `ag-context-meter auto-off` / `auto-on` | Disable or re-enable automatic loading on launch |
| `ag-context-meter restart` | Safely relaunch Antigravity with enhancements attached |

**Complete uninstall (2 steps, official app stays intact)**:

```bash
# Step 1: Disable auto-loading and remove suite files
~/.local/bin/ag-context-meter auto-off 2>/dev/null || true
rm -f ~/Library/LaunchAgents/com.$(id -un).ag-live-helper.plist ~/Library/Logs/antigravity-hans.log
rm -rf ~/Applications/"Antigravity 增强启动器.app" ~/.local/bin/ag-context-meter ~/.local/share/antigravity-suite ~/.local/share/antigravity-context-viewer
```
*(The launcher name `Antigravity 增强启动器.app` is preserved verbatim so deletion works cleanly if created.)*

```bash
# Step 2 (Optional): Clear local caches, preferences, and AntigravityDockOverlay.app
rm -rf ~/Library/Application\ Support/AntigravityContextMeter ~/.config/antigravity-context-meter
```

---

## Security Principles

- **Untouched official app**: Enhancements mount strictly in memory at runtime without altering official binaries or Apple code signatures, guarded by automated compliance tests.
- **Channel controls & rotating passcode**: Every remote request validates a 48-character random passcode (rotatable anytime in **`⚙️` → `📱 Remote`**); disabled channels refuse connections, browser tabs isolate state independently, and custom tunnel tokens stay strictly local.
- **Local settings & strict directory boundaries**: Preferences and translation caches stay on your Mac (when auto-translation is enabled, only English Thinking/title snippets are sent to Google Translate; disable it for zero external requests). Remote access is strictly read-only for file previews (confined to registered workspaces and session artifact folders, with new-project browsing confined to `$HOME`), while inline editing is desktop-sidebar only; system directories and sensitive folders (`.ssh`, `.gnupg`, `1Password`, `Antigravity.app`) are always blocked.

---

## Advanced & Developer Notes

<details>
<summary>⚙️ Optional installer flags, full CLI commands, and developer utilities</summary>

- **Installer flags**: `./scripts/setup-macos-cdp.sh --no-auto` (skip LaunchAgent; use `ag-context-meter install-launcher` for a standalone `~/Applications` launcher); `--no-remote` (disable remote server).
- **Additional CLI commands**: `live [--no-remote]`, `open` / `launch [--force]`, `check`, `status --json`, `remote --tunnel on|off --reset-token --json`, `install-launcher`, `upstreams`.
- **Developer utilities**: **`>_ CLI`** launcher (`agy`) with optional proxy settings in **`⚙️` → `🧰 Terminal & Network`**.
- **Windows / Linux**: On Windows, run `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.local\share\antigravity-suite\scripts\setup-windows-cdp.ps1"` for one-click windowless launch (`--remote-debugging-port=0`) + optional logon watcher (`-NoAuto` to skip, `-Uninstall` to restore). On Linux, launch Antigravity with `--remote-debugging-port=0`, then run `node cli.js live` (`node cli.js dispose` to unload).

</details>

<details>
<summary>🔧 Technical details, high-risk rules & Cloudflare custom domains</summary>

- **Compaction & quota mechanics**: Context ring calibrates to the `512K` compaction budget, while composer alerts highlight at `240K / 328K` or cache drops with idle `/compact` support.
- **Remote rendering & tunnels**: Supports safe GFM Markdown (`#L109` anchors, `Preview / Source / Refresh`), clickable `<agent-embed>` artifact links that open in the isolated HTML/SVG sandbox drawer (with theme sync and host-proxied Tailwind inlining for mobile networks), HTTP Range audio/video streaming, 3-tier `Orchestrator` model picker (`Extra High` reasoning), unified desktop-style 5-button floating chat navigator (top / prev / next / bottom / toggle thoughts), bottom auto-collapse for empty projects (excluding archived conversations), and multi-folder project management. For self-hosted Cloudflare tunnels or reverse-proxied external custom domains, enable tokenless External Hosted mode (requires no built-in `cloudflared` or tunnel token) or map **Public Hostname** to `http://127.0.0.1:18765` (if QR lands on `*.cloudflareaccess.com` or `/#/NoAuth`, switch back to the no-login Quick Tunnel).
- **High-risk interception list**: Flags `rm -rf`, `git reset --hard`, `git clean -f`, `git push`, `sudo`, `kill -9`, `DROP/DELETE`, and `op item delete/edit/create`.
- **External lock wait-queue & auto-resume (optional)**: Disabled by default until configured; when `lockWaitQueue` (or `AG_LOCK_WAITQ_ENABLED=1`, `AG_LOCKS_DIR`, `AG_WAITQ_DIR`) is set, the remote host watches `.lock` releases, enforces global FIFO and idle-session gates, auto-resumes queued conversations, and surfaces a topbar Queue drawer with push alerts.
- **Tests**: Run `npm run test:suite` to verify all unit, UI, privacy, and Google compliance gates.

</details>

### Credits & License

Thanks to core contributors **[@hubo1989](https://github.com/hubo1989)** (QR pairing, 4-channel remote gating, Cloudflare tunnel integration, settings unification & `v2.32+` compatibility) and **[@Shens](https://github.com/Shens)** (remote UX & performance, multi-project lossless history, queued messages, interactive approvals, macOS daemon & Node manager compatibility).

This is an independent open-source community enhancement suite and is not affiliated with Google or the official Antigravity team. For upstream acknowledgements and troubleshooting details, see **[Simplified Chinese README](../README.md)**. Released under the [MIT License](../LICENSE).
