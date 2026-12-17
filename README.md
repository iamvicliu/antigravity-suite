# Antigravity Suite

**简体中文** · [English](docs/README.en.md) · [日本語](docs/README.ja.md) · [한국어](docs/README.ko.md) · [Español](docs/README.es.md)

> **让 macOS / Windows 版 Google Antigravity 更顺手：全中文界面、切屏不漏提醒、手机极速遥控与点选卡片、长对话防卡死。**
> **纯运行时加载，绝不修改官方安装包与系统签名，不影响官方升级，随时一键关闭或还原。**

<p align="center">
  <img src="assets/mac-preview.png" alt="Antigravity Suite macOS 桌面端真实全景效果" width="100%">
</p>
<p align="center"><sub>图注：全中文界面、左侧快捷切对话、顶部状态与额度看板、底部快捷提示词与右下悬浮导航</sub></p>

快速直达：[一、核心功能](#一核心功能) · [二、1 分钟安装](#二1-分钟安装二选一) · [三、日常开关与卸载](#三日常开关与卸载) · [四、安全保障](#四为什么可以放心装) · [五、常见问题](#五常见问题) · [进阶与开发者说明](#进阶配置与开发者说明)

---

## 一、核心功能

### 1. 🇨🇳 全中文界面 & 思考自动中译

- 菜单、设置弹窗、报错和权限提示自动变中文；AI 的英文思考过程与系统生成的英文对话标题会自动翻译并缓存在本地，**不消耗模型额度**。
- 中文模式下默认开启「**自动将英文对话标题转为中文并保存**」（可在 **`⚙️` → `🌐 语言与外观`** 随时开关），自动将系统生成的英文摘要标题保存为官方对话标题，使桌面顶栏、全局搜索与手机远程端统一显示中文；你自己手动重命名过的标题（包括英文标题）绝不会被覆盖或机翻改写，双端完全一致。
- 正在展开阅读思考时不会被新消息强行收起。
- 想切回英文：点右上角 **`⚙️`** → **`🌐 语言与外观`** → 选 **`English · 英文原版`**，立刻生效。

### 2. 🔔 macOS Dock 未读与状态提醒

> **切出去看网页、回消息时，不用反复切回软件猜 AI 跑完了没——瞄一眼桌面底部 Dock 图标就知道全部状态。**

<p align="center">
  <img src="assets/dock-preview.jpg" alt="macOS Dock 未读角标与底部状态提示真机效果" width="86%">
</p>
<p align="center"><sub>图注：右上角蓝/红未读数字 + 底部磨砂状态提示条（平滑跟随 Dock 悬停放大）</sub></p>

| 当前状态 | 右上角角标 | 底部状态提示 | 一眼看懂 |
| :--- | :--- | :--- | :--- |
| AI 正在生成、无新未读 | — | 🔵 `生成中` | 后台继续跑，不用守在窗口前 |
| 有已完成的新回复 | 🔵 蓝底未读数 | 🔵 `新回复` | 同步侧边栏未读，多窗口自动去重 |
| 有操作或卡片等你确认 | 🔴 红底待办数 | 🔴 `待审批` | 提醒需人工放行（混合时显示 `3新·2批`） |
| 命中高危命令等你确认 | 🔴 红底告警数 | 🚨 `高危待批` | 最高优先级常驻，处理后才消失 |

- **切回自动消点、审批不漏**：回到窗口自动清掉蓝色未读，红色待确认会留到你处理完；偏爱极简风可在 **`⚙️` → `🌐 语言与外观`** 切为「**仅显示角标**」。
- **独立稳定授权（需 macOS 13.0+）**：采用独立签名小程序承载提醒，重启或升级官方软件也不掉权限；首次在 **`⚙️` → `🌐 语言与外观`** 点 **「前往开启权限」**，在系统设置「辅助功能」勾选 **`AntigravityDockOverlay`**，点 **「测试提醒」** 可当场预览 5 秒（遇到列表未出现或更新后失效见下方常见问题）。
- **程序坞一键增强启动器（零改包）**：可在 **`⚙️` → `🌐 语言与外观`** → **「macOS 程序坞增强启动器」** 一键生成带紫色闪电角标的 `Antigravity 增强启动器.app` 并固定到原版图标旁（支持一键刷新图标、在访达定位，以及移出程序坞并同步删除应用；也可通过终端 `ag-context-meter install-launcher` 创建）。点击即可按当前状态自动带调试端口启动、弹窗重启开启增强，或热重启刷新插件。

### 3. 📱 手机 / 电脑极速远程控制（比官方快得多）

> **离开电脑也能随时看进度、发消息、点卡片确认；同 Wi-Fi 秒连，出门自动切加密外网。**

<p align="center">
  <img src="assets/mobile-preview.jpg" alt="手机扫码打开后的远程控制界面" width="88%">
</p>

- **扫码即用，像原生 App 一样顺手**：点电脑右上角 **`📱 远程`** 扫码，在 Safari 点「分享」→「添加到主屏幕」即可全屏使用，支持右滑切对话、一键复制回复与代码块、`+` 发图传文件，以及系统锁屏通知和桌面未读红点（可隐藏消息正文防窥）。
- **多对话秒切不转圈**：同 Wi-Fi 局域网毫秒级直连，出门自动优选最快加密通道；切对话顺滑秒开且不打断电脑后台任务，翻几百轮长历史也不卡。
- **手机直接点选问答与权限卡片**：AI 弹出单选/多选/自定义问答卡或权限确认卡时，常规卡片默认收起为不挡正文的紧凑提示条（点击展开作答，折叠保留草稿与进度；高危审批默认展开且可手动收起），手机端直接点选提交；**就算电脑正停在别的对话里，手机切到后台等待中的对话也能看到卡片并安全确认**。
- **工作区、项目与独立对话管理**：支持按项目分组排序（空项目与近 48 小时无互动的项目默认自动折叠收纳）、新建或编辑多目录项目、在「独立对话」直接新建对话、定时自动化任务自动显示友好名称并兼容云端对话；手机重开自动回到上次查看的对话，不会跟着电脑焦点跳走。
- **文件/音视频预览与消息编辑撤回**：直接预览文档、代码、网页并**流式播放音频与视频**（支持拖动进度条）；支持切换模型与思考深度、**对已发消息原地编辑重发与撤回**（默认仅撤回对话并保留本地代码改动，取消勾选需二次确认回滚文件）、思考过程按开关折叠且点击「译文」按钮才按需中译（共享桌面本地缓存，支持原文/译文切换；无正文纯思考轮次保持可见折叠卡片并在终端异常空正文时显示提示条与一键「补出正文」按钮）及管理排队消息；平板或另一台电脑打开自动切换宽屏工作台（支持左右边栏固定/抽屉切换，默认 `Enter` 换行、`Cmd/Ctrl + Enter` 发送，可在设置内调整）。
- **快捷追问、全文搜索与任务追踪**：每条对话行尾 `⋯` 菜单（手机长按）支持重命名、置顶、标未读/已读、复制对话 ID、归档恢复与二次确认删除；支持按项目过滤的跨项目全文检索（`Cmd/Ctrl + K`）、输入框 `/` 与 `@` 补全、**选中助手回复一键「引用追问」**、**BTW 副问题**（`/btw`，侧边栏实时展示 BTW 待确认/运行中/异常/新进展提醒并可点击直达面板）及**子代理与后台任务实时倒计时**抽屉。
- **手机顶栏用量与远程独立设置**：手机顶栏将上下文与「配额 / 用量 / 项目」合并为紧凑抽屉（可按来源与时间段查看输入/缓存/输出构成、趋势及含已归档在内的按项目累计消耗）；左侧边栏右下角内置**远程统一设置**（集中管理深浅外观、快捷提示词同步、发送键与每台设备独立字号/显示项，以及自动压缩与安全操作自动确认联动开关）。

### 4. ⚡ 快捷提示词与一键优化

<p align="center">
  <img src="assets/composer-preview.png" alt="输入框快捷提示词、下一句推荐与一键优化特写" width="96%">
</p>

- **常用模板点一下就用**：内置 14 个常用指令 + 10 条热门模板，可在 **`⚙️` → `⚡ 对话与效率`** 自由增删改。
- **区分「填入」与「⚡直发」**：「填入」只放进输入框，方便你继续贴报错或截图；「⚡直发」一点就发。输入框里已有草稿时自动只填入防误发，按 **`⌘/Ctrl + 点击`** 可临时切换。
- **一键优化 & 下一句推荐**：点输入框旁 **优化**，自动帮你把口语想法改得更清晰（带 **`↩ 撤回`**）；AI 回复完且输入框为空时，右侧会给出 2～4 句应景短句（按 **`Tab` / `→`** 填入、**`↑/↓`** 切换）。

### 5. 📊 防对话卡死、额度看板与高危拦停

<p align="center">
  <img src="assets/quota-preview.png" alt="顶部上下文圆环、额度看板与底部状态条特写" width="84%">
</p>

- **提前瘦身防卡死**：官方快装满才压缩，聊太长容易卡顿好几分钟。底部状态条会在变慢前亮灯预警并提供 **「⚡ 一键压缩」**，空闲时也会自动帮你整理减负（可在 **`⚙️` → `⚡ 对话与效率`** 开关）。
- **额度与速度一目了然**：顶部实时显示记忆余量、**Gemini 4 与 Claude / GPT** 的短期（5 小时）与每周剩余额度及恢复倒计时（当短期 5 小时限额关闭时自动回退展示周额度，新模型自动归入对应共享额度池）、实时输出速度和参考费用；用量面板支持 **Token 统计 / 按项目 / API 参考金额** 切换（自动按项目汇总含已归档与历史对话的 Token 消耗，支持时间范围、来源过滤及点击展开对话明细）；喜欢清爽界面可在 **`⚙️` → `🌐 语言与外观`** 一键切极简模式，套餐与币种在 **`⚙️` → `📊 套餐与订阅`** 设置。
- **高危操作红框拦停**：彻底删除文件、强制回退代码、系统管理员权限、修改或删除密码库条目等高危操作会强制亮红框拦停；**即使开启了「自动确认安全操作」，高危命令、问答选择卡片和权限确认框依然必须由你亲手点击**，绝不误放行。

### 6. 🧰 桌面顺手小工具 & 一键升级

<p align="center">
  <img src="assets/shortcuts-preview.png" alt="⌘1～⌘9 对话秒切与悬浮消息导航特写" width="58%">
</p>

| 工具 | 怎么用 | 帮你省什么事 |
| :--- | :--- | :--- |
| **对话秒切** | `⌘1`～`⌘9` / `⌘⇧[` / `⌘⇧]` / `⌃Tab` | 长按 `⌘` 显示序号，一秒跳到左侧前 9 个对话 |
| **长消息与代码块折叠** | **`⚙️` → `⚡ 对话与效率`** | 超长代码块与历史长回复自动折叠（最新回复保持展开），双端同步 |
| **悬浮消息导航** | 对话区右侧悬浮条 | 一键回顶部、到底部或跳到上一轮 / 下一轮 |
| **文档原地改保存** | 右侧预览栏 `编辑` + `⌘S` | 看 `.md` 方案或代码时直接修改保存，点 **`完成`** 立刻刷新 |
| **右键文件快捷菜单** | 右键聊天区文件/文件夹链接 | 顶部直接显示完整中文路径（不乱码），按功能分组提供「在 Finder（访达）中显示 / 用系统默认软件打开」与「复制文件（可直接粘贴发微信/飞书）/ 复制文件路径（带行号自动附含行号路径）」 |
| **项目分组管理与对话文件夹（双开关）** | 桌面端左侧栏 / 远程抽屉 / **`⚙️` → `🌐 语言与外观` → `桌面功能显示开关`** | 两项均默认关闭按需开启（已有非空文件夹的老用户自动保留开启），可单开或全开且双端实时同步：`项目分组` 按业务/主体归组折叠项目（远程端同步按分组折叠展示），`对话文件夹` 跨项目收藏重点对话（远程独立「文件夹」分页），均内置防误清空与本地双备份 |
| **统一设置与配色** | 右上角 **`⚙️`** | 所有开关集中管理，内置 5 套主题配色，深浅外观自动联动手机端 |

- **自动查新版，免重启一键升级**：有更新时右上角 **`⚙️`** 亮小红点，点一下 **「立即更新」**（或终端运行 `ag-context-meter update`）原地生效，不用重开软件（需通过 `git clone` 安装且无本地未提交改动）。

---

## 二、1 分钟安装（二选一）

适用于 **macOS / Windows + Google Antigravity（兼容 `2.32.x ～ 2.41+`）**（注：macOS Dock 未读角标为 macOS 专属）。

### 方式 1：复制一句话发给你的 AI 助手（最省心）

把下面这段话直接发给 Antigravity / Claude Code / Codex，它会自动检查环境并替你装好：

```text
请帮我安装并配置 https://github.com/iamvicliu/antigravity-suite 这套 Antigravity 增强套件。
请自动识别当前系统（macOS 或 Windows），并严格按照仓库 README.md 中折叠的「AI Agent 自动安装执行规范」完成环境检查、克隆安装与开启随客户端自启。
完成后检查各项状态并向我汇报，同时简单告诉我日常怎么开关和卸载。
```

<details>
<summary>📋 展开查看：AI Agent 自动安装执行规范（人类用户无需阅读）</summary>

请先判断当前操作系统（macOS / Windows），再按对应分支顺序执行，并用通俗中文汇报结果：

#### macOS 分支
1. **只读预检**：检查 `node -v >= v22.4.0`；探测 Antigravity 调试端口（`~/Library/Application Support/Antigravity/DevToolsActivePort` 或 `lsof -nP -a -c Antigravity -iTCP -sTCP:LISTEN`），如未开启（`2.33.0+` 默认关闭）则提醒用户装完执行 `ag-context-meter restart` 或 `⌘Q` 重开。
2. **下载仓库**：
   ```bash
   git clone https://github.com/iamvicliu/antigravity-suite.git ~/.local/share/antigravity-suite
   cd ~/.local/share/antigravity-suite
   ```
3. **运行安装脚本**（纯运行时加载，绝不改写官方软件；可选 `--no-auto` 不写入开机自启，`--no-remote` 关闭远程端口）：
   ```bash
   ./scripts/setup-macos-cdp.sh
   ```
4. **验收状态**：运行 `~/.local/bin/ag-context-meter status` 确认各项生效，并提示用户将 `~/.local/bin` 加入 `~/.zshrc` 的 `PATH`。

#### Windows 分支
1. **只读预检**：检查 `git` 与 `node -v >= v22.4.0`（若未装 Node.js，内置无黑框启动器会自动借用 Antigravity 自带 Electron 运行时兜底）。
2. **下载仓库**：
   ```powershell
   git clone https://github.com/iamvicliu/antigravity-suite.git "$env:USERPROFILE\.local\share\antigravity-suite"
   ```
3. **运行 Windows 一步到位安装脚本**（自动备份并把桌面/开始菜单/任务栏的 Antigravity 快捷方式切换为无黑框合并启动，保留原版图标，使用 `--remote-debugging-port=0` 动态空闲端口防止官方自动更新重启时抢端口；默认同时注册登录自启后台守望 `AntigravitySuiteWatch`，无管理员权限时自动降级到当前用户 Startup 目录；可选 `-NoAuto` / `-NoRemote`）：
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.local\share\antigravity-suite\scripts\setup-windows-cdp.ps1"
   ```
4. **验收状态**（不要强杀当前 Antigravity 窗口）：运行 `node "$env:USERPROFILE\.local\share\antigravity-suite\cli.js" check` 与 `node "$env:USERPROFILE\.local\share\antigravity-suite\scripts\windows-launcher.js" watch-status` 汇报结果；若当前窗口未带调试端口，提醒用户**彻底退出后直接点桌面或开始菜单原图标重开**即可一步到位生效。

</details>

### 方式 2：终端手动安装（macOS / Windows）

#### macOS 手动 3 步安装

前置环境：已安装 **Node.js `22.4.0+`**（没装可运行 `brew install node@22`，常见 Node 版本管理器均兼容）。

**第 1 步：下载并安装**

```bash
git clone https://github.com/iamvicliu/antigravity-suite.git ~/.local/share/antigravity-suite
cd ~/.local/share/antigravity-suite
./scripts/setup-macos-cdp.sh
```

**第 2 步：让终端认识 `ag-context-meter` 命令**

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
```

**第 3 步：确认生效**

```bash
ag-context-meter status
```

看到 **「中文汉化：✅ 已生效」** 且右上角出现 **`📱 远程`** 和 **`⚙️`** 就装好了。如果界面暂时没变，**按 `⌘Q` 彻底退出再重开一次 Antigravity**（或运行 `ag-context-meter restart`）即可。

<details>
<summary>🪟 展开查看：Windows 手动 2 步安装与一键卸载（无黑框一步到位）</summary>

前置环境：建议安装 **Node.js `22.4.0+`**（未安装时无黑框启动器也会自动借用 Antigravity 内置运行时兜底）。

**第 1 步：在 PowerShell 下载并配置一步到位启动**

```powershell
git clone https://github.com/iamvicliu/antigravity-suite.git "$env:USERPROFILE\.local\share\antigravity-suite"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.local\share\antigravity-suite\scripts\setup-windows-cdp.ps1"
```

- 脚本会自动备份并切换桌面 / 开始菜单 / 任务栏的 Antigravity 快捷方式（保留原图标），以后**直接点原图标即可自动带 `--remote-debugging-port=0` 启动并热加载，全程无黑框**。
- 同时会注册登录自启轻量守望（官方自动升级重启后自动恢复加载），无管理员权限时自动降级到用户 Startup 目录；不想开后台守望可追加 `-NoAuto`，不想开远程端口可追加 `-NoRemote`。

**第 2 步：彻底退出后点原图标重开即可生效**

新开终端可直接运行 `ag-context-meter status` / `auto-off` / `auto-on` / `watch-status` / `update`。

**Windows 一键还原与卸载：**

```powershell
# 第 1 步：还原快捷方式、关闭后台守望并移除安装目录
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.local\share\antigravity-suite\scripts\setup-windows-cdp.ps1" -Uninstall
Remove-Item -Recurse -Force "$env:USERPROFILE\.local\share\antigravity-suite"

# 第 2 步（可选）：同时清空本机缓存与个人设置
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\AntigravityContextMeter"
```

</details>

---

## 三、日常开关与卸载

> **记住区别**：`stop` = **只关这一次**（下次打开自动恢复）；`auto-off` = **关闭自动开启**（以后打开软件不再加载）。

| 常用命令 | 作用 |
| :--- | :--- |
| `ag-context-meter status` | 查看各项功能状态，以及官方软件未改动校验 |
| `ag-context-meter remote` | 在终端查看手机扫码链接和二维码 |
| `ag-context-meter update` | 拉取最新版并免重启刷新当前窗口 |
| `ag-context-meter stop` | **临时关闭这一次**：立刻还原原版英文界面 |
| `ag-context-meter auto-off` / `auto-on` | 关闭或恢复「打开 Antigravity 自动加载」 |
| `ag-context-meter restart` | 重启 Antigravity 并加载增强 |

### 怎么彻底卸载？（2 步清干净，不影响官方软件）

#### macOS 卸载

```bash
# 第 1 步：关闭自动加载并移除本工具文件
~/.local/bin/ag-context-meter auto-off 2>/dev/null || true
rm -f ~/Library/LaunchAgents/com.$(id -un).ag-live-helper.plist ~/Library/Logs/antigravity-hans.log
rm -rf ~/Applications/"Antigravity 增强启动器.app" ~/.local/bin/ag-context-meter ~/.local/share/antigravity-suite ~/.local/share/antigravity-context-viewer
```

```bash
# 第 2 步（可选）：同时清空本地缓存、个人设置与 Dock 独立小程序（AntigravityDockOverlay.app）
rm -rf ~/Library/Application\ Support/AntigravityContextMeter ~/.config/antigravity-context-meter
```

*(如曾开启 Dock 提醒，顺手在系统设置「隐私与安全性 → 辅助功能」里取消勾选 `AntigravityDockOverlay` 即可。)*

#### Windows 卸载

```powershell
# 第 1 步：一键还原桌面/开始菜单/任务栏快捷方式、关闭后台守望并删除安装目录
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.local\share\antigravity-suite\scripts\setup-windows-cdp.ps1" -Uninstall
Remove-Item -Recurse -Force "$env:USERPROFILE\.local\share\antigravity-suite"

# 第 2 步（可选）：同时清空本地缓存与个人设置
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\AntigravityContextMeter"
```

---

## 四、为什么可以放心装？

1. **绝不改写官方软件**：仅在运行时加载界面增强，不修改官方安装包与苹果签名，并内置自动化合规校验测试确保始终只读运行。
2. **远程高强度口令 + 通道可控**：所有远程访问均校验随机配对口令，可在 **`⚙️` → `📱 远程设置`** 一键重设（旧链接立刻作废）；不需要远程时可随时关掉外网通道或直接禁用远程服务，多个浏览器标签页互不串草稿。
3. **本地配置隔离与严格目录边界**：个人设置与翻译缓存均保存在本机（开启自动中译时，仅将待翻译的英文思考/标题片段发往 Google 翻译接口，关闭即可零外发）；远程端仅支持只读文件预览（严格限定在已登记项目目录与会话产物目录内，新建项目浏览目录限定在 `$HOME` 内），文件原地编辑仅限桌面端侧边栏，全程拦截系统目录及 `.ssh`、`.gnupg`、`1Password`、`Antigravity.app` 等敏感路径。

---

## 五、常见问题

| 遇到的情况 | 先做什么 |
| :--- | :--- |
| **装完右上角没出现 `📱 远程` 和 `⚙️`** | 按 `⌘Q` 彻底退出再重开一次软件（或跑 `ag-context-meter restart`）；若仍未出现，运行 `ag-context-meter status` 查看原因。 |
| **Dock 图标没出现未读或审批提醒** | 确认系统为 `macOS 13.0+`；在 **`⚙️` → `🌐 语言与外观`** 点 **「前往开启权限」**，在「辅助功能」勾选 **`AntigravityDockOverlay`**；若列表没自动出现，点设置卡下方 **「在访达中定位」** 直接拖入列表（或 **「复制程序路径」** 后按 `⌘⇧G` 粘贴）；若更新后已有开关但不生效，先选中点左下角 `-` 移除再重拖（缺编译工具时终端跑 `xcode-select --install`）；点 **「测试提醒」** 可当场预览。 |
| **终端提示找不到 `ag-context-meter`** | 运行 `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc`。 |
| **手机扫码打不开页面** | 打开 **`⚙️` → `📱 远程设置`** 确认对应通道已勾选；确认在同 Wi-Fi 或已开外网通道；必要时检查系统防火墙放行 `18765` 端口。 |

---

## 进阶配置与开发者说明

<details>
<summary>⚙️ 展开查看：可选安装参数、完整命令表与开发者快捷工具</summary>

- **安装脚本可选参数**：`./scripts/setup-macos-cdp.sh --no-auto`（不写入开机自启，可配合 `ag-context-meter install-launcher` 在 `~/Applications` 生成独立启动器图标）；`--no-remote`（默认关闭远程服务端口）。
- **更多实用命令**：
  - `ag-context-meter live`（立即热加载到当前已打开窗口，支持 `--no-remote`）
  - `ag-context-meter open` / `launch`（同 `restart`，加 `--force` 强制重启）
  - `ag-context-meter check`（快速健康自检） / `ag-context-meter status --json`（输出 JSON 状态）
  - `ag-context-meter remote --tunnel on|off --reset-token --json`（命令行开关外网隧道或重置口令）
  - `ag-context-meter install-launcher`（生成独立的 `Antigravity 增强启动器.app`）
  - `ag-context-meter upstreams`（与 [`scripts/upstreams.json`](scripts/upstreams.json) 比对上游参考仓库）
- **开发者快捷工具**：
  - **一键开终端与代理设置**：点击右上角 `>_ CLI` 自动识别常用 macOS 终端打开 `agy`，并在 **`⚙️` → `🧰 终端与网络`** 配置命令行与更新检查使用的本地代理地址。
- **Windows / Linux 说明**：Windows 推荐使用 [`scripts/setup-windows-cdp.ps1`](scripts/setup-windows-cdp.ps1) 配置无黑框一步到位启动器与可选后台守望（采用 `--remote-debugging-port=0` 动态端口，避免自动升级重启时抢端口）；Linux（或 Windows 手动调试）用户安装 Node.js `22.4.0+` 并以 `--remote-debugging-port=0` 启动 Antigravity 后，在仓库目录运行 `node cli.js live` 加载、运行 `node cli.js dispose` 卸载。

</details>

<details>
<summary>🔧 展开查看：技术机制、高危命令清单与自建固定域名排错</summary>

- **记忆容量与自动瘦身机制**：顶部圆环按官方 `512K` 自动压缩线计算；底部状态条实时跟踪缓存命中率与输出速率（`tok/s`），在 `240K / 328K` 高水位或缓存失效时预警并触发 `/compact`（默认开启，可随时关闭）。
- **远程通道与自建固定域名（Cloudflare / Tailscale / 外部托管）**：默认启用免登录临时隧道，并支持 Tailscale 加密私网（自动托管 HTTPS 消除浏览器不安全横幅）。使用自有域名或外部反向代理时，可开启**无 Token 外部自托管模式**（无需内置 `cloudflared` 或隧道 Token），或在 Cloudflare Zero Trust Tunnels 的 **Public Hostname** 绑定子域名指向 `http://127.0.0.1:18765`（若扫码停在 `*.cloudflareaccess.com` 或 `/#/NoAuth`，说明误填成了 Access 登录地址，切回「免登录临时隧道」即可）。自定义 Token 仅本地限权保存，接口永不回显。
- **远程文档预览与安全隔离**：支持完整安全 GFM Markdown 渲染（含 `#L109` 行号定位、`<agent-embed>` 本地交互网页产物直达链接与「预览 / 源码 / 刷新」切换）、无同源权限的 HTML/SVG 隔离沙盒预览（自动跟随明暗主题并由宿主机按需内联官方 Tailwind 依赖以兼容移动网络）及 HTTP Range 音视频流式播放；模型选择器支持常规 2 级与 `Orchestrator` 3 级推理强度选择；右侧配备与桌面端统一的 5 键悬浮导航栏（顶部 / 上一轮 / 下一轮 / 底部 / 展开与收起思考），按项目浏览时自动将不含归档对话的空项目折叠收纳至列表底部（手动排序时保留全量顺序），并支持多目录项目新建与编辑（最少保留 1 个有效目录，不提供删除项目以防误损）。
- **高危命令拦截完整规则**：默认红框拦停 `rm -rf`、`git reset --hard`、`git clean -f`、`git push`、`sudo`、`kill -9`、`DROP/DELETE`、`op item delete/edit/create` 等破坏性操作。
- **外部锁等待队列与自动续跑（可选）**：未配置时默认静默关闭；配置 `lockWaitQueue`（或 `AG_LOCK_WAITQ_ENABLED=1`、`AG_LOCKS_DIR`、`AG_WAITQ_DIR`）后，远程服务会监听 `.lock` 锁文件释放，按全局 FIFO 与会话空闲闸门自动唤醒排队对话并在顶栏展示「排队」抽屉与推送通知。
- **自动化测试与提速规则**：运行 `npm run test:suite` 可执行全套单元测试与 Google 合规门禁测试；仓库同时附带 [`docs/fast-io-AGENTS.md`](docs/fast-io-AGENTS.md) 提速规则可按需参考。

</details>

### 核心协作者与上游致谢

- **核心协作者**：感谢 **[@hubo1989](https://github.com/hubo1989)**（深度打磨扫码配对、远程通道控制、设置整合与 `v2.32+` 兼容）和 **[@Shens](https://github.com/Shens)**（深度打磨远程交互性能、多项目全历史滚动、排队消息审批、Mac 自启守护与非 Homebrew Node 兼容）。

| 参考项目 | 作者 / 贡献者 | 参考与吸收内容 |
| :--- | :--- | :--- |
| **[elviscjn-cjn/antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer)** | [@elviscjn-cjn](https://github.com/elviscjn-cjn)、[@Jia131313](https://github.com/Jia131313)、[@Azreal2021](https://github.com/Azreal2021)、[@MoiraToki](https://github.com/MoiraToki)、[@nocoo](https://github.com/nocoo) | 基础框架、顶部上下文圆环看板、Token 与热力图统计、费用估算与双周期配额 |
| **[akelabs/antigravity-pulse](https://github.com/akelabs/antigravity-pulse)** | [@akelabs](https://github.com/akelabs) | 输入框底部状态条：输出速率、缓存命中与窗口倒计时 |
| **[n2ns/antigravity-panel](https://github.com/n2ns/antigravity-panel)** | [@n2ns](https://github.com/n2ns) | 模型额度监控、安全自动确认与缓存体积监控思路 |
| **[yiheng8023/antigravity-chinese](https://github.com/yiheng8023/antigravity-chinese)** | [@yiheng8023](https://github.com/yiheng8023) | 适配 `2.32+ ～ 2.39+` 的中文词条、防误译保护与动态翻译规则 |
| **[wycocoyu/agy-context-dashboard](https://github.com/wycocoyu/agy-context-dashboard)** | [@wycocoyu](https://github.com/wycocoyu) | 轻量状态栏排布与存活进程凭证校验思路 |
| **[oil-oil/agy-fast-io](https://github.com/oil-oil/agy-fast-io)** | [@oil-oil](https://github.com/oil-oil) | 桌面端 Fast IO 提速规则规范 |

---

本项目为独立开源社区增强套件，与 Google 及 Antigravity 官方无任何关联。基于 [MIT License](LICENSE) 开源，所有参考或引入的第三方组件均完整保留其原始版权与开源协议。
