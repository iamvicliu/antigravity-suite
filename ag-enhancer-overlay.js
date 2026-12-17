// Antigravity 界面增强挂件（窗口内配额双胶囊 + 输入框快捷胶囊栏）
// 严格免改盘设计，通过 CDP 运行时注入，可随时通过 dispose() 无痕卸载。
(function () {
  'use strict';

  try {
    if (globalThis.__AGEnhancer && typeof globalThis.__AGEnhancer.dispose === 'function') {
      globalThis.__AGEnhancer.dispose();
    }
  } catch {}

  const METER_HOST_ID = 'ag-context-meter';
  const REMOTE_BADGE_ID = 'badge-remote';
  const REMOTE_POPOVER_ID = 'ag-remote-popover';
  const QUOTA_STYLE_ID = 'ag-enhancer-quota-style';
  const QUOTA_BADGE_ID = 'badge-quota';
  const QUOTA_POPOVER_ID = 'ag-quota-popover';
  const DOC_STYLE_ID = 'ag-enhancer-doc-style';
  const QUICK_BAR_ID = 'ag-quick-capsule-bar';
  const CHAT_NAV_ID = 'ag-chat-nav-float';
  const TRANSCRIPT_SEARCH_MODAL_ID = 'ag-transcript-search-modal';
  const NATIVE_SEARCH_PANEL_ID = 'ag-native-search-panel';
  const INLINE_EDIT_BOX_ID = 'ag-inline-edit-box';
  const FILE_EDITOR_CONTROLS_ID = 'ag-file-editor-controls';
  const FILE_EDITOR_WRAP_ID = 'ag-inline-file-editor-wrap';
  const FILE_CTX_MENU_ID = 'ag-file-link-context-menu';
  const FILE_CTX_TOAST_ID = 'ag-file-ctx-toast';
  const NEXT_STEP_GHOST_ID = 'ag-next-step-ghost';
  const NEXT_STEP_TOOLTIP_ID = 'ag-next-step-tooltip';
  const QUICK_BAR_TOOLTIP_ID = 'ag-quickbar-tooltip';
  const TURN_FOOTER_TOOLTIP_ID = 'ag-turn-footer-tooltip';
  const QUICK_RIGHT_SLOT_ID = 'ag-qcap-right-slot';
  const PROMPT_OPT_WRAP_ID = 'ag-prompt-opt-wrap';
  const PROMPT_OPT_BTN_ID = 'ag-prompt-opt-btn';
  const PROMPT_OPT_UNDO_ID = 'ag-prompt-undo-btn';
  const CLOUDFLARE_TUNNEL_DASHBOARD_URL = 'https://one.dash.cloudflare.com/?to=/:account/networks/tunnels';
  const PROMPT_OPT_SPARKLE_SVG = '<svg class="ag-opt-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.3a2 2 0 0 0 1.2 1.2L20.4 11.4l-5.3 1.9a2 2 0 0 0-1.2 1.2L12 19.8l-1.9-5.3a2 2 0 0 0-1.2-1.2L3.6 11.4l5.3-1.9a2 2 0 0 0 1.2-1.2Z"></path><path d="M19 3v3"></path><path d="M20.5 4.5h-3"></path></svg>';
  const PROMPT_OPT_UNDO_SVG = '<svg class="ag-opt-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"></path><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"></path></svg>';
  const CHECKBOX_CHECKED_SVG = '<svg class="ag-rp-icon ag-rp-ok" viewBox="0 0 24 24" width="15" height="15" fill="none" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4.5" fill="var(--ag-accent-bg, rgba(167, 139, 250, 0.14))" stroke="var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))" stroke-width="2"></rect><polyline points="8.5 12.2 11.2 14.9 15.8 9.4" stroke="var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"></polyline></svg>';
  const CHECKBOX_UNCHECKED_SVG = '<svg class="ag-rp-icon ag-rp-off" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4.5"></rect></svg>';
  const LOCK_SHIELD_SVG = '<svg class="ag-rp-icon" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
  const makeNavSvg = (paths) => '<svg class="ag-nav-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  const CHAT_NAV_ICONS = {
    top: makeNavSvg('<path d="m17 11-5-5-5 5"></path><path d="m17 18-5-5-5 5"></path>'),
    prev: makeNavSvg('<path d="m18 15-6-6-6 6"></path>'),
    next: makeNavSvg('<path d="m6 9 6 6 6-6"></path>'),
    bottom: makeNavSvg('<path d="m7 6 5 5 5-5"></path><path d="m7 13 5 5 5-5"></path>'),
    think: makeNavSvg('<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"></path><path d="M9 18h6"></path><path d="M10 22h4"></path>')
  };

  let disposed = false;
  let remotePopoverOpen = false;
  let remotePollTimer = null;
  let lastRemoteFetchAt = 0;
  const REMOTE_SELECTED_CHANNEL_STORAGE_KEY = 'ag-remote-selected-channel-v1';
  const loadSavedRemoteChannelKey = () => {
    try {
      const k = typeof localStorage !== 'undefined'
        ? String(localStorage.getItem(REMOTE_SELECTED_CHANNEL_STORAGE_KEY) || '').trim()
        : '';
      return (k === 'lan' || k === 'tailscale' || k === 'bonjour' || k === 'tunnel') ? k : '';
    } catch {
      return '';
    }
  };
  const saveSelectedRemoteChannelKey = (key) => {
    try {
      if (typeof localStorage === 'undefined') return;
      const k = String(key || '').trim();
      if (k === 'lan' || k === 'tailscale' || k === 'bonjour' || k === 'tunnel') {
        localStorage.setItem(REMOTE_SELECTED_CHANNEL_STORAGE_KEY, k);
      } else {
        localStorage.removeItem(REMOTE_SELECTED_CHANNEL_STORAGE_KEY);
      }
    } catch {}
  };
  let remotePairState = { loading: false, loadingLite: false, pendingFullRefresh: false, pendingResetToken: false, tunnelBusy: false, tunnelPendingAction: '', error: '', data: null, copiedAt: 0, selectedChannelKey: loadSavedRemoteChannelKey(), tunnelConfigOpen: false, tunnelPollTimer: null, draftHost: null, draftToken: '' };
  let fileEditorState = {
    active: false,
    fileUri: '',
    filePath: '',
    dirty: false,
    saving: false,
    loading: false,
    savedOnce: false,
    statusText: ''
  };
  let activeEditorWrapEl = null;
  let quotaState = {
    loading: false,
    lastFetchedAt: 0,
    error: '',
    gemini: null,
    claude: null,
    subGroups: [],
    promptCredits: null,
    flowCredits: null,
    activeModelText: '',
    activePoolKey: 'gemini'
  };
  let popoverOpen = false;
  let toastTimer = null;
  let autoAcceptEnabled = false;
  let ghostSuggestEnabled = true;
  let autoCompactEnabled = true;
  let longFoldEnabled = true;
  let transcriptSearchEnabled = true;
  let inlineMessageEditEnabled = true;
  let turnFooterStatsEnabled = false;
  let showApiReferenceCostPref = true;
  let autoPersistZhTitleEnabled = true;
  let newChatModelPolicyPref = 'preset';
  let newChatDefaultModelPref = null;
  let lastDesktopConvModel = null;
  try {
    const rawLastConv = typeof localStorage !== 'undefined' ? localStorage.getItem('ag_suite_last_conv_model') : '';
    if (rawLastConv) {
      const parsedLast = JSON.parse(rawLastConv);
      if (parsedLast && typeof parsedLast === 'object') lastDesktopConvModel = parsedLast;
    }
  } catch {}
  const newChatAutoApplyState = {
    lastRouteKey: '',
    visitSeq: 0,
    activeVisitKey: '',
    startedAt: 0,
    settled: false,
    userManualPick: false,
    applying: false,
    lastHostSyncAt: 0
  };
  const foldUserStateMap = new WeakMap();
  const foldNaturalHeightMap = new WeakMap();
  let quickBuiltinAutoSendEnabled = false;
  let quickAutoSendInFlight = false;
  let quickAutoSendLockUntil = 0;
  let quickAutoSendLockTimer = null;
  let uiLang = 'zh';
  let dockBadgeEnabled = true;
  let dockBadgeAutoClear = true;
  const DEFAULT_FEATURE_FLAGS = {
    showTopbarTokens: true,
    showTopbarCli: true,
    showTopbarQuota: true,
    showTopbarRemote: true,
    showQuickBar: true,
    showChatNav: true,
    showProjectGroups: false,
    showSidebarFolders: false
  };
  let featureFlags = { ...DEFAULT_FEATURE_FLAGS };
  let sidebarFoldersExplicitPref = (() => {
    try { return typeof localStorage !== 'undefined' && localStorage.getItem('ag_suite_sidebar_folders_explicit') === '1'; } catch { return false; }
  })();

  const BUILTIN_QUICK_POOL = [
    {
      id: 'compact',
      group: 'daily',
      label: '/compact 压缩',
      labelEn: '/compact',
      slash: 'compact',
      text: '/compact',
      supportsAutoSend: true,
      rec: '★必开',
      recEn: '★Must',
      tag: '防卡死',
      tagEn: 'Anti-Stall',
      role: '触发官方本地压缩，将冗长历史浓缩为高密度摘要。',
      roleEn: 'Triggers native compaction to summarize long conversation history.',
      scene: '上下文超过 150K~240K、响应变慢，或切换下一阶段任务前。',
      sceneEn: 'When context exceeds 150K-240K, slows down, or before switching sub-tasks.',
      title: '压缩上下文（执行官方 /compact 命令），防止超 240K~300K 缓存过期卡死',
      titleEn: 'Compact context via native /compact command',
      defaultEnabled: true
    },
    {
      id: 'plan',
      group: 'daily',
      label: '/plan 规划',
      labelEn: '/plan',
      slash: 'plan',
      text: '/plan ',
      rec: '★推荐',
      recEn: '★Rec',
      tag: '先谋后动',
      tagEn: 'Plan First',
      role: '切换规划模式，强制先读代码并给出方案，确认后再动手改文件。',
      roleEn: 'Enter planning mode to inspect code and propose a plan before editing.',
      scene: '涉及多文件改造、架构调整，想先审阅思路再让 AI 动手时。',
      sceneEn: 'Multi-file changes or architectural edits where you want to approve a plan first.',
      title: '进入或切换规划模式，先出方案再动手改代码',
      titleEn: 'Enter plan mode via /plan',
      defaultEnabled: true
    },
    {
      id: 'grill-me',
      group: 'daily',
      label: '/grill-me 追问对齐',
      labelEn: '/grill-me',
      slash: 'grill-me',
      text: '/grill-me ',
      rec: '★推荐',
      recEn: '★Rec',
      tag: '需求澄清',
      tagEn: 'Clarify',
      role: '让 AI 像面试官一样连环追问，逐项确认模糊需求与边界条件。',
      roleEn: 'Have the AI interview you relentlessly to clarify requirements and edge cases.',
      scene: '只有一个大概想法、细节还没想透，怕 AI 自作主张乱写时。',
      sceneEn: 'When your idea is still rough and you want alignment before execution.',
      title: '让 AI 像面试一样主动追问，把模糊需求与边界全部对齐',
      titleEn: 'Interview me to align on requirements and plan',
      defaultEnabled: false
    },
    {
      id: 'btw',
      group: 'daily',
      label: '/btw 插话提问',
      labelEn: '/btw',
      slash: 'btw',
      text: '/btw ',
      rec: '',
      recEn: '',
      tag: '旁路问答',
      tagEn: 'Side Q',
      role: '开启轻量旁路问答，不打断当前主线进度也不污染主上下文。',
      roleEn: 'Ask a quick side question without interrupting the main conversation flow.',
      scene: '主线正在跑任务，你想顺手确认某条语法、报错或无关知识点。',
      sceneEn: 'Quickly checking syntax or concepts without derailing the main task.',
      title: '不打断主线上下文，临时快速旁路提问',
      titleEn: 'Ask a quick side question without interrupting main chat',
      defaultEnabled: false
    },
    {
      id: 'learn',
      group: 'daily',
      label: '/learn 提炼经验',
      labelEn: '/learn',
      slash: 'learn',
      text: '/learn ',
      rec: '',
      recEn: '',
      tag: '规则沉淀',
      tagEn: 'Learn',
      role: '复盘本轮对话中你的纠正或成功路径，沉淀为可复用的规则或 Skill。',
      roleEn: 'Reflect on corrections or setups from this turn into reusable rules or skills.',
      scene: '费了多轮才教会 AI 某件事，希望它下次永远直接做对时。',
      sceneEn: 'After correcting the agent or solving a tricky setup to persist the workflow.',
      title: '复盘本轮纠偏与踩坑，沉淀为长期规则或 Skill',
      titleEn: 'Capture lessons learned as reusable skills or rules',
      defaultEnabled: false
    },
    {
      id: 'goal',
      group: 'heavy',
      label: '/goal 持续到底',
      labelEn: '/goal',
      slash: 'goal',
      text: '/goal ',
      rec: '★推荐',
      recEn: '★Rec',
      tag: '长程死磕',
      tagEn: 'Long Run',
      role: '开启长程目标循环模式，反复校验执行直到目标彻底达成。',
      roleEn: 'Run relentlessly toward the specified goal until every criterion is verified.',
      scene: '全量测试修完所有报错、批量机械重构、夜间挂机跑完长任务。',
      sceneEn: 'Fixing all failing tests, large refactors, or unattended long-horizon runs.',
      title: '启动长程自主目标模式，持续推进直到目标彻底完成',
      titleEn: 'Run until the specified goal is completely finished',
      defaultEnabled: false
    },
    {
      id: 'boost',
      group: 'heavy',
      label: '/boost 深度攻坚',
      labelEn: '/boost',
      slash: 'boost',
      text: '/boost ',
      rec: '★推荐',
      recEn: '★Rec',
      tag: '单点深研',
      tagEn: 'Deep Dive',
      role: '调用 Boost 多智能体编排器，深度推理并从多视角严格校验。',
      roleEn: 'Invoke the Boost multi-agent orchestrator for deep thinking and strict verification.',
      scene: '棘手疑难 Bug 反复修不好、复杂算法或需要严密论证的核心工程。',
      sceneEn: 'Hard bugs, intricate algorithms, or research/code needing rigorous verification.',
      title: '调用 Boost 多模型深度推理与严格验证编排',
      titleEn: 'Invoke Boost multi-agent orchestrator for complex tasks',
      defaultEnabled: false
    },
    {
      id: 'swarm',
      group: 'heavy',
      label: '/swarm 蜂群并发',
      labelEn: '/swarm',
      slash: 'swarm',
      text: '/swarm ',
      rec: '',
      recEn: '',
      tag: '横向分包',
      tagEn: 'Parallel',
      role: '主 Agent 当协调者，在共享消息板上同时派多名工人+复核员并行分工。',
      roleEn: 'Spawn parallel workers collaborating through a shared message board.',
      scene: '可拆成多个互不冲突的子任务并行提速（改多文件/交叉审查，极耗额度）。',
      sceneEn: 'Independent subtasks that can run simultaneously or need peer verification (quota heavy).',
      title: '调度多个子 Agent 并发协作拆分复杂任务',
      titleEn: 'Spawn parallel agents collaborating on one task',
      defaultEnabled: false
    },
    {
      id: 'teamwork',
      group: 'heavy',
      label: '/teamwork 团队协作',
      labelEn: '/teamwork',
      slash: 'teamwork',
      text: '/teamwork ',
      rec: '',
      recEn: '',
      tag: '军团流水',
      tagEn: 'Pipeline',
      role: '拉起探查→拆解→求解→批判审校→修补 5 阶段专业 Agent 团队接管项目。',
      roleEn: 'Invoke an autonomous 5-phase team pipeline to tackle large projects end-to-end.',
      scene: '超大型工程重构或从零搭建完整大项目，希望团队全自动一条龙交付。',
      sceneEn: 'Large projects or greenfield builds best handled by a full autonomous team.',
      title: '调动自治 Agent 团队接管大型复杂项目',
      titleEn: 'Invoke autonomous agent team for large projects',
      defaultEnabled: false
    },
    {
      id: 'browser',
      group: 'heavy',
      label: '/browser 浏览器',
      labelEn: '/browser',
      slash: 'browser',
      text: '/browser ',
      rec: '',
      recEn: '',
      tag: '网页实操',
      tagEn: 'Web UI',
      role: '派遣内置浏览器子 Agent 访问网页、点击填表并截取视觉状态。',
      roleEn: 'Launch the browser subagent to navigate, click, fill forms, and inspect UI.',
      scene: '验证 localhost 前端页面表现、检查 UI 错位或跑通网页端交互流程。',
      sceneEn: 'Testing localhost web apps, verifying rendered UI, or interactive web flows.',
      title: '唤醒浏览器子 Agent 执行网页操作与核验',
      titleEn: 'Invoke browser agent for web tasks',
      defaultEnabled: false
    },
    {
      id: 'schedule',
      group: 'heavy',
      label: '/schedule 定时任务',
      labelEn: '/schedule',
      slash: 'schedule',
      text: '/schedule ',
      rec: '',
      recEn: '',
      tag: '定时巡检',
      tagEn: 'Schedule',
      role: '创建后台定时巡检或一次性倒计时提醒任务，到点自动唤醒。',
      roleEn: 'Schedule a recurring background check or a one-time timer reminder.',
      scene: '每 N 分钟巡检构建/服务状态，或约定稍后自动触发某项检查。',
      sceneEn: 'Periodic monitoring, polling builds, or setting a delayed reminder.',
      title: '创建定时轮询或一次性定时提醒任务',
      titleEn: 'Schedule a recurring check or one-shot timer',
      defaultEnabled: false
    },
    {
      id: 'reload',
      group: 'tools',
      label: '重载规则',
      labelEn: 'Reload Rules',
      slash: '',
      text: '重新读取 AGENTS',
      supportsAutoSend: true,
      rec: '★默认',
      recEn: '★Default',
      tag: '恢复约束',
      tagEn: 'Rules',
      role: '一键填入「重新读取 AGENTS」，让 AI 立刻重新加载全局行为规则。',
      roleEn: 'Insert "Reload AGENTS" so the agent immediately re-reads ~/.codex/AGENTS.md.',
      scene: '刚改完 AGENTS.md 配置文件，或长对话后觉得 AI 忘了约定规矩时。',
      sceneEn: 'Right after editing AGENTS.md or when guidelines start drifting in long chats.',
      title: '让 AI 重新读取 ~/.codex/AGENTS.md 行为规则',
      titleEn: 'Fill reload AGENTS prompt',
      defaultEnabled: true
    },
    {
      id: 'copyid',
      group: 'tools',
      label: '复制会话 ID',
      labelEn: 'Copy ID',
      slash: '',
      text: '',
      builtinAction: 'copyid',
      rec: '★默认',
      recEn: '★Default',
      tag: '快速取值',
      tagEn: 'Copy ID',
      role: '一键复制当前对话窗口的唯一会话编号（ID）。',
      roleEn: 'Extract and copy the current conversation ID to the clipboard.',
      scene: '需要在终端定位当前会话日志，或在另一扇窗口中引用本会话时。',
      sceneEn: 'Checking session transcript logs or referencing this conversation elsewhere.',
      title: '一键复制当前对话窗口的会话 ID',
      titleEn: 'Copy current conversation ID',
      defaultEnabled: true
    },
    {
      id: 'export',
      group: 'tools',
      label: '导出 Markdown',
      labelEn: 'Export MD',
      slash: '',
      text: '',
      builtinAction: 'export',
      rec: '★默认',
      recEn: '★Default',
      tag: '对话归档',
      tagEn: 'Archive',
      role: '将当前完整对话导出为 Markdown 保存到 ~/Downloads 并复制。',
      roleEn: 'Export the full conversation as Markdown to ~/Downloads and copy it.',
      scene: '重要问题排查过程归档留存、发给他人复盘或跨工具交接上下文。',
      sceneEn: 'Archiving troubleshooting records, sharing logs, or migrating context.',
      title: '将完整对话导出为 Markdown 保存到 ~/Downloads 并复制',
      titleEn: 'Export conversation to Markdown in ~/Downloads and copy',
      defaultEnabled: true
    }
  ];
  const DEFAULT_QUICK_POOL_STATE = Object.fromEntries(
    BUILTIN_QUICK_POOL.map((item) => [item.id, Boolean(item.defaultEnabled)])
  );
  let quickPoolState = { ...DEFAULT_QUICK_POOL_STATE };
  let customQuickPrompts = null;

  function sanitizeQuickPoolState(raw, fallbackState = DEFAULT_QUICK_POOL_STATE) {
    const out = { ...DEFAULT_QUICK_POOL_STATE, ...(fallbackState && typeof fallbackState === 'object' ? fallbackState : {}) };
    if (raw && typeof raw === 'object') {
      for (const item of BUILTIN_QUICK_POOL) {
        if (typeof raw[item.id] === 'boolean') {
          out[item.id] = raw[item.id];
        }
      }
    }
    return out;
  }

  function isLegacyDefaultPromptItem(item) {
    if (!item || typeof item !== 'object') return false;
    const id = String(item.id || '').trim();
    if (id !== 'compact' && id !== 'plan' && id !== 'reload') return false;
    const poolDef = BUILTIN_QUICK_POOL.find((p) => p.id === id);
    return Boolean(
      poolDef &&
      String(item.text || '').trim() === String(poolDef.text || '').trim() &&
      String(item.label || '').trim() === String(poolDef.label || '').trim()
    );
  }

  function sanitizeQuickPromptsList(raw) {
    if (!Array.isArray(raw)) return null;
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item || typeof item !== 'object') continue;
      const label = String(item.label ?? '').trim();
      const text = String(item.text ?? '');
      if (!label || !text.trim()) continue;
      if (isLegacyDefaultPromptItem(item)) continue;
      const rawId = String(item.id || '').trim();
      const id = rawId && /^[a-zA-Z0-9_-]{1,32}$/.test(rawId) ? rawId : `custom-${i}`;
      out.push({
        id,
        label: label.slice(0, 40),
        text: text.slice(0, 2000),
        title: String(item.title || '').trim().slice(0, 120),
        autoSend: Boolean(item.autoSend)
      });
      if (out.length >= 20) break;
    }
    return out;
  }

  const autoClickedButtons = new WeakMap();

  function tr(zhText, enText) {
    return uiLang === 'en' ? enText : zhText;
  }

  function syncSuitePrefsFromStorage(detail = null) {
    try {
      if (detail && typeof detail.autoAccept === 'boolean') {
        autoAcceptEnabled = detail.autoAccept;
      } else if (typeof localStorage !== 'undefined') {
        autoAcceptEnabled = localStorage.getItem('ag_suite_auto_accept') === 'true';
      }
    } catch {}
    try {
      if (detail && typeof detail.ghostSuggest === 'boolean') {
        ghostSuggestEnabled = detail.ghostSuggest;
      } else if (typeof localStorage !== 'undefined') {
        const rawGhost = localStorage.getItem('ag_suite_ghost_suggest');
        if (rawGhost === 'true' || rawGhost === 'false') {
          ghostSuggestEnabled = rawGhost === 'true';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.autoCompact === 'boolean') {
        autoCompactEnabled = detail.autoCompact;
      } else if (typeof localStorage !== 'undefined') {
        const rawCompact = localStorage.getItem('ag_suite_auto_compact');
        if (rawCompact === 'true' || rawCompact === 'false') {
          autoCompactEnabled = rawCompact !== 'false';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.longFold === 'boolean') {
        longFoldEnabled = detail.longFold;
      } else if (typeof localStorage !== 'undefined') {
        const rawFold = localStorage.getItem('ag_suite_long_fold');
        if (rawFold === 'true' || rawFold === 'false') {
          longFoldEnabled = rawFold !== 'false';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.transcriptSearch === 'boolean') {
        transcriptSearchEnabled = detail.transcriptSearch;
      } else if (typeof localStorage !== 'undefined') {
        const rawSearch = localStorage.getItem('ag_suite_transcript_search');
        if (rawSearch === 'true' || rawSearch === 'false') {
          transcriptSearchEnabled = rawSearch !== 'false';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.inlineMessageEdit === 'boolean') {
        inlineMessageEditEnabled = detail.inlineMessageEdit;
      } else if (typeof localStorage !== 'undefined') {
        const rawInlineEdit = localStorage.getItem('ag_suite_inline_message_edit');
        if (rawInlineEdit === 'true' || rawInlineEdit === 'false') {
          inlineMessageEditEnabled = rawInlineEdit !== 'false';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.turnFooterStats === 'boolean') {
        turnFooterStatsEnabled = detail.turnFooterStats;
      } else if (typeof localStorage !== 'undefined') {
        const rawTurnFooter = localStorage.getItem('ag_suite_turn_footer_stats');
        if (rawTurnFooter === 'true' || rawTurnFooter === 'false') {
          turnFooterStatsEnabled = rawTurnFooter === 'true';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.showApiReferenceCost === 'boolean') {
        showApiReferenceCostPref = detail.showApiReferenceCost;
      } else if (typeof localStorage !== 'undefined') {
        const rawRefCost = localStorage.getItem('ag_suite_show_api_ref_cost');
        if (rawRefCost === 'true' || rawRefCost === 'false') {
          showApiReferenceCostPref = rawRefCost !== 'false';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.autoPersistZhTitle === 'boolean') {
        autoPersistZhTitleEnabled = detail.autoPersistZhTitle;
      } else if (typeof localStorage !== 'undefined') {
        const rawAutoPersistZhTitle = localStorage.getItem('ag_suite_auto_persist_zh_title');
        if (rawAutoPersistZhTitle === 'true' || rawAutoPersistZhTitle === 'false') {
          autoPersistZhTitleEnabled = rawAutoPersistZhTitle !== 'false';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.newChatModelPolicy === 'string') {
        newChatModelPolicyPref = normalizeNewChatModelPolicy(detail.newChatModelPolicy);
      } else if (typeof localStorage !== 'undefined') {
        const rawPolicy = localStorage.getItem('ag_suite_new_chat_model_policy');
        if (rawPolicy) {
          newChatModelPolicyPref = normalizeNewChatModelPolicy(rawPolicy);
        }
      }
    } catch {}
    try {
      if (detail && Object.prototype.hasOwnProperty.call(detail, 'newChatDefaultModel')) {
        newChatDefaultModelPref = sanitizeNewChatDefaultModel(detail.newChatDefaultModel);
      } else if (typeof localStorage !== 'undefined') {
        const rawDefModel = localStorage.getItem('ag_suite_new_chat_default_model');
        if (rawDefModel) {
          try {
            newChatDefaultModelPref = sanitizeNewChatDefaultModel(JSON.parse(rawDefModel));
          } catch {
            newChatDefaultModelPref = null;
          }
        } else {
          newChatDefaultModelPref = null;
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.quickBuiltinAutoSend === 'boolean') {
        quickBuiltinAutoSendEnabled = detail.quickBuiltinAutoSend;
      } else if (typeof localStorage !== 'undefined') {
        const rawQuickSend = localStorage.getItem('ag_suite_quick_builtin_autosend');
        if (rawQuickSend === 'true' || rawQuickSend === 'false') {
          quickBuiltinAutoSendEnabled = rawQuickSend === 'true';
        }
      }
    } catch {}
    try {
      if (detail && typeof detail.dockBadgeEnabled === 'boolean') {
        dockBadgeEnabled = detail.dockBadgeEnabled;
      } else if (typeof localStorage !== 'undefined') {
        const rawDockEnabled = localStorage.getItem('ag_suite_dock_badge_enabled');
        dockBadgeEnabled = rawDockEnabled !== 'false';
      }
    } catch {}
    try {
      if (detail && typeof detail.dockBadgeAutoClear === 'boolean') {
        dockBadgeAutoClear = detail.dockBadgeAutoClear;
      } else if (typeof localStorage !== 'undefined') {
        const rawDockAutoClear = localStorage.getItem('ag_suite_dock_badge_autoclear');
        dockBadgeAutoClear = rawDockAutoClear !== 'false';
      }
    } catch {}
    try {
      if (detail && typeof detail.sidebarFoldersExplicit === 'boolean') {
        sidebarFoldersExplicitPref = detail.sidebarFoldersExplicit;
      }
      if (detail && detail.featureFlags && typeof detail.featureFlags === 'object') {
        for (const k of Object.keys(DEFAULT_FEATURE_FLAGS)) {
          if (typeof detail.featureFlags[k] === 'boolean') {
            featureFlags[k] = detail.featureFlags[k];
          }
        }
      } else if (typeof localStorage !== 'undefined') {
        const rawFeat = localStorage.getItem('ag_suite_feature_flags');
        if (rawFeat) {
          const parsedFeat = JSON.parse(rawFeat);
          if (parsedFeat && typeof parsedFeat === 'object') {
            for (const k of Object.keys(DEFAULT_FEATURE_FLAGS)) {
              if (typeof parsedFeat[k] === 'boolean') {
                featureFlags[k] = parsedFeat[k];
              }
            }
          }
        }
      }
    } catch {}
    try {
      let rawLang = '';
      if (detail && typeof detail === 'object') {
        rawLang = String(detail.hansCode || detail.capsuleLang || detail.locale || '').trim();
      }
      if (!rawLang && typeof document !== 'undefined' && document.documentElement?.getAttribute) {
        rawLang = String(
          document.documentElement.getAttribute('data-ag-hans-lang')
          || document.documentElement.getAttribute('data-ag-suite-locale')
          || ''
        ).trim();
      }
      if (!rawLang && typeof localStorage !== 'undefined') {
        rawLang = String(
          localStorage.getItem('ag_suite_locale')
          || localStorage.getItem('antigravityHansLang')
          || ''
        ).trim();
      }
      uiLang = (rawLang && !/^(?:zh|cn)/i.test(rawLang)) ? 'en' : 'zh';
    } catch {
      uiLang = 'zh';
    }
    try {
      let hasExplicitPool = false;
      if (detail && detail.quickPool && typeof detail.quickPool === 'object') {
        quickPoolState = sanitizeQuickPoolState(detail.quickPool);
        hasExplicitPool = true;
      } else if (typeof localStorage !== 'undefined') {
        const rawPool = localStorage.getItem('ag_suite_quick_pool');
        if (rawPool) {
          quickPoolState = sanitizeQuickPoolState(JSON.parse(rawPool));
          hasExplicitPool = true;
        }
      }
      if (!hasExplicitPool) {
        const flagSrc = (detail && detail.featureFlags && typeof detail.featureFlags === 'object')
          ? detail.featureFlags
          : (typeof localStorage !== 'undefined' && localStorage.getItem('ag_suite_feature_flags')
              ? JSON.parse(localStorage.getItem('ag_suite_feature_flags'))
              : null);
        if (flagSrc && typeof flagSrc === 'object') {
          if (typeof flagSrc.showQuickCopyId === 'boolean') quickPoolState.copyid = flagSrc.showQuickCopyId;
          if (typeof flagSrc.showQuickExport === 'boolean') quickPoolState.export = flagSrc.showQuickExport;
        }
      }
    } catch {}
    try {
      if (detail && 'quickPrompts' in detail) {
        if (detail.quickPrompts === null) {
          customQuickPrompts = null;
        } else {
          if (Array.isArray(detail.quickPrompts) && !detail.quickPool) {
            for (const item of detail.quickPrompts) {
              if (isLegacyDefaultPromptItem(item) && item.enabled === false) {
                quickPoolState[item.id] = false;
              }
            }
          }
          customQuickPrompts = sanitizeQuickPromptsList(detail.quickPrompts);
        }
      } else if (typeof localStorage !== 'undefined') {
        const rawQp = localStorage.getItem('ag_suite_quick_prompts');
        if (rawQp) {
          const parsedArr = JSON.parse(rawQp);
          if (Array.isArray(parsedArr) && !localStorage.getItem('ag_suite_quick_pool')) {
            for (const item of parsedArr) {
              if (isLegacyDefaultPromptItem(item) && item.enabled === false) {
                quickPoolState[item.id] = false;
              }
            }
          }
          customQuickPrompts = sanitizeQuickPromptsList(parsedArr);
        } else {
          customQuickPrompts = null;
        }
      }
    } catch {}
  }
  syncSuitePrefsFromStorage();
  let latestBrainStats = null;
  let nextStepState = {
    candidates: [],
    index: 0,
    replySig: '',
    dismissedSig: '',
    visible: false
  };
  let promptOptState = {
    loading: false,
    abortCtrl: null,
    userCancelled: false,
    backupText: '',
    optimizedText: '',
    undoHintActive: false,
    canUndo: false,
    lastError: null,
    cacheModel: {
      primary: '',
      fallback: '',
      candidates: [],
      fetchedAt: 0
    }
  };
  let isComposerComposing = false;
  let lastUserSubmitAt = 0;
  let autoCompactState = {
    lastSessionId: '',
    armedForSession: false,
    inFlightMap: new Map(),
    idleSince: 0,
    lastFiredMap: new Map()
  };
  const AUTO_COMPACT_MAP_LIMIT = 64;
  const AUTO_COMPACT_IN_FLIGHT_MAX_MS = 180000;

  function trimAutoCompactMap(map, limit = AUTO_COMPACT_MAP_LIMIT) {
    while (map.size > limit) {
      const firstKey = map.keys().next().value;
      if (firstKey === undefined) break;
      map.delete(firstKey);
    }
  }

  function scoreOptimizeModelCandidate(entry, isDefaultOverride = false) {
    const mid = String(entry?.modelId || '').toLowerCase();
    const label = String(entry?.label || '').toLowerCase();
    const model = String(entry?.model || '').toLowerCase();
    const text = `${mid} ${label} ${model}`;
    const remaining = entry?.remainingFraction;
    const exhaustedPenalty = (typeof remaining === 'number' && Number.isFinite(remaining) && remaining <= 0) ? 200 : 0;

    let baseScore = 50;
    if (text.includes('orchestrator')) {
      baseScore = 90;
    } else if (text.includes('flash')) {
      if (text.includes('low')) baseScore = 10;
      else if (text.includes('medium')) baseScore = 15;
      else if (text.includes('high') || text.includes('xhigh')) baseScore = 24;
      else baseScore = 18;
    } else if (text.includes('sonnet') && text.includes('low')) {
      baseScore = 20;
    } else if (/\b(?:haiku|mini|lite)\b|gpt[-_]oss/i.test(text)) {
      baseScore = 22;
    } else if (/\blow\b|\(low\)|-low\b|_low\b/.test(text)) {
      baseScore = 26;
    } else if (/\bmedium\b|\(medium\)|-medium\b|_medium\b/.test(text)) {
      baseScore = 36;
    } else if (/\bxhigh\b|\(xhigh\)|-xhigh\b|_xhigh\b/.test(text)) {
      baseScore = 72;
    } else if (/\bhigh\b|\(high\)|-high\b|_high\b/.test(text)) {
      baseScore = 62;
    } else if (isDefaultOverride) {
      baseScore = 44;
    }

    return baseScore + exhaustedPenalty;
  }

  function detectOptimizeModelFamily(entry) {
    const text = `${entry?.modelId || ''} ${entry?.label || ''} ${entry?.model || ''}`.toLowerCase();
    if (text.includes('orchestrator')) return 'orchestrator';
    if (text.includes('claude') || text.includes('sonnet') || text.includes('opus') || text.includes('haiku')) return 'claude';
    if (text.includes('gpt') || text.includes('openai')) return 'openai';
    if (text.includes('flash')) return 'gemini-flash';
    if (text.includes('gemini')) return 'gemini';
    return 'other';
  }

  function buildOptimizeModelCandidates(cfgData) {
    if (!cfgData || typeof cfgData !== 'object') return [];
    const configs = Array.isArray(cfgData.clientModelConfigs) ? cfgData.clientModelConfigs : [];
    const primaryOverride = String(cfgData.defaultOverrideModelConfig?.modelOrAlias?.model || '').trim();
    const byModel = new Map();

    configs.forEach((c, idx) => {
      const model = String(c?.modelOrAlias?.model || '').trim();
      if (!model || byModel.has(model)) return;
      const item = {
        model,
        modelId: String(c?.modelId || '').trim(),
        label: String(c?.label || c?.modelId || model).trim(),
        remainingFraction: typeof c?.quotaInfo?.remainingFraction === 'number' ? c.quotaInfo.remainingFraction : null,
        isDefaultOverride: model === primaryOverride,
        idx
      };
      item.score = scoreOptimizeModelCandidate(item, item.isDefaultOverride);
      item.family = detectOptimizeModelFamily(item);
      byModel.set(model, item);
    });

    if (primaryOverride && !byModel.has(primaryOverride)) {
      const item = {
        model: primaryOverride,
        modelId: '',
        label: primaryOverride,
        remainingFraction: null,
        isDefaultOverride: true,
        idx: configs.length
      };
      item.score = scoreOptimizeModelCandidate(item, true);
      item.family = detectOptimizeModelFamily(item);
      byModel.set(primaryOverride, item);
    }

    const sorted = Array.from(byModel.values()).sort((a, b) => (a.score - b.score) || (a.idx - b.idx));
    if (sorted.length <= 4) {
      return sorted.map(({ model, modelId, label, family, score }) => ({ model, modelId, label, family, score }));
    }

    const picked = [];
    const pickedModels = new Set();
    const pushItem = (item) => {
      if (!item || pickedModels.has(item.model)) return;
      pickedModels.add(item.model);
      picked.push(item);
    };

    // 1. 优先选择评分最优的轻量快速模型
    pushItem(sorted[0]);
    // 2. 第二候选优先挑选跨模型族的轻量备选（防止单一族限流/不可用）
    const crossFamily = sorted.find((it) => !pickedModels.has(it.model) && it.family !== sorted[0].family && it.score < 200);
    if (crossFamily) pushItem(crossFamily);
    // 3. 加入同族或次优快速备选
    for (const it of sorted) {
      if (picked.length >= 3) break;
      pushItem(it);
    }
    // 4. 若默认覆盖模型尚未进入前 3，作为兜底纳入第 4 候选；否则顺延补足至 4 个
    if (primaryOverride && !pickedModels.has(primaryOverride) && byModel.has(primaryOverride)) {
      pushItem(byModel.get(primaryOverride));
    }
    for (const it of sorted) {
      if (picked.length >= 4) break;
      pushItem(it);
    }
    return picked.map(({ model, modelId, label, family, score }) => ({ model, modelId, label, family, score }));
  }

  function cacheDefaultModelFromConfigData(cfgData) {
    const candidates = buildOptimizeModelCandidates(cfgData);
    if (!candidates.length) return;
    const primary = candidates[0]?.model || '';
    const fallback = candidates.find((c) => c.model !== primary)?.model || '';
    promptOptState.cacheModel = {
      primary,
      fallback,
      candidates,
      fetchedAt: Date.now()
    };
  }

  function safeRemove(node) {
    try {
      if (node && typeof node.remove === 'function') node.remove();
    } catch {}
  }

  function getMeterHostAndShadow() {
    const host = document.getElementById(METER_HOST_ID);
    const sr = host && host.shadowRoot ? host.shadowRoot : null;
    return { host, sr };
  }

  function resolveHostTheme(host) {
    try {
      const attr = host?.getAttribute?.('data-theme');
      if (attr === 'light' || attr === 'dark') return attr;
      const docAttr = document.documentElement?.getAttribute?.('data-theme');
      if (docAttr === 'light' || docAttr === 'dark') return docAttr;
      if (document.documentElement?.classList?.contains('light')) return 'light';
      if (document.documentElement?.classList?.contains('dark')) return 'dark';
      if (window.matchMedia?.('(prefers-color-scheme: light)')?.matches) return 'light';
    } catch {}
    return 'dark';
  }

  // 解析直接画在宿主原生画布上的嵌入式挂件应遵循的真实宿主键底明暗，避免独立切换插件面板深浅时文字隐身
  function resolveSurfaceTheme(host) {
    try {
      const themeMode = host?.getAttribute?.('data-theme-mode');
      const hostAttr = host?.getAttribute?.('data-host-theme');
      if ((themeMode === 'light' || themeMode === 'dark') && (hostAttr === 'light' || hostAttr === 'dark')) {
        return hostAttr;
      }
      const doc = document.documentElement;
      const body = document.body;
      const docAttr = doc?.getAttribute?.('data-theme');
      if (docAttr === 'light' || body?.classList?.contains('theme-light') || body?.classList?.contains('light') || doc?.classList?.contains('light') || body?.classList?.contains('vscode-light')) return 'light';
      if (docAttr === 'dark' || body?.classList?.contains('theme-dark') || body?.classList?.contains('dark') || doc?.classList?.contains('dark') || body?.classList?.contains('vscode-dark')) return 'dark';
      if (doc?.style?.colorScheme === 'light') return 'light';
      if (doc?.style?.colorScheme === 'dark') return 'dark';
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        for (const el of [body, doc].filter(Boolean)) {
          const cs = window.getComputedStyle(el);
          const raw = cs?.backgroundColor?.trim();
          if (raw && raw !== 'transparent') {
            const m = raw.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*[,/]\s*([\d.]+%?))?/i);
            if (m) {
              const alpha = m[4] !== undefined ? (m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4])) : 1;
              if (Number.isNaN(alpha) || alpha > 0.01) {
                const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
                return lum > 0.55 ? 'light' : 'dark';
              }
            }
          }
        }
      }
    } catch {}
    return resolveHostTheme(host);
  }

  // 解析剩余百分比对应的视觉颜色：>=50% 跟随当前主题色，20%~50% 琥珀黄，<20% 红
  function getQuotaColor(frac) {
    if (typeof frac !== 'number' || !Number.isFinite(frac)) return 'var(--ag-text-muted, #9ca3af)';
    const pct = frac * 100;
    if (pct >= 50) return 'var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa))';
    if (pct >= 20) return 'var(--ag-ring-warn, #f59e0b)';
    return 'var(--ag-ring-danger, #ef4444)';
  }

  function formatPctInt(frac) {
    if (typeof frac !== 'number' || !Number.isFinite(frac)) return '--%';
    return `${Math.round(Math.max(0, Math.min(1, frac)) * 100)}%`;
  }

  function formatPctOne(frac) {
    if (typeof frac !== 'number' || !Number.isFinite(frac)) return '--%';
    return `${(Math.max(0, Math.min(1, frac)) * 100).toFixed(1)}%`;
  }

  function formatResetCountdownZh(isoStr) {
    if (!isoStr) return '重置时间未知';
    const target = new Date(isoStr);
    if (Number.isNaN(target.getTime())) return String(isoStr);
    const diffMs = target.getTime() - Date.now();
    const hh = String(target.getHours()).padStart(2, '0');
    const mm = String(target.getMinutes()).padStart(2, '0');
    const month = target.getMonth() + 1;
    const day = target.getDate();
    const now = new Date();
    const sameDay = now.getFullYear() === target.getFullYear() && now.getMonth() === target.getMonth() && now.getDate() === target.getDate();
    const timeLabel = sameDay ? `${hh}:${mm}` : `${month}月${day}日 ${hh}:${mm}`;

    if (diffMs <= 0) return `即将重置 · ${timeLabel}`;
    const totalMin = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    let countdown = '';
    if (days > 0) countdown = `${days}天${hours}小时`;
    else if (hours > 0) countdown = `${hours}小时${mins}分`;
    else countdown = `${Math.max(1, mins)}分钟`;
    return `${countdown}后重置 · ${timeLabel}`;
  }

  function detectCurrentModelText() {
    try {
      const btn = document.querySelector('[data-testid="model-selector-trigger"]');
      const txt = btn?.textContent?.trim();
      if (txt) return txt;
    } catch {}
    try {
      const snapModel = window.__AGContextMeter?.snapshot?.()?.latest?.model;
      if (snapModel) return String(snapModel);
    } catch {}
    return '';
  }

  function classifyModelPoolKey(modelText) {
    const s = String(modelText || '').toLowerCase();
    if (s.includes('claude') || s.includes('opus') || s.includes('sonnet') || s.includes('gpt')) {
      return 'claude';
    }
    return 'gemini';
  }

  function resolveProtoFraction(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.disabled === true) return null;
    if (typeof obj.remainingFraction === 'number' && Number.isFinite(obj.remainingFraction)) {
      return Math.max(0, Math.min(1, obj.remainingFraction));
    }
    // Protobuf3 JSON 序列化会省略默认零值 0，若存在 resetTime/window/bucketId 说明配额桶存在且已耗尽 (0%)
    if (obj.resetTime || obj.window || obj.bucketId) {
      return 0;
    }
    return null;
  }

  function aggregatePoolsFromConfigs(configs) {
    if (!Array.isArray(configs) || !configs.length) return { gemini: null, claude: null };
    let gemini = null;
    let claude = null;

    for (const c of configs) {
      if (!c || typeof c !== 'object') continue;
      // 拼接 modelId / modelOrAlias.model / label，避免 MODEL_PLACEHOLDER_* 遮蔽真实模型名称
      const id = `${c.modelId || ''} ${c.modelOrAlias?.model || ''} ${c.label || ''}`.toLowerCase();
      const qi = c.quotaInfo || {};
      const frac = resolveProtoFraction(qi);
      const resetTime = qi.resetTime || null;
      if (frac === null && !resetTime) continue;

      if (id.includes('gemini-4') || id.includes('gemini-pro-orchestrator') || id.includes('gemini-3.8-flash')) {
        if (!gemini || (frac !== null && (gemini.remainingFraction === null || frac < gemini.remainingFraction))) {
          gemini = { remainingFraction: frac, resetTime, sampleLabel: c.label || c.modelId || 'Gemini' };
        }
      } else if (id.includes('claude') || id.includes('gpt-oss')) {
        if (!claude || (frac !== null && (claude.remainingFraction === null || frac < claude.remainingFraction))) {
          claude = { remainingFraction: frac, resetTime, sampleLabel: c.label || c.modelId || 'Claude / GPT' };
        }
      }
    }
    return { gemini, claude };
  }

  function parseQuotaSummaryGroups(summaryPayload) {
    const groups = summaryPayload?.response?.groups || summaryPayload?.groups || [];
    const result = {
      gemini: { fiveHour: null, weekly: null },
      claude: { fiveHour: null, weekly: null },
      subGroups: []
    };
    if (!Array.isArray(groups) || !groups.length) return result;

    const pickTighter = (existing, incoming) => {
      if (!existing) return incoming;
      if (!incoming) return existing;
      if (existing.disabled && !incoming.disabled) return incoming;
      if (!existing.disabled && incoming.disabled) return existing;
      if (typeof incoming.remainingFraction === 'number') {
        if (existing.remainingFraction === null || existing.remainingFraction === undefined || incoming.remainingFraction < existing.remainingFraction) {
          return incoming;
        }
      }
      return existing;
    };

    for (const grp of groups) {
      if (!grp || typeof grp !== 'object') continue;
      const nameLower = String(grp.displayName || '').toLowerCase();
      const buckets = Array.isArray(grp.buckets) ? grp.buckets : [];
      let targetKey = null;
      if (nameLower.includes('gemini')) {
        targetKey = 'gemini';
      } else if (nameLower.includes('claude') || nameLower.includes('gpt') || nameLower.includes('3p')) {
        targetKey = 'claude';
      } else if (buckets.some((b) => String(b?.bucketId || '').toLowerCase().includes('gemini'))) {
        targetKey = 'gemini';
      } else if (buckets.some((b) => /3p|claude|gpt/i.test(String(b?.bucketId || '')))) {
        targetKey = 'claude';
      }
      if (!targetKey) continue;

      let grpFiveHour = null;
      let grpWeekly = null;
      let grpTightest = null;
      for (const b of buckets) {
        if (!b || typeof b !== 'object') continue;
        const win = String(b.window || '').toLowerCase();
        const bid = String(b.bucketId || '').toLowerCase();
        const isDisabled = b.disabled === true;
        const frac = isDisabled ? null : resolveProtoFraction(b);
        const resetTime = b.resetTime || null;
        if (!isDisabled && frac === null && !resetTime) continue;

        const bucketInfo = { remainingFraction: frac, resetTime, disabled: isDisabled };
        if (!isDisabled) {
          grpTightest = pickTighter(grpTightest, bucketInfo);
        }
        if (win === '5h' || bid.includes('5h')) {
          grpFiveHour = pickTighter(grpFiveHour, bucketInfo);
          result[targetKey].fiveHour = pickTighter(result[targetKey].fiveHour, bucketInfo);
        } else if (win === 'weekly' || bid.includes('weekly')) {
          grpWeekly = pickTighter(grpWeekly, bucketInfo);
          result[targetKey].weekly = pickTighter(result[targetKey].weekly, bucketInfo);
        }
      }
      if (grpFiveHour || grpWeekly || grpTightest) {
        result.subGroups.push({
          id: grp.groupId || grp.id || grp.displayName || `${targetKey}-${result.subGroups.length}`,
          displayName: grp.displayName || (targetKey === 'claude' ? 'Claude 5.5 / GPT' : 'Gemini 4 / 3.8'),
          poolKey: targetKey,
          fiveHour: grpFiveHour,
          weekly: grpWeekly,
          remainingFraction: grpTightest ? grpTightest.remainingFraction : null,
          resetTime: grpTightest?.resetTime || grpFiveHour?.resetTime || grpWeekly?.resetTime || null
        });
      }
    }
    return result;
  }

  function mergePoolWithSummary(configPool, summaryItem, fallbackLabel) {
    const fiveHour = summaryItem?.fiveHour || null;
    const weekly = summaryItem?.weekly || null;
    if (!configPool && !fiveHour && !weekly) return null;

    const fiveHourDisabled = Boolean(fiveHour?.disabled);
    // 顶栏胶囊与池主指标取各有效（未 disabled）窗口中剩余比例最低（最紧）的值
    const activeFiveHour = fiveHourDisabled ? null : fiveHour;
    const activeWeekly = weekly?.disabled ? null : weekly;
    const candidates = [activeFiveHour, activeWeekly, configPool].filter(
      (item) => item && typeof item.remainingFraction === 'number' && Number.isFinite(item.remainingFraction)
    );
    let tightest = null;
    for (const c of candidates) {
      if (!tightest || c.remainingFraction < tightest.remainingFraction) {
        tightest = c;
      }
    }

    const remainingFraction = tightest
      ? tightest.remainingFraction
      : (configPool?.remainingFraction ?? null);
    const resetTime = tightest?.resetTime || activeFiveHour?.resetTime || activeWeekly?.resetTime || configPool?.resetTime || null;
    const sampleLabel = configPool?.sampleLabel || fallbackLabel;

    return {
      remainingFraction,
      resetTime,
      sampleLabel,
      fiveHour,
      weekly,
      fiveHourDisabled
    };
  }

  function normalizeCredits(userStatus, historyPlan) {
    let promptCredits = null;
    let flowCredits = null;
    const ps = userStatus?.planStatus;
    if (ps) {
      const availPrompt = ps.availablePromptCredits;
      const monthlyPrompt = ps.planInfo?.monthlyPromptCredits ?? historyPlan?.promptCredits?.monthly ?? null;
      if (typeof availPrompt === 'number') {
        promptCredits = { available: availPrompt, monthly: monthlyPrompt };
      }
      const availFlow = ps.availableFlowCredits;
      const monthlyFlow = ps.planInfo?.monthlyFlowCredits ?? historyPlan?.flowCredits?.monthly ?? null;
      if (typeof availFlow === 'number') {
        flowCredits = { available: availFlow, monthly: monthlyFlow };
      }
    }
    if (!promptCredits && historyPlan?.promptCredits && typeof historyPlan.promptCredits.available === 'number') {
      promptCredits = historyPlan.promptCredits;
    }
    if (!flowCredits && historyPlan?.flowCredits && typeof historyPlan.flowCredits.available === 'number') {
      flowCredits = historyPlan.flowCredits;
    }
    return { promptCredits, flowCredits };
  }

  async function refreshQuota() {
    if (disposed || quotaState.loading) return quotaState;
    quotaState.loading = true;
    renderQuotaUI();

    try {
      const csrf = resolveLanguageServerCsrfToken();
      let configs = null;
      let userStatus = null;
      let summaryData = null;

      if (csrf) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        const headers = {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf
        };
        try {
          const [statusRes, summaryRes] = await Promise.allSettled([
            fetch('/exa.language_server_pb.LanguageServerService/GetUserStatus', {
              method: 'POST',
              headers,
              body: '{}',
              signal: controller.signal
            }),
            fetch('/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary', {
              method: 'POST',
              headers,
              body: '{}',
              signal: controller.signal
            })
          ]);
          if (statusRes.status === 'fulfilled' && statusRes.value.ok) {
            const payload = await statusRes.value.json();
            userStatus = payload?.userStatus || null;
            if (userStatus?.cascadeModelConfigData) {
              cacheDefaultModelFromConfigData(userStatus.cascadeModelConfigData);
            }
            configs = userStatus?.cascadeModelConfigData?.clientModelConfigs || null;
          }
          if (summaryRes.status === 'fulfilled' && summaryRes.value.ok) {
            summaryData = await summaryRes.value.json();
          }
        } finally {
          clearTimeout(timer);
        }
      }

      const historyRaw = window.__AGContextMeterHistory?.rawPlanStatus || window.__AGContextMeterHistory?.planStatus || null;
      if (!configs || !configs.length) {
        configs = historyRaw?.cascadeModelConfigs || [];
      }

      const configPools = aggregatePoolsFromConfigs(configs);
      const summaryPools = parseQuotaSummaryGroups(summaryData);
      const mergedGemini = mergePoolWithSummary(configPools.gemini, summaryPools.gemini, 'Gemini');
      const mergedClaude = mergePoolWithSummary(configPools.claude, summaryPools.claude, 'Claude / GPT');
      const credits = normalizeCredits(userStatus, historyRaw);

      if (mergedGemini || mergedClaude) {
        quotaState.gemini = mergedGemini;
        quotaState.claude = mergedClaude;
        quotaState.subGroups = Array.isArray(summaryPools.subGroups) ? summaryPools.subGroups : [];
        quotaState.lastFetchedAt = Date.now();
        quotaState.error = '';
      } else if (!quotaState.gemini && !quotaState.claude) {
        quotaState.subGroups = [];
        quotaState.error = '暂无可用配额数据';
      }
      quotaState.promptCredits = credits.promptCredits;
      quotaState.flowCredits = credits.flowCredits;
    } catch (err) {
      // 接口失败时回退本地缓存数据
      const historyRaw = window.__AGContextMeterHistory?.rawPlanStatus || window.__AGContextMeterHistory?.planStatus || null;
      if (!quotaState.gemini && !quotaState.claude && historyRaw?.cascadeModelConfigs?.length) {
        const pools = aggregatePoolsFromConfigs(historyRaw.cascadeModelConfigs);
        quotaState.gemini = pools.gemini;
        quotaState.claude = pools.claude;
        const credits = normalizeCredits(null, historyRaw);
        quotaState.promptCredits = credits.promptCredits;
        quotaState.flowCredits = credits.flowCredits;
      }
      quotaState.error = err?.name === 'AbortError' ? '配额查询超时' : (err?.message || '配额刷新失败');
    } finally {
      quotaState.loading = false;
      quotaState.activeModelText = detectCurrentModelText();
      quotaState.activePoolKey = classifyModelPoolKey(quotaState.activeModelText);
      renderQuotaUI();
    }
    return quotaState;
  }

  function ensureQuotaStylesAndNodes() {
    const { host, sr } = getMeterHostAndShadow();
    if (!host || !sr) return null;

    let styleEl = sr.getElementById(QUOTA_STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = QUOTA_STYLE_ID;
      styleEl.textContent = `
        #badge-quota {
          gap: 5px;
          padding: 0 7px;
          font-variant-numeric: tabular-nums;
          color: var(--ag-toolbar-fg, #d4d4d8);
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #badge-quota:hover,
        #badge-quota:focus-visible,
        #badge-quota[aria-expanded="true"] {
          color: var(--ag-toolbar-fg-hover, #ffffff);
        }
        #badge-quota:active:not(:disabled),
        #badge-remote:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        #badge-quota:focus-visible,
        #badge-remote:focus-visible {
          outline: 2px solid var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          outline-offset: 1px;
        }
        :host([data-theme="light"]) #badge-quota:focus-visible,
        :host([data-theme="light"]) #badge-remote:focus-visible {
          outline-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-quota-dot {
          width: 7px;
          height: 7px;
          border-radius: 9999px;
          flex-shrink: 0;
          background: var(--ag-text-muted, #9ca3af);
          transition: background-color 0.2s ease;
        }
        :host([data-layout="compact"]) #badge-quota {
          padding: 0 5px;
          font-size: 11.5px;
          gap: 4px;
        }
        :host([data-layout="minimal"]) #badge-quota,
        :host([data-layout="ring-only"]) #badge-quota {
          display: none !important;
        }
        @keyframes ag-pop-in {
          from { opacity: 0; transform: translateY(-4px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        #ag-quota-popover {
          position: fixed;
          z-index: 2147483645;
          width: 340px;
          max-width: calc(100vw - 24px);
          padding: 12px 14px;
          border-radius: 14px;
          border: 1px solid var(--ag-border-panel, var(--ag-float-border, rgba(255, 255, 255, 0.11)));
          background: var(--ag-bg-panel, var(--ag-float-bg, #18181b));
          color: var(--ag-text-primary, #ececef);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), var(--ag-shadow-panel, var(--ag-float-shadow, 0 16px 40px rgba(0, 0, 0, 0.58)));
          font-size: 13px;
          line-height: 1.45;
          font-variant-numeric: tabular-nums;
        }
        #ag-quota-popover:not([hidden]),
        #ag-remote-popover:not([hidden]) {
          animation: ag-pop-in 0.14s cubic-bezier(0.22, 1, 0.36, 1);
        }
        :host([data-theme="light"]) #ag-quota-popover {
          --ag-ring-warn: #b45309;
          --ag-ring-danger: #dc2626;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), var(--ag-shadow-panel, var(--ag-float-shadow, 0 10px 28px rgba(0, 0, 0, 0.10)));
        }
        :host([data-theme="light"]) #ag-remote-popover {
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), var(--ag-shadow-panel, var(--ag-float-shadow, 0 10px 28px rgba(0, 0, 0, 0.10)));
        }
        #ag-quota-popover[hidden] {
          display: none !important;
        }
        .ag-qp-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 8px;
          padding-bottom: 8px;
          border-bottom: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.08));
        }
        .ag-qp-title {
          font-size: 13.5px;
          font-weight: 600;
          color: var(--ag-text-primary, #f4f4f5);
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ag-qp-refresh {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          height: 26px;
          padding: 0 8px;
          border-radius: 6px;
          border: 1px solid var(--ag-btn-border, var(--ag-border-subcard, rgba(255, 255, 255, 0.12)));
          background: var(--ag-btn-bg, var(--ag-bg-subcard, rgba(255, 255, 255, 0.04)));
          color: var(--ag-text-primary, #e4e4e7);
          font-size: 12px;
          white-space: nowrap;
          flex-shrink: 0;
          cursor: pointer;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-qp-refresh:hover:not([disabled]) {
          background: var(--ag-btn-hover, var(--ag-toolbar-bg-hover, rgba(255, 255, 255, 0.08)));
        }
        .ag-qp-refresh[disabled] {
          opacity: 0.65;
          cursor: default;
        }
        .ag-qp-refresh:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        .ag-qp-model {
          font-size: 12px;
          color: var(--ag-text-muted, #a1a1aa);
          margin-bottom: 10px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          min-width: 0;
        }
        .ag-qp-model > span:first-child {
          flex-shrink: 0;
          white-space: nowrap;
        }
        .ag-qp-model strong {
          color: var(--ag-text-primary, #f4f4f5);
          font-weight: 500;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          text-align: right;
        }
        .ag-qp-card {
          padding: 8px 10px;
          border-radius: 8px;
          background: var(--ag-bg-card, var(--ag-bg-subcard, rgba(255, 255, 255, 0.025)));
          border: 1px solid var(--ag-border-card, var(--ag-border-subcard, rgba(255, 255, 255, 0.09)));
          margin-bottom: 8px;
        }
        .ag-qp-card.is-active {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
        }
        .ag-qp-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 5px;
          min-width: 0;
        }
        .ag-qp-pool-name {
          font-size: 12.5px;
          font-weight: 600;
          display: flex;
          align-items: center;
          gap: 5px;
          min-width: 0;
          flex: 1 1 auto;
        }
        .ag-qp-pool-name > span:first-child {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ag-qp-active-tag {
          font-size: 11.5px;
          font-weight: 500;
          padding: 1px 5px;
          border-radius: 4px;
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          flex-shrink: 0;
        }
        .ag-qp-pct {
          font-size: 13px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          flex-shrink: 0;
          white-space: nowrap;
        }
        .ag-qp-bar {
          position: relative;
          width: 100%;
          height: 5px;
          border-radius: 9999px;
          background: rgba(127, 127, 127, 0.22);
          overflow: visible;
          margin-bottom: 5px;
        }
        .ag-qp-bar-track {
          width: 100%;
          height: 100%;
          border-radius: 9999px;
          overflow: hidden;
        }
        .ag-qp-bar-fill {
          height: 100%;
          border-radius: 9999px;
          transition: width 0.25s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.2s ease;
        }
        .ag-qp-pace-marker {
          position: absolute;
          top: -2.5px;
          bottom: -2.5px;
          width: 2px;
          border-radius: 1.5px;
          transform: translateX(-50%);
          background: var(--ag-text-primary, #1f2937);
          box-shadow: 0 0 0 1px var(--ag-bg-card, #ffffff);
          pointer-events: none;
          opacity: 0.85;
        }
        .ag-qp-pace-marker.is-warn { background: #d97706; }
        .ag-qp-pace-marker.is-over { background: #dc2626; }
        .ag-qp-reset-row {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 8px;
          flex-wrap: wrap;
        }
        .ag-qp-reset {
          font-size: 11.5px;
          color: var(--ag-text-muted, #a1a1aa);
        }
        .ag-qp-pace-tag {
          font-size: 11px;
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
        }
        .ag-qp-pace-tag.is-ok { color: #16a34a; }
        .ag-qp-pace-tag.is-warn { color: #d97706; }
        .ag-qp-pace-tag.is-over { color: #dc2626; }
        .ag-qp-subrows {
          display: flex;
          flex-direction: column;
          gap: 7px;
          margin-top: 2px;
        }
        .ag-qp-subrow {
          display: flex;
          flex-direction: column;
          gap: 3px;
          min-width: 0;
        }
        .ag-qp-subhead {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 12px;
          min-width: 0;
        }
        .ag-qp-sublabel {
          color: var(--ag-text-primary, #e4e4e7);
          font-weight: 500;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ag-qp-subpct {
          font-size: 12.5px;
          font-weight: 700;
          font-variant-numeric: tabular-nums;
          flex-shrink: 0;
          white-space: nowrap;
        }
        .ag-qp-subrow .ag-qp-bar {
          margin-bottom: 1px;
        }
        .ag-qp-footer {
          margin-top: 6px;
          padding-top: 8px;
          border-top: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.08));
          display: flex;
          flex-direction: column;
          gap: 3px;
          font-size: 12px;
          color: var(--ag-text-muted, #a1a1aa);
        }
        .ag-qp-credit-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          min-width: 0;
        }
        .ag-qp-credit-row > span {
          flex-shrink: 0;
          white-space: nowrap;
        }
        .ag-qp-credit-row > strong {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          text-align: right;
        }
        #badge-remote {
          gap: 4px;
          padding: 0 7px;
          font-variant-numeric: tabular-nums;
          color: var(--ag-toolbar-fg, #d4d4d8);
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #badge-remote[data-online="true"] {
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
        }
        :host([data-theme="light"]) #badge-remote[data-online="true"] {
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        #badge-remote .ag-remote-dot {
          display: none;
          width: 6px;
          height: 6px;
          border-radius: 9999px;
          background: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          flex-shrink: 0;
        }
        :host([data-theme="light"]) #badge-remote .ag-remote-dot {
          background: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        #badge-remote[data-online="true"] .ag-remote-dot {
          display: inline-block;
        }
        #badge-remote:hover,
        #badge-remote:focus-visible,
        #badge-remote[aria-expanded="true"] {
          color: var(--ag-toolbar-fg-hover, #ececef);
        }
        :host([data-theme="light"]) #badge-remote:hover,
        :host([data-theme="light"]) #badge-remote:focus-visible,
        :host([data-theme="light"]) #badge-remote[aria-expanded="true"] {
          color: var(--ag-toolbar-fg-hover, #18181b);
        }
        :host([data-layout="compact"]) #badge-remote {
          padding: 0 5px;
          font-size: 11.5px;
          gap: 3px;
        }
        :host([data-layout="ring-only"]) #badge-remote {
          padding: 0 5px;
        }
        :host([data-layout="ring-only"]) #badge-remote .ag-remote-text {
          display: none;
        }
        #ag-remote-popover {
          position: fixed;
          z-index: 2147483645;
          width: 340px;
          max-width: calc(100vw - 24px);
          box-sizing: border-box;
          padding: 12px 14px;
          border-radius: 14px;
          border: 1px solid var(--ag-border-panel, var(--ag-float-border, rgba(255, 255, 255, 0.11)));
          background: var(--ag-bg-panel, var(--ag-float-bg, #18181b));
          color: var(--ag-text-primary, #ececef);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), var(--ag-shadow-panel, var(--ag-float-shadow, 0 16px 40px rgba(0, 0, 0, 0.58)));
          font-size: 13px;
          line-height: 1.45;
          font-variant-numeric: tabular-nums;
        }
        #ag-remote-popover[hidden] {
          display: none !important;
        }
        .ag-rp-icon {
          width: 14px;
          height: 14px;
          flex-shrink: 0;
          display: inline-block;
        }
        .ag-rp-status {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          font-size: 12.5px;
          font-weight: 500;
          line-height: 1.4;
          color: var(--ag-text-primary, #e4e4e7);
          text-align: center;
          margin: 2px 0 8px;
        }
        .ag-rp-status.is-error {
          color: var(--ag-ring-danger, #ef4444);
        }
        :host([data-theme="light"]) .ag-rp-status.is-error {
          color: var(--ag-ring-danger, #dc2626);
        }
        .ag-rp-qr {
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 12px;
          border-radius: 8px;
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.08));
          background: #ffffff;
          margin: 4px auto 12px;
          width: fit-content;
          box-shadow: 0 4px 16px rgba(0, 0, 0, 0.22);
        }
        :host([data-theme="light"]) .ag-rp-qr {
          border-color: var(--ag-border-subcard, rgba(0, 0, 0, 0.09));
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
        }
        .ag-rp-qr svg {
          display: block;
          width: 196px;
          height: 196px;
        }
        .ag-rp-channels {
          display: flex;
          flex-direction: column;
          gap: 2px;
          margin: 0 0 10px;
        }
        .ag-rp-channel {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          width: 100%;
          box-sizing: border-box;
          padding: 6px 8px;
          border: 1px solid transparent;
          border-radius: 6px;
          background: transparent;
          color: var(--ag-text-primary, #e4e4e7);
          font-size: 12.5px;
          line-height: 1.3;
          text-align: left;
          cursor: pointer;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-rp-channel:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        .ag-rp-channel[aria-checked="false"] {
          opacity: 0.68;
        }
        .ag-rp-channel[disabled] {
          opacity: 0.45;
          cursor: default;
        }
        .ag-rp-channel:not([disabled]):hover {
          background: var(--ag-btn-hover, rgba(255, 255, 255, 0.08));
          opacity: 1;
        }
        .ag-rp-channel[data-selected="true"] {
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          font-weight: 500;
        }
        :host([data-theme="light"]) .ag-rp-channel:not([disabled]):hover {
          background: var(--ag-btn-hover, rgba(0, 0, 0, 0.06));
        }
        :host([data-theme="light"]) .ag-rp-channel[data-selected="true"] {
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-rp-ch-left {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          font-weight: 500;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .ag-rp-check-box {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          color: var(--ag-text-muted, #a1a1aa);
          flex-shrink: 0;
        }
        .ag-rp-ch-host {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 11.5px;
          color: var(--ag-text-muted, #a1a1aa);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          min-width: 0;
        }
        .ag-rp-channel-wrap {
          display: flex;
          align-items: center;
          gap: 4px;
          border-radius: 6px;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-rp-channel-wrap .ag-rp-channel {
          flex: 1 1 auto;
          min-width: 0;
        }
        .ag-rp-channel-tools {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding-right: 4px;
          flex-shrink: 0;
        }
        .ag-rp-mini-btn {
          padding: 3px 7px;
          border-radius: 6px;
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.14));
          background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.06));
          color: var(--ag-text-primary, #e4e4e7);
          font-size: 10.5px;
          font-weight: 500;
          line-height: 1.2;
          white-space: nowrap;
          cursor: pointer;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-rp-mini-btn:hover:not([disabled]) {
          background: rgba(255, 255, 255, 0.14);
        }
        :host([data-theme="light"]) .ag-rp-mini-btn:hover:not([disabled]) {
          background: var(--ag-btn-hover, rgba(0, 0, 0, 0.06));
        }
        .ag-rp-mini-btn:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        .ag-rp-mini-btn[data-active="true"] {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
        }
        :host([data-theme="light"]) .ag-rp-mini-btn[data-active="true"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-rp-mini-btn[disabled] {
          opacity: 0.5;
          cursor: default;
        }
        @keyframes ag-rp-spin {
          to { transform: rotate(360deg); }
        }
        .ag-rp-spin {
          display: inline-block;
          width: 11px;
          height: 11px;
          border: 1.8px solid currentColor;
          border-right-color: transparent;
          border-radius: 50%;
          animation: ag-rp-spin 0.65s linear infinite;
          vertical-align: -1.5px;
          margin-right: 4px;
          flex-shrink: 0;
        }
        .ag-rp-tunnel-form {
          display: flex;
          flex-direction: column;
          gap: 6px;
          padding: 8px 10px;
          margin: 2px 0 8px;
          border-radius: 8px;
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.1));
          background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.04));
        }
        .ag-rp-tunnel-head {
          display: flex;
          flex-direction: column;
          gap: 5px;
        }
        .ag-rp-tunnel-note {
          font-size: 10.5px;
          color: var(--ag-text-muted, #a1a1aa);
          line-height: 1.35;
        }
        .ag-rp-cf-link {
          display: inline-flex;
          align-items: center;
          align-self: flex-start;
          gap: 4px;
          padding: 3px 8px;
          border-radius: 6px;
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          font-size: 10.5px;
          font-weight: 500;
          line-height: 1.3;
          text-decoration: none;
          cursor: pointer;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-rp-cf-link:hover {
          background: var(--ag-accent-bg-hover, rgba(167, 139, 250, 0.24));
          border-color: var(--ag-accent-border-hover, rgba(167, 139, 250, 0.56));
        }
        .ag-rp-cf-link:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        :host([data-theme="light"]) .ag-rp-cf-link {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        :host([data-theme="light"]) .ag-rp-cf-link:hover {
          background: var(--ag-accent-bg-hover, rgba(124, 58, 237, 0.18));
          border-color: var(--ag-accent-border-hover, rgba(124, 58, 237, 0.48));
        }
        .ag-rp-input {
          width: 100%;
          box-sizing: border-box;
          padding: 5px 8px;
          border-radius: 6px;
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.14));
          background: var(--ag-bg-input, rgba(0, 0, 0, 0.28));
          color: var(--ag-text-primary, #f4f4f5);
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 11px;
        }
        :host([data-theme="light"]) .ag-rp-input {
          background: var(--ag-bg-input, rgba(0, 0, 0, 0.04));
          border-color: var(--ag-border-subcard, rgba(0, 0, 0, 0.14));
          color: var(--ag-text-primary, #18181b);
        }
        .ag-rp-input:focus {
          border-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
        }
        :host([data-theme="light"]) .ag-rp-input:focus {
          border-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-rp-err {
          font-size: 10.5px;
          color: var(--ag-ring-danger, #ef4444);
          line-height: 1.35;
          margin: 0 0 6px;
        }
        :host([data-theme="light"]) .ag-rp-err {
          color: var(--ag-ring-danger, #dc2626);
        }
        .ag-rp-hint {
          font-size: 11px;
          color: var(--ag-text-muted, #a1a1aa);
          background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.04));
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.08));
          border-radius: 6px;
          padding: 5px 8px;
          line-height: 1.4;
          margin: 0 0 8px;
        }
        :host([data-theme="light"]) .ag-rp-hint {
          color: var(--ag-text-muted, #52525b);
          background: rgba(15, 23, 42, 0.035);
          border-color: rgba(15, 23, 42, 0.1);
        }
        .ag-rp-sec {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          font-size: 11.5px;
          color: var(--ag-text-muted, #a1a1aa);
          margin: 0 0 10px;
          text-align: center;
        }
        .ag-rp-sec[data-active="true"] {
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          font-weight: 600;
        }
        :host([data-theme="light"]) .ag-rp-sec[data-active="true"] {
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-rp-devices {
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 5px;
          margin: -4px 0 10px;
        }
        .ag-rp-dev-chip {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          padding: 2px 8px;
          border-radius: 6px;
          font-size: 11.5px;
          line-height: 1.35;
          background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.04));
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.08));
          color: var(--ag-text-primary, #e4e4e7);
        }
        .ag-rp-dev-dot {
          width: 6px;
          height: 6px;
          border-radius: 9999px;
          background: var(--ag-text-muted, #a1a1aa);
          flex-shrink: 0;
        }
        .ag-rp-dev-chip[data-online="true"] {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
        }
        .ag-rp-dev-chip[data-online="true"] .ag-rp-dev-dot {
          background: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
        }
        :host([data-theme="light"]) .ag-rp-dev-chip {
          background: var(--ag-bg-subcard, rgba(0, 0, 0, 0.035));
          border-color: var(--ag-border-subcard, rgba(0, 0, 0, 0.09));
        }
        :host([data-theme="light"]) .ag-rp-dev-chip[data-online="true"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
        }
        :host([data-theme="light"]) .ag-rp-dev-chip[data-online="true"] .ag-rp-dev-dot {
          background: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-rp-actions {
          display: flex;
          gap: 8px;
        }
        .ag-rp-btn {
          flex: 1 1 0;
          min-width: 0;
          min-height: 32px;
          height: auto;
          padding: 5px 10px;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          white-space: nowrap;
          border-radius: 6px;
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.12));
          background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.04));
          color: var(--ag-text-primary, #f4f4f5);
          font-size: 12.5px;
          font-weight: 500;
          cursor: pointer;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-rp-btn:hover:not([disabled]) {
          background: var(--ag-toolbar-bg-hover, rgba(255, 255, 255, 0.08));
        }
        .ag-rp-btn:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        .ag-rp-btn[data-primary="true"] {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
        }
        :host([data-theme="light"]) .ag-rp-btn[data-primary="true"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-rp-readonly-summary {
          display: flex;
          flex-direction: column;
          gap: 5px;
          margin: 0 0 10px;
        }
        .ag-rp-ch-pill {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          width: 100%;
          padding: 5px 9px;
          border-radius: 6px;
          border: 1px solid var(--ag-border-subcard, rgba(255, 255, 255, 0.08));
          background: var(--ag-bg-subcard, rgba(255, 255, 255, 0.035));
          font-family: inherit;
          font-size: 12px;
          color: var(--ag-text-primary, #e4e4e7);
          text-align: left;
          cursor: pointer;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-rp-ch-pill > span:first-child {
          flex-shrink: 0;
          white-space: nowrap;
        }
        .ag-rp-ch-pill:hover:not([disabled]):not([data-available="false"]) {
          border-color: var(--ag-accent-border-hover, rgba(167, 139, 250, 0.56));
          background: var(--ag-accent-bg-hover, rgba(167, 139, 250, 0.24));
        }
        .ag-rp-ch-pill:active:not(:disabled):not([data-available="false"]) {
          transform: scale(0.975) translateY(0.5px);
        }
        .ag-rp-ch-pill[data-available="false"],
        .ag-rp-ch-pill[disabled] {
          opacity: 0.62;
          cursor: not-allowed;
        }
        .ag-rp-ch-pill[data-active="true"] {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          font-weight: 500;
        }
        :host([data-theme="light"]) .ag-rp-ch-pill[data-active="true"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        .ag-rp-ch-pill-host {
          font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
          font-size: 11px;
          color: var(--ag-text-muted, #a1a1aa);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          min-width: 0;
          text-align: right;
        }
        .ag-rp-tip {
          margin-top: 8px;
          font-size: 11.5px;
          color: var(--ag-text-muted, #a1a1aa);
          line-height: 1.4;
        }
        .ag-qp-refresh:focus-visible,
        .ag-rp-channel:focus-visible,
        .ag-rp-mini-btn:focus-visible,
        .ag-rp-cf-link:focus-visible,
        .ag-rp-btn:focus-visible,
        .ag-rp-ch-pill:focus-visible,
        .ag-rp-input:focus-visible {
          outline: 2px solid var(--ag-custom-token-accent, var(--ag-token-accent-default, #a78bfa));
          outline-offset: 2px;
        }
        :host([data-theme="light"]) .ag-qp-refresh:focus-visible,
        :host([data-theme="light"]) .ag-rp-channel:focus-visible,
        :host([data-theme="light"]) .ag-rp-mini-btn:focus-visible,
        :host([data-theme="light"]) .ag-rp-cf-link:focus-visible,
        :host([data-theme="light"]) .ag-rp-btn:focus-visible,
        :host([data-theme="light"]) .ag-rp-ch-pill:focus-visible,
        :host([data-theme="light"]) .ag-rp-input:focus-visible {
          outline-color: var(--ag-custom-token-accent, var(--ag-token-accent-default, #7c3aed));
        }
        @supports (corner-shape: superellipse(1.25)) {
          #ag-quota-popover,
          #ag-remote-popover,
          .ag-qp-card,
          .ag-rp-qr,
          .ag-rp-tunnel-form {
            corner-shape: superellipse(1.25);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          *,
          *::before,
          *::after {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
          }
        }
      `;
      sr.appendChild(styleEl);
    }

    const contextBadge = sr.getElementById('badge');
    let remoteBtn = sr.getElementById(REMOTE_BADGE_ID);
    if (!remoteBtn && contextBadge) {
      remoteBtn = document.createElement('button');
      remoteBtn.id = REMOTE_BADGE_ID;
      remoteBtn.className = 'ag-unit';
      remoteBtn.type = 'button';
      remoteBtn.setAttribute('aria-label', tr('手机远程操作配对', 'Mobile Remote Pairing'));
      remoteBtn.setAttribute('aria-expanded', 'false');
      remoteBtn.title = tr('手机远程操作配对（局域网 / Tailscale / Cloudflare）', 'Mobile Remote Pairing (LAN / Tailscale / Cloudflare)');
      remoteBtn.innerHTML = `<span class="ag-remote-icon">📱</span><span class="ag-remote-dot"></span><span class="ag-remote-text">${escapeHtml(tr('远程', 'Remote'))}</span>`;
      contextBadge.insertAdjacentElement('beforebegin', remoteBtn);

      remoteBtn.addEventListener('click', onRemoteBtnClick);
    }
    if (remoteBtn) remoteBtn.hidden = featureFlags.showTopbarRemote === false;

    let quotaBtn = sr.getElementById(QUOTA_BADGE_ID);
    const anchorBadge = contextBadge;
    if (!quotaBtn && anchorBadge) {
      quotaBtn = document.createElement('button');
      quotaBtn.id = QUOTA_BADGE_ID;
      quotaBtn.className = 'ag-unit';
      quotaBtn.type = 'button';
      quotaBtn.setAttribute('aria-label', '模型剩余配额');
      quotaBtn.setAttribute('aria-expanded', 'false');
      quotaBtn.title = '查看 Gemini / Claude 模型剩余配额与重置倒计时';
      quotaBtn.innerHTML = '<span id="ag-quota-dot" class="ag-quota-dot"></span><span id="ag-quota-text">配额 --%</span>';
      anchorBadge.insertAdjacentElement('afterend', quotaBtn);

      quotaBtn.addEventListener('click', onQuotaBtnClick);
    } else if (
      quotaBtn &&
      contextBadge &&
      typeof quotaBtn.previousElementSibling !== 'undefined' &&
      quotaBtn.previousElementSibling !== contextBadge &&
      typeof contextBadge.insertAdjacentElement === 'function'
    ) {
      contextBadge.insertAdjacentElement('afterend', quotaBtn);
    }
    if (quotaBtn) quotaBtn.hidden = featureFlags.showTopbarQuota === false;

    let popover = sr.getElementById(QUOTA_POPOVER_ID);
    if (!popover) {
      popover = document.createElement('div');
      popover.id = QUOTA_POPOVER_ID;
      popover.hidden = true;
      popover.setAttribute('role', 'dialog');
      popover.setAttribute('aria-label', '模型剩余配额详情');
      popover.addEventListener('click', (e) => e.stopPropagation());
      sr.appendChild(popover);
    }

    let remotePopover = sr.getElementById(REMOTE_POPOVER_ID);
    if (!remotePopover) {
      remotePopover = document.createElement('div');
      remotePopover.id = REMOTE_POPOVER_ID;
      remotePopover.hidden = true;
      remotePopover.setAttribute('role', 'dialog');
      remotePopover.setAttribute('aria-label', tr('手机远程操作配对', 'Mobile Remote Pairing'));
      remotePopover.addEventListener('click', (e) => e.stopPropagation());
      sr.appendChild(remotePopover);
    }

    return { host, sr, remoteBtn, quotaBtn, popover, remotePopover };
  }

  function updateRemoteBtnLanguage(opts = {}) {
    const { sr } = getMeterHostAndShadow();
    if (!sr) return;
    const pairedCount = Math.max(0, Number(remotePairState.data?.pairedCount || 0));
    const onlineCount = Math.max(0, Number(remotePairState.data?.onlineCount || 0));
    const remoteBtn = sr.getElementById(REMOTE_BADGE_ID);
    if (remoteBtn) {
      remoteBtn.setAttribute('aria-label', tr('手机远程操作配对', 'Mobile Remote Pairing'));
      const baseTitle = tr('手机远程操作配对（局域网 / Tailscale / Cloudflare）', 'Mobile Remote Pairing (LAN / Tailscale / Cloudflare)');
      const countTitle = pairedCount > 0
        ? tr(`\n已关联 ${pairedCount} 台设备（${onlineCount} 台在线）`, `\n${pairedCount} paired (${onlineCount} online)`)
        : '';
      remoteBtn.title = `${baseTitle}${countTitle}`;
      if (pairedCount > 0) {
        remoteBtn.setAttribute('data-paired', String(pairedCount));
        remoteBtn.setAttribute('data-online', onlineCount > 0 ? 'true' : 'false');
      } else {
        remoteBtn.removeAttribute('data-paired');
        remoteBtn.removeAttribute('data-online');
      }
      const textSpan = remoteBtn.querySelector?.('.ag-remote-text');
      if (textSpan) {
        textSpan.textContent = pairedCount > 0
          ? tr(`远程 · ${pairedCount}`, `Remote · ${pairedCount}`)
          : tr('远程', 'Remote');
      }
    }
    const remotePopover = sr.getElementById(REMOTE_POPOVER_ID);
    if (remotePopover) {
      remotePopover.setAttribute('aria-label', tr('手机远程操作配对', 'Mobile Remote Pairing'));
      if (!opts?.skipRender && remotePopoverOpen) renderRemotePopoverContent(remotePopover);
    }
  }

  function positionQuotaPopover() {
    const { sr } = getMeterHostAndShadow();
    if (!sr) return;
    const btn = sr.getElementById(QUOTA_BADGE_ID);
    const popover = sr.getElementById(QUOTA_POPOVER_ID);
    if (!btn || !popover || popover.hidden) return;

    try {
      const bRect = btn.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const popW = Math.min(320, vw - 24);
      const popH = Math.max(240, Math.round(popover.offsetHeight || 300));
      const top = Math.max(36, Math.min(vh - popH - 12, Math.round(bRect.bottom + 6)));
      // 右边缘优先对齐触发按钮，与顶栏其他面板对齐行为保持一致
      let left = Math.round(bRect.right - popW);
      left = Math.max(12, Math.min(vw - popW - 12, left));
      popover.style.top = `${top}px`;
      popover.style.left = `${left}px`;
      popover.style.width = `${popW}px`;
    } catch {}
  }

  function positionRemotePopover() {
    const { sr } = getMeterHostAndShadow();
    if (!sr) return;
    const btn = sr.getElementById(REMOTE_BADGE_ID);
    const popover = sr.getElementById(REMOTE_POPOVER_ID);
    if (!btn || !popover || popover.hidden) return;

    try {
      const bRect = btn.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const popW = Math.min(340, vw - 24);
      const popH = Math.max(260, Math.round(popover.offsetHeight || 360));
      const top = Math.max(36, Math.min(vh - popH - 12, Math.round(bRect.bottom + 6)));
      let left = Math.round(bRect.right - popW);
      left = Math.max(12, Math.min(vw - popW - 12, left));
      popover.style.top = `${top}px`;
      popover.style.left = `${left}px`;
      popover.style.width = `${popW}px`;
    } catch {}
  }

  function extractUrlHostSafe(rawUrl) {
    try {
      return new URL(String(rawUrl || '')).hostname || '';
    } catch {
      return '';
    }
  }

  function resolveRemoteEndpoint(data) {
    if (!data) return null;
    const tsList = Array.isArray(data.tailscaleUrls) ? data.tailscaleUrls : [];
    const lanList = Array.isArray(data.lanUrls) ? data.lanUrls : [];

    let channels = Array.isArray(data.channels) && data.channels.length
      ? data.channels.map((ch) => ({ ...ch }))
      : [
          {
            key: 'lan',
            label: '局域网',
            labelEn: 'LAN',
            enabled: data.enabledChannels?.lan !== false,
            available: (data.enabledChannels?.lan !== false) && lanList.length > 0,
            rawHost: extractUrlHostSafe(lanList[0]?.url),
            displayHost: extractUrlHostSafe(lanList[0]?.url),
            url: lanList[0]?.url || '',
            qrSvg: lanList[0]?.qrSvg || ''
          },
          {
            key: 'tailscale',
            label: 'Tailscale',
            labelEn: 'Tailscale',
            enabled: data.enabledChannels?.tailscale !== false,
            available: (data.enabledChannels?.tailscale !== false) && tsList.length > 0,
            rawHost: data.tailscaleDnsName || extractUrlHostSafe(tsList[0]?.url),
            displayHost: data.tailscaleDnsName || extractUrlHostSafe(tsList[0]?.url),
            url: tsList[0]?.url || '',
            qrSvg: tsList[0]?.qrSvg || ''
          },
          {
            key: 'bonjour',
            label: 'Bonjour',
            labelEn: 'Bonjour',
            enabled: data.enabledChannels?.bonjour !== false,
            available: (data.enabledChannels?.bonjour !== false) && Boolean(data.bonjourHost && lanList.length > 0),
            rawHost: data.bonjourHost || '',
            displayHost: data.bonjourHost || '',
            url: data.fusedUrl || data.primaryUrl || lanList[0]?.url || '',
            qrSvg: data.qrSvg || lanList[0]?.qrSvg || ''
          }
        ];

    const switchingTunnelMode = Boolean(
      remotePairState.tunnelBusy
      && (remotePairState.tunnelPendingAction === 'quick' || remotePairState.tunnelPendingAction === 'named' || remotePairState.tunnelPendingAction === 'external')
    );
    if (switchingTunnelMode) {
      channels = channels.map((ch) => (ch.key === 'tunnel'
        ? { ...ch, available: false, url: '', qrSvg: '', rawHost: '', entryHost: '', entryBaseUrl: '' }
        : ch));
    }

    const availableList = channels.filter((c) => (c.enabled !== false) && c.available && c.url);
    const preferredChannel = remotePairState.selectedChannelKey
      ? availableList.find((c) => c.key === remotePairState.selectedChannelKey)
      : null;
    const isTsHttpsCh = (c) => Boolean(
      c && c.key === 'tailscale' && c.available
      && (c.httpsUrl || (c.entryBaseUrl && String(c.entryBaseUrl).startsWith('https://')) || String(c.url || '').startsWith('https://'))
    );
    const activeChannel = preferredChannel
      || availableList.find((c) => c.key === 'tunnel' && c.available && (c.mode === 'named' || c.mode === 'external'))
      || availableList.find((c) => isTsHttpsCh(c))
      || availableList.find((c) => c.key === 'lan')
      || availableList.find((c) => c.key === 'tailscale')
      || availableList.find((c) => c.key === 'tunnel')
      || availableList[0]
      || null;

    const activeUrl = availableList.length > 0
      ? (activeChannel?.url || (!switchingTunnelMode ? (data.fusedUrl || data.primaryUrl || '') : ''))
      : '';
    const activeQr = availableList.length > 0
      ? (activeChannel?.qrSvg || (!switchingTunnelMode ? (data.qrSvg || '') : ''))
      : '';

    return {
      channels,
      activeChannel,
      activeKey: activeChannel?.key || 'none',
      activeUrl,
      activeQr
    };
  }

  function formatRemoteDeviceChannel(ch) {
    if (ch === 'tunnel') return 'Cloudflare';
    if (ch === 'tailscale') return 'Tailscale';
    if (ch === 'bonjour') return 'Bonjour';
    if (ch === 'loopback') return tr('本机', 'Local');
    return tr('局域网', 'LAN');
  }

  function formatRemoteDeviceTime(dev) {
    if (dev?.online) return tr('在线', 'Online');
    const sec = Math.max(1, Math.round((Date.now() - Number(dev?.lastSeenAt || 0)) / 1000));
    if (sec < 60) return tr('刚刚', 'Just now');
    const mins = Math.round(sec / 60);
    if (mins < 60) return tr(`${mins}分钟前`, `${mins}m ago`);
    const hrs = Math.round(mins / 60);
    return tr(`${hrs}小时前`, `${hrs}h ago`);
  }

  function scheduleTunnelStartingPoll() {
    if (remotePairState.tunnelPollTimer) {
      clearTimeout(remotePairState.tunnelPollTimer);
      remotePairState.tunnelPollTimer = null;
    }
    if (!remotePopoverOpen || disposed) return;
    const chs = remotePairState.data?.channels;
    const tunnelCh = Array.isArray(chs) ? chs.find((c) => c.key === 'tunnel') : null;
    if (tunnelCh?.state === 'starting') {
      remotePairState.tunnelPollTimer = setTimeout(() => {
        remotePairState.tunnelPollTimer = null;
        if (remotePopoverOpen && !disposed) void refreshRemotePairInfo(false);
      }, 1500);
    }
  }

  async function configureRemoteTunnel(payload = {}) {
    if (disposed || remotePairState.tunnelBusy) return remotePairState;
    remotePairState.tunnelBusy = true;
    remotePairState.tunnelPendingAction = payload.tunnelMode === 'quick'
      ? 'quick'
      : (payload.tunnelMode === 'external' ? 'external' : (payload.tunnelMode === 'named' ? 'named' : 'toggle'));
    remotePairState.error = '';
    const nodes = ensureQuotaStylesAndNodes();
    if (remotePopoverOpen && nodes?.remotePopover) {
      renderRemotePopoverContent(nodes.remotePopover);
      positionRemotePopover();
    }
    try {
      const res = await postToLiveHost('/remote-tunnel', payload);
      if (res && res.ok && res.data) {
        remotePairState.data = res.data;
        const chs = Array.isArray(res.data.channels) ? res.data.channels : [];
        const tch = chs.find((c) => c.key === 'tunnel');
        const hasErr = Boolean(tch?.error || tch?.state === 'error');
        if (payload.tunnelMode === 'named' || payload.tunnelMode === 'external') {
          if (!hasErr) {
            remotePairState.tunnelConfigOpen = false;
            remotePairState.draftHost = null;
            remotePairState.draftToken = '';
          } else {
            remotePairState.tunnelConfigOpen = true;
          }
        } else if (payload.tunnelMode === 'quick') {
          if (!hasErr) {
            remotePairState.tunnelConfigOpen = false;
            remotePairState.draftHost = null;
            remotePairState.draftToken = '';
          }
        }
        const toggledNonTunnel = payload.enabledChannels && typeof payload.enabledChannels === 'object'
          ? Object.entries(payload.enabledChannels).find(([k]) => k !== 'tunnel')
          : null;
        if (toggledNonTunnel) {
          const [chKey, chOn] = toggledNonTunnel;
          const chMeta = chs.find((c) => c.key === chKey);
          const chLabel = chMeta ? tr(chMeta.label || chKey, chMeta.labelEn || chKey) : chKey;
          showQuickToast(chOn
            ? tr(`已启用 ${chLabel}`, `Enabled ${chLabel}`)
            : tr(`已停用 ${chLabel}`, `Disabled ${chLabel}`));
        } else if (payload.tunnelMode === 'quick' && tch?.available) {
          showQuickToast(tr('已切换至免登录临时隧道，4G/5G 可直接扫码', 'Switched to Quick Tunnel'));
        } else if (tch?.available) {
          showQuickToast(tr('Cloudflare 公网隧道已就绪，4G/5G 可直接扫码', 'Cloudflare Tunnel ready for any network'));
        } else if (payload.enabled === false || payload.enabledChannels?.tunnel === false) {
          showQuickToast(tr('已停用 Cloudflare 公网隧道', 'Cloudflare Tunnel disabled'));
        } else if (tch?.state === 'starting') {
          showQuickToast(tr('公网隧道正在启动中，请稍候数秒…', 'Starting Cloudflare Tunnel…'));
        } else if (tch?.error) {
          showQuickToast(tch.error);
        }
      } else {
        remotePairState.error = res?.error || tr('更新远程通道配置失败', 'Failed to update remote channels');
        if (payload.tunnelMode === 'named' || payload.tunnelMode === 'external') remotePairState.tunnelConfigOpen = true;
      }
    } catch (err) {
      remotePairState.error = err?.message || tr('配置 Cloudflare 隧道失败', 'Failed to configure Cloudflare Tunnel');
      if (payload.tunnelMode === 'named' || payload.tunnelMode === 'external') remotePairState.tunnelConfigOpen = true;
    } finally {
      remotePairState.tunnelBusy = false;
      remotePairState.tunnelPendingAction = '';
      updateRemoteBtnLanguage({ skipRender: true });
      const curNodes = ensureQuotaStylesAndNodes();
      if (remotePopoverOpen && curNodes?.remotePopover) {
        renderRemotePopoverContent(curNodes.remotePopover);
        positionRemotePopover();
      }
      scheduleTunnelStartingPoll();
    }
    return remotePairState;
  }

  function renderRemotePopoverContent(popover) {
    if (!popover) return;
    const ep = resolveRemoteEndpoint(remotePairState.data);
    const copiedRecent = Date.now() - remotePairState.copiedAt < 2000;
    const pairedDevices = Array.isArray(remotePairState.data?.pairedDevices) ? remotePairState.data.pairedDevices : [];
    const pairedCount = Math.max(pairedDevices.length, Number(remotePairState.data?.pairedCount || 0));
    const onlineCount = Math.max(0, Number(remotePairState.data?.onlineCount || 0));
    const busyAny = remotePairState.loading || remotePairState.tunnelBusy;
    let bodyHtml = '';

    if (remotePairState.loading && !remotePairState.data) {
      bodyHtml = `<div class="ag-rp-status"><span class="ag-rp-spin" aria-hidden="true"></span><span>${escapeHtml(tr('正在生成配对二维码…', 'Generating pairing QR…'))}</span></div>`;
    } else if (!remotePairState.data) {
      bodyHtml = `<div class="ag-rp-status is-error">${escapeHtml(remotePairState.error || tr('未能连接到本地配对服务', 'Failed to connect to local pairing service'))}</div>`;
    } else {
      const safeQr = (ep.activeQr && ep.activeQr.startsWith('<svg') && !/<script/i.test(ep.activeQr))
        ? ep.activeQr
        : '';
      const tunnelCh = ep.channels.find((c) => c.key === 'tunnel') || null;
      const tailscaleCh = ep.channels.find((c) => c.key === 'tailscale') || null;
      const tsHttpsHintText = (
        tailscaleCh
        && tailscaleCh.enabled !== false
        && !tailscaleCh.httpsUrl
        && !remotePairState.data?.tailscaleHttpsUrl
      )
        ? String(tailscaleCh.httpsHint || remotePairState.data?.tailscaleHttpsHint || '').trim()
        : '';
      const enabledChannels = ep.channels.filter((ch) => (
        ch.key === 'tunnel'
          ? Boolean(ch.enabled || ch.state === 'running' || ch.state === 'starting')
          : (ch.enabled !== false)
      ));
      const activeSummaryHtml = enabledChannels.length > 0
        ? `<div class="ag-rp-readonly-summary">${enabledChannels.map((ch) => {
            const label = tr(ch.label || ch.key, ch.labelEn || ch.label || ch.key);
            const canSelect = Boolean((ch.enabled !== false) && ch.available && ch.url);
            const hostVal = (ch.key === 'tunnel' && !ch.available && ch.state === 'starting')
              ? (ch.displayHost || tr('正在分配公网隧道…', 'Provisioning Tunnel…'))
              : (ch.displayHost || (ch.available ? '' : tr('未连接', 'Offline')));
            const titleText = canSelect
              ? tr(`点击切换为 ${label} 二维码与链接`, `Click to switch QR & link to ${label}`)
              : tr('当前通道暂不可用', 'Channel currently unavailable');
            return `<button type="button" class="ag-rp-ch-pill" data-ch-key="${escapeHtml(ch.key)}" data-active="${ep.activeKey === ch.key ? 'true' : 'false'}" data-available="${canSelect ? 'true' : 'false'}" title="${escapeHtml(titleText)}" ${canSelect ? '' : 'disabled'}><span>${escapeHtml(label)}</span>${hostVal ? `<span class="ag-rp-ch-pill-host">${escapeHtml(hostVal)}</span>` : ''}</button>`;
          }).join('')}</div>`
        : '';

      const errHtml = (tunnelCh?.error || remotePairState.error)
        ? `<div class="ag-rp-err">${escapeHtml(tunnelCh?.error || remotePairState.error)}</div>`
        : '';
      const tsHintHtml = tsHttpsHintText
        ? `<div id="ag-rp-ts-hint" class="ag-rp-hint">${escapeHtml(tsHttpsHintText)}</div>`
        : '';
      const showQuickTunnelHint = Boolean(
        ep.activeKey === 'tunnel'
        && tunnelCh
        && tunnelCh.mode !== 'named'
        && tunnelCh.mode !== 'external'
        && (tunnelCh.available || tunnelCh.state === 'running' || tunnelCh.state === 'starting')
      );
      const quickTunnelHintHtml = showQuickTunnelHint
        ? `<div id="ag-rp-quick-tunnel-hint" class="ag-rp-hint">${escapeHtml(tr(
          '提示：免登录临时隧道域名为一次性地址，电脑重启、更新插件或休眠断网后旧网址会失效并更换新域名；长期使用建议优先选 Tailscale HTTPS，或在「远程设置」绑定固定域名。',
          'Note: Quick Tunnel uses a one-time URL that permanently expires on update, restart, or sleep. For a permanent URL, prefer Tailscale HTTPS or bind a fixed domain in Remote Settings.'
        ))}</div>`
        : '';

      const statusText = pairedCount > 0
        ? tr(`已关联 ${pairedCount} 台设备（${onlineCount} 台在线）`, `${pairedCount} paired (${onlineCount} online)`)
        : (ep.activeKey === 'tunnel'
            ? tr('口令保护 · 已启用公网 HTTPS 隧道 · 暂未关联设备', 'Token protected · Public HTTPS tunnel · No paired devices yet')
            : tr('内网口令保护 · 暂未关联设备', 'Token protected · No paired devices yet'));
      const devicesHtml = pairedDevices.length > 0
        ? `<div class="ag-rp-devices">${pairedDevices.slice(0, 6).map((d) => {
            const devLabel = escapeHtml(d?.label || tr('移动设备', 'Mobile'));
            const devCh = escapeHtml(formatRemoteDeviceChannel(d?.channel));
            const devTime = escapeHtml(formatRemoteDeviceTime(d));
            return `<span class="ag-rp-dev-chip" data-online="${d?.online ? 'true' : 'false'}"><span class="ag-rp-dev-dot"></span><span>${devLabel} (${devCh} · ${devTime})</span></span>`;
          }).join('')}${pairedDevices.length > 6 ? `<span class="ag-rp-dev-chip">+${pairedDevices.length - 6}</span>` : ''}</div>`
        : '';

      const qrOrEmptyHtml = safeQr
        ? `<div class="ag-rp-qr">${safeQr}</div>`
        : (ep.activeUrl
            ? `<div class="ag-rp-status"><span class="ag-rp-spin" aria-hidden="true"></span><span>${escapeHtml(tr('正在生成配对二维码…', 'Generating pairing QR code…'))}</span></div>`
            : `<div class="ag-rp-status">${escapeHtml(tr('未启用任何连接方式，请在统一设置中开启', 'No active channels — enable one in Suite Settings'))}</div>`);

      bodyHtml = `
        ${qrOrEmptyHtml}
        ${activeSummaryHtml}
        ${tsHintHtml}${quickTunnelHintHtml}
        ${errHtml}
        <div class="ag-rp-sec" data-active="${onlineCount > 0 ? 'true' : 'false'}">${LOCK_SHIELD_SVG}<span>${escapeHtml(statusText)}</span></div>
        ${devicesHtml}
        <div class="ag-rp-actions">
          <button id="ag-remote-copy" class="ag-rp-btn" data-primary="true" type="button" ${ep.activeUrl ? '' : 'disabled'}>${escapeHtml(copiedRecent ? tr('已复制链接', 'Copied') : tr('复制链接', 'Copy Link'))}</button>
        </div>
        <div class="ag-rp-tip">${escapeHtml(tr('通道、隧道与重置密钥请在顶栏设置面板的「远程设置」中管理。', 'Manage channels, tunnel, and token reset in Suite Settings → Remote.'))}</div>
      `;
    }

    popover.innerHTML = `
      <div class="ag-qp-header">
        <span class="ag-qp-title">${escapeHtml(tr('手机远程操作配对', 'Mobile Remote Pairing'))}</span>
        <button id="ag-remote-refresh" class="ag-qp-refresh" type="button" ${busyAny ? 'disabled' : ''}>${busyAny ? `<span class="ag-rp-spin" aria-hidden="true"></span>${escapeHtml(tr('刷新中…', 'Refreshing…'))}` : escapeHtml(tr('↻ 刷新', '↻ Refresh'))}</button>
      </div>
      ${bodyHtml}
    `;

    popover.querySelector('#ag-remote-refresh')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void refreshRemotePairInfo(false);
    });
    popover.querySelectorAll('.ag-rp-ch-pill').forEach((pillBtn) => {
      pillBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const chKey = pillBtn.getAttribute('data-ch-key') || '';
        const canSelect = pillBtn.getAttribute('data-available') === 'true';
        if (!chKey || !canSelect) return;
        remotePairState.selectedChannelKey = chKey;
        saveSelectedRemoteChannelKey(chKey);
        remotePairState.copiedAt = 0;
        renderRemotePopoverContent(popover);
        positionRemotePopover();
      });
    });
    popover.querySelector('#ag-remote-copy')?.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const url = ep?.activeUrl;
      if (!url) return;
      const ok = await copyToClipboard(url);
      if (ok) {
        remotePairState.copiedAt = Date.now();
        renderRemotePopoverContent(popover);
        setTimeout(() => {
          if (remotePopoverOpen) renderRemotePopoverContent(popover);
        }, 2100);
      }
    });
  }

  function mergeLiteRemotePairData(prevData, nextData) {
    if (!nextData || typeof nextData !== 'object') return nextData;
    if (!prevData || typeof prevData !== 'object') return nextData;
    if (prevData.token && nextData.token && prevData.token !== nextData.token) return nextData;
    const merged = { ...nextData };
    if (!merged.qrSvg && prevData.qrSvg && prevData.url === merged.url) {
      merged.qrSvg = prevData.qrSvg;
    }
    if (Array.isArray(merged.channels) && Array.isArray(prevData.channels)) {
      merged.channels = merged.channels.map((ch) => {
        if (!ch || typeof ch !== 'object' || ch.qrSvg) return ch;
        const prevCh = prevData.channels.find((p) => p && p.key === ch.key && p.url && p.url === ch.url);
        return prevCh?.qrSvg ? { ...ch, qrSvg: prevCh.qrSvg } : ch;
      });
    }
    return merged;
  }

  async function refreshRemotePairInfo(resetToken = false, opts = {}) {
    const isLite = Boolean(opts?.lite) && !resetToken;
    if (disposed) return remotePairState;
    if (remotePairState.loading) {
      if (!isLite) {
        remotePairState.pendingFullRefresh = true;
        if (resetToken) remotePairState.pendingResetToken = true;
      }
      return remotePairState;
    }
    remotePairState.loading = true;
    remotePairState.loadingLite = isLite;
    remotePairState.error = '';
    const nodes = ensureQuotaStylesAndNodes();
    if (remotePopoverOpen && nodes?.remotePopover) {
      renderRemotePopoverContent(nodes.remotePopover);
      positionRemotePopover();
    }
    try {
      const res = await postToLiveHost('/remote-info', {
        resetToken: Boolean(resetToken),
        lite: isLite
      });
      if (res && res.disabled) {
        remotePairState.data = null;
        remotePairState.error = tr(
          '当前已禁用手机远程控制（启动参数已关闭远程功能，恢复后重启即可）',
          'Mobile remote access is disabled via startup flags'
        );
      } else if (res && res.ok && res.data) {
        remotePairState.data = isLite
          ? mergeLiteRemotePairData(remotePairState.data, res.data)
          : res.data;
        if (resetToken) showQuickToast(tr('已生成新配对密钥，旧链接已失效', 'New pair token generated; old links revoked'));
      } else {
        remotePairState.error = tr('连接本地服务失败，请确认 Antigravity 处于运行状态后重试', 'Failed to reach local service, ensure Antigravity is running');
      }
    } catch (err) {
      try { console.warn('AG Enhancer: refreshRemotePairInfo failed', err); } catch {}
      remotePairState.error = tr('获取配对二维码失败，请稍后重试', 'Failed to fetch pairing QR code, please retry');
    } finally {
      remotePairState.loading = false;
      remotePairState.loadingLite = false;
      updateRemoteBtnLanguage({ skipRender: true });
      const curNodes = ensureQuotaStylesAndNodes();
      if (remotePopoverOpen && curNodes?.remotePopover) {
        renderRemotePopoverContent(curNodes.remotePopover);
        positionRemotePopover();
      }
      scheduleTunnelStartingPoll();
      if (!disposed && remotePairState.pendingFullRefresh) {
        const needReset = Boolean(remotePairState.pendingResetToken);
        remotePairState.pendingFullRefresh = false;
        remotePairState.pendingResetToken = false;
        void refreshRemotePairInfo(needReset, { lite: false });
      }
    }
    return remotePairState;
  }

  function clearRemotePollTimer() {
    if (remotePollTimer) {
      clearInterval(remotePollTimer);
      remotePollTimer = null;
    }
  }

  function toggleRemotePopover(forceOpen) {
    const nodes = ensureQuotaStylesAndNodes();
    if (!nodes || !nodes.remotePopover) return;
    const isActuallyOpen = remotePopoverOpen && !nodes.remotePopover.hidden;
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !isActuallyOpen;
    remotePopoverOpen = nextOpen;
    nodes.remotePopover.hidden = !nextOpen;
    nodes.remoteBtn?.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    clearRemotePollTimer();

    if (nextOpen) {
      if (popoverOpen) {
        popoverOpen = false;
        nodes.popover.hidden = true;
        nodes.quotaBtn?.setAttribute('aria-expanded', 'false');
      }
      try {
        const pCtx = nodes.sr.getElementById('panel');
        const pTok = nodes.sr.getElementById('panel-tokens');
        const pSet = nodes.sr.getElementById('panel-settings');
        if (pCtx && !pCtx.hidden) pCtx.hidden = true;
        if (pTok && !pTok.hidden) pTok.hidden = true;
        if (pSet && !pSet.hidden) pSet.hidden = true;
        nodes.sr.getElementById('badge')?.setAttribute('aria-expanded', 'false');
        nodes.sr.getElementById('badge-speed')?.setAttribute('aria-expanded', 'false');
        nodes.sr.getElementById('badge-tokens')?.setAttribute('aria-expanded', 'false');
        nodes.sr.getElementById('badge-settings')?.setAttribute('aria-expanded', 'false');
      } catch {}
      renderRemotePopoverContent(nodes.remotePopover);
      positionRemotePopover();
      try { (globalThis.__AGContextMeter || window.__AGContextMeter)?.setHostElevated?.(true); } catch {}
      void refreshRemotePairInfo(false, { lite: false });
      remotePollTimer = setInterval(() => {
        if (!disposed && remotePopoverOpen && !remotePairState.loading && !remotePairState.tunnelBusy && !remotePairState.tunnelConfigOpen) {
          void refreshRemotePairInfo(false, { lite: false });
        }
      }, 4000);
    } else {
      remotePairState.tunnelConfigOpen = false;
      remotePairState.draftHost = null;
      remotePairState.draftToken = '';
      if (remotePairState.tunnelPollTimer) {
        clearTimeout(remotePairState.tunnelPollTimer);
        remotePairState.tunnelPollTimer = null;
      }
      try { (globalThis.__AGContextMeter || window.__AGContextMeter)?.setHostElevated?.(Boolean(popoverOpen || remotePopoverOpen)); } catch {}
    }
  }

  function onRemoteBtnClick(e) {
    e.stopPropagation();
    toggleRemotePopover();
  }

  function toggleQuotaPopover(forceOpen) {
    const nodes = ensureQuotaStylesAndNodes();
    if (!nodes) return;
    const isActuallyOpen = popoverOpen && !nodes.popover.hidden;
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !isActuallyOpen;
    popoverOpen = nextOpen;
    nodes.popover.hidden = !nextOpen;
    nodes.quotaBtn?.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');

    if (nextOpen) {
      if (remotePopoverOpen && nodes.remotePopover) {
        clearRemotePollTimer();
        if (remotePairState.tunnelPollTimer) {
          clearTimeout(remotePairState.tunnelPollTimer);
          remotePairState.tunnelPollTimer = null;
        }
        remotePopoverOpen = false;
        remotePairState.tunnelConfigOpen = false;
        remotePairState.draftHost = null;
        remotePairState.draftToken = '';
        nodes.remotePopover.hidden = true;
        nodes.remoteBtn?.setAttribute('aria-expanded', 'false');
      }
      // 避免与原有上下文面板重叠
      try {
        const pCtx = nodes.sr.getElementById('panel');
        const pTok = nodes.sr.getElementById('panel-tokens');
        const pSet = nodes.sr.getElementById('panel-settings');
        if (pCtx && !pCtx.hidden) pCtx.hidden = true;
        if (pTok && !pTok.hidden) pTok.hidden = true;
        if (pSet && !pSet.hidden) pSet.hidden = true;
        nodes.sr.getElementById('badge')?.setAttribute('aria-expanded', 'false');
        nodes.sr.getElementById('badge-speed')?.setAttribute('aria-expanded', 'false');
        nodes.sr.getElementById('badge-tokens')?.setAttribute('aria-expanded', 'false');
        nodes.sr.getElementById('badge-settings')?.setAttribute('aria-expanded', 'false');
      } catch {}
      renderQuotaPopoverContent(nodes.popover);
      positionQuotaPopover();
      try { (globalThis.__AGContextMeter || window.__AGContextMeter)?.setHostElevated?.(true); } catch {}
      void refreshQuota();
    } else {
      if (remotePairState.tunnelPollTimer) {
        clearTimeout(remotePairState.tunnelPollTimer);
        remotePairState.tunnelPollTimer = null;
      }
      try { (globalThis.__AGContextMeter || window.__AGContextMeter)?.setHostElevated?.(Boolean(popoverOpen || remotePopoverOpen)); } catch {}
    }
  }

  function onQuotaBtnClick(e) {
    e.stopPropagation();
    toggleQuotaPopover();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderQuotaPopoverContent(popover) {
    if (!popover) return;
    const g = quotaState.gemini;
    const c = quotaState.claude;
    const activeKey = quotaState.activePoolKey;
    const modelName = quotaState.activeModelText || tr('未检测到模型', 'No model detected');

    const computeWindowPaceStatus = (bucket, windowMs, windowNameZh, windowNameEn) => {
      if (!bucket || bucket.disabled || typeof bucket.remainingFraction !== 'number' || !Number.isFinite(bucket.remainingFraction)) return null;
      if (!bucket.resetTime || !(windowMs > 0)) return null;
      const resetMs = new Date(bucket.resetTime).getTime();
      if (!Number.isFinite(resetMs)) return null;
      const remainingMs = resetMs - Date.now();
      if (remainingMs <= 0 || remainingMs > windowMs + 60000) return null;
      const expectedRemaining = Math.max(0, Math.min(1, remainingMs / windowMs));
      const actualRemaining = Math.max(0, Math.min(1, bucket.remainingFraction));
      const expectedPct = expectedRemaining * 100;
      const actualPct = actualRemaining * 100;
      const elapsedPct = Math.max(0, Math.min(100, (1 - expectedRemaining) * 100));
      const deltaPct = actualPct - expectedPct;
      const expRound = Math.round(expectedPct);
      const absRound = Math.round(Math.abs(deltaPct));
      let level = 'ok';
      let labelText = '';
      if (deltaPct >= -0.05) {
        level = 'ok';
        labelText = absRound === 0
          ? tr(`应剩 ${expRound}% · 同步`, `Target ${expRound}% · On pace`)
          : tr(`应剩 ${expRound}% · 富余 ${absRound}%`, `Target ${expRound}% · +${absRound}%`);
      } else if (deltaPct > -10) {
        level = 'warn';
        labelText = tr(`应剩 ${expRound}% · 偏快 ${Math.max(1, absRound)}%`, `Target ${expRound}% · -${Math.max(1, absRound)}%`);
      } else {
        level = 'over';
        labelText = tr(`应剩 ${expRound}% · 超标 ${absRound}%`, `Target ${expRound}% · Over ${absRound}%`);
      }
      const tooltip = tr(
        `按 ${windowNameZh}匀速：周期已过 ${elapsedPct.toFixed(1)}%，此刻应剩 ${expectedPct.toFixed(1)}%；当前剩 ${actualPct.toFixed(1)}%，${deltaPct >= 0 ? '富余' : '超标'} ${Math.abs(deltaPct).toFixed(1)}%`,
        `${windowNameEn} pace: ${elapsedPct.toFixed(1)}% elapsed, target ${expectedPct.toFixed(1)}% left; actual ${actualPct.toFixed(1)}% (${deltaPct >= 0 ? '+' : '-'}${Math.abs(deltaPct).toFixed(1)}%)`
      );
      return { expectedPct, deltaPct, level, labelText, tooltip };
    };

    const renderWindowRow = (label, bucket, opts = {}) => {
      if (!bucket) return '';
      if (bucket.disabled) {
        return `
        <div class="ag-qp-subrow" style="opacity:0.62">
          <div class="ag-qp-subhead">
            <span class="ag-qp-sublabel">${escapeHtml(label)}</span>
            <span class="ag-qp-subpct" style="color:var(--ag-text-muted,#8e8e93)">${escapeHtml(tr('已由周限额接管', 'Paused (weekly active)'))}</span>
          </div>
        </div>
      `;
      }
      const bFrac = bucket.remainingFraction;
      const bPctInt = typeof bFrac === 'number' ? Math.max(0, Math.min(100, bFrac * 100)) : 0;
      const bColor = getQuotaColor(bFrac);
      const bPctText = formatPctOne(bFrac);
      const bResetText = bucket.resetTime ? formatResetCountdownZh(bucket.resetTime) : tr('暂无重置时间信息', 'Reset time unknown');
      const pace = opts.windowMs > 0
        ? computeWindowPaceStatus(bucket, opts.windowMs, opts.windowNameZh || '', opts.windowNameEn || '')
        : null;
      return `
        <div class="ag-qp-subrow"${pace ? ` title="${escapeHtml(pace.tooltip)}"` : ''}>
          <div class="ag-qp-subhead">
            <span class="ag-qp-sublabel">${escapeHtml(label)}</span>
            <span class="ag-qp-subpct" style="color:${bColor}">${escapeHtml(bPctText)}</span>
          </div>
          <div class="ag-qp-bar">
            <div class="ag-qp-bar-track"><div class="ag-qp-bar-fill" style="width:${bPctInt.toFixed(1)}%;background:${bColor}"></div></div>
            ${pace ? `<div class="ag-qp-pace-marker is-${pace.level}" style="left:${pace.expectedPct.toFixed(1)}%"></div>` : ''}
          </div>
          <div class="ag-qp-reset-row">
            <span class="ag-qp-reset">${escapeHtml(bResetText)}</span>
            ${pace ? `<span class="ag-qp-pace-tag is-${pace.level}">${escapeHtml(pace.labelText)}</span>` : ''}
          </div>
        </div>
      `;
    };

    const renderPoolCard = (title, pool, isActive) => {
      const frac = pool?.remainingFraction;
      const pctInt = typeof frac === 'number' ? Math.max(0, Math.min(100, frac * 100)) : 0;
      const color = getQuotaColor(frac);
      const pctText = formatPctOne(frac);
      const resetText = pool?.resetTime ? formatResetCountdownZh(pool.resetTime) : tr('暂无重置时间信息', 'Reset time unknown');
      const hasDualWindows = Boolean(pool?.fiveHour || pool?.weekly);
      const bodyHtml = hasDualWindows
        ? `
          <div class="ag-qp-subrows">
            ${pool?.fiveHour ? renderWindowRow(tr('5 小时限额', '5h Limit'), pool.fiveHour, { windowMs: 5 * 60 * 60 * 1000, windowNameZh: '5 小时', windowNameEn: '5h' }) : ''}
            ${pool?.weekly ? renderWindowRow(tr('每周限额', 'Weekly Limit'), pool.weekly, { windowMs: 7 * 24 * 60 * 60 * 1000, windowNameZh: '7 天', windowNameEn: '7-day' }) : ''}
          </div>
        `
        : `
          <div class="ag-qp-bar">
            <div class="ag-qp-bar-track"><div class="ag-qp-bar-fill" style="width:${pctInt.toFixed(1)}%;background:${color}"></div></div>
          </div>
          <div class="ag-qp-reset">${escapeHtml(resetText)}</div>
        `;
      return `
        <div class="ag-qp-card${isActive ? ' is-active' : ''}">
          <div class="ag-qp-row">
            <span class="ag-qp-pool-name">
              <span>${escapeHtml(title)}</span>
              ${isActive ? `<span class="ag-qp-active-tag">${tr('当前', 'Active')}</span>` : ''}
            </span>
            ${hasDualWindows ? '' : `<span class="ag-qp-pct" style="color:${color}">${escapeHtml(pctText)}</span>`}
          </div>
          ${bodyHtml}
        </div>
      `;
    };

    function resolvePopoverPlanPools() {
      const histPlan = window.__AGContextMeterHistory?.planStatus || {};
      const liveSettings = window.__AGContextMeter?.getPlanSettings?.() || {};
      const mergedPlan = {
        tierKey: histPlan.tierKey || (liveSettings.ultraSubTier ? 'ultra' : ''),
        tierName: (liveSettings.tierName && liveSettings.tierName !== '未知') ? liveSettings.tierName : (histPlan.tierName || ''),
        ultraSubTier: liveSettings.ultraSubTier || histPlan.ultraSubTier || null,
        ultraSubTierSpec: histPlan.ultraSubTierSpec || null,
        promptCredits: quotaState.promptCredits || histPlan.promptCredits || null,
        flowCredits: quotaState.flowCredits || histPlan.flowCredits || null
      };
      const coreRef = (typeof __AGContextMeterCore !== 'undefined' ? __AGContextMeterCore : null) || window.__AGContextMeterCore;
      if (coreRef && typeof coreRef.resolvePlanQuotaPools === 'function') {
        return coreRef.resolvePlanQuotaPools(mergedPlan);
      }
      const tk = String(mergedPlan.tierKey || '').toLowerCase();
      const st = String(mergedPlan.ultraSubTier || '').toLowerCase();
      if (tk === 'ultra' && st === '20x') {
        return { subGroupLabel: 'Google AI Ultra · 20x 档位', promptPoolText: '20× Pro 配额（5h 滚动窗口 + 周限额）', flowPoolText: '25,000 套餐月积分 / 月' };
      }
      if (tk === 'ultra' && st === '5x') {
        return { subGroupLabel: 'Google AI Ultra · 5x 档位', promptPoolText: '5× Pro 配额（5h 滚动窗口 + 周限额）', flowPoolText: '10,000 套餐月积分 / 月' };
      }
      if (tk === 'ultra') {
        return { subGroupLabel: 'Google AI Ultra · 待选档位', promptPoolText: '5× ~ 20× Pro 配额（请选 5x / 20x）', flowPoolText: '10,000 ~ 25,000 套餐月积分 / 月' };
      }
      if (tk === 'pro') {
        return { subGroupLabel: 'Google AI Pro · 1x 标准档', promptPoolText: '1× Pro 基准配额（5h 滚动窗口 + 周限额）', flowPoolText: '1,000 套餐月积分 / 月' };
      }
      if (tk === 'plus') {
        return { subGroupLabel: 'Google AI Plus · 基础档', promptPoolText: 'Plus 基础配额', flowPoolText: '200 套餐月积分 / 月' };
      }
      if (tk === 'free') {
        return { subGroupLabel: 'Google AI Free · 免费档', promptPoolText: '免费基础配额', flowPoolText: '100 体验积分 / 月' };
      }
      return null;
    }

    const qpd = resolvePopoverPlanPools();
    const creditsRows = [];
    if (qpd) {
      creditsRows.push(`
        <div class="ag-qp-credit-row">
          <span>${tr('当前套餐档位', 'Plan Tier')}</span>
          <strong>${escapeHtml(qpd.subGroupLabel)}</strong>
        </div>
        <div class="ag-qp-credit-row">
          <span>${tr('Prompt 额度池', 'Prompt Pool')}</span>
          <strong>${escapeHtml(qpd.promptPoolText)}</strong>
        </div>
        <div class="ag-qp-credit-row">
          <span>${tr('Flow 额度池', 'Flow Pool')}</span>
          <strong>${escapeHtml(qpd.flowPoolText)}</strong>
        </div>
      `);
    } else {
      if (quotaState.promptCredits) {
        const pc = quotaState.promptCredits;
        creditsRows.push(`
          <div class="ag-qp-credit-row">
            <span>${tr('Prompt 额度池', 'Prompt Pool')}</span>
            <strong>${pc.available}${pc.monthly ? ` / ${pc.monthly}` : ''}</strong>
          </div>
        `);
      }
      if (quotaState.flowCredits) {
        const fc = quotaState.flowCredits;
        creditsRows.push(`
          <div class="ag-qp-credit-row">
            <span>${tr('Flow 额度池', 'Flow Pool')}</span>
            <strong>${fc.available}${fc.monthly ? ` / ${fc.monthly}` : ''}</strong>
          </div>
        `);
      }
    }

    const subGroups = Array.isArray(quotaState.subGroups) ? quotaState.subGroups : [];
    const modelLower = String(modelName || '').toLowerCase();
    const poolCardsHtml = subGroups.length > 0
      ? subGroups.map((sg) => {
          const dispLower = String(sg.displayName || '').toLowerCase();
          const isMatch = (dispLower.includes('flash') && modelLower.includes('flash'))
            || (dispLower.includes('pro') && (modelLower.includes('pro') || modelLower.includes('argon') || modelLower.includes('gemini 4')))
            || (sg.poolKey === activeKey && !subGroups.some((o) => o !== sg && o.poolKey === sg.poolKey));
          return renderPoolCard(sg.displayName, sg, isMatch);
        }).join('')
      : `${renderPoolCard(tr('Gemini 4 / 3.8 配额池', 'Gemini 4 / 3.8 Pool'), g, activeKey === 'gemini')}${renderPoolCard(tr('Claude 5.5 / GPT 配额池', 'Claude 5.5 / GPT Pool'), c, activeKey === 'claude')}`;

    const updatedStr = quotaState.lastFetchedAt
      ? `${tr('上次刷新：', 'Updated: ')}${new Date(quotaState.lastFetchedAt).toLocaleTimeString(uiLang === 'en' ? 'en-US' : 'zh-CN', { hour12: false })}`
      : (quotaState.error || tr('等待数据…', 'Waiting for data…'));

    popover.innerHTML = `
      <div class="ag-qp-header">
        <span class="ag-qp-title">${tr('模型剩余配额实时看板', 'Model Quota Live')}</span>
        <button id="ag-quota-refresh" class="ag-qp-refresh" type="button" ${quotaState.loading ? 'disabled' : ''}>${quotaState.loading ? `<span class="ag-rp-spin" aria-hidden="true"></span>${escapeHtml(tr('刷新中…', 'Refreshing…'))}` : escapeHtml(tr('↻ 刷新', '↻ Refresh'))}</button>
      </div>
      <div class="ag-qp-model">
        <span>${tr('当前选中模型', 'Active Model')}</span>
        <strong>${escapeHtml(modelName)}</strong>
      </div>
      ${poolCardsHtml}
      <div class="ag-qp-footer">
        ${creditsRows.join('')}
        <div>${escapeHtml(updatedStr)}</div>
      </div>
    `;

    const refreshBtn = popover.querySelector('#ag-quota-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void refreshQuota();
      });
    }
  }

  function renderQuotaUI() {
    if (disposed) return;
    const nodes = ensureQuotaStylesAndNodes();
    if (!nodes) return;
    const { host, sr, quotaBtn, popover } = nodes;
    if (!quotaBtn) return;

    quotaState.activeModelText = detectCurrentModelText();
    quotaState.activePoolKey = classifyModelPoolKey(quotaState.activeModelText);

    const resolveTopbarQuotaFraction = (pool) => (
      typeof pool?.weekly?.remainingFraction === 'number' && Number.isFinite(pool.weekly.remainingFraction)
        ? pool.weekly.remainingFraction
        : pool?.remainingFraction
    );
    const gFrac = resolveTopbarQuotaFraction(quotaState.gemini);
    const cFrac = resolveTopbarQuotaFraction(quotaState.claude);
    const activeFrac = quotaState.activePoolKey === 'claude' ? cFrac : gFrac;
    const dotColor = getQuotaColor(activeFrac);

    const dotEl = sr.getElementById('ag-quota-dot');
    const textEl = sr.getElementById('ag-quota-text');
    if (dotEl) {
      dotEl.style.background = dotColor;
      dotEl.style.boxShadow = '';
    }

    const layoutMode = host.getAttribute('data-layout') || 'wide';
    const gStr = formatPctInt(gFrac);
    const cStr = formatPctInt(cFrac);
    let badgeText = '';
    if (layoutMode === 'wide') {
      badgeText = quotaState.activePoolKey === 'claude'
        ? `C ${cStr} · G ${gStr}`
        : `G ${gStr} · C ${cStr}`;
    } else {
      badgeText = `${tr('配额', 'Quota')} ${formatPctInt(activeFrac)}`;
    }
    if (textEl && textEl.textContent !== badgeText) {
      textEl.textContent = badgeText;
    }

    const formatPoolTooltip = (label, pool, fallbackFrac) => {
      const hasDual = Boolean(pool?.fiveHour || pool?.weekly);
      if (hasDual) {
        const s5 = pool?.fiveHour && !pool.fiveHour.disabled ? `5h ${formatPctOne(pool.fiveHour.remainingFraction)}` : '';
        const sw = pool?.weekly && !pool.weekly.disabled ? `${tr('周', 'Wk')} ${formatPctOne(pool.weekly.remainingFraction)}` : '';
        const detail = [s5, sw].filter(Boolean).join(' · ') || formatPctOne(fallbackFrac);
        const tightReset = pool?.resetTime ? formatResetCountdownZh(pool.resetTime) : tr('未知', 'Unknown');
        return `${label}: ${detail}（${tightReset}）`;
      }
      const tip = pool?.resetTime ? formatResetCountdownZh(pool.resetTime) : tr('未知', 'Unknown');
      return `${label}: ${formatPctOne(fallbackFrac)} (${tip})`;
    };
    quotaBtn.title = `${formatPoolTooltip('Gemini 4/3.8', quotaState.gemini, gFrac)}\n${formatPoolTooltip('Claude/GPT', quotaState.claude, cFrac)}\n${tr('点击查看完整配额面板', 'Click to view full quota details')}`;

    if (popoverOpen && popover && !popover.hidden) {
      renderQuotaPopoverContent(popover);
      positionQuotaPopover();
    }
  }

  // ==================== 输入框快捷胶囊栏 ====================

  function ensureDocStyle() {
    if (!document.head) return;
    let styleEl = document.getElementById(DOC_STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = DOC_STYLE_ID;
      styleEl.textContent = `
        @keyframes ag-pop-in {
          from { opacity: 0; transform: translateY(3px) scale(0.985); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes ag-toast-in {
          from { opacity: 0; transform: translateY(3px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        #${QUICK_BAR_ID} {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 6px;
          padding: 0 2px 6px 2px;
          width: 100%;
          box-sizing: border-box;
          user-select: none;
          -webkit-user-select: none;
        }
        #${QUICK_BAR_ID} .ag-qcap-btn {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          height: 26px;
          padding: 0 9px;
          border-radius: 6px;
          font-size: 12px;
          font-weight: 500;
          line-height: 1;
          white-space: nowrap;
          font-variant-numeric: tabular-nums;
          cursor: pointer;
          border: 1px solid rgba(255, 255, 255, 0.12);
          background: rgba(255, 255, 255, 0.06);
          color: rgba(244, 244, 245, 0.88);
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${QUICK_BAR_ID} .ag-qcap-btn:not(.ag-ns-accept) {
          max-width: 180px;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        #${QUICK_BAR_ID} .ag-qcap-label {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #${QUICK_BAR_ID} .ag-qcap-btn:hover:not(:disabled) {
          background: rgba(255, 255, 255, 0.13);
          border-color: rgba(255, 255, 255, 0.24);
          color: #ffffff;
        }
        #${QUICK_BAR_ID} .ag-qcap-btn:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        #${QUICK_BAR_ID} .ag-qcap-btn[data-sending="true"] {
          opacity: 0.62;
          cursor: progress;
          pointer-events: none;
        }
        #${QUICK_BAR_ID} .ag-qcap-btn:focus-visible {
          outline: 2px solid var(--ag-effective-accent, #a78bfa);
          outline-offset: 2px;
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn:focus-visible {
          outline-color: var(--ag-effective-accent, #7c3aed);
        }
        #${QUICK_BAR_ID} .ag-qcap-btn[data-active="true"] {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-effective-accent, #a78bfa);
        }
        #${QUICK_BAR_ID} .ag-qcap-btn[data-active="true"]:hover:not(:disabled) {
          background: var(--ag-accent-bg-hover, rgba(167, 139, 250, 0.24));
          border-color: var(--ag-accent-border-hover, rgba(167, 139, 250, 0.56));
          color: var(--ag-effective-accent, #a78bfa);
        }
        #${QUICK_BAR_ID} .ag-qcap-btn[data-auto-send="true"]::after {
          content: '↵';
          font-size: 10.5px;
          font-weight: 600;
          opacity: 0.78;
          color: var(--ag-effective-accent, #a78bfa);
          margin-left: 1px;
          flex-shrink: 0;
        }
        #${QUICK_BAR_ID} .ag-qcap-btn[data-risk="warn"] {
          border-color: rgba(245, 158, 11, 0.55);
          background: rgba(245, 158, 11, 0.14);
          color: #fbbf24;
        }
        #${QUICK_BAR_ID} .ag-qcap-btn[data-risk="danger"] {
          border-color: rgba(239, 68, 68, 0.65);
          background: rgba(239, 68, 68, 0.16);
          color: #f87171;
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn {
          border-color: rgba(0, 0, 0, 0.11);
          background: rgba(0, 0, 0, 0.045);
          color: rgba(24, 24, 27, 0.86);
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn:hover:not(:disabled) {
          background: rgba(0, 0, 0, 0.09);
          border-color: rgba(0, 0, 0, 0.2);
          color: #09090b;
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn[data-active="true"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn[data-active="true"]:hover:not(:disabled) {
          background: var(--ag-accent-bg-hover, rgba(124, 58, 237, 0.18));
          border-color: var(--ag-accent-border-hover, rgba(124, 58, 237, 0.48));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn[data-auto-send="true"]::after {
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn[data-risk="warn"] {
          border-color: rgba(217, 119, 6, 0.55);
          background: rgba(245, 158, 11, 0.12);
          color: #b45309;
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-btn[data-risk="danger"] {
          border-color: rgba(220, 38, 38, 0.6);
          background: rgba(239, 68, 68, 0.12);
          color: #dc2626;
        }
        #${QUICK_BAR_ID} .ag-qcap-right-slot {
          margin-left: auto;
          display: inline-flex;
          align-items: center;
          justify-content: flex-end;
          gap: 6px;
          min-width: 0;
          max-width: 100%;
          flex: 0 1 auto;
        }
        #${QUICK_BAR_ID} .ag-qcap-right-slot[data-toast-active="true"] #${NEXT_STEP_GHOST_ID} {
          display: none !important;
        }
        #${QUICK_BAR_ID} .ag-qcap-toast {
          display: none;
          height: 24px;
          line-height: 22px;
          padding: 0 9px;
          box-sizing: border-box;
          border-radius: 999px;
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.30));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.12));
          font-size: 12px;
          font-weight: 500;
          color: var(--ag-effective-accent, #a78bfa);
          pointer-events: none;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          max-width: min(520px, 60vw);
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-toast {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.26));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.08));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${QUICK_BAR_ID} .ag-qcap-toast[data-tone="error"] {
          border-color: rgba(239, 68, 68, 0.45);
          background: rgba(239, 68, 68, 0.14);
          color: #f87171;
          pointer-events: auto;
          user-select: text;
          cursor: text;
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] .ag-qcap-toast[data-tone="error"] {
          border-color: rgba(220, 38, 38, 0.36);
          background: rgba(220, 38, 38, 0.09);
          color: #dc2626;
        }
        #${QUICK_BAR_ID} .ag-qcap-toast[data-visible="true"] {
          display: inline-block;
          animation: ag-toast-in 0.16s cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        [data-ag-risk-card="high"] {
          border: 1.5px solid rgba(239, 68, 68, 0.78) !important;
          background: rgba(239, 68, 68, 0.06) !important;
          border-radius: 8px !important;
        }
        .ag-risk-banner {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 4px 8px;
          margin-bottom: 6px;
          border-radius: 6px;
          background: rgba(239, 68, 68, 0.16);
          border: 1px solid rgba(239, 68, 68, 0.45);
          color: #fca5a5;
          font-size: 12px;
          font-weight: 600;
          line-height: 1.35;
        }
        .ag-risk-banner[data-ag-theme="light"] {
          background: rgba(220, 38, 38, 0.1);
          border-color: rgba(220, 38, 38, 0.4);
          color: #b91c1c;
        }
        #${CHAT_NAV_ID} {
          position: fixed;
          z-index: 8;
          display: flex;
          flex-direction: column;
          align-items: stretch;
          gap: 2px;
          padding: 4px;
          border-radius: 10px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          background: rgba(18, 18, 22, 0.88);
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 8px 24px rgba(0, 0, 0, 0.34);
          opacity: 0.84;
          transition: opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${CHAT_NAV_ID}:hover {
          opacity: 1;
          border-color: rgba(255, 255, 255, 0.13);
        }
        #${CHAT_NAV_ID}[hidden] {
          display: none !important;
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"] {
          border-color: rgba(0, 0, 0, 0.08);
          background: rgba(255, 255, 255, 0.92);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 8px 24px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.04);
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"]:hover {
          border-color: rgba(0, 0, 0, 0.13);
        }
        #${CHAT_NAV_ID} .ag-nav-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          width: 28px;
          height: 28px;
          padding: 0;
          border-radius: 6px;
          border: none;
          box-shadow: none;
          background: transparent;
          color: rgba(228, 228, 231, 0.82);
          font-size: 12px;
          font-weight: 500;
          line-height: 1;
          white-space: nowrap;
          cursor: pointer;
          transition: background-color 0.14s cubic-bezier(0.22, 1, 0.36, 1), color 0.14s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${CHAT_NAV_ID}:hover .ag-nav-btn {
          width: auto;
          padding: 0 8px;
          justify-content: flex-start;
        }
        #${CHAT_NAV_ID} .ag-nav-icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 15px;
          height: 15px;
          flex-shrink: 0;
          color: rgba(161, 161, 170, 0.92);
          transition: color 0.14s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${CHAT_NAV_ID} .ag-nav-svg {
          width: 14px;
          height: 14px;
          display: block;
          flex-shrink: 0;
        }
        #${CHAT_NAV_ID} .ag-nav-label {
          display: none;
        }
        #${CHAT_NAV_ID}:hover .ag-nav-label {
          display: inline;
        }
        #${CHAT_NAV_ID} .ag-nav-btn:hover {
          background: rgba(255, 255, 255, 0.08);
          color: #fafafa;
        }
        #${CHAT_NAV_ID} .ag-nav-btn:hover .ag-nav-icon {
          color: #fafafa;
        }
        #${CHAT_NAV_ID} .ag-nav-btn:active:not(:disabled) {
          background: rgba(255, 255, 255, 0.13);
          transform: scale(0.975) translateY(0.5px);
        }
        #${CHAT_NAV_ID} .ag-nav-btn:focus-visible {
          outline: 2px solid var(--ag-effective-accent, #a78bfa);
          outline-offset: 2px;
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"] .ag-nav-btn {
          background: transparent;
          color: rgba(39, 39, 42, 0.86);
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"] .ag-nav-icon {
          color: rgba(113, 113, 122, 0.95);
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"] .ag-nav-btn:hover {
          background: rgba(0, 0, 0, 0.06);
          color: #09090b;
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"] .ag-nav-btn:hover .ag-nav-icon {
          color: #09090b;
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"] .ag-nav-btn:active:not(:disabled) {
          background: rgba(0, 0, 0, 0.1);
          transform: scale(0.975) translateY(0.5px);
        }
        #${CHAT_NAV_ID}[data-ag-theme="light"] .ag-nav-btn:focus-visible {
          outline-color: var(--ag-effective-accent, #7c3aed);
        }
        #${FILE_EDITOR_CONTROLS_ID} {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          margin-right: 4px;
          app-region: no-drag;
          -webkit-app-region: no-drag;
        }
        #${FILE_EDITOR_CONTROLS_ID} .ag-fedit-btn {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          height: 26px;
          padding: 0 8px;
          border-radius: 6px;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(255, 255, 255, 0.07);
          color: rgba(244, 244, 245, 0.92);
          font-size: 12px;
          font-weight: 500;
          line-height: 1;
          white-space: nowrap;
          cursor: pointer;
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${FILE_EDITOR_CONTROLS_ID} .ag-fedit-btn:hover:not(:disabled) {
          background: rgba(255, 255, 255, 0.15);
          border-color: rgba(255, 255, 255, 0.28);
          color: #ffffff;
        }
        #${FILE_EDITOR_CONTROLS_ID} .ag-fedit-btn:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        #${FILE_EDITOR_CONTROLS_ID} .ag-fedit-btn:focus-visible {
          outline: 2px solid var(--ag-effective-accent, #a78bfa);
          outline-offset: 2px;
        }
        #${FILE_EDITOR_CONTROLS_ID}[data-ag-theme="light"] .ag-fedit-btn:focus-visible {
          outline-color: var(--ag-effective-accent, #7c3aed);
        }
        #${FILE_EDITOR_CONTROLS_ID} .ag-fedit-btn[data-primary="true"] {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-effective-accent, #a78bfa);
        }
        #${FILE_EDITOR_CONTROLS_ID} .ag-fedit-btn[data-primary="true"]:hover:not(:disabled) {
          background: var(--ag-accent-bg-hover, rgba(167, 139, 250, 0.24));
          border-color: var(--ag-accent-border-hover, rgba(167, 139, 250, 0.56));
        }
        #${FILE_EDITOR_CONTROLS_ID}[data-ag-theme="light"] .ag-fedit-btn {
          border-color: rgba(0, 0, 0, 0.12);
          background: rgba(0, 0, 0, 0.05);
          color: rgba(24, 24, 27, 0.9);
        }
        #${FILE_EDITOR_CONTROLS_ID}[data-ag-theme="light"] .ag-fedit-btn:hover:not(:disabled) {
          background: rgba(0, 0, 0, 0.1);
          color: #09090b;
        }
        #${FILE_EDITOR_CONTROLS_ID}[data-ag-theme="light"] .ag-fedit-btn[data-primary="true"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${FILE_EDITOR_CONTROLS_ID}[data-ag-theme="light"] .ag-fedit-btn[data-primary="true"]:hover:not(:disabled) {
          background: var(--ag-accent-bg-hover, rgba(124, 58, 237, 0.18));
          border-color: var(--ag-accent-border-hover, rgba(124, 58, 237, 0.48));
        }
        [data-ag-editor-host="1"] {
          display: flex !important;
          flex-direction: column !important;
          height: 100% !important;
          min-height: 0 !important;
        }
        #${FILE_EDITOR_WRAP_ID} {
          display: flex;
          flex-direction: column;
          flex: 1 1 auto;
          width: 100%;
          height: 100%;
          min-height: 0;
          background: rgba(24, 24, 27, 0.96);
          color: #e4e4e7;
        }
        #${FILE_EDITOR_WRAP_ID}[data-ag-theme="light"] {
          background: #ffffff;
          color: #18181b;
        }
        #${FILE_EDITOR_WRAP_ID} .ag-fedit-statusbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 6px 12px;
          font-size: 12px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.09);
          background: rgba(255, 255, 255, 0.03);
          color: #a1a1aa;
          flex-shrink: 0;
        }
        #${FILE_EDITOR_WRAP_ID}[data-ag-theme="light"] .ag-fedit-statusbar {
          border-bottom-color: rgba(0, 0, 0, 0.08);
          background: rgba(0, 0, 0, 0.025);
          color: #52525b;
        }
        #${FILE_EDITOR_WRAP_ID} #ag-inline-file-textarea {
          flex: 1 1 auto;
          width: 100%;
          min-height: 0;
          padding: 14px 16px;
          border: none;
          resize: none;
          box-sizing: border-box;
          background: transparent;
          color: inherit;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
          font-size: 13px;
          line-height: 1.65;
          tab-size: 2;
        }
        #${FILE_EDITOR_WRAP_ID} #ag-inline-file-textarea:focus-visible {
          outline: 1.5px solid var(--ag-effective-accent, #a78bfa);
          outline-offset: -2px;
        }
        #${FILE_EDITOR_WRAP_ID}[data-ag-theme="light"] #ag-inline-file-textarea:focus-visible {
          outline-color: var(--ag-effective-accent, #7c3aed);
        }
        html[data-ag-cmd-down="1"] a[href^="http://"],
        html[data-ag-cmd-down="1"] a[href^="https://"],
        html[data-ag-cmd-down="1"] a[href^="mailto:"],
        html[data-ag-cmd-down="1"] code {
          cursor: pointer !important;
        }
        html[data-ag-cmd-down="1"] a[href^="http://"]:hover,
        html[data-ag-cmd-down="1"] a[href^="https://"]:hover {
          text-decoration: underline !important;
        }
        [data-testid="conversation-row-sidebar"][data-ag-shortcut] {
          position: relative !important;
        }
        html[data-ag-cmd-down="1"] [data-testid="conversation-row-sidebar"][data-ag-shortcut]::after {
          content: attr(data-ag-shortcut);
          position: static;
          flex-shrink: 0;
          align-self: center;
          margin-left: 6px;
          order: 99;
          padding: 1px 5px;
          border-radius: 4px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11px;
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          line-height: 15px;
          letter-spacing: 0.2px;
          color: #e4e4e7;
          background: rgba(24, 24, 27, 0.88);
          border: 1px solid rgba(255, 255, 255, 0.18);
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
          pointer-events: none;
        }
        html.light[data-ag-cmd-down="1"] [data-testid="conversation-row-sidebar"][data-ag-shortcut]::after,
        html[data-theme="light"][data-ag-cmd-down="1"] [data-testid="conversation-row-sidebar"][data-ag-shortcut]::after,
        html[data-ag-cmd-down="1"] body[data-agy-theme]:not(.dark) [data-testid="conversation-row-sidebar"][data-ag-shortcut]::after {
          color: #18181b;
          background: rgba(255, 255, 255, 0.94);
          border-color: rgba(24, 24, 27, 0.16);
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
        }
        html[data-ag-cmd-down="1"] [data-testid="conversation-row-sidebar"][data-ag-shortcut] > div:has(.agy-row-status, .agy-row-actions, .agy-row-shortcut-badge),
        html[data-ag-cmd-down="1"] [data-testid="conversation-row-sidebar"][data-ag-shortcut] .agy-row-status,
        html[data-ag-cmd-down="1"] [data-testid="conversation-row-sidebar"][data-ag-shortcut] .agy-row-actions,
        html[data-ag-cmd-down="1"] [data-testid="conversation-row-sidebar"] .agy-row-shortcut-badge,
        [data-sidebar-modifier-held="true"] [data-testid="conversation-row-sidebar"] .agy-row-shortcut-badge,
        [data-testid="conversation-row-sidebar"] [data-testid="sidebar-row-shortcut-badge"] {
          display: none !important;
          opacity: 0 !important;
          pointer-events: none !important;
        }
        #${SIDEBAR_FOLDERS_SECTION_ID} .ag-sf-conv-row[data-ag-shortcut],
        #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut] {
          position: relative !important;
        }
        html[data-ag-cmd-down="1"] #${SIDEBAR_FOLDERS_SECTION_ID} .ag-sf-conv-row[data-ag-shortcut]::after,
        html[data-ag-cmd-down="1"] #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut]::after {
          content: attr(data-ag-shortcut);
          position: static;
          flex-shrink: 0;
          margin-left: 2px;
          padding: 1px 5px;
          border-radius: 4px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11px;
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          line-height: 15px;
          letter-spacing: 0.2px;
          color: #e4e4e7;
          background: rgba(24, 24, 27, 0.88);
          border: 1px solid rgba(255, 255, 255, 0.18);
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
          pointer-events: none;
        }
        html[data-ag-cmd-down="1"] #${SIDEBAR_FOLDERS_SECTION_ID}[data-ag-theme="light"] .ag-sf-conv-row[data-ag-shortcut]::after,
        html[data-ag-cmd-down="1"] #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="light"] .ag-pg-crow[data-ag-shortcut]::after,
        html.light[data-ag-cmd-down="1"] #${SIDEBAR_FOLDERS_SECTION_ID} .ag-sf-conv-row[data-ag-shortcut]::after,
        html.light[data-ag-cmd-down="1"] #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut]::after,
        html[data-theme="light"][data-ag-cmd-down="1"] #${SIDEBAR_FOLDERS_SECTION_ID} .ag-sf-conv-row[data-ag-shortcut]::after,
        html[data-theme="light"][data-ag-cmd-down="1"] #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut]::after,
        html[data-ag-cmd-down="1"] body[data-agy-theme]:not(.dark) #${SIDEBAR_FOLDERS_SECTION_ID} .ag-sf-conv-row[data-ag-shortcut]::after,
        html[data-ag-cmd-down="1"] body[data-agy-theme]:not(.dark) #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut]::after {
          color: #18181b;
          background: rgba(255, 255, 255, 0.94);
          border-color: rgba(24, 24, 27, 0.16);
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
        }
        @keyframes ag-enh-spin {
          to { transform: rotate(360deg); }
        }
        #${NEXT_STEP_GHOST_ID} {
          display: inline-flex;
          align-items: center;
          justify-content: flex-end;
          gap: 5px;
          min-width: 0;
          max-width: 100%;
        }
        #${NEXT_STEP_GHOST_ID}[hidden] {
          display: none !important;
        }
        #${QUICK_BAR_ID} #${NEXT_STEP_GHOST_ID} .ag-ns-accept {
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-effective-accent, #a78bfa);
          max-width: 100%;
          min-width: 0;
        }
        #${QUICK_BAR_ID} #${NEXT_STEP_GHOST_ID} .ag-ns-accept:hover:not(:disabled) {
          border-color: var(--ag-accent-border-hover, rgba(167, 139, 250, 0.56));
          background: var(--ag-accent-bg-hover, rgba(167, 139, 250, 0.24));
          color: #ffffff;
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] #${NEXT_STEP_GHOST_ID} .ag-ns-accept {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] #${NEXT_STEP_GHOST_ID} .ag-ns-accept:hover:not(:disabled) {
          border-color: var(--ag-accent-border-hover, rgba(124, 58, 237, 0.48));
          background: var(--ag-accent-bg-hover, rgba(124, 58, 237, 0.18));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${NEXT_STEP_GHOST_ID} .ag-ns-text {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          max-width: 210px;
        }
        #${NEXT_STEP_GHOST_ID} .ag-ns-kbd-tag {
          font-size: 10.5px;
          line-height: 1;
          padding: 2px 5px;
          border-radius: 4px;
          background: rgba(255, 255, 255, 0.1);
          color: rgba(228, 228, 231, 0.85);
          flex-shrink: 0;
        }
        #${QUICK_BAR_ID}[data-ag-theme="light"] #${NEXT_STEP_GHOST_ID} .ag-ns-kbd-tag {
          background: rgba(0, 0, 0, 0.08);
          color: rgba(24, 24, 27, 0.78);
        }
        #${NEXT_STEP_GHOST_ID} .ag-ns-cycle {
          min-width: 46px;
          justify-content: center;
          font-variant-numeric: tabular-nums;
          flex-shrink: 0;
        }
        #${NEXT_STEP_GHOST_ID} .ag-ns-cycle[hidden] {
          display: none !important;
        }
        #${NEXT_STEP_TOOLTIP_ID} {
          position: fixed;
          z-index: 2147483645;
          max-width: min(360px, calc(100vw - 24px));
          padding: 7px 10px;
          border-radius: 8px;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(24, 24, 27, 0.96);
          color: #f4f4f5;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 10px 28px rgba(0, 0, 0, 0.48);
          font-size: 12px;
          line-height: 1.45;
          white-space: normal;
          word-break: break-word;
          pointer-events: none;
        }
        #${NEXT_STEP_TOOLTIP_ID}:not([hidden]),
        #${QUICK_BAR_TOOLTIP_ID}:not([hidden]),
        #${TURN_FOOTER_TOOLTIP_ID}:not([hidden]) {
          animation: ag-pop-in 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${NEXT_STEP_TOOLTIP_ID}[hidden] {
          display: none !important;
        }
        #${NEXT_STEP_TOOLTIP_ID}[data-hint]::after {
          content: attr(data-hint);
          display: block;
          margin-top: 3px;
          font-size: 11px;
          line-height: 1.35;
          color: rgba(212, 212, 216, 0.72);
        }
        #${NEXT_STEP_TOOLTIP_ID}[data-ag-theme="light"] {
          border-color: rgba(0, 0, 0, 0.12);
          background: rgba(255, 255, 255, 0.98);
          color: #18181b;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 4px 14px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.05);
        }
        #${NEXT_STEP_TOOLTIP_ID}[data-ag-theme="light"][data-hint]::after {
          color: rgba(63, 63, 70, 0.72);
        }
        #${QUICK_BAR_TOOLTIP_ID} {
          position: fixed;
          z-index: 2147483646;
          width: min(380px, calc(100vw - 24px));
          padding: 8px 11px;
          border-radius: 10px;
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.38));
          background: rgba(20, 20, 23, 0.97);
          color: #f4f4f5;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 10px 28px rgba(0, 0, 0, 0.5);
          font-size: 12px;
          line-height: 1.45;
          white-space: normal;
          word-break: break-word;
          pointer-events: none;
        }
        #${QUICK_BAR_TOOLTIP_ID}[hidden] {
          display: none !important;
        }
        #${QUICK_BAR_TOOLTIP_ID}[data-ag-theme="light"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.32));
          background: rgba(255, 255, 255, 0.98);
          color: #18181b;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 4px 14px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.05);
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 3px;
          min-width: 0;
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-title-wrap {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          flex: 1 1 auto;
          min-width: 0;
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-title {
          font-size: 12px;
          font-weight: 600;
          color: inherit;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-rec {
          font-size: 11px;
          font-weight: 600;
          padding: 1px 5px;
          border-radius: 4px;
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          color: var(--ag-effective-accent, #a78bfa);
          flex-shrink: 0;
        }
        #${QUICK_BAR_TOOLTIP_ID}[data-ag-theme="light"] .ag-qtip-rec {
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-rec[hidden] {
          display: none !important;
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-tag {
          font-size: 11px;
          color: rgba(212, 212, 216, 0.78);
          flex-shrink: 0;
        }
        #${QUICK_BAR_TOOLTIP_ID}[data-ag-theme="light"] .ag-qtip-tag {
          color: rgba(63, 63, 70, 0.75);
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-role {
          font-size: 12px;
          color: inherit;
          line-height: 1.42;
        }
        #${QUICK_BAR_TOOLTIP_ID} .ag-qtip-scene {
          font-size: 11.5px;
          color: rgba(212, 212, 216, 0.78);
          line-height: 1.42;
          margin-top: 2px;
        }
        #${QUICK_BAR_TOOLTIP_ID}[data-ag-theme="light"] .ag-qtip-scene {
          color: rgba(63, 63, 70, 0.78);
        }
        #${PROMPT_OPT_WRAP_ID} {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 5px;
          width: 100%;
          box-sizing: border-box;
          padding: 0 12px 4px 12px;
          margin: 0;
          flex-shrink: 0;
          pointer-events: none;
        }
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-opt-btn,
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-undo-btn {
          pointer-events: auto;
          appearance: none;
          display: inline-flex;
          align-items: center;
          gap: 4px;
          height: 24px;
          padding: 0 8px;
          border-radius: 999px;
          font-size: 11.5px;
          font-weight: 500;
          line-height: 1;
          white-space: nowrap;
          cursor: pointer;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(255, 255, 255, 0.06);
          color: rgba(244, 244, 245, 0.88);
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1), transform 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-opt-btn:active:not(:disabled),
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-undo-btn:active:not(:disabled) {
          transform: scale(0.975) translateY(0.5px);
        }
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-opt-btn:focus-visible,
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-undo-btn:focus-visible {
          outline: 2px solid var(--ag-effective-accent, #a78bfa);
          outline-offset: 2px;
        }
        #${PROMPT_OPT_WRAP_ID}[data-ag-theme="light"] .ag-prompt-opt-btn:focus-visible,
        #${PROMPT_OPT_WRAP_ID}[data-ag-theme="light"] .ag-prompt-undo-btn:focus-visible {
          outline-color: var(--ag-effective-accent, #7c3aed);
        }
        #${PROMPT_OPT_WRAP_ID} .ag-opt-icon {
          display: inline-block;
          flex-shrink: 0;
          color: currentColor;
        }
        #${PROMPT_OPT_WRAP_ID} .ag-opt-spin {
          display: inline-block;
          width: 11px;
          height: 11px;
          border-radius: 999px;
          border: 1.5px solid var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          border-top-color: currentColor;
          animation: ag-enh-spin 0.7s linear infinite;
          flex-shrink: 0;
        }
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-opt-btn:hover:not(:disabled),
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-undo-btn:hover:not(:disabled) {
          background: var(--ag-accent-bg-hover, rgba(167, 139, 250, 0.24));
          border-color: var(--ag-accent-border-hover, rgba(167, 139, 250, 0.56));
          color: #ffffff;
        }
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-opt-btn:disabled {
          opacity: 0.42;
          cursor: not-allowed;
        }
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-opt-btn[data-loading="true"] {
          border-color: var(--ag-accent-border-hover, rgba(167, 139, 250, 0.56));
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          color: var(--ag-effective-accent, #a78bfa);
          cursor: pointer;
          opacity: 1;
        }
        #${PROMPT_OPT_WRAP_ID} .ag-prompt-undo-btn[hidden] {
          display: none !important;
        }
        #${PROMPT_OPT_WRAP_ID}[data-ag-theme="light"] .ag-prompt-opt-btn,
        #${PROMPT_OPT_WRAP_ID}[data-ag-theme="light"] .ag-prompt-undo-btn {
          border-color: rgba(0, 0, 0, 0.12);
          background: rgba(0, 0, 0, 0.045);
          color: rgba(24, 24, 27, 0.86);
        }
        #${PROMPT_OPT_WRAP_ID}[data-ag-theme="light"] .ag-prompt-opt-btn:hover:not(:disabled),
        #${PROMPT_OPT_WRAP_ID}[data-ag-theme="light"] .ag-prompt-undo-btn:hover:not(:disabled) {
          background: var(--ag-accent-bg-hover, rgba(124, 58, 237, 0.18));
          border-color: var(--ag-accent-border-hover, rgba(124, 58, 237, 0.48));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${PROMPT_OPT_WRAP_ID}[data-ag-theme="light"] .ag-prompt-opt-btn[data-loading="true"] {
          border-color: var(--ag-accent-border-hover, rgba(124, 58, 237, 0.48));
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          color: var(--ag-effective-accent, #7c3aed);
        }
        [data-ag-fold-state="collapsed"] {
          position: relative !important;
          overflow: hidden !important;
        }
        [data-ag-fold-kind="code"][data-ag-fold-state="collapsed"] {
          max-height: 220px !important;
        }
        [data-ag-fold-kind="markdown"][data-ag-fold-state="collapsed"] {
          max-height: 280px !important;
        }
        [data-ag-fold-kind="user"][data-ag-fold-state="collapsed"] {
          max-height: 150px !important;
        }
        [data-ag-fold-state="collapsed"]::after {
          content: '';
          position: absolute;
          left: 0;
          right: 0;
          bottom: 0;
          height: 52px;
          pointer-events: none;
          z-index: 2;
          background: linear-gradient(to bottom, rgba(24, 24, 27, 0), rgba(24, 24, 27, 0.92));
        }
        [data-ag-fold-theme="light"][data-ag-fold-state="collapsed"]::after {
          background: linear-gradient(to bottom, rgba(255, 255, 255, 0), rgba(255, 255, 255, 0.94));
        }
        .ag-fold-bar {
          display: flex;
          align-items: center;
          justify-content: flex-start;
          gap: 8px;
          margin: 4px 0 8px;
          user-select: none;
          -webkit-user-select: none;
        }
        .ag-fold-bar[data-ag-fold-for="user"] {
          justify-content: flex-end;
          margin: 2px 0 6px;
        }
        .ag-fold-bar .ag-fold-btn {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          height: 24px;
          padding: 0 10px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 500;
          line-height: 1;
          cursor: pointer;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(255, 255, 255, 0.06);
          color: rgba(244, 244, 245, 0.88);
          transition: background-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s cubic-bezier(0.22, 1, 0.36, 1), color 0.16s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .ag-fold-bar .ag-fold-btn:hover {
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          color: var(--ag-effective-accent, #a78bfa);
        }
        .ag-fold-bar .ag-fold-btn:focus-visible {
          outline: 2px solid var(--ag-effective-accent, #a78bfa);
          outline-offset: 2px;
        }
        .ag-fold-bar[data-ag-theme="light"] .ag-fold-btn {
          border-color: rgba(0, 0, 0, 0.12);
          background: rgba(0, 0, 0, 0.045);
          color: rgba(24, 24, 27, 0.84);
        }
        .ag-fold-bar[data-ag-theme="light"] .ag-fold-btn:hover {
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.1));
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          color: var(--ag-effective-accent, #7c3aed);
        }
        .ag-fold-bar[data-ag-theme="light"] .ag-fold-btn:focus-visible {
          outline-color: var(--ag-effective-accent, #7c3aed);
        }
        #${FILE_CTX_MENU_ID} {
          position: fixed;
          z-index: 2147483647;
          min-width: 224px;
          max-width: min(320px, calc(100vw - 20px));
          box-sizing: border-box;
          padding: 5px;
          border-radius: 10px;
          border: 1px solid var(--ag-border-card, rgba(255, 255, 255, 0.09));
          background: linear-gradient(var(--ag-bg-card, rgba(255, 255, 255, 0.025)), var(--ag-bg-card, rgba(255, 255, 255, 0.025))), var(--ag-bg-panel, #18181b);
          color: var(--ag-text-primary, #ececef);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), var(--ag-shadow-panel, 0 16px 40px rgba(0, 0, 0, 0.58));
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", sans-serif;
          font-size: 12.5px;
          line-height: 1.35;
          user-select: none;
          -webkit-user-select: none;
        }
        #${FILE_CTX_MENU_ID}[hidden] {
          display: none !important;
        }
        #${FILE_CTX_MENU_ID}:not([hidden]) {
          animation: ag-pop-in 0.12s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] {
          border-color: var(--ag-border-card, rgba(0, 0, 0, 0.10));
          background: linear-gradient(var(--ag-bg-card, rgba(0, 0, 0, 0.02)), var(--ag-bg-card, rgba(0, 0, 0, 0.02))), var(--ag-bg-panel, #ffffff);
          color: var(--ag-text-primary, #18181b);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), var(--ag-shadow-panel, 0 12px 32px rgba(0, 0, 0, 0.14), 0 2px 8px rgba(0, 0, 0, 0.06));
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-header {
          padding: 5px 8px 6px;
          margin-bottom: 4px;
          border-bottom: 1px solid var(--ag-border-card, rgba(255, 255, 255, 0.09));
          min-width: 0;
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-header {
          border-bottom-color: var(--ag-border-card, rgba(0, 0, 0, 0.10));
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-name {
          font-size: 11.5px;
          font-weight: 600;
          color: var(--ag-text-primary, #ececef);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-name {
          color: var(--ag-text-primary, #18181b);
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-path-preview {
          font-size: 10.5px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          color: var(--ag-text-muted, #a1a1aa);
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          margin-top: 1px;
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-path-preview {
          color: var(--ag-text-muted, #52525b);
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-list {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          width: 100%;
          box-sizing: border-box;
          padding: 6px 8px;
          border: 1px solid transparent;
          border-radius: 7px;
          background: transparent;
          color: var(--ag-text-primary, #ececef);
          font-size: 12.5px;
          font-weight: 500;
          line-height: 1.3;
          text-align: left;
          cursor: pointer;
          transition: background-color 0.12s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.12s cubic-bezier(0.22, 1, 0.36, 1), color 0.12s cubic-bezier(0.22, 1, 0.36, 1), transform 0.1s cubic-bezier(0.22, 1, 0.36, 1);
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-item {
          color: var(--ag-text-primary, #18181b);
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-item:hover,
        #${FILE_CTX_MENU_ID} .ag-fctx-item:focus-visible {
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          color: var(--ag-effective-accent, #a78bfa);
          outline: none;
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-item:hover,
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-item:focus-visible {
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-item:active {
          transform: scale(0.985) translateY(0.5px);
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-item-left {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          min-width: 0;
          flex: 1 1 auto;
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-item-label {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-icon {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 14px;
          height: 14px;
          flex-shrink: 0;
          color: var(--ag-effective-accent, #a78bfa);
          opacity: 0.92;
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-icon {
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-hint {
          font-size: 11px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          color: var(--ag-text-muted, #a1a1aa);
          flex-shrink: 0;
          white-space: nowrap;
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-hint {
          color: var(--ag-text-muted, #52525b);
        }
        #${FILE_CTX_MENU_ID} .ag-fctx-sep {
          height: 1px;
          margin: 4px 6px;
          background: var(--ag-border-card, rgba(255, 255, 255, 0.09));
        }
        #${FILE_CTX_MENU_ID}[data-ag-theme="light"] .ag-fctx-sep {
          background: var(--ag-border-card, rgba(0, 0, 0, 0.10));
        }
        #${FILE_CTX_TOAST_ID} {
          position: fixed;
          left: 50%;
          bottom: 68px;
          transform: translateX(-50%);
          z-index: 2147483647;
          max-width: min(480px, calc(100vw - 32px));
          padding: 7px 14px;
          border-radius: 999px;
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          background: linear-gradient(var(--ag-bg-card, rgba(255, 255, 255, 0.025)), var(--ag-bg-card, rgba(255, 255, 255, 0.025))), var(--ag-bg-panel, #18181b);
          color: var(--ag-effective-accent, #a78bfa);
          box-shadow: var(--ag-shadow-panel, 0 12px 28px rgba(0, 0, 0, 0.45));
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif;
          font-size: 12px;
          font-weight: 500;
          line-height: 1.35;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          pointer-events: none;
        }
        #${FILE_CTX_TOAST_ID}[hidden] {
          display: none !important;
        }
        #${FILE_CTX_TOAST_ID}[data-ag-theme="light"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          background: linear-gradient(var(--ag-bg-card, rgba(0, 0, 0, 0.02)), var(--ag-bg-card, rgba(0, 0, 0, 0.02))), var(--ag-bg-panel, #ffffff);
          color: var(--ag-effective-accent, #7c3aed);
          box-shadow: var(--ag-shadow-panel, 0 10px 26px rgba(0, 0, 0, 0.12));
        }
        #${FILE_CTX_TOAST_ID}[data-tone="error"] {
          border-color: rgba(239, 68, 68, 0.45);
          color: #f87171;
        }
        #${FILE_CTX_TOAST_ID}[data-ag-theme="light"][data-tone="error"] {
          border-color: rgba(220, 38, 38, 0.36);
          color: #dc2626;
        }
        @supports (corner-shape: superellipse(1.25)) {
          #${CHAT_NAV_ID},
          #${NEXT_STEP_TOOLTIP_ID},
          #${QUICK_BAR_TOOLTIP_ID},
          #${TURN_FOOTER_TOOLTIP_ID},
          #${FILE_CTX_MENU_ID} {
            corner-shape: superellipse(1.25);
          }
        }
        @media (prefers-reduced-motion: reduce) {
          #${QUICK_BAR_ID} .ag-qcap-btn,
          #${QUICK_BAR_ID} .ag-qcap-toast,
          #${CHAT_NAV_ID},
          #${CHAT_NAV_ID} .ag-nav-btn,
          #${CHAT_NAV_ID} .ag-nav-icon,
          #${FILE_EDITOR_CONTROLS_ID} .ag-fedit-btn,
          #${FILE_CTX_MENU_ID},
          #${FILE_CTX_MENU_ID} .ag-fctx-item,
          #${NEXT_STEP_TOOLTIP_ID},
          #${QUICK_BAR_TOOLTIP_ID},
          #${TURN_FOOTER_TOOLTIP_ID},
          #${PROMPT_OPT_WRAP_ID} .ag-prompt-opt-btn,
          #${PROMPT_OPT_WRAP_ID} .ag-prompt-undo-btn,
          #${PROMPT_OPT_WRAP_ID} .ag-opt-spin,
          .ag-fold-bar .ag-fold-btn,
          .ag-search-jump-flash {
            animation: none !important;
            transition: none !important;
            transform: none !important;
          }
        }
        /* ===== 全文检索增强 + 原位编辑重发 + 每轮耗费统计条 ===== */
        @keyframes ag-jump-flash {
          0%, 100% { box-shadow: none; }
          25%, 70% { box-shadow: 0 0 0 2px var(--ag-effective-accent, rgba(167, 139, 250, 0.72)); border-radius: 10px; }
        }
        .ag-search-jump-flash {
          animation: ag-jump-flash 1.4s ease;
        }
        #${TRANSCRIPT_SEARCH_MODAL_ID} {
          position: fixed;
          inset: 0;
          z-index: 2147483646;
          background: rgba(15, 23, 42, 0.48);
          display: flex;
          align-items: flex-start;
          justify-content: center;
          padding-top: 9vh;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        .ag-search-card {
          width: min(640px, calc(100vw - 32px));
          max-height: 74vh;
          display: flex;
          flex-direction: column;
          border-radius: 14px;
          background: var(--ag-bg-panel, #18181b);
          color: #f4f4f5;
          border: 1px solid var(--ag-border-panel, rgba(255, 255, 255, 0.14));
          box-shadow: var(--ag-shadow-panel, 0 24px 64px rgba(0, 0, 0, 0.45));
          overflow: hidden;
        }
        [data-ag-theme="light"] .ag-search-card,
        #${TRANSCRIPT_SEARCH_MODAL_ID}[data-ag-theme="light"] .ag-search-card {
          background: var(--ag-bg-panel, #ffffff);
          color: #18181b;
          border-color: var(--ag-border-panel, rgba(15, 23, 42, 0.12));
          box-shadow: var(--ag-shadow-panel, 0 20px 54px rgba(15, 23, 42, 0.16));
        }
        #${NATIVE_SEARCH_PANEL_ID}[data-ag-theme="light"] {
          background: transparent;
          color: #18181b;
        }
        #${NATIVE_SEARCH_PANEL_ID}:empty {
          display: none;
        }
        .ag-native-search-hdr {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 11px;
          font-weight: 600;
          opacity: 0.72;
          padding: 2px 4px;
        }
        .ag-search-summary {
          font-size: 11px;
          opacity: 0.72;
          padding: 2px 4px 4px;
        }
        .ag-search-top {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 10px 12px;
          border-bottom: 1px solid rgba(128, 128, 128, 0.18);
        }
        .ag-search-input {
          flex: 1;
          min-width: 0;
          background: transparent;
          border: none;
          outline: none;
          font-size: 13.5px;
          color: inherit;
        }
        .ag-search-input::-webkit-search-cancel-button {
          -webkit-appearance: none;
          appearance: none;
        }
        .ag-search-scopes {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 7px 12px;
          border-bottom: 1px solid rgba(128, 128, 128, 0.14);
        }
        .ag-search-projects {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 6px 12px;
          overflow-x: auto;
          scrollbar-width: none;
          border-bottom: 1px solid rgba(128, 128, 128, 0.12);
        }
        .ag-search-projects:empty {
          display: none;
        }
        .ag-search-hit-proj {
          font-size: 10.5px;
          padding: 1px 6px;
          border-radius: 999px;
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.16));
          color: var(--ag-effective-accent, inherit);
          max-width: 120px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .ag-search-scope-btn {
          border: 1px solid transparent;
          background: rgba(128, 128, 128, 0.1);
          color: inherit;
          opacity: 0.78;
          border-radius: 999px;
          padding: 3px 10px;
          font-size: 11.5px;
          cursor: pointer;
          transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
        }
        .ag-search-scope-btn:hover {
          opacity: 1;
          background: rgba(128, 128, 128, 0.16);
        }
        .ag-search-scope-btn[data-active="true"] {
          opacity: 1;
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.18));
          border-color: transparent;
          color: var(--ag-effective-accent, inherit);
          font-weight: 600;
        }
        .ag-search-results {
          overflow-y: auto;
          padding: 8px;
          display: flex;
          flex-direction: column;
          gap: 6px;
          max-height: 48vh;
        }
        #${NATIVE_SEARCH_PANEL_ID} {
          margin-top: 6px;
          border-top: 1px solid rgba(128, 128, 128, 0.18);
          padding-top: 6px;
          max-height: 220px;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .ag-search-hit {
          position: relative;
          width: 100%;
          text-align: left;
          border: 1px solid transparent;
          background: rgba(128, 128, 128, 0.05);
          color: inherit;
          border-radius: 9px;
          padding: 7px 9px 7px 12px;
          cursor: pointer;
          display: flex;
          flex-direction: column;
          gap: 3px;
          transition: background-color 0.14s ease;
        }
        .ag-search-hit:hover,
        .ag-search-hit[data-selected="true"] {
          border-color: transparent;
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
        }
        .ag-search-hit[data-selected="true"]::before {
          content: '';
          position: absolute;
          left: 3px;
          top: 7px;
          bottom: 7px;
          width: 3px;
          border-radius: 999px;
          background: var(--ag-effective-accent, #a78bfa);
          pointer-events: none;
        }
        .ag-search-hit-hdr {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          font-size: 12px;
          font-weight: 600;
          min-width: 0;
        }
        .ag-search-hit-title {
          flex: 1 1 auto;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .ag-search-hit-kind {
          font-size: 10.5px;
          opacity: 0.75;
          padding: 1px 6px;
          border-radius: 999px;
          border: 1px solid rgba(128, 128, 128, 0.24);
          flex-shrink: 0;
        }
        .ag-search-hit-snippet {
          font-size: 11.5px;
          opacity: 0.86;
          line-height: 1.4;
          word-break: break-word;
          overflow-wrap: anywhere;
          display: -webkit-box;
          -webkit-line-clamp: 3;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
        #${NATIVE_SEARCH_PANEL_ID} .ag-search-hit-snippet {
          -webkit-line-clamp: 2;
        }
        .ag-search-hit-snippet mark {
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.28));
          color: var(--ag-effective-accent, inherit);
          border-radius: 3px;
          padding: 0 2px;
          font-weight: 600;
        }
        .ag-search-empty {
          font-size: 12px;
          opacity: 0.65;
          padding: 12px 8px;
          text-align: center;
        }
        .ag-inline-edit-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 26px;
          height: 26px;
          flex-shrink: 0;
          border-radius: 6px;
          border: none;
          background: transparent;
          color: inherit;
          opacity: 0.68;
          cursor: pointer;
          padding: 0;
          transition: opacity 0.14s ease, background-color 0.14s ease;
        }
        .ag-inline-edit-btn:hover {
          opacity: 1;
          background: rgba(128, 128, 128, 0.14);
        }
        #${INLINE_EDIT_BOX_ID} {
          margin-top: 8px;
          padding: 10px 12px;
          border-radius: 10px;
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.42));
          background: rgba(24, 24, 27, 0.92);
          color: #f4f4f5;
          display: flex;
          flex-direction: column;
          gap: 8px;
          width: 100%;
          box-sizing: border-box;
        }
        #${INLINE_EDIT_BOX_ID}[data-ag-theme="light"] {
          background: #fafafa;
          color: #18181b;
          border-color: var(--ag-accent-border, rgba(109, 40, 217, 0.28));
        }
        .ag-inline-edit-tip {
          font-size: 11.5px;
          opacity: 0.78;
        }
        .ag-inline-edit-ta {
          width: 100%;
          min-height: 78px;
          max-height: 240px;
          resize: vertical;
          border-radius: 8px;
          border: 1px solid rgba(128, 128, 128, 0.28);
          background: rgba(128, 128, 128, 0.08);
          color: inherit;
          padding: 8px 10px;
          font: inherit;
          font-size: 13px;
          line-height: 1.45;
          box-sizing: border-box;
          outline: none;
        }
        .ag-inline-edit-ta:focus {
          border-color: var(--ag-accent-border-hover, var(--ag-accent-border, rgba(167, 139, 250, 0.7)));
        }
        .ag-inline-edit-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          flex-wrap: wrap;
        }
        .ag-inline-edit-opt {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 11.5px;
          opacity: 0.85;
          cursor: pointer;
          user-select: none;
        }
        .ag-inline-edit-btns {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .ag-inline-edit-cancel, .ag-inline-edit-submit {
          border-radius: 7px;
          padding: 4px 10px;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          border: 1px solid rgba(128, 128, 128, 0.28);
        }
        .ag-inline-edit-cancel {
          background: transparent;
          color: inherit;
        }
        .ag-inline-edit-cancel:hover:not(:disabled) {
          background: rgba(128, 128, 128, 0.12);
        }
        .ag-inline-edit-submit {
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.22));
          border-color: var(--ag-accent-border, rgba(167, 139, 250, 0.6));
          color: inherit;
        }
        .ag-inline-edit-submit:hover:not(:disabled) {
          background: var(--ag-accent-bg-hover, var(--ag-accent-bg, rgba(167, 139, 250, 0.3)));
          border-color: var(--ag-accent-border-hover, var(--ag-accent-border, rgba(167, 139, 250, 0.75)));
        }
        .ag-inline-edit-submit[data-danger-confirm="1"] {
          background: rgba(239, 68, 68, 0.2);
          border-color: rgba(239, 68, 68, 0.72);
          color: #f87171;
        }
        #${INLINE_EDIT_BOX_ID}[data-ag-theme="light"] .ag-inline-edit-submit[data-danger-confirm="1"] {
          color: #dc2626;
        }
        .ag-inline-edit-submit:disabled,
        .ag-inline-edit-cancel:disabled {
          opacity: 0.5;
          cursor: default;
        }
        .ag-inline-edit-err {
          font-size: 11.5px;
          color: #f87171;
        }
        #${INLINE_EDIT_BOX_ID}[data-ag-theme="light"] .ag-inline-edit-err {
          color: #dc2626;
        }
        .ag-inline-edit-recovery-banner {
          position: fixed;
          bottom: 18px;
          right: 18px;
          z-index: 2147483647;
          max-width: min(380px, calc(100vw - 32px));
          padding: 10px 12px;
          border-radius: 10px;
          background: var(--ag-bg-panel, #18181b);
          color: #f4f4f5;
          border: 1px solid rgba(239, 68, 68, 0.52);
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
          display: flex;
          flex-direction: column;
          gap: 8px;
          font-size: 12px;
        }
        .ag-inline-edit-recovery-banner[data-ag-theme="light"] {
          background: #ffffff;
          color: #18181b;
        }
        .ag-inline-edit-recovery-acts {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 6px;
        }
        .ag-search-scope-btn:focus-visible,
        .ag-search-hit:focus-visible,
        .ag-inline-edit-btn:focus-visible,
        .ag-inline-edit-cancel:focus-visible,
        .ag-inline-edit-submit:focus-visible,
        .ag-turn-footer-bar:focus-visible {
          outline: 2px solid var(--ag-effective-accent, #a78bfa);
          outline-offset: 2px;
          border-radius: 6px;
        }
        .ag-turn-footer-host {
          flex-wrap: wrap !important;
        }
        .ag-turn-footer-bar {
          flex: 0 0 100%;
          width: 100%;
          max-width: 100%;
          min-width: 0;
          margin-top: 4px;
          padding: 2px 2px 0;
          font-size: 11px;
          line-height: 1.4;
          opacity: 0.68;
          font-variant-numeric: tabular-nums;
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
          user-select: none;
          cursor: default;
        }
        .ag-turn-footer-bar:hover,
        .ag-turn-footer-bar:focus-visible {
          opacity: 0.95;
        }
        #${TURN_FOOTER_TOOLTIP_ID} {
          position: fixed;
          z-index: 2147483646;
          min-width: min(224px, calc(100vw - 24px));
          max-width: min(390px, calc(100vw - 24px));
          padding: 9px 12px;
          border-radius: 10px;
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.38));
          background: rgba(20, 20, 23, 0.97);
          color: #f4f4f5;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 10px 28px rgba(0, 0, 0, 0.5);
          font-size: 11.5px;
          line-height: 1.48;
          font-variant-numeric: tabular-nums;
          white-space: normal;
          word-break: break-word;
          pointer-events: none;
        }
        #${TURN_FOOTER_TOOLTIP_ID}[hidden] {
          display: none !important;
        }
        #${TURN_FOOTER_TOOLTIP_ID}[data-ag-theme="light"] {
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.32));
          background: rgba(255, 255, 255, 0.98);
          color: #18181b;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 4px 14px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.05);
        }
        #${TURN_FOOTER_TOOLTIP_ID}[data-mode="compact"] {
          min-width: 0;
          max-width: min(320px, calc(100vw - 24px));
          padding: 5px 9px;
          border-radius: 7px;
          font-size: 11.5px;
          line-height: 1.35;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 6px;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-title {
          font-size: 12px;
          font-weight: 600;
          color: inherit;
          min-width: 0;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-badge {
          font-size: 10.5px;
          font-weight: 600;
          padding: 1px 6px;
          border-radius: 999px;
          background: var(--ag-accent-bg, rgba(167, 139, 250, 0.14));
          border: 1px solid var(--ag-accent-border, rgba(167, 139, 250, 0.34));
          color: var(--ag-effective-accent, #a78bfa);
          flex-shrink: 0;
        }
        #${TURN_FOOTER_TOOLTIP_ID}[data-ag-theme="light"] .ag-tftip-badge {
          background: var(--ag-accent-bg, rgba(124, 58, 237, 0.10));
          border-color: var(--ag-accent-border, rgba(124, 58, 237, 0.28));
          color: var(--ag-effective-accent, #7c3aed);
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-sublist {
          margin: 0 0 6px;
          padding: 5px 7px;
          border-radius: 6px;
          background: rgba(255, 255, 255, 0.045);
          border: 1px solid rgba(255, 255, 255, 0.06);
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        #${TURN_FOOTER_TOOLTIP_ID}[data-ag-theme="light"] .ag-tftip-sublist {
          background: rgba(24, 24, 27, 0.035);
          border-color: rgba(24, 24, 27, 0.07);
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-subrow {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          font-size: 11px;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-subname {
          opacity: 0.92;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-subval {
          opacity: 0.72;
          flex-shrink: 0;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-grid {
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-row {
          display: flex;
          align-items: baseline;
          justify-content: space-between;
          gap: 12px;
          font-size: 11.5px;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-k {
          opacity: 0.68;
          flex-shrink: 0;
        }
        #${TURN_FOOTER_TOOLTIP_ID} .ag-tftip-v {
          text-align: right;
          font-weight: 500;
        }
      `;
      document.head.appendChild(styleEl);
    }
  }

  function hideQuickToast(expectedTag = '') {
    const bar = document.getElementById(QUICK_BAR_ID);
    const rightSlot = bar?.querySelector(`#${QUICK_RIGHT_SLOT_ID}`);
    const toast = bar?.querySelector('.ag-qcap-toast');
    if (!toast) return;
    if (expectedTag && toast.getAttribute('data-tag') !== expectedTag) return;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toast.setAttribute('data-visible', 'false');
    toast.removeAttribute('data-persistent');
    toast.removeAttribute('data-tag');
    if (rightSlot) rightSlot.removeAttribute('data-toast-active');
  }

  function showQuickToast(text, options = {}) {
    const bar = document.getElementById(QUICK_BAR_ID);
    const rightSlot = bar?.querySelector(`#${QUICK_RIGHT_SLOT_ID}`);
    const toast = bar?.querySelector('.ag-qcap-toast');
    if (!toast) return;
    const opts = typeof options === 'number'
      ? { durationMs: options }
      : ((options && typeof options === 'object') ? options : {});
    const isError = Boolean(opts.isError);
    const persistent = Boolean(opts.persistent);
    const tag = String(opts.tag || '');
    const rawDuration = Number(opts.durationMs);
    const durationMs = (Number.isFinite(rawDuration) && rawDuration > 0)
      ? Math.max(1000, rawDuration)
      : (isError ? 7000 : 2800);
    toast.textContent = text;
    toast.title = String(opts.title || text || '');
    toast.setAttribute('data-tone', isError ? 'error' : 'info');
    if (tag) toast.setAttribute('data-tag', tag);
    else toast.removeAttribute('data-tag');
    if (persistent) toast.setAttribute('data-persistent', 'true');
    else toast.removeAttribute('data-persistent');
    toast.setAttribute('data-visible', 'true');
    if (rightSlot) rightSlot.setAttribute('data-toast-active', 'true');
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (!persistent) {
      toastTimer = setTimeout(() => {
        toastTimer = null;
        toast.setAttribute('data-visible', 'false');
        toast.removeAttribute('data-tag');
        if (rightSlot) rightSlot.removeAttribute('data-toast-active');
      }, durationMs);
    }
  }

  const BUILTIN_SLASH_COMMAND_RE = /^\/(compact|plan|goal|swarm|boost|teamwork|grill-me|btw|learn|browser|schedule)\s*$/i;

  function findMatchingSlashOption(cmdName) {
    const lower = String(cmdName || '').trim().toLowerCase();
    if (!lower) return null;
    const opts = Array.from(document.querySelectorAll('[role="listbox"] [role="option"], [role="option"]') || []);
    for (const opt of opts) {
      const hasExactNode = Array.from(opt.querySelectorAll?.('span, div') || []).some(
        (el) => (!el.children || el.children.length === 0) && String(el.textContent || '').trim().toLowerCase() === lower
      );
      if (hasExactNode) return opt;
      const full = String(opt.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (full === lower || full.startsWith(`${lower} `) || full.startsWith(lower)) {
        return opt;
      }
    }
    return null;
  }

  async function fillComposerText(text, opts = {}) {
    const ed = getComposerEditor() || document.querySelector('[contenteditable="true"]');
    if (!ed) {
      showQuickToast(tr('未找到聊天输入框', 'Chat composer not found'));
      return false;
    }

    const insertTextWithFallback = async (val, lex) => {
      const str = String(val ?? '');
      const trimmedExpected = str.replace(/[\u200B-\u200D\uFEFF\s]+/g, '');
      const PNode = lex?._nodes?.get?.('paragraph')?.klass;
      const TNode = lex?._nodes?.get?.('text')?.klass;
      const LBNode = lex?._nodes?.get?.('linebreak')?.klass;
      if (str && /\r?\n/.test(str) && lex && typeof lex.update === 'function' && PNode && TNode && LBNode) {
        let appliedMultilineLex = false;
        try {
          lex.update(() => {
            const edState = lex._pendingEditorState || lex.getEditorState?.();
            const root = edState?._nodeMap?.get('root');
            const wRoot = root?.getWritable ? root.getWritable() : root;
            if (!wRoot || typeof wRoot.append !== 'function') return;
            if (typeof wRoot.clear === 'function') wRoot.clear();
            const p = new PNode();
            str.split(/\r?\n/).forEach((ln, idx) => {
              if (idx > 0) p.append(new LBNode());
              if (ln) p.append(new TNode(ln));
            });
            wRoot.append(p);
            if (typeof p.selectEnd === 'function') p.selectEnd();
            appliedMultilineLex = true;
          }, { discrete: true });
        } catch {
          appliedMultilineLex = false;
        }
        if (appliedMultilineLex) {
          await new Promise((r) => setTimeout(r, 25));
          const lexClean = String(ed.textContent || '').replace(/[\u200B-\u200D\uFEFF\s]+/g, '');
          const lexVerified = !ed.isConnected || !trimmedExpected || lexClean.includes(trimmedExpected.slice(0, 12));
          if (lexVerified) return;
        }
      }
      const execOk = str ? document.execCommand('insertText', false, str) : true;
      await new Promise((r) => setTimeout(r, 25));
      const actualClean = String(ed.textContent || '').replace(/[\u200B-\u200D\uFEFF\s]+/g, '');
      const insertedByExec = Boolean(execOk && (!trimmedExpected || actualClean.includes(trimmedExpected.slice(0, 12))));
      if (str && !insertedByExec) {
        let appliedFallbackLex = false;
        if (lex && typeof lex.update === 'function' && PNode && TNode) {
          try {
            lex.update(() => {
              const edState = lex._pendingEditorState || lex.getEditorState?.();
              const root = edState?._nodeMap?.get('root');
              const wRoot = root?.getWritable ? root.getWritable() : root;
              if (!wRoot || typeof wRoot.append !== 'function') return;
              if (typeof wRoot.clear === 'function') wRoot.clear();
              const p = new PNode();
              str.split(/\r?\n/).forEach((ln, idx) => {
                if (idx > 0 && LBNode) p.append(new LBNode());
                if (ln) p.append(new TNode(ln));
              });
              wRoot.append(p);
              if (typeof p.selectEnd === 'function') p.selectEnd();
              appliedFallbackLex = true;
            }, { discrete: true });
          } catch {
            appliedFallbackLex = false;
          }
        }
        if (!appliedFallbackLex) {
          try {
            const ev = new InputEvent('beforeinput', {
              bubbles: true,
              cancelable: true,
              inputType: 'insertText',
              data: str
            });
            ed.dispatchEvent(ev);
          } catch {}
        }
      } else if (!str && lex && typeof lex.update === 'function') {
        const PNode = lex?._nodes?.get?.('paragraph')?.klass;
        if (PNode) {
          lex.update(() => {
            const root = lex.getEditorState()?._nodeMap?.get('root');
            const wRoot = root?.getWritable ? root.getWritable() : root;
            if (wRoot && typeof wRoot.clear === 'function') {
              wRoot.clear();
              wRoot.append(new PNode());
            }
          });
        }
      }
    };

    try {
      const lex = ed.__lexicalEditor;
      const rawEdText = String(ed.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
      const hadContent = Boolean(rawEdText.length > 0 || ed.querySelector?.('[data-uri], [data-lexical-decorator="true"]'));
      if (hadContent && lex && typeof lex.update === 'function') {
        try {
          lex.update(() => {
            const edState = lex._pendingEditorState || lex.getEditorState?.();
            const root = edState?._nodeMap?.get('root');
            if (root && typeof root.clear === 'function') {
              root.clear();
            }
          }, { discrete: true });
          await new Promise((r) => setTimeout(r, 20));
        } catch {}
      }
      if (hadContent && (!lex || (ed.textContent || '').trim() || ed.querySelector?.('[data-uri]'))) {
        ed.focus?.();
        document.execCommand?.('selectAll', false, null);
        document.execCommand?.('delete', false, null);
        if (lex) await new Promise((r) => setTimeout(r, 15));
      }

      ed.focus?.();
      const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(ed);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }

      const rawStr = String(text ?? '');
      const slashCmd = opts?.slashCommand
        ? String(opts.slashCommand).trim().toLowerCase()
        : (rawStr.match(BUILTIN_SLASH_COMMAND_RE)?.[1]?.toLowerCase() || '');
      const initialInsert = slashCmd ? `/${slashCmd}` : rawStr;

      await insertTextWithFallback(initialInsert, lex);

      let convertedSlashPill = false;
      if (slashCmd) {
        let matchedOpt = findMatchingSlashOption(slashCmd);
        if (!matchedOpt && lex) {
          for (let i = 0; i < 6; i++) {
            await new Promise((r) => setTimeout(r, 25));
            matchedOpt = findMatchingSlashOption(slashCmd);
            if (matchedOpt) break;
          }
        }
        if (matchedOpt) {
          const clickTarget = matchedOpt.querySelector?.('div.cursor-pointer') || matchedOpt;
          try {
            if (typeof MouseEvent === 'function') {
              clickTarget.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
            }
          } catch {}
          clickTarget.click?.();
          await new Promise((r) => setTimeout(r, 35));
          convertedSlashPill = true;
        } else if (rawStr !== initialInsert) {
          ed.focus?.();
          document.execCommand?.('selectAll', false, null);
          document.execCommand?.('delete', false, null);
          await insertTextWithFallback(rawStr, lex);
        }
      }

      // 确保光标位于内容末尾
      try {
        const endRange = document.createRange();
        endRange.selectNodeContents(ed);
        endRange.collapse(false);
        const s2 = window.getSelection();
        if (s2) {
          s2.removeAllRanges();
          s2.addRange(endRange);
        }
      } catch {}
      syncPromptOptimizerUI();
      return convertedSlashPill ? 'slash_pill' : true;
    } catch {
      showQuickToast(tr('填入输入框失败', 'Failed to fill composer input'));
      return false;
    }
  }

  function getComposerDraftText() {
    const ed = getComposerEditor() || document.querySelector('[contenteditable="true"]');
    if (!ed) return '';
    const txt = String(ed.innerText || ed.textContent || '').replace(/\u200B/g, '').trim();
    if (txt) return txt;
    const hasInlineChip = Boolean(
      ed.getAttribute?.('data-converted-slash') ||
      ed.querySelector?.('[data-uri], [data-converted-slash], [data-lexical-decorator="true"]')
    );
    return hasInlineChip ? '__inline_chip__' : '';
  }

  function isDraftSameAsQuickTarget(draft, fillText, slash) {
    if (!draft) return true;
    const normDraft = String(draft).trim();
    const normTarget = String(fillText || '').trim();
    if (normDraft === normTarget) return true;
    if (slash) {
      const s = String(slash).trim().toLowerCase();
      if (normDraft.toLowerCase() === s || normDraft.toLowerCase() === `/${s}`) return true;
      const ed = getComposerEditor() || document.querySelector('[contenteditable="true"]');
      if (ed && String(ed.getAttribute?.('data-converted-slash') || '').toLowerCase() === s) {
        if (normDraft === '__inline_chip__' || normDraft.toLowerCase() === s) return true;
      }
    }
    return false;
  }

  function findComposerSendButton() {
    return (
      document.querySelector('.surface-composer [data-testid="send-button"]') ||
      document.querySelector('.surface-composer [data-testid="input-send-button"]') ||
      document.querySelector('[data-testid="input-send-button"]') ||
      document.querySelector('.surface-composer .agy-send-button') ||
      document.querySelector('.surface-composer button[aria-label*="Send"], .surface-composer button[aria-label*="发送"]')
    );
  }

  function isComposerSendButtonDisabled(btn) {
    if (!btn) return true;
    return Boolean(btn.disabled || btn.getAttribute?.('aria-disabled') === 'true');
  }

  async function submitCurrentComposer(opts = {}) {
    const allowEnterFallback = opts.allowEnterFallback !== false;
    const allowEnterOnDisabled = Boolean(opts.allowEnterOnDisabled);
    const checkBusyOnEnter = opts.checkBusyOnEnter !== false;
    let sendBtn = findComposerSendButton();
    if (!sendBtn || isComposerSendButtonDisabled(sendBtn)) {
      const maxTries = Math.max(1, Number(opts.pollTries) || 8);
      for (let i = 0; i < maxTries; i++) {
        await new Promise((r) => setTimeout(r, 25));
        sendBtn = findComposerSendButton();
        if (sendBtn && !isComposerSendButtonDisabled(sendBtn)) break;
      }
    }
    if (sendBtn && !isComposerSendButtonDisabled(sendBtn)) {
      sendBtn.click();
      lastUserSubmitAt = Date.now();
      hideNextStepGhost();
      return { ok: true, method: 'button' };
    }
    if (sendBtn && isComposerSendButtonDisabled(sendBtn) && !allowEnterOnDisabled) {
      return { ok: false, confirmedNotExecuted: true, reason: 'send_disabled', error: tr('当前发送按钮不可用', 'Send button is disabled') };
    }
    if (!allowEnterFallback) {
      return { ok: false, confirmedNotExecuted: true, reason: 'no_send_button', error: tr('未找到发送按钮', 'Send button not found') };
    }
    if (checkBusyOnEnter && isAssistantBusy()) {
      return { ok: false, confirmedNotExecuted: true, reason: 'assistant_busy', error: tr('智能体正在响应中', 'Assistant is currently busy') };
    }
    const ed = getComposerEditor();
    if (ed) {
      ed.focus?.();
      const evOpts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      if (typeof KeyboardEvent === 'function') {
        ed.dispatchEvent(new KeyboardEvent('keydown', evOpts));
        ed.dispatchEvent(new KeyboardEvent('keyup', evOpts));
      } else {
        ed.dispatchEvent({ type: 'keydown', ...evOpts });
        ed.dispatchEvent({ type: 'keyup', ...evOpts });
      }
      lastUserSubmitAt = Date.now();
      hideNextStepGhost();
      return { ok: true, method: 'enter' };
    }
    return { ok: false, confirmedNotExecuted: true, reason: 'no_composer', error: tr('未找到发送按钮或输入框', 'Send button or composer not found') };
  }

  function showQuickFillSuccessToast({ id, slash, label, fillRes }) {
    if (id === 'compact') {
      showQuickToast(
        fillRes === 'slash_pill'
          ? tr('已生成 /compact 压缩指令，按回车即可执行', 'Ready: /compact command, press Enter to run')
          : tr('已填入 /compact，按回车即可执行', 'Inserted /compact, press Enter to run')
      );
    } else if (slash) {
      showQuickToast(
        fillRes === 'slash_pill'
          ? tr(`已生成 /${slash} 指令，输入需求后发送`, `Ready: /${slash} command, enter your prompt`)
          : tr(`已填入 /${slash} ，请输入需求后发送`, `Inserted /${slash} , enter your prompt`)
      );
    } else if (id === 'reload') {
      showQuickToast(tr('已填入重载规则指令，按回车即可发送', 'Inserted reload rules prompt, press Enter'));
    } else {
      showQuickToast(tr(`已填入「${label}」`, `Inserted "${label}"`));
    }
  }

  async function runQuickPromptAction({ fillText, slash = '', label = '', id = '', defaultAutoSend = false, event = null, triggerBtn = null }) {
    const invert = Boolean(event && (event.metaKey || event.ctrlKey));
    const shouldAutoSend = invert ? !Boolean(defaultAutoSend) : Boolean(defaultAutoSend);
    if (!shouldAutoSend) {
      const fillRes = await fillComposerText(fillText, slash ? { slashCommand: slash } : {});
      if (!fillRes) return false;
      showQuickFillSuccessToast({ id, slash, label, fillRes });
      return true;
    }

    const actionBtn = (triggerBtn && triggerBtn.nodeType === 1)
      ? triggerBtn
      : ((event?.currentTarget && event.currentTarget.nodeType === 1) ? event.currentTarget : null);

    if (quickAutoSendInFlight || Date.now() < quickAutoSendLockUntil) {
      if (actionBtn?.setAttribute) actionBtn.setAttribute('data-sending', 'true');
      return false;
    }

    const draft = getComposerDraftText();
    if (draft && !isDraftSameAsQuickTarget(draft, fillText, slash)) {
      showQuickToast(
        tr(
          '⚠️ 输入框已有草稿，为防覆盖已跳过直发（清空后重试，或 ⌘/Ctrl+点击仅填入）',
          '⚠️ Draft detected in composer; skipped auto-send to avoid overwriting'
        ),
        3600
      );
      return false;
    }

    quickAutoSendInFlight = true;
    quickAutoSendLockUntil = Date.now() + 800;
    if (actionBtn?.setAttribute) actionBtn.setAttribute('data-sending', 'true');
    if (quickAutoSendLockTimer) {
      clearTimeout(quickAutoSendLockTimer);
      quickAutoSendLockTimer = null;
    }
    quickAutoSendLockTimer = setTimeout(() => {
      quickAutoSendLockTimer = null;
      if (!quickAutoSendInFlight && actionBtn?.removeAttribute) {
        actionBtn.removeAttribute('data-sending');
      }
    }, 800);
    try {
      const fillRes = await fillComposerText(fillText, slash ? { slashCommand: slash } : {});
      if (!fillRes) return false;
      const sendRes = await submitCurrentComposer();
      if (sendRes?.ok) {
        if (id === 'compact') {
          showQuickToast(tr('⚡ 已直接发送 /compact 压缩', '⚡ Sent /compact'));
        } else {
          showQuickToast(tr(`⚡ 已直接发送「${label}」`, `⚡ Sent "${label}"`));
        }
        return true;
      }
      showQuickToast(
        tr(
          `已填入「${label}」（当前发送不可用，请手动回车）`,
          `Inserted "${label}" (send unavailable, press Enter)`
        ),
        3200
      );
      return false;
    } finally {
      quickAutoSendInFlight = false;
      if (Date.now() >= quickAutoSendLockUntil && actionBtn?.removeAttribute) {
        actionBtn.removeAttribute('data-sending');
      }
    }
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {}
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function getSessionIdFromLocation() {
    const pathname = String(location?.pathname || '');
    const m = pathname.match(/\/c\/([0-9a-fA-F-]{8,})/);
    return m ? m[1] : null;
  }

  function parseProjectIdFromHref(href) {
    const s = String(href || '');
    const m = s.match(/[?&]project=([^&#]+)/);
    if (!m || !m[1]) return '';
    try { return decodeURIComponent(m[1]).trim(); } catch { return m[1].trim(); }
  }

  function getProjectIdFromLocation() {
    try {
      const rawSearch = String(location?.search || '').trim();
      if (!rawSearch) return '';
      const q = rawSearch.startsWith('?') ? rawSearch : `?${rawSearch}`;
      return parseProjectIdFromHref(q);
    } catch {
      return '';
    }
  }

  function extractDomFallbackMarkdown(sessionId) {
    const blocks = [];
    const header = [
      '# Antigravity 会话记录（页面回退导出）',
      '',
      `- 会话 ID: \`${sessionId || 'unknown'}\``,
      `- 导出时间: ${new Date().toLocaleString('zh-CN', { hour12: false })}`,
      '',
      '---',
      ''
    ].join('\n');
    const main = document.querySelector('main') || document.body;
    const text = (main?.innerText || '').trim();
    blocks.push(text);
    return header + blocks.join('\n\n') + '\n';
  }

  function triggerBrowserDownload(filename, content) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function exportMarkdown() {
    const id = getSessionIdFromLocation();
    if (!id) {
      showQuickToast('当前页面未包含会话 ID');
      return { ok: false, error: '当前页面未包含会话 ID' };
    }

    const live = window.__AGContextMeterLive;
    if (live?.port && live?.token) {
      try {
        showQuickToast('正在导出会话 Markdown…');
        const resp = await fetch(`http://127.0.0.1:${live.port}/export-markdown`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-AG-Context-Token': live.token
          },
          body: JSON.stringify({ id })
        });
        const data = await resp.json();
        if (data && data.ok && typeof data.markdown === 'string') {
          const copied = await copyToClipboard(data.markdown);
          showQuickToast(copied ? '已导出至 ~/Downloads 并复制 Markdown' : `已导出至 ${data.savedPath}`);
          return data;
        }
        throw new Error(data?.error || '导出失败');
      } catch (err) {
        // 若本地伴侣服务异常，回退 DOM 导出
        const md = extractDomFallbackMarkdown(id);
        await copyToClipboard(md);
        triggerBrowserDownload(`antigravity-session-${id.slice(0, 8)}.md`, md);
        showQuickToast(`已回退下载 Markdown（${err?.message || '本地服务暂不可用'}）`);
        return { ok: true, fallback: true, markdown: md };
      }
    }

    const md = extractDomFallbackMarkdown(id);
    await copyToClipboard(md);
    triggerBrowserDownload(`antigravity-session-${id.slice(0, 8)}.md`, md);
    showQuickToast('已提取对话并下载 Markdown');
    return { ok: true, fallback: true, markdown: md };
  }

  const HIGH_RISK_RULES = [
    { label: 'rm -r / rm -rf', re: /(?:^|[\s;|&`(])rm\s+(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)\b/ },
    { label: 'git reset --hard', re: /\bgit\s+reset\s+--hard\b/ },
    { label: 'git clean -f', re: /\bgit\s+clean\s+-[a-zA-Z]*f/ },
    { label: 'git push', re: /\bgit\s+push\b/ },
    { label: 'git checkout -- / restore', re: /\bgit\s+(?:checkout\s+--|restore)\b/ },
    { label: 'sudo / mkfs / dd', re: /(?:^|[\s;|&`(])(?:sudo|mkfs(?:\.\w+)?)\b|\bdd\s+if=/ },
    { label: 'kill -9 / pkill / killall', re: /(?:^|[\s;|&`(])(?:kill\s+-9|pkill|killall)\b/ },
    { label: 'SQL DROP / TRUNCATE / DELETE', re: /\b(?:DROP\s+(?:TABLE|DATABASE)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i },
    { label: '1Password op item 变更', re: /\bop\s+item\s+(?:delete|edit|create)\b/ }
  ];

  function detectHighRiskLabels(text) {
    if (!text || text.length < 4) return [];
    const hits = [];
    for (const rule of HIGH_RISK_RULES) {
      if (rule.re.test(text)) hits.push(rule.label);
    }
    return hits;
  }

  const highRiskScanMemo = new WeakMap();

  function scanHighRiskCommands() {
    if (disposed) return 0;
    const viewport = document.querySelector('[data-testid="autoscroll-viewport"]');
    if (!viewport) return 0;
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    const targets = viewport.querySelectorAll('pre, code, [data-testid="tool-group-collapsible"]');
    let markedCount = 0;

    for (const el of targets) {
      if (el.closest('[data-testid="user-message"], .ag-risk-banner')) continue;
      if (el.tagName === 'CODE' && el.closest('pre, [data-testid="tool-group-collapsible"]')) continue;
      const text = (el.textContent || '').trim();
      if (!text) continue;
      if (el.tagName === 'CODE' && text.length > 220) continue;

      const isInlineCode = el.tagName === 'CODE';
      const card = isInlineCode ? el : (el.closest('[data-testid="turn-cards-container"]') || el);
      const memoSig = `${text.length}:${text.slice(0, 48)}:${text.slice(-32)}|${theme}`;
      const memo = highRiskScanMemo.get(el);
      if (memo && memo.sig === memoSig) {
        if (!memo.marked || card.getAttribute('data-ag-risk-card') === 'high') {
          if (memo.marked) markedCount++;
          continue;
        }
      }

      const hits = detectHighRiskLabels(text);
      if (!hits.length) {
        highRiskScanMemo.set(el, { sig: memoSig, marked: false });
        continue;
      }

      const summary = hits.slice(0, 3).join('、');

      if (card.getAttribute('data-ag-risk-card') !== 'high') {
        card.setAttribute('data-ag-risk-card', 'high');
      }
      if (isInlineCode) {
        card.setAttribute('title', `🛡️ 高危命令预警：检测到 ${summary}，请人工核对`);
      } else {
        let banner = card.querySelector(':scope > .ag-risk-banner');
        if (!banner && card.parentElement && card.previousElementSibling?.classList?.contains('ag-risk-banner')) {
          banner = card.previousElementSibling;
        }
        const expectedText = `🛡️ 高危命令预警：检测到 ${summary}，请人工核对`;
        if (!banner) {
          banner = document.createElement('div');
          banner.className = 'ag-risk-banner';
          banner.textContent = expectedText;
          if (card.tagName === 'BUTTON' || card.tagName === 'PRE') {
            card.parentElement?.insertBefore(banner, card);
          } else {
            card.insertBefore(banner, card.firstChild);
          }
        } else if (banner.textContent !== expectedText) {
          banner.textContent = expectedText;
        }
        if (banner.getAttribute('data-ag-theme') !== theme) {
          banner.setAttribute('data-ag-theme', theme);
        }
      }
      highRiskScanMemo.set(el, { sig: memoSig, marked: true });
      markedCount++;
    }
    return markedCount;
  }

  function clearSingleLongFold(targetEl) {
    if (!targetEl) return;
    targetEl.removeAttribute?.('data-ag-fold-kind');
    targetEl.removeAttribute?.('data-ag-fold-state');
    targetEl.removeAttribute?.('data-ag-fold-theme');
    const next = targetEl.nextElementSibling;
    if (next?.getAttribute?.('data-ag-fold-ui') === '1' || next?.classList?.contains?.('ag-fold-bar')) {
      safeRemove(next);
    }
  }

  function clearAllLongFolds() {
    document.querySelectorAll('.ag-fold-bar[data-ag-fold-ui="1"], [data-ag-fold-ui="1"]').forEach(safeRemove);
    document.querySelectorAll('[data-ag-fold-kind], [data-ag-fold-state], [data-ag-fold-theme]').forEach((el) => {
      el.removeAttribute('data-ag-fold-kind');
      el.removeAttribute('data-ag-fold-state');
      el.removeAttribute('data-ag-fold-theme');
    });
  }

  function formatLongFoldBtnLabel(kind, isCollapsed, lineCount) {
    if (kind === 'code') {
      if (isCollapsed) {
        return lineCount > 1
          ? tr(`▸ 展开代码（共 ${lineCount} 行）`, `▸ Expand code (${lineCount} lines)`)
          : tr('▸ 展开代码', '▸ Expand code');
      }
      return lineCount > 1
        ? tr(`▾ 收起代码（共 ${lineCount} 行）`, `▾ Collapse code (${lineCount} lines)`)
        : tr('▾ 收起代码', '▾ Collapse code');
    }
    if (kind === 'user') {
      return isCollapsed
        ? tr('▸ 展开消息', '▸ Expand message')
        : tr('▾ 收起消息', '▾ Collapse message');
    }
    return isCollapsed
      ? tr('▸ 展开全文', '▸ Expand full reply')
      : tr('▾ 收起长回复', '▾ Collapse reply');
  }

  function measureFoldableMetrics(el) {
    if (!el) return { height: 0, textLen: 0, lineCount: 0 };
    const isCollapsed = el.getAttribute?.('data-ag-fold-state') === 'collapsed';
    const rectH = Number(el.getBoundingClientRect?.().height || 0);
    const scrollH = Number(el.scrollHeight || 0);
    const rawText = String(el.textContent || '');
    const trimmed = rawText.trim();
    const textLen = trimmed.length;
    const lineCount = trimmed ? trimmed.split(/\r?\n/).length : 0;
    const prevRec = foldNaturalHeightMap.get(el);
    let cachedH = typeof prevRec === 'number' ? prevRec : Number(prevRec?.height || 0);
    const prevTextLen = typeof prevRec === 'object' && prevRec ? Number(prevRec.textLen || 0) : 0;
    // 仅当文本本身大幅缩短（例如原地编辑删减内容）时才允许重置自然高度缓存，
    // 防止内层 <pre> 折叠或 hover 工具栏显隐把外层缓存覆写成矮值导致反复拆装抖动
    if (prevTextLen > 0 && textLen < prevTextLen * 0.7) {
      cachedH = 0;
    }
    const liveH = isCollapsed ? scrollH : Math.max(scrollH, rectH);
    if (liveH > cachedH) {
      cachedH = liveH;
    }
    if (cachedH > 0) {
      foldNaturalHeightMap.set(el, { height: cachedH, textLen });
    }
    return {
      height: Math.max(liveH, cachedH),
      textLen,
      lineCount
    };
  }

  function isHoveringFoldTarget(el) {
    if (!el) return false;
    try {
      if (el.matches?.(':hover')) return true;
      const next = el.nextElementSibling;
      if (next && (next.getAttribute?.('data-ag-fold-ui') === '1' || next.classList?.contains?.('ag-fold-bar')) && next.matches?.(':hover')) {
        return true;
      }
    } catch {}
    return false;
  }

  const foldAutoInitStateMap = new WeakMap();

  function upsertLongFoldControl(targetEl, kind, defaultState, theme, lineCount) {
    if (!targetEl || !targetEl.parentElement) return false;
    const savedState = foldUserStateMap.get(targetEl);
    const autoInitState = foldAutoInitStateMap.get(targetEl);
    let state;
    if (savedState === 'collapsed' || savedState === 'expanded') {
      state = savedState;
    } else if (autoInitState === 'collapsed' && defaultState === 'expanded') {
      // 历史消息一旦折叠，不再因后续新一轮流式输出自动翻回展开（防止上方高度暴涨顶偏视口）
      state = 'collapsed';
    } else {
      state = defaultState;
      if (!autoInitState) foldAutoInitStateMap.set(targetEl, state);
    }
    const isCollapsed = state === 'collapsed';

    if (targetEl.getAttribute('data-ag-fold-kind') !== kind) targetEl.setAttribute('data-ag-fold-kind', kind);
    if (targetEl.getAttribute('data-ag-fold-state') !== state) targetEl.setAttribute('data-ag-fold-state', state);
    if (targetEl.getAttribute('data-ag-fold-theme') !== theme) targetEl.setAttribute('data-ag-fold-theme', theme);

    let bar = targetEl.nextElementSibling;
    if (!(bar && (bar.getAttribute?.('data-ag-fold-ui') === '1' || bar.classList?.contains?.('ag-fold-bar')))) {
      bar = document.createElement('div');
      bar.className = 'ag-fold-bar';
      bar.setAttribute('data-ag-fold-ui', '1');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-fold-btn';
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        const curState = targetEl.getAttribute('data-ag-fold-state') === 'collapsed' ? 'collapsed' : 'expanded';
        const nextState = curState === 'collapsed' ? 'expanded' : 'collapsed';
        foldUserStateMap.set(targetEl, nextState);
        targetEl.setAttribute('data-ag-fold-state', nextState);
        btn.setAttribute('aria-expanded', nextState === 'expanded' ? 'true' : 'false');
        const nextCollapsed = nextState === 'collapsed';
        const latestLines = Number(bar.__agFoldLineCount || 0);
        btn.textContent = formatLongFoldBtnLabel(kind, nextCollapsed, latestLines);
        if (nextCollapsed) {
          try {
            const vp = getScrollViewport();
            const vpTop = vp?.getBoundingClientRect?.().top ?? 0;
            const targetTop = targetEl.getBoundingClientRect?.().top ?? vpTop;
            if (targetTop < vpTop) {
              targetEl.scrollIntoView?.({ block: 'nearest', behavior: getPreferredScrollBehavior() });
            }
          } catch {}
        }
      });
      bar.appendChild(btn);
      targetEl.parentElement.insertBefore(bar, targetEl.nextSibling);
    }

    if (bar.getAttribute('data-ag-fold-for') !== kind) bar.setAttribute('data-ag-fold-for', kind);
    if (bar.getAttribute('data-ag-theme') !== theme) bar.setAttribute('data-ag-theme', theme);
    bar.__agFoldLineCount = lineCount;

    const btn = bar.querySelector?.('.ag-fold-btn') || bar.firstElementChild;
    if (btn) {
      const wantExpanded = isCollapsed ? 'false' : 'true';
      if (btn.getAttribute('aria-expanded') !== wantExpanded) btn.setAttribute('aria-expanded', wantExpanded);
      const wantLabel = formatLongFoldBtnLabel(kind, isCollapsed, lineCount);
      if (btn.textContent !== wantLabel) btn.textContent = wantLabel;
    }
    return true;
  }

  function scanLongFoldables() {
    if (disposed) return 0;
    if (!longFoldEnabled) {
      clearAllLongFolds();
      return 0;
    }
    const viewport = getScrollViewport();
    if (!viewport) return 0;

    const prevScrollHeight = viewport.scrollHeight || 0;
    const wasNearBottom = (prevScrollHeight - (viewport.scrollTop || 0) - (viewport.clientHeight || 0)) <= 64;

    ensureDocStyle();
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    const busy = isAssistantBusy();
    const agentResponses = Array.from(viewport.querySelectorAll('[data-testid="agent-response"]'));
    const latestAgentResponse = agentResponses.length ? agentResponses[agentResponses.length - 1] : null;
    let count = 0;

    // 1. 长代码块（pre）
    const pres = Array.from(viewport.querySelectorAll('pre'));
    for (const pre of pres) {
      if (
        pre.closest(`[data-testid="user-message"], [data-testid="thinking-collapsible-trigger"], [data-testid="tool-group-collapsible"], #${FILE_EDITOR_WRAP_ID}, .ag-fold-bar`)
      ) {
        continue;
      }
      if (pre.parentElement?.previousElementSibling?.matches?.('[data-testid="thinking-collapsible-trigger"]')) {
        continue;
      }
      const { height, lineCount } = measureFoldableMetrics(pre);
      const alreadyFolded = pre.hasAttribute('data-ag-fold-kind');
      const hit = alreadyFolded ? (lineCount > 14 || height > 240) : (lineCount > 18 || height > 320);
      if (!hit) {
        if (alreadyFolded && !isHoveringFoldTarget(pre)) clearSingleLongFold(pre);
        continue;
      }
      const inStreamingLatest = Boolean(busy && latestAgentResponse && latestAgentResponse.contains(pre));
      const defaultState = inStreamingLatest ? 'expanded' : 'collapsed';
      if (upsertLongFoldControl(pre, 'code', defaultState, theme, lineCount)) count++;
    }

    // 2. 长 Markdown / AI 回复（历史旧轮默认折叠且不随 busy 自动展开；仅最新一轮默认展开并附收起按钮）
    const mdRoots = Array.from(viewport.querySelectorAll('[data-markdown-root]'));
    for (const md of mdRoots) {
      if (
        md.closest('[data-testid="user-message"], [data-testid="thinking-collapsible-trigger"], .ag-fold-bar') ||
        md.parentElement?.previousElementSibling?.matches?.('[data-testid="thinking-collapsible-trigger"]')
      ) {
        continue;
      }
      const hostTurn = md.closest('[data-testid="agent-response"]');
      if (!hostTurn) continue;
      const { height, textLen, lineCount } = measureFoldableMetrics(md);
      const alreadyFolded = md.hasAttribute('data-ag-fold-kind');
      const hit = alreadyFolded
        ? (height > 340 || (textLen > 650 && lineCount > 10))
        : (height > 480 || (height === 0 && textLen > 900 && lineCount > 14));
      if (!hit) {
        if (alreadyFolded && !isHoveringFoldTarget(md)) clearSingleLongFold(md);
        continue;
      }
      const isLatest = Boolean(latestAgentResponse && latestAgentResponse.contains(md));
      const defaultState = isLatest ? 'expanded' : 'collapsed';
      if (upsertLongFoldControl(md, 'markdown', defaultState, theme, lineCount)) count++;
    }

    // 3. 长用户消息（宿主原生已收起的不重复干涉；展开后提供收起按钮）
    const userMsgs = Array.from(viewport.querySelectorAll('[data-testid="user-message"]'));
    for (const msg of userMsgs) {
      const contentEl = msg.querySelector?.('[data-testid="user-message-content"]') || msg;
      const clsStr = String(contentEl.className || '');
      const nativeCollapsed = clsStr.includes('max-h-[9em]') && !contentEl.hasAttribute('data-ag-fold-kind');
      if (nativeCollapsed) continue;
      if (clsStr.includes('max-h-[9em]')) {
        clearSingleLongFold(contentEl);
        continue;
      }
      const { height, textLen, lineCount } = measureFoldableMetrics(contentEl);
      const alreadyFolded = contentEl.hasAttribute('data-ag-fold-kind');
      const hit = alreadyFolded
        ? (height > 190 || (textLen > 300 && lineCount > 6))
        : (height > 260 || (height === 0 && textLen > 420 && lineCount > 8));
      if (!hit) {
        if (alreadyFolded && !isHoveringFoldTarget(contentEl)) clearSingleLongFold(contentEl);
        continue;
      }
      if (upsertLongFoldControl(contentEl, 'user', 'expanded', theme, lineCount)) count++;
    }

    // 若折叠条插入或状态变更引起高度变化，原贴底状态保持贴底不漂移
    if (wasNearBottom && (viewport.scrollHeight || 0) !== prevScrollHeight) {
      viewport.scrollTop = viewport.scrollHeight;
    }

    return count;
  }

  function toggleAllLongFolds(forceCollapse = null) {
    const targets = Array.from(document.querySelectorAll('[data-ag-fold-kind]'));
    if (!targets.length) return 0;
    const anyExpanded = targets.some((el) => el.getAttribute('data-ag-fold-state') !== 'collapsed');
    const nextState = typeof forceCollapse === 'boolean'
      ? (forceCollapse ? 'collapsed' : 'expanded')
      : (anyExpanded ? 'collapsed' : 'expanded');
    for (const el of targets) {
      foldUserStateMap.set(el, nextState);
    }
    return scanLongFoldables();
  }

  function getPreferredScrollBehavior() {
    try {
      if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        return 'auto';
      }
    } catch {}
    return 'smooth';
  }

  function getScrollViewport() {
    return document.querySelector('[data-testid="autoscroll-viewport"]');
  }

  function scrollToTop() {
    const vp = getScrollViewport();
    if (vp) vp.scrollTo({ top: 0, behavior: getPreferredScrollBehavior() });
  }

  function scrollToPrevTurn() {
    const vp = getScrollViewport();
    if (!vp) return;
    const vpRect = vp.getBoundingClientRect();
    const msgs = Array.from(vp.querySelectorAll('[data-testid="user-message"]'));
    let targetTop = 0;
    for (const msg of msgs) {
      const r = msg.getBoundingClientRect();
      const relTop = r.top - vpRect.top + vp.scrollTop;
      if (relTop < vp.scrollTop - 16) {
        targetTop = Math.max(0, relTop - 12);
      }
    }
    vp.scrollTo({ top: targetTop, behavior: getPreferredScrollBehavior() });
  }

  function scrollToNextTurn() {
    const vp = getScrollViewport();
    if (!vp) return;
    const vpRect = vp.getBoundingClientRect();
    const msgs = Array.from(vp.querySelectorAll('[data-testid="user-message"]'));
    for (const msg of msgs) {
      const r = msg.getBoundingClientRect();
      const relTop = r.top - vpRect.top + vp.scrollTop;
      if (relTop > vp.scrollTop + 24) {
        vp.scrollTo({ top: Math.max(0, relTop - 12), behavior: getPreferredScrollBehavior() });
        return;
      }
    }
    vp.scrollTo({ top: vp.scrollHeight, behavior: getPreferredScrollBehavior() });
  }

  function scrollToNextOrBottom() {
    const vp = getScrollViewport();
    if (!vp) return;
    vp.scrollTo({ top: vp.scrollHeight, behavior: getPreferredScrollBehavior() });
  }

  function setNavBtnContent(btn, iconSvg, text) {
    if (!btn) return;
    if (btn._navIconSvg === iconSvg && btn._navLabelText === text && btn.children?.length >= 2) return;
    btn._navIconSvg = iconSvg;
    btn._navLabelText = text;
    btn.textContent = '';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'ag-nav-icon';
    iconSpan.innerHTML = iconSvg;
    const labelSpan = document.createElement('span');
    labelSpan.className = 'ag-nav-label';
    labelSpan.textContent = text;
    btn.appendChild(iconSpan);
    btn.appendChild(labelSpan);
  }

  function updateThinkToggleLabel() {
    const btn = document.getElementById('ag-nav-think');
    if (!btn) return;
    const triggers = Array.from(document.querySelectorAll('[data-testid="thinking-collapsible-trigger"]'));
    const hasCollapsed = triggers.some((t) => t.getAttribute('aria-expanded') !== 'true');
    setNavBtnContent(
      btn,
      CHAT_NAV_ICONS.think,
      hasCollapsed || triggers.length === 0
        ? tr('展开思考', 'Expand Thoughts')
        : tr('收起思考', 'Collapse Thoughts')
    );
  }

  function toggleAllThinking() {
    const triggers = Array.from(document.querySelectorAll('[data-testid="thinking-collapsible-trigger"]'));
    if (!triggers.length) {
      showQuickToast('当前对话暂无可展开的思考块');
      return 0;
    }
    const hasCollapsed = triggers.some((t) => t.getAttribute('aria-expanded') !== 'true');
    let toggled = 0;
    for (const trg of triggers) {
      const key = getThinkingTriggerKey(trg);
      if (hasCollapsed) {
        if (key) {
          userCollapsedThinkingKeys.delete(key);
          keepExpandedThinkingKeys.add(key);
        }
      } else if (key) {
        keepExpandedThinkingKeys.delete(key);
        userCollapsedThinkingKeys.add(key);
      }
      const expanded = trg.getAttribute('aria-expanded') === 'true';
      if ((hasCollapsed && !expanded) || (!hasCollapsed && expanded)) {
        trg.click();
        toggled++;
      }
      if (hasCollapsed) disarmThinkingAutoCollapse(trg);
    }
    updateThinkToggleLabel();
    if (hasCollapsed) {
      setTimeout(() => {
        if (!disposed) {
          localizeThinkingShells();
          void translateExpandedThoughts();
        }
      }, 80);
    }
    return toggled;
  }

  function positionChatNavFloat(nav) {
    if (!nav) return;
    const openModal = typeof document.querySelector === 'function'
      ? document.querySelector('[aria-modal="true"]:not([hidden])')
      : null;
    if (openModal && openModal.offsetWidth > 0 && openModal.offsetHeight > 0) {
      nav.hidden = true;
      return;
    }
    const vp = getScrollViewport();
    if (!vp) {
      nav.hidden = true;
      return;
    }
    const vpRect = vp.getBoundingClientRect();
    if (vpRect.width < 120 || vpRect.height < 120) {
      nav.hidden = true;
      return;
    }
    nav.hidden = false;
    const composer = document.querySelector('.surface-composer');
    const composerRect = composer?.getBoundingClientRect();
    const quickBar = document.getElementById(QUICK_BAR_ID);
    const quickBarRect = quickBar?.getBoundingClientRect();
    const navRect = nav.getBoundingClientRect();
    const hasRightMargin = composerRect && composerRect.width > 0 && (vpRect.right - composerRect.right >= 42);
    const composerTop = (composerRect && composerRect.height > 0) ? composerRect.top : null;
    const upperTop = (composerTop !== null && quickBarRect && quickBarRect.height > 0)
      ? Math.min(composerTop, quickBarRect.top)
      : composerTop;
    const bottomAnchor = upperTop !== null ? (upperTop - 8) : vpRect.bottom;
    const top = Math.min(window.innerHeight - navRect.height - 8, Math.max(vpRect.top + 12, bottomAnchor - navRect.height));
    if (hasRightMargin) {
      nav.style.right = 'auto';
      nav.style.left = `${Math.round(composerRect.right + 10)}px`;
    } else {
      const right = Math.max(6, window.innerWidth - vpRect.right + 6);
      nav.style.left = 'auto';
      nav.style.right = `${Math.round(right)}px`;
    }
    nav.style.top = `${Math.round(top)}px`;
  }

  function getChatNavDefinitions() {
    return [
      { id: 'ag-nav-top', icon: CHAT_NAV_ICONS.top, text: tr('顶部', 'Top'), title: tr('跳回当前对话最顶部', 'Scroll to top'), onClick: scrollToTop },
      { id: 'ag-nav-prev', icon: CHAT_NAV_ICONS.prev, text: tr('上一轮', 'Prev'), title: tr('跳到上一条用户提问', 'Previous turn'), onClick: scrollToPrevTurn },
      { id: 'ag-nav-next', icon: CHAT_NAV_ICONS.next, text: tr('下一轮', 'Next'), title: tr('跳到下一条用户提问', 'Next turn'), onClick: scrollToNextTurn },
      { id: 'ag-nav-bottom', icon: CHAT_NAV_ICONS.bottom, text: tr('底部', 'Bottom'), title: tr('直达最新回复底部', 'Scroll to bottom'), onClick: scrollToNextOrBottom },
      { id: 'ag-nav-think', icon: CHAT_NAV_ICONS.think, text: tr('展开思考', 'Expand Thoughts'), title: tr('一键展开或收起当前对话全部思考过程', 'Toggle all thought blocks'), onClick: () => { toggleAllThinking(); } }
    ];
  }

  function updateChatNavLanguage() {
    const nav = document.getElementById(CHAT_NAV_ID);
    if (!nav) return;
    nav.setAttribute('aria-label', tr('长对话快捷导航', 'Chat Quick Navigation'));
    for (const item of getChatNavDefinitions()) {
      const btn = document.getElementById(item.id);
      if (!btn) continue;
      if (item.id !== 'ag-nav-think') setNavBtnContent(btn, item.icon, item.text);
      btn.title = item.title;
    }
    updateThinkToggleLabel();
  }

  function ensureChatNavFloat() {
    if (disposed || featureFlags.showChatNav === false) return;
    ensureDocStyle();
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    const vp = getScrollViewport();
    const mountRoot = vp?.closest?.('.agy-sheet')
      || (typeof document.querySelector === 'function' ? document.querySelector('.agy-sheet') : null)
      || document.body;
    let nav = document.getElementById(CHAT_NAV_ID);
    if (!nav) {
      nav = document.createElement('div');
      nav.id = CHAT_NAV_ID;
      nav.setAttribute('aria-label', tr('长对话快捷导航', 'Chat Quick Navigation'));
      for (const item of getChatNavDefinitions()) {
        const btn = document.createElement('button');
        btn.id = item.id;
        btn.type = 'button';
        btn.className = 'ag-nav-btn';
        setNavBtnContent(btn, item.icon, item.text);
        btn.title = item.title;
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', item.onClick);
        nav.appendChild(btn);
      }
      mountRoot.appendChild(nav);
    } else if (mountRoot && nav.parentElement !== mountRoot) {
      mountRoot.appendChild(nav);
    }
    if (nav.getAttribute('data-ag-theme') !== theme) {
      nav.setAttribute('data-ag-theme', theme);
    }
    updateThinkToggleLabel();
    positionChatNavFloat(nav);
  }

  const AUTO_ACCEPT_WHITELIST = new Set([
    'proceed', 'accept', 'accept all', 'accept changes', 'accept step', 'allow once',
    '继续', '接受', '全部接受', '接受更改', '接受此步骤', '允许一次'
  ]);
  const AUTO_ACCEPT_BLACKLIST = /\b(delete|remove|reject|deny|cancel|stop|abort|discard|reset|uninstall|kill|terminate|revoke)\b|删除|移除|拒绝|取消|停止|中止|丢弃|重置|卸载|终止|撤销/i;

  function runAutoAcceptTick() {
    if (!autoAcceptEnabled || disposed) return;
    scanHighRiskCommands();
    const container = document.querySelector('main') || document.body;
    if (!container) return;
    const now = Date.now();
    const buttons = container.querySelectorAll('button');
    for (const btn of buttons) {
      if (btn.closest(`#${QUICK_BAR_ID}, #${CHAT_NAV_ID}, #${METER_HOST_ID}, #${FILE_CTX_MENU_ID}, #${TRANSCRIPT_SEARCH_MODAL_ID}, #${NATIVE_SEARCH_PANEL_ID}, #${INLINE_EDIT_BOX_ID}, [data-ag-enhancer], .ag-fold-bar, [data-ag-fold-ui="1"], [data-agy-hans-ui], [data-agy-context-capsule], [data-testid="interaction-takeover-card"], [data-testid="ask-question-entry-readonly"], [data-testid="inline-permission-card"], [data-testid="ask-question-card"], [data-testid="user-question-card"]`)) continue;
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
      if (btn.offsetWidth <= 0 || btn.offsetHeight <= 0) continue;
      const rawText = (btn.textContent || '').replace(/\s+/g, ' ').trim();
      if (!rawText || rawText.length > 32) continue;
      if (AUTO_ACCEPT_BLACKLIST.test(rawText)) continue;
      if (!AUTO_ACCEPT_WHITELIST.has(rawText.toLowerCase())) continue;
      const cardScope = btn.closest('[data-testid="agent-response"], [data-testid="turn-cards-container"], [role="dialog"], [data-testid="interaction-takeover-card"]');
      if (cardScope && cardScope.querySelector('[data-ag-risk-card="high"]')) {
        const lastWarn = autoClickedButtons.get(btn) || 0;
        if (now - lastWarn >= 5000) {
          autoClickedButtons.set(btn, now);
          showQuickToast('⚠️ 检测到高危命令，已跳过自动确认');
        }
        continue;
      }
      const lastClicked = autoClickedButtons.get(btn) || 0;
      if (now - lastClicked < 3000) continue;
      autoClickedButtons.set(btn, now);
      try {
        btn.click();
        showQuickToast(`已自动确认: ${rawText}`);
      } catch {}
    }
  }

  function updateAutoAcceptBtn() {
    const btn = document.getElementById('ag-qcap-autoaccept');
    if (!btn) return;
    btn.textContent = autoAcceptEnabled ? tr('自动确认: 开', 'Auto-Accept: ON') : tr('自动确认: 关', 'Auto-Accept: OFF');
    btn.setAttribute('data-active', autoAcceptEnabled ? 'true' : 'false');
    btn.title = autoAcceptEnabled
      ? tr('自动确认已开启（仅点击 Proceed / Accept / 继续 等安全步骤按钮）；点击关闭', 'Auto-Accept enabled for safe Proceed / Accept buttons; click to disable')
      : tr('开启后自动点击对话中的 Proceed / Accept / 继续 等确认按钮（默认关闭）', 'Enable auto-clicking Proceed / Accept confirmation buttons (off by default)');
  }

  function formatBrainTooltip(stats) {
    if (!stats || !stats.ok) return tr('点击查询历史会话本地缓存大小', 'Click to check local session cache size');
    const lines = [tr(`本地会话缓存：共 ${stats.count} 个对话，合计 ${stats.totalMB} MB`, `Session cache: ${stats.count} chats, ${stats.totalMB} MB total`)];
    if (Array.isArray(stats.topSessions) && stats.topSessions.length) {
      lines.push('', tr('占用 Top 5：', 'Top 5 sessions:'));
      stats.topSessions.forEach((s, idx) => {
        lines.push(`${idx + 1}. ${s.title || s.shortId} (${s.shortId}) — ${s.mb} MB`);
      });
    }
    lines.push('', tr('目录：~/.gemini/antigravity/brain（只读统计，点击刷新并复制明细）', 'Path: ~/.gemini/antigravity/brain (read-only, click to refresh & copy)'));
    return lines.join('\n');
  }

  async function refreshBrainStats(showDetailToast = false) {
    const res = await postToLiveHost('/brain-stats', {});
    if (!res || !res.ok) {
      if (showDetailToast) showQuickToast(tr('缓存统计获取失败（本地服务未连接）', 'Failed to fetch cache stats (service offline)'));
      return null;
    }
    latestBrainStats = res;
    const btn = document.getElementById('ag-qcap-brain');
    if (btn) {
      btn.textContent = tr(`缓存 ${res.totalMB}MB`, `Cache ${res.totalMB}MB`);
      btn.title = formatBrainTooltip(res);
    }
    if (showDetailToast) {
      const summary = formatBrainTooltip(res);
      await copyToClipboard(summary);
      const top1 = res.topSessions && res.topSessions[0];
      showQuickToast(
        top1
          ? tr(`共 ${res.count} 个会话 (${res.totalMB}MB)，最大: ${top1.title} (${top1.mb}MB)，明细已复制`, `${res.count} sessions (${res.totalMB}MB), largest: ${top1.title} (${top1.mb}MB), copied`)
          : tr(`共 ${res.count} 个会话 (${res.totalMB}MB)，明细已复制`, `${res.count} sessions (${res.totalMB}MB), copied`)
      );
    }
    return res;
  }

  function buildCompactBtnTitle(risk = null) {
    const autoTag = autoCompactEnabled
      ? tr('（已开启 240K 自动压缩，可在套件设置关闭）', ' (240K Auto-Compact ON)')
      : tr('（240K 自动压缩已关闭，可在套件设置开启）', ' (240K Auto-Compact OFF)');
    if (risk?.cacheDropDetected) {
      return tr(
        '⚠ 检测到缓存已失效（命中率归零），每步需重读全部前文约 4~5 分钟并消耗大量额度，建议立即发 /compact 压缩',
        '⚠ Cache expired (0% hit), causing 4-5m stalls & heavy quota drain. Run /compact now'
      ) + autoTag;
    }
    if ((risk?.contextUsed || 0) >= 328000) {
      return tr(
        '⚠ 上下文已超 328K（官方要到 512K 才压缩，此时停顿超 3 分钟极易触发缓存失效变慢），建议尽快发 /compact 压缩',
        '⚠ Above 328K (client waits until 512K; >3m idle stalls 4-5m). Run /compact soon'
      ) + autoTag;
    }
    if ((risk?.contextUsed || 0) >= 240000 || (risk?.percent || 0) >= 70) {
      return tr(
        '⚡ 上下文已超 240K（官方默认 512K 才压缩），现在压缩可避免后续缓存失效卡顿',
        '⚡ Above 240K (official threshold is 512K); compacting now prevents 300K+ stalls'
      ) + autoTag;
    }
    return tr(
      '快速填入 /compact 压缩上下文（官方默认 512K 才自动压缩，超 240K 后一旦缓存失效会每步卡顿 4~5 分钟；可在套件设置开关 240K 自动压缩）',
      'Fill /compact command (official auto-compact waits until 512K; compacting around 240K prevents 4-5m cache-expired stalls)'
    ) + autoTag;
  }

  function hideQuickBarTooltip() {
    const tip = document.getElementById(QUICK_BAR_TOOLTIP_ID);
    if (tip) tip.hidden = true;
  }

  function showQuickBarTooltip(anchorBtn, act) {
    if (disposed || !anchorBtn || !act) return;
    ensureDocStyle();
    const { host } = getMeterHostAndShadow();
    const theme = resolveHostTheme(host);
    let tip = document.getElementById(QUICK_BAR_TOOLTIP_ID);
    if (!tip) {
      tip = document.createElement('div');
      tip.id = QUICK_BAR_TOOLTIP_ID;
      tip.setAttribute('role', 'tooltip');

      const topRow = document.createElement('div');
      topRow.className = 'ag-qtip-top';

      const titleWrap = document.createElement('div');
      titleWrap.className = 'ag-qtip-title-wrap';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'ag-qtip-title';

      const recSpan = document.createElement('span');
      recSpan.className = 'ag-qtip-rec';

      titleWrap.appendChild(titleSpan);
      titleWrap.appendChild(recSpan);

      const tagSpan = document.createElement('span');
      tagSpan.className = 'ag-qtip-tag';

      topRow.appendChild(titleWrap);
      topRow.appendChild(tagSpan);

      const roleDiv = document.createElement('div');
      roleDiv.className = 'ag-qtip-role';

      const sceneDiv = document.createElement('div');
      sceneDiv.className = 'ag-qtip-scene';

      tip.appendChild(topRow);
      tip.appendChild(roleDiv);
      tip.appendChild(sceneDiv);
      (document.body || document.documentElement)?.appendChild(tip);
    }

    const titleEl = tip.querySelector('.ag-qtip-title');
    const recEl = tip.querySelector('.ag-qtip-rec');
    const tagEl = tip.querySelector('.ag-qtip-tag');
    const roleEl = tip.querySelector('.ag-qtip-role');
    const sceneEl = tip.querySelector('.ag-qtip-scene');

    if (titleEl) titleEl.textContent = act.label || '';
    if (recEl) {
      if (act.rec) {
        recEl.textContent = act.rec;
        recEl.hidden = false;
      } else {
        recEl.textContent = '';
        recEl.hidden = true;
      }
    }
    if (tagEl) {
      tagEl.textContent = act.tag
        ? (act.isCustom ? act.tag : `${tr('推荐用途：', 'Use case: ')}${act.tag}`)
        : '';
    }
    if (roleEl) {
      roleEl.textContent = act.role ? `${tr('作用：', 'Role: ')}${act.role}` : (act.title || '');
    }
    if (sceneEl) {
      let sceneText = act.scene || '';
      if (act.poolId === 'compact') {
        const risk = extractContextRiskState();
        const autoStr = autoCompactEnabled
          ? tr('240K 自动压缩: 已开启', '240K Auto-Compact: ON')
          : tr('240K 自动压缩: 已关闭', '240K Auto-Compact: OFF');
        if (risk.cacheDropDetected) {
          sceneText = tr('⚠️ 当前检测到缓存已失效，建议立刻执行 /compact 压缩！', '⚠️ Cache expired — run /compact immediately!');
        } else if (risk.contextUsed >= 240000) {
          sceneText = tr(`当前已达 ${Math.round(risk.contextUsed / 1000)}K，建议尽快压缩 · ${autoStr}`, `At ${Math.round(risk.contextUsed / 1000)}K — compact soon · ${autoStr}`);
        } else {
          sceneText = `${sceneText}（${autoStr}）`;
        }
      }
      if (sceneText) {
        sceneEl.textContent = act.isCustom
          ? `${tr('内容：', 'Prompt: ')}${sceneText}`
          : `${tr('场景：', 'When to use: ')}${sceneText}`;
        sceneEl.hidden = false;
      } else {
        sceneEl.textContent = '';
        sceneEl.hidden = true;
      }
    }

    tip.setAttribute('data-ag-theme', theme);
    tip.hidden = false;

    try {
      if (typeof anchorBtn.getBoundingClientRect === 'function') {
        const rect = anchorBtn.getBoundingClientRect();
        const vw = window.innerWidth || 1280;
        const tipW = tip.offsetWidth || 360;
        const tipH = tip.offsetHeight || 68;
        const left = Math.max(12, Math.min(vw - tipW - 12, Math.round(rect.left || 12)));
        const top = Math.max(8, Math.round((rect.top || 76) - tipH - 7));
        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
      }
    } catch {}
  }

  function getQuickBarActions() {
    const actions = [];
    for (const item of BUILTIN_QUICK_POOL) {
      if (quickPoolState[item.id] === false) continue;
      const btnId = `ag-qcap-${item.id}`;
      const label = item.labelEn ? tr(item.label, item.labelEn) : item.label;
      const rec = item.recEn !== undefined ? tr(item.rec || '', item.recEn || '') : (item.rec || '');
      const tag = item.tagEn !== undefined ? tr(item.tag || '', item.tagEn || '') : (item.tag || '');
      const role = item.roleEn ? tr(item.role || item.title, item.roleEn) : (item.role || item.title);
      const scene = item.sceneEn ? tr(item.scene || '', item.sceneEn) : (item.scene || '');
      const title = item.id === 'compact'
        ? buildCompactBtnTitle(extractContextRiskState())
        : (item.titleEn ? tr(item.title, item.titleEn) : item.title);

      if (item.builtinAction === 'copyid') {
        actions.push({
          id: btnId,
          poolId: item.id,
          label,
          rec,
          tag,
          role,
          scene,
          title,
          onClick: async () => {
            const id = getSessionIdFromLocation();
            if (!id) {
              showQuickToast(tr('当前页面未包含会话 ID', 'No conversation ID in current URL'));
              return;
            }
            const ok = await copyToClipboard(id);
            showQuickToast(ok ? tr(`已复制会话 ID (${id.slice(0, 8)})`, `Copied ID (${id.slice(0, 8)})`) : tr('复制失败，请检查剪贴板权限', 'Copy failed'));
          }
        });
        continue;
      }

      if (item.builtinAction === 'export') {
        actions.push({
          id: btnId,
          poolId: item.id,
          label,
          rec,
          tag,
          role,
          scene,
          title,
          onClick: () => { void exportMarkdown(); }
        });
        continue;
      }

      const fillText = String(item.text || '');
      const itemAutoSend = Boolean(item.supportsAutoSend && quickBuiltinAutoSendEnabled);
      const roleDesc = itemAutoSend
        ? `${role}${tr(' · ⚡ 点击直接发送（按住 ⌘/Ctrl 仅填入）', ' · ⚡ Auto-send on click (⌘/Ctrl to insert)')}`
        : `${role}${tr('（按住 ⌘/Ctrl 点击可直接发送）', ' (hold ⌘/Ctrl + click to send)')}`;
      const actTitle = itemAutoSend ? `${title}${tr(' · ⚡ 点击直接发送', ' · ⚡ Auto-send')}` : title;
      actions.push({
        id: btnId,
        poolId: item.id,
        label,
        rec,
        tag,
        role: roleDesc,
        scene,
        title: actTitle,
        fillText,
        autoSend: itemAutoSend,
        onClick: async (ev, btnEl) => runQuickPromptAction({
          fillText,
          slash: item.slash || '',
          label,
          id: item.id,
          defaultAutoSend: itemAutoSend,
          event: ev,
          triggerBtn: btnEl
        })
      });
    }

    const customList = Array.isArray(customQuickPrompts) ? customQuickPrompts : [];
    customList.forEach((item, idx) => {
      if (!item) return;
      const fillText = String(item.text || '');
      const label = item.label;
      const itemAutoSend = Boolean(item.autoSend);
      const customPrefix = itemAutoSend ? tr('点击直接发送：', 'Auto-send: ') : tr('点击填入：', 'Insert: ');
      actions.push({
        id: `ag-qcap-prompt-${idx}`,
        isCustom: true,
        label,
        rec: '',
        tag: itemAutoSend ? tr('自定义 · ⚡直发', 'Custom · ⚡Send') : tr('自定义 · 填入', 'Custom · Insert'),
        role: itemAutoSend
          ? tr('点击直接发送预设提示词（按住 ⌘/Ctrl 点击仅填入）', 'Click to send preset prompt directly (hold ⌘/Ctrl to insert only)')
          : tr('点击一键填入预设提示词到输入框（按住 ⌘/Ctrl 点击直接发送）', 'Click to insert preset prompt (hold ⌘/Ctrl + click to send directly)'),
        scene: truncateNextStepText(fillText, 64),
        title: item.title
          ? (itemAutoSend ? `${item.title}${tr(' · ⚡ 点击直接发送', ' · ⚡ Auto-send')}` : item.title)
          : `${customPrefix}${fillText}`,
        fillText,
        autoSend: itemAutoSend,
        onClick: async (ev, btnEl) => runQuickPromptAction({
          fillText,
          slash: '',
          label,
          id: item.id || `prompt-${idx}`,
          defaultAutoSend: itemAutoSend,
          event: ev,
          triggerBtn: btnEl
        })
      });
    });

    return actions;
  }

  function applyQuickButtonMetadata(btn, act) {
    btn.__agQuickAct = act;
    btn.setAttribute('data-ag-tooltip', act.title || '');
    btn.setAttribute('aria-label', act.title ? `${act.label} - ${act.title}` : act.label);
    if (act.autoSend) btn.setAttribute('data-auto-send', 'true');
    else btn.removeAttribute('data-auto-send');
    if (btn.hasAttribute?.('title')) btn.removeAttribute('title');
  }

  function syncQuickBarActionButtons(bar) {
    if (!bar) return;
    const actions = getQuickBarActions();
    const sig = JSON.stringify({
      lang: uiLang,
      items: actions.map((a) => [a.id, a.label, a.title, a.fillText || '', a.rec || '', a.tag || '', a.role || '', a.scene || '', Boolean(a.autoSend)])
    });
    const rightSlot = bar.querySelector(`#${QUICK_RIGHT_SLOT_ID}`);
    if (bar.dataset.promptsSig === sig) {
      for (const act of actions) {
        const btn = bar.querySelector(`#${act.id}`);
        if (!btn) continue;
        const lbl = btn.querySelector('.ag-qcap-label');
        if (lbl) {
          if (lbl.textContent !== act.label) lbl.textContent = act.label;
        } else if (btn.textContent !== act.label) {
          btn.textContent = act.label;
        }
        applyQuickButtonMetadata(btn, act);
      }
      return;
    }
    bar.dataset.promptsSig = sig;
    const oldBtns = Array.from(bar.children || []).filter((ch) => ch !== rightSlot && ch.id !== QUICK_RIGHT_SLOT_ID);
    for (const oldBtn of oldBtns) {
      safeRemove(oldBtn);
    }
    for (const act of actions) {
      const btn = document.createElement('button');
      btn.id = act.id;
      btn.className = 'ag-qcap-btn';
      btn.type = 'button';
      const labelSpan = document.createElement('span');
      labelSpan.className = 'ag-qcap-label';
      labelSpan.textContent = act.label;
      btn.appendChild(labelSpan);
      applyQuickButtonMetadata(btn, act);
      if (act.active) btn.setAttribute('data-active', 'true');
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('mouseenter', () => {
        showQuickBarTooltip(btn, btn.__agQuickAct);
      });
      btn.addEventListener('focus', () => {
        showQuickBarTooltip(btn, btn.__agQuickAct);
      });
      btn.addEventListener('mouseleave', () => {
        hideQuickBarTooltip();
      });
      btn.addEventListener('blur', () => {
        hideQuickBarTooltip();
      });
      btn.addEventListener('click', (e) => {
        hideQuickBarTooltip();
        return btn.__agQuickAct?.onClick?.(e, btn);
      });
      if (rightSlot && rightSlot.parentElement === bar) {
        bar.insertBefore(btn, rightSlot);
      } else {
        bar.appendChild(btn);
      }
    }
  }

  function updateQuickBarLanguage() {
    const bar = document.getElementById(QUICK_BAR_ID);
    if (bar) {
      bar.setAttribute('aria-label', tr('输入框快捷操作栏', 'Composer Quick Actions'));
      syncQuickBarActionButtons(bar);
      const tabBtn = document.querySelector(`#${NEXT_STEP_GHOST_ID} .ag-ns-tab`);
      if (tabBtn) {
        const kbdTag = tabBtn.querySelector('.ag-ns-kbd-tag');
        if (kbdTag) kbdTag.textContent = tr('Tab / → 补全', 'Tab / →');
      }
    }
    syncPromptOptimizerUI();
  }

  function ensureQuickCapsuleBar() {
    if (disposed || featureFlags.showQuickBar === false) return;
    ensureDocStyle();
    const composer = document.querySelector('.surface-composer');
    if (!composer || !composer.parentElement) return;

    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);

    let bar = document.getElementById(QUICK_BAR_ID);
    if (!bar) {
      bar = document.createElement('div');
      bar.id = QUICK_BAR_ID;
      bar.setAttribute('aria-label', tr('输入框快捷操作栏', 'Composer Quick Actions'));

      const rightSlot = document.createElement('div');
      rightSlot.id = QUICK_RIGHT_SLOT_ID;
      rightSlot.className = 'ag-qcap-right-slot';

      const toast = document.createElement('span');
      toast.className = 'ag-qcap-toast';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      toast.setAttribute('data-visible', 'false');
      rightSlot.appendChild(toast);
      bar.appendChild(rightSlot);
    }

    syncQuickBarActionButtons(bar);

    if (bar.getAttribute('data-ag-theme') !== theme) {
      bar.setAttribute('data-ag-theme', theme);
    }

    const compactBtn = document.getElementById('ag-qcap-compact');
    if (compactBtn) {
      const risk = extractContextRiskState();
      if (risk.cacheDropDetected) {
        compactBtn.setAttribute('data-risk', 'danger');
      } else if (risk.contextUsed >= 328000) {
        compactBtn.setAttribute('data-risk', 'danger');
      } else if (risk.contextUsed >= 240000 || risk.percent >= 70) {
        compactBtn.setAttribute('data-risk', 'warn');
      } else {
        compactBtn.removeAttribute('data-risk');
      }
      const compactSummary = buildCompactBtnTitle(risk);
      compactBtn.setAttribute('data-ag-tooltip', compactSummary);
      compactBtn.setAttribute('aria-label', `${compactBtn.textContent || '/compact'} - ${compactSummary}`);
      if (compactBtn.hasAttribute?.('title')) compactBtn.removeAttribute('title');
    }

    // 始终保证快捷胶囊栏位于 .surface-composer 的紧邻正上方
    if (bar.parentElement !== composer.parentElement || bar.nextElementSibling !== composer) {
      composer.parentElement.insertBefore(bar, composer);
    }
  }

  // ==================== 输入框“下一步建议”幽灵提示与 Tab 补全 ====================

  function getComposerEditor() {
    return (
      document.querySelector('.surface-composer [data-lexical-editor="true"]') ||
      document.querySelector('.surface-composer [contenteditable="true"]') ||
      document.querySelector('[data-testid="agent-input-box"] [data-lexical-editor="true"]') ||
      document.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]') ||
      document.querySelector('[aria-label="Message input"][contenteditable="true"]') ||
      document.querySelector('[aria-label="消息输入"][contenteditable="true"]')
    );
  }

  function getComposerText(ed) {
    if (!ed) return '';
    const raw = typeof ed.__lexicalTextContent === 'string'
      ? ed.__lexicalTextContent
      : (typeof ed.innerText === 'string' && ed.innerText.length ? ed.innerText : (ed.textContent || ''));
    return String(raw).replace(/[\u200B-\u200D\uFEFF]/g, '');
  }

  function isComposerEmpty(ed) {
    if (!ed) return false;
    return getComposerText(ed).trim().length === 0;
  }

  function extractContextPercent() {
    try {
      const auth = resolveAuthoritativeContextMetrics();
      if (auth && auth.usedTokens > 0 && typeof auth.usagePercent === 'number') {
        return auth.usagePercent;
      }
    } catch {}
    const cap = document.querySelector('[data-agy-context-capsule="1"]');
    const capMatch = (cap?.textContent || '').match(/(\d+(?:\.\d+)?)%/);
    if (capMatch) return Number(capMatch[1]);
    const { sr } = getMeterHostAndShadow();
    const meterMatch = (sr?.textContent || '').match(/(\d+(?:\.\d+)?)%/);
    return meterMatch ? Number(meterMatch[1]) : 0;
  }

  function extractContextRiskState() {
    try {
      const auth = resolveAuthoritativeContextMetrics();
      if (auth && (auth.usedTokens > 0 || typeof auth.usagePercent === 'number')) {
        return {
          percent: typeof auth.usagePercent === 'number' ? auth.usagePercent : extractContextPercent(),
          contextUsed: auth.usedTokens || 0,
          limitTokens: auth.limitTokens || null,
          physicalMaxTokens: auth.physicalMaxTokens || null,
          cacheDropDetected: Boolean(auth.cacheDropDetected),
          source: auth.source
        };
      }
    } catch {}
    return {
      percent: extractContextPercent(),
      contextUsed: 0,
      limitTokens: null,
      physicalMaxTokens: null,
      cacheDropDetected: false,
      source: 'none'
    };
  }

  function isCompactUserMessageElement(userMsgEl) {
    if (!userMsgEl) return false;
    const contentEl = userMsgEl.querySelector?.('[data-testid="user-message-content"]') || null;
    if (contentEl) {
      const directText = String(contentEl.textContent || '').trim();
      return Boolean(directText) && /^\/?compact$/i.test(directText);
    }
    const rawText = String(userMsgEl.textContent || '').trim();
    if (!rawText) return false;
    const cleaned = rawText
      .replace(/^(?:you\s+said|你说)[:：\s]*/i, '')
      .replace(/(?:\s*(?:just\s+now|刚刚|\d+\s*(?:s|sec|secs|m|min|mins|h|hr|hrs|d|day|days)\s*ago|\d+\s*(?:秒|分钟|小时|天)前|\d{1,2}:\d{2}))+$/i, '')
      .trim();
    return /^\/?compact$/i.test(cleaned);
  }

  function runAutoCompactTick(opts = {}) {
    if (!autoCompactEnabled || disposed) {
      return { triggered: false, reason: 'disabled' };
    }
    const sessionId = getSessionIdFromLocation();
    if (!sessionId) {
      return { triggered: false, reason: 'no_session' };
    }
    if (sessionId !== autoCompactState.lastSessionId) {
      autoCompactState.lastSessionId = sessionId;
      autoCompactState.armedForSession = false;
      autoCompactState.idleSince = 0;
    }

    const now = Date.now();
    const busySignal = detectAssistantBusySignal();
    const busy = Boolean(busySignal);
    let inFlight = autoCompactState.inFlightMap.get(sessionId) || null;
    if (inFlight && !inFlight.sending && now >= (Number(inFlight.maxUntil) || 0)) {
      autoCompactState.inFlightMap.delete(sessionId);
      inFlight = null;
    }
    if (inFlight && (inFlight.sending || busy || now < inFlight.until)) {
      autoCompactState.armedForSession = false;
      autoCompactState.idleSince = 0;
      return { triggered: false, reason: 'compact_in_flight' };
    }
    if (inFlight) {
      autoCompactState.inFlightMap.delete(sessionId);
      autoCompactState.armedForSession = false;
      autoCompactState.idleSince = 0;
      return { triggered: false, reason: 'compact_finished' };
    }
    if (busy) {
      autoCompactState.armedForSession = true;
      autoCompactState.idleSince = 0;
      return { triggered: false, reason: 'assistant_busy' };
    }

    if (!opts.immediate && !autoCompactState.armedForSession) {
      return { triggered: false, reason: 'not_armed_after_turn' };
    }

    const risk = extractContextRiskState();
    if (!risk.cacheDropDetected && risk.contextUsed < 240000) {
      autoCompactState.idleSince = 0;
      return { triggered: false, reason: 'below_threshold' };
    }

    const ed = getComposerEditor();
    if (!ed || isComposerComposing || !isComposerEmpty(ed)) {
      autoCompactState.idleSince = 0;
      return { triggered: false, reason: 'composer_not_empty' };
    }

    const prevFired = autoCompactState.lastFiredMap.get(sessionId);
    if (prevFired && (now - prevFired.at < 90000)) {
      return { triggered: false, reason: 'cooldown' };
    }
    const userMsgs = document.querySelectorAll('[data-testid="user-message"]');
    const lastUserMsg = userMsgs.length > 0 ? userMsgs[userMsgs.length - 1] : null;
    if (isCompactUserMessageElement(lastUserMsg)) {
      const assistantMds = getAssistantMarkdownRoots();
      const lastAsst = assistantMds[assistantMds.length - 1];
      const posFollowing = (typeof Node !== 'undefined' && typeof Node.DOCUMENT_POSITION_FOLLOWING === 'number')
        ? Node.DOCUMENT_POSITION_FOLLOWING
        : 4;
      const userFollowsAsst = !lastAsst || (
        typeof lastAsst.compareDocumentPosition === 'function'
          ? Boolean(lastAsst.compareDocumentPosition(lastUserMsg) & posFollowing)
          : false
      );
      if (userFollowsAsst) {
        autoCompactState.idleSince = 0;
        return { triggered: false, reason: 'already_compacted' };
      }
    }
    if (!opts.immediate) {
      if (!autoCompactState.idleSince) {
        autoCompactState.idleSince = now;
        return { triggered: false, reason: 'waiting_idle_stability' };
      }
      if (now - autoCompactState.idleSince < 1800) {
        return { triggered: false, reason: 'waiting_idle_stability' };
      }
    }

    autoCompactState.armedForSession = false;
    const inFlightEntry = {
      sending: true,
      until: now + 5000,
      maxUntil: now + AUTO_COMPACT_IN_FLIGHT_MAX_MS
    };
    autoCompactState.inFlightMap.set(sessionId, inFlightEntry);
    trimAutoCompactMap(autoCompactState.inFlightMap);
    autoCompactState.idleSince = 0;
    autoCompactState.lastFiredMap.set(sessionId, {
      at: now,
      contextUsed: risk.contextUsed,
      assistantCount: getAssistantMarkdownRoots().length
    });
    trimAutoCompactMap(autoCompactState.lastFiredMap);
    Promise.resolve(performMobileAction({ action: 'send', text: '/compact' }))
      .catch(() => null)
      .finally(() => {
        if (autoCompactState.inFlightMap.get(sessionId) === inFlightEntry) {
          inFlightEntry.sending = false;
          inFlightEntry.until = Math.max(inFlightEntry.until, Date.now() + 3000);
        }
      });
    const kVal = Math.round(risk.contextUsed / 1000);
    const noticeText = risk.cacheDropDetected
      ? tr(`⚡ 检测到缓存已失效 (${kVal}K)，已自动发送 /compact 压缩防卡顿（可在设置关闭）`, `⚡ Cache expired (${kVal}K): auto-sent /compact to prevent stall (toggle in Settings)`)
      : tr(`⚡ 上下文已达 ${kVal}K（超 240K 安全线），已自动发送 /compact 提前压缩（可在设置关闭）`, `⚡ Context reached ${kVal}K (>240K): auto-sent /compact early (toggle in Settings)`);
    showQuickToast(noticeText, 6000);
    return {
      triggered: true,
      reason: risk.cacheDropDetected ? 'cache_drop' : 'threshold_240k',
      contextUsed: risk.contextUsed
    };
  }

  function getAssistantMarkdownRoots() {
    return Array.from(document.querySelectorAll('[data-markdown-root]')).filter((m) => (
      !m.closest('[data-testid="user-message"]') &&
      !m.closest('[data-testid="thinking-collapsible-trigger"]') &&
      !m.parentElement?.previousElementSibling?.matches?.('[data-testid="thinking-collapsible-trigger"]')
    ));
  }

  function detectAssistantBusySignal() {
    const cancelBtn =
      document.querySelector('.surface-composer [data-testid="input-cancel-button"]') ||
      document.querySelector('[data-testid="input-cancel-button"]');
    if (cancelBtn && cancelBtn.offsetWidth > 0 && !cancelBtn.disabled) {
      return 'cancel-btn';
    }
    const thinkingTriggers = document.querySelectorAll('[data-testid="thinking-collapsible-trigger"]');
    for (const trigger of thinkingTriggers) {
      const text = (trigger.textContent || '').trim();
      if (/^(?:Thinking|思考中)/i.test(text)) return 'thinking';
    }
    const activeCid = getSessionIdFromLocation();
    if (activeCid) {
      const activeRow = findSidebarRowById(activeCid);
      if (activeRow && activeRow.querySelector('.animate-spin, [data-testid*="spinner"], [aria-busy="true"]')) {
        return 'spinner';
      }
    }
    if (Date.now() - lastUserSubmitAt < 2500) return 'recent-submit';
    return '';
  }

  function isAssistantBusy() {
    return Boolean(detectAssistantBusySignal());
  }

  function truncateNextStepText(text, maxChars = 8) {
    const str = String(text || '');
    const chars = Array.from(str);
    if (chars.length <= maxChars) return str;
    return `${chars.slice(0, maxChars).join('')}..`;
  }

  function hideNextStepTooltip() {
    const tip = document.getElementById(NEXT_STEP_TOOLTIP_ID);
    if (tip) tip.hidden = true;
  }

  function showNextStepTooltip(anchorBtn) {
    if (disposed || !anchorBtn) return;
    const fullText = anchorBtn.getAttribute('data-full-text') || '';
    if (!fullText) {
      hideNextStepTooltip();
      return;
    }
    ensureDocStyle();
    const { host } = getMeterHostAndShadow();
    const theme = resolveHostTheme(host);
    let tip = document.getElementById(NEXT_STEP_TOOLTIP_ID);
    if (!tip) {
      tip = document.createElement('div');
      tip.id = NEXT_STEP_TOOLTIP_ID;
      tip.setAttribute('role', 'tooltip');
      (document.body || document.documentElement)?.appendChild(tip);
    }
    tip.setAttribute('data-ag-theme', theme);
    tip.setAttribute('data-hint', tr('点击或按 Tab / → 填入输入框', 'Click or press Tab / → to insert'));
    tip.textContent = fullText;
    tip.hidden = false;

    try {
      if (typeof anchorBtn.getBoundingClientRect === 'function') {
        const rect = anchorBtn.getBoundingClientRect();
        const vw = window.innerWidth || 1280;
        const tipW = Math.min(360, vw - 24);
        const tipH = tip.offsetHeight || 32;
        const left = Math.max(12, Math.min(vw - tipW - 12, Math.round(rect.left || 12)));
        const top = Math.max(8, Math.round((rect.top || 48) - tipH - 6));
        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
      }
    } catch {}
  }

  function computeNextStepCandidatesFromText(sessionId, rawText, contextPercent = 0, stepCount = 0) {
    const fullText = String(rawText || '').trim();
    const sig = `${sessionId}|${stepCount}|${fullText.length}|${fullText.slice(-80)}`;
    const recent = fullText.slice(-700);
    const tail = fullText.slice(-180);
    const list = [];
    const addCandidate = (txt) => {
      if (txt && !list.includes(txt)) list.push(txt);
    };

    if (!fullText) {
      addCandidate('先帮我梳理下当前任务并给出方案');
      addCandidate('按这个需求做：\n');
      addCandidate('/plan ');
      addCandidate('用中文回答');
      return { sig, candidates: list.slice(0, 4) };
    }

    const strippedProse = fullText
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`\n]+`/g, ' ')
      .replace(/https?:\/\/\S+/gi, ' ');
    const latinCount = (strippedProse.match(/[A-Za-z]/g) || []).length;
    const cjkCount = (strippedProse.match(/[\u4e00-\u9fff]/g) || []).length;
    const nonSpaceCount = strippedProse.replace(/\s+/g, '').length;
    const isMostlyEnglish = (
      uiLang !== 'en' &&
      latinCount >= 40 &&
      cjkCount < 6 &&
      (latinCount / Math.max(1, nonSpaceCount)) > 0.7
    );

    const asksConfirm = /(?:请确认|是否确认|是否合适|确认后|是否继续|你倾向于|请选择|方案\s*[A-Z1-9]|选项\s*[A-Z1-9])/i.test(recent);
    const hasRecommend = /(?:推荐|方案\s*[A1](?!\d))/.test(recent);
    const asksQuestion = /[？?]\s*$/.test(tail);
    const hasUnnegatedError = (txt) => {
      if (!txt || /(?:已修复|验证通过|PASSED|0\s*failed)/i.test(tail)) return false;
      const re = /(?:报错|失败|异常|未通过|Error:|Exception|exited with code [1-9])/gi;
      let m;
      while ((m = re.exec(txt)) !== null) {
        const before = txt.slice(Math.max(0, m.index - 4), m.index);
        if (/(?:不|无|没有|未见|未发现|未|零|0\s*|避免|防止|防|非)$/.test(before)) continue;
        return true;
      }
      return false;
    };
    const hasError = hasUnnegatedError(recent);
    const hasDoneOrPushed = /(?:已提交|已推送|origin\/main|commit\s+[0-9a-f]{6,}|验证通过|全部组件显示\s*✅|PASSED)/i.test(recent);
    const mentionsCodeChange = /(?:已修改|已新增|已修复|文件修改|函数|补丁|\.(?:js|ts|tsx|py|sh|md|json)\b)/i.test(recent);
    const isLongPlainExplanation = !mentionsCodeChange && !asksConfirm && !hasError && !hasDoneOrPushed && fullText.length >= 450;

    if (isMostlyEnglish) {
      addCandidate('用中文回答');
    }

    if (asksConfirm) {
      addCandidate('直接实现');
      if (hasRecommend) addCandidate('确认，按推荐方案执行');
      addCandidate('再改一版');
    } else if (asksQuestion) {
      addCandidate('直接实现');
      addCandidate('继续');
    }

    if (hasError) {
      addCandidate('修复这个报错');
      addCandidate('为什么不行');
    }

    if (mentionsCodeChange && !hasDoneOrPushed) {
      addCandidate('跑一下');
      addCandidate('优化一下');
    }

    if (hasDoneOrPushed) {
      addCandidate('优化一下');
      addCandidate('再改一版');
      addCandidate('继续');
    }

    if (isLongPlainExplanation) {
      addCandidate('不要解释');
      addCandidate('直接实现');
    }

    const risk = extractContextRiskState();
    if (risk.cacheDropDetected || risk.contextUsed >= 328000) {
      const existingIdx = list.indexOf('/compact');
      if (existingIdx >= 0) list.splice(existingIdx, 1);
      list.unshift('/compact');
    } else if (risk.contextUsed >= 240000 || Math.max(Number(contextPercent) || 0, risk.percent || 0) >= 65) {
      addCandidate('/compact');
    }

    addCandidate('继续');
    addCandidate('优化一下');
    addCandidate('再改一版');

    return { sig, candidates: list.slice(0, 4) };
  }

  function computeNextStepCandidates() {
    const sessionId = getSessionIdFromLocation() || '';
    const assistantMds = getAssistantMarkdownRoots();
    const lastMd = assistantMds[assistantMds.length - 1];
    const fullText = (lastMd?.innerText || '').trim();
    return computeNextStepCandidatesFromText(sessionId, fullText, extractContextPercent(), assistantMds.length);
  }

  function hideNextStepGhost() {
    nextStepState.visible = false;
    hideNextStepTooltip();
    const ghost = document.getElementById(NEXT_STEP_GHOST_ID);
    if (ghost) ghost.hidden = true;
    document.querySelectorAll('[data-ag-has-ghost="1"]').forEach((el) => {
      el.removeAttribute('data-ag-has-ghost');
    });
  }

  function ensureNextStepGhost() {
    if (disposed || !ghostSuggestEnabled || featureFlags.showQuickBar === false) {
      hideNextStepGhost();
      return;
    }
    const ed = getComposerEditor();
    if (!ed || isAssistantBusy()) {
      hideNextStepGhost();
      return;
    }

    ensureQuickCapsuleBar();
    const rightSlot = document.getElementById(QUICK_RIGHT_SLOT_ID);
    if (!rightSlot) {
      hideNextStepGhost();
      return;
    }

    const { sig, candidates } = computeNextStepCandidates();
    if (sig !== nextStepState.replySig) {
      nextStepState.replySig = sig;
      nextStepState.candidates = candidates;
      nextStepState.index = 0;
      nextStepState.dismissedSig = '';
    } else {
      nextStepState.candidates = candidates;
      if (nextStepState.index >= candidates.length) nextStepState.index = 0;
    }

    const shouldShow = (
      !isComposerComposing &&
      !isAssistantBusy() &&
      candidates.length > 0 &&
      nextStepState.dismissedSig !== sig &&
      ed.getAttribute('aria-expanded') !== 'true' &&
      isComposerEmpty(ed)
    );

    if (!shouldShow) {
      hideNextStepGhost();
      return;
    }

    ensureDocStyle();
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    let ghost = document.getElementById(NEXT_STEP_GHOST_ID);
    if (!ghost) {
      ghost = document.createElement('div');
      ghost.id = NEXT_STEP_GHOST_ID;

      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.className = 'ag-qcap-btn ag-ns-accept ag-ns-tab';

      const textSpan = document.createElement('span');
      textSpan.className = 'ag-ns-text';

      const kbdSpan = document.createElement('span');
      kbdSpan.className = 'ag-ns-kbd-tag';
      kbdSpan.textContent = tr('Tab / → 补全', 'Tab / →');

      tabBtn.appendChild(textSpan);
      tabBtn.appendChild(kbdSpan);
      tabBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      tabBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void acceptNextStepSuggestion();
      });
      tabBtn.addEventListener('mouseenter', () => {
        showNextStepTooltip(tabBtn);
      });
      tabBtn.addEventListener('focus', () => {
        showNextStepTooltip(tabBtn);
      });
      tabBtn.addEventListener('mouseleave', () => {
        hideNextStepTooltip();
      });
      tabBtn.addEventListener('blur', () => {
        hideNextStepTooltip();
      });

      const cycleBtn = document.createElement('button');
      cycleBtn.type = 'button';
      cycleBtn.className = 'ag-qcap-btn ag-ns-cycle';
      cycleBtn.title = tr('按 ↓ 切换下一条建议', 'Press ↓ to cycle suggestion');
      cycleBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      cycleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        cycleNextStepSuggestion(1);
      });

      ghost.appendChild(tabBtn);
      ghost.appendChild(cycleBtn);
    }

    const toastEl = rightSlot.querySelector('.ag-qcap-toast');
    if (ghost.parentElement !== rightSlot) {
      if (toastEl) rightSlot.insertBefore(ghost, toastEl);
      else rightSlot.appendChild(ghost);
    }
    if (ghost.getAttribute('data-ag-theme') !== theme) {
      ghost.setAttribute('data-ag-theme', theme);
    }
    ghost.hidden = false;

    const currentText = candidates[nextStepState.index] || '';
    const displayShort = truncateNextStepText(currentText, 8);
    const tabBtn = ghost.querySelector('.ag-ns-tab');
    const textSpan = ghost.querySelector('.ag-ns-text');
    const cycleBtn = ghost.querySelector('.ag-ns-cycle');
    if (textSpan) {
      const nextDisplay = `💡 ${displayShort}`;
      if (textSpan.textContent !== nextDisplay) textSpan.textContent = nextDisplay;
    }
    if (tabBtn) {
      tabBtn.setAttribute('data-full-text', currentText);
      tabBtn.setAttribute('data-truncated', displayShort !== currentText ? 'true' : 'false');
      tabBtn.setAttribute('aria-label', `${currentText}（${tr('点击或按 Tab / → 填入输入框', 'Click or press Tab / → to insert')}）`);
      if (tabBtn.hasAttribute?.('title')) tabBtn.removeAttribute('title');
    }
    if (cycleBtn) {
      if (candidates.length > 1) {
        cycleBtn.hidden = false;
        cycleBtn.textContent = `↓ ${nextStepState.index + 1}/${candidates.length}`;
      } else {
        cycleBtn.hidden = true;
      }
    }

    nextStepState.visible = true;
  }

  function cycleNextStepSuggestion(step = 1) {
    const len = nextStepState.candidates.length;
    if (len <= 1) return false;
    nextStepState.index = (nextStepState.index + step + len) % len;
    ensureNextStepGhost();
    return true;
  }

  async function acceptNextStepSuggestion() {
    const text = nextStepState.candidates[nextStepState.index];
    if (!text) return false;
    hideNextStepGhost();
    const ok = await fillComposerText(text);
    if (ok) {
      showQuickToast(tr('已填入建议，按回车即可发送', 'Suggestion inserted, press Enter to send'));
    }
    ensureNextStepGhost();
    return ok;
  }

  // ==================== 输入框免 CLI 提示词优化 ====================

  function buildPromptOptimizeInstruction(draftText) {
    return [
      '你是一位精通 Google Cloud 提示工程（Prompt Engineering）原则的提示词优化专家。',
      '你的唯一任务是将 <draft> 标签内的用户原始提示词草稿，改写并优化为更清晰、具体、高质量的提示词，供软件工程与通用 AI 助手直接执行。',
      '',
      '请严格遵循以下提示工程准则：',
      '1. 明确任务与具体性（Clarity & Specificity）：消除口语化模糊表达与指代不明，使用清晰的动作动词界定核心目标。',
      '2. 语境与角色定位（Context & Persona）：根据任务性质自然提炼所需专业视角与作用范围；严禁编造草稿中未提及的业务事实、文件路径、接口名或参数。',
      '3. 复杂任务分步拆解（Step-by-Step Breakdown）：若原草稿包含多个需求或复杂目标，拆解为逻辑清晰的有序步骤；若原草稿只是简单直接的单步指令，则保持精炼紧凑，不要强行扩写成冗长模板。',
      '4. 明确边界与输出格式（Constraints & Output Format）：按需补充合理的边界约束、验收标准或期望的输出结构。',
      '5. 格式与标识符保真（Strict Preservation）：',
      '   - 保持与原草稿一致的自然语言（中文输入则输出中文，英文输入则输出英文）；',
      '   - 原样保留草稿中的所有文件路径、代码片段、变量/函数名、URL 与 @ 引用。',
      '',
      '重要限制：不要回答、执行或解释 <draft> 中的问题！只直接输出优化后的提示词正文，不要包含任何开场白、解释说明、引号或外层代码块包裹。',
      '',
      '<draft>',
      String(draftText || '').trim(),
      '</draft>'
    ].join('\n');
  }

  function cleanOptimizedPromptOutput(raw, slashPrefix = '') {
    let out = String(raw || '').trim();
    out = out.replace(/^<draft>\s*/i, '').replace(/\s*<\/draft>$/i, '').trim();
    const fenceMatch = out.match(/^```(?:markdown|md|text|txt|prompt)?\r?\n([\s\S]*?)\r?\n```$/i);
    if (fenceMatch) {
      out = fenceMatch[1].trim();
    }
    if (slashPrefix && out) {
      const cleanPrefix = slashPrefix.trim();
      const escapedPrefix = cleanPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`^${escapedPrefix}\\s*`), '').trim();
      return `${cleanPrefix} ${out}`;
    }
    return out;
  }

  function resolveLanguageServerCsrfToken() {
    const direct = String(window.__APP_CONFIG__?.csrfToken || '').trim();
    if (direct) return direct;
    try {
      const ls = String(localStorage.getItem('agy_session_csrf_token') || '').trim();
      if (ls) return ls;
    } catch {}
    try {
      const scripts = document.querySelectorAll?.('script') || [];
      for (const s of scripts) {
        const txt = String(s?.textContent || '');
        if (!txt.includes('__APP_CONFIG__')) continue;
        const m = txt.match(/__APP_CONFIG__\s*=\s*(\{[\s\S]*?\});/);
        if (m) {
          const parsed = JSON.parse(m[1]);
          if (parsed?.csrfToken) return String(parsed.csrfToken).trim();
        }
      }
    } catch {}
    return '';
  }

  async function parseLanguageServerError(resp) {
    const status = Number(resp?.status || 0);
    let rawText = '';
    let parsed = null;
    try {
      if (typeof resp?.text === 'function') {
        rawText = String(await resp.text() || '').trim();
        if (rawText) {
          try { parsed = JSON.parse(rawText); } catch {}
        }
      } else if (typeof resp?.json === 'function') {
        parsed = await resp.json().catch(() => null);
        if (parsed && typeof parsed === 'object') {
          rawText = JSON.stringify(parsed);
        }
      }
    } catch {}
    const code = String(parsed?.code || parsed?.error?.code || '').trim();
    const msg = String(
      parsed?.message
      || parsed?.error?.message
      || (typeof parsed?.error === 'string' ? parsed.error : '')
      || parsed?.detail
      || ''
    ).trim();
    const parts = [`HTTP ${status || 'ERR'}`];
    if (code) parts.push(`(${code})`);
    const detail = msg || (rawText && !rawText.startsWith('<') ? rawText.slice(0, 240) : '');
    const message = detail ? `${parts.join(' ')}: ${detail}` : parts.join(' ');
    return { status, code, detail, rawText: rawText.slice(0, 400), message };
  }

  async function resolveDefaultModelForOptimize(signal) {
    if (
      promptOptState.cacheModel.primary
      && Array.isArray(promptOptState.cacheModel.candidates)
      && promptOptState.cacheModel.candidates.length > 0
      && (Date.now() - promptOptState.cacheModel.fetchedAt) < 60000
    ) {
      return promptOptState.cacheModel;
    }
    const csrf = resolveLanguageServerCsrfToken();
    const headers = {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1'
    };
    if (csrf) headers['x-codeium-csrf-token'] = csrf;
    const resp = await fetch('/exa.language_server_pb.LanguageServerService/GetUserStatus', {
      method: 'POST',
      headers,
      body: '{}',
      signal
    });
    if (!resp.ok) {
      const parsedErr = await parseLanguageServerError(resp);
      const err = new Error(parsedErr.message);
      err.status = parsedErr.status;
      err.rawBody = parsedErr.rawText;
      throw err;
    }
    const payload = await resp.json();
    const cfgData = payload?.userStatus?.cascadeModelConfigData;
    if (cfgData) cacheDefaultModelFromConfigData(cfgData);
    return promptOptState.cacheModel;
  }

  function clearPromptOptUndoState({ clearHint = true } = {}) {
    promptOptState.canUndo = false;
    promptOptState.backupText = '';
    promptOptState.optimizedText = '';
    promptOptState.undoHintActive = false;
    if (clearHint) hideQuickToast('prompt-opt-undo');
  }

  function syncPromptOptimizerUI() {
    const btn = document.getElementById(PROMPT_OPT_BTN_ID);
    const undoBtn = document.getElementById(PROMPT_OPT_UNDO_ID);
    const wrap = document.getElementById(PROMPT_OPT_WRAP_ID);
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    if (wrap && wrap.getAttribute('data-ag-theme') !== theme) {
      wrap.setAttribute('data-ag-theme', theme);
    }

    const ed = getComposerEditor();
    const curText = ed ? getComposerText(ed) : '';
    const hasText = curText.trim().length > 0;
    if (!hasText && !promptOptState.loading) {
      clearPromptOptUndoState();
    } else if (promptOptState.undoHintActive && !promptOptState.loading && curText !== promptOptState.optimizedText) {
      promptOptState.undoHintActive = false;
      promptOptState.optimizedText = '';
      hideQuickToast('prompt-opt-undo');
    }

    if (btn) {
      if (promptOptState.loading) {
        btn.disabled = false;
        btn.setAttribute('data-loading', 'true');
        btn.innerHTML = `<span class="ag-opt-spin"></span><span>${tr('优化中…', 'Optimizing…')}</span>`;
        btn.title = tr('正在优化提示词，点击可立即取消', 'Optimizing prompt, click to cancel');
      } else {
        btn.removeAttribute('data-loading');
        btn.disabled = !hasText;
        btn.innerHTML = `${PROMPT_OPT_SPARKLE_SVG}<span>${tr('优化', 'Optimize')}</span>`;
        btn.title = hasText
          ? tr('优先使用轻量快速模型优化输入框内的提示词（支持多模型自动回退）', 'Optimize prompt using a fast lightweight model with automatic fallback')
          : tr('先输入提示词草稿，点击快速优化', 'Enter a prompt draft first');
      }
    }

    if (undoBtn) {
      undoBtn.hidden = !(promptOptState.canUndo && !promptOptState.loading && hasText && promptOptState.backupText);
      undoBtn.innerHTML = `${PROMPT_OPT_UNDO_SVG}<span>${tr('撤回', 'Undo')}</span>`;
      undoBtn.title = tr('撤回优化，恢复原始草稿', 'Undo optimization and restore original draft');
    }
  }

  function ensurePromptOptimizerControls() {
    if (disposed) return;
    ensureDocStyle();
    const composer = document.querySelector('.surface-composer');
    if (!composer) return;
    const footer = composer.querySelector('.agy-composer-footer') || document.querySelector('.agy-composer-footer');
    if (!footer) return;

    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    const mountParent = footer.parentElement || composer;

    let wrap = document.getElementById(PROMPT_OPT_WRAP_ID);
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = PROMPT_OPT_WRAP_ID;
      wrap.className = 'ag-prompt-opt-wrap';

      const optBtn = document.createElement('button');
      optBtn.id = PROMPT_OPT_BTN_ID;
      optBtn.type = 'button';
      optBtn.className = 'ag-prompt-opt-btn';
      optBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      optBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void optimizeComposerPrompt();
      });

      const undoBtn = document.createElement('button');
      undoBtn.id = PROMPT_OPT_UNDO_ID;
      undoBtn.type = 'button';
      undoBtn.className = 'ag-prompt-undo-btn';
      undoBtn.hidden = true;
      undoBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      undoBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void undoPromptOptimize();
      });

      wrap.appendChild(optBtn);
      wrap.appendChild(undoBtn);
    }

    if (wrap.getAttribute('data-ag-theme') !== theme) {
      wrap.setAttribute('data-ag-theme', theme);
    }
    if (wrap.getAttribute('data-position') !== 'above-send') {
      wrap.setAttribute('data-position', 'above-send');
    }

    if (wrap.parentElement !== mountParent || wrap.nextElementSibling !== footer) {
      mountParent.insertBefore(wrap, footer);
    }

    try {
      const sendBtn = footer.querySelector(
        '[data-testid="input-send-button"], [data-testid="send-button"], .agy-send-button, button[aria-label*="Send"], button[aria-label*="发送"], [data-testid="input-cancel-button"]'
      ) || footer.querySelector('button:last-of-type');
      if (sendBtn && typeof mountParent.getBoundingClientRect === 'function' && typeof sendBtn.getBoundingClientRect === 'function') {
        const pRect = mountParent.getBoundingClientRect();
        const sRect = sendBtn.getBoundingClientRect();
        if (pRect && sRect && pRect.width > 0 && sRect.width > 0 && pRect.right >= sRect.right) {
          const rightOffset = Math.max(8, Math.min(48, Math.round(pRect.right - sRect.right)));
          wrap.style.paddingRight = `${rightOffset}px`;
        }
      }
    } catch {}

    syncPromptOptimizerUI();
  }

  async function undoPromptOptimize() {
    if (!promptOptState.canUndo || !promptOptState.backupText || promptOptState.loading) return false;
    const orig = promptOptState.backupText;
    clearPromptOptUndoState();
    const ok = await fillComposerText(orig);
    syncPromptOptimizerUI();
    if (ok) showQuickToast(tr('↩ 已恢复原始提示词', '↩ Restored original draft'));
    return ok;
  }

  async function optimizeComposerPrompt() {
    if (promptOptState.loading) {
      promptOptState.userCancelled = true;
      if (promptOptState.abortCtrl) {
        try { promptOptState.abortCtrl.abort(); } catch {}
      }
      promptOptState.loading = false;
      promptOptState.abortCtrl = null;
      syncPromptOptimizerUI();
      showQuickToast(tr('已取消提示词优化', 'Prompt optimization cancelled'));
      return { ok: false, cancelled: true };
    }

    const ed = getComposerEditor();
    const rawText = getComposerText(ed);
    const trimmed = rawText.trim();
    if (!trimmed) {
      showQuickToast(tr('先输入提示词草稿，再点击优化', 'Enter a prompt draft first'));
      syncPromptOptimizerUI();
      return { ok: false, error: 'empty' };
    }

    let slashPrefix = '';
    let draftBody = trimmed;
    const slashMatch = trimmed.match(/^(\/[a-zA-Z][\w-]*)(?:\s+([\s\S]*))?$/);
    if (slashMatch) {
      slashPrefix = slashMatch[1];
      draftBody = (slashMatch[2] || '').trim();
      if (!draftBody) {
        showQuickToast(tr('当前仅包含斜杠命令，无需优化', 'Only slash command present'));
        return { ok: false, error: 'slash-only' };
      }
    }

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    let overallTimedOut = false;
    const timeoutId = ctrl ? setTimeout(() => {
      overallTimedOut = true;
      try { ctrl.abort(); } catch {}
    }, 45000) : null;
    promptOptState.loading = true;
    promptOptState.abortCtrl = ctrl;
    promptOptState.userCancelled = false;
    promptOptState.undoHintActive = false;
    promptOptState.optimizedText = '';
    hideQuickToast('prompt-opt-undo');
    syncPromptOptimizerUI();

    const attempts = [];
    const csrf = resolveLanguageServerCsrfToken();

    try {
      const modelInfo = await resolveDefaultModelForOptimize(ctrl ? ctrl.signal : undefined);
      const rawCandidates = Array.isArray(modelInfo?.candidates) && modelInfo.candidates.length > 0
        ? modelInfo.candidates
        : [modelInfo?.primary, modelInfo?.fallback]
            .filter(Boolean)
            .map((m) => ({ model: m, label: m, modelId: '' }));
      const candidates = [];
      const seenModels = new Set();
      for (const c of rawCandidates) {
        const modelEnum = String(c?.model || '').trim();
        if (!modelEnum || seenModels.has(modelEnum)) continue;
        seenModels.add(modelEnum);
        candidates.push({
          model: modelEnum,
          label: String(c?.label || c?.modelId || modelEnum),
          modelId: String(c?.modelId || '')
        });
      }
      if (!candidates.length) {
        throw new Error(tr('未能读取可用模型列表', 'Failed to resolve available models'));
      }

      const effCsrf = resolveLanguageServerCsrfToken() || csrf;
      const headers = {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1'
      };
      if (effCsrf) headers['x-codeium-csrf-token'] = effCsrf;
      const prompt = buildPromptOptimizeInstruction(draftBody);

      const callGenerate = async (modelEnum, hasMoreFallbacks) => {
        const canSubAbort = typeof AbortController === 'function' && hasMoreFallbacks;
        const attemptCtrl = canSubAbort ? new AbortController() : null;
        let attemptTimedOut = false;
        let onOverallAbort = null;
        let attemptTimer = null;
        if (attemptCtrl) {
          if (ctrl?.signal) {
            if (ctrl.signal.aborted) {
              attemptCtrl.abort();
            } else {
              onOverallAbort = () => { try { attemptCtrl.abort(); } catch {} };
              ctrl.signal.addEventListener('abort', onOverallAbort, { once: true });
            }
          }
          attemptTimer = setTimeout(() => {
            attemptTimedOut = true;
            try { attemptCtrl.abort(); } catch {}
          }, 18000);
        }
        try {
          const resp = await fetch('/exa.language_server_pb.LanguageServerService/GetModelResponse', {
            method: 'POST',
            headers,
            body: JSON.stringify({ prompt, model: modelEnum }),
            signal: attemptCtrl ? attemptCtrl.signal : (ctrl ? ctrl.signal : undefined)
          });
          if (!resp.ok) {
            const parsedErr = await parseLanguageServerError(resp);
            const err = new Error(parsedErr.message);
            err.status = parsedErr.status;
            err.code = parsedErr.code;
            err.detail = parsedErr.detail;
            err.rawBody = parsedErr.rawText;
            throw err;
          }
          return await resp.json();
        } catch (err) {
          if (attemptTimedOut && !promptOptState.userCancelled && !overallTimedOut) {
            const te = new Error(tr('单次响应超时 (18s)', 'Model timed out (18s)'));
            te.status = 408;
            te.isAttemptTimeout = true;
            throw te;
          }
          throw err;
        } finally {
          if (attemptTimer) clearTimeout(attemptTimer);
          if (onOverallAbort && ctrl?.signal) {
            try { ctrl.signal.removeEventListener('abort', onOverallAbort); } catch {}
          }
        }
      };

      let optimized = '';
      let usedCandidate = null;

      for (let i = 0; i < candidates.length; i++) {
        if (promptOptState.userCancelled || promptOptState.abortCtrl !== ctrl || overallTimedOut) break;
        const cand = candidates[i];
        const hasMoreFallbacks = i < candidates.length - 1;
        try {
          const resPayload = await callGenerate(cand.model, hasMoreFallbacks);
          if (promptOptState.userCancelled || promptOptState.abortCtrl !== ctrl) {
            return { ok: false, cancelled: true };
          }
          const cleaned = cleanOptimizedPromptOutput(resPayload?.response || '', slashPrefix);
          if (!cleaned) {
            const emptyErr = new Error(tr('模型未返回有效优化文本', 'Empty model response'));
            emptyErr.status = 200;
            throw emptyErr;
          }
          optimized = cleaned;
          usedCandidate = cand;
          break;
        } catch (err) {
          const isUserAbort = promptOptState.userCancelled || promptOptState.abortCtrl !== ctrl;
          if (isUserAbort) return { ok: false, cancelled: true };
          const isOverallAbort = overallTimedOut && (err?.name === 'AbortError' || ctrl?.signal?.aborted);
          attempts.push({
            model: cand.model,
            label: cand.label,
            status: Number(err?.status || 0),
            detail: String(err?.detail || ''),
            error: isOverallAbort ? tr('请求超时 (45s)', 'Request timed out (45s)') : String(err?.message || 'failed'),
            rawBody: String(err?.rawBody || '')
          });
          if (isOverallAbort) break;
          if (err?.status === 401 || err?.status === 403) break;
        }
      }

      if (promptOptState.userCancelled || promptOptState.abortCtrl !== ctrl) {
        return { ok: false, cancelled: true };
      }

      if (!optimized || !usedCandidate) {
        const lastAttempt = attempts[attempts.length - 1];
        const summary = lastAttempt
          ? `${lastAttempt.error}${attempts.length > 1 ? tr(`（已尝试 ${attempts.length} 个模型）`, ` (${attempts.length} models tried)`) : ''}`
          : (overallTimedOut ? tr('请求超时 (45s)', 'Request timed out (45s)') : tr('请稍后重试', 'Please retry'));
        const detail = attempts.length > 0
          ? attempts.map((a) => `${a.label || a.model}: ${a.error}`).join(' | ')
          : summary;
        const failErr = new Error(summary);
        failErr.detail = detail;
        failErr.lastAttempt = lastAttempt || null;
        throw failErr;
      }

      promptOptState.lastError = null;
      promptOptState.backupText = rawText;
      promptOptState.canUndo = true;
      promptOptState.loading = false;
      promptOptState.abortCtrl = null;

      const filled = await fillComposerText(optimized);
      if (filled) {
        const curEd = getComposerEditor();
        promptOptState.optimizedText = curEd ? getComposerText(curEd) : optimized;
        promptOptState.undoHintActive = true;
      } else {
        promptOptState.optimizedText = '';
        promptOptState.undoHintActive = false;
      }
      syncPromptOptimizerUI();
      if (filled) {
        showQuickToast(
          tr('提示词已优化（可点击 ↩ 撤回）', 'Prompt optimized (click ↩ Undo to revert)'),
          { persistent: true, tag: 'prompt-opt-undo' }
        );
      }
      return { ok: filled, text: optimized, model: usedCandidate.model, attempts };
    } catch (err) {
      const isUserCancel = Boolean(promptOptState.userCancelled);
      const isTimeoutAbort = !isUserCancel && overallTimedOut;
      const isSilentAbort = isUserCancel || (!isTimeoutAbort && (err?.name === 'AbortError' || ctrl?.signal?.aborted));
      const errMsg = isTimeoutAbort
        ? tr('请求超时 (45s)，请稍后重试', 'Request timed out (45s)')
        : String(err?.message || tr('请稍后重试', 'Please retry'));
      const fullDetail = String(err?.detail || errMsg);

      promptOptState.loading = false;
      promptOptState.abortCtrl = null;
      syncPromptOptimizerUI();

      if (!isSilentAbort) {
        promptOptState.lastError = {
          at: Date.now(),
          pathname: String(globalThis.location?.pathname || ''),
          hasCsrf: Boolean(resolveLanguageServerCsrfToken() || csrf),
          message: errMsg,
          detail: fullDetail,
          attempts
        };
        try { console.warn('[AG-Enhancer] 提示词优化失败:', promptOptState.lastError); } catch {}
        const lastAttempt = err?.lastAttempt || attempts[attempts.length - 1] || null;
        const st = Number(lastAttempt?.status || err?.status || 0);
        let reasonLabel = tr('服务响应异常', 'Service error');
        if (isTimeoutAbort || st === 408 || /timed out|超时/i.test(errMsg)) {
          reasonLabel = tr('请求超时，请稍后重试', 'Request timed out');
        } else if (st === 401 || st === 403) {
          reasonLabel = tr('登录状态失效，请重试', 'Authentication expired');
        } else if (st === 429 || /resource_exhausted|quota/i.test(errMsg)) {
          reasonLabel = tr('请求过于频繁或额度不足', 'Rate limited or quota exhausted');
        } else if (st >= 500 || /internal|unavailable/i.test(errMsg)) {
          reasonLabel = tr('模型服务暂不可用', 'Model service unavailable');
        }
        const rawDetail = String(lastAttempt?.detail || '').trim()
          || errMsg.replace(/^HTTP\s+\d+(?:\s*\([^)]*\))?\s*:\s*/i, '').replace(/（已尝试\s*\d+\s*个模型）|\(\d+\s*models tried\)/g, '').trim();
        const triedHint = attempts.length > 1
          ? tr(`（已尝试 ${attempts.length} 个模型，悬停看详情）`, ` (${attempts.length} models tried, hover for details)`)
          : tr('（悬停看详情）', ' (hover for details)');
        const toastMsg = rawDetail
          ? tr(`优化失败（${reasonLabel}）：${rawDetail}${triedHint}`, `Optimize failed (${reasonLabel}): ${rawDetail}${triedHint}`)
          : tr(`优化失败：${reasonLabel}${triedHint}`, `Optimize failed: ${reasonLabel}${triedHint}`);
        showQuickToast(toastMsg, {
          isError: true,
          durationMs: 7000,
          title: tr(`优化失败详情：${fullDetail}`, `Optimize error details: ${fullDetail}`)
        });
      }
      return {
        ok: false,
        cancelled: isSilentAbort,
        error: errMsg,
        detail: fullDetail,
        attempts
      };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (promptOptState.abortCtrl === ctrl) {
        promptOptState.loading = false;
        promptOptState.abortCtrl = null;
        syncPromptOptimizerUI();
      }
    }
  }

  // ==================== 思考过程与侧边栏中文化 ====================

  const thoughtZhCache = new Map();
  const sidebarZhCache = new Map();
  const sidebarPendingIds = new Set();
  const sidebarRawTitleMap = new Map();
  const sidebarUserRenamedIds = new Set();
  const autoZhTitlePersistedMap = new Map();
  const autoZhTitleAttemptMap = new Map();
  const autoZhTitleWritingMap = new Map();
  let autoZhTitleInFlight = false;
  let autoZhTitleTimer = null;
  let lastAutoZhSummaryRefreshAt = 0;
  let localizeTimer = null;
  let localizeMutationObserver = null;
  let thinkingShellTimerRunning = false;
  let thinkingReRunNeeded = false;
  let lastThinkingCascadeId = '';
  const keepExpandedThinkingKeys = new Set();
  const userCollapsedThinkingKeys = new Set();
  const thinkingScrollTopMap = new Map();
  const thinkingReexpandCooldown = new Map();
  let guardingThinking = false;

  function findThinkingFiberNode(trigger) {
    if (!trigger) return null;
    try {
      const fiberKey = Object.keys(trigger).find((k) => k.startsWith('__reactFiber$'));
      let f = fiberKey ? trigger[fiberKey] : null;
      for (let i = 0; i < 8 && f; i++) {
        const p = f.memoizedProps;
        if (p && 'isActive' in p && 'autoScroll' in p && 'trigger' in p) {
          return f;
        }
        f = f.return;
      }
    } catch {}
    return null;
  }

  function getThinkingTriggerKey(trigger) {
    if (!trigger) return '';
    try {
      const fiberKey = Object.keys(trigger).find((k) => k.startsWith('__reactFiber$'));
      let f = fiberKey ? trigger[fiberKey] : null;
      for (let i = 0; i < 14 && f; i++) {
        const p = f.memoizedProps;
        if (p) {
          const metaIdx = p.metadata?.sourceTrajectoryStepInfo?.stepIndex;
          if (metaIdx !== undefined && metaIdx !== null) return `step:${metaIdx}`;
          if (p.stepIndex !== undefined && p.stepIndex !== null) return `step:${p.stepIndex}`;
        }
        f = f.return;
      }
    } catch {}
    return trigger.id ? `id:${trigger.id}` : '';
  }

  function resetThinkingPrevActiveHook(fiber) {
    if (!fiber) return false;
    try {
      const h0 = fiber.memoizedState;
      const h1 = h0?.next;
      const h2 = h1?.next;
      if (!h0 || !h2 || !h2.queue) return false;
      if (h0.memoizedState === true && h2.memoizedState === true) {
        h2.memoizedState = false;
        h2.baseState = false;
        return true;
      }
    } catch {}
    return false;
  }

  function disarmThinkingAutoCollapse(trigger) {
    const f = findThinkingFiberNode(trigger);
    if (!f) return false;
    let changed = resetThinkingPrevActiveHook(f);
    if (f.alternate) {
      changed = resetThinkingPrevActiveHook(f.alternate) || changed;
    }
    return changed;
  }

  function applyCachedThoughtsSync(container) {
    if (!container) return 0;
    let restored = 0;
    const roots = container.querySelectorAll('[data-markdown-root]');
    for (const root of roots) {
      const blocks = root.querySelectorAll('p, li');
      for (const el of blocks) {
        if (el.querySelector('p, li, ul, ol')) continue;
        const curText = (el.textContent || '').trim();
        if (!curText) continue;
        const cached = thoughtZhCache.get(curText);
        if (cached) {
          applyThoughtTranslation(el, curText, cached);
          restored++;
        }
      }
    }
    return restored;
  }

  function bindThinkingScrollRecorder(trigger, key) {
    if (!trigger || !key) return;
    const scrollBox = trigger.nextElementSibling;
    if (!scrollBox || scrollBox.dataset.agScrollBound === key) return;
    scrollBox.dataset.agScrollBound = key;
    scrollBox.addEventListener('scroll', () => {
      if (disposed) return;
      thinkingScrollTopMap.set(key, scrollBox.scrollTop);
    }, { passive: true });
  }

  function guardExpandedThinkingBlocks() {
    if (disposed || guardingThinking) return 0;
    guardingThinking = true;
    try {
      const curCascadeId = getSessionIdFromLocation() || '';
      if (curCascadeId !== lastThinkingCascadeId) {
        lastThinkingCascadeId = curCascadeId;
        keepExpandedThinkingKeys.clear();
        userCollapsedThinkingKeys.clear();
        thinkingScrollTopMap.clear();
        thinkingReexpandCooldown.clear();
      }
      const triggers = document.querySelectorAll('[data-testid="thinking-collapsible-trigger"]');
      const viewport = getScrollViewport();
      const vpRect = viewport?.getBoundingClientRect?.() || null;
      const wasNearBottom = Boolean(viewport && ((viewport.scrollHeight || 0) - (viewport.scrollTop || 0) - (viewport.clientHeight || 0)) <= 64);
      const now = Date.now();
      let restoredCount = 0;
      for (const trigger of triggers) {
        const key = getThinkingTriggerKey(trigger);
        if (!key) continue;
        const isExpanded = trigger.getAttribute('aria-expanded') === 'true';
        if (isExpanded) {
          // 仅保护用户手动点开（已在 keepExpandedThinkingKeys 中）的思考块，不把原生流式默认展开的思考块自动锁死
          if (keepExpandedThinkingKeys.has(key) && !userCollapsedThinkingKeys.has(key)) {
            disarmThinkingAutoCollapse(trigger);
            bindThinkingScrollRecorder(trigger, key);
          }
          continue;
        }
        if (keepExpandedThinkingKeys.has(key) && !userCollapsedThinkingKeys.has(key)) {
          // 若该思考块已经滚出当前视口上方，不强行点击重展以免顶偏正在阅读的底部新消息
          if (vpRect) {
            const trRect = trigger.getBoundingClientRect?.();
            if (trRect && trRect.bottom < vpRect.top) continue;
          }
          const lastAttempt = thinkingReexpandCooldown.get(key) || 0;
          if (now - lastAttempt < 120) continue;
          thinkingReexpandCooldown.set(key, now);
          trigger.click();
          restoredCount++;
          requestAnimationFrame(() => {
            if (disposed) return;
            disarmThinkingAutoCollapse(trigger);
            bindThinkingScrollRecorder(trigger, key);
            if (trigger.parentElement) applyCachedThoughtsSync(trigger.parentElement);
            const savedTop = thinkingScrollTopMap.get(key);
            const scrollBox = trigger.nextElementSibling;
            if (scrollBox && typeof savedTop === 'number' && savedTop > 0) {
              scrollBox.scrollTop = savedTop;
            }
            if (wasNearBottom && viewport) {
              viewport.scrollTop = viewport.scrollHeight;
            }
            localizeThinkingShells();
            void translateExpandedThoughts();
          });
        }
      }
      if (restoredCount > 0) updateThinkToggleLabel();
      return restoredCount;
    } finally {
      guardingThinking = false;
    }
  }

  async function postToLiveHost(route, payload) {
    const live = window.__AGContextMeterLive;
    if (!live?.port || !live?.token) return null;
    try {
      const resp = await fetch(`http://127.0.0.1:${live.port}${route}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-AG-Context-Token': live.token
        },
        body: JSON.stringify(payload || {})
      });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (route === '/remote-info' && data && data.disabled) return data;
      return (data && typeof data === 'object') ? data : null;
    } catch {
      return null;
    }
  }

  function translateThinkingShellText(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    let m;
    if ((m = trimmed.match(/^Thought for (\d+(?:\.\d+)?)s$/))) {
      return raw.replace(trimmed, `已思考 ${m[1]} 秒`);
    }
    if ((m = trimmed.match(/^Thinking for (\d+(?:\.\d+)?)s$/))) {
      return raw.replace(trimmed, `思考中 (${m[1]} 秒)`);
    }
    if ((m = trimmed.match(/^Thinking(\.{0,3})$/))) {
      return raw.replace(trimmed, `思考中${m[1]}`);
    }
    if (trimmed === 'Thought Process') {
      return raw.replace(trimmed, '思考过程');
    }
    return null;
  }

  function revertThinkingShellText(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    let m;
    if ((m = trimmed.match(/^已思考\s*(\d+(?:\.\d+)?)\s*秒$/))) {
      return raw.replace(trimmed, `Thought for ${m[1]}s`);
    }
    if ((m = trimmed.match(/^思考中\s*\(\s*(\d+(?:\.\d+)?)\s*秒\s*\)$/))) {
      return raw.replace(trimmed, `Thinking for ${m[1]}s`);
    }
    if ((m = trimmed.match(/^思考中(\.{0,3})$/))) {
      return raw.replace(trimmed, `Thinking${m[1]}`);
    }
    if (trimmed === '思考过程') {
      return raw.replace(trimmed, 'Thought Process');
    }
    return null;
  }

  function revertEnhancerTranslations() {
    let reverted = 0;
    const triggers = document.querySelectorAll('[data-testid="thinking-collapsible-trigger"]');
    for (const btn of triggers) {
      const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue || !node.nodeValue.trim()) continue;
        const rev = revertThinkingShellText(node.nodeValue);
        if (rev && rev !== node.nodeValue) {
          node.nodeValue = rev;
          reverted++;
        }
      }
    }
    const translatedBlocks = document.querySelectorAll('[data-ag-zh-done="1"]');
    for (const elNode of translatedBlocks) {
      const origSrc = elNode.dataset?.agZhSrc;
      if (origSrc) {
        if (elNode.children?.length > 0) {
          for (const childEl of elNode.children) {
            if (childEl.style?.display === 'none') childEl.style.display = '';
          }
        }
        updateSingleTextSafely(elNode, origSrc);
        reverted++;
      }
      elNode.removeAttribute('data-ag-zh-done');
      elNode.removeAttribute('data-ag-zh-pending');
    }
    const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"]');
    for (const row of rows) {
      const span = row.querySelector('span.truncate');
      if (!span) continue;
      const reactTitle = getSidebarReactTitle(span);
      if (reactTitle && (span.textContent || '').trim() !== reactTitle) {
        updateSingleTextSafely(span, reactTitle);
        if (span.getAttribute('title') === reactTitle) span.removeAttribute('title');
        reverted++;
      }
    }
    return reverted;
  }

  function localizeThinkingShells() {
    if (disposed || uiLang !== 'zh') return 0;
    let changedCount = 0;
    const triggers = document.querySelectorAll('[data-testid="thinking-collapsible-trigger"]');
    for (const btn of triggers) {
      const walker = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        if (!node.nodeValue || !node.nodeValue.trim()) continue;
        const translated = translateThinkingShellText(node.nodeValue);
        if (translated && translated !== node.nodeValue) {
          node.nodeValue = translated;
          changedCount++;
        }
      }
    }
    return changedCount;
  }

  function updateSingleTextSafely(el, nextText) {
    // 优先复用原有 Text 节点而不增删子节点，防止影响 React 的 DOM diff 引用
    const directTexts = [];
    for (const ch of el.childNodes) {
      if (ch.nodeType === Node.TEXT_NODE) directTexts.push(ch);
    }
    if (el.children.length === 0) {
      if (directTexts.length > 0) {
        directTexts[0].nodeValue = nextText;
        for (let i = 1; i < directTexts.length; i++) {
          directTexts[i].nodeValue = '';
        }
      } else {
        el.textContent = nextText;
      }
      return;
    }

    // 含内联元素（如 code/strong）的段落，先隐藏元素子节点并在保留首个文本节点中写入译文
    if (directTexts.length > 0) {
      for (const childEl of el.children) {
        childEl.style.display = 'none';
      }
      directTexts[0].nodeValue = nextText;
      for (let i = 1; i < directTexts.length; i++) {
        directTexts[i].nodeValue = '';
      }
      return;
    }

    // 若完全无直属文本节点（例如 <li><strong>...</strong></li>），找首个后代文本节点写入并隐藏其余兄弟分支
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const firstDescText = walker.nextNode();
    if (firstDescText) {
      firstDescText.nodeValue = nextText;
      let extra;
      while ((extra = walker.nextNode())) {
        extra.nodeValue = '';
      }
    } else {
      el.textContent = nextText;
    }
  }

  function applyThoughtTranslation(el, rawSrc, zhText) {
    if (!el || !zhText) return;
    el.setAttribute('data-ag-zh-done', '1');
    el.dataset.agZhSrc = rawSrc;
    el.dataset.agZhText = zhText;
    if (!el.title) el.title = rawSrc;
    updateSingleTextSafely(el, zhText);
  }

  function shouldTranslateThoughtElement(text) {
    if (!text || text.length < 8) return false;
    const zhCount = (text.match(/[\u4e00-\u9fff]/g) || []).length;
    const enWords = (text.match(/\b[a-zA-Z]{2,}\b/g) || []).length;
    return zhCount < 2 && enWords >= 3;
  }

  async function translateExpandedThoughts() {
    if (disposed || uiLang !== 'zh') return 0;
    if (thinkingShellTimerRunning) {
      thinkingReRunNeeded = true;
      return 0;
    }
    thinkingShellTimerRunning = true;
    try {
      const triggers = document.querySelectorAll('[data-testid="thinking-collapsible-trigger"]');
      const candidates = [];
      for (const trigger of triggers) {
        const triggerText = (trigger.textContent || '').trim();
        const isStreaming = /^(Thinking|思考中)/.test(triggerText);
        const container = trigger.parentElement;
        if (!container) continue;
        const roots = container.querySelectorAll('[data-markdown-root]');
        for (const root of roots) {
          const blocks = Array.from(root.querySelectorAll('p, li'));
          for (let idx = 0; idx < blocks.length; idx++) {
            const el = blocks[idx];
            // 仅处理叶子文本块，避免同时覆盖包含子段落的 li
            if (el.querySelector('p, li, ul, ol')) continue;
            if (el.getAttribute('data-ag-zh-pending') === '1') continue;
            // 流式输出中的最后一个含子元素的段落暂缓，防止与流式 Markdown 渲染竞争
            if (isStreaming && idx === blocks.length - 1 && el.children.length > 0) continue;

            const curText = (el.textContent || '').trim();
            if (el.getAttribute('data-ag-zh-done') === '1') {
              const cachedDone = el.dataset.agZhSrc ? thoughtZhCache.get(el.dataset.agZhSrc) : null;
              if (cachedDone && curText === el.dataset.agZhSrc) {
                applyThoughtTranslation(el, el.dataset.agZhSrc, cachedDone);
              }
              continue;
            }

            if (!shouldTranslateThoughtElement(curText)) continue;
            const cached = thoughtZhCache.get(curText);
            if (cached) {
              applyThoughtTranslation(el, curText, cached);
              continue;
            }
            candidates.push({ el, raw: curText });
          }
        }
      }

      if (!candidates.length) return 0;

      const batch = [];
      const uniqueTexts = [];
      const seenTexts = new Set();
      for (const item of candidates) {
        if (!seenTexts.has(item.raw)) {
          if (uniqueTexts.length >= 25) continue;
          seenTexts.add(item.raw);
          uniqueTexts.push(item.raw);
        }
        item.el.setAttribute('data-ag-zh-pending', '1');
        batch.push(item);
      }

      const res = await postToLiveHost('/translate-zh', { texts: uniqueTexts });
      const map = res?.translations || {};
      let updated = 0;
      for (const item of batch) {
        item.el.removeAttribute('data-ag-zh-pending');
        const zh = map[item.raw];
        if (zh) {
          thoughtZhCache.set(item.raw, zh);
          applyThoughtTranslation(item.el, item.raw, zh);
          updated++;
        }
      }

      // 若还有剩余未翻译段落，调度继续翻译
      if (candidates.length > batch.length) {
        scheduleLocalization();
      }
      return updated;
    } finally {
      thinkingShellTimerRunning = false;
      if (thinkingReRunNeeded && !disposed) {
        thinkingReRunNeeded = false;
        setTimeout(() => {
          if (!disposed) void translateExpandedThoughts();
        }, 30);
      }
    }
  }

  function getSidebarReactTitle(span) {
    if (!span) return '';
    try {
      const propKey = Object.keys(span).find((k) => k.startsWith('__reactProps$'));
      if (propKey && typeof span[propKey]?.children === 'string') {
        const raw = span[propKey].children.trim();
        if (raw) return raw;
      }
    } catch {}
    return (span.textContent || '').trim();
  }

  const AUTO_ZH_TITLE_BATCH_SIZE = 4;
  const AUTO_ZH_TITLE_RECENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
  const AUTO_ZH_TITLE_MAX_RECENT_CANDIDATES = 30;
  const AUTO_ZH_TITLE_RETRY_COOLDOWN_MS = 5 * 60 * 1000;

  function shouldAutoTranslateSidebarTitle(rawTitle) {
    const title = String(rawTitle || '').replace(/\s+/g, ' ').trim();
    if (!title) return false;
    if (/[\u4e00-\u9fff]/.test(title)) return false;
    if (/^https?:\/\/\S+$/i.test(title)) return false;
    if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(title)) return false;
    if (!/\s/.test(title)) return false;
    const cleaned = title
      .split(/\s+/)
      .filter((tok) => tok && !/[\\/]/.test(tok))
      .map((tok) => tok.replace(/\.(?:js|mjs|cjs|ts|tsx|jsx|json|md|html|css|py|sh|yml|yaml|swift|cs|txt|log)$/i, ''))
      .join(' ');
    const enWords = (cleaned.match(/\b[a-zA-Z]{2,}\b/g) || []).length;
    return enWords >= 2;
  }

  function sanitizeLocalizedConversationTitle(rawZh, sourceTitle = '') {
    let s = String(rawZh || '').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
    if (!s) return '';
    const src = String(sourceTitle || '').replace(/\s+/g, ' ').trim();
    const srcQuoted = /^["'“‘].*["'”’]$/.test(src);
    if (!srcQuoted) {
      s = s.replace(/^(?:"([^"]+)"|'([^']+)'|“([^”]+)”|‘([^’]+)’)$/, (_, a, b, c, d) => (a || b || c || d || '').trim());
    }
    s = s.replace(/\s+/g, ' ').trim().slice(0, 120).trim();
    if (!s || !/[\u4e00-\u9fff]/.test(s) || s === src) return '';
    return s;
  }

  function applySidebarTitleDom(row, rawTitle, zhTitle) {
    const span = row?.querySelector('span.truncate');
    if (!span || !zhTitle) return false;
    const cur = (span.textContent || '').trim();
    if (cur === zhTitle) return false;
    if (!span.title && rawTitle) span.title = rawTitle;
    updateSingleTextSafely(span, zhTitle);
    return true;
  }

  function extractSidebarRowId(row) {
    if (!row) return '';
    const attrId = (row.getAttribute('data-cascade-id') || '').trim();
    if (attrId) return attrId;
    const href = row.getAttribute?.('href') || row.querySelector?.('a[href*="/c/"]')?.getAttribute('href') || '';
    const m = href.match(/\/c\/([^/?#]+)/);
    return m ? m[1] : '';
  }

  function escapeCssIdent(v) {
    return (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
      ? CSS.escape(v)
      : String(v).replace(/["\\]/g, '\\$&');
  }

  function findSidebarRowById(id) {
    if (!id) return null;
    const direct = document.querySelector(`[data-testid="conversation-row-sidebar"][data-cascade-id="${escapeCssIdent(id)}"]`);
    if (direct) return direct;
    const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"]');
    for (const row of rows) {
      if (extractSidebarRowId(row) === id) return row;
    }
    return null;
  }

  async function localizeSidebarConversations() {
    if (disposed || uiLang !== 'zh') return 0;
    const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"]');
    const needLocalize = [];
    const seenNeed = new Set();
    let appliedCount = 0;

    for (const row of rows) {
      const id = extractSidebarRowId(row);
      if (!id) continue;
      if (row.querySelector('input, textarea, [contenteditable="true"]')) continue;
      const span = row.querySelector('span.truncate');
      if (!span) continue;
      const reactTitle = getSidebarReactTitle(span);
      if (!reactTitle) continue;
      const domTitle = (span.textContent || '').trim();

      const prevRaw = sidebarRawTitleMap.get(id);
      if (prevRaw !== undefined && prevRaw !== reactTitle) {
        const expectedAutoZh = autoZhTitleWritingMap.get(id) || autoZhTitlePersistedMap.get(id);
        const currentSum = cascadeSummaryMap.get(id);
        const isExpectedAutoPersist = Boolean(expectedAutoZh && reactTitle === expectedAutoZh);
        const isNativeSummaryUpdate = Boolean(
          currentSum && !currentSum.hasAnnotationTitle && currentSum.summary === reactTitle
        );
        if (!isExpectedAutoPersist && !isNativeSummaryUpdate) {
          sidebarUserRenamedIds.add(id);
        }
        sidebarZhCache.delete(id);
        sidebarRawTitleMap.set(id, reactTitle);
      } else if (prevRaw === undefined) {
        sidebarRawTitleMap.set(id, reactTitle);
      }

      const hasCustomAnnotationTitle = Boolean(cascadeSummaryMap.get(id)?.hasAnnotationTitle);
      if (sidebarUserRenamedIds.has(id) || hasCustomAnnotationTitle || !shouldAutoTranslateSidebarTitle(reactTitle)) {
        if (domTitle !== reactTitle) {
          updateSingleTextSafely(span, reactTitle);
          appliedCount++;
        }
        if (span.hasAttribute('title')) {
          span.removeAttribute('title');
        }
        continue;
      }

      if (
        autoPersistZhTitleEnabled &&
        !cascadeSummaryMap.has(id) &&
        resolveLanguageServerCsrfToken() &&
        Date.now() - lastAutoZhSummaryRefreshAt >= 2500
      ) {
        lastAutoZhSummaryRefreshAt = Date.now();
        void refreshCascadeTrajectorySummaries();
      }

      const cached = sidebarZhCache.get(id);
      if (cached) {
        if (applySidebarTitleDom(row, reactTitle, cached)) appliedCount++;
        continue;
      }

      if (sidebarPendingIds.has(id) || seenNeed.has(id)) continue;
      seenNeed.add(id);
      needLocalize.push({ id, title: reactTitle });
    }

    if (!needLocalize.length) return appliedCount;

    for (const it of needLocalize) sidebarPendingIds.add(it.id);
    try {
      const res = await postToLiveHost('/localize-conversations', { items: needLocalize });
      const titles = res?.titles || {};
      for (const [id, rawZhTitle] of Object.entries(titles)) {
        const rawTitle = needLocalize.find((x) => x.id === id)?.title || '';
        const zhTitle = sanitizeLocalizedConversationTitle(rawZhTitle, rawTitle);
        if (!zhTitle || sidebarUserRenamedIds.has(id)) continue;
        sidebarZhCache.set(id, zhTitle);
        const row = findSidebarRowById(id);
        if (row) {
          if (applySidebarTitleDom(row, rawTitle, zhTitle)) appliedCount++;
        }
      }
      return appliedCount;
    } finally {
      for (const it of needLocalize) sidebarPendingIds.delete(it.id);
    }
  }

  function scheduleAutoPersistZhTitles(delayMs = 150) {
    if (disposed || uiLang !== 'zh' || !autoPersistZhTitleEnabled) return;
    if (autoZhTitleTimer) {
      clearTimeout(autoZhTitleTimer);
      autoZhTitleTimer = null;
    }
    autoZhTitleTimer = setTimeout(() => {
      autoZhTitleTimer = null;
      if (!disposed) void persistChineseConversationTitles();
    }, Math.max(0, Number(delayMs) || 0));
  }

  async function persistChineseConversationTitles() {
    if (
      disposed ||
      uiLang !== 'zh' ||
      !autoPersistZhTitleEnabled ||
      autoZhTitleInFlight ||
      !resolveLanguageServerCsrfToken()
    ) {
      return { attempted: 0, updated: 0, remaining: 0 };
    }
    autoZhTitleInFlight = true;
    let attempted = 0;
    let updated = 0;
    let remaining = 0;
    try {
      const visibleRowIds = new Set();
      const editingRowIds = new Set();
      if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
        const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"]');
        for (const row of rows) {
          const rid = extractSidebarRowId(row);
          if (!rid) continue;
          visibleRowIds.add(rid);
          if (row.querySelector('input, textarea, [contenteditable="true"]')) {
            editingRowIds.add(rid);
          }
        }
      }
      const activeCid = resolveEffectiveSidebarActiveCid();
      const now = Date.now();
      const recentCutoff = now - AUTO_ZH_TITLE_RECENT_WINDOW_MS;

      const allEntries = Array.from(cascadeSummaryMap.values()).sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
      const allowedRecentIds = new Set();
      let recentCount = 0;
      for (const entry of allEntries) {
        if (!entry || !entry.id) continue;
        if (entry.id === activeCid || visibleRowIds.has(entry.id)) continue;
        if (entry.mtime > 0 && entry.mtime >= recentCutoff) {
          allowedRecentIds.add(entry.id);
          recentCount++;
          if (recentCount >= AUTO_ZH_TITLE_MAX_RECENT_CANDIDATES) break;
        }
      }

      const candidates = [];
      for (const entry of allEntries) {
        const cid = entry?.id;
        if (!cid || entry.hasAnnotationTitle) continue;
        if (sidebarUserRenamedIds.has(cid) || autoZhTitlePersistedMap.has(cid) || editingRowIds.has(cid)) continue;
        if (cid !== activeCid && !visibleRowIds.has(cid) && !allowedRecentIds.has(cid)) continue;
        const srcSummary = String(entry.summary || '').trim();
        if (!shouldAutoTranslateSidebarTitle(srcSummary)) continue;
        const prevAttempt = autoZhTitleAttemptMap.get(cid);
        if (
          prevAttempt &&
          prevAttempt.summary === srcSummary &&
          !prevAttempt.ok &&
          (now - prevAttempt.at) < AUTO_ZH_TITLE_RETRY_COOLDOWN_MS
        ) {
          continue;
        }
        const tier = cid === activeCid ? 0 : (visibleRowIds.has(cid) ? 1 : 2);
        candidates.push({ cid, entry, srcSummary, tier, mtime: entry.mtime || 0 });
      }

      if (!candidates.length) {
        return { attempted: 0, updated: 0, remaining: 0 };
      }

      candidates.sort((a, b) => (a.tier - b.tier) || (b.mtime - a.mtime));
      const batch = candidates.slice(0, AUTO_ZH_TITLE_BATCH_SIZE);
      remaining = Math.max(0, candidates.length - batch.length);

      const resolvedTitles = new Map();
      const needTranslate = [];
      for (const item of batch) {
        const cached = sanitizeLocalizedConversationTitle(sidebarZhCache.get(item.cid), item.srcSummary);
        if (cached) {
          resolvedTitles.set(item.cid, cached);
        } else {
          needTranslate.push({ id: item.cid, title: item.srcSummary });
        }
      }

      if (needTranslate.length > 0) {
        const res = await postToLiveHost('/localize-conversations', { items: needTranslate });
        const titles = res?.titles || {};
        for (const item of needTranslate) {
          const zhTitle = sanitizeLocalizedConversationTitle(titles[item.id], item.title);
          if (zhTitle) {
            resolvedTitles.set(item.id, zhTitle);
            sidebarZhCache.set(item.id, zhTitle);
          } else {
            autoZhTitleAttemptMap.set(item.id, { summary: item.title, at: Date.now(), ok: false });
          }
        }
      }

      let folderCacheDirty = false;
      for (const item of batch) {
        const zhTitle = resolvedTitles.get(item.cid);
        if (!zhTitle) continue;
        const liveSum = cascadeSummaryMap.get(item.cid);
        if (
          disposed ||
          uiLang !== 'zh' ||
          !autoPersistZhTitleEnabled ||
          sidebarUserRenamedIds.has(item.cid) ||
          liveSum?.hasAnnotationTitle
        ) {
          continue;
        }
        attempted++;
        autoZhTitleWritingMap.set(item.cid, zhTitle);
        let writeRes = { ok: false };
        try {
          writeRes = await updateSidebarConversationAnnotations(item.cid, { title: zhTitle });
        } finally {
          autoZhTitleWritingMap.delete(item.cid);
        }
        if (writeRes?.ok) {
          updated++;
          autoZhTitlePersistedMap.set(item.cid, zhTitle);
          autoZhTitleAttemptMap.set(item.cid, { summary: item.srcSummary, at: Date.now(), ok: true });
          sidebarZhCache.set(item.cid, zhTitle);
          sidebarRawTitleMap.set(item.cid, zhTitle);
          if (liveSum) {
            liveSum.title = zhTitle;
            liveSum.annotationTitle = zhTitle;
            liveSum.hasAnnotationTitle = true;
          }
          try {
            loadSidebarFoldersFromLocalStorage();
            const inFolder =
              Boolean(sidebarFoldersState.titleCache[item.cid]) ||
              sidebarFoldersState.folders.some((f) => Array.isArray(f.conversationIds) && f.conversationIds.includes(item.cid));
            if (inFolder) {
              sidebarFolderTitleOverrideMap.set(item.cid, { title: zhTitle, until: Date.now() + 12000 });
              sidebarFoldersState.titleCache[item.cid] = zhTitle;
              folderCacheDirty = true;
            }
          } catch {}
          const row = findSidebarRowById(item.cid);
          if (row && !row.querySelector('input, textarea, [contenteditable="true"]')) {
            const span = row.querySelector('span.truncate');
            if (span) {
              updateSingleTextSafely(span, zhTitle);
              if (span.hasAttribute('title')) span.removeAttribute('title');
            }
          }
        } else {
          autoZhTitleAttemptMap.set(item.cid, { summary: item.srcSummary, at: Date.now(), ok: false });
        }
      }

      if (folderCacheDirty) {
        try {
          persistSidebarFolders({ immediate: true });
          syncSidebarFoldersUi({ force: true, skipPersistTitle: true });
        } catch {}
      }

      if (remaining > 0 && updated > 0 && !disposed && uiLang === 'zh' && autoPersistZhTitleEnabled) {
        scheduleAutoPersistZhTitles(1500);
      }
      return { attempted, updated, remaining };
    } catch {
      return { attempted, updated, remaining };
    } finally {
      autoZhTitleInFlight = false;
    }
  }

  function scheduleLocalization() {
    if (disposed || uiLang !== 'zh' || localizeTimer) return;
    localizeTimer = setTimeout(() => {
      localizeTimer = null;
      if (disposed) return;
      localizeThinkingShells();
      void translateExpandedThoughts();
      void localizeSidebarConversations();
    }, 250);
  }

  function startLocalizationObserver() {
    if (localizeMutationObserver || !document.body) return;
    localizeMutationObserver = new MutationObserver((mutations) => {
      if (disposed) return;
      let fastExpand = false;
      let needGuardThinking = false;
      let needSchedule = false;
      for (const m of mutations) {
        if (m.type === 'attributes') {
          if (m.attributeName !== 'aria-expanded') continue;
          const target = m.target;
          if (target?.getAttribute?.('data-testid') === 'thinking-collapsible-trigger') {
            if (target.getAttribute('aria-expanded') === 'true') {
              fastExpand = true;
            } else {
              needGuardThinking = true;
            }
          }
          needSchedule = true;
        } else {
          needGuardThinking = true;
          needSchedule = true;
        }
      }
      if (needGuardThinking) {
        guardExpandedThinkingBlocks();
      }
      if (fastExpand) {
        setTimeout(() => {
          if (disposed) return;
          localizeThinkingShells();
          void translateExpandedThoughts();
        }, 30);
      } else if (needSchedule) {
        scheduleLocalization();
      }
    });
    localizeMutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-expanded']
    });
  }

  // ==================== 右侧边栏文件内联编辑器 ====================

  function getFileViewerContext() {
    const header =
      document.querySelector('[aria-label="File Viewer header"], [aria-label="文件查看器标题栏"]') ||
      Array.from(document.querySelectorAll('.group\\/file-row')).find((el) => el.querySelector('[data-uri]')) ||
      null;
    if (!header) return null;
    const uriNodes = header.querySelectorAll('[data-uri]');
    const lastUriNode = uriNodes[uriNodes.length - 1];
    const fileUri = lastUriNode?.getAttribute('data-uri') || '';
    const actionRow = header.querySelector('.flex.items-center.gap-1.shrink') || header.lastElementChild;
    const bodyContainer = header.nextElementSibling;
    return { header, fileUri, actionRow, bodyContainer };
  }

  function updateFileEditorStatusBar(text) {
    if (text !== undefined) fileEditorState.statusText = text;
    const wrap = document.getElementById(FILE_EDITOR_WRAP_ID);
    const leftEl = wrap?.querySelector('.ag-fedit-status-left');
    if (leftEl) {
      const prefix = fileEditorState.dirty ? '● 未保存' : '已同步';
      const detail = fileEditorState.statusText || (fileEditorState.filePath || '');
      leftEl.textContent = `${prefix} · ${detail}`;
      leftEl.title = fileEditorState.filePath || '';
    }
  }

  function restoreHiddenViewerChildren() {
    document.querySelectorAll('[data-ag-editor-host="1"]').forEach((hostEl) => {
      hostEl.removeAttribute('data-ag-editor-host');
    });
    document.querySelectorAll('[data-ag-hidden-by-editor="1"]').forEach((el) => {
      el.style.display = el.dataset.agPrevDisplay || '';
      delete el.dataset.agPrevDisplay;
      el.removeAttribute('data-ag-hidden-by-editor');
    });
  }

  /** 隐藏文件查看器原有的预览子节点，保留内联编辑器容器 */
  function hideNativeViewerChildren(bodyContainer) {
    if (!bodyContainer) return;
    if (bodyContainer.getAttribute('data-ag-editor-host') !== '1') {
      bodyContainer.setAttribute('data-ag-editor-host', '1');
    }
    for (const child of Array.from(bodyContainer.children)) {
      if (child.id === FILE_EDITOR_WRAP_ID) continue;
      if (child.getAttribute('data-ag-hidden-by-editor') !== '1' || child.style.display !== 'none') {
        if (!('agPrevDisplay' in child.dataset)) {
          child.dataset.agPrevDisplay = child.style.display || '';
        }
        child.setAttribute('data-ag-hidden-by-editor', '1');
        child.style.display = 'none';
      }
    }
  }

  /** 在编辑态持续保护编辑器 DOM 不被 React 重渲染覆盖或脱离宿主 */
  function syncFileEditorHostDom(ctx) {
    if (!fileEditorState.active || !ctx?.bodyContainer) return;
    hideNativeViewerChildren(ctx.bodyContainer);
    if (activeEditorWrapEl && activeEditorWrapEl.parentElement !== ctx.bodyContainer) {
      ctx.bodyContainer.appendChild(activeEditorWrapEl);
    }
  }

  function exitFileEditor(shouldRefresh = true) {
    if (activeEditorWrapEl) {
      safeRemove(activeEditorWrapEl);
      activeEditorWrapEl = null;
    }
    safeRemove(document.getElementById(FILE_EDITOR_WRAP_ID));
    restoreHiddenViewerChildren();
    const ctx = getFileViewerContext();
    fileEditorState.active = false;
    fileEditorState.filePath = '';
    fileEditorState.dirty = false;
    fileEditorState.saving = false;
    fileEditorState.loading = false;
    fileEditorState.savedOnce = false;
    fileEditorState.statusText = '';
    renderFileEditorControls(ctx);
    if (shouldRefresh && ctx?.header) {
      const refreshBtn = ctx.header.querySelector('[data-testid="file-view-refresh"]');
      if (refreshBtn) {
        try { refreshBtn.click(); } catch {}
      }
    }
  }

  async function saveFileEditor() {
    if (!fileEditorState.active || fileEditorState.saving) return false;
    const textarea = document.getElementById('ag-inline-file-textarea');
    if (!textarea || !fileEditorState.fileUri) return false;
    fileEditorState.saving = true;
    renderFileEditorControls(getFileViewerContext());
    updateFileEditorStatusBar('正在保存...');
    try {
      const res = await postToLiveHost('/write-local-file', {
        path: fileEditorState.fileUri,
        content: textarea.value
      });
      if (!res || !res.ok) {
        updateFileEditorStatusBar(`保存失败: ${res?.error || '本地服务未连接'}`);
        showQuickToast(`保存失败: ${res?.error || '本地服务未连接'}`, { isError: true });
        return false;
      }
      fileEditorState.dirty = false;
      fileEditorState.savedOnce = true;
      updateFileEditorStatusBar(`已保存 (${res.bytes} 字节)`);
      showQuickToast('文件已保存');
      return true;
    } finally {
      fileEditorState.saving = false;
      renderFileEditorControls(getFileViewerContext());
    }
  }

  async function enterFileEditor() {
    const ctx = getFileViewerContext();
    if (!ctx || !ctx.fileUri || !ctx.bodyContainer) {
      showQuickToast('未检测到当前打开的本地文件');
      return;
    }
    if (fileEditorState.loading) return;
    fileEditorState.loading = true;
    renderFileEditorControls(ctx);
    try {
      const res = await postToLiveHost('/read-local-file', { path: ctx.fileUri });
      if (!res || !res.ok) {
        showQuickToast(`无法编辑: ${res?.error || '读取文件失败'}`);
        return;
      }
      // 再次确认用户未在等待期间关闭面板
      const curCtx = getFileViewerContext();
      if (!curCtx || curCtx.fileUri !== ctx.fileUri || !curCtx.bodyContainer) return;

      const { host } = getMeterHostAndShadow();
      const theme = resolveSurfaceTheme(host);

      hideNativeViewerChildren(curCtx.bodyContainer);

      let wrap = document.getElementById(FILE_EDITOR_WRAP_ID);
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.id = FILE_EDITOR_WRAP_ID;
        wrap.setAttribute('data-ag-theme', theme);

        const statusbar = document.createElement('div');
        statusbar.className = 'ag-fedit-statusbar';
        const statusLeft = document.createElement('span');
        statusLeft.className = 'ag-fedit-status-left';
        statusLeft.style.overflow = 'hidden';
        statusLeft.style.textOverflow = 'ellipsis';
        statusLeft.style.whiteSpace = 'nowrap';
        const statusRight = document.createElement('span');
        statusRight.textContent = '⌘S / Ctrl+S 保存 · Tab 缩进';
        statusRight.style.flexShrink = '0';
        statusbar.appendChild(statusLeft);
        statusbar.appendChild(statusRight);

        const textarea = document.createElement('textarea');
        textarea.id = 'ag-inline-file-textarea';
        textarea.spellcheck = false;
        textarea.value = res.content;
        textarea.addEventListener('input', () => {
          if (!fileEditorState.dirty) {
            fileEditorState.dirty = true;
            renderFileEditorControls(getFileViewerContext());
          }
          updateFileEditorStatusBar('有未保存修改');
        });
        textarea.addEventListener('keydown', (e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            e.stopPropagation();
            void saveFileEditor();
            return;
          }
          if (e.key === 'Tab') {
            e.preventDefault();
            const start = textarea.selectionStart;
            const end = textarea.selectionEnd;
            const val = textarea.value;
            textarea.value = val.slice(0, start) + '  ' + val.slice(end);
            textarea.selectionStart = textarea.selectionEnd = start + 2;
            if (!fileEditorState.dirty) {
              fileEditorState.dirty = true;
              renderFileEditorControls(getFileViewerContext());
            }
            updateFileEditorStatusBar('有未保存修改');
          }
        });

        wrap.appendChild(statusbar);
        wrap.appendChild(textarea);
        curCtx.bodyContainer.appendChild(wrap);
      } else {
        wrap.setAttribute('data-ag-theme', theme);
        const textarea = wrap.querySelector('#ag-inline-file-textarea');
        if (textarea) textarea.value = res.content;
      }

      activeEditorWrapEl = wrap;
      fileEditorState.active = true;
      fileEditorState.fileUri = ctx.fileUri;
      fileEditorState.filePath = res.filePath || '';
      fileEditorState.dirty = false;
      fileEditorState.savedOnce = false;
      fileEditorState.statusText = res.filePath || '';
      updateFileEditorStatusBar(res.filePath || '');

      const textareaEl = document.getElementById('ag-inline-file-textarea');
      if (textareaEl) textareaEl.focus();
    } finally {
      fileEditorState.loading = false;
      renderFileEditorControls(getFileViewerContext());
    }
  }

  function renderFileEditorControls(ctx) {
    if (!ctx || !ctx.actionRow || !ctx.fileUri || !/^file:\/\//i.test(ctx.fileUri)) {
      safeRemove(document.getElementById(FILE_EDITOR_CONTROLS_ID));
      return;
    }
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    let controls = document.getElementById(FILE_EDITOR_CONTROLS_ID);
    if (!controls) {
      controls = document.createElement('div');
      controls.id = FILE_EDITOR_CONTROLS_ID;
    }
    if (controls.getAttribute('data-ag-theme') !== theme) {
      controls.setAttribute('data-ag-theme', theme);
    }
    if (controls.parentElement !== ctx.actionRow || controls !== ctx.actionRow.firstElementChild) {
      ctx.actionRow.insertBefore(controls, ctx.actionRow.firstChild);
    }

    const modeKey = [
      fileEditorState.active ? 'edit' : 'view',
      fileEditorState.loading ? 'loading' : '',
      fileEditorState.saving ? 'saving' : '',
      fileEditorState.dirty ? 'dirty' : ''
    ].join(':');
    if (controls.getAttribute('data-ag-mode-key') === modeKey) {
      const wrap = document.getElementById(FILE_EDITOR_WRAP_ID);
      if (wrap && wrap.getAttribute('data-ag-theme') !== theme) {
        wrap.setAttribute('data-ag-theme', theme);
      }
      return;
    }
    controls.setAttribute('data-ag-mode-key', modeKey);
    controls.textContent = '';

    if (!fileEditorState.active) {
      const editBtn = document.createElement('button');
      editBtn.id = 'ag-fedit-toggle';
      editBtn.type = 'button';
      editBtn.className = 'ag-fedit-btn';
      editBtn.textContent = fileEditorState.loading ? '读取中…' : '编辑';
      editBtn.title = '在侧边栏直接编辑当前文件';
      editBtn.addEventListener('mousedown', (e) => e.preventDefault());
      editBtn.addEventListener('click', () => { void enterFileEditor(); });
      controls.appendChild(editBtn);
    } else {
      const saveBtn = document.createElement('button');
      saveBtn.id = 'ag-fedit-save';
      saveBtn.type = 'button';
      saveBtn.className = 'ag-fedit-btn';
      saveBtn.setAttribute('data-primary', 'true');
      saveBtn.textContent = fileEditorState.saving ? '保存中…' : (fileEditorState.dirty ? '保存*' : '保存');
      saveBtn.title = '保存更改到硬盘 (⌘S / Ctrl+S)';
      saveBtn.addEventListener('mousedown', (e) => e.preventDefault());
      saveBtn.addEventListener('click', () => { void saveFileEditor(); });

      const doneBtn = document.createElement('button');
      doneBtn.id = 'ag-fedit-done';
      doneBtn.type = 'button';
      doneBtn.className = 'ag-fedit-btn';
      doneBtn.textContent = '完成';
      doneBtn.title = '退出编辑并返回预览（自动刷新最新内容）';
      doneBtn.addEventListener('mousedown', (e) => e.preventDefault());
      doneBtn.addEventListener('click', () => { exitFileEditor(true); });

      controls.appendChild(saveBtn);
      controls.appendChild(doneBtn);
    }
  }

  function ensureFileViewerEditor() {
    if (disposed) return;
    ensureDocStyle();
    const ctx = getFileViewerContext();
    if (!ctx) {
      if (fileEditorState.active) exitFileEditor(false);
      else safeRemove(document.getElementById(FILE_EDITOR_CONTROLS_ID));
      return;
    }
    if (fileEditorState.active && fileEditorState.fileUri && ctx.fileUri !== fileEditorState.fileUri) {
      exitFileEditor(false);
    }
    if (fileEditorState.active) {
      syncFileEditorHostDom(ctx);
    }
    renderFileEditorControls(ctx);
  }

  // ==================== Cmd+点击使用系统浏览器打开链接 ====================

  function normalizeExternalUrlCandidate(raw) {
    const trimmed = String(raw || '').trim().replace(/[.,;:!?'"`）)\]}]+$/g, '');
    if (!/^(?:https?:\/\/|mailto:)/i.test(trimmed)) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
        return parsed.href;
      }
    } catch {
      return null;
    }
    return null;
  }

  function extractExternalUrlFromTarget(target) {
    const el = target instanceof Element ? target : target?.parentElement;
    if (!el) return null;
    if (el.closest(`textarea, input, [contenteditable="true"], #${QUICK_BAR_ID}, #${CHAT_NAV_ID}, #${FILE_EDITOR_CONTROLS_ID}, #${FILE_EDITOR_WRAP_ID}`)) {
      return null;
    }
    const anchor = el.closest('a[href]');
    if (anchor) {
      const rawHref = (anchor.getAttribute('href') || '').trim();
      return normalizeExternalUrlCandidate(rawHref);
    }
    // 跳过文件引用胶囊或普通按钮（避免劫持内部操作）
    if (el.closest('button, [data-uri]')) return null;
    const codeEl = el.closest('code');
    if (codeEl) {
      const match = (codeEl.textContent || '').match(/(https?:\/\/[^\s<>"'`)\]]+)/i);
      return match ? normalizeExternalUrlCandidate(match[1]) : null;
    }
    const textHost = el.closest('span, p, li, td');
    if (textHost && (textHost.textContent || '').length <= 500) {
      const match = (textHost.textContent || '').match(/(https?:\/\/[^\s<>"'`)\]]+)/i);
      if (match) return normalizeExternalUrlCandidate(match[1]);
    }
    return null;
  }

  async function openExternalUrlInSystemBrowser(url, opts) {
    const safeUrl = normalizeExternalUrlCandidate(url);
    if (!safeUrl) return { ok: false, error: '无效的外部链接' };
    const dryRun = Boolean(opts && opts.dryRun);
    const res = await postToLiveHost('/open-external-url', { url: safeUrl, dryRun });
    if (res && res.ok) {
      if (!dryRun) showQuickToast(tr('已用系统浏览器打开链接', 'Opened in system browser'));
      return res;
    }
    if (!dryRun && typeof window.contextMeterAPI?.openBrowserUrl === 'function') {
      try {
        const ipcRes = await window.contextMeterAPI.openBrowserUrl(safeUrl);
        if (ipcRes && ipcRes.ok) {
          showQuickToast(tr('已用系统浏览器打开链接', 'Opened in system browser'));
          return { ...ipcRes, fallback: 'contextMeterAPI' };
        }
      } catch {
        // ignore fallback error
      }
    }
    if (!dryRun && typeof window.electronNative?.openExternal === 'function') {
      try {
        window.electronNative.openExternal(safeUrl);
        showQuickToast(tr('已用系统浏览器打开链接', 'Opened in system browser'));
        return { ok: true, url: safeUrl, fallback: 'electronNative' };
      } catch {
        // ignore fallback error
      }
    }
    if (!dryRun && typeof window.open === 'function') {
      try {
        const opened = window.open(safeUrl, '_blank', 'noopener,noreferrer');
        if (opened) {
          showQuickToast(tr('已用系统浏览器打开链接', 'Opened in system browser'));
          return { ok: true, url: safeUrl, fallback: 'windowOpen' };
        }
      } catch {
        // ignore fallback error
      }
    }
    if (!dryRun) showQuickToast(tr('未能打开外部链接', 'Failed to open external link'), { isError: true });
    return { ok: false, error: '打开失败' };
  }

  // ==================== 聊天区本地文件/文件夹链接右键菜单 ====================

  const FILE_CTX_ICONS = {
    copyPath: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>',
    copyFile: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>',
    copyFolder: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>',
    copyLine: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line><line x1="10" y1="3" x2="8" y2="21"></line><line x1="16" y1="3" x2="14" y2="21"></line></svg>',
    revealFinder: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>',
    openDefault: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>'
  };
  const FILE_CTX_CHAT_ROOT_SEL = '[data-testid="autoscroll-viewport"], [data-testid="agent-response"], [data-testid="user-message"], [data-markdown-root]';
  const FILE_CTX_EXCLUDE_SEL = `#${QUICK_BAR_ID}, #${CHAT_NAV_ID}, #${METER_HOST_ID}, #${FILE_EDITOR_CONTROLS_ID}, #${FILE_EDITOR_WRAP_ID}, #${FILE_CTX_MENU_ID}, #${TRANSCRIPT_SEARCH_MODAL_ID}, #${NATIVE_SEARCH_PANEL_ID}, #${INLINE_EDIT_BOX_ID}, #ag-sidebar-folders-section, #ag-folder-action-menu, #ag-folder-picker-popover, #ag-folder-modal-backdrop, [data-ag-enhancer], .ag-fold-bar, [data-ag-fold-ui="1"], .surface-composer, [data-testid="conversation-row-sidebar"], [data-testid="conversation-list-sidebar"], [data-testid="settings-sidebar"], .settings-modal-backdrop, [aria-label="File Viewer header"], [aria-label="文件查看器标题栏"], [data-testid="quote-scope-pill"]`;
  const FILE_CTX_SENTINEL_URIS = new Set(['file:///quote', '/quote']);

  let fileCtxToastTimer = null;
  let fileCtxMenuState = {
    open: false,
    clientX: 0,
    clientY: 0,
    info: null,
    openerEl: null,
    statCache: new Map(),
    pendingStatPromise: null
  };

  function safeDecodeUriPath(rawPath) {
    return String(rawPath || '')
      .split('/')
      .map((seg) => {
        if (!seg || !seg.includes('%')) return seg;
        try {
          return decodeURIComponent(seg);
        } catch {
          return seg.replace(/(?:%[0-9A-Fa-f]{2})+/g, (m) => {
            try { return decodeURIComponent(m); } catch { return m; }
          });
        }
      })
      .join('/');
  }

  function computeParentDirPath(cleanPath) {
    const p = String(cleanPath || '').trim();
    if (!p) return '';
    if (p === '/') return '/';
    if (/^[A-Za-z]:[\\/]?$/.test(p)) return p.length === 2 ? `${p}/` : p;
    const lastSep = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
    if (lastSep < 0) return '';
    if (lastSep === 0) return '/';
    if (lastSep === 2 && /^[A-Za-z]:/.test(p)) return p.slice(0, 3);
    return p.slice(0, lastSep);
  }

  function formatShortToastPath(fullPath, maxLen = 46) {
    const s = String(fullPath || '').trim();
    if (s.length <= maxLen) return s;
    const parts = s.split(/[\\/]/).filter(Boolean);
    const tail = parts.slice(-2).join('/');
    if (tail && tail.length + 4 <= maxLen) return `…/${tail}`;
    return `…${s.slice(-(maxLen - 1))}`;
  }

  function parseLocalFileReference(rawRef, el = null, opts = {}) {
    const trimmed = String(rawRef || '').trim();
    if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
    if (FILE_CTX_SENTINEL_URIS.has(trimmed.toLowerCase())) return null;

    const fromExplicitAttr = Boolean(opts && opts.fromExplicitAttr);
    const isFileScheme = /^file:\/\//i.test(trimmed);
    if (!isFileScheme) {
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return null;
      if (trimmed === '/' || /^\/c\/[0-9a-fA-F-]{8,}/i.test(trimmed) || /^\/(?:customizations|settings)(?:\/|$)/i.test(trimmed)) {
        return null;
      }
      const looksLikeLocalFsPath =
        /^\/(?:Users|Applications|Library|Volumes|System|opt|etc|var|tmp|home|root|mnt|srv|private)\//.test(trimmed) ||
        /^~\//.test(trimmed) ||
        /^[A-Za-z]:[\\/]/.test(trimmed) ||
        (fromExplicitAttr && ((trimmed.startsWith('/') && !trimmed.startsWith('//')) || /^[A-Za-z]:[\\/]/.test(trimmed)));
      if (!looksLikeLocalFsPath) return null;
    }

    const hashIdx = trimmed.indexOf('#');
    const beforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
    const rawHash = hashIdx >= 0 ? trimmed.slice(hashIdx + 1).trim() : '';

    let body = beforeHash;
    if (isFileScheme) {
      body = body.replace(/^file:\/\/(?:localhost)?/i, '');
      const qIdx = body.indexOf('?');
      if (qIdx >= 0) body = body.slice(0, qIdx);
      if (/^\/[A-Za-z]:[/\\]/.test(body)) body = body.slice(1);
    }

    if (!body || FILE_CTX_SENTINEL_URIS.has(body.toLowerCase())) return null;
    const decodedPath = safeDecodeUriPath(body);
    if (!decodedPath || decodedPath === '/quote') return null;

    const isRootOnly = decodedPath === '/' || /^[A-Za-z]:[\\/]$/.test(decodedPath);
    const hasTrailingSlash = !isRootOnly && /[\\/]$/.test(decodedPath);
    const cleanPath = isRootOnly ? decodedPath : decodedPath.replace(/[\\/]+$/, '');
    if (!cleanPath) return null;

    let lineSuffix = '';
    if (rawHash) {
      const lm = rawHash.match(/^L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i);
      if (lm) {
        lineSuffix = lm[2] ? `${lm[1]}-${lm[2]}` : lm[1];
      }
    }
    if (!lineSuffix && el && typeof el.getAttribute === 'function') {
      const attrLine = String(el.getAttribute('data-line') || el.getAttribute('data-file-line') || '').trim();
      if (/^\d+(?:-\d+)?$/.test(attrLine)) {
        lineSuffix = attrLine;
      }
    }

    const dirAttr = el && typeof el.getAttribute === 'function'
      ? (el.getAttribute('data-is-dir') === 'true' || el.getAttribute('data-kind') === 'directory' || el.getAttribute('data-type') === 'directory')
      : false;
    const isKnownDir = Boolean(hasTrailingSlash || dirAttr || isRootOnly);
    const folderPath = isKnownDir ? cleanPath : computeParentDirPath(cleanPath);
    const pathWithLine = lineSuffix ? `${cleanPath}:${lineSuffix}` : '';
    const baseParts = cleanPath.split(/[\\/]/).filter(Boolean);
    const displayName = baseParts.length ? baseParts[baseParts.length - 1] : cleanPath;

    return {
      rawRef: trimmed,
      path: cleanPath,
      folderPath: folderPath || cleanPath,
      lineSuffix,
      pathWithLine,
      displayName,
      isKnownDir
    };
  }

  function extractChatLocalFileTarget(target) {
    const el = (target && target.nodeType === 1) ? target : target?.parentElement;
    if (!el || typeof el.closest !== 'function') return null;
    if (el.closest(FILE_CTX_EXCLUDE_SEL)) return null;
    if (!el.closest(FILE_CTX_CHAT_ROOT_SEL)) return null;

    const candidate = el.closest('a[href], [data-uri], [data-file-path], [data-path]');
    if (!candidate || candidate.closest(FILE_CTX_EXCLUDE_SEL)) return null;

    if (String(candidate.tagName || '').toUpperCase() === 'A') {
      const href = String(candidate.getAttribute('href') || '').trim();
      const parsedHref = parseLocalFileReference(href, candidate, { fromExplicitAttr: false });
      if (parsedHref) return { element: candidate, ...parsedHref };
      return null;
    }

    const attrCandidates = [
      ['data-uri', false],
      ['data-file-path', true],
      ['data-path', true]
    ];
    for (const [attrName, fromExplicit] of attrCandidates) {
      const rawVal = String(candidate.getAttribute(attrName) || '').trim();
      if (!rawVal) continue;
      const parsed = parseLocalFileReference(rawVal, candidate, { fromExplicitAttr: fromExplicit });
      if (parsed) return { element: candidate, ...parsed };
    }
    return null;
  }

  function notifyEnhancerToast(text, options = {}) {
    const bar = document.getElementById(QUICK_BAR_ID);
    const qToast = bar && !bar.hidden ? bar.querySelector('.ag-qcap-toast') : null;
    if (qToast) {
      showQuickToast(text, options);
      return;
    }
    if (!document.body) return;
    ensureDocStyle();
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    let el = document.getElementById(FILE_CTX_TOAST_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = FILE_CTX_TOAST_ID;
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    const opts = (options && typeof options === 'object') ? options : {};
    const isError = Boolean(opts.isError);
    const durationMs = Number.isFinite(Number(opts.durationMs)) && Number(opts.durationMs) > 0
      ? Math.max(1000, Number(opts.durationMs))
      : (isError ? 5000 : 2600);
    el.setAttribute('data-ag-theme', theme);
    el.setAttribute('data-tone', isError ? 'error' : 'info');
    el.textContent = text;
    el.hidden = false;
    if (fileCtxToastTimer) {
      clearTimeout(fileCtxToastTimer);
      fileCtxToastTimer = null;
    }
    fileCtxToastTimer = setTimeout(() => {
      fileCtxToastTimer = null;
      const node = document.getElementById(FILE_CTX_TOAST_ID);
      if (node) node.hidden = true;
    }, durationMs);
  }

  async function probeLocalPathStat(localPath) {
    const clean = String(localPath || '').trim();
    if (!clean) return null;
    const cached = fileCtxMenuState.statCache.get(clean);
    if (cached && (Date.now() - cached.at) < 8000) {
      return cached;
    }
    const live = window.__AGContextMeterLive;
    if (!live?.port || !live?.token) return null;
    const res = await postToLiveHost('/stat-local-path', { path: clean });
    if (!res || !res.ok) return null;
    const entry = {
      exists: Boolean(res.exists),
      isDirectory: Boolean(res.isDirectory),
      isFile: Boolean(res.isFile),
      at: Date.now()
    };
    if (fileCtxMenuState.statCache.size >= 200) {
      const oldestKey = fileCtxMenuState.statCache.keys().next().value;
      if (oldestKey) fileCtxMenuState.statCache.delete(oldestKey);
    }
    fileCtxMenuState.statCache.set(clean, entry);
    return entry;
  }

  async function copyLocalFileToClipboard(localPath, opts = {}) {
    const clean = String(localPath || '').trim();
    if (!clean) return { ok: false, error: '无效的本地路径' };
    const dryRun = Boolean(opts && opts.dryRun);
    const res = await postToLiveHost('/copy-local-file', { path: clean, dryRun });
    if (res && res.ok) {
      if (!dryRun) {
        const shortName = formatShortToastPath(clean);
        notifyEnhancerToast(tr(`已复制文件：${shortName}`, `Copied file: ${shortName}`));
      }
      return res;
    }
    const errText = res?.error || tr('本地桥接服务未连接', 'Local bridge offline');
    if (!dryRun) {
      notifyEnhancerToast(
        tr(`无法复制文件：${errText}`, `Failed to copy file: ${errText}`),
        { isError: true }
      );
    }
    return res || { ok: false, error: errText };
  }

  async function openLocalPathWithDefaultApp(localPath, opts = {}) {
    const clean = String(localPath || '').trim();
    if (!clean) return { ok: false, error: '无效的本地路径' };
    const dryRun = Boolean(opts && opts.dryRun);
    const res = await postToLiveHost('/open-local-file', { path: clean, dryRun });
    if (res && res.ok) {
      if (!dryRun) {
        const shortName = formatShortToastPath(clean);
        notifyEnhancerToast(tr(`已用系统默认软件打开：${shortName}`, `Opened with default app: ${shortName}`));
      }
      return res;
    }
    const errText = res?.error || tr('本地桥接服务未连接', 'Local bridge offline');
    if (!dryRun) {
      notifyEnhancerToast(
        tr(`无法打开文件：${errText}`, `Failed to open: ${errText}`),
        { isError: true }
      );
    }
    return res || { ok: false, error: errText };
  }

  async function revealLocalPathInFinder(localPath, opts = {}) {
    const clean = String(localPath || '').trim();
    if (!clean) return { ok: false, error: '无效的本地路径' };
    const dryRun = Boolean(opts && opts.dryRun);
    const res = await postToLiveHost('/reveal-local-path', { path: clean, dryRun });
    if (res && res.ok) {
      if (!dryRun) {
        notifyEnhancerToast(tr('已在 Finder 中显示', 'Revealed in Finder'));
      }
      return res;
    }
    const errText = res?.error || tr('本地桥接服务未连接', 'Local bridge offline');
    if (!dryRun) {
      notifyEnhancerToast(
        tr(`无法在 Finder 中显示：${errText}`, `Failed to reveal: ${errText}`),
        { isError: true }
      );
    }
    return res || { ok: false, error: errText };
  }

  function resolveFolderCopyPathForInfo(info) {
    if (!info) return '';
    if (info.isKnownDir || info.statIsDir) return info.path;
    const cached = fileCtxMenuState.statCache.get(info.path);
    if (cached?.exists && cached.isDirectory) return info.path;
    return info.folderPath || computeParentDirPath(info.path) || info.path;
  }

  async function handleFileContextMenuAction(actionId, info) {
    if (!info) return false;
    closeFileContextMenu();
    if (actionId === 'copy-path') {
      const ok = await copyToClipboard(info.path);
      if (ok) {
        notifyEnhancerToast(tr(`已复制路径：${formatShortToastPath(info.path)}`, `Copied path: ${formatShortToastPath(info.path)}`));
      } else {
        notifyEnhancerToast(tr('复制失败，请检查剪贴板权限', 'Copy failed, check clipboard permission'), { isError: true });
      }
      return ok;
    }
    if (actionId === 'copy-folder') {
      if (!info.isKnownDir && !info.statResolved && fileCtxMenuState.pendingStatPromise) {
        try {
          await Promise.race([
            fileCtxMenuState.pendingStatPromise,
            new Promise((r) => setTimeout(r, 120))
          ]);
        } catch {}
      }
      const folderPath = resolveFolderCopyPathForInfo(info);
      const ok = await copyToClipboard(folderPath);
      if (ok) {
        notifyEnhancerToast(tr(`已复制所在文件夹：${formatShortToastPath(folderPath)}`, `Copied folder: ${formatShortToastPath(folderPath)}`));
      } else {
        notifyEnhancerToast(tr('复制失败，请检查剪贴板权限', 'Copy failed, check clipboard permission'), { isError: true });
      }
      return ok;
    }
    if (actionId === 'copy-line-path') {
      if (!info.pathWithLine) return false;
      const ok = await copyToClipboard(info.pathWithLine);
      if (ok) {
        notifyEnhancerToast(tr(`已复制含行号路径：${formatShortToastPath(info.pathWithLine)}`, `Copied path with line: ${formatShortToastPath(info.pathWithLine)}`));
      } else {
        notifyEnhancerToast(tr('复制失败，请检查剪贴板权限', 'Copy failed, check clipboard permission'), { isError: true });
      }
      return ok;
    }
    if (actionId === 'copy-file') {
      const res = await copyLocalFileToClipboard(info.path);
      return Boolean(res && res.ok);
    }
    if (actionId === 'open-default') {
      const res = await openLocalPathWithDefaultApp(info.path);
      return Boolean(res && res.ok);
    }
    if (actionId === 'reveal-finder') {
      const res = await revealLocalPathInFinder(info.path);
      return Boolean(res && res.ok);
    }
    return false;
  }

  function positionFileContextMenu(menu, clientX, clientY) {
    if (!menu) return;
    const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 800;
    const margin = 10;
    const rect = typeof menu.getBoundingClientRect === 'function' ? menu.getBoundingClientRect() : null;
    const menuW = Math.max(180, Math.round((rect && rect.width > 40 ? rect.width : 0) || menu.offsetWidth || 240));
    const menuH = Math.max(84, Math.round((rect && rect.height > 40 ? rect.height : 0) || menu.offsetHeight || 168));
    const x = Number.isFinite(Number(clientX)) ? Number(clientX) : 20;
    const y = Number.isFinite(Number(clientY)) ? Number(clientY) : 20;

    let left = x + 4;
    if (left + menuW > vw - margin) {
      left = x - menuW - 4 >= margin ? x - menuW - 4 : Math.max(margin, vw - menuW - margin);
    }
    left = Math.max(margin, Math.min(vw - menuW - margin, left));

    let top = y + 4;
    if (top + menuH > vh - margin) {
      top = y - menuH - 4 >= margin ? y - menuH - 4 : Math.max(margin, vh - menuH - margin);
    }
    top = Math.max(margin, Math.min(vh - menuH - margin, top));

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function renderFileContextMenuContent(menu, info) {
    if (!menu || !info) return;
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    menu.setAttribute('data-ag-theme', theme);
    menu.textContent = '';

    const hdr = document.createElement('div');
    hdr.className = 'ag-fctx-header';
    const nameEl = document.createElement('div');
    nameEl.className = 'ag-fctx-name';
    nameEl.textContent = info.displayName || info.path;
    nameEl.title = info.path;
    const pathPreviewEl = document.createElement('div');
    pathPreviewEl.className = 'ag-fctx-path-preview';
    pathPreviewEl.textContent = info.pathWithLine || info.path;
    pathPreviewEl.title = info.pathWithLine || info.path;
    hdr.appendChild(nameEl);
    hdr.appendChild(pathPreviewEl);
    menu.appendChild(hdr);

    const listEl = document.createElement('div');
    listEl.className = 'ag-fctx-list';

    const canReveal = Boolean(window.__AGContextMeterLive?.port && window.__AGContextMeterLive?.token);
    const isMac = typeof navigator === 'undefined' || !/win|linux/i.test(String(navigator.platform || navigator.userAgent || ''));
    const appendMenuButton = (item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-fctx-item';
      btn.setAttribute('role', 'menuitem');
      btn.setAttribute('data-fctx-action', item.id);
      btn.title = item.title || item.label;

      const left = document.createElement('span');
      left.className = 'ag-fctx-item-left';
      const icon = document.createElement('span');
      icon.className = 'ag-fctx-icon';
      icon.innerHTML = item.icon;
      const lbl = document.createElement('span');
      lbl.className = 'ag-fctx-item-label';
      lbl.textContent = item.label;
      left.appendChild(icon);
      left.appendChild(lbl);
      btn.appendChild(left);

      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 'ag-fctx-hint';
        hint.textContent = item.hint;
        btn.appendChild(hint);
      }
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void handleFileContextMenuAction(item.id, info);
      });
      listEl.appendChild(btn);
    };

    // 第一组：打开与定位（在 Finder 中显示 → 用系统默认软件打开）
    if (canReveal) {
      appendMenuButton({
        id: 'reveal-finder',
        icon: FILE_CTX_ICONS.revealFinder,
        label: isMac
          ? tr('在 Finder 中显示', 'Reveal in Finder')
          : tr('在文件管理器中显示', 'Reveal in File Manager'),
        hint: '',
        title: info.path
      });
      appendMenuButton({
        id: 'open-default',
        icon: FILE_CTX_ICONS.openDefault,
        label: tr('用系统默认软件打开', 'Open with Default App'),
        hint: '',
        title: info.path
      });
      const sep = document.createElement('div');
      sep.className = 'ag-fctx-sep';
      sep.setAttribute('role', 'separator');
      listEl.appendChild(sep);
    }

    // 第二组：复制（复制文件 → 复制文件路径，带行号时附复制含行号路径）
    const copyItems = [];
    if (canReveal) {
      copyItems.push({
        id: 'copy-file',
        icon: FILE_CTX_ICONS.copyFile,
        label: tr('复制文件', 'Copy File'),
        hint: '',
        title: info.path
      });
    }
    copyItems.push({
      id: 'copy-path',
      icon: FILE_CTX_ICONS.copyPath,
      label: tr('复制文件路径', 'Copy File Path'),
      hint: '',
      title: info.path
    });
    if (info.pathWithLine) {
      copyItems.push({
        id: 'copy-line-path',
        icon: FILE_CTX_ICONS.copyLine,
        label: tr('复制含行号路径', 'Copy Path with Line'),
        hint: `:${info.lineSuffix}`,
        title: info.pathWithLine
      });
    }
    for (const item of copyItems) appendMenuButton(item);

    menu.appendChild(listEl);
  }

  function closeFileContextMenu(opts = {}) {
    const wasOpen = fileCtxMenuState.open;
    const prevOpener = fileCtxMenuState.openerEl;
    fileCtxMenuState.open = false;
    fileCtxMenuState.info = null;
    fileCtxMenuState.openerEl = null;
    fileCtxMenuState.pendingStatPromise = null;
    const menu = document.getElementById(FILE_CTX_MENU_ID);
    if (menu) {
      menu.hidden = true;
    }
    if (wasOpen && opts?.restoreFocus && prevOpener && typeof prevOpener.focus === 'function') {
      try { prevOpener.focus(); } catch {}
    }
  }

  function openFileContextMenu(info, clientX, clientY) {
    if (disposed || !info || !document.body) return null;
    ensureDocStyle();
    let menu = document.getElementById(FILE_CTX_MENU_ID);
    if (!menu) {
      menu = document.createElement('div');
      menu.id = FILE_CTX_MENU_ID;
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', tr('文件路径操作菜单', 'File Path Actions'));
      menu.addEventListener('mousedown', (e) => e.stopPropagation());
      menu.addEventListener('click', (e) => e.stopPropagation());
      menu.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      document.body.appendChild(menu);
    } else {
      menu.setAttribute('aria-label', tr('文件路径操作菜单', 'File Path Actions'));
    }

    const menuInfo = { ...info, statIsDir: false, statResolved: Boolean(info.isKnownDir) };
    fileCtxMenuState.open = true;
    fileCtxMenuState.clientX = Number(clientX) || 0;
    fileCtxMenuState.clientY = Number(clientY) || 0;
    fileCtxMenuState.info = menuInfo;
    fileCtxMenuState.openerEl = info.element || null;

    renderFileContextMenuContent(menu, menuInfo);
    menu.hidden = false;
    positionFileContextMenu(menu, fileCtxMenuState.clientX, fileCtxMenuState.clientY);

    if (!menuInfo.isKnownDir && window.__AGContextMeterLive?.port && window.__AGContextMeterLive?.token) {
      const p = probeLocalPathStat(menuInfo.path).then((st) => {
        if (st && st.exists) {
          menuInfo.statIsDir = Boolean(st.isDirectory);
          menuInfo.statResolved = true;
          if (menuInfo.statIsDir) {
            menuInfo.folderPath = menuInfo.path;
            if (fileCtxMenuState.open && fileCtxMenuState.info === menuInfo) {
              const folderBtn = menu.querySelector('[data-fctx-action="copy-folder"]');
              if (folderBtn) folderBtn.title = menuInfo.path;
            }
          }
        }
        return st;
      }).catch(() => null);
      fileCtxMenuState.pendingStatPromise = p;
    }

    return menu;
  }

  function onDocContextMenu(e) {
    if (disposed) return;
    if (typeof handleSidebarFoldersContextMenu === 'function' && handleSidebarFoldersContextMenu(e)) {
      return;
    }
    if (typeof handleSidebarProjectGroupsContextMenu === 'function' && handleSidebarProjectGroupsContextMenu(e)) {
      return;
    }
    const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    const menu = document.getElementById(FILE_CTX_MENU_ID);
    if (menu && !menu.hidden && target && menu.contains(target)) {
      e.preventDefault();
      return;
    }
    const info = extractChatLocalFileTarget(target);
    if (!info) {
      if (fileCtxMenuState.open) closeFileContextMenu();
      if ((folderMenuState.open || folderPickerState.open) && !(target?.closest?.('#ag-sidebar-folders-section, #ag-folder-action-menu, #ag-folder-picker-popover'))) {
        closeSidebarFolderPopovers(true);
      }
      return;
    }
    if (folderMenuState.open || folderPickerState.open) {
      closeSidebarFolderPopovers(true);
    }
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') {
      e.stopImmediatePropagation();
    }
    openFileContextMenu(info, e.clientX, e.clientY);
  }

  function onDocMouseDownForFileMenu(e) {
    if (!fileCtxMenuState.open) return;
    const menu = document.getElementById(FILE_CTX_MENU_ID);
    const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (menu && ((target && menu.contains(target)) || path.includes(menu))) {
      return;
    }
    closeFileContextMenu();
  }

  function onDocScrollForFileMenu(e) {
    hideTurnFooterTooltip();
    if (!fileCtxMenuState.open) return;
    const menu = document.getElementById(FILE_CTX_MENU_ID);
    const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    if (menu && target && menu.contains(target)) return;
    closeFileContextMenu();
  }

  function getOrderedSidebarConversationRows() {
    return Array.from(document.querySelectorAll('[data-testid="conversation-row-sidebar"]'))
      .filter((row) => Boolean(extractSidebarRowId(row)));
  }

  function isSidebarRowActive(row, currentId = getSessionIdFromLocation() || '') {
    if (!row) return false;
    const id = extractSidebarRowId(row);
    const cls = String(row.className || '');
    return Boolean(
      (currentId && id === currentId) ||
      row.getAttribute('data-selected') === 'true' ||
      row.getAttribute('aria-current') === 'true' ||
      row.getAttribute('data-active') === 'true' ||
      /\bbg-accent\b|\bbg-secondary\b/.test(cls)
    );
  }

  function getSidebarRowDisplayTitle(row) {
    if (!row) return '';
    const span = row.querySelector('span.truncate');
    const id = extractSidebarRowId(row);
    return (span?.textContent || row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim() || id.slice(0, 8);
  }

  function getOrderedSidebarNavEntries() {
    const entries = [];
    const seenIds = new Set();
    if (featureFlags.showSidebarFolders !== false && typeof document !== 'undefined') {
      const sec = document.getElementById(SIDEBAR_FOLDERS_SECTION_ID);
      if (sec) {
        const folderRows = sec.querySelectorAll?.('.ag-sf-conv-row') || [];
        for (const el of folderRows) {
          const cid = String(el?.getAttribute?.('data-cid') || '').trim();
          if (!cid || seenIds.has(cid)) continue;
          seenIds.add(cid);
          const titleEl = el.querySelector?.('.ag-sf-ctitle');
          const title = String(titleEl?.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim() || cid.slice(0, 8);
          entries.push({ kind: 'folder', id: cid, el, title });
        }
      }
    }
    if (featureFlags.showProjectGroups === true && !sidebarProjectGroupsState?.nativeFallbackView && typeof document !== 'undefined') {
      const pgSec = document.getElementById(SIDEBAR_PGRP_SECTION_ID);
      if (pgSec) {
        const pgRows = pgSec.querySelectorAll?.('.ag-pg-crow') || [];
        for (const el of pgRows) {
          const cid = String(el?.getAttribute?.('data-cid') || '').trim();
          if (!cid || seenIds.has(cid)) continue;
          seenIds.add(cid);
          const titleEl = el.querySelector?.('.ag-sf-ctitle');
          const title = String(titleEl?.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim() || cid.slice(0, 8);
          entries.push({ kind: 'project-group', id: cid, el, title });
        }
        return entries;
      }
    }
    for (const row of getOrderedSidebarConversationRows()) {
      const cid = extractSidebarRowId(row);
      if (!cid || seenIds.has(cid)) continue;
      seenIds.add(cid);
      entries.push({ kind: 'native', id: cid, el: row, title: getSidebarRowDisplayTitle(row) });
    }
    return entries;
  }

  function isSidebarNavEntryActive(entry, currentId = getSessionIdFromLocation() || '') {
    if (!entry) return false;
    if (entry.kind === 'native') return isSidebarRowActive(entry.el, currentId);
    return Boolean((currentId && entry.id === currentId) || entry.el?.getAttribute?.('data-active') === 'true');
  }

  function syncSidebarShortcutBadges() {
    if (disposed || typeof document === 'undefined') return 0;
    ensureDocStyle();
    const entries = getOrderedSidebarNavEntries();
    const assignedEls = new Set();
    let idx = 0;
    for (const entry of entries) {
      if (idx >= 9) break;
      const label = `⌘${idx + 1}`;
      if (entry.el.getAttribute('data-ag-shortcut') !== label) {
        entry.el.setAttribute('data-ag-shortcut', label);
      }
      assignedEls.add(entry.el);
      idx += 1;
    }
    const existingBadges = document.querySelectorAll?.('[data-ag-shortcut]') || [];
    for (const el of existingBadges) {
      if (!assignedEls.has(el)) {
        el.removeAttribute('data-ag-shortcut');
      }
    }
    return idx;
  }

  function switchSidebarConversationByIndex(targetIndex) {
    const entries = getOrderedSidebarNavEntries();
    if (!entries.length) {
      return { ok: false, reason: 'empty' };
    }
    if (targetIndex < 0 || targetIndex >= entries.length) {
      showQuickToast(tr(`当前仅有 ${entries.length} 个对话`, `Only ${entries.length} conversation(s)`));
      return { ok: false, reason: 'out-of-range', total: entries.length };
    }
    const entry = entries[targetIndex];
    const id = entry.id;
    const title = String(entry.title || '').slice(0, 36);
    const activeNow = resolveEffectiveSidebarActiveCid();
    if (isSidebarNavEntryActive(entry, activeNow)) {
      showQuickToast(tr(`已在对话 #${targetIndex + 1}：${title}`, `Already in #${targetIndex + 1}: ${title}`));
      return { ok: true, alreadyActive: true, index: targetIndex, id, title };
    }
    applySidebarFolderActiveImmediate(id, { scrollIntoView: entry.kind === 'folder' });
    if (entry.kind === 'folder') {
      void switchToConversationInternal(id, { fastSwitch: true, avoidExpandNative: true }).finally(() => {
        if (!disposed && featureFlags.showSidebarFolders !== false && typeof syncSidebarFoldersUi === 'function') {
          syncSidebarFoldersUi();
          syncSidebarShortcutBadges();
        }
      });
    } else {
      const clickTarget = entry.el.querySelector('a[href]') || entry.el;
      clickTarget.click();
    }
    showQuickToast(tr(`已切换至 #${targetIndex + 1}：${title}`, `Switched to #${targetIndex + 1}: ${title}`));
    return { ok: true, alreadyActive: false, index: targetIndex, id, title };
  }

  function cycleSidebarConversation(delta) {
    const entries = getOrderedSidebarNavEntries();
    if (!entries.length) {
      return { ok: false, reason: 'empty' };
    }
    if (entries.length === 1) {
      return switchSidebarConversationByIndex(0);
    }
    const currentId = resolveEffectiveSidebarActiveCid();
    const curIdx = entries.findIndex((entry) => isSidebarNavEntryActive(entry, currentId));
    const step = delta < 0 ? -1 : 1;
    const nextIdx = curIdx >= 0
      ? (curIdx + step + entries.length) % entries.length
      : (step > 0 ? 0 : entries.length - 1);
    return switchSidebarConversationByIndex(nextIdx);
  }

  function syncCmdModifierState(active) {
    if (active) {
      syncSidebarShortcutBadges();
      document.documentElement.setAttribute('data-ag-cmd-down', '1');
    } else {
      document.documentElement.removeAttribute('data-ag-cmd-down');
    }
  }

  // ==================== 全局事件与定时巡检 ====================

  function onDocClick(e) {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (fileCtxMenuState.open) {
      const fMenu = document.getElementById(FILE_CTX_MENU_ID);
      const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
      if (!fMenu || (!(target && fMenu.contains(target)) && !path.includes(fMenu))) {
        closeFileContextMenu();
      }
    }
    if (typeof handleSidebarFoldersDocClick === 'function') {
      handleSidebarFoldersDocClick(e, path);
    }
    const pgrpMenu = document.getElementById(SIDEBAR_PGRP_MENU_ID);
    if (pgrpMenu) {
      const clickTarget = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
      if (!(clickTarget && pgrpMenu.contains(clickTarget)) && !path.includes(pgrpMenu) && !clickTarget?.closest?.('[data-pg-act="grp-menu"], [data-pg-act="proj-move"]')) {
        closeSidebarProjectGroupPopovers(true);
      }
    }
    const clickTargetEl = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    if (clickTargetEl?.closest?.('[data-testid="model-selector-trigger"]') && !(typeof getSessionIdFromLocation === 'function' ? getSessionIdFromLocation() : '')) {
      newChatAutoApplyState.userManualPick = true;
      newChatAutoApplyState.settled = true;
    }
    const nativeConvRow = clickTargetEl?.closest?.('[data-testid="conversation-row-sidebar"]');
    if (nativeConvRow && !clickTargetEl?.closest?.('button')) {
      const clickedCid = extractSidebarRowId(nativeConvRow);
      if (clickedCid) applySidebarFolderActiveImmediate(clickedCid);
    } else if (clickTargetEl?.closest?.('[data-testid="new-conversation-button"]')) {
      applySidebarFolderActiveImmediate('');
      newChatAutoApplyState.settled = false;
      newChatAutoApplyState.userManualPick = false;
      newChatAutoApplyState.startedAt = Date.now();
    }
    const toggleBtn = clickTargetEl?.closest?.('button[aria-expanded]');
    if (toggleBtn && featureFlags.showSidebarFolders !== false && typeof syncSidebarFoldersUi === 'function') {
      const sec = document.getElementById(SIDEBAR_FOLDERS_SECTION_ID);
      const sidebarRoot = sec?.parentElement;
      if (sidebarRoot && sidebarRoot.contains(toggleBtn) && !sec.contains(toggleBtn)) {
        setTimeout(() => {
          if (!disposed && featureFlags.showSidebarFolders !== false) {
            syncSidebarFoldersUi();
            syncSidebarShortcutBadges();
          }
        }, 35);
      }
    }
    if (!popoverOpen && !remotePopoverOpen) return;
    const { sr } = getMeterHostAndShadow();
    if (!sr) return;
    if (popoverOpen) {
      const btn = sr.getElementById(QUOTA_BADGE_ID);
      const pop = sr.getElementById(QUOTA_POPOVER_ID);
      if (!(btn && path.includes(btn)) && !(pop && path.includes(pop))) {
        toggleQuotaPopover(false);
      }
    }
    if (remotePopoverOpen) {
      const rBtn = sr.getElementById(REMOTE_BADGE_ID);
      const rPop = sr.getElementById(REMOTE_POPOVER_ID);
      if (!(rBtn && path.includes(rBtn)) && !(rPop && path.includes(rPop))) {
        toggleRemotePopover(false);
      }
    }
  }

  function onWindowClickCapture(e) {
    if (e.isTrusted && !e.metaKey && !e.ctrlKey && !e.altKey && e.button === 0) {
      if (e.target?.closest?.('[data-testid="input-send-button"], [aria-label="Send"], [aria-label="发送"]')) {
        lastUserSubmitAt = Date.now();
        clearPromptOptUndoState();
        hideNextStepGhost();
        syncPromptOptimizerUI();
      }
      const thinkTrigger = e.target?.closest?.('[data-testid="thinking-collapsible-trigger"]');
      if (thinkTrigger) {
        const key = getThinkingTriggerKey(thinkTrigger);
        if (key) {
          const curExpanded = thinkTrigger.getAttribute('aria-expanded') === 'true';
          if (curExpanded) {
            userCollapsedThinkingKeys.add(key);
            keepExpandedThinkingKeys.delete(key);
          } else {
            userCollapsedThinkingKeys.delete(key);
            keepExpandedThinkingKeys.add(key);
          }
        }
      }
    }
    if (!(e.metaKey || e.ctrlKey) || e.button !== 0 || e.altKey) return;
    const url = extractExternalUrlFromTarget(e.target);
    if (!url) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') {
      e.stopImmediatePropagation();
    }
    void openExternalUrlInSystemBrowser(url);
  }

  function onDocKeydown(e) {
    syncCmdModifierState(Boolean(e.metaKey || e.ctrlKey));
    if (typeof handleSidebarFoldersKeydown === 'function' && handleSidebarFoldersKeydown(e)) {
      return;
    }
    if (e.key === 'Escape') {
      const pgrpMenu = document.getElementById(SIDEBAR_PGRP_MENU_ID);
      const pgrpModal = document.getElementById(SIDEBAR_PGRP_MODAL_ID);
      if (pgrpMenu || pgrpModal) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        closeSidebarProjectGroupPopovers(!pgrpModal);
        return;
      }
    }
    if (fileCtxMenuState.open) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        closeFileContextMenu({ restoreFocus: true });
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const menu = document.getElementById(FILE_CTX_MENU_ID);
        const items = menu ? Array.from(menu.querySelectorAll('.ag-fctx-item')) : [];
        if (items.length) {
          e.preventDefault();
          e.stopPropagation();
          const curIdx = items.indexOf(document.activeElement);
          let nextIdx = 0;
          if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = items.length - 1;
          else if (e.key === 'ArrowDown') nextIdx = curIdx >= 0 ? (curIdx + 1) % items.length : 0;
          else nextIdx = curIdx >= 0 ? (curIdx - 1 + items.length) % items.length : items.length - 1;
          try { items[nextIdx]?.focus?.(); } catch {}
          return;
        }
      }
    }
    if (e.key === 'Escape' && (popoverOpen || remotePopoverOpen || document.getElementById(TRANSCRIPT_SEARCH_MODAL_ID) || document.getElementById(INLINE_EDIT_BOX_ID))) {
      const hasSearchModal = Boolean(document.getElementById(TRANSCRIPT_SEARCH_MODAL_ID));
      const hasInlineBox = Boolean(document.getElementById(INLINE_EDIT_BOX_ID));
      if (hasSearchModal) {
        e.preventDefault();
        e.stopPropagation();
        closeTranscriptSearchModal();
      } else if (hasInlineBox && !inlineEditSubmitting) {
        e.preventDefault();
        e.stopPropagation();
        closeInlineEditBox();
      }
      if (popoverOpen) toggleQuotaPopover(false);
      if (remotePopoverOpen) toggleRemotePopover(false);
      return;
    }
    if (disposed || e.isComposing || isComposerComposing) return;
    if (transcriptSearchEnabled && (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey &&
        (e.key === 'f' || e.key === 'F' || e.code === 'KeyF')) {
      const targetEl = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
      if (!targetEl?.closest?.('[data-testid="fast-pick-viewport"]')) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        if (document.getElementById(TRANSCRIPT_SEARCH_MODAL_ID)) closeTranscriptSearchModal();
        else openTranscriptSearchModal();
        return;
      }
    }
    const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    const inShortcutSafeField = Boolean(
      target?.closest?.(`[data-testid="conversation-row-sidebar"] input, [data-testid="conversation-row-sidebar"] textarea, #ag-inline-file-textarea, #${TRANSCRIPT_SEARCH_MODAL_ID} input, #${INLINE_EDIT_BOX_ID} textarea, #${SIDEBAR_FOLDER_MODAL_ID} input, #${SIDEBAR_FOLDER_MODAL_ID} textarea, #${SIDEBAR_PGRP_MODAL_ID} input, #${SIDEBAR_PGRP_MODAL_ID} textarea`)
    );
    if (!inShortcutSafeField) {
      if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const codeMatch = /^Digit([1-9])$/.exec(String(e.code || ''));
        const digit = /^[1-9]$/.test(String(e.key || ''))
          ? Number(e.key)
          : (codeMatch ? Number(codeMatch[1]) : 0);
        if (digit >= 1 && digit <= 9) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          switchSidebarConversationByIndex(digit - 1);
          return;
        }
      }
      if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey) {
        if (e.key === '[' || e.key === '{' || e.code === 'BracketLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          cycleSidebarConversation(-1);
          return;
        }
        if (e.key === ']' || e.key === '}' || e.code === 'BracketRight') {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          cycleSidebarConversation(1);
          return;
        }
      }
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        cycleSidebarConversation(e.shiftKey ? -1 : 1);
        return;
      }
    }
    const ed = getComposerEditor();
    if (!ed || !target || !ed.contains(target)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !isComposerEmpty(ed) && ed.getAttribute('aria-expanded') !== 'true') {
      lastUserSubmitAt = Date.now();
      clearPromptOptUndoState();
      hideNextStepGhost();
      syncPromptOptimizerUI();
      return;
    }
    if (!nextStepState.visible || isAssistantBusy() || !isComposerEmpty(ed) || ed.getAttribute('aria-expanded') === 'true') return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;

    if (e.key === 'Tab' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      void acceptNextStepSuggestion();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (nextStepState.candidates.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        cycleNextStepSuggestion(e.key === 'ArrowDown' ? 1 : -1);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      nextStepState.dismissedSig = nextStepState.replySig;
      hideNextStepGhost();
    }
  }

  function onDocCompositionStart(e) {
    const ed = getComposerEditor();
    const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    if (!ed || !target || !ed.contains(target)) return;
    isComposerComposing = true;
    hideNextStepGhost();
  }

  function onDocCompositionEnd(e) {
    const ed = getComposerEditor();
    const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    if (!ed || !target || !ed.contains(target)) return;
    isComposerComposing = false;
    setTimeout(() => {
      if (!disposed) ensureNextStepGhost();
    }, 0);
  }

  function onDocInput(e) {
    if (disposed) return;
    const ed = getComposerEditor();
    const target = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    if (!ed || !target || !ed.contains(target)) return;
    syncPromptOptimizerUI();
    if (isComposerComposing || !isComposerEmpty(ed)) {
      hideNextStepGhost();
    } else {
      setTimeout(() => {
        if (!disposed) ensureNextStepGhost();
      }, 0);
    }
  }

  function onDocKeyup(e) {
    syncCmdModifierState(Boolean(e.metaKey || e.ctrlKey));
  }

  function onWindowBlur() {
    syncCmdModifierState(false);
    closeFileContextMenu();
    hideTurnFooterTooltip();
    if (typeof closeSidebarFolderPopovers === 'function') closeSidebarFolderPopovers();
  }

  function onWindowResize() {
    positionChatNavFloat(document.getElementById(CHAT_NAV_ID));
    closeFileContextMenu();
    hideTurnFooterTooltip();
    if (typeof closeSidebarFolderPopovers === 'function') closeSidebarFolderPopovers();
  }

  function applyEnhancerFeatureVisibility() {
    if (disposed) return;
    if (!featureFlags.showQuickBar) {
      hideQuickBarTooltip();
      safeRemove(document.getElementById(QUICK_BAR_ID));
    } else {
      ensureQuickCapsuleBar();
    }
    if (!featureFlags.showChatNav) {
      safeRemove(document.getElementById(CHAT_NAV_ID));
    } else {
      ensureChatNavFloat();
    }
    if (featureFlags.showProjectGroups !== true) {
      if (typeof clearSidebarProjectGroupsUi === 'function') clearSidebarProjectGroupsUi();
    } else if (typeof syncSidebarProjectGroupsUi === 'function') {
      syncSidebarProjectGroupsUi();
      if (!sidebarProjectGroupsState.hydratedFromHost) void hydrateSidebarProjectGroupsFromHost();
    }
    if (featureFlags.showSidebarFolders !== true) {
      if (typeof clearSidebarFoldersUi === 'function') clearSidebarFoldersUi();
    } else if (typeof syncSidebarFoldersUi === 'function') {
      syncSidebarFoldersUi();
      if (!sidebarFoldersState.hydratedFromHost) void hydrateSidebarFoldersFromHost();
    }
    const { sr } = getMeterHostAndShadow();
    if (sr) {
      const qBtn = sr.getElementById(QUOTA_BADGE_ID);
      if (qBtn) qBtn.hidden = featureFlags.showTopbarQuota === false;
      if (featureFlags.showTopbarQuota === false) toggleQuotaPopover(false);
      const rBtn = sr.getElementById(REMOTE_BADGE_ID);
      if (rBtn) rBtn.hidden = featureFlags.showTopbarRemote === false;
      if (featureFlags.showTopbarRemote === false) toggleRemotePopover(false);
    }
  }

  function syncRemotePairData(data) {
    if (disposed || !data || typeof data !== 'object') return remotePairState;
    remotePairState.data = data;
    remotePairState.error = '';
    updateRemoteBtnLanguage({ skipRender: true });
    const nodes = ensureQuotaStylesAndNodes();
    if (remotePopoverOpen && nodes?.remotePopover) {
      renderRemotePopoverContent(nodes.remotePopover);
      positionRemotePopover();
    }
    scheduleTunnelStartingPoll();
    return remotePairState;
  }

  function onRemoteStateChanged(ev) {
    if (disposed) return;
    const data = ev?.detail?.data;
    if (data && typeof data === 'object') {
      syncRemotePairData(data);
    }
  }

  // ==================== macOS Dock 未读与待审批状态采集 ====================

  const DOCK_IDLE_STABLE_MS = 1200;
  const DOCK_HEARTBEAT_MS = 5000;
  const dockStateTracker = {
    windowId: 'win-' + Math.random().toString(36).slice(2, 10),
    lastTrackedCid: '',
    armed: false,
    armedCid: '',
    idleSince: null,
    activeUnreadCount: 0,
    activeUnreadCid: '',
    bgBusyIds: new Set(),
    bgCompletedUnreadIds: new Set(),
    domUnreadIds: new Set(),
    unreadIds: [],
    unreadCount: 0,
    approvalCount: 0,
    highRisk: false,
    running: false,
    lastFocused: true,
    lastSentSig: '',
    lastSentAt: 0
  };

  function recomputeDockUnreadSummary() {
    const unionUnread = new Set([
      ...dockStateTracker.domUnreadIds,
      ...dockStateTracker.bgCompletedUnreadIds
    ]);
    if (dockStateTracker.activeUnreadCid) {
      unionUnread.add(dockStateTracker.activeUnreadCid);
    }
    dockStateTracker.unreadIds = Array.from(unionUnread).slice(0, 200);
    dockStateTracker.unreadCount = unionUnread.size;
    dockStateTracker.activeUnreadCount = dockStateTracker.activeUnreadCid ? 1 : 0;
  }

  function isWindowActiveFocused() {
    try {
      if (typeof document === 'undefined') return true;
      const notHidden = !document.hidden;
      if (typeof document.hasFocus === 'function') {
        return Boolean(document.hasFocus()) && notHidden;
      }
      return notHidden;
    } catch {
      return true;
    }
  }

  function resolveApprovalCardScope(item) {
    if (!item || typeof item !== 'object') return null;
    if (item.cardScope) return item.cardScope;
    if (item.cardKey) return item.cardKey;
    if (item.cardId) return item.cardId;
    const btn = item.btn;
    if (!btn || typeof btn !== 'object') return null;
    if (typeof btn.closest === 'function') {
      const hit = btn.closest('[role="dialog"], [role="alertdialog"], [data-testid="tool-group-collapsible"], [data-testid="turn-cards-container"], [data-testid="agent-response"]');
      if (hit) return hit;
    }
    const p1 = btn.parentElement || null;
    if (p1 && p1 !== document.body && p1 !== document.documentElement && p1.tagName !== 'MAIN') {
      return p1;
    }
    return null;
  }

  function countDistinctPendingApprovals(approvals, prompts) {
    const approvalList = Array.isArray(approvals) ? approvals.filter(Boolean) : [];
    const promptList = Array.isArray(prompts) ? prompts.filter(Boolean) : [];

    const grouped = new Map();
    const ungrouped = [];
    for (const item of approvalList) {
      const scope = resolveApprovalCardScope(item);
      if (scope) {
        let bucket = grouped.get(scope);
        if (!bucket) {
          bucket = [];
          grouped.set(scope, bucket);
        }
        bucket.push(item);
      } else {
        ungrouped.push(item);
      }
    }

    // 同一确认卡片上的「Allow + Reject」等多按钮只计 1 个待审批；无卡片归属时优先统计 approve，只有 reject 时保底计 1
    let buttonApprovalCount = grouped.size;
    if (ungrouped.length > 0) {
      const approveCount = ungrouped.filter((item) => item?.kind === 'approve').length;
      buttonApprovalCount += approveCount > 0 ? approveCount : 1;
    }

    const promptCount = promptList.length;
    const highRisk = approvalList.some((a) => Boolean(a?.highRisk))
      || promptList.some((p) => Boolean(p?.highRisk));

    return {
      approvalCount: buttonApprovalCount + promptCount,
      highRisk
    };
  }

  function reportDockOffline() {
    dockStateTracker.lastSentSig = 'offline';
    void postToLiveHost('/dock-state', {
      windowId: dockStateTracker.windowId,
      offline: true
    });
  }

  function reportDockStateIfNeeded(force = false, now = Date.now()) {
    if (disposed || !dockBadgeEnabled) return false;
    const curNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const unreadIds = Array.isArray(dockStateTracker.unreadIds)
      ? dockStateTracker.unreadIds.slice(0, 200)
      : [];
    const payload = {
      windowId: dockStateTracker.windowId,
      unreadCount: dockStateTracker.unreadCount,
      unreadIds,
      approvalCount: dockStateTracker.approvalCount,
      highRisk: dockStateTracker.highRisk,
      running: dockStateTracker.running,
      locale: uiLang === 'en' ? 'en' : 'zh-CN'
    };
    const sig = `${payload.unreadCount}|${unreadIds.join(',')}|${payload.approvalCount}|${payload.highRisk ? 1 : 0}|${payload.running ? 1 : 0}|${payload.locale}`;
    const changed = sig !== dockStateTracker.lastSentSig;
    const heartbeatDue = (curNow - dockStateTracker.lastSentAt) >= DOCK_HEARTBEAT_MS;
    if (!force && !changed && !heartbeatDue) return false;
    dockStateTracker.lastSentSig = sig;
    dockStateTracker.lastSentAt = curNow;
    void postToLiveHost('/dock-state', payload);
    return true;
  }

  function updateDockUnreadTracker(now = Date.now(), opts = null) {
    if (mobileBgSwitchDepth > 0 && !opts?.forceDuringBgSwitch) {
      return dockStateTracker;
    }
    const curNow = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const activeCid = (opts && typeof opts.activeCid === 'string')
      ? opts.activeCid
      : (getSessionIdFromLocation() || '');
    const activeBusy = (opts && typeof opts.activeBusy === 'boolean')
      ? opts.activeBusy
      : Boolean(detectAssistantBusySignal());
    const focused = (opts && typeof opts.focused === 'boolean')
      ? opts.focused
      : isWindowActiveFocused();

    const wasFocused = dockStateTracker.lastFocused;
    dockStateTracker.lastFocused = focused;

    // 切会话时清空旧会话的忙闲武装，避免跨对话串扰
    if (activeCid !== dockStateTracker.lastTrackedCid) {
      dockStateTracker.lastTrackedCid = activeCid;
      dockStateTracker.armed = false;
      dockStateTracker.armedCid = '';
      dockStateTracker.idleSince = null;
      if (focused && activeCid) {
        dockStateTracker.domUnreadIds.delete(activeCid);
        dockStateTracker.bgCompletedUnreadIds.delete(activeCid);
        if (dockBadgeAutoClear !== false && dockStateTracker.activeUnreadCid === activeCid) {
          dockStateTracker.activeUnreadCid = '';
        }
      }
    }

    // 当前活跃对话由忙转闲，稳定满 1200ms 后计入未读（仅在窗口失焦/隐藏时）
    if (activeBusy) {
      dockStateTracker.armed = true;
      dockStateTracker.armedCid = activeCid;
      dockStateTracker.idleSince = null;
    } else if (dockStateTracker.armed && dockStateTracker.armedCid === activeCid) {
      if (dockStateTracker.idleSince === null) {
        dockStateTracker.idleSince = curNow;
      } else if (curNow - dockStateTracker.idleSince >= DOCK_IDLE_STABLE_MS) {
        dockStateTracker.armed = false;
        dockStateTracker.armedCid = '';
        dockStateTracker.idleSince = null;
        if (!focused) {
          dockStateTracker.activeUnreadCid = activeCid || '__active__';
        }
      }
    }

    // 侧边栏后台并发对话与原生蓝点未读：仅当存在侧边栏 DOM 行（或测试显式注入）时对比更新，防止侧栏折叠误清零
    const sidebarConvs = (opts && Array.isArray(opts.sidebarConversations))
      ? opts.sidebarConversations
      : (getOrderedSidebarConversationRows().length > 0 ? collectSidebarConversations(60) : null);

    if (Array.isArray(sidebarConvs)) {
      const nextBgBusyIds = new Set();
      const nextDomUnreadIds = new Set();
      for (const conv of sidebarConvs) {
        const cid = String(conv?.id || '').trim();
        if (!cid) continue;
        const isFocusedActive = Boolean(focused && activeCid && cid === activeCid);
        if (!isFocusedActive && conv.domUnread === true) {
          nextDomUnreadIds.add(cid);
        }
        if (activeCid && cid === activeCid) {
          if (focused || conv.domUnread === false) {
            dockStateTracker.bgCompletedUnreadIds.delete(cid);
          }
          continue;
        }
        if (conv.domBusy) {
          nextBgBusyIds.add(cid);
          dockStateTracker.bgCompletedUnreadIds.delete(cid);
        } else {
          if (conv.domUnread === false) {
            dockStateTracker.bgCompletedUnreadIds.delete(cid);
          }
          if (dockStateTracker.bgBusyIds.has(cid)) {
            dockStateTracker.bgCompletedUnreadIds.add(cid);
          }
        }
      }
      dockStateTracker.bgBusyIds = nextBgBusyIds;
      dockStateTracker.domUnreadIds = nextDomUnreadIds;
    }

    // 从后台切回聚焦时自动清除普通未读，保留待审批与高危告警以及其余后台未读
    if (focused && !wasFocused && dockBadgeAutoClear !== false) {
      dockStateTracker.activeUnreadCid = '';
      if (activeCid) {
        dockStateTracker.domUnreadIds.delete(activeCid);
        dockStateTracker.bgCompletedUnreadIds.delete(activeCid);
      }
    }

    const approvals = (opts && Array.isArray(opts.approvals))
      ? opts.approvals
      : findApprovalCandidateButtons();
    const prompts = (opts && Array.isArray(opts.prompts))
      ? opts.prompts
      : findInteractivePromptCards();
    const approvalSummary = countDistinctPendingApprovals(approvals, prompts);

    dockStateTracker.approvalCount = approvalSummary.approvalCount;
    dockStateTracker.highRisk = approvalSummary.highRisk;
    recomputeDockUnreadSummary();
    dockStateTracker.running = Boolean(activeBusy || dockStateTracker.bgBusyIds.size > 0);
    return dockStateTracker;
  }

  function handleDockWindowFocusChange(forceClear = false) {
    if (disposed) return false;
    const focused = isWindowActiveFocused();
    dockStateTracker.lastFocused = Boolean(focused || forceClear);
    if (!(focused || forceClear) || dockBadgeAutoClear === false) {
      return false;
    }
    const curCid = getSessionIdFromLocation() || dockStateTracker.lastTrackedCid || '';
    let changed = false;
    if (dockStateTracker.activeUnreadCid) {
      dockStateTracker.activeUnreadCid = '';
      changed = true;
    }
    if (curCid && dockStateTracker.domUnreadIds.delete(curCid)) {
      changed = true;
    }
    if (curCid && dockStateTracker.bgCompletedUnreadIds.delete(curCid)) {
      changed = true;
    }
    if (changed) {
      recomputeDockUnreadSummary();
      reportDockStateIfNeeded(true);
    }
    return changed;
  }

  function onWindowFocusForDock() {
    if (disposed) return;
    const notHidden = (typeof document === 'undefined') ? true : !document.hidden;
    handleDockWindowFocusChange(notHidden);
  }

  function onVisibilityChangeForDock() {
    if (disposed) return;
    handleDockWindowFocusChange(false);
  }

  function onWindowBeforeUnloadForDock() {
    if (disposed) return;
    reportDockOffline();
  }

  function getDockStateSnapshot() {
    return {
      windowId: dockStateTracker.windowId,
      enabled: dockBadgeEnabled,
      autoClear: dockBadgeAutoClear,
      unreadCount: dockStateTracker.unreadCount,
      activeUnreadCount: dockStateTracker.activeUnreadCount,
      domUnreadIds: Array.from(dockStateTracker.domUnreadIds),
      bgCompletedUnreadIds: Array.from(dockStateTracker.bgCompletedUnreadIds),
      unreadIds: [...dockStateTracker.unreadIds],
      bgBusyIds: Array.from(dockStateTracker.bgBusyIds),
      approvalCount: dockStateTracker.approvalCount,
      highRisk: dockStateTracker.highRisk,
      running: dockStateTracker.running,
      locale: uiLang === 'en' ? 'en' : 'zh-CN',
      activeCid: dockStateTracker.lastTrackedCid,
      armed: dockStateTracker.armed,
      armedCid: dockStateTracker.armedCid,
      idleSince: dockStateTracker.idleSince ?? 0,
      focused: dockStateTracker.lastFocused,
      lastSentSig: dockStateTracker.lastSentSig,
      lastSentAt: dockStateTracker.lastSentAt
    };
  }

  function tickDockStateForTest(opts = {}) {
    if (disposed) return getDockStateSnapshot();
    const options = (opts && typeof opts === 'object') ? opts : {};
    if (typeof options.enabled === 'boolean') dockBadgeEnabled = options.enabled;
    if (typeof options.dockBadgeEnabled === 'boolean') dockBadgeEnabled = options.dockBadgeEnabled;
    if (typeof options.autoClear === 'boolean') dockBadgeAutoClear = options.autoClear;
    if (typeof options.dockBadgeAutoClear === 'boolean') dockBadgeAutoClear = options.dockBadgeAutoClear;
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    if (dockBadgeEnabled) {
      updateDockUnreadTracker(now, options);
      if (options.triggerFocus) {
        handleDockWindowFocusChange(true);
      } else {
        reportDockStateIfNeeded(Boolean(options.forceReport), now);
      }
    }
    return getDockStateSnapshot();
  }

  function onSuitePrefsChanged(ev) {
    const prevLang = uiLang;
    const prevDockEnabled = dockBadgeEnabled;
    const prevDockAutoClear = dockBadgeAutoClear;
    const prevTranscriptSearch = transcriptSearchEnabled;
    const prevInlineEdit = inlineMessageEditEnabled;
    const prevTurnFooter = turnFooterStatsEnabled;
    const prevShowCost = showApiReferenceCostPref;
    const prevAutoPersistZhTitle = autoPersistZhTitleEnabled;
    const prevNewChatPolicy = newChatModelPolicyPref;
    const prevNewChatDefaultModel = newChatDefaultModelPref ? JSON.stringify(newChatDefaultModelPref) : '';
    syncSuitePrefsFromStorage(ev?.detail || null);
    const nextNewChatDefaultModel = newChatDefaultModelPref ? JSON.stringify(newChatDefaultModelPref) : '';
    if (
      (prevNewChatPolicy !== newChatModelPolicyPref || prevNewChatDefaultModel !== nextNewChatDefaultModel) &&
      !(typeof getSessionIdFromLocation === 'function' ? getSessionIdFromLocation() : '') &&
      !newChatAutoApplyState.userManualPick
    ) {
      newChatAutoApplyState.settled = false;
      newChatAutoApplyState.startedAt = Date.now();
      void tickNewChatModelPolicy({ skipHostSync: true });
    }
    if (!transcriptSearchEnabled && prevTranscriptSearch) {
      clearSearchEnhancerUi();
    } else if (transcriptSearchEnabled) {
      scanNativeSearchOverlay();
    }
    if (!inlineMessageEditEnabled && prevInlineEdit) {
      clearInlineEditUi();
    } else if (inlineMessageEditEnabled) {
      scanInlineMessageEditButtons();
    }
    if (!turnFooterStatsEnabled && prevTurnFooter) {
      clearTurnFooterUi();
    } else if (turnFooterStatsEnabled && (!prevTurnFooter || prevShowCost !== showApiReferenceCostPref || prevLang !== uiLang)) {
      if (prevShowCost !== showApiReferenceCostPref || prevLang !== uiLang) {
        hideTurnFooterTooltip();
        document.querySelectorAll('[data-ag-turn-footer="1"]').forEach(safeRemove);
      }
      void scanTurnFooterStats(true);
    }
    if (!autoCompactEnabled) autoCompactState.idleSince = 0;
    if (!longFoldEnabled) {
      clearAllLongFolds();
    } else {
      scanLongFoldables();
    }
    if (!dockBadgeEnabled) {
      if (prevDockEnabled || dockStateTracker.lastSentSig !== 'offline') {
        reportDockOffline();
      }
    } else if (!prevDockEnabled) {
      dockStateTracker.lastSentSig = '';
      dockStateTracker.lastSentAt = 0;
      updateDockUnreadTracker(Date.now());
      reportDockStateIfNeeded(true);
    } else if (!prevDockAutoClear && dockBadgeAutoClear && isWindowActiveFocused()) {
      handleDockWindowFocusChange(false);
    } else if (prevLang !== uiLang) {
      reportDockStateIfNeeded(false);
    }
    applyEnhancerFeatureVisibility();
    if (!ghostSuggestEnabled) hideNextStepGhost();
    else ensureNextStepGhost();
    if (featureFlags.showQuickActions !== false) {
      ensureQuickCapsuleBar();
      const quickBar = document.getElementById(QUICK_BAR_ID);
      if (quickBar) syncQuickBarActionButtons(quickBar);
    }
    updateQuickBarLanguage();
    if (featureFlags.showChatNav !== false) ensureChatNavFloat();
    updateChatNavLanguage();
    if (featureFlags.showProjectGroups !== true) {
      if (typeof clearSidebarProjectGroupsUi === 'function') clearSidebarProjectGroupsUi();
    } else if (typeof syncSidebarProjectGroupsUi === 'function') {
      syncSidebarProjectGroupsUi({ force: true });
      if (!sidebarProjectGroupsState.hydratedFromHost) void hydrateSidebarProjectGroupsFromHost();
    }
    if (featureFlags.showSidebarFolders !== true) {
      if (typeof clearSidebarFoldersUi === 'function') clearSidebarFoldersUi();
    } else if (typeof syncSidebarFoldersUi === 'function') {
      syncSidebarFoldersUi({ force: true });
      if (!sidebarFoldersState.hydratedFromHost) void hydrateSidebarFoldersFromHost();
    }
    syncPromptOptimizerUI();
    scanHighRiskCommands();
    renderFileEditorControls(getFileViewerContext());
    const { host } = getMeterHostAndShadow();
    const panelTheme = resolveHostTheme(host);
    const surfaceTheme = resolveSurfaceTheme(host);
    document.getElementById(QUICK_BAR_TOOLTIP_ID)?.setAttribute('data-ag-theme', panelTheme);
    document.getElementById(NEXT_STEP_TOOLTIP_ID)?.setAttribute('data-ag-theme', panelTheme);
    document.getElementById(TURN_FOOTER_TOOLTIP_ID)?.setAttribute('data-ag-theme', panelTheme);
    document.getElementById(TRANSCRIPT_SEARCH_MODAL_ID)?.setAttribute('data-ag-theme', panelTheme);
    document.getElementById(NATIVE_SEARCH_PANEL_ID)?.setAttribute('data-ag-theme', surfaceTheme);
    document.getElementById(INLINE_EDIT_BOX_ID)?.setAttribute('data-ag-theme', surfaceTheme);
    if (prevLang !== uiLang) {
      closeTranscriptSearchModal();
      if (!inlineEditSubmitting) closeInlineEditBox();
      hideTurnFooterTooltip();
      scanInlineMessageEditButtons();
    }
    updateAutoAcceptBtn();
    updateRemoteBtnLanguage();
    renderQuotaUI();
    if (fileCtxMenuState.open && fileCtxMenuState.info) {
      const fMenu = document.getElementById(FILE_CTX_MENU_ID);
      if (fMenu && !fMenu.hidden) {
        fMenu.setAttribute('aria-label', tr('文件路径操作菜单', 'File Path Actions'));
        renderFileContextMenuContent(fMenu, fileCtxMenuState.info);
        positionFileContextMenu(fMenu, fileCtxMenuState.clientX, fileCtxMenuState.clientY);
      }
    }
    if (uiLang !== 'zh') {
      if (autoZhTitleTimer) {
        clearTimeout(autoZhTitleTimer);
        autoZhTitleTimer = null;
      }
      revertEnhancerTranslations();
    } else if (prevLang !== 'zh' || (autoPersistZhTitleEnabled && !prevAutoPersistZhTitle)) {
      if (prevLang !== 'zh') {
        localizeThinkingShells();
        scheduleLocalization();
      }
      if (autoPersistZhTitleEnabled) {
        if (resolveLanguageServerCsrfToken()) {
          void refreshCascadeTrajectorySummaries();
        }
        scheduleAutoPersistZhTitles(300);
      }
    }
  }

  function onWindowPopStateForFolders() {
    if (disposed) return;
    if (featureFlags.showSidebarFolders !== false && typeof syncSidebarFoldersUi === 'function') {
      syncSidebarFoldersUi();
    }
    if (featureFlags.showProjectGroups === true && typeof syncSidebarProjectGroupsUi === 'function') {
      syncSidebarProjectGroupsUi();
    }
    if (featureFlags.showSidebarFolders !== false || featureFlags.showProjectGroups === true) {
      syncSidebarShortcutBadges();
    }
    setTimeout(() => {
      if (!disposed) void tickNewChatModelPolicy();
    }, 80);
  }

  window.addEventListener('ag-suite-prefs-changed', onSuitePrefsChanged);
  window.addEventListener('ag-remote-state-changed', onRemoteStateChanged);
  window.addEventListener('popstate', onWindowPopStateForFolders);
  window.addEventListener('click', onWindowClickCapture, true);
  document.addEventListener('click', onDocClick, true);
  document.addEventListener('contextmenu', onDocContextMenu, true);
  document.addEventListener('mousedown', onDocMouseDownForFileMenu, true);
  document.addEventListener('scroll', onDocScrollForFileMenu, true);
  document.addEventListener('keydown', onDocKeydown, true);
  document.addEventListener('keyup', onDocKeyup, true);
  document.addEventListener('input', onDocInput, true);
  document.addEventListener('compositionstart', onDocCompositionStart, true);
  document.addEventListener('compositionend', onDocCompositionEnd, true);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('focus', onWindowFocusForDock);
  document.addEventListener('visibilitychange', onVisibilityChangeForDock);
  window.addEventListener('beforeunload', onWindowBeforeUnloadForDock);

  // ==================== 全文检索增强 + 原位编辑重发 + 每轮耗费统计条 ====================

  function findReactFiberNode(el) {
    let cur = el && el.nodeType === 3 ? el.parentElement : el;
    while (cur) {
      try {
        for (const k of Object.keys(cur)) {
          if (k.startsWith('__reactFiber') && cur[k]) return cur[k];
        }
      } catch {}
      cur = cur.parentElement;
    }
    return null;
  }

  function inspectUserStepFiber(stepEl) {
    const out = {
      cascadeId: '',
      stepIndex: null,
      step: null,
      metadata: null,
      stepHandler: null,
      rawText: ''
    };
    let f = findReactFiberNode(stepEl);
    let steps = 0;
    let targetStepObj = null;
    while (f && steps < 220) {
      steps++;
      const p = f.memoizedProps;
      if (p && typeof p === 'object') {
        if (!out.cascadeId && typeof p.cascadeId === 'string' && p.cascadeId) {
          out.cascadeId = p.cascadeId;
        }
        if (p.step && !targetStepObj) {
          targetStepObj = p.step;
          out.step = p.step;
        }
        if (p.metadata && !out.metadata) {
          out.metadata = p.metadata;
          const sIdx = p.metadata?.sourceTrajectoryStepInfo?.stepIndex;
          if (Number.isInteger(Number(sIdx)) && Number(sIdx) >= 0) {
            out.stepIndex = Number(sIdx);
          }
        }
        if (out.stepIndex === null && Number.isInteger(Number(p.stepIndex)) && Number(p.stepIndex) >= 0) {
          out.stepIndex = Number(p.stepIndex);
        }
        if (out.stepIndex === null && Array.isArray(p.trajectorySteps) && targetStepObj) {
          const idx = p.trajectorySteps.findIndex(s => s === targetStepObj || s?.userInput === targetStepObj);
          if (idx >= 0) out.stepIndex = idx;
        }
        if (p.value?.stepHandler && !out.stepHandler) {
          out.stepHandler = p.value.stepHandler;
        }
      }
      f = f.return;
    }
    if (!out.cascadeId) out.cascadeId = getSessionIdFromLocation() || '';
    if (out.step) {
      if (typeof out.step.userResponse === 'string' && out.step.userResponse.trim()) {
        out.rawText = out.step.userResponse;
      } else if (Array.isArray(out.step.items) && out.step.items.length) {
        const parts = [];
        for (const it of out.step.items) {
          const val = it?.chunk?.case === 'text' ? it.chunk.value : (typeof it?.text === 'string' ? it.text : '');
          if (val) parts.push(val);
        }
        if (parts.length) out.rawText = parts.join('');
      }
    }
    if (!out.rawText && stepEl) {
      const bubble = stepEl.querySelector?.('[data-testid="user-message-content"], [data-testid="user-message-bubble"]');
      if (bubble) out.rawText = cleanUserMessageText(bubble.textContent || '');
    }
    return out;
  }

  function findOpenConversationHandlerFromPage() {
    const probes = [
      document.querySelector?.('[data-testid="user-input-step"]'),
      document.querySelector?.('[data-testid="conversation-view"]'),
      document.querySelector?.('main')
    ].filter(Boolean);
    for (const node of probes) {
      let f = findReactFiberNode(node);
      let steps = 0;
      while (f && steps < 220) {
        steps++;
        const fn = f.memoizedProps?.value?.stepHandler?.openConversation;
        if (typeof fn === 'function') return fn;
        f = f.return;
      }
    }
    return null;
  }

  function findStepHandlerFromPage() {
    const probes = [
      document.querySelector?.('[data-testid="user-input-step"]'),
      document.querySelector?.('[data-testid="conversation-view"]'),
      document.querySelector?.('main')
    ].filter(Boolean);
    for (const node of probes) {
      let f = findReactFiberNode(node);
      let steps = 0;
      while (f && steps < 220) {
        steps++;
        const sh = f.memoizedProps?.value?.stepHandler;
        if (sh && typeof sh.revertToIndex === 'function') return sh;
        f = f.return;
      }
    }
    return null;
  }

  // ---- 1) 桌面端全文检索增强 ----
  let activeSearchTimer = 0;
  let activeSearchToken = 0;
  let activeSearchScope = 'all';
  let lastSearchModalTriggerEl = null;

  function isSearchQueryReady(q) {
    const s = String(q || '').trim();
    if (!s) return false;
    if (/[^\x00-\x7f]/.test(s)) return s.length >= 1;
    return s.length >= 2;
  }

  function escapeCssAttrVal(val) {
    const s = String(val || '');
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(s);
    return s.replace(/["\\]/g, '\\$&');
  }

  function clearSearchEnhancerUi() {
    clearTimeout(activeSearchTimer);
    activeSearchToken++;
    safeRemove(document.getElementById?.(TRANSCRIPT_SEARCH_MODAL_ID));
    safeRemove(document.getElementById?.(NATIVE_SEARCH_PANEL_ID));
  }

  function closeTranscriptSearchModal() {
    clearTimeout(activeSearchTimer);
    activeSearchToken++;
    const modal = document.getElementById?.(TRANSCRIPT_SEARCH_MODAL_ID);
    const hadModal = Boolean(modal);
    safeRemove(modal);
    const prevTrigger = lastSearchModalTriggerEl;
    lastSearchModalTriggerEl = null;
    if (hadModal && prevTrigger && prevTrigger.isConnected !== false && typeof prevTrigger.focus === 'function') {
      try { prevTrigger.focus(); } catch {}
    }
  }

  function buildSearchSnippetElement(container, snippet, matchIndex, matchLength) {
    const raw = String(snippet || '');
    const idx = Number(matchIndex);
    const len = Number(matchLength);
    if (!Number.isInteger(idx) || !Number.isInteger(len) || idx < 0 || len <= 0 || idx + len > raw.length) {
      container.textContent = raw;
      return;
    }
    if (idx > 0) container.appendChild(document.createTextNode(raw.slice(0, idx)));
    const mark = document.createElement('mark');
    mark.textContent = raw.slice(idx, idx + len);
    container.appendChild(mark);
    if (idx + len < raw.length) container.appendChild(document.createTextNode(raw.slice(idx + len)));
  }

  function locateMessageNodeBySearchHit(hit) {
    const viewport = getScrollViewport() || document.querySelector?.('main') || document.body;
    if (!viewport || !hit) return null;
    if (Number.isInteger(hit.stepIndex) && hit.stepIndex >= 0) {
      const stepsEls = Array.from(viewport.querySelectorAll?.('[data-testid="user-input-step"], [data-testid="agent-response"]') || []);
      for (const el of stepsEls) {
        let f = findReactFiberNode(el);
        let hops = 0;
        while (f && hops < 40) {
          hops++;
          const metaIdx = f.memoizedProps?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
          const propIdx = f.memoizedProps?.stepIndex;
          if (Number(metaIdx) === hit.stepIndex || Number(propIdx) === hit.stepIndex) {
            return el;
          }
          f = f.return;
        }
      }
    }
    const rawSeg = String(hit.snippet || '').replace(/^…|…$/g, '').trim();
    const probe = rawSeg.slice(0, 26).toLowerCase();
    const msgNodes = Array.from(viewport.querySelectorAll?.('[data-testid="user-message"], [data-testid="agent-response"]') || []);
    if (probe && probe.length >= 4) {
      const match = msgNodes.find(n => (n.textContent || '').toLowerCase().includes(probe));
      if (match) return match;
    }
    if (Number.isInteger(hit.turnIndex) && hit.turnIndex >= 0) {
      const userSteps = Array.from(viewport.querySelectorAll?.('[data-testid="user-input-step"]') || []);
      if (userSteps[hit.turnIndex]) return userSteps[hit.turnIndex];
    }
    return null;
  }

  async function jumpToDesktopSearchHit(hit) {
    const cid = typeof hit?.conversationId === 'string' ? hit.conversationId.trim() : '';
    if (!cid || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{3,127}$/.test(cid)) return;
    closeTranscriptSearchModal();
    try {
      const fastViewport = document.querySelector?.('[data-testid="fast-pick-viewport"]');
      if (fastViewport) {
        const escEv = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
        document.dispatchEvent(escEv);
      }
    } catch {}

    const currentId = getSessionIdFromLocation() || '';
    if (currentId !== cid) {
      let switched = false;
      try {
        const openFn = findOpenConversationHandlerFromPage();
        if (openFn) {
          openFn(cid);
          switched = true;
        }
      } catch {}
      if (!switched) {
        const escCid = escapeCssAttrVal(cid);
        const row = document.querySelector?.(`[data-testid="conversation-row-sidebar"][data-cascade-id="${escCid}"], [data-cascade-id="${escCid}"]`);
        if (row && typeof row.click === 'function') {
          row.click();
          switched = true;
        }
      }
      if (!switched) {
        try {
          const url = new URL(window.location.href);
          url.pathname = `/c/${encodeURIComponent(cid)}`;
          window.history.pushState({}, '', url.toString());
          window.dispatchEvent(new PopStateEvent('popstate'));
        } catch {}
      }
    }

    for (let attempt = 0; attempt < 15; attempt++) {
      const target = locateMessageNodeBySearchHit(hit);
      if (target) {
        try { target.scrollIntoView?.({ behavior: 'smooth', block: 'center' }); } catch {}
        try {
          target.classList?.add('ag-search-jump-flash');
          setTimeout(() => { try { target.classList?.remove('ag-search-jump-flash'); } catch {} }, 1500);
        } catch {}
        return;
      }
      await new Promise(r => setTimeout(r, 200));
    }
    showQuickToast(tr('已切换到该对话，但这条较早消息暂未加载，请向上滚动查看', 'Switched to conversation, but this older message is not loaded yet—scroll up to find it'));
  }

  function renderSearchHitsIntoList(listEl, results, emptyMsg, opts = {}) {
    if (!listEl) return;
    clearDomChildren(listEl);
    const items = Array.isArray(results) ? results : [];
    if (!items.length) {
      if (opts.isNativePanel && !emptyMsg) return;
      const empty = document.createElement('div');
      empty.className = 'ag-search-empty';
      empty.textContent = emptyMsg;
      listEl.appendChild(empty);
      return;
    }
    if (opts.isNativePanel) {
      const hdrBar = document.createElement('div');
      hdrBar.className = 'ag-native-search-hdr';
      const titleEl = document.createElement('span');
      titleEl.textContent = tr('历史对话内容匹配', 'Conversation Content Matches');
      const countEl = document.createElement('span');
      countEl.textContent = opts.truncated
        ? tr(`前 ${items.length} 条`, `Top ${items.length}`)
        : tr(`${items.length} 条`, `${items.length}`);
      hdrBar.appendChild(titleEl);
      hdrBar.appendChild(countEl);
      listEl.appendChild(hdrBar);
    } else {
      const sumEl = document.createElement('div');
      sumEl.className = 'ag-search-summary';
      sumEl.textContent = tr(
        `找到 ${items.length} 条${opts.truncated ? '（仅展示前 24 条，可细化关键词）' : ''}`,
        `${items.length} match(es)${opts.truncated ? ' (first 24 shown—refine query)' : ''}`
      );
      listEl.appendChild(sumEl);
    }
    const kindLabels = {
      prompt: tr('提问', 'Prompt'),
      response: tr('回复', 'Reply'),
      code: tr('代码', 'Code'),
      command: tr('命令', 'Cmd'),
      output: tr('输出', 'Output')
    };
    items.forEach((hit, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-search-hit';
      btn.setAttribute('data-ag-enhancer', '1');
      btn.setAttribute('data-ag-search-ui', '1');
      if (idx === 0 && !opts.isNativePanel) {
        btn.setAttribute('data-selected', 'true');
      }

      const hdr = document.createElement('div');
      hdr.className = 'ag-search-hit-hdr';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'ag-search-hit-title';
      titleSpan.textContent = hit.title || String(hit.conversationId || '').slice(0, 8);
      const kindSpan = document.createElement('span');
      kindSpan.className = 'ag-search-hit-kind';
      kindSpan.textContent = kindLabels[hit.kind] || tr('内容', 'Text');
      hdr.appendChild(titleSpan);
      if (hit.projectName) {
        const projSpan = document.createElement('span');
        projSpan.className = 'ag-search-hit-proj';
        projSpan.textContent = hit.projectName;
        hdr.appendChild(projSpan);
      }
      hdr.appendChild(kindSpan);

      const snip = document.createElement('div');
      snip.className = 'ag-search-hit-snippet';
      buildSearchSnippetElement(snip, hit.snippet, hit.matchIndex, hit.matchLength);

      btn.appendChild(hdr);
      btn.appendChild(snip);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void jumpToDesktopSearchHit(hit);
      });
      listEl.appendChild(btn);
    });
  }

  async function runDesktopSearchQuery(query, scope, listEl, opts = {}) {
    const q = String(query || '').trim();
    if (!isSearchQueryReady(q)) {
      renderSearchHitsIntoList(
        listEl,
        [],
        opts.isNativePanel ? '' : tr('输入关键词开始搜索（英文至少 2 个字符）', 'Type at least 2 characters to search'),
        opts
      );
      return;
    }
    const tok = ++activeSearchToken;
    renderSearchHitsIntoList(listEl, [], tr('正在检索历史对话…', 'Searching conversation history…'), opts);
    const res = await postToLiveHost('/search-transcripts', {
      query: q,
      scope,
      limit: 24,
      ...(opts.projectId ? { projectId: opts.projectId } : {})
    });
    if (tok !== activeSearchToken) return;
    if (!res || !res.ok) {
      renderSearchHitsIntoList(
        listEl,
        [],
        tr('搜索服务暂未就绪，请稍后重试（不影响当前对话）', 'Search service is temporarily unavailable. Please try again shortly.'),
        opts
      );
      return;
    }
    if (typeof opts.onFacets === 'function' && Array.isArray(res.projectFacets)) {
      opts.onFacets(res.projectFacets);
    }
    renderSearchHitsIntoList(
      listEl,
      res.results,
      tr('未找到匹配的正文、代码或命令', 'No matching text, code, or commands found'),
      { ...opts, truncated: Boolean(res.truncated) }
    );
  }

  function openTranscriptSearchModal(initialQuery = '') {
    if (!transcriptSearchEnabled || !document.body) return;
    ensureDocStyle();
    if (popoverOpen) toggleQuotaPopover(false);
    if (remotePopoverOpen) toggleRemotePopover(false);
    closeFileContextMenu();
    hideQuickBarTooltip();
    hideTurnFooterTooltip();
    const prevFocus = (typeof document.activeElement === 'object' ? document.activeElement : null);
    closeTranscriptSearchModal();
    lastSearchModalTriggerEl = prevFocus;
    const { host } = getMeterHostAndShadow();
    const theme = resolveHostTheme(host);

    const overlay = document.createElement('div');
    overlay.id = TRANSCRIPT_SEARCH_MODAL_ID;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', tr('全文检索历史对话', 'Full-text conversation search'));
    overlay.setAttribute('data-ag-enhancer', '1');
    overlay.setAttribute('data-ag-search-ui', '1');
    overlay.setAttribute('data-ag-theme', theme);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeTranscriptSearchModal();
    });

    const card = document.createElement('div');
    card.className = 'ag-search-card';

    const top = document.createElement('div');
    top.className = 'ag-search-top';
    const inp = document.createElement('input');
    inp.className = 'ag-search-input';
    inp.type = 'search';
    inp.placeholder = tr('全文检索历史对话正文、代码块与命令… (Esc 关闭)', 'Search prompts, replies, code blocks, & commands… (Esc)');
    inp.setAttribute('aria-label', tr('搜索历史对话关键词', 'Search conversation history keywords'));
    inp.value = String(initialQuery || '');
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ag-search-scope-btn';
    closeBtn.setAttribute('aria-label', tr('关闭搜索弹窗', 'Close search dialog'));
    closeBtn.title = tr('关闭 (Esc)', 'Close (Esc)');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', closeTranscriptSearchModal);
    top.appendChild(inp);
    top.appendChild(closeBtn);

    const scopesRow = document.createElement('div');
    scopesRow.className = 'ag-search-scopes';
    const scopes = [
      ['all', tr('全部', 'All')],
      ['text', tr('正文', 'Text')],
      ['code', tr('代码与命令', 'Code & Cmd')]
    ];
    for (const [val, lbl] of scopes) {
      const sb = document.createElement('button');
      sb.type = 'button';
      sb.className = 'ag-search-scope-btn';
      sb.setAttribute('data-active', activeSearchScope === val ? 'true' : 'false');
      sb.textContent = lbl;
      sb.addEventListener('click', () => {
        activeSearchScope = val;
        scopesRow.querySelectorAll('.ag-search-scope-btn').forEach((el, idx) => {
          el.setAttribute('data-active', scopes[idx][0] === val ? 'true' : 'false');
        });
        runModalQuery();
      });
      scopesRow.appendChild(sb);
    }

    const projectsRow = document.createElement('div');
    projectsRow.className = 'ag-search-projects';
    let activeSearchProjectId = '';
    const renderProjectsRow = (facets) => {
      clearDomChildren(projectsRow);
      if (!Array.isArray(facets) || !facets.length) {
        if (!activeSearchProjectId) return;
      }
      const items = [{ projectId: '', projectName: tr('全部项目', 'All Projects'), count: 0 }, ...(Array.isArray(facets) ? facets : [])];
      for (const p of items) {
        const pb = document.createElement('button');
        pb.type = 'button';
        pb.className = 'ag-search-scope-btn';
        pb.setAttribute('data-active', activeSearchProjectId === p.projectId ? 'true' : 'false');
        pb.textContent = p.count > 0 ? `${p.projectName} (${p.count})` : p.projectName;
        pb.addEventListener('click', () => {
          activeSearchProjectId = p.projectId;
          renderProjectsRow(facets);
          void runDesktopSearchQuery(inp.value, activeSearchScope, listEl, { projectId: activeSearchProjectId });
        });
        projectsRow.appendChild(pb);
      }
    };

    const listEl = document.createElement('div');
    listEl.className = 'ag-search-results';
    renderSearchHitsIntoList(listEl, [], tr('输入关键词开始搜索（英文至少 2 个字符）', 'Type at least 2 characters to search'));

    const runModalQuery = () => {
      void runDesktopSearchQuery(inp.value, activeSearchScope, listEl, {
        projectId: activeSearchProjectId,
        onFacets: (facets) => {
          if (!activeSearchProjectId) renderProjectsRow(facets);
        }
      });
      if (activeSearchProjectId && isSearchQueryReady(inp.value)) {
        const tmpFacetList = document.createElement('div');
        void runDesktopSearchQuery(inp.value, activeSearchScope, tmpFacetList, {
          projectId: '',
          limit: 1,
          onFacets: (facets) => renderProjectsRow(facets)
        });
      }
    };

    const moveSelectedHit = (delta) => {
      const hits = Array.from(listEl.querySelectorAll?.('.ag-search-hit') || []);
      if (!hits.length) return;
      let curIdx = hits.findIndex(el => el.getAttribute('data-selected') === 'true');
      if (curIdx < 0) curIdx = 0;
      const nextIdx = (curIdx + delta + hits.length) % hits.length;
      hits.forEach((el, i) => el.setAttribute('data-selected', i === nextIdx ? 'true' : 'false'));
      try { hits[nextIdx].scrollIntoView?.({ block: 'nearest' }); } catch {}
    };

    inp.addEventListener('input', () => {
      clearTimeout(activeSearchTimer);
      activeSearchTimer = setTimeout(runModalQuery, 220);
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const pgrpMenu = document.getElementById(SIDEBAR_PGRP_MENU_ID);
        const pgrpModal = document.getElementById(SIDEBAR_PGRP_MODAL_ID);
        if (pgrpMenu || pgrpModal) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          closeSidebarProjectGroupPopovers(!pgrpModal);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeTranscriptSearchModal();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveSelectedHit(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveSelectedHit(-1);
      } else if (e.key === 'Enter' && !e.isComposing) {
        const sel = listEl.querySelector?.('.ag-search-hit[data-selected="true"]') || listEl.querySelector?.('.ag-search-hit');
        if (sel && typeof sel.click === 'function') {
          e.preventDefault();
          sel.click();
        }
      }
    });

    card.appendChild(top);
    card.appendChild(scopesRow);
    card.appendChild(projectsRow);
    card.appendChild(listEl);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    setTimeout(() => { try { inp.focus(); } catch {} }, 10);
    if (isSearchQueryReady(inp.value)) {
      runModalQuery();
    }
  }

  function scanNativeSearchOverlay() {
    if (!transcriptSearchEnabled || !document.querySelector) {
      safeRemove(document.getElementById?.(NATIVE_SEARCH_PANEL_ID));
      return;
    }
    const viewport = document.querySelector('[data-testid="fast-pick-viewport"]');
    if (!viewport) {
      safeRemove(document.getElementById?.(NATIVE_SEARCH_PANEL_ID));
      return;
    }
    const input = viewport.querySelector?.('input');
    if (!input) return;
    ensureDocStyle();
    let card = input.parentElement;
    while (card && card.parentElement && card !== viewport && !card.querySelector?.('[role="listbox"]')) {
      card = card.parentElement;
    }
    if (!card || card === viewport) card = input.parentElement;
    if (!card) return;

    let panel = document.getElementById?.(NATIVE_SEARCH_PANEL_ID);
    const { host } = getMeterHostAndShadow();
    const surfaceTheme = resolveSurfaceTheme(host);
    if (!panel) {
      panel = document.createElement('div');
      panel.id = NATIVE_SEARCH_PANEL_ID;
      panel.setAttribute('data-ag-enhancer', '1');
      panel.setAttribute('data-ag-search-ui', '1');
      panel.setAttribute('data-ag-theme', surfaceTheme);
      card.appendChild(panel);
    } else if (panel.getAttribute('data-ag-theme') !== surfaceTheme) {
      panel.setAttribute('data-ag-theme', surfaceTheme);
    }
    if (!input.dataset.agTranscriptBound) {
      input.dataset.agTranscriptBound = '1';
      input.addEventListener('input', () => {
        clearTimeout(activeSearchTimer);
        const q = String(input.value || '').trim();
        if (!isSearchQueryReady(q)) {
          const p = document.getElementById?.(NATIVE_SEARCH_PANEL_ID);
          if (p) clearDomChildren(p);
          return;
        }
        activeSearchTimer = setTimeout(() => {
          const p = document.getElementById?.(NATIVE_SEARCH_PANEL_ID);
          if (p) void runDesktopSearchQuery(q, 'all', p, { isNativePanel: true });
        }, 220);
      });
    }
  }

  // ---- 2) 已发消息原地编辑重发 ----
  let inlineEditSubmitting = false;

  function clearInlineEditUi() {
    hideTurnFooterTooltip();
    if (!inlineEditSubmitting) safeRemove(document.getElementById?.(INLINE_EDIT_BOX_ID));
    document.querySelectorAll?.('.ag-inline-edit-btn').forEach(safeRemove);
    document.querySelectorAll?.('.ag-inline-edit-recovery-banner').forEach(safeRemove);
  }

  function closeInlineEditBox(force = false) {
    if (inlineEditSubmitting && !force) return;
    safeRemove(document.getElementById?.(INLINE_EDIT_BOX_ID));
  }

  function showInlineEditRecoveryBanner(text, theme) {
    if (!document.body) return;
    document.querySelectorAll?.('.ag-inline-edit-recovery-banner').forEach(safeRemove);
    const banner = document.createElement('div');
    banner.className = 'ag-inline-edit-recovery-banner';
    banner.setAttribute('data-ag-enhancer', '1');
    banner.setAttribute('data-ag-edit-ui', '1');
    banner.setAttribute('data-ag-theme', theme || 'dark');

    const msgEl = document.createElement('div');
    msgEl.textContent = tr(
      '旧对话已撤回，但自动重发失败。为避免丢失你的修改内容，请点击下方按钮复制：',
      'Previous turns were reverted, but auto-resend failed. Copy your edited text below so it is not lost:'
    );

    const acts = document.createElement('div');
    acts.className = 'ag-inline-edit-recovery-acts';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ag-inline-edit-submit';
    copyBtn.textContent = tr('复制修改内容', 'Copy Edited Text');
    copyBtn.addEventListener('click', async () => {
      const ok = await copyToClipboard(text);
      showQuickToast(
        ok ? tr('已复制到剪贴板，粘贴到输入框即可发送', 'Copied to clipboard—paste into the composer') : tr('复制受限，请手动全选下方草稿', 'Copy failed'),
        { isError: !ok, durationMs: 5000 }
      );
      if (ok) safeRemove(banner);
    });
    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'ag-inline-edit-cancel';
    dismissBtn.textContent = tr('关闭', 'Dismiss');
    dismissBtn.addEventListener('click', () => safeRemove(banner));
    acts.appendChild(dismissBtn);
    acts.appendChild(copyBtn);

    banner.appendChild(msgEl);
    banner.appendChild(acts);
    document.body.appendChild(banner);
  }

  function openInlineEditForStep(stepEl) {
    if (!inlineMessageEditEnabled || !stepEl) return;
    if (inlineEditSubmitting) {
      showQuickToast(tr('正在处理上一条重发，请稍候…', 'Previous resend is still in progress…'));
      return;
    }
    ensureDocStyle();
    closeInlineEditBox();
    const info = inspectUserStepFiber(stepEl);
    if (!info.cascadeId || info.stepIndex === null || typeof info.stepHandler?.revertToIndex !== 'function') {
      showQuickToast(tr('当前消息暂不支持原地编辑', 'This message cannot be edited right now'));
      return;
    }
    const { host } = getMeterHostAndShadow();
    const theme = resolveSurfaceTheme(host);
    const initialLocCid = getSessionIdFromLocation() || '';

    const box = document.createElement('div');
    box.id = INLINE_EDIT_BOX_ID;
    box.setAttribute('data-ag-enhancer', '1');
    box.setAttribute('data-ag-edit-ui', '1');
    box.setAttribute('data-ag-theme', theme);

    const tip = document.createElement('div');
    tip.className = 'ag-inline-edit-tip';
    tip.textContent = tr(
      '重发会撤回此条之后的全部对话记录，再按新内容重新生成（默认保留本地代码改动）',
      'Resending reverts this turn and all later messages before regenerating (keeps local files by default)'
    );

    const ta = document.createElement('textarea');
    ta.className = 'ag-inline-edit-ta';
    ta.setAttribute('aria-label', tr('编辑已发消息内容', 'Edit sent message'));
    ta.value = info.rawText || '';

    const errEl = document.createElement('div');
    errEl.className = 'ag-inline-edit-err';
    errEl.hidden = true;

    const bar = document.createElement('div');
    bar.className = 'ag-inline-edit-bar';

    const optLbl = document.createElement('label');
    optLbl.className = 'ag-inline-edit-opt';
    const chkOnlyConv = document.createElement('input');
    chkOnlyConv.type = 'checkbox';
    chkOnlyConv.checked = true;
    const optTxt = document.createElement('span');
    optTxt.textContent = tr(
      '仅撤回对话记录，保留本地代码改动（取消勾选将同时回滚文件）',
      'Revert conversation only and keep local file edits (uncheck to also roll back files)'
    );
    optLbl.appendChild(chkOnlyConv);
    optLbl.appendChild(optTxt);

    const btns = document.createElement('div');
    btns.className = 'ag-inline-edit-btns';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ag-inline-edit-cancel';
    cancelBtn.title = tr('取消 (Esc)', 'Cancel (Esc)');
    cancelBtn.textContent = tr('取消', 'Cancel');
    cancelBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeInlineEditBox();
    });

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'ag-inline-edit-submit';
    submitBtn.title = tr('保存并重发 (⌘/Ctrl+Enter)', 'Save & Resend (⌘/Ctrl+Enter)');
    submitBtn.textContent = tr('保存并重发', 'Save & Resend');

    let dangerConfirmArmed = false;
    let hasReverted = false;

    const resetDangerConfirm = () => {
      if (!dangerConfirmArmed) return;
      dangerConfirmArmed = false;
      submitBtn.removeAttribute('data-danger-confirm');
      submitBtn.textContent = tr('保存并重发', 'Save & Resend');
      if (errEl.getAttribute('data-danger-warn') === '1') {
        errEl.hidden = true;
        errEl.removeAttribute('data-danger-warn');
      }
    };

    chkOnlyConv.addEventListener('change', () => {
      if (chkOnlyConv.checked) resetDangerConfirm();
    });
    ta.addEventListener('input', resetDangerConfirm);

    const setControlsDisabled = (disabled) => {
      ta.disabled = disabled;
      chkOnlyConv.disabled = disabled;
      cancelBtn.disabled = disabled;
      submitBtn.disabled = disabled;
    };

    const handleSubmit = async () => {
      if (inlineEditSubmitting) return;
      const nextText = String(ta.value || '').trim();
      if (!nextText) {
        errEl.hidden = false;
        errEl.removeAttribute('data-danger-warn');
        errEl.textContent = tr('消息内容不能为空', 'Message cannot be empty');
        return;
      }
      const curLocCid = getSessionIdFromLocation() || '';
      if ((initialLocCid && curLocCid && curLocCid !== initialLocCid) || ('isConnected' in stepEl && !stepEl.isConnected && !hasReverted)) {
        errEl.hidden = false;
        errEl.removeAttribute('data-danger-warn');
        errEl.textContent = tr('当前已切换到其他会话，为防止误撤回已中止操作', 'Switched to another conversation—aborted to prevent accidental revert');
        return;
      }
      if (!hasReverted && isAssistantBusy()) {
        errEl.hidden = false;
        errEl.removeAttribute('data-danger-warn');
        errEl.textContent = tr('智能体正在生成中，请等当前回复结束后再编辑重发', 'Assistant is currently busy—wait until it finishes before editing');
        return;
      }
      const conversationOnly = Boolean(chkOnlyConv.checked);
      if (!hasReverted && !conversationOnly && !dangerConfirmArmed) {
        dangerConfirmArmed = true;
        submitBtn.setAttribute('data-danger-confirm', '1');
        submitBtn.textContent = tr('确认同时回滚本地代码并重发', 'Confirm Rollback Files & Resend');
        errEl.hidden = false;
        errEl.setAttribute('data-danger-warn', '1');
        errEl.textContent = tr(
          '警告：已取消「仅撤回对话」，确认后将连同此轮之后的本地文件修改一并回滚！请再次点击确认。',
          'Warning: Local file edits after this turn will also be rolled back. Click again to confirm.'
        );
        return;
      }

      inlineEditSubmitting = true;
      setControlsDisabled(true);
      submitBtn.textContent = tr('重发中…', 'Resending…');
      errEl.hidden = true;
      errEl.removeAttribute('data-danger-warn');

      try {
        try { sessionStorage?.setItem?.('ag_inline_edit_recovery', nextText); } catch {}

        if (!hasReverted) {
          try {
            // Antigravity 官方 GTb 语义：revertToIndex(cid, E) 保留 0..E、删除 E+1..；撤回消息 info.stepIndex 本身需传 info.stepIndex - 1
            const revertTargetIdx = info.stepIndex - 1;
            await info.stepHandler.revertToIndex(info.cascadeId, revertTargetIdx, {
              conversationOnly
            });
            hasReverted = true;
          } catch {
            submitBtn.textContent = dangerConfirmArmed
              ? tr('确认同时回滚本地代码并重发', 'Confirm Rollback Files & Resend')
              : tr('保存并重发', 'Save & Resend');
            errEl.hidden = false;
            errEl.textContent = tr(
              '未能撤回这条对话，原记录和本地代码均未受影响，请稍后重试',
              'Could not revert this turn. Your conversation and local files are unchanged—please retry.'
            );
            return;
          }
          if ('isConnected' in stepEl) {
            const waitDeadline = Date.now() + 350;
            while (stepEl.isConnected && Date.now() < waitDeadline) {
              await new Promise(r => setTimeout(r, 25));
            }
            await new Promise(r => setTimeout(r, 80));
          } else {
            await new Promise(r => setTimeout(r, 20));
          }
        }

        try {
          const prevComposerDraft = getComposerDraftText();
          if (prevComposerDraft && prevComposerDraft !== nextText) {
            try { sessionStorage?.setItem?.('ag_inline_edit_prev_composer', prevComposerDraft); } catch {}
          }
          const filled = await fillComposerText(nextText, { preserveNewlines: true });
          if (!filled) {
            throw new Error(tr('未找到可用的聊天输入框', 'Composer input unavailable'));
          }
          const sent = await submitCurrentComposer({ allowEnterFallback: true, checkBusyOnEnter: false });
          if (!sent?.ok) {
            throw new Error(sent?.error || tr('发送触发未成功', 'Send trigger failed'));
          }
          try { sessionStorage?.removeItem?.('ag_inline_edit_recovery'); } catch {}
          closeInlineEditBox(true);
        } catch (err) {
          submitBtn.textContent = tr('重新发送', 'Retry Send');
          const detail = String(err?.message || '').trim();
          const msg = detail
            ? tr(`发送失败（已保留编辑草稿）：${detail}`, `Send failed (draft kept): ${detail}`)
            : tr('发送失败（已保留编辑草稿）', 'Send failed (draft kept)');
          errEl.hidden = false;
          errEl.textContent = msg;
          if (stepEl.isConnected === false) {
            const copied = await copyToClipboard(nextText);
            if (copied) {
              showQuickToast(
                tr('旧对话已撤回，但自动重发失败；修改后的内容已复制到剪贴板，粘贴到输入框即可发送', 'Previous turns were reverted, but auto-send failed. Your edited text was copied to the clipboard—paste and send it.'),
                { isError: true, durationMs: 7000 }
              );
            } else {
              showQuickToast(
                tr('旧对话已撤回，但自动重发失败；请点击右下角浮条复制你的修改内容', 'Previous turns were reverted, but auto-send failed. Use the recovery banner to copy your text.'),
                { isError: true, durationMs: 7000 }
              );
              showInlineEditRecoveryBanner(nextText, theme);
            }
          } else {
            showQuickToast(msg, { isError: true, durationMs: 7000 });
          }
        }
      } finally {
        inlineEditSubmitting = false;
        setControlsDisabled(false);
      }
    };

    submitBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      return handleSubmit();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const pgrpMenu = document.getElementById(SIDEBAR_PGRP_MENU_ID);
        const pgrpModal = document.getElementById(SIDEBAR_PGRP_MODAL_ID);
        if (pgrpMenu || pgrpModal) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          closeSidebarProjectGroupPopovers(!pgrpModal);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeInlineEditBox();
      }
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const pgrpMenu = document.getElementById(SIDEBAR_PGRP_MENU_ID);
        const pgrpModal = document.getElementById(SIDEBAR_PGRP_MODAL_ID);
        if (pgrpMenu || pgrpModal) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          closeSidebarProjectGroupPopovers(!pgrpModal);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeInlineEditBox();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        void handleSubmit();
      }
    });

    btns.appendChild(cancelBtn);
    btns.appendChild(submitBtn);
    bar.appendChild(optLbl);
    bar.appendChild(btns);
    box.appendChild(tip);
    box.appendChild(ta);
    box.appendChild(errEl);
    box.appendChild(bar);
    stepEl.appendChild(box);
    try { box.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); } catch {}
    setTimeout(() => {
      try {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      } catch {}
    }, 10);
  }

  function scanInlineMessageEditButtons() {
    if (!inlineMessageEditEnabled) {
      clearInlineEditUi();
      return;
    }
    if (!document.querySelectorAll) return;
    ensureDocStyle();
    const actionBars = Array.from(document.querySelectorAll('[data-testid="user-message-actions"]'));
    const editLabel = tr('编辑并重发', 'Edit & Resend');
    for (const bar of actionBars) {
      const existingBtn = bar.querySelector?.('.ag-inline-edit-btn');
      if (existingBtn) {
        if (existingBtn.getAttribute?.('aria-label') !== editLabel) {
          existingBtn.setAttribute?.('aria-label', editLabel);
        }
        continue;
      }
      const stepEl = bar.closest?.('[data-testid="user-input-step"]');
      if (!stepEl) continue;
      const info = inspectUserStepFiber(stepEl);
      if (info.stepHandler?.isViewOnlyMode?.()) continue;
      if (!info.cascadeId || info.stepIndex === null || typeof info.stepHandler?.revertToIndex !== 'function') continue;

      const hostGroup = bar.querySelector?.('div.flex') || bar;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-inline-edit-btn';
      btn.setAttribute('data-ag-enhancer', '1');
      btn.setAttribute('data-ag-edit-ui', '1');
      btn.setAttribute('aria-label', editLabel);
      btn.innerHTML = '<svg viewBox="0 0 24 24" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>';
      const showEditTip = () => showTurnFooterTooltip(btn, {
        kind: 'compact',
        text: tr('编辑并重发（默认仅撤回对话，保留本地代码改动）', 'Edit & Resend (reverts conversation only by default)')
      });
      const hideEditTip = () => {
        if (turnFooterTooltipAnchor === btn) hideTurnFooterTooltip();
      };
      btn.addEventListener('mouseenter', showEditTip);
      btn.addEventListener('focus', showEditTip);
      btn.addEventListener('mouseleave', hideEditTip);
      btn.addEventListener('blur', hideEditTip);
      btn.addEventListener('click', (e) => {
        hideTurnFooterTooltip();
        e.preventDefault();
        e.stopPropagation();
        openInlineEditForStep(stepEl);
      });
      hostGroup.appendChild(btn);
    }
  }

  // ---- 3) 每轮回复底部极简耗费统计条 ----
  const TURN_STATS_CACHE_MAX = 32;
  const turnStatsCache = new Map();
  const turnStatsInFlight = new Map();
  let lastTurnStatsFetchAt = 0;
  let turnStatsPollIntervalMs = 5000;
  let lastTurnFooterCid = '';
  let turnFooterTooltipAnchor = null;

  function clearDomChildren(el) {
    if (!el) return;
    while (el.firstChild) safeRemove(el.firstChild);
    if (Array.isArray(el.children) && el.children.length > 0) {
      for (const child of Array.from(el.children)) safeRemove(child);
    }
    el.textContent = '';
  }

  function hideTurnFooterTooltip() {
    turnFooterTooltipAnchor = null;
    const tip = document.getElementById?.(TURN_FOOTER_TOOLTIP_ID);
    if (tip) tip.hidden = true;
  }

  function ensureTurnFooterTooltipEl() {
    let tip = document.getElementById?.(TURN_FOOTER_TOOLTIP_ID);
    if (!tip) {
      tip = document.createElement('div');
      tip.id = TURN_FOOTER_TOOLTIP_ID;
      tip.setAttribute('role', 'tooltip');
      tip.setAttribute('data-ag-enhancer', '1');
      tip.hidden = true;
      (document.body || document.documentElement)?.appendChild(tip);
    }
    return tip;
  }

  function clearTipChildren(tip) {
    clearDomChildren(tip);
  }

  function addTurnTooltipRow(grid, label, value) {
    const row = document.createElement('div');
    row.className = 'ag-tftip-row';
    const kEl = document.createElement('span');
    kEl.className = 'ag-tftip-k';
    kEl.textContent = label;
    const vEl = document.createElement('span');
    vEl.className = 'ag-tftip-v';
    vEl.textContent = value;
    row.appendChild(kEl);
    row.appendChild(vEl);
    grid.appendChild(row);
  }

  function positionTurnFooterTooltip(tip, anchorEl) {
    try {
      if (typeof anchorEl?.getBoundingClientRect !== 'function') return;
      const rect = anchorEl.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const tipW = tip.offsetWidth || 260;
      const tipH = tip.offsetHeight || 110;
      let left = Math.max(12, Math.min(vw - tipW - 12, Math.round(rect.left || 12)));
      const spaceAbove = Math.max(0, Math.round((rect.top || 0) - 8));
      const spaceBelow = Math.max(0, Math.round(vh - (rect.bottom || 0) - 8));
      let top;
      if (spaceAbove >= tipH + 7 || spaceAbove >= spaceBelow) {
        top = Math.round((rect.top || 0) - tipH - 7);
      } else {
        top = Math.round((rect.bottom || 0) + 7);
      }
      if (top < 8 || top + tipH > vh - 8) {
        const altTop = Math.max(8, Math.min(vh - tipH - 8, Math.round((rect.top || 0) - Math.round(tipH / 2))));
        if ((rect.right || 0) + tipW + 16 <= vw) {
          left = Math.round((rect.right || 0) + 8);
          top = altTop;
        } else if ((rect.left || 0) - tipW - 16 >= 8) {
          left = Math.round((rect.left || 0) - tipW - 8);
          top = altTop;
        } else {
          top = spaceBelow >= spaceAbove
            ? Math.min(vh - tipH - 8, Math.round((rect.bottom || 0) + 7))
            : Math.max(8, Math.round((rect.top || 0) - tipH - 7));
          top = Math.max(8, Math.min(vh - tipH - 8, top));
        }
      }
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    } catch {}
  }

  function formatTurnDuration(secVal) {
    const sec = Math.max(0, Number(secVal) || 0);
    if (sec >= 60) {
      const m = Math.floor(sec / 60);
      const s = Math.round(sec % 60);
      return tr(`${m}分${s}秒`, `${m}m ${s}s`);
    }
    return `${Number(sec.toFixed(1))}s`;
  }

  function showTurnFooterTooltip(anchorEl, payload) {
    if (disposed || !anchorEl || !payload) return;
    ensureDocStyle();
    const { host } = getMeterHostAndShadow();
    const theme = resolveHostTheme(host);
    const tip = ensureTurnFooterTooltipEl();
    clearTipChildren(tip);

    if (payload.kind === 'compact') {
      tip.setAttribute('data-mode', 'compact');
      const compactDiv = document.createElement('div');
      compactDiv.className = 'ag-tftip-compact';
      compactDiv.textContent = String(payload.text || '');
      tip.appendChild(compactDiv);
    } else if (payload.kind === 'turn' && payload.stat) {
      const stat = payload.stat;
      tip.removeAttribute?.('data-mode');

      const head = document.createElement('div');
      head.className = 'ag-tftip-head';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'ag-tftip-title';
      titleSpan.textContent = stat.model || tr('未知模型', 'Unknown model');
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'ag-tftip-badge';
      badgeSpan.textContent = tr(
        `${stat.callCount} 次调用`,
        `${stat.callCount} ${stat.callCount === 1 ? 'call' : 'calls'}`
      );
      head.appendChild(titleSpan);
      head.appendChild(badgeSpan);
      tip.appendChild(head);

      if (Array.isArray(stat.models) && stat.models.length > 0 && (stat.isOrchestrator || stat.models.length > 1)) {
        const subList = document.createElement('div');
        subList.className = 'ag-tftip-sublist';
        const MAX_SUB_MODELS = 6;
        const shownModels = stat.models.slice(0, MAX_SUB_MODELS);
        for (const subM of shownModels) {
          const subRow = document.createElement('div');
          subRow.className = 'ag-tftip-subrow';
          const nameSpan = document.createElement('span');
          nameSpan.className = 'ag-tftip-subname';
          nameSpan.textContent = `${subM.model || tr('未知模型', 'Unknown model')} ×${subM.callCount}`;
          const valSpan = document.createElement('span');
          valSpan.className = 'ag-tftip-subval';
          valSpan.textContent = tr(
            `入 ${formatCompactK(subM.inputTokens)} / 出 ${formatCompactK(subM.outputTokens)}`,
            `In ${formatCompactK(subM.inputTokens)} / Out ${formatCompactK(subM.outputTokens)}`
          );
          subRow.appendChild(nameSpan);
          subRow.appendChild(valSpan);
          subList.appendChild(subRow);
        }
        if (stat.models.length > MAX_SUB_MODELS) {
          const rest = stat.models.length - MAX_SUB_MODELS;
          const moreRow = document.createElement('div');
          moreRow.className = 'ag-tftip-subrow';
          const moreSpan = document.createElement('span');
          moreSpan.className = 'ag-tftip-subval';
          moreSpan.textContent = tr(`另有 ${rest} 个子模型调用`, `+${rest} more model(s)`);
          moreRow.appendChild(moreSpan);
          subList.appendChild(moreRow);
        }
        tip.appendChild(subList);
      }

      const grid = document.createElement('div');
      grid.className = 'ag-tftip-grid';
      const inputNum = Number(stat.inputTokens) || 0;
      const cachedNum = Number(stat.cachedTokens) || 0;
      const inputVal = (stat.cacheHitRate !== null && stat.cacheHitRate !== undefined)
        ? tr(`${inputNum.toLocaleString()}（含缓存 ${cachedNum.toLocaleString()} · ${stat.cacheHitRate}%）`, `${inputNum.toLocaleString()} (cached ${cachedNum.toLocaleString()} · ${stat.cacheHitRate}%)`)
        : (cachedNum > 0
          ? tr(`${inputNum.toLocaleString()}（含缓存 ${cachedNum.toLocaleString()}）`, `${inputNum.toLocaleString()} (cached ${cachedNum.toLocaleString()})`)
          : inputNum.toLocaleString());
      addTurnTooltipRow(grid, tr('输入', 'Input'), inputVal);

      const outputNum = Number(stat.outputTokens) || 0;
      const thinkingNum = Number(stat.thinkingTokens) || 0;
      const outputVal = thinkingNum > 0
        ? tr(`${outputNum.toLocaleString()}（含思考 ${thinkingNum.toLocaleString()}）`, `${outputNum.toLocaleString()} (thinking ${thinkingNum.toLocaleString()})`)
        : outputNum.toLocaleString();
      addTurnTooltipRow(grid, tr('输出', 'Output'), outputVal);

      if (stat.tps && stat.durationSec > 0) {
        addTurnTooltipRow(grid, tr('速率 / 耗时', 'Speed / Time'), `${stat.tps} tok/s · ${formatTurnDuration(stat.durationSec)}`);
      } else if (stat.durationSec > 0) {
        addTurnTooltipRow(grid, tr('耗时', 'Duration'), formatTurnDuration(stat.durationSec));
      }
      if (showApiReferenceCostPref && (stat.isPriced || stat.partialPriced)) {
        const costLabel = stat.partialPriced
          ? tr('API 参考费用（部分计价）', 'API ref cost (partial)')
          : tr('API 参考费用', 'API ref cost');
        const costStr = `${stat.partialPriced ? '≈' : ''}${formatTurnCostLabel(stat.costUSD, { compact: false })}`;
        addTurnTooltipRow(grid, costLabel, costStr);
      }
      tip.appendChild(grid);
    } else {
      return;
    }

    tip.setAttribute('data-ag-theme', theme);
    tip.hidden = false;
    turnFooterTooltipAnchor = anchorEl;
    positionTurnFooterTooltip(tip, anchorEl);
  }

  function clearTurnFooterUi() {
    hideTurnFooterTooltip();
    document.querySelectorAll?.('[data-ag-turn-footer="1"]').forEach(safeRemove);
  }

  function formatCompactK(num) {
    const n = Math.max(0, Number(num) || 0);
    if (n >= 999950) return `${(n / 1000000).toFixed(2)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
    return String(n);
  }

  function formatTurnCostLabel(costUSD, opts = {}) {
    const usd = Number(costUSD) || 0;
    const usdStr = usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
    try {
      const plan = window.__AGContextMeter?.getPlanSettings?.();
      const core = globalThis.__AGContextMeterCore;
      if (plan?.currency === 'CNY' && typeof core?.convertToCNY === 'function') {
        const cny = Number(core.convertToCNY(usd)) || 0;
        const cnyStr = cny < 0.01 ? `¥${cny.toFixed(4)}` : `¥${cny.toFixed(2)}`;
        return opts.compact ? cnyStr : `${cnyStr} (${usdStr})`;
      }
    } catch {}
    return usdStr;
  }

  function findPrecedingUserStep(respEl) {
    let cur = respEl?.previousElementSibling;
    let guard = 0;
    while (cur && guard < 12) {
      guard++;
      if (cur.getAttribute?.('data-testid') === 'user-input-step' || cur.matches?.('[data-testid="user-input-step"]')) return cur;
      const inner = cur.querySelector?.('[data-testid="user-input-step"]');
      if (inner) return inner;
      if (cur.getAttribute?.('data-testid') === 'agent-response' || cur.matches?.('[data-testid="agent-response"]')) break;
      cur = cur.previousElementSibling;
    }
    return null;
  }

  function findTurnStatByRange(turns, stepIdx) {
    if (!Number.isInteger(stepIdx) || stepIdx < 0) return null;
    for (let i = turns.length - 1; i >= 0; i--) {
      const t = turns[i];
      if (stepIdx >= t.startStep && stepIdx <= t.endStep) return t;
    }
    return null;
  }

  function renderTurnFootersForPage(turns) {
    if (!turnFooterStatsEnabled) return;
    if (!Array.isArray(turns) || !turns.length) {
      clearTurnFooterUi();
      return;
    }
    if (!document.querySelectorAll) return;
    ensureDocStyle();

    const byStepIdx = new Map();
    for (const t of turns) {
      if (Number.isInteger(t?.userStepIndex)) byStepIdx.set(t.userStepIndex, t);
    }

    const userStepEls = Array.from(document.querySelectorAll('[data-testid="user-input-step"]'));
    let hasRealFiberIndices = false;
    for (const u of userStepEls) {
      if (inspectUserStepFiber(u).stepIndex !== null) {
        hasRealFiberIndices = true;
        break;
      }
    }

    const resps = Array.from(document.querySelectorAll('[data-testid="agent-response"]'));
    const hasFoldedEarlierTurns = turns.length > resps.length && turns.some(t => Number(t?.userStepIndex) > 0);
    let seqTurn = 0;
    for (const resp of resps) {
      const nextEl = resp.nextElementSibling;
      const isToolbar = Boolean(
        nextEl &&
        (nextEl.tagName === 'FIELDSET' || nextEl.getAttribute?.('aria-label') === 'Response actions' || nextEl.querySelector?.('[data-testid="cascade-system-message-toolbar"]'))
      );
      if (!isToolbar) continue;

      const hostTarget = nextEl.querySelector?.('[data-testid="cascade-system-message-toolbar"]') || nextEl;
      hostTarget.classList?.add?.('ag-turn-footer-host');
      const existing = hostTarget.querySelector?.('[data-ag-turn-footer="1"]');

      const userStep = findPrecedingUserStep(resp);
      let stat = null;
      if (userStep) {
        const info = inspectUserStepFiber(userStep);
        if (info.stepIndex !== null && byStepIdx.has(info.stepIndex)) {
          stat = byStepIdx.get(info.stepIndex);
        }
      }
      if (!stat) {
        const respInfo = inspectUserStepFiber(resp.firstElementChild || resp);
        if (respInfo.stepIndex !== null) {
          stat = byStepIdx.get(respInfo.stepIndex) || findTurnStatByRange(turns, respInfo.stepIndex);
        }
      }
      if (!stat && !hasRealFiberIndices && !hasFoldedEarlierTurns && turns[seqTurn]) {
        stat = turns[seqTurn];
      }
      seqTurn++;
      if (!stat) {
        if (existing) safeRemove(existing);
        continue;
      }

      const sig = `${stat.model}:${stat.callCount}:${stat.inputTokens}:${stat.outputTokens}:${stat.costUSD}:${stat.partialPriced}:${showApiReferenceCostPref}:${uiLang}`;
      if (existing && existing.getAttribute('data-ag-turn-sig') === sig) continue;
      if (existing) {
        if (turnFooterTooltipAnchor === existing) hideTurnFooterTooltip();
        safeRemove(existing);
      }

      const bar = document.createElement('div');
      bar.className = 'ag-turn-footer-bar';
      bar.setAttribute('tabindex', '0');
      bar.setAttribute('data-ag-enhancer', '1');
      bar.setAttribute('data-ag-turn-footer', '1');
      bar.setAttribute('data-ag-turn-sig', sig);

      const parts = [];
      if (stat.model) parts.push(stat.model);
      if (stat.cacheHitRate !== null && stat.cacheHitRate !== undefined) {
        parts.push(tr(`缓存 ${stat.cacheHitRate}%`, `Cache ${stat.cacheHitRate}%`));
      }
      parts.push(tr(
        `入 ${formatCompactK(stat.inputTokens)} / 出 ${formatCompactK(stat.outputTokens)}`,
        `In ${formatCompactK(stat.inputTokens)} / Out ${formatCompactK(stat.outputTokens)}`
      ));
      if (showApiReferenceCostPref && (stat.isPriced || stat.partialPriced)) {
        parts.push(`${stat.partialPriced ? '≈' : ''}${formatTurnCostLabel(stat.costUSD, { compact: true })}`);
      }
      bar.textContent = parts.join(' · ');
      bar.__agTurnStat = stat;
      const showTurnTip = () => showTurnFooterTooltip(bar, { kind: 'turn', stat: bar.__agTurnStat });
      const hideTurnTip = () => {
        if (turnFooterTooltipAnchor === bar) hideTurnFooterTooltip();
      };
      bar.addEventListener('mouseenter', showTurnTip);
      bar.addEventListener('focus', showTurnTip);
      bar.addEventListener('mouseleave', hideTurnTip);
      bar.addEventListener('blur', hideTurnTip);
      bar.addEventListener('mousedown', () => hideTurnFooterTooltip());
      hostTarget.appendChild(bar);
    }
  }

  function setBoundedTurnStatsCache(cid, val) {
    if (turnStatsCache.has(cid)) turnStatsCache.delete(cid);
    turnStatsCache.set(cid, val);
    while (turnStatsCache.size > TURN_STATS_CACHE_MAX) {
      const oldest = turnStatsCache.keys().next().value;
      if (!oldest) break;
      turnStatsCache.delete(oldest);
    }
  }

  async function scanTurnFooterStats(force = false) {
    if (!turnFooterStatsEnabled || disposed) return;
    if (!force && typeof document !== 'undefined' && document.hidden) return;
    const cid = getSessionIdFromLocation() || '';
    if (lastTurnFooterCid && cid !== lastTurnFooterCid) {
      clearTurnFooterUi();
      turnStatsPollIntervalMs = 5000;
      lastTurnStatsFetchAt = 0;
    }
    lastTurnFooterCid = cid;
    if (!cid || !/^[0-9a-fA-F-]{8,64}$/.test(cid)) return;
    const now = Date.now();
    const cached = turnStatsCache.get(cid);
    if (cached?.turns?.length) {
      renderTurnFootersForPage(cached.turns);
    }
    if (!force && now - lastTurnStatsFetchAt < turnStatsPollIntervalMs) return;
    if (turnStatsInFlight.has(cid)) return;
    lastTurnStatsFetchAt = now;
    const p = postToLiveHost('/turn-stats', {
      id: cid,
      knownRevision: cached?.revision || ''
    }).then((res) => {
      if (disposed || !turnFooterStatsEnabled) return;
      if ((getSessionIdFromLocation() || '') !== cid) return;
      if (!res || !res.ok) return;
      if (res.unchanged && cached?.turns) {
        turnStatsPollIntervalMs = Math.min(20000, turnStatsPollIntervalMs * 2);
        renderTurnFootersForPage(cached.turns);
        return;
      }
      if (Array.isArray(res.turns)) {
        const revChanged = !cached || cached.revision !== (res.revision || '');
        turnStatsPollIntervalMs = revChanged ? 5000 : Math.min(20000, turnStatsPollIntervalMs * 2);
        setBoundedTurnStatsCache(cid, { revision: res.revision || '', turns: res.turns });
        renderTurnFootersForPage(res.turns);
      }
    }).finally(() => {
      if (turnStatsInFlight.get(cid) === p) turnStatsInFlight.delete(cid);
    });
    turnStatsInFlight.set(cid, p);
    await p;
  }

  let lastQuotaFetchAt = 0;
  function tickEnhancer() {
    if (disposed) return;
    if (turnFooterTooltipAnchor && turnFooterTooltipAnchor.isConnected === false) {
      hideTurnFooterTooltip();
    }
    applyEnhancerFeatureVisibility();
    ensurePromptOptimizerControls();
    ensureNextStepGhost();
    ensureFileViewerEditor();
    scanHighRiskCommands();
    scanLongFoldables();
    scanNativeSearchOverlay();
    scanInlineMessageEditButtons();
    if (turnFooterStatsEnabled) void scanTurnFooterStats(false);
    if (dockBadgeEnabled) {
      updateDockUnreadTracker(Date.now());
      reportDockStateIfNeeded(false);
    }
    renderQuotaUI();
    guardExpandedThinkingBlocks();
    localizeThinkingShells();
    scheduleLocalization();
    syncSidebarShortcutBadges();
    if (featureFlags.showSidebarFolders !== false && typeof syncSidebarFoldersUi === 'function') {
      syncSidebarFoldersUi();
      if (sidebarFoldersState.folders.some((f) => f.conversationIds.length > 0) && resolveLanguageServerCsrfToken()) {
        const hasNativeRows = Boolean(document.querySelector?.('[data-testid="conversation-row-sidebar"]'));
        const minInterval = hasNativeRows ? 8000 : 4000;
        if (Date.now() - lastCascadeSummaryFetchAt >= minInterval) {
          lastCascadeSummaryFetchAt = Date.now();
          void refreshCascadeTrajectorySummaries();
        }
      }
    }
    if (
      autoPersistZhTitleEnabled &&
      uiLang === 'zh' &&
      !(typeof document !== 'undefined' && document.hidden) &&
      resolveLanguageServerCsrfToken() &&
      Date.now() - lastCascadeSummaryFetchAt >= 10000
    ) {
      lastCascadeSummaryFetchAt = Date.now();
      void refreshCascadeTrajectorySummaries();
    }
    runAutoAcceptTick();
    runAutoCompactTick();
    void tickNewChatModelPolicy();
    if (featureFlags.showTopbarQuota !== false && Date.now() - lastQuotaFetchAt >= 30000) {
      lastQuotaFetchAt = Date.now();
      void refreshQuota();
    }
    if (featureFlags.showTopbarRemote !== false && !remotePopoverOpen && !(typeof document !== 'undefined' && document.hidden) && Date.now() - lastRemoteFetchAt >= 30000) {
      lastRemoteFetchAt = Date.now();
      void refreshRemotePairInfo(false, { lite: true });
    }
  }

  const enhancerTimer = setInterval(tickEnhancer, 1000);

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(enhancerTimer);
    clearRemotePollTimer();
    reportDockOffline();
    if (toastTimer) clearTimeout(toastTimer);
    if (fileCtxToastTimer) {
      clearTimeout(fileCtxToastTimer);
      fileCtxToastTimer = null;
    }
    if (quickAutoSendLockTimer) {
      clearTimeout(quickAutoSendLockTimer);
      quickAutoSendLockTimer = null;
    }
    quickAutoSendInFlight = false;
    quickAutoSendLockUntil = 0;
    if (promptOptState.abortCtrl) {
      try { promptOptState.abortCtrl.abort(); } catch {}
      promptOptState.abortCtrl = null;
    }
    promptOptState.loading = false;
    if (remotePairState.tunnelPollTimer) {
      clearTimeout(remotePairState.tunnelPollTimer);
      remotePairState.tunnelPollTimer = null;
    }
    if (localizeTimer) {
      clearTimeout(localizeTimer);
      localizeTimer = null;
    }
    if (autoZhTitleTimer) {
      clearTimeout(autoZhTitleTimer);
      autoZhTitleTimer = null;
    }
    autoZhTitleInFlight = false;
    autoZhTitleWritingMap.clear();
    if (localizeMutationObserver) {
      localizeMutationObserver.disconnect();
      localizeMutationObserver = null;
    }
    document.removeEventListener('click', onDocClick, true);
    document.removeEventListener('contextmenu', onDocContextMenu, true);
    document.removeEventListener('mousedown', onDocMouseDownForFileMenu, true);
    document.removeEventListener('scroll', onDocScrollForFileMenu, true);
    window.removeEventListener('ag-suite-prefs-changed', onSuitePrefsChanged);
    window.removeEventListener('ag-remote-state-changed', onRemoteStateChanged);
    window.removeEventListener('popstate', onWindowPopStateForFolders);
    window.removeEventListener('click', onWindowClickCapture, true);
    document.removeEventListener('keydown', onDocKeydown, true);
    document.removeEventListener('keyup', onDocKeyup, true);
    document.removeEventListener('input', onDocInput, true);
    document.removeEventListener('compositionstart', onDocCompositionStart, true);
    document.removeEventListener('compositionend', onDocCompositionEnd, true);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('resize', onWindowResize);
    window.removeEventListener('focus', onWindowFocusForDock);
    document.removeEventListener('visibilitychange', onVisibilityChangeForDock);
    window.removeEventListener('beforeunload', onWindowBeforeUnloadForDock);
    syncCmdModifierState(false);
    closeFileContextMenu();
    fileCtxMenuState.statCache.clear();
    safeRemove(document.getElementById(FILE_CTX_MENU_ID));
    safeRemove(document.getElementById(FILE_CTX_TOAST_ID));
    hideNextStepGhost();
    hideQuickBarTooltip();
    hideTurnFooterTooltip();
    safeRemove(document.getElementById(NEXT_STEP_TOOLTIP_ID));
    safeRemove(document.getElementById(QUICK_BAR_TOOLTIP_ID));
    safeRemove(document.getElementById(TURN_FOOTER_TOOLTIP_ID));
    safeRemove(document.getElementById(NEXT_STEP_GHOST_ID));
    safeRemove(document.getElementById(PROMPT_OPT_WRAP_ID));
    if (fileEditorState.active) exitFileEditor(false);
    safeRemove(document.getElementById(FILE_EDITOR_CONTROLS_ID));
    safeRemove(document.getElementById(FILE_EDITOR_WRAP_ID));
    if (typeof clearSidebarProjectGroupsUi === 'function') clearSidebarProjectGroupsUi();
    if (typeof clearSidebarFoldersUi === 'function') clearSidebarFoldersUi();
    restoreHiddenViewerChildren();
    try { (globalThis.__AGContextMeter || window.__AGContextMeter)?.setHostElevated?.(false); } catch {}
    const { sr } = getMeterHostAndShadow();
    if (sr) {
      safeRemove(sr.getElementById(REMOTE_BADGE_ID));
      safeRemove(sr.getElementById(REMOTE_POPOVER_ID));
      safeRemove(sr.getElementById(QUOTA_BADGE_ID));
      safeRemove(sr.getElementById(QUOTA_POPOVER_ID));
      safeRemove(sr.getElementById(QUOTA_STYLE_ID));
    }
    safeRemove(document.getElementById(QUICK_BAR_ID));
    safeRemove(document.getElementById(CHAT_NAV_ID));
    clearAllLongFolds();
    clearSearchEnhancerUi();
    clearInlineEditUi();
    clearTurnFooterUi();
    turnStatsCache.clear();
    turnStatsInFlight.clear();
    inlineEditSubmitting = false;
    document.querySelectorAll('.ag-risk-banner').forEach(safeRemove);
    document.querySelectorAll('[data-ag-risk-card]').forEach((el) => el.removeAttribute('data-ag-risk-card'));
    document.querySelectorAll('[data-ag-shortcut]').forEach((el) => el.removeAttribute('data-ag-shortcut'));
    safeRemove(document.getElementById(DOC_STYLE_ID));
    autoCompactState.inFlightMap.clear();
    autoCompactState.lastFiredMap.clear();
  }

  // ==================== 手机端极速遥控面板数据桥接 (v1.6.9) ====================

  const MOBILE_APPROVE_RE = /^(?:proceed|accept(?:\s+all|\s+changes|\s+step)?|allow(?:\s+once|\s+always|\s+all|\s+for\s+(?:this\s+)?session)?|run(?:\s+command)?|approve|confirm|submit|continue|继续|接受|全部接受|接受更改|接受此步骤|允许|允许一次|允许本次|始终允许|本会话允许|运行|批准|确认|提交)(?:\s*(?:\([^)]+\)|[↵↩⏎]|enter))*$/i;
  const MOBILE_REJECT_RE = /^(?:reject|deny|cancel|discard|decline|abort|skip|拒绝|取消|丢弃|中止|跳过)(?:\s*(?:\([^)]+\)|[↵↩⏎]|esc))*$/i;

  function findApprovalCandidateButtons() {
    const container = document.querySelector('main') || document.body;
    if (!container) return [];
    const results = [];
    const buttons = container.querySelectorAll('button');
    for (const btn of buttons) {
      if (btn.closest(`#${QUICK_BAR_ID}, #${CHAT_NAV_ID}, #${METER_HOST_ID}, #${FILE_CTX_MENU_ID}, #${TRANSCRIPT_SEARCH_MODAL_ID}, #${NATIVE_SEARCH_PANEL_ID}, #${INLINE_EDIT_BOX_ID}, [data-ag-enhancer], .surface-composer, .ag-fold-bar, [data-ag-fold-ui="1"], [data-agy-hans-ui], [data-agy-context-capsule], [data-testid="thinking-collapsible-trigger"], [data-testid="conversation-row-sidebar"], [data-testid="interaction-takeover-card"], [data-testid="ask-question-entry-readonly"]`)) {
        continue;
      }
      if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
      if (btn.offsetWidth <= 0 || btn.offsetHeight <= 0) continue;
      const label = (btn.textContent || '').replace(/\s+/g, ' ').trim();
      if (!label || label.length > 32) continue;

      let kind = '';
      if (MOBILE_REJECT_RE.test(label)) {
        kind = 'reject';
      } else if (MOBILE_APPROVE_RE.test(label)) {
        kind = 'approve';
      }
      if (!kind) continue;

      const cardScope = btn.closest('[data-testid="turn-cards-container"], [data-testid="agent-response"], [role="dialog"], [data-testid="tool-group-collapsible"]') || btn.parentElement?.parentElement;
      const riskEl = cardScope ? ((typeof cardScope.matches === 'function' && cardScope.matches('[data-ag-risk-card="high"]')) ? cardScope : cardScope.querySelector?.('[data-ag-risk-card="high"]')) : null;
      const riskBanner = cardScope?.querySelector('.ag-risk-banner');
      const highRisk = Boolean(riskEl || riskBanner);
      const riskText = (riskBanner?.textContent || '').trim();

      let contextText = '';
      if (cardScope) {
        const codeNode = cardScope.querySelector('pre, code');
        const rawCtx = (codeNode?.textContent || cardScope.innerText || '').replace(/\s+/g, ' ').trim();
        contextText = rawCtx.slice(0, 240);
      }

      results.push({ btn, label, kind, highRisk, riskText, contextText });
    }
    return results;
  }

  function collectPendingApprovals() {
    return findApprovalCandidateButtons().map((item, index) => ({
      index,
      label: item.label,
      kind: item.kind,
      highRisk: item.highRisk,
      riskText: item.riskText,
      contextText: item.contextText
    }));
  }

  function isExcludedSuiteOrNavNode(el) {
    if (!el || typeof el.closest !== 'function') return true;
    return Boolean(el.closest(
      `#${QUICK_BAR_ID}, #${CHAT_NAV_ID}, #${METER_HOST_ID}, #${TRANSCRIPT_SEARCH_MODAL_ID}, #${NATIVE_SEARCH_PANEL_ID}, #${INLINE_EDIT_BOX_ID}, [data-ag-enhancer], .surface-composer, [data-agy-hans-ui], [data-agy-context-capsule], [data-testid="conversation-row-sidebar"], [data-testid="settings-sidebar"], .settings-modal-backdrop`
    ));
  }

  function isInsideTakeoverPromptCard(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('[data-testid="interaction-takeover-card"], [data-testid="ask-question-card"], [data-testid="user-question-card"], [data-testid="inline-permission-card"]'));
  }

  function isExcludedPromptNode(el) {
    if (!el || typeof el.closest !== 'function') return true;
    if (el.closest(
      `#${QUICK_BAR_ID}, #${CHAT_NAV_ID}, #${METER_HOST_ID}, #${TRANSCRIPT_SEARCH_MODAL_ID}, #${NATIVE_SEARCH_PANEL_ID}, #${INLINE_EDIT_BOX_ID}, [data-ag-enhancer], [data-agy-hans-ui], [data-agy-context-capsule], [data-testid="conversation-row-sidebar"], [data-testid="settings-sidebar"], .settings-modal-backdrop`
    )) {
      return true;
    }
    if (!isInsideTakeoverPromptCard(el) && el.closest('.surface-composer')) {
      return true;
    }
    return false;
  }

  function isVisiblePromptControl(el) {
    if (!el) return false;
    if (el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
    if (typeof el.offsetWidth === 'number' && typeof el.offsetHeight === 'number') {
      if (el.offsetWidth <= 0 && el.offsetHeight <= 0) {
        const isNativeInput = el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox');
        if (!isNativeInput) return false;
      }
    }
    return true;
  }

  function isReadonlyAskQuestionNode(el) {
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('[data-testid="ask-question-entry-readonly"]'));
  }

  function isTakeoverAuxControlButton(btn) {
    if (!btn) return false;
    const tid = String(btn.getAttribute?.('data-testid') || '').trim();
    if (
      tid === 'ask-question-collapse-button'
      || tid === 'ask-question-dismiss-button'
      || tid === 'ask-question-writein-mic'
      || tid === 'subagent-permission-source'
    ) {
      return true;
    }
    if (btn.closest?.('[data-testid="ask-question-collapse-button"], [data-testid="ask-question-dismiss-button"], [data-testid="ask-question-writein-mic"], [data-testid="subagent-permission-source"]')) {
      return true;
    }
    const aria = String(btn.getAttribute?.('aria-label') || '').trim().toLowerCase();
    return aria === 'previous question'
      || aria === 'next question'
      || aria === 'collapse questionnaire'
      || aria === 'expand questionnaire'
      || aria === 'cancel questionnaire';
  }

  function isWriteInOptionControl(ctrl) {
    if (!ctrl) return false;
    const val = String(ctrl.value ?? ctrl.getAttribute?.('value') ?? '').trim();
    const id = String(ctrl.id || ctrl.getAttribute?.('id') || '').trim();
    return val === '__write_in__' || id.endsWith('-__write_in__');
  }

  function cleanPromptButtonLabel(raw) {
    return String(raw || '')
      .replace(/\s+/g, ' ')
      .replace(/\s*[↵↩⏎]+\s*$/g, '')
      .trim();
  }

  function readTakeoverProgressText(root) {
    if (!root || typeof root.querySelector !== 'function') return '';
    const el = root.querySelector('[data-testid="ask-question-progress"]');
    if (!el) return '';
    const raw = String(el.textContent || '').replace(/\s+/g, '').trim();
    const m = raw.match(/^(\d+)\/(\d+)$/);
    return m ? `${m[1]}/${m[2]}` : raw.slice(0, 24);
  }

  function normPromptText(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[1-9]\d*(?:[\.\)\s]+|\s+)/, '')
      .replace(/(?:\s*(?:\([^)]+\)|[↵↩⏎]))+$/g, '')
      .trim()
      .toLowerCase();
  }

  function normPromptActionLabel(s) {
    return String(s || '')
      .replace(/\s+/g, ' ')
      .replace(/(?:\s*(?:\([^)]+\)|[↵↩⏎]|enter|esc))+$/gi, '')
      .trim()
      .toLowerCase();
  }

  const PROMPT_SKIP_TEXT_TAGS = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
  const PROMPT_BLOCK_TEXT_TAGS = new Set(['P', 'DIV', 'LI', 'BR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'BLOCKQUOTE']);

  function readCleanPromptText(node, opts = {}) {
    if (!node) return '';
    const skipShortcutBadge = Boolean(opts.skipShortcutBadge);
    const parts = [];
    const walk = (cur, depth) => {
      if (!cur || depth > 64) return;
      if (cur.nodeType === 3) {
        if (cur.nodeValue) parts.push(cur.nodeValue);
        return;
      }
      if (cur.nodeType && cur.nodeType !== 1 && cur.nodeType !== 11) return;
      const tag = String(cur.tagName || '').toUpperCase();
      if (tag && PROMPT_SKIP_TEXT_TAGS.has(tag)) return;
      if (cur.hidden || cur.getAttribute?.('aria-hidden') === 'true') return;
      if (skipShortcutBadge && cur !== node && cur.getAttribute?.('data-testid') === 'ask-question-shortcut-badge') return;
      const children = cur.childNodes;
      if (children && children.length > 0) {
        for (let i = 0; i < children.length; i++) {
          walk(children[i], depth + 1);
        }
        if (tag && PROMPT_BLOCK_TEXT_TAGS.has(tag)) parts.push(' ');
        return;
      }
      if (!tag || !PROMPT_SKIP_TEXT_TAGS.has(tag)) {
        // 兼容极简单测 DOM 桩：直接设置 el.textContent 且未创建 #text childNodes 时
        if ((!cur.children || cur.children.length === 0) && cur.textContent) {
          parts.push(cur.textContent);
          if (tag && PROMPT_BLOCK_TEXT_TAGS.has(tag)) parts.push(' ');
        }
      }
    };
    walk(node, 0);
    return parts.join('').replace(/\s+/g, ' ').trim();
  }

  function readPromptOptionLabel(ctrl, root) {
    if (!ctrl) return '';
    const wrapLabel = typeof ctrl.closest === 'function' ? ctrl.closest('label') : null;
    const optTextEl = wrapLabel?.querySelector?.('[data-testid="ask-question-option-text"]');
    if (optTextEl) {
      const optTxt = readCleanPromptText(optTextEl, { skipShortcutBadge: true });
      if (optTxt) return optTxt;
    }
    const aria = String(ctrl.getAttribute?.('aria-label') || '').trim();
    if (aria) return aria;
    const tag = String(ctrl.tagName || '').toUpperCase();
    if (tag === 'INPUT') {
      if (wrapLabel) {
        const txt = readCleanPromptText(wrapLabel, { skipShortcutBadge: true });
        if (txt) return txt;
      }
      const id = ctrl.getAttribute?.('id');
      if (id && root && typeof root.querySelectorAll === 'function') {
        const labels = Array.from(root.querySelectorAll('label[for]'));
        const lbl = labels.find((candidate) => candidate.getAttribute?.('for') === id) || null;
        const lblOptText = lbl?.querySelector?.('[data-testid="ask-question-option-text"]');
        const txt = readCleanPromptText(lblOptText || lbl, { skipShortcutBadge: true });
        if (txt) return txt;
      }
      const sibTxt = readCleanPromptText(ctrl.parentElement, { skipShortcutBadge: true });
      if (sibTxt) return sibTxt;
    }
    return readCleanPromptText(ctrl, { skipShortcutBadge: true });
  }

  function isPromptControlSelected(ctrl) {
    if (!ctrl) return false;
    if (typeof ctrl.checked === 'boolean' && String(ctrl.tagName || '').toUpperCase() === 'INPUT') {
      return ctrl.checked;
    }
    const ariaChecked = ctrl.getAttribute?.('aria-checked');
    if (ariaChecked === 'true') return true;
    const ariaSelected = ctrl.getAttribute?.('aria-selected');
    if (ariaSelected === 'true') return true;
    return ctrl.getAttribute?.('data-state') === 'checked' || ctrl.getAttribute?.('data-selected') === 'true';
  }

  const PERSISTENT_ALLOW_LABEL_RE = /^(?:allow\s+(?:always|all|for\s+(?:this\s+)?session)|accept\s+all|始终允许|本会话允许|全部接受)(?:\s|$|\()/i;

  function findInteractivePromptCards() {
    const roots = [];
    const seenRoots = new Set();
    const pushRoot = (el) => {
      if (!el || seenRoots.has(el) || isExcludedPromptNode(el) || isReadonlyAskQuestionNode(el)) return;
      seenRoots.add(el);
      roots.push(el);
    };

    // 0. 优先扫描 Antigravity 2.36+ 接管式交互卡片 ([data-testid="interaction-takeover-card"])
    const takeovers = document.querySelectorAll('[data-testid="interaction-takeover-card"]');
    for (const cardEl of takeovers) {
      if (isReadonlyAskQuestionNode(cardEl) || !isVisiblePromptControl(cardEl)) continue;
      pushRoot(cardEl);
    }

    // 1. 先扫描系统确认弹窗 ([role="dialog"], [role="alertdialog"])
    const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
    for (const dlg of dialogs) {
      if (!isVisiblePromptControl(dlg)) continue;
      pushRoot(dlg);
    }

    // 2. 再扫描主对话区内的交互式选择卡片（优先命中外层弹窗/提问卡/表单，避免被内层 radiogroup 截断）
    const main = document.querySelector('main') || document.body;
    if (main) {
      const choiceControls = main.querySelectorAll('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="radiogroup"]');
      for (const ctrl of choiceControls) {
        if (isExcludedPromptNode(ctrl) || isReadonlyAskQuestionNode(ctrl) || isWriteInOptionControl(ctrl)) continue;
        if (ctrl.disabled || ctrl.getAttribute?.('aria-disabled') === 'true') continue;
        const card = ctrl.closest?.('[data-testid="interaction-takeover-card"], [role="dialog"], [role="alertdialog"], [data-testid="ask-question-card"], [data-testid="user-question-card"], form')
          || ctrl.closest?.('[data-testid="turn-cards-container"], [data-testid="agent-response"], [role="radiogroup"]')
          || ctrl.parentElement?.parentElement;
        if (card) pushRoot(card);
      }
      // 2b. 扫描官方编号确认选择卡片（如 "Allow write access to this path?"：含 1..N 编号选项行 + Submit/Skip 等按钮）
      const submitBtns = main.querySelectorAll('button');
      for (const btn of submitBtns) {
        if (isExcludedPromptNode(btn) || isReadonlyAskQuestionNode(btn) || isTakeoverAuxControlButton(btn) || !isVisiblePromptControl(btn)) continue;
        const btnLabel = cleanPromptButtonLabel(readCleanPromptText(btn));
        if (!btnLabel || btnLabel.length > 28 || !/^(?:submit|confirm|allow|approve|skip|continue|提交|确认|允许|跳过|继续)(?:\s*\([^)]+\))?$/i.test(btnLabel)) continue;
        let cur = btn.parentElement;
        for (let depth = 0; cur && cur !== main && cur !== document.body && depth < 6; depth++, cur = cur.parentElement) {
          if (isExcludedPromptNode(cur) || isReadonlyAskQuestionNode(cur)) break;
          const numberedRows = Array.from(cur.querySelectorAll('button, [role="option"], [role="menuitem"], [tabindex]')).filter((el) => {
            if (el === btn || isExcludedPromptNode(el) || isReadonlyAskQuestionNode(el) || !isVisiblePromptControl(el)) return false;
            const txt = readCleanPromptText(el);
            return /^[1-9]\s+\S/.test(txt) && txt.length <= 160;
          });
          if (numberedRows.length >= 2) {
            pushRoot(cur);
            break;
          }
        }
      }
    }

    // 去除被其他候选根容器包含的内层重复容器
    const topRoots = roots.filter((r) => !roots.some((other) => other !== r && typeof other.contains === 'function' && other.contains(r)));

    const cards = [];
    for (const root of topRoots) {
      if (isExcludedPromptNode(root) || isReadonlyAskQuestionNode(root) || !isVisiblePromptControl(root)) continue;
      const isTakeoverCard = root.getAttribute?.('data-testid') === 'interaction-takeover-card'
        || Boolean(root.querySelector?.('[data-testid="ask-question-header-text"], [data-testid="ask-question-option"], [data-testid="inline-permission-card"]'));

      const rawControls = Array.from(root.querySelectorAll(
        'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]'
      )).filter((c) => (
        !isExcludedPromptNode(c)
        && !isReadonlyAskQuestionNode(c)
        && !isWriteInOptionControl(c)
        && !c.disabled
        && c.getAttribute?.('aria-disabled') !== 'true'
      ));

      const options = [];
      const seenOptLabels = new Set();
      const optionElSet = new Set();
      let hasCheckbox = false;
      for (const ctrl of rawControls) {
        const label = readPromptOptionLabel(ctrl, root).slice(0, 160);
        if (!label || seenOptLabels.has(label)) continue;
        seenOptLabels.add(label);
        const isChk = (String(ctrl.tagName || '').toUpperCase() === 'INPUT' && ctrl.type === 'checkbox')
          || ctrl.getAttribute?.('role') === 'checkbox';
        if (isChk) hasCheckbox = true;
        optionElSet.add(ctrl);
        options.push({
          index: options.length,
          optionId: String(ctrl.value ?? ctrl.getAttribute?.('value') ?? '').trim(),
          el: ctrl,
          label,
          selected: isPromptControlSelected(ctrl),
          kind: isChk ? 'checkbox' : 'radio'
        });
      }

      // Takeover 卡片兜底：若控件不使用原生 radio/checkbox，扫描 [data-testid="ask-question-option"]
      if (isTakeoverCard && options.length === 0) {
        const takeoverOpts = Array.from(root.querySelectorAll('[data-testid="ask-question-option"]')).filter((el) => (
          !isExcludedPromptNode(el)
          && !isReadonlyAskQuestionNode(el)
          && !isWriteInOptionControl(el)
          && isVisiblePromptControl(el)
          && !el.disabled
          && el.getAttribute?.('aria-disabled') !== 'true'
        ));
        for (const optEl of takeoverOpts) {
          const textNode = optEl.querySelector?.('[data-testid="ask-question-option-text"]') || optEl;
          const label = readCleanPromptText(textNode, { skipShortcutBadge: true }).slice(0, 160);
          if (!label || seenOptLabels.has(label)) continue;
          seenOptLabels.add(label);
          optionElSet.add(optEl);
          const selected = isPromptControlSelected(optEl)
            || optEl.getAttribute?.('aria-selected') === 'true'
            || optEl.getAttribute?.('data-selected') === 'true';
          options.push({
            index: options.length,
            optionId: String(optEl.value ?? optEl.getAttribute?.('value') ?? '').trim(),
            el: optEl,
            label,
            selected,
            kind: 'radio'
          });
        }
      }

      // 若未找到标准 radio/checkbox，回退提取编号选项行（1 Yes... / 2 Yes... / 3 ...）
      if (options.length < 2 && !isTakeoverCard) {
        const numberedCandidates = Array.from(root.querySelectorAll('button, [role="option"], [role="menuitem"], [tabindex]')).filter((el) => {
          if (isExcludedPromptNode(el) || isReadonlyAskQuestionNode(el) || !isVisiblePromptControl(el)) return false;
          if (el.disabled || el.getAttribute?.('aria-disabled') === 'true') return false;
          const txt = readCleanPromptText(el);
          return /^[1-9]\s+\S/.test(txt) && txt.length <= 160;
        });
        if (numberedCandidates.length >= 2) {
          for (const el of numberedCandidates) {
            const label = readCleanPromptText(el).slice(0, 160);
            if (!label || seenOptLabels.has(label)) continue;
            seenOptLabels.add(label);
            optionElSet.add(el);
            const selected = isPromptControlSelected(el)
              || el.getAttribute?.('aria-selected') === 'true'
              || el.getAttribute?.('data-selected') === 'true'
              || el.getAttribute?.('data-active') === 'true';
            options.push({
              index: options.length,
              optionId: '',
              el,
              label,
              selected,
              kind: 'radio'
            });
          }
        }
      }

      const rawButtons = Array.from(root.querySelectorAll('button')).filter((b) => {
        if (optionElSet.has(b) || isExcludedPromptNode(b) || isReadonlyAskQuestionNode(b) || isTakeoverAuxControlButton(b)) return false;
        if (!isVisiblePromptControl(b)) return false;
        const isBtnDisabled = Boolean(b.disabled || b.getAttribute?.('aria-disabled') === 'true');
        // 若卡片内有可用选项（如待勾选后才启用的 Submit 按钮），保留初始禁用的提交/确认按钮；纯弹窗无选项时仍过滤禁用按钮
        if (isBtnDisabled && options.length < (isTakeoverCard ? 1 : 2)) return false;
        const r = b.getAttribute?.('role');
        if (r === 'radio' || r === 'checkbox') return false;
        const lbl = readCleanPromptText(b);
        return Boolean(lbl && lbl.length <= 48);
      });

      const actions = [];
      const seenBtnLabels = new Set();
      for (const btn of rawButtons) {
        const rawLabel = readCleanPromptText(btn);
        if (!rawLabel) continue;
        const btnTestId = String(btn.getAttribute?.('data-testid') || '').trim();
        const isContinueBtn = btnTestId === 'interaction-continue-button';
        const isSkipBtn = btnTestId === 'interaction-skip-button'
          || btnTestId === 'inline-permission-deny'
          || /^(?:skip|跳过)(?:\s*(?:\([^)]+\)|esc))?$/i.test(rawLabel);
        const label = (isTakeoverCard && (isContinueBtn || isSkipBtn))
          ? (cleanPromptButtonLabel(rawLabel) || rawLabel)
          : rawLabel;
        if (!label || seenBtnLabels.has(label)) continue;
        seenBtnLabels.add(label);
        let kind = 'secondary';
        if (isSkipBtn || MOBILE_REJECT_RE.test(rawLabel)) kind = 'reject';
        else if (isContinueBtn || MOBILE_APPROVE_RE.test(rawLabel) || btn.getAttribute?.('type') === 'submit') kind = 'primary';
        const btnDisabled = Boolean(btn.disabled || btn.getAttribute?.('aria-disabled') === 'true');
        const isPersistentAllow = kind === 'primary' && PERSISTENT_ALLOW_LABEL_RE.test(label);
        actions.push({
          index: actions.length,
          el: btn,
          label,
          kind,
          disabled: btnDisabled,
          isSkip: Boolean(isSkipBtn),
          testId: btnTestId,
          isPersistentAllow
        });
      }

      const isDialog = root.getAttribute?.('role') === 'dialog' || root.getAttribute?.('role') === 'alertdialog';
      const isDedicatedPromptContainer = Boolean(
        isTakeoverCard
        || root.getAttribute?.('role') === 'radiogroup'
        || String(root.tagName || '').toUpperCase() === 'FORM'
        || root.getAttribute?.('data-testid') === 'ask-question-card'
        || root.getAttribute?.('data-testid') === 'user-question-card'
      );
      const hasConfirmAction = actions.some((a) => a.kind === 'primary' || a.kind === 'reject');
      // 严禁把普通消息内无操作按钮的 Markdown 任务清单/复选框误判为待确认选择框：
      // 1) 系统弹窗：需至少有可见操作按钮；
      // 2) Takeover 专用卡片：支持单选项+Other或仅操作按钮的权限卡；
      // 3) 对话区内传统选择卡：至少 2 个启用选项，且具备确认/取消按钮或属于专用提问/单选容器且含可用单选控件
      if (isDialog) {
        if (actions.length === 0 && options.length < 2) continue;
      } else if (isTakeoverCard) {
        if (!((options.length >= 1 && (hasConfirmAction || actions.length > 0)) || actions.length > 0)) continue;
      } else {
        if (options.length < 2) continue;
        if (!hasConfirmAction && !(isDedicatedPromptContainer && !hasCheckbox)) continue;
      }

      const writeInEl = root.querySelector?.('[data-testid="ask-question-writein"]') || null;
      const otherInput = (writeInEl && !isExcludedPromptNode(writeInEl) && !writeInEl.disabled && !writeInEl.readOnly)
        ? writeInEl
        : (Array.from(root.querySelectorAll('input, textarea')).find((inp) => {
          if (isExcludedPromptNode(inp)) return false;
          if (inp.disabled || inp.readOnly) return false;
          if (inp.getAttribute?.('data-testid') === 'permission-target-editor') return false;
          const tagU = String(inp.tagName || '').toUpperCase();
          if (tagU === 'TEXTAREA') return true;
          const t = String(inp.type || inp.getAttribute?.('type') || 'text').toLowerCase();
          return t === 'text' || t === 'search';
        }) || null);

      const headingEl = root.querySelector(
        '[data-testid="ask-question-header-text"], [data-testid="permission-title"], h1, h2, h3, h4, legend, [role="heading"], [data-testid="question-title"]'
      );
      const title = readCleanPromptText(headingEl).slice(0, 160)
        || (isDialog ? '系统确认' : '请选择确认项');
      const progressText = readTakeoverProgressText(root);
      const isPermission = Boolean(root.querySelector?.(
        '[data-testid="permission-title"], [data-testid="permission-target-editor"], [data-testid="permission-download-details"], [data-testid="permission-trigger-command"], [data-testid="inline-permission-card"], [data-testid="subagent-permission-source"]'
      ));

      const descParts = [];
      const seenDesc = new Set([title]);
      const descNodes = Array.from(root.querySelectorAll('p, pre, code, [data-testid="question-description"], [data-testid="permission-trigger-command"], [data-testid="permission-download-details"]'));
      for (const dNode of descNodes) {
        if (dNode.closest?.('button, label, style, script, [role="option"], [role="menuitem"], .ag-risk-banner, [data-testid="ask-question-option"], [data-testid="ask-question-header-text"]')) continue;
        if (dNode.tagName === 'CODE' && dNode.closest?.('pre')) continue;
        const txt = readCleanPromptText(dNode);
        if (!txt || seenDesc.has(txt)) continue;
        seenDesc.add(txt);
        descParts.push(txt);
      }
      const description = descParts.join('\n').slice(0, 480);

      const codeTexts = Array.from(root.querySelectorAll('pre, code')).map((c) => readCleanPromptText(c)).filter(Boolean);
      const permEditorVal = String(root.querySelector?.('[data-testid="permission-target-editor"]')?.value || '').trim();
      const unsandboxedWarnEl = root.querySelector?.('[data-testid="inline-permission-unsandboxed-warning"]') || null;
      const unsandboxedWarnTxt = readCleanPromptText(unsandboxedWarnEl);
      const rootPlainTxt = readCleanPromptText(root);
      const hasOutsideSandboxWarn = Boolean(unsandboxedWarnEl) || /outside of the sandbox/i.test(rootPlainTxt);
      const riskScanText = [title, description, permEditorVal, unsandboxedWarnTxt, ...codeTexts].filter(Boolean).join('\n');
      const riskHits = detectHighRiskLabels(riskScanText);
      const domRiskBanner = root.querySelector?.('.ag-risk-banner') || root.closest?.('[data-testid="turn-cards-container"]')?.querySelector?.('.ag-risk-banner');
      const hasDomRiskCard = Boolean(
        hasOutsideSandboxWarn
        || root.getAttribute?.('data-ag-risk-card') === 'high'
        || root.closest?.('[data-ag-risk-card="high"]')
        || root.querySelector?.('[data-ag-risk-card="high"], .ag-risk-banner')
      );
      const highRisk = Boolean(hasDomRiskCard || riskHits.length > 0);
      const riskText = String(domRiskBanner?.textContent || '').trim()
        || (riskHits.length ? `🛡️ 高危命令预警：检测到 ${riskHits.slice(0, 3).join('、')}，请人工核对` : (hasDomRiskCard ? '🛡️ 高危操作确认，请人工核对' : ''));

      const kind = options.length >= 2 || (isTakeoverCard && options.length >= 1) ? 'choice' : 'dialog';
      const basePromptKey = `p${cards.length}|${kind}|${title}|${description}|${options.map((o) => o.label).join('\u001f')}|${actions.map((a) => a.label).join('\u001f')}`;
      const promptKey = progressText ? `${basePromptKey}|${progressText}` : basePromptKey;

      cards.push({
        index: cards.length,
        root,
        id: promptKey,
        promptKey,
        kind,
        isTakeoverCard,
        isPermission,
        progressText,
        title,
        description,
        highRisk,
        riskText,
        multiSelect: hasCheckbox,
        options,
        otherInput,
        hasOtherInput: Boolean(otherInput),
        otherPlaceholder: String(otherInput?.getAttribute?.('placeholder') || '').trim().slice(0, 80),
        otherValue: String(otherInput?.value || ''),
        actions
      });
    }
    return cards;
  }

  function collectPendingPrompts() {
    return findInteractivePromptCards().map((card) => ({
      index: card.index,
      id: card.id,
      promptKey: card.promptKey,
      source: 'dom',
      kind: card.kind,
      isPermission: Boolean(card.isPermission),
      progressText: String(card.progressText || ''),
      title: card.title,
      description: card.description,
      highRisk: Boolean(card.highRisk),
      riskText: String(card.riskText || ''),
      multiSelect: card.multiSelect,
      options: card.options.map(({ index, optionId, label, selected, kind }) => ({
        index,
        ...(optionId ? { optionId } : {}),
        label,
        selected,
        kind
      })),
      hasOtherInput: card.hasOtherInput,
      otherPlaceholder: card.otherPlaceholder,
      otherValue: card.otherValue,
      actions: card.actions.map(({ index, label, kind, disabled, isSkip, isPersistentAllow }) => ({
        index,
        label,
        kind,
        disabled: Boolean(disabled),
        isSkip: Boolean(isSkip),
        isPersistentAllow: Boolean(isPersistentAllow)
      }))
    }));
  }

  function extractQueueFiberEntries(cardEl) {
    const formatQueueStepItem = (it) => {
      if (!it || typeof it !== 'object') return '';
      if (typeof it.text === 'string' && it.text) return it.text;
      const ch = it.chunk;
      if (ch && typeof ch === 'object') {
        if (ch.case === 'text') return String(ch.value || '');
        if (ch.case === 'item' && ch.value && typeof ch.value === 'object') {
          const v = ch.value;
          const scope = v.scopeItem || v.item || v;
          if (scope?.case === 'file' || scope?.file) {
            const uri = String(scope.value?.absoluteUri || scope.file?.absoluteUri || '');
            let base = uri.split('/').pop() || uri;
            try { base = decodeURIComponent(base); } catch {}
            return base ? `@${base}` : '';
          }
          if (scope?.case === 'directory' || scope?.directory) {
            const uri = String(scope.value?.absoluteUri || scope.directory?.absoluteUri || '').replace(/\/+$/, '');
            let base = uri.split('/').pop() || uri;
            try { base = decodeURIComponent(base); } catch {}
            return base ? `@${base}` : '';
          }
          if (scope?.case === 'slashCommand' || scope?.slashCommand) {
            const nm = String(scope.value?.info?.name || scope.slashCommand?.info?.name || '');
            return nm ? `/${nm}` : '';
          }
          return String(v.displayLabel || v.title || v.url || '');
        }
      }
      if (it.item?.file?.absoluteUri) {
        const uri = String(it.item.file.absoluteUri);
        let base = uri.split('/').pop() || uri;
        try { base = decodeURIComponent(base); } catch {}
        return `@${base}`;
      }
      if (it.item?.directory?.absoluteUri) {
        const uri = String(it.item.directory.absoluteUri).replace(/\/+$/, '');
        let base = uri.split('/').pop() || uri;
        try { base = decodeURIComponent(base); } catch {}
        return `@${base}`;
      }
      if (it.item?.slashCommand?.info?.name) {
        return `/${it.item.slashCommand.info.name}`;
      }
      return '';
    };
    const findArrFromNode = (el, maxDepth) => {
      if (!el) return null;
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      let f = fk ? el[fk] : null;
      for (let depth = 0; depth < maxDepth && f; depth += 1, f = f.return) {
        const p = f.memoizedProps || {};
        const arr = Array.isArray(p.queuedUserInputs)
          ? p.queuedUserInputs
          : (Array.isArray(p.pendingUserInputs) ? p.pendingUserInputs : null);
        if (arr && arr.length) return arr;
      }
      return null;
    };
    try {
      const firstRowNode = cardEl?.querySelector?.('[data-queued-msg-id]') || null;
      const arr = findArrFromNode(cardEl, 20) || findArrFromNode(firstRowNode, 14);
      if (arr && arr.length) {
        return arr.filter((item) => {
          if (!item || typeof item !== 'object') return false;
          if (item.hideFromUser === true || item.hide_from_user === true) return false;
          const itemType = String(item.type || '').trim();
          if (itemType && itemType !== 'CORTEX_STEP_TYPE_USER_INPUT' && !/^user_?input$/i.test(itemType)) return false;
          const step = item.step || item.userInput || item;
          if (!step || typeof step !== 'object') return false;
          if (step.hideFromUser === true || step.hide_from_user === true) return false;
          if (step.systemMessage != null || step.system_message != null) return false;
          const stType = String(step.type || step.stepType || step.step_type || '').trim();
          if (stType && stType !== 'CORTEX_STEP_TYPE_USER_INPUT' && !/^user_?input$/i.test(stType)) return false;
          return true;
        }).map((item, idx) => {
          const msgId = String(item?.msgId || item?.id || item?.messageId || '').trim();
          const step = item?.step || item?.userInput || item || {};
          const clientMessageId = String(step?.clientMessageId || step?.client_message_id || item?.clientMessageId || '').trim();
          const stepItems = Array.isArray(step.items) ? step.items : [];
          const text = stepItems.map(formatQueueStepItem).join('').trim()
            || String(step.userResponse || step.text || item?.text || '').trim();
          const rawMedia = Array.isArray(step.media)
            ? step.media
            : (Array.isArray(step.images)
              ? step.images
              : (Array.isArray(item?.media) ? item.media : []));
          const attachments = rawMedia.map((m) => {
            const mimeType = String(m?.mimeType || m?.mime_type || 'image/png').trim() || 'image/png';
            const rawInline = String(m?.inlineData || m?.inline_data || m?.base64Data || m?.base64_data || m?.data || '').trim();
            const inlineData = rawInline
              ? (/^data:/i.test(rawInline) ? rawInline : `data:${mimeType};base64,${rawInline}`)
              : '';
            const thumbSrc = String(m?.uri || m?.url || m?.thumbnail || '').trim();
            const previewUrl = (thumbSrc && !thumbSrc.startsWith('data:image/svg')) ? thumbSrc : inlineData;
            const name = String(m?.displayName || m?.name || (/^image\//i.test(mimeType) ? 'image.png' : 'attachment')).trim();
            const isImage = /^image\//i.test(mimeType) || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(name) || Boolean(previewUrl);
            return {
              name,
              mimeType,
              size: Number(m?.size || 0),
              isImage,
              previewUrl,
              inlineData
            };
          }).filter((att) => att.previewUrl || att.inlineData || att.name);
          const imgs = attachments
            .filter((att) => att.isImage && att.previewUrl && !att.previewUrl.startsWith('data:image/svg'))
            .map((att) => ({
              src: att.previewUrl,
              alt: att.name || '图片'
            }));
          return { msgId, ...(clientMessageId ? { clientMessageId } : {}), text, images: imgs, attachments, idx };
        });
      }
    } catch {}
    return [];
  }

  function findQueuedMessagesDomEntries() {
    const main = document.querySelector('main') || document.body;
    if (!main) return [];

    let cardRoot = Array.from(main.querySelectorAll('[data-testid="queued-messages-card"]'))
      .find((el) => !isExcludedSuiteOrNavNode(el) && isVisiblePromptControl(el)) || null;

    if (!cardRoot) {
      const headerNodes = Array.from(main.querySelectorAll('[data-testid*="queue" i], div, span, p, h3, h4')).filter((el) => {
        if (isExcludedSuiteOrNavNode(el) || !isVisiblePromptControl(el)) return false;
        if (el.closest?.('[data-testid="agent-response"], [data-testid="user-message"], [data-markdown-root]')) return false;
        const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 100) return false;
        return /^(?:Queued Messages\b|排队消息|排队中的消息)/i.test(txt)
          || /^(?:Sends after agent finishes working|将在代理完成后发送)/i.test(txt);
      });
      if (!headerNodes.length) return [];
      for (const h of headerNodes) {
        let cur = h;
        for (let depth = 0; cur && cur !== main && cur !== document.body && depth < 5; depth++, cur = cur.parentElement) {
          if (isExcludedSuiteOrNavNode(cur)) break;
          const fullTxt = String(cur.textContent || '').replace(/\s+/g, ' ').trim();
          if (fullTxt.length > 12 && fullTxt.length < 4000 && cur.querySelectorAll('button').length >= 1) {
            cardRoot = cur;
            const hasActionBtns = Array.from(cur.querySelectorAll('button')).some((b) => {
              const tid = String(b.getAttribute?.('data-testid') || '');
              if (tid === 'queued-messages-expand-button') return false;
              const meta = `${b.getAttribute?.('aria-label') || ''} ${b.getAttribute?.('title') || ''} ${b.textContent || ''}`;
              return /send|edit|delete|remove|trash|queue|发送|编辑|删除|撤回/i.test(meta);
            });
            if (hasActionBtns) break;
          }
        }
        if (cardRoot) break;
      }
    }
    if (!cardRoot) return [];

    const fiberItems = extractQueueFiberEntries(cardRoot);
    const stripHeaderNoise = (raw) => String(raw || '')
      .replace(/\s+/g, ' ')
      .replace(/^(?:Queued Messages\b|排队消息|排队中的消息)\s*\d*\s*(?:Sends after agent finishes working|将在代理完成后发送)?/i, '')
      .trim();

    const isExpandBtn = (b) => {
      const tid = String(b?.getAttribute?.('data-testid') || '');
      if (tid === 'queued-messages-expand-button') return true;
      const aria = String(b?.getAttribute?.('aria-label') || '');
      return /^(?:Collapse queued messages|Expand queued messages|收起排队消息|展开排队消息)$/i.test(aria);
    };

    const pickDecoratorBtns = (rowEl) => {
      const decRoot = rowEl.querySelector?.('[data-testid="queued-decorators"]') || rowEl;
      const btns = Array.from(decRoot.querySelectorAll('button')).filter((b) => !isExcludedSuiteOrNavNode(b) && !isExpandBtn(b));
      let sendBtn = btns.find((b) => /send|now|immediate|arrow_forward|立即发送|发送/i.test(`${b.getAttribute?.('aria-label') || ''} ${b.getAttribute?.('title') || ''} ${b.textContent || ''}`)) || null;
      let editBtn = btns.find((b) => /\bedit\b|编辑|修改/i.test(`${b.getAttribute?.('aria-label') || ''} ${b.getAttribute?.('title') || ''} ${b.textContent || ''}`)) || null;
      let deleteBtn = btns.find((b) => /delete|remove|trash|cancel|删除|撤回|移除/i.test(`${b.getAttribute?.('aria-label') || ''} ${b.getAttribute?.('title') || ''} ${b.textContent || ''}`)) || null;
      if (btns.length >= 3 && (!sendBtn || !editBtn || !deleteBtn)) {
        sendBtn = sendBtn || btns[0];
        editBtn = editBtn || btns[1];
        deleteBtn = deleteBtn || btns[2];
      } else if (btns.length === 2) {
        if (!sendBtn && btns[0] !== editBtn && btns[0] !== deleteBtn) sendBtn = btns[0];
        if (!deleteBtn && btns[1] !== sendBtn && btns[1] !== editBtn) deleteBtn = btns[1];
      } else if (btns.length === 1 && !sendBtn && !editBtn && !deleteBtn) {
        deleteBtn = btns[0];
      }
      return { sendBtn, editBtn, deleteBtn };
    };

    const entries = [];
    const seenRowEls = new Set();
    const explicitMsgIdRows = Array.from(cardRoot.querySelectorAll('[data-queued-msg-id]'))
      .filter((el) => !isExcludedSuiteOrNavNode(el) && !isExpandBtn(el));
    const decoratorNodes = Array.from(cardRoot.querySelectorAll('[data-testid="queued-decorators"]'))
      .filter((d) => !isExcludedSuiteOrNavNode(d));
    let rowCandidates = [];
    if (explicitMsgIdRows.length) {
      rowCandidates = explicitMsgIdRows;
    } else if (decoratorNodes.length) {
      rowCandidates = decoratorNodes.map((d) => {
        const p1 = d.parentElement;
        const p2 = p1?.parentElement;
        const dTxt = String(d.textContent || '').trim();
        const p1Txt = String(p1?.textContent || '').trim();
        const p1HasOnlyDec = Boolean(p1 && p1 !== cardRoot && p1Txt === dTxt && !(p1.querySelectorAll('img')?.length));
        if (p1HasOnlyDec && p2 && p2 !== cardRoot) return p2;
        return (p1 && p1 !== cardRoot) ? p1 : d;
      }).filter(Boolean);
    } else {
      const rawMatched = Array.from(cardRoot.querySelectorAll('[data-testid*="queue-item" i], [data-testid*="queued-message" i], li, [role="listitem"]'))
        .filter((el) => !isExcludedSuiteOrNavNode(el) && !isExpandBtn(el));
      rowCandidates = rawMatched.filter((el) => !rawMatched.some((other) => other !== el && typeof el.contains === 'function' && el.contains(other)));
    }
    const fallbackRows = (rowCandidates.length ? rowCandidates : Array.from(cardRoot.children).slice(1))
      .filter((el) => !isExcludedSuiteOrNavNode(el) && !isExpandBtn(el));

    const inspectRow = (rowEl, rowIdx) => {
      if (!rowEl || seenRowEls.has(rowEl) || isExcludedSuiteOrNavNode(rowEl) || isExpandBtn(rowEl)) return;
      seenRowEls.add(rowEl);
      const rowMsgId = String(
        rowEl.getAttribute?.('data-queued-msg-id') ||
        rowEl.closest?.('[data-queued-msg-id]')?.getAttribute?.('data-queued-msg-id') ||
        ''
      ).trim();
      const cloneTxt = (() => {
        const dec = rowEl.querySelector?.('[data-testid="queued-decorators"]');
        let raw = String(rowEl.textContent || '');
        if (dec && dec !== rowEl) {
          const decTxt = String(dec.textContent || '');
          if (decTxt && raw.endsWith(decTxt)) raw = raw.slice(0, raw.length - decTxt.length);
        }
        const tooltips = rowEl.querySelectorAll?.('[role="tooltip"]');
        if (tooltips && tooltips.length) {
          for (const tt of tooltips) {
            const ttTxt = String(tt.textContent || '');
            if (ttTxt && raw.endsWith(ttTxt)) raw = raw.slice(0, raw.length - ttTxt.length);
          }
        }
        return raw;
      })();
      const rawTxt = stripHeaderNoise(cloneTxt);
      const imgs = Array.from(rowEl.querySelectorAll('img')).map((img) => ({
        src: String(img.getAttribute?.('src') || img.src || '').trim(),
        alt: String(img.getAttribute?.('alt') || '').trim()
      })).filter((im) => im.src && !im.src.startsWith('data:image/svg'));
      const fiberRec = (rowMsgId ? fiberItems.find((fi) => fi && fi.msgId === rowMsgId) : null)
        || fiberItems[entries.length]
        || fiberItems[rowIdx]
        || null;
      const rawFinalText = fiberRec?.text || rawTxt || '';
      const finalText = /^(?:<SYSTEM_MESSAGE>|<CONTEXT_SUMMARY>)/i.test(rawFinalText) ? '' : rawFinalText;
      const finalImgs = imgs.length ? imgs : (fiberRec?.images || []);
      const domAttachments = imgs.map((im, imIdx) => {
        const mimeMatch = im.src.match(/^data:([^;,\s]+);base64,/i);
        return {
          name: im.alt || `image-${imIdx + 1}.png`,
          mimeType: mimeMatch ? mimeMatch[1].toLowerCase() : 'image/png',
          size: 0,
          isImage: true,
          previewUrl: im.src,
          inlineData: mimeMatch ? im.src : ''
        };
      });
      const finalAttachments = (Array.isArray(fiberRec?.attachments) && fiberRec.attachments.length)
        ? fiberRec.attachments
        : domAttachments;
      if (!finalText && !finalImgs.length && !finalAttachments.length) return;
      const { sendBtn, editBtn, deleteBtn } = pickDecoratorBtns(rowEl);
      const effMsgId = rowMsgId || fiberRec?.msgId || '';
      entries.push({
        domIndex: entries.length,
        stepIndex: -1,
        messageId: effMsgId,
        ...(fiberRec?.clientMessageId ? { clientMessageId: fiberRec.clientMessageId } : {}),
        source: 'dom',
        text: finalText || ((finalImgs.length || finalAttachments.length) ? `[图片 ×${finalImgs.length || finalAttachments.length}]` : ''),
        images: finalImgs.slice(0, 6),
        attachments: finalAttachments.slice(0, 10),
        hasMedia: Boolean(finalImgs.length || finalAttachments.length),
        status: 'QUEUED',
        hasEdit: Boolean(editBtn),
        sendBtn,
        editBtn,
        deleteBtn
      });
    };

    fallbackRows.forEach((r, idx) => inspectRow(r, idx));
    if (!entries.length && fiberItems.length) {
      fiberItems.forEach((fi, idx) => {
        const atts = Array.isArray(fi.attachments) ? fi.attachments.slice(0, 10) : [];
        const imgs = (fi.images || []).slice(0, 6);
        entries.push({
          domIndex: idx,
          stepIndex: -1,
          messageId: fi.msgId || '',
          source: 'dom',
          text: fi.text || ((imgs.length || atts.length) ? `[图片 ×${imgs.length || atts.length}]` : ''),
          images: imgs,
          attachments: atts,
          hasMedia: Boolean(imgs.length || atts.length),
          status: 'QUEUED',
          hasEdit: false,
          sendBtn: null,
          editBtn: null,
          deleteBtn: null
        });
      });
    } else if (!entries.length) {
      const wholeTxt = stripHeaderNoise(cardRoot.textContent || '');
      if (wholeTxt) inspectRow(cardRoot, 0);
    }
    return entries;
  }

  function findQueuedMessagesExpandButton() {
    const main = document.querySelector('main') || document.body;
    if (!main) return null;
    const cardRoot = Array.from(main.querySelectorAll('[data-testid="queued-messages-card"]'))
      .find((el) => !isExcludedSuiteOrNavNode(el) && isVisiblePromptControl(el)) || main;
    const candidates = Array.from(cardRoot.querySelectorAll('[data-testid="queued-messages-expand-button"], button'))
      .filter((b) => !isExcludedSuiteOrNavNode(b) && isVisiblePromptControl(b));
    return candidates.find((b) => {
      const tid = String(b.getAttribute?.('data-testid') || '');
      const aria = String(b.getAttribute?.('aria-label') || '').trim();
      const expanded = String(b.getAttribute?.('aria-expanded') || '').trim().toLowerCase();
      if (expanded === 'true') return false;
      if (/^(?:Collapse queued messages|收起排队消息)$/i.test(aria)) return false;
      if (tid === 'queued-messages-expand-button') return true;
      return /^(?:Expand queued messages|展开排队消息)$/i.test(aria);
    }) || null;
  }

  async function ensureQueuedMessagesExpanded(initialEntries, requiredBtnKey) {
    const hasNeededBtn = (list) => {
      if (!Array.isArray(list) || !list.length) return false;
      if (requiredBtnKey === 'editOrDelete') {
        return list.some((e) => Boolean(e?.editBtn || e?.deleteBtn));
      }
      return list.some((e) => Boolean(e?.[requiredBtnKey]));
    };
    let entries = Array.isArray(initialEntries) ? initialEntries : findQueuedMessagesDomEntries();
    if (!entries.length || hasNeededBtn(entries)) return entries;
    const expandBtn = findQueuedMessagesExpandButton();
    if (!expandBtn) return entries;
    try {
      expandBtn.click();
    } catch {
      return entries;
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await new Promise((r) => setTimeout(r, 40));
      const refreshed = findQueuedMessagesDomEntries();
      if (hasNeededBtn(refreshed)) return refreshed;
      if (refreshed.length) entries = refreshed;
    }
    return entries;
  }

  function collectQueuedMessagesFromDom() {
    return findQueuedMessagesDomEntries().map(({ domIndex, stepIndex, messageId, clientMessageId, source, text, images, hasMedia, status, hasEdit }) => ({
      domIndex,
      stepIndex,
      ...(messageId ? { messageId } : {}),
      ...(clientMessageId ? { clientMessageId } : {}),
      source,
      text,
      images,
      ...(hasMedia ? { hasMedia: true } : {}),
      status,
      ...(hasEdit ? { hasEdit: true } : {})
    }));
  }

  function setNativePromptInputValue(inputEl, value) {
    if (!inputEl) return false;
    const strVal = String(value ?? '');
    try {
      const proto = String(inputEl.tagName || '').toUpperCase() === 'TEXTAREA'
        ? window.HTMLTextAreaElement?.prototype
        : window.HTMLInputElement?.prototype;
      const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (typeof setter === 'function') setter.call(inputEl, strVal);
      else inputEl.value = strVal;
    } catch {
      inputEl.value = strVal;
    }
    try {
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    } catch {}
    return true;
  }

  function cleanUserMessageText(raw) {
    let s = String(raw || '').replace(/\r\n/g, '\n').trim();
    s = s.replace(/^(?:You said|你说)\s*/i, '');
    s = s.replace(/\n+(?:just\s+now|刚刚|\d+\s*(?:second|minute|hour|day|sec|min|hr)s?\s*ago|\d+\s*[smhd]\s*ago|\d+\s*(?:秒|分钟|小时|天)前)\s*$/i, '');
    return s.trim();
  }

  const MD_ALLOWED_TAGS = new Set([
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'P', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'DEL',
    'CODE', 'PRE', 'BLOCKQUOTE', 'HR', 'BR',
    'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD'
  ]);
  const MD_SKIP_TAGS = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'SVG', 'MATH', 'ANNOTATION']);

  function sanitizeMarkdownNodeToHtml(node, depth = 0, budget = null) {
    if (!node || budget?.exceeded) return '';
    if (budget) {
      budget.nodes += 1;
      if (budget.nodes > budget.maxNodes || budget.chars > budget.maxChars) {
        budget.exceeded = true;
        return '';
      }
    }
    const charge = (n) => {
      if (budget && n > 0) {
        budget.chars += n;
        if (budget.chars > budget.maxChars) {
          budget.exceeded = true;
          return false;
        }
      }
      return true;
    };
    const emit = (s) => (charge(s ? s.length : 0) ? s : '');
    const emitEscapedText = (raw) => {
      const str = String(raw || '');
      if (budget && str.length > (budget.maxChars - budget.chars)) {
        budget.exceeded = true;
        return '';
      }
      return emit(escapeHtml(str));
    };
    if (node.nodeType === Node.TEXT_NODE) {
      return emitEscapedText(node.nodeValue);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const tag = node.tagName;
    if (MD_SKIP_TAGS.has(tag)) return '';
    if (depth > 24) {
      if (budget) budget.exceeded = true;
      return '';
    }

    const cls = typeof node.className === 'string' ? node.className : '';
    if (node.getAttribute?.('data-ag-fold-ui') === '1' || cls.includes('ag-fold-bar')) {
      return '';
    }
    if (cls.includes('katex-mathml') || (cls.includes('pointer-events-none') && cls.includes('sticky'))) {
      return '';
    }
    if (tag === 'BDI' && cls.includes('context-scope-mention')) {
      const txt = (node.textContent || '').trim();
      return txt ? emit(`<code class="md-pill">${escapeHtml(txt)}</code>`) : '';
    }
    if (tag === 'BUTTON') {
      if (cls.includes('inline-pill')) {
        const txt = (node.textContent || '').trim();
        return txt ? emit(`<code class="md-pill">${escapeHtml(txt)}</code>`) : '';
      }
      return '';
    }

    if (tag === 'HR') return emit('<hr>');
    if (tag === 'BR') return emit('<br>');

    let inner = '';
    for (const child of node.childNodes) {
      if (budget?.exceeded) return '';
      inner += sanitizeMarkdownNodeToHtml(child, depth + 1, budget);
    }
    if (budget?.exceeded) return '';

    if (tag === 'A') {
      const rawHref = node.getAttribute('href') || '';
      if (/^https?:\/\//i.test(rawHref)) {
        const escHref = escapeHtml(rawHref);
        return charge(escHref.length + 43) ? `<a href="${escHref}" target="_blank" rel="noopener">${inner}</a>` : '';
      }
      return inner;
    }

    if (tag === 'DIV' && cls.includes('markdown-alert')) {
      return charge(42) ? `<blockquote class="md-alert">${inner}</blockquote>` : '';
    }
    if (tag === 'TABLE') {
      return charge(46) ? `<div class="md-table-wrap"><table>${inner}</table></div>` : '';
    }
    if (MD_ALLOWED_TAGS.has(tag)) {
      const lower = tag.toLowerCase();
      return charge(lower.length * 2 + 5) ? `<${lower}>${inner}</${lower}>` : '';
    }
    return inner;
  }

  function extractSanitizedMarkdownHtml(mdRoots, maxHtmlChars = 260000, maxNodes = 8000) {
    if (!Array.isArray(mdRoots) || !mdRoots.length) return '';
    const budget = { chars: 0, maxChars: maxHtmlChars, nodes: 0, maxNodes, exceeded: false };
    let out = '';
    for (const root of mdRoots) {
      if (budget.exceeded) return '';
      const piece = sanitizeMarkdownNodeToHtml(root, 0, budget).trim();
      if (budget.exceeded) return '';
      if (!piece) continue;
      out += piece;
    }
    return budget.exceeded ? '' : out;
  }

  function collectBoundedNodeText(roots, maxChars = 200000, maxNodes = 8000, maxDepth = 24, shouldSkipNode = null) {
    const list = Array.isArray(roots) ? roots : (roots ? [roots] : []);
    if (!list.length) return { text: '', truncated: false, nodesVisited: 0 };
    const budget = { chars: 0, maxChars, nodes: 0, maxNodes, truncated: false };
    const rootParts = [];

    const walk = (node, depth, chunks) => {
      if (!node || budget.truncated) return;
      budget.nodes += 1;
      if (budget.nodes > budget.maxNodes) {
        budget.truncated = true;
        return;
      }
      const nType = node.nodeType;
      if (nType === 3) {
        const val = String(node.nodeValue || '');
        if (!val) return;
        const rem = budget.maxChars - budget.chars;
        if (val.length > rem) {
          if (rem > 0) chunks.push(val.slice(0, rem));
          budget.chars = budget.maxChars;
          budget.truncated = true;
          return;
        }
        chunks.push(val);
        budget.chars += val.length;
        return;
      }
      if (nType !== 1) return;
      if (MD_SKIP_TAGS.has(node.tagName)) return;
      if (typeof shouldSkipNode === 'function' && shouldSkipNode(node)) return;
      if (depth > maxDepth) {
        budget.truncated = true;
        return;
      }
      const children = node.childNodes;
      if (children && children.length > 0) {
        for (let i = 0; i < children.length; i++) {
          if (budget.truncated) return;
          walk(children[i], depth + 1, chunks);
        }
        return;
      }
      // 仅对无 childNodes 的极简桩节点兜底，仍受字符预算硬截断
      const leafText = String(node.textContent || node.innerText || '');
      if (!leafText) return;
      const rem = budget.maxChars - budget.chars;
      if (leafText.length > rem) {
        if (rem > 0) chunks.push(leafText.slice(0, rem));
        budget.chars = budget.maxChars;
        budget.truncated = true;
        return;
      }
      chunks.push(leafText);
      budget.chars += leafText.length;
    };

    for (let i = 0; i < list.length; i++) {
      if (budget.truncated) break;
      const rootChunks = [];
      walk(list[i], 0, rootChunks);
      const piece = rootChunks.join('').trim();
      if (piece) rootParts.push(piece);
    }

    const joined = rootParts.join('\n\n').trim();
    return {
      text: budget.truncated ? `${joined.slice(0, maxChars)}…` : joined,
      truncated: budget.truncated,
      nodesVisited: budget.nodes
    };
  }

  function collectRecentMessages(limit = 60) {
    const viewport = getScrollViewport() || document.querySelector('main') || document.body;
    if (!viewport) return [];
    const MAX_DOM_MSG_CHARS = 200000;
    const MAX_DOM_THOUGHT_CHARS = 32000;
    const MAX_DOM_HTML_CHARS = 260000;
    const capText = (s, maxLen) => (s && s.length > maxLen ? `${s.slice(0, maxLen)}…` : s);
    const nodes = Array.from(viewport.querySelectorAll('[data-testid="user-message"], [data-testid="agent-response"]'));
    const slice = nodes.slice(-Math.max(1, limit));
    const out = [];
    let turnThoughts = [];
    let turnThoughtLabel = '';
    let turnAssistantIndices = [];

    const clearEarlierTurnThoughts = () => {
      for (const idx of turnAssistantIndices) {
        if (out[idx]) {
          out[idx].thoughtLabel = '';
          out[idx].thoughtText = '';
          out[idx].thoughts = [];
          out[idx].thoughtCount = 0;
        }
      }
    };

    const flushPendingDomThoughts = (tag) => {
      if (!turnThoughts.length && !turnThoughtLabel) {
        turnAssistantIndices = [];
        return;
      }
      if (turnAssistantIndices.length) {
        const lastIdx = turnAssistantIndices[turnAssistantIndices.length - 1];
        clearEarlierTurnThoughts();
        const thoughts = turnThoughts.slice();
        out[lastIdx].thoughtLabel = (turnThoughtLabel || tr('思考过程', 'Thinking')).slice(0, 120);
        out[lastIdx].thoughtText = thoughts.join('\n\n');
        out[lastIdx].thoughts = thoughts;
        out[lastIdx].thoughtCount = Math.max(thoughts.length, turnThoughtLabel ? 1 : 0);
      } else {
        const thoughts = turnThoughts.slice();
        out.push({
          id: `a-think-${tag}`,
          role: 'assistant',
          text: '',
          html: '',
          thoughtLabel: (turnThoughtLabel || tr('思考过程', 'Thinking')).slice(0, 120),
          thoughtText: thoughts.join('\n\n'),
          thoughts,
          thoughtCount: Math.max(thoughts.length, turnThoughtLabel ? 1 : 0),
          highRisk: false,
          riskText: ''
        });
      }
      turnThoughts = [];
      turnThoughtLabel = '';
      turnAssistantIndices = [];
    };

    for (let i = 0; i < slice.length; i++) {
      const node = slice[i];
      const testId = node.getAttribute('data-testid');
      if (testId === 'user-message') {
        const contentNode = node.querySelector('[data-testid="user-message-content"]') || node;
        const domAtts = [];
        const seenAtt = new Set();
        const imgEls = Array.from(node.querySelectorAll('img'));
        for (const imgEl of imgEls) {
          const src = String(imgEl.getAttribute?.('src') || imgEl.src || '').trim();
          if (!src) continue;
          const alt = String(imgEl.getAttribute?.('alt') || imgEl.alt || '').trim() || 'image.png';
          if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(src) && src.length <= 512 * 1024) {
            if (!seenAtt.has(src)) {
              seenAtt.add(src);
              domAtts.push({ kind: 'image', name: alt, inlineUrl: src });
            }
          } else if (/^file:\/\//i.test(src)) {
            let localPath = src.replace(/^file:\/\//i, '');
            try { localPath = decodeURIComponent(localPath); } catch {}
            if (localPath && !seenAtt.has(localPath)) {
              seenAtt.add(localPath);
              domAtts.push({ kind: 'image', name: alt, path: localPath, uri: src });
            }
          }
        }
        const isFoldChromeNode = (el) => {
          if (!el || el.nodeType !== 1) return false;
          const cls = typeof el.className === 'string' ? el.className : '';
          return el.getAttribute?.('data-ag-enhancer') === '1'
            || el.getAttribute?.('data-ag-fold-ui') === '1'
            || el.getAttribute?.('data-ag-edit-ui') === '1'
            || cls.includes('ag-fold-bar')
            || cls.includes('ag-inline-edit-btn');
        };
        const userBounded = collectBoundedNodeText([contentNode], MAX_DOM_MSG_CHARS + 512, 8000, 24, isFoldChromeNode);
        let rawUserText = cleanUserMessageText(userBounded.text);
        if ((domAtts.length || imgEls.length) && rawUserText) {
          const attNames = new Set(
            domAtts.map((a) => String(a.name || '').trim().toLowerCase())
              .concat(imgEls.map((el) => String(el.getAttribute?.('alt') || el.alt || '').trim().toLowerCase()))
              .filter(Boolean)
          );
          rawUserText = rawUserText
            .split('\n')
            .filter((line) => {
              const t = line.trim().toLowerCase();
              if (!t) return true;
              if (attNames.has(t)) return false;
              if (/^(?:image|img|photo|screenshot|clipboard|paste|mobile|wechatimg|pxl|dsc)(?:\d+|[-_.\s][\w.-]+)*\.(?:png|jpe?g|webp|gif|heic)$/i.test(t)) return false;
              return true;
            })
            .join('\n')
            .trim();
        }
        const text = capText(rawUserText, MAX_DOM_MSG_CHARS);
        if (!text && !domAtts.length) continue;
        flushPendingDomThoughts(i);
        let fiberStepIdx = null;
        try {
          const idx = inspectUserStepFiber(node)?.stepIndex;
          if (Number.isInteger(idx) && idx >= 0) fiberStepIdx = idx;
        } catch {}
        out.push({
          id: `u-${i}`,
          role: 'user',
          text,
          ...(fiberStepIdx !== null ? { stepIndex: fiberStepIdx } : {}),
          ...(domAtts.length ? { attachments: domAtts } : {})
        });
        continue;
      }

      const triggers = Array.from(node.querySelectorAll('[data-testid="thinking-collapsible-trigger"]'));
      const thoughtLabel = triggers.map((t) => (t.textContent || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
      const thoughtChunks = [];
      for (const trg of triggers) {
        if (trg.getAttribute('aria-expanded') === 'true') {
          const panel = trg.parentElement?.nextElementSibling;
          const zhNode = panel?.querySelector?.('[data-ag-thought-zh]') || trg.nextElementSibling;
          const txt = capText((zhNode?.innerText || panel?.innerText || '').trim(), MAX_DOM_THOUGHT_CHARS);
          if (txt) thoughtChunks.push(txt);
        }
      }
      const mdRoots = Array.from(node.querySelectorAll('[data-markdown-root]')).filter((m) => (
        !m.closest('[data-testid="user-message"]') &&
        !m.closest('[data-testid="thinking-collapsible-trigger"]') &&
        !m.parentElement?.previousElementSibling?.matches?.('[data-testid="thinking-collapsible-trigger"]')
      ));
      const isMarkdownUiChromeNode = (el) => {
        if (!el || el.nodeType !== 1) return false;
        const tag = String(el.tagName || '').toUpperCase();
        const cls = typeof el.className === 'string' ? el.className : '';
        if (cls.includes('katex-mathml') || cls.includes('markdown-alert-title') || cls.includes('ag-fold-bar')) return true;
        if (el.getAttribute?.('data-ag-enhancer') === '1' || el.getAttribute?.('data-ag-fold-ui') === '1' || el.getAttribute?.('data-ag-turn-footer') === '1') return true;
        if (cls.includes('pointer-events-none') && cls.includes('sticky')) return true;
        if (tag === 'BUTTON' && !cls.includes('inline-pill')) return true;
        return false;
      };
      const mdBounded = collectBoundedNodeText(mdRoots, MAX_DOM_MSG_CHARS, 8000, 24, isMarkdownUiChromeNode);
      const overTextCap = mdBounded.truncated;
      let replyText = mdBounded.text;
      // 文本提取阶段已受字符与节点双预算早停；超限时直接跳过 HTML 序列化（完整长文由服务端轨迹通道渲染）
      const replyHtml = overTextCap ? '' : extractSanitizedMarkdownHtml(mdRoots, MAX_DOM_HTML_CHARS);
      const isStepProgressNode = (el) => {
        if (!el || el.nodeType !== 1 || typeof el.getAttribute !== 'function') return false;
        return el.getAttribute('data-step-list') === 'true'
          || el.getAttribute('data-testid') === 'worked-for-collapsible';
      };
      if (!replyText && !triggers.length) {
        const fallbackBounded = collectBoundedNodeText(
          [node],
          MAX_DOM_MSG_CHARS,
          4000,
          24,
          (el) => isStepProgressNode(el) || isMarkdownUiChromeNode(el)
        );
        const cloneText = capText(fallbackBounded.text
          .replace(/^(?:Agent\s+(?:said|working)|智能体(?:回复|正在处理))\s*\n*/i, '')
          .replace(/^Worked\s+for\s+\S+(?:\s+in\s+this\s+step)?\s*\n*/i, '')
          .trim(), MAX_DOM_MSG_CHARS);
        if (cloneText && !/^(?:Agent\s+working|Worked\s+for|Running\s+)/i.test(cloneText)) {
          replyText = cloneText;
        }
      }
      const riskBanner = node.querySelector('.ag-risk-banner');
      const highRisk = Boolean(node.querySelector('[data-ag-risk-card="high"]') || riskBanner);

      if (!replyText && !replyHtml && !thoughtLabel && !thoughtChunks.length && !highRisk) {
        continue;
      }

      if (thoughtChunks.length) turnThoughts.push(...thoughtChunks);
      if (thoughtLabel && !turnThoughtLabel) turnThoughtLabel = thoughtLabel;

      if (!replyText && !replyHtml && !highRisk) {
        continue;
      }

      clearEarlierTurnThoughts();
      const mergedThoughts = turnThoughts.slice();
      const effectiveLabel = turnThoughtLabel || (mergedThoughts.length ? tr('思考过程', 'Thinking') : '');

      out.push({
        id: `a-${i}`,
        role: 'assistant',
        text: replyText,
        html: replyHtml,
        thoughtLabel: effectiveLabel.slice(0, 120),
        thoughtText: mergedThoughts.join('\n\n'),
        thoughts: mergedThoughts,
        thoughtCount: Math.max(mergedThoughts.length, effectiveLabel ? 1 : 0),
        highRisk,
        riskText: (riskBanner?.textContent || '').trim()
      });
      turnAssistantIndices.push(out.length - 1);
    }
    flushPendingDomThoughts('end');
    return out;
  }

  function toSafeNumber(v) {
    if (typeof v === 'bigint') return Number(v);
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  }

  function findTanStackRouter() {
    try {
      const anchors = [
        document.querySelector('[data-testid="new-conversation-button"]'),
        document.querySelector('[data-testid="conversation-list-sidebar"]'),
        document.querySelector('a[href^="/c/"]')
      ].filter(Boolean);
      for (const el of anchors) {
        const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let f = fk ? el[fk] : null;
        for (let d = 0; d < 45 && f; d++) {
          let ctx = f.dependencies?.firstContext;
          let guard = 0;
          while (ctx && guard++ < 20) {
            const v = ctx.memoizedValue;
            if (v && typeof v === 'object' && (typeof v.history?.push === 'function' || (typeof v.navigate === 'function' && typeof v.parseLocation === 'function'))) {
              return v;
            }
            ctx = ctx.next;
          }
          f = f.return;
        }
      }
    } catch {}
    return null;
  }

  function triggerNativeProjectNewChat(projectId) {
    try {
      const listEl = document.querySelector('[data-testid="conversation-list-sidebar"]');
      if (!listEl) return null;
      const fk = Object.keys(listEl).find((k) => k.startsWith('__reactFiber$'));
      let f = fk ? listEl[fk] : null;
      for (let d = 0; d < 6 && f; d++) {
        const renderer = f.memoizedProps?.customHeaderRenderer;
        if (typeof renderer === 'function') {
          const el = renderer({ id: `header-${projectId}`, type: 'header' });
          if (typeof el?.props?.onAddClick === 'function') {
            el.props.onAddClick({ stopPropagation() {}, preventDefault() {} });
            return { triggered: true, method: 'sidebar-header-action' };
          }
        }
        f = f.return;
      }
    } catch {}
    return null;
  }

  const cascadeSummaryMap = new Map();
  const sidebarArchivedConvIds = new Set();
  const sidebarHiddenSubagentIds = new Set();
  const sidebarFolderViewedAtMap = new Map();
  const sidebarFolderBgUnreadSet = new Set();
  let lastCascadeSummaryFetchAt = 0;
  let cascadeSummaryInflightPromise = null;

  function normalizeSidebarRunState(rawStatus, terminationReason = '') {
    const s = String(rawStatus || '').trim().toUpperCase();
    if (s.includes('WAITING_FOR_USER')) return 'waiting';
    if (s.includes('RUNNING')) return 'running';
    if (s.includes('ERROR') || s.includes('FAILED')) return 'error';
    const trm = String(terminationReason || '').trim().toUpperCase();
    if (trm.includes('ERROR') || trm.includes('FAILED')) return 'error';
    return 'idle';
  }

  function extractProjectNameFromUri(rawUri) {
    if (!rawUri || typeof rawUri !== 'string') return '';
    let clean = rawUri.replace(/^file:\/\//i, '').replace(/[\\/]+$/, '');
    try { clean = decodeURIComponent(clean); } catch {}
    const parts = clean.split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  }

  function refreshCascadeTrajectorySummaries() {
    if (disposed) return Promise.resolve();
    if (cascadeSummaryInflightPromise) return cascadeSummaryInflightPromise;
    const csrf = resolveLanguageServerCsrfToken();
    if (!csrf) return Promise.resolve();
    const job = (async () => {
      try {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => { try { controller.abort(); } catch {} }, 4000) : null;
        try {
          const resp = await fetch('/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Connect-Protocol-Version': '1',
              'x-codeium-csrf-token': csrf
            },
            body: '{}',
            signal: controller ? controller.signal : undefined
          });
          if (!resp.ok) return;
          const data = await resp.json();
          const summaries = data?.trajectorySummaries;
          if (!summaries || typeof summaries !== 'object') return;
          const activeCid = resolveEffectiveSidebarActiveCid();
          for (const [cid, meta] of Object.entries(summaries)) {
            if (!cid || !meta || typeof meta !== 'object') continue;
            if (meta.trajectoryType === 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION' || meta.trajectoryType === 22 || meta.trajectoryType === 'CORTEX_TRAJECTORY_TYPE_COMMIT_MESSAGE_GENERATION' || meta.trajectoryType === 23) continue;
            const isArchived = Boolean(meta.annotations?.archived === true || meta.trajectoryMetadata?.archived === true);
            const tMeta = meta.trajectoryMetadata || {};
            const rawRoot = String(tMeta.rootConversationId || tMeta.parentConversationId || meta.parentConversationId || '').trim();
            const isSubagent = Boolean((rawRoot && rawRoot !== cid) || tMeta.isSubagent === true || meta.isSubagent === true);
            const isBattleFork = Boolean(tMeta.isBattleModeFork === true);
            if (isArchived) {
              sidebarArchivedConvIds.add(cid);
              cascadeSummaryMap.delete(cid);
              continue;
            }
            sidebarArchivedConvIds.delete(cid);
            if (isSubagent || isBattleFork) {
              sidebarHiddenSubagentIds.add(cid);
              cascadeSummaryMap.delete(cid);
              continue;
            }
            sidebarHiddenSubagentIds.delete(cid);
            const prev = cascadeSummaryMap.get(cid);
            const annotationTitle = String(meta.annotations?.title || '').trim();
            const rawSummary = String(meta.summary || '').trim();
            const title = annotationTitle || rawSummary;
            const trajPid = String(meta.trajectoryMetadata?.projectId || '').trim();
            const ws0 = Array.isArray(meta.workspaces) ? meta.workspaces[0] : null;
            const proj = extractProjectNameFromUri(ws0?.workspaceFolderAbsoluteUri || ws0?.gitRootAbsoluteUri || '');
            const mtime = meta.lastModifiedTime ? (Date.parse(meta.lastModifiedTime) || 0) : 0;
            const rawStatus = String(meta.status || '').trim();
            const runState = normalizeSidebarRunState(rawStatus, meta.latestExecutorTerminationReason);
            const lastUserViewMs = meta.lastUserViewTime ? (Date.parse(meta.lastUserViewTime) || 0) : 0;
            const markedAsUnread = Boolean(meta.annotations?.markedAsUnread);
            const unread = Boolean(markedAsUnread || meta.unread || meta.hasUnread || (lastUserViewMs > 0 && mtime > lastUserViewMs));
            if (cid !== activeCid && prev && (prev.runState === 'running' || prev.runState === 'waiting') && runState === 'idle') {
              sidebarFolderBgUnreadSet.add(cid);
            } else if (cid === activeCid && !markedAsUnread) {
              sidebarFolderBgUnreadSet.delete(cid);
              sidebarFolderViewedAtMap.set(cid, Date.now());
            }
            cascadeSummaryMap.set(cid, {
              id: cid,
              title,
              annotationTitle,
              summary: rawSummary,
              hasAnnotationTitle: Boolean(annotationTitle),
              projectId: trajPid,
              project: proj,
              mtime,
              rawStatus,
              runState,
              lastUserViewMs,
              markedAsUnread,
              unread
            });
          }
          lastCascadeSummaryFetchAt = Date.now();
          if (featureFlags.showSidebarFolders !== false && sidebarFoldersState.folders.length > 0 && typeof syncSidebarFoldersUi === 'function') {
            syncSidebarFoldersUi();
          }
          if (featureFlags.showProjectGroups === true && typeof syncSidebarProjectGroupsUi === 'function') {
            syncSidebarProjectGroupsUi();
          }
          if (autoPersistZhTitleEnabled && uiLang === 'zh') {
            scheduleAutoPersistZhTitles(150);
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      } catch {
        // 忽略后台摘要拉取失败
      } finally {
        if (cascadeSummaryInflightPromise === job) {
          cascadeSummaryInflightPromise = null;
        }
      }
    })();
    cascadeSummaryInflightPromise = job;
    return job;
  }

  function findSidebarFiberProps() {
    const list = document.querySelector('[data-testid="conversation-list-sidebar"]');
    if (!list) return null;
    try {
      const fk = Object.keys(list).find((k) => k.startsWith('__reactFiber$'));
      let f = fk ? list[fk] : null;
      for (let d = 0; d < 12 && f; d++) {
        if (Array.isArray(f.memoizedProps?.items)) return f.memoizedProps;
        f = f.return;
      }
    } catch {}
    return null;
  }

  const PERMISSION_DEFAULT_LABELS = {
    turbo: '无限',
    auto: '自动',
    default: '默认',
    request_review: '请求审核'
  };

  function resolvePermissionStateFromDom(permBtn) {
    const rawText = (permBtn?.textContent || '').replace(/\s+/g, ' ').trim();
    const presetAttr = String(permBtn?.getAttribute?.('data-perm-preset') || '').trim().toLowerCase();
    const aria = String(permBtn?.getAttribute?.('aria-label') || '').trim();
    const svgEl = permBtn?.querySelector?.('svg');
    const svgSig = String(svgEl?.innerHTML || svgEl?.querySelector?.('path')?.getAttribute?.('d') || '');

    let key = '';
    if (presetAttr === 'turbo' || presetAttr === 'auto' || presetAttr === 'default' || presetAttr === 'request_review') {
      key = presetAttr;
    } else {
      const combined = `${rawText} ${aria}`.toLowerCase();
      if (/(?:turbo|无限|unrestricted)/i.test(combined)) key = 'turbo';
      else if (/(?:request_review|review|请求审核|请求审查|审核|审查)/i.test(combined)) key = 'request_review';
      else if (/(?:\bauto\b|自动)/i.test(combined)) key = 'auto';
      else if (/(?:\bdefault\b|默认)/i.test(combined)) key = 'default';
      else if (svgSig.includes('502.92-344.77')) key = 'turbo';
      else if (svgSig.includes('595.58-384.51')) key = 'request_review';
      else if (svgSig.includes('252.31-100')) key = 'default';
      else if (svgSig.includes('480-100.77')) key = 'auto';
      else key = 'unknown';
    }
    const label = rawText || PERMISSION_DEFAULT_LABELS[key] || '未知';
    return { permissionKey: key, permissionLabel: label };
  }

  function readDesktopAppNavigationState() {
    const router = findTanStackRouter();
    const hasRouter = Boolean(router && router.state);
    const routerReady = Boolean(hasRouter && !router.state.isLoading && router.state.status !== 'pending');
    const routePath = String(router?.state?.location?.pathname || location?.pathname || '');
    const searchVal = router?.state?.location?.search;
    const routeProjectId = (searchVal && typeof searchVal === 'object' && searchVal.project)
      ? String(searchVal.project).trim()
      : getProjectIdFromLocation();

    let matchedCascadeId = '';
    if (Array.isArray(router?.state?.matches)) {
      for (let i = router.state.matches.length - 1; i >= 0; i--) {
        const cid = router.state.matches[i]?.params?.cascadeId;
        if (cid) {
          matchedCascadeId = String(cid);
          break;
        }
      }
    }

    let hasInputProps = false;
    let inExistingConversation = false;
    let inputCascadeId = '';
    let isConvoLoading = false;
    try {
      const compHost = document.querySelector('.surface-composer') || getComposerEditor();
      if (compHost) {
        const fk = Object.keys(compHost).find((k) => k.startsWith('__reactFiber$'));
        let f = fk ? compHost[fk] : null;
        for (let i = 0; i < 16 && f; i++) {
          const p = f.memoizedProps;
          if (p && typeof p === 'object' && ('inExistingConversation' in p || 'handleSubmit' in p)) {
            hasInputProps = true;
            inExistingConversation = Boolean(p.inExistingConversation);
            inputCascadeId = String(p.cascadeId || '');
            isConvoLoading = Boolean(p.isConvoLoading);
            break;
          }
          f = f.return;
        }
      }
    } catch {}

    let domSelectedProjectId = '';
    try {
      const selProj = document.querySelector('[data-active-project-id]')
        || document.querySelector('[data-testid="new-convo-project-trigger"][data-project-id]')
        || Array.from(document.querySelectorAll('[data-project-id]')).find((n) => n.getAttribute('data-selected') === 'true' || n.getAttribute('aria-pressed') === 'true');
      if (selProj) {
        domSelectedProjectId = String(selProj.getAttribute('data-active-project-id') || selProj.getAttribute('data-project-id') || '').trim();
      }
    } catch {}

    let activeDomRowId = '';
    try {
      const rows = getOrderedSidebarConversationRows();
      const activeRow = rows.find((r) => isSidebarRowActive(r, ''));
      if (activeRow) activeDomRowId = extractSidebarRowId(activeRow);
    } catch {}

    return {
      hasRouter,
      routerReady,
      routePath,
      routeProjectId,
      matchedCascadeId,
      hasComposer: Boolean(getComposerEditor()),
      hasInputProps,
      inExistingConversation,
      inputCascadeId,
      isConvoLoading,
      domSelectedProjectId,
      activeDomRowId
    };
  }

  async function waitForVerifiedNavigationState(kind, targetValue, timeoutMs = 1200) {
    const start = Date.now();
    let lastState = readDesktopAppNavigationState();
    const isMatched = (st) => {
      if (kind === 'new') {
        const pid = String(targetValue || '').trim();
        if (st.hasRouter || st.hasInputProps) {
          const inputLandingOk = st.hasInputProps && st.inExistingConversation === false && !st.isConvoLoading && !st.inputCascadeId;
          const routerLandingOk = st.hasRouter && st.routerReady && st.routePath === '/' && !st.matchedCascadeId;
          const projectOk = !pid || st.routeProjectId === pid || st.domSelectedProjectId === pid;
          return st.hasComposer && (inputLandingOk || routerLandingOk) && projectOk;
        }
        return st.hasComposer && !st.activeDomRowId && (!pid || st.domSelectedProjectId === pid);
      }
      if (kind === 'switch') {
        const cid = String(targetValue || '').trim();
        if (!cid) return false;
        if (st.hasRouter || st.hasInputProps) {
          const routerSwitched = st.hasRouter && st.routerReady && st.matchedCascadeId === cid;
          const inputSwitched = st.hasInputProps && st.inExistingConversation === true && st.inputCascadeId === cid && !st.isConvoLoading;
          return routerSwitched || inputSwitched;
        }
        return st.activeDomRowId === cid;
      }
      return false;
    };

    while (Date.now() - start <= timeoutMs) {
      lastState = readDesktopAppNavigationState();
      if (isMatched(lastState)) return { ok: true, state: lastState };
      await new Promise((r) => setTimeout(r, 40));
    }
    return { ok: false, state: lastState };
  }

  async function navigateSpaRoute(targetHref, options = {}) {
    const href = String(targetHref || '/').trim() || '/';
    const cMatch = href.match(/^\/c\/([^/?#]+)/);
    const pId = parseProjectIdFromHref(href);
    let method = '';

    if (cMatch) {
      const cid = cMatch[1];
      const row = findSidebarRowById(cid);
      const link = row?.querySelector('a[href]')
        || document.querySelector(`a[href="/c/${escapeCssIdent(cid)}"]`)
        || document.querySelector(`a[href*="/c/${escapeCssIdent(cid)}"]`)
        || row;
      if (link && typeof link.click === 'function') {
        link.click();
        method = 'dom-link';
      }
    } else if (pId) {
      if (options.preferNativeProjectAction) {
        const nativeRes = triggerNativeProjectNewChat(pId);
        if (nativeRes?.triggered) method = nativeRes.method;
      }
      if (!method) {
        const projLink = document.querySelector(`a[href="/?project=${escapeCssIdent(pId)}"]`)
          || Array.from(document.querySelectorAll('a[href*="project="]')).find((a) => parseProjectIdFromHref(a.getAttribute('href')) === pId);
        if (projLink && typeof projLink.click === 'function') {
          projLink.click();
          method = 'dom-link';
        }
      }
    } else if (href === '/') {
      const newBtn = document.querySelector('a[data-testid="new-conversation-button"], [data-testid="new-conversation-button"] a, [data-testid="new-conversation-button"]');
      if (newBtn && typeof newBtn.click === 'function') {
        newBtn.click();
        method = 'dom-link';
      }
    }

    if (!method) {
      const router = findTanStackRouter();
      if (router) {
        try {
          if (typeof router.history?.push === 'function') {
            router.history.push(href);
            method = 'router-history';
          } else if (typeof router.navigate === 'function') {
            if (pId) await router.navigate({ to: '/', search: { project: pId } });
            else await router.navigate({ to: href, search: {} });
            method = 'router-navigate';
          }
        } catch {}
      }
    }

    if (!method && typeof window !== 'undefined' && typeof window.history?.pushState === 'function') {
      try {
        window.history.pushState({}, '', href);
        const ev = typeof PopStateEvent === 'function' ? new PopStateEvent('popstate') : new Event('popstate');
        window.dispatchEvent(ev);
        method = 'popstate-dispatch';
      } catch {}
    }

    if (!method) {
      return { ok: false, error: '未找到可用的桌面端导航控制接口' };
    }
    return { ok: true, method };
  }

  function extractSidebarStoreCatalog() {
    const projectMap = new Map();
    const convs = [];
    const seenConv = new Set();

    const addProject = (raw) => {
      const id = cleanSidebarPid(raw?.id);
      const name = String(raw?.name || raw?.label || '').trim();
      if (!id || !name || isSyntheticSidebarProjectName(name) || /^pinned$/i.test(name)) return;
      if (name === 'swarm/swarm_board') return;
      const prev = projectMap.get(id);
      if (!prev) {
        projectMap.set(id, {
          id,
          name,
          kind: String(raw?.kind || 'project'),
          isCollapsed: Boolean(raw?.isCollapsed)
        });
      } else if (raw?.isCollapsed !== undefined) {
        prev.isCollapsed = Boolean(raw.isCollapsed);
      }
    };

    try {
      const listEl = document.querySelector('[data-testid="conversation-list-sidebar"]');
      if (listEl) {
        const fk = Object.keys(listEl).find((k) => k.startsWith('__reactFiber$'));
        let f = fk ? listEl[fk] : null;
        const collapsedById = new Map();
        const convGroupMap = new Map();

        // 从虚拟列表 items 读取当前折叠态与会话归属映射
        const uMc = f?.return;
        if (Array.isArray(uMc?.memoizedProps?.items)) {
          for (const it of uMc.memoizedProps.items) {
            if (!it || typeof it !== 'object') continue;
            if (it.type === 'header' && typeof it.id === 'string' && it.id.startsWith('header-')) {
              collapsedById.set(it.id.slice(7), Boolean(it.isCollapsed));
            } else if (it.type === 'row' && it.cascadeId && it.groupId) {
              convGroupMap.set(String(it.cascadeId), String(it.groupId));
            }
          }
        }

        // 向上查找包含完整项目分组（含折叠组内全量会话）的 Hook 状态
        let groups = null;
        for (let d = 0; d < 16 && f; d++) {
          let st = f.memoizedState;
          let guard = 0;
          while (st && guard++ < 30) {
            const val = st.memoizedState;
            if (Array.isArray(val) && val.length > 0 && val[0] && typeof val[0] === 'object'
              && typeof val[0].id === 'string' && (Array.isArray(val[0].entries) || Array.isArray(val[0].conversationIds))) {
              groups = val;
              break;
            }
            st = st.next;
          }
          if (groups) break;
          f = f.return;
        }

        if (Array.isArray(groups)) {
          for (const g of groups) {
            if (!g || typeof g !== 'object') continue;
            const gId = String(g.id || '').trim();
            const gName = String(g.label || '').trim();
            if (!gId || gName === 'swarm/swarm_board') continue;
            const entries = Array.isArray(g.entries) ? g.entries : [];
            if ((gId === 'outside-of-project' || gId === 'standalone') && entries.length === 0) continue;
            addProject({
              id: gId,
              name: gName || gId,
              kind: g.kind || 'project',
              isCollapsed: collapsedById.get(gId)
            });
            for (const entry of entries) {
              const cid = String(entry?.cascadeId || entry?.conversation?.conversationId || '').trim();
              if (!cid || seenConv.has(cid)) continue;
              seenConv.add(cid);
              const rawSummary = String(entry?.conversation?.summary || '').replace(/\s+/g, ' ').trim();
              const cachedZh = (uiLang === 'zh' && !sidebarUserRenamedIds.has(cid)) ? sidebarZhCache.get(cid) : '';
              // 逐候选单独过滤合成/默认占位 ID 后再按权威优先级选择：语言服务元数据 > 语言服务摘要 > 干净 entry.projectId > 分组猜测
              const trajMetaPid = cleanSidebarPid(entry?.conversation?.trajectoryMetadata?.projectId);
              const summaryPid = cleanSidebarPid(cascadeSummaryMap.get(cid)?.projectId);
              const entryDirectPid = cleanSidebarPid(entry?.projectId);
              const authoritativePid = trajMetaPid || summaryPid || entryDirectPid;
              const hookGrpPid = (!/^pinned$/i.test(gName) && !isSyntheticSidebarProjectName(gName)) ? cleanSidebarPid(gId) : '';
              const virtualGrpPid = cleanSidebarPid(convGroupMap.get(cid));
              const pid = authoritativePid || hookGrpPid || virtualGrpPid || '';
              const resolvedName = (pid && projectMap.get(pid)?.name)
                ? projectMap.get(pid).name
                : ((pid && pid === hookGrpPid && !isSyntheticSidebarProjectName(gName)) ? gName : '');
              convs.push({
                id: cid,
                projectId: pid,
                authoritativeProjectId: authoritativePid,
                projectName: resolvedName,
                title: (cachedZh || rawSummary || cid.slice(0, 8)).slice(0, 80),
                timeKey: toSafeNumber(entry?.timeKey),
                workspaceUri: String(entry?.workspaceUriStr || '')
              });
            }
          }
        }
      }
    } catch {}

    // DOM 项目标题栏回退与补充（兼容无 React Fiber 的环境及测试 DOM）
    try {
      const headers = document.querySelectorAll('[data-testid="project-header"]');
      for (const btn of headers) {
        const name = String(btn.getAttribute('data-project-label') || btn.textContent || '').replace(/\s+/g, ' ').trim();
        const wrap = btn.parentElement?.parentElement || btn.parentElement;
        const projLink = wrap?.querySelector?.('a[href*="project="]');
        const pid = parseProjectIdFromHref(projLink?.getAttribute?.('href')) || btn.getAttribute('data-project-id') || '';
        if (!pid || !name) continue;
        addProject({
          id: pid,
          name,
          kind: 'project',
          isCollapsed: btn.getAttribute('aria-expanded') === 'false'
        });
      }
    } catch {}

    return {
      projects: Array.from(projectMap.values()),
      conversations: convs
    };
  }

  function collectSidebarConversations(limit = 0, preloadedStoreCatalog = null) {
    const maxItems = Number(limit) > 0 ? Number(limit) : Infinity;
    const currentId = getSessionIdFromLocation() || '';
    const rows = getOrderedSidebarConversationRows();
    const list = [];
    const byId = new Map();
    const domProjectMap = new Map();

    // 从当前渲染序列追踪 DOM 行所属的项目头（用于无 Fiber 时的 DOM 分组推断）
    try {
      const nodes = document.querySelectorAll('[data-testid="project-header"], [data-testid="conversation-row-sidebar"]');
      let activeHeaderPid = '';
      for (const n of nodes) {
        if (n.getAttribute('data-testid') === 'project-header') {
          const wrap = n.parentElement?.parentElement || n.parentElement;
          const pLink = wrap?.querySelector?.('a[href*="project="]');
          const rawHdrPid = parseProjectIdFromHref(pLink?.getAttribute?.('href')) || n.getAttribute('data-project-id') || '';
          const hdrLabel = String(n.getAttribute('data-project-label') || n.textContent || '').replace(/\s+/g, ' ').trim();
          activeHeaderPid = (!isSyntheticSidebarProjectName(hdrLabel) && !/^pinned$/i.test(hdrLabel)) ? cleanSidebarPid(rawHdrPid) : '';
        } else {
          const cid = extractSidebarRowId(n);
          if (cid && activeHeaderPid) domProjectMap.set(cid, activeHeaderPid);
        }
      }
    } catch {}

    const storeCatalog = preloadedStoreCatalog || extractSidebarStoreCatalog();
    const storeById = new Map(storeCatalog.conversations.map((c) => [c.id, c]));
    const storeProjById = new Map(storeCatalog.projects.map((p) => [p.id, p]));

    for (const row of rows) {
      const id = extractSidebarRowId(row);
      if (!id || byId.has(id)) continue;
      const storeMeta = storeById.get(id);
      const sumMeta = cascadeSummaryMap.get(id);
      const storeAuthPid = cleanSidebarPid(storeMeta?.authoritativeProjectId);
      const summaryPid = cleanSidebarPid(sumMeta?.projectId);
      const storeFallbackPid = cleanSidebarPid(storeMeta?.projectId);
      const domFallbackPid = cleanSidebarPid(domProjectMap.get(id));
      const authoritativePid = storeAuthPid || summaryPid;
      const resolvedPid = authoritativePid || storeFallbackPid || domFallbackPid || '';
      const resolvedPName = storeProjById.get(resolvedPid)?.name
        || (resolvedPid === storeMeta?.projectId ? (storeMeta?.projectName || '') : '')
        || (!authoritativePid && sumMeta?.project ? sumMeta.project : '');
      const title = getSidebarRowDisplayTitle(row);
      const active = isSidebarRowActive(row, currentId);
      const domBusy = Boolean(row.querySelector('[data-testid="status-loading-spinner"], button[aria-label*="停止"], button[aria-label*="Stop"]'));
      const domUnread = Boolean(row.querySelector('[data-testid="status-unread-dot"]'));
      const pinned = row.getAttribute('data-pinned') === 'true';
      const item = {
        id,
        title: title.slice(0, 80),
        active,
        projectId: resolvedPid,
        ...(authoritativePid ? { authoritativeProjectId: authoritativePid } : {}),
        projectName: resolvedPName,
        domBusy,
        domUnread,
        pinned,
        timeKey: toSafeNumber(storeMeta?.timeKey)
      };
      byId.set(id, item);
      list.push(item);
      if (list.length >= maxItems) break;
    }

    for (const sc of storeCatalog.conversations) {
      if (list.length >= maxItems) break;
      if (byId.has(sc.id)) continue;
      const sumMeta = cascadeSummaryMap.get(sc.id);
      const authPid = cleanSidebarPid(sc.authoritativeProjectId) || cleanSidebarPid(sumMeta?.projectId);
      const resolvedPid = authPid || cleanSidebarPid(sc.projectId) || '';
      const resolvedName = storeProjById.get(resolvedPid)?.name
        || (resolvedPid === sc.projectId ? (sc.projectName || '') : '');
      const item = {
        id: sc.id,
        title: sc.title,
        active: Boolean(currentId && sc.id === currentId),
        projectId: resolvedPid,
        ...(authPid ? { authoritativeProjectId: authPid } : {}),
        projectName: resolvedName,
        domBusy: false,
        domUnread: false,
        pinned: false,
        timeKey: toSafeNumber(sc.timeKey)
      };
      byId.set(sc.id, item);
      list.push(item);
    }

    return list;
  }

  function isSyntheticSidebarProjectId(raw) {
    const id = String(raw || '').trim();
    return !id || id === 'default' || id === 'ungrouped' || id === 'pinned' || /^dom:/i.test(id) || /^name:/i.test(id);
  }

  function cleanSidebarPid(raw) {
    const id = String(raw || '').trim();
    return isSyntheticSidebarProjectId(id) ? '' : id;
  }

  function isSyntheticSidebarProjectName(raw) {
    const name = String(raw || '').trim();
    return !name || name === '默认项目' || name === '未归属项目' || name === '未命名项目';
  }

  function isSyntheticSidebarGroupHeader(rawId, rawName) {
    const id = String(rawId || '').trim();
    const name = String(rawName || '').trim();
    if (id && isSyntheticSidebarProjectId(id)) return true;
    if (/^pinned$/i.test(name) || isSyntheticSidebarProjectName(name)) return true;
    return false;
  }

  function collectSidebarProjectGroups(limit = 60, preloadedStoreCatalog = null) {
    const currentId = getSessionIdFromLocation() || '';
    const storeCatalog = preloadedStoreCatalog || extractSidebarStoreCatalog();
    const storeConvById = new Map(storeCatalog.conversations.map((c) => [c.id, c]));
    const storeProjById = new Map(storeCatalog.projects.map((p) => [p.id, p]));
    const domRows = getOrderedSidebarConversationRows();
    const domRowMap = new Map();
    for (const row of domRows) {
      const id = extractSidebarRowId(row);
      if (!id) continue;
      domRowMap.set(id, {
        title: getSidebarRowDisplayTitle(row),
        active: isSidebarRowActive(row, currentId)
      });
    }

    const resolveConvTitle = (cid) => (
      domRowMap.get(cid)?.title
      || sidebarZhCache.get(cid)
      || sidebarRawTitleMap.get(cid)
      || cascadeSummaryMap.get(cid)?.title
      || `对话 ${cid.slice(0, 8)}`
    );

    const groups = [];
    const groupById = new Map();
    const ensureGroup = (gid, name, count = 0, isCollapsed = false, explicitKey = '') => {
      const rawId = String(gid || '').trim();
      const cleanId = cleanSidebarPid(rawId);
      const rawName = String(name || '').trim();
      const safeName = (!rawName || rawName === '默认项目') ? '未归属项目' : rawName;
      const cleanExplicitKey = String(explicitKey || '').trim();
      const safeExplicitKey = (cleanExplicitKey && cleanExplicitKey !== 'default' && !/^dom:默认项目$/i.test(cleanExplicitKey) && !/^name:默认项目$/i.test(cleanExplicitKey))
        ? cleanExplicitKey
        : '';
      const key = String(safeExplicitKey || cleanId || `name:${safeName}`).trim();
      if (groupById.has(key)) return groupById.get(key);
      const grp = {
        id: cleanId,
        key,
        name: safeName,
        count: Number(count) || 0,
        isCollapsed: Boolean(isCollapsed),
        active: false,
        conversations: []
      };
      groups.push(grp);
      groupById.set(key, grp);
      if (cleanId && !groupById.has(cleanId)) groupById.set(cleanId, grp);
      return grp;
    };

    const resolveKnownGroupForRow = (cid) => {
      const storeMeta = storeConvById.get(cid);
      const sumMeta = cascadeSummaryMap.get(cid);
      // 语言服务元数据 / 摘要归属优先于 Hook 分组推断
      const authoritativePid = cleanSidebarPid(storeMeta?.authoritativeProjectId)
        || cleanSidebarPid(sumMeta?.projectId);
      if (authoritativePid) {
        if (authoritativePid === 'outside-of-project' || authoritativePid === 'standalone') {
          return ensureGroup('', '独立对话', 0, false, authoritativePid);
        }
        const existingGrp = groupById.get(authoritativePid);
        const realName = storeProjById.get(authoritativePid)?.name
          || existingGrp?.name
          || (authoritativePid === storeMeta?.projectId && !isSyntheticSidebarProjectName(storeMeta?.projectName) ? storeMeta.projectName : '')
          || sumMeta?.project
          || authoritativePid;
        return ensureGroup(authoritativePid, realName, 0, Boolean(storeProjById.get(authoritativePid)?.isCollapsed));
      }
      const sumProj = sumMeta?.project || '';
      if (sumProj) {
        const matched = groups.find((g) => g.name === sumProj)
          || storeCatalog.projects.find((p) => p.name === sumProj);
        if (matched) {
          return matched.conversations ? matched : ensureGroup(matched.id, matched.name, 0, Boolean(matched.isCollapsed));
        }
      }
      const inferredStorePid = cleanSidebarPid(storeMeta?.projectId);
      if (inferredStorePid) {
        if (inferredStorePid === 'outside-of-project' || inferredStorePid === 'standalone') {
          return ensureGroup('', '独立对话', 0, false, inferredStorePid);
        }
        const existingGrp = groupById.get(inferredStorePid);
        const realName = storeProjById.get(inferredStorePid)?.name
          || existingGrp?.name
          || (!isSyntheticSidebarProjectName(storeMeta?.projectName) ? storeMeta.projectName : '')
          || inferredStorePid;
        return ensureGroup(inferredStorePid, realName, 0, Boolean(storeProjById.get(inferredStorePid)?.isCollapsed));
      }
      return null;
    };

    const fiberProps = findSidebarFiberProps();
    const fiberItems = Array.isArray(fiberProps?.items) ? fiberProps.items : null;
    if (fiberItems && fiberItems.some((x) => x && (x.type === 'header' || x.type === 'row'))) {
      let curGrp = null;
      for (const it of fiberItems) {
        if (!it || typeof it !== 'object') continue;
        if (it.type === 'header') {
          const rawHeaderId = String(it.id || '').replace(/^header-/, '').trim();
          const hdrName = String(it.label || '').trim();
          if (isSyntheticSidebarGroupHeader(rawHeaderId, hdrName)) {
            curGrp = null;
            continue;
          }
          curGrp = ensureGroup(rawHeaderId, hdrName, it.count || 0, Boolean(it.isCollapsed), rawHeaderId || `name:${hdrName}`);
        } else if (it.type === 'row') {
          const cid = String(it.cascadeId || it.id || '').trim();
          if (!cid) continue;
          const explicitGrp = (it.groupId && !isSyntheticSidebarProjectId(it.groupId)) ? groupById.get(String(it.groupId)) : null;
          // 权威会话归属（Hook 状态 / 语言服务摘要）必须高于虚拟列表 groupId 与前置 header 猜测
          const targetGrp = resolveKnownGroupForRow(cid) || explicitGrp || curGrp || ensureGroup('', '未归属项目', 0, false, 'ungrouped');
          if (targetGrp.conversations.some((c) => c.id === cid)) continue;
          const domMeta = domRowMap.get(cid);
          const active = Boolean(domMeta?.active || (currentId && cid === currentId));
          const isUngroupedTarget = !targetGrp.id && (targetGrp.key === 'ungrouped' || targetGrp.key === 'outside-of-project' || targetGrp.key === 'standalone');
          targetGrp.conversations.push({
            id: cid,
            title: resolveConvTitle(cid).slice(0, 80),
            active,
            ...(targetGrp.id ? { projectId: targetGrp.id } : {}),
            project: isUngroupedTarget ? '' : targetGrp.name
          });
        }
      }
      if (cascadeSummaryMap.size > 0) {
        const summariesSorted = Array.from(cascadeSummaryMap.values()).sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
        for (const grp of groups) {
          if (grp.conversations.length > 0 && grp.conversations.length >= grp.count) continue;
          for (const meta of summariesSorted) {
            if (!meta || meta.project !== grp.name) continue;
            if (grp.conversations.some((c) => c.id === meta.id)) continue;
            grp.conversations.push({
              id: meta.id,
              title: resolveConvTitle(meta.id).slice(0, 80),
              active: Boolean(domRowMap.get(meta.id)?.active || (currentId && meta.id === currentId)),
              ...(grp.id ? { projectId: grp.id } : {}),
              project: grp.name
            });
          }
        }
      }
    } else {
      const container = document.querySelector('[data-testid="conversation-list-sidebar"]') || document;
      const nodes = container.querySelectorAll('[data-testid="project-header"], [data-testid="conversation-row-sidebar"]');
      let curGrp = null;
      for (const node of nodes) {
        const tid = node.getAttribute?.('data-testid');
        if (tid === 'project-header') {
          const pname = (node.textContent || '').replace(/\s+/g, ' ').trim();
          const wrap = node.parentElement?.parentElement || node.parentElement;
          const pLink = wrap?.querySelector?.('a[href*="project="]');
          const hdrPid = parseProjectIdFromHref(pLink?.getAttribute?.('href')) || node.getAttribute?.('data-project-id') || '';
          if (isSyntheticSidebarGroupHeader(hdrPid, pname)) {
            curGrp = null;
            continue;
          }
          curGrp = ensureGroup(hdrPid, pname, 0, false, hdrPid || `dom:${pname}`);
        } else if (tid === 'conversation-row-sidebar') {
          const cid = extractSidebarRowId(node);
          if (!cid) continue;
          // 权威会话归属优先于 DOM 前置 project-header 猜测（防止虚拟列表隐藏置顶行原组头后误落入前一组）
          const targetGrp = resolveKnownGroupForRow(cid) || curGrp || ensureGroup('', '未归属项目', 0, false, 'ungrouped');
          if (targetGrp.conversations.some((c) => c.id === cid)) continue;
          const active = isSidebarRowActive(node, currentId);
          const isUngroupedTarget = !targetGrp.id && (targetGrp.key === 'ungrouped' || targetGrp.key === 'outside-of-project' || targetGrp.key === 'standalone');
          targetGrp.conversations.push({
            id: cid,
            title: getSidebarRowDisplayTitle(node).slice(0, 80),
            active,
            ...(targetGrp.id ? { projectId: targetGrp.id } : {}),
            project: isUngroupedTarget ? '' : targetGrp.name
          });
        }
      }
    }

    let projectGroups = groups.filter((g) => g.conversations.length > 0 || g.count > 0);
    if (!projectGroups.length && groups.length) projectGroups = groups;

    const flatConversations = [];
    for (const grp of projectGroups) {
      grp.count = Math.max(grp.count || 0, grp.conversations.length);
      grp.active = grp.conversations.some((c) => c.active);
      for (const conv of grp.conversations) {
        if (flatConversations.length < limit || conv.active) {
          if (!flatConversations.some((c) => c.id === conv.id)) {
            flatConversations.push(conv);
          }
        }
      }
    }
    return { projectGroups, conversations: flatConversations.slice(0, limit) };
  }

  function getModelSelectorContext() {
    try {
      const btn = document.querySelector('[data-testid="model-selector-trigger"]');
      if (!btn) return null;
      const fk = Object.keys(btn).find((k) => k.startsWith('__reactFiber$'));
      let f = fk ? btn[fk] : null;
      for (let i = 0; i < 28 && f; i++) {
        const v = f.memoizedProps?.value;
        if (v && typeof v.setSelectedModel === 'function' && (
          Array.isArray(v.modelOptions) ||
          Array.isArray(v.userStatus?.cascadeModelConfigData?.clientModelConfigs)
        )) {
          return v;
        }
        f = f.return;
      }
    } catch {}
    return null;
  }

  function resolveSelectableModelPool(modelCtx) {
    const allowCache = !(arguments.length > 1 && arguments[1] && arguments[1].allowCache === false);
    const resolveFallbackOrReduxPool = () => {
      if (!allowCache) return null;
      if (lastKnownModelPoolCache && Array.isArray(lastKnownModelPoolCache.options) && lastKnownModelPoolCache.options.length > 0) {
        return {
          source: `cached-${lastKnownModelPoolCache.source}`,
          options: lastKnownModelPoolCache.options,
          fallbackConfigs: lastKnownModelPoolCache.fallbackConfigs,
          groupedModels: lastKnownModelPoolCache.groupedModels || null,
          fromCache: true
        };
      }
      const reduxCfg = getReduxCascadeModelConfigData();
      const { fallbackConfigs: reduxFallbacks, normalized: reduxNormalized } = normalizeClientModelConfigsList(reduxCfg?.clientModelConfigs);
      if (reduxNormalized.length > 0) {
        return {
          source: 'redux-userStatus',
          options: reduxNormalized,
          fallbackConfigs: reduxFallbacks,
          groupedModels: reduxCfg?.groupedModels || null,
          fromCache: true
        };
      }
      return null;
    };
    if (!modelCtx || typeof modelCtx.setSelectedModel !== 'function') {
      return resolveFallbackOrReduxPool() || { source: 'none', options: [], fallbackConfigs: [], fromCache: false };
    }
    const cascadeCfg = modelCtx.userStatus?.cascadeModelConfigData || null;
    const { fallbackConfigs, normalized: normalizedFallback } = normalizeClientModelConfigsList(cascadeCfg?.clientModelConfigs);
    const directOptions = Array.isArray(modelCtx.modelOptions)
      ? modelCtx.modelOptions.filter((o) => o && typeof o === 'object' && !o.disabled && o.label)
      : [];
    const cacheResolvedPool = (source, options) => {
      if (Array.isArray(options) && options.length > 0) {
        lastKnownModelPoolCache = {
          source,
          options: options.map((o) => ({ ...o })),
          fallbackConfigs: fallbackConfigs.map((c) => ({ ...c })),
          groupedModels: cascadeCfg?.groupedModels || null,
          orchestratorPlanners: Array.isArray(modelCtx.orchestratorPlanners)
            ? modelCtx.orchestratorPlanners.map((p) => ({ ...p }))
            : [],
          orchestratorDefaultPlanner: (modelCtx.orchestratorDefaultPlanner && typeof modelCtx.orchestratorDefaultPlanner === 'object')
            ? { ...modelCtx.orchestratorDefaultPlanner }
            : null,
          canSelectOrchPlanner: typeof modelCtx.orchestratorPick?.select === 'function',
          at: Date.now()
        };
      }
    };
    if (directOptions.length > 0) {
      cacheResolvedPool('modelOptions', directOptions);
      return { source: 'modelOptions', options: directOptions, fallbackConfigs, fromCache: false };
    }
    if (normalizedFallback.length > 0) {
      cacheResolvedPool('clientModelConfigs', normalizedFallback);
      return { source: 'clientModelConfigs', options: normalizedFallback, fallbackConfigs, fromCache: false };
    }
    return resolveFallbackOrReduxPool() || { source: 'empty', options: [], fallbackConfigs: [], fromCache: false };
  }

  function normalizeClientModelConfigsList(configs) {
    if (!Array.isArray(configs)) return { fallbackConfigs: [], normalized: [] };
    const fallbackConfigs = configs.filter((c) => c && typeof c === 'object' && !c.disabled && c.label);
    const normalized = fallbackConfigs.map((c) => {
      const modelEnum = typeof c.value === 'number'
        ? c.value
        : (typeof c.modelOrAlias?.model === 'number' ? c.modelOrAlias.model : undefined);
      const modelAlias = (typeof c.modelOrAlias?.model === 'string' && c.modelOrAlias.model.trim())
        ? c.modelOrAlias.model.trim()
        : (typeof c.modelId === 'string' ? c.modelId : '');
      return {
        ...c,
        label: String(c.label),
        modelId: String(c.modelId || modelAlias || ''),
        ...(modelEnum !== undefined ? { value: modelEnum } : (modelAlias ? { value: modelAlias } : {}))
      };
    });
    return { fallbackConfigs, normalized };
  }

  function getReduxCascadeModelConfigData() {
    try {
      const st = getAntigravityReduxStore()?.getState?.();
      const us = st?.userStatus;
      const cfg = us?.cascadeModelConfigData || us?.userStatus?.cascadeModelConfigData || null;
      return (cfg && typeof cfg === 'object') ? cfg : null;
    } catch {
      return null;
    }
  }

  let lastKnownModelPoolCache = null;
  let cachedAntigravityReduxStore = null;

  function getAntigravityReduxStore() {
    try {
      if (cachedAntigravityReduxStore && typeof cachedAntigravityReduxStore.getState === 'function') {
        const st = cachedAntigravityReduxStore.getState();
        if (st && typeof st === 'object' && 'modelSelection' in st) {
          return cachedAntigravityReduxStore;
        }
        cachedAntigravityReduxStore = null;
      }
      const roots = [document.getElementById('root'), document.body?.firstElementChild].filter(Boolean);
      for (const root of roots) {
        const fk = Object.keys(root).find((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
        const start = fk ? root[fk] : null;
        if (!start) continue;
        const queue = [start];
        let visited = 0;
        while (queue.length && visited < 1200) {
          const cur = queue.shift();
          visited += 1;
          const stObj = cur?.memoizedProps?.value?.store || cur?.memoizedProps?.store;
          if (stObj && typeof stObj.getState === 'function') {
            const st = stObj.getState();
            if (st && typeof st === 'object' && 'modelSelection' in st) {
              cachedAntigravityReduxStore = stObj;
              return stObj;
            }
          }
          if (cur?.child) queue.push(cur.child);
          if (cur?.sibling) queue.push(cur.sibling);
        }
      }
    } catch {}
    return null;
  }

  function getModelSelectorConversationId() {
    try {
      const btn = document.querySelector('[data-testid="model-selector-trigger"]');
      if (!btn) return '';
      const fk = Object.keys(btn).find((k) => k.startsWith('__reactFiber$'));
      let f = fk ? btn[fk] : null;
      for (let i = 0; i < 32 && f; i++) {
        const mp = f.memoizedProps;
        if (mp && typeof mp.conversationId === 'string' && mp.conversationId.trim()) {
          return mp.conversationId.trim();
        }
        f = f.return;
      }
    } catch {}
    return '';
  }

  const isolatedSelectedModelMap = new Map();

  function touchIsolatedSelectedModel(convId, entry) {
    const cid = String(convId || '').trim();
    if (!cid || cid === '__new__' || !entry || typeof entry !== 'object') return;
    if (isolatedSelectedModelMap.has(cid)) isolatedSelectedModelMap.delete(cid);
    isolatedSelectedModelMap.set(cid, { ...entry, at: Date.now() });
    if (isolatedSelectedModelMap.size > 64) {
      const oldest = isolatedSelectedModelMap.keys().next().value;
      if (oldest !== undefined) isolatedSelectedModelMap.delete(oldest);
    }
  }

  function buildModelSelectionSnapshot(modelCtx, overrideSpec = null) {
    const EFFORT_ORDER = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
    const EFFORT_DISPLAY = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max' };
    const selectablePool = resolveSelectableModelPool(modelCtx);
    const useCachedPool = Boolean(selectablePool.fromCache && lastKnownModelPoolCache);
    const cascadeCfg = modelCtx?.userStatus?.cascadeModelConfigData || null;
    const rawGroupedModels = cascadeCfg?.groupedModels || selectablePool.groupedModels || (useCachedPool ? lastKnownModelPoolCache?.groupedModels : null) || null;
    const lookupGroupedModelCfg = (baseId) => {
      const key = String(baseId || '').trim().toLowerCase();
      if (!key || !rawGroupedModels) return null;
      if (typeof rawGroupedModels.get === 'function') return rawGroupedModels.get(key) || null;
      if (typeof rawGroupedModels === 'object' && key in rawGroupedModels) return rawGroupedModels[key] || null;
      return null;
    };
    const parseEffortFromModelItem = (rawLbl, rawId) => {
      const idM = String(rawId || '').trim().match(/^(.*?)-(xhigh|high|medium|low|max)$/i);
      const lblM = String(rawLbl || '').trim().match(/^(.*?)\s*\((Extra\s+High|XHigh|High|Medium|Low|Max)\)\s*$/i);
      const rawEff = idM ? idM[2].toLowerCase() : (lblM ? lblM[2].toLowerCase().replace(/\s+/g, '') : '');
      const effKey = rawEff === 'extrahigh' ? 'xhigh' : rawEff;
      const baseId = idM ? idM[1].toLowerCase() : (String(rawId || '').trim() || (lblM ? lblM[1].trim() : String(rawLbl || '').trim())).toLowerCase();
      const groupedEntry = lookupGroupedModelCfg(baseId);
      const groupedLevels = Array.isArray(groupedEntry?.supportedThinkingLevels) ? groupedEntry.supportedThinkingLevels : [];
      const matchedLevel = effKey
        ? groupedLevels.find((lv) => String(lv?.thinkingSuffix || '').trim().toLowerCase() === effKey)
        : null;
      const effLabel = String(matchedLevel?.thinkingDisplayName || EFFORT_DISPLAY[effKey] || '').trim();
      const defaultEffort = String(groupedEntry?.defaultThinkingSuffix || '').trim().toLowerCase();
      const baseName = String(groupedEntry?.displayName || (lblM ? lblM[1].trim() : String(rawLbl || '').trim())).trim();
      return { effKey, effLabel, defaultEffort, baseName, baseId };
    };
    const fallbackClientConfigs = selectablePool.fallbackConfigs;
    const rawModels = selectablePool.options;
    const hasOverride = Boolean(overrideSpec && typeof overrideSpec === 'object');
    const effSelectedModel = hasOverride ? (overrideSpec.selectedOption || null) : (modelCtx?.selectedModel || null);
    const baseModel = hasOverride
      ? String(effSelectedModel?.label || overrideSpec.fallbackDisplayModel || '').trim()
      : (modelCtx?.selectedModel?.label || detectCurrentModelText());
    const selectedRawLabel = String(effSelectedModel?.label || (!hasOverride && !modelCtx ? baseModel : '') || '').trim();
    const selectedRawModelId = String(effSelectedModel?.modelId || '').trim();
    const isOrchOption = (o) => Boolean(o && /orchestrator/i.test(`${o.modelId || ''} ${o.label || ''}`));
    const isOrchestratorSelected = isOrchOption(effSelectedModel) || (!hasOverride && !effSelectedModel && /^orchestrator\b/i.test(baseModel));
    const canSelectOrchPlanner = typeof modelCtx?.orchestratorPick?.select === 'function'
      || Boolean(useCachedPool && lastKnownModelPoolCache?.canSelectOrchPlanner);
    const rawPlannerPool = Array.isArray(modelCtx?.orchestratorPlanners)
      ? modelCtx.orchestratorPlanners
      : (useCachedPool && Array.isArray(lastKnownModelPoolCache?.orchestratorPlanners) ? lastKnownModelPoolCache.orchestratorPlanners : []);
    const rawPlanners = canSelectOrchPlanner
      ? rawPlannerPool.filter((p) =>
          p && typeof p === 'object' && !p.disabled && p.label && typeof p.value === 'number' && p.value > 0
        )
      : [];
    const orchDefaultPlanner = (modelCtx?.orchestratorDefaultPlanner && typeof modelCtx.orchestratorDefaultPlanner === 'object')
      ? modelCtx.orchestratorDefaultPlanner
      : (useCachedPool ? (lastKnownModelPoolCache?.orchestratorDefaultPlanner || null) : null);
    const hasOrchBaseInPool = rawModels.some((o) => isOrchOption(o));
    const pickedOrchValue = hasOverride
      ? (typeof overrideSpec.pickedOrchValue === 'number' ? overrideSpec.pickedOrchValue : 0)
      : (typeof modelCtx?.orchestratorPick?.model === 'number' ? modelCtx.orchestratorPick.model : 0);
    let activeOrchPlanner = null;
    if (rawPlanners.length > 0 && hasOrchBaseInPool) {
      if (pickedOrchValue > 0) {
        activeOrchPlanner = rawPlanners.find((p) => Number(p.value) === pickedOrchValue) || null;
      }
      if (!activeOrchPlanner && isOrchestratorSelected) {
        const selSlugMatch = selectedRawModelId.match(/orchestrator-(neon|argon|carbon|hydrogen)/i);
        const selSlug = selSlugMatch ? selSlugMatch[1].toLowerCase() : (/orchestrator$/i.test(selectedRawModelId) ? 'carbon' : '');
        if (selSlug) {
          activeOrchPlanner = rawPlanners.find((p) => String(p.modelId || '').toLowerCase().includes(`${selSlug}-high`))
            || rawPlanners.find((p) => String(p.modelId || '').toLowerCase().includes(selSlug))
            || null;
        }
      }
      if (!activeOrchPlanner && orchDefaultPlanner && typeof orchDefaultPlanner === 'object') {
        const defId = String(orchDefaultPlanner.modelId || '');
        const defLbl = String(orchDefaultPlanner.label || '');
        activeOrchPlanner = rawPlanners.find((p) => (defId && p.modelId === defId) || (defLbl && p.label === defLbl)) || rawPlanners[0] || null;
      }
    }
    const primaryOrchOption = (() => {
      if (Array.isArray(modelCtx?.groups)) {
        for (const grp of modelCtx.groups) {
          const found = Array.isArray(grp?.options) ? grp.options.find((o) => o && !o.disabled && isOrchOption(o)) : null;
          if (found) return found;
        }
      }
      return rawModels.find((o) => isOrchOption(o)) || null;
    })();
    const orchestratorConfig = (canSelectOrchPlanner && rawPlanners.length > 0 && primaryOrchOption) ? {
      enabled: true,
      canSelectPlanner: true,
      active: isOrchestratorSelected,
      pickedValue: isOrchestratorSelected ? pickedOrchValue : 0,
      pickedModelId: activeOrchPlanner ? String(activeOrchPlanner.modelId || '') : '',
      pickedLabel: activeOrchPlanner ? String(activeOrchPlanner.label || '') : '',
      defaultModelId: String(orchDefaultPlanner?.modelId || ''),
      orchestratorModelId: String((isOrchestratorSelected ? selectedRawModelId : '') || primaryOrchOption?.modelId || 'gemini-pro-orchestrator-neon'),
      orchestratorLabel: 'Orchestrator',
      tagTitle: String(primaryOrchOption?.tagTitle || ''),
      isNew: /^new$/i.test(String(primaryOrchOption?.tagTitle || '').trim()),
      planners: rawPlanners.map((p) => {
        const pParsed = parseEffortFromModelItem(p.label, p.modelId);
        return {
          label: String(p.label || ''),
          modelId: String(p.modelId || ''),
          value: typeof p.value === 'number' ? p.value : 0,
          tagTitle: String(p.tagTitle || ''),
          isNew: /^new$/i.test(String(p.tagTitle || '').trim()),
          ...(pParsed.defaultEffort ? { defaultEffort: pParsed.defaultEffort } : {}),
          selected: Boolean(isOrchestratorSelected && activeOrchPlanner && (
            (p.modelId && p.modelId === activeOrchPlanner.modelId) || p.label === activeOrchPlanner.label
          ))
        };
      })
    } : null;
    const effectiveDisplayModel = (() => {
      if (isOrchestratorSelected && activeOrchPlanner) {
        const parsed = parseEffortFromModelItem(activeOrchPlanner.label, activeOrchPlanner.modelId);
        const shortFam = parsed.baseName.replace(/^Gemini\s+4\s+/i, '').replace(/^Claude\s+/i, '').trim() || parsed.baseName;
        return parsed.effLabel ? `Orchestrator · ${shortFam} (${parsed.effLabel})` : `Orchestrator · ${shortFam}`;
      }
      return baseModel;
    })();
    const familyOrder = new Map();
    const parsedModels = rawModels.map((o, idx) => {
      const label = String(o.label);
      const parsed = parseEffortFromModelItem(label, o.modelId);
      const family = parsed.baseName.toLowerCase();
      const effort = parsed.effKey ? (EFFORT_ORDER[parsed.effKey] || 9) : 0;
      const cfgMatch = !o.tagTitle && fallbackClientConfigs.length
        ? fallbackClientConfigs.find((c) => (o.modelId && c.modelId === o.modelId) || c.label === label)
        : null;
      const tagTitle = String(o.tagTitle || cfgMatch?.tagTitle || '').trim();
      if (!familyOrder.has(family)) familyOrder.set(family, idx);
      return {
        label,
        modelId: String(o.modelId || ''),
        selected: Boolean(
          (selectedRawLabel && o.label === selectedRawLabel) ||
          (selectedRawModelId && o.modelId && o.modelId === selectedRawModelId)
        ),
        tagTitle,
        isNew: /^new$/i.test(tagTitle),
        defaultEffort: parsed.defaultEffort,
        familyRank: familyOrder.get(family),
        effortRank: effort,
        origIdx: idx
      };
    });
    parsedModels.sort((a, b) => (a.familyRank - b.familyRank) || (a.effortRank - b.effortRank) || (a.origIdx - b.origIdx));
    const modelOptions = parsedModels.map(({ label, modelId, selected, tagTitle, isNew, defaultEffort }) => ({
      label,
      modelId,
      selected,
      ...(tagTitle ? { tagTitle } : {}),
      ...(isNew ? { isNew: true } : {}),
      ...(defaultEffort ? { defaultEffort } : {})
    }));
    return {
      model: effectiveDisplayModel,
      baseModel,
      modelOptions,
      orchestratorConfig,
      selectedModelId: selectedRawModelId
    };
  }

  function resolveModelOptionFromPool(modelCtx, spec = {}, opts = {}) {
    const selectablePool = resolveSelectableModelPool(modelCtx, { allowCache: opts?.allowCache !== false });
    const rawModels = selectablePool.options;
    const fallbackConfigs = selectablePool.fallbackConfigs;
    if (!rawModels.length) return null;
    const normLbl = (s) => String(s || '').trim().replace(/\(Extra\s+High\)/i, '(XHigh)').toLowerCase();
    const valNum = Number(spec?.value || 0);
    const reqId = String(spec?.modelId || '').trim().toLowerCase();
    const reqLbl = String(spec?.label || '').trim();
    const reqLblNorm = normLbl(reqLbl);
    const reqAlias = String(spec?.modelAlias || '').trim().toLowerCase();

    if (Number.isFinite(valNum) && valNum > 0) {
      const byVal = rawModels.find((o) => Number(o.value) === valNum);
      if (byVal) return byVal;
    }
    if (reqId) {
      const byId = rawModels.find((o) => String(o.modelId || '').trim().toLowerCase() === reqId);
      if (byId) return byId;
    }
    if (reqLbl) {
      const byLbl = rawModels.find((o) => o.label === reqLbl || normLbl(o.label) === reqLblNorm);
      if (byLbl) return byLbl;
    }
    const aliasKey = reqAlias || reqId;
    if (aliasKey) {
      const byAlias = rawModels.find((o) => {
        const a = String(o.modelAlias || '').trim().toLowerCase();
        const m = String(o.modelOrAlias?.model || '').trim().toLowerCase();
        return (a && a === aliasKey) || (m && m === aliasKey);
      });
      if (byAlias) return byAlias;
      const cfgHit = fallbackConfigs.find((c) => {
        const cid = String(c?.modelId || '').trim().toLowerCase();
        const calias = String(c?.modelAlias || '').trim().toLowerCase();
        const cm = String(c?.modelOrAlias?.model || '').trim().toLowerCase();
        const ca = String(c?.modelOrAlias?.alias || '').trim().toLowerCase();
        return cid === aliasKey || calias === aliasKey || cm === aliasKey || ca === aliasKey;
      });
      if (cfgHit) {
        const cfgVal = typeof cfgHit.value === 'number' ? cfgHit.value : Number(cfgHit.modelOrAlias?.model || 0);
        const bridged = rawModels.find((o) =>
          (Number.isFinite(cfgVal) && cfgVal > 0 && Number(o.value) === cfgVal) ||
          (cfgHit.modelId && String(o.modelId || '').toLowerCase() === String(cfgHit.modelId).toLowerCase()) ||
          (cfgHit.label && (o.label === cfgHit.label || normLbl(o.label) === normLbl(cfgHit.label)))
        );
        if (bridged) return bridged;
      }
    }
    return null;
  }

  function resolveConversationModelSnapshot(reqConvId, modelCtx, opts = {}) {
    if (!modelCtx && !resolveSelectableModelPool(null).options.length) {
      return null;
    }
    const cid = String(reqConvId || '').trim();
    const ms = opts.reduxModelSelection !== undefined
      ? opts.reduxModelSelection
      : (getAntigravityReduxStore()?.getState?.()?.modelSelection || null);

    if (cid && cid !== '__new__') {
      const convSel = (ms?.byConversation && typeof ms.byConversation === 'object') ? ms.byConversation[cid] : null;
      if (convSel && typeof convSel === 'object' && (convSel.model || convSel.customLabel)) {
        const matched = resolveModelOptionFromPool(modelCtx, {
          value: Number(convSel.model || 0),
          label: convSel.customLabel || ''
        });
        const orchVal = Number(ms?.orchestratorByConversation?.[cid] || 0) || 0;
        if (matched) {
          return {
            source: 'redux-conversation',
            ...buildModelSelectionSnapshot(modelCtx, { selectedOption: matched, pickedOrchValue: orchVal, fallbackDisplayModel: matched.label })
          };
        }
        if (convSel.customLabel) {
          return {
            source: 'redux-conversation-label',
            ...buildModelSelectionSnapshot(modelCtx, {
              selectedOption: { label: String(convSel.customLabel), modelId: '' },
              pickedOrchValue: orchVal,
              fallbackDisplayModel: String(convSel.customLabel)
            })
          };
        }
      }

      const memSel = opts.memorySelectedMap
        ? opts.memorySelectedMap.get(cid)
        : isolatedSelectedModelMap.get(cid);
      if (memSel && typeof memSel === 'object') {
        const matched = resolveModelOptionFromPool(modelCtx, {
          value: Number(memSel.selectedValue || 0),
          modelId: memSel.selectedModelId || '',
          label: memSel.orchestrator ? '' : (memSel.model || '')
        });
        const orchVal = memSel.orchestrator ? (Number(memSel.plannerValue || 0) || 0) : 0;
        if (matched) {
          return {
            source: 'memory-selected',
            ...buildModelSelectionSnapshot(modelCtx, { selectedOption: matched, pickedOrchValue: orchVal, fallbackDisplayModel: memSel.model || matched.label })
          };
        }
        if (memSel.model) {
          return {
            source: 'memory-selected-label',
            ...buildModelSelectionSnapshot(modelCtx, {
              selectedOption: { label: String(memSel.model), modelId: String(memSel.selectedModelId || '') },
              pickedOrchValue: orchVal,
              fallbackDisplayModel: String(memSel.model)
            })
          };
        }
      }

      const trajLbl = String(opts.isolatedTrajectoryModel || '').trim();
      const trajId = String(opts.isolatedTrajectoryModelId || '').trim();
      if (trajLbl || trajId) {
        const matched = resolveModelOptionFromPool(modelCtx, {
          modelId: trajId,
          label: trajLbl,
          modelAlias: trajId
        });
        if (matched) {
          return {
            source: 'trajectory',
            ...buildModelSelectionSnapshot(modelCtx, { selectedOption: matched, pickedOrchValue: 0, fallbackDisplayModel: matched.label })
          };
        }
        if (trajLbl && !/^MODEL_PLACEHOLDER_/i.test(trajLbl)) {
          return {
            source: 'trajectory-label',
            ...buildModelSelectionSnapshot(modelCtx, { selectedOption: null, pickedOrchValue: 0, fallbackDisplayModel: trajLbl })
          };
        }
      }
    }

    const defSel = (ms?.default && typeof ms.default === 'object') ? ms.default : null;
    if (defSel && (defSel.model || defSel.customLabel)) {
      const matched = resolveModelOptionFromPool(modelCtx, {
        value: Number(defSel.model || 0),
        label: defSel.customLabel || ''
      });
      if (matched) {
        return {
          source: 'redux-default',
          ...buildModelSelectionSnapshot(modelCtx, { selectedOption: matched, pickedOrchValue: 0, fallbackDisplayModel: matched.label })
        };
      }
    }
    return null;
  }

  function normalizeNewChatModelPolicy(raw) {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'inherit' || val === 'inherit_last') return 'inherit';
    return 'preset';
  }

  function sanitizeNewChatDefaultModel(raw) {
    if (!raw || raw === '__client_default__') return null;
    if (typeof raw !== 'object' || Array.isArray(raw)) return null;
    const label = String(raw.label || raw.model || '').trim().slice(0, 120);
    const modelId = String(raw.modelId || raw.selectedModelId || '').trim().slice(0, 120);
    const plannerModelId = String(raw.plannerModelId || '').trim().slice(0, 120);
    const plannerLabel = String(raw.plannerLabel || '').trim().slice(0, 120);
    const rawVal = Number(raw.plannerValue || 0);
    const plannerValue = (Number.isFinite(rawVal) && rawVal > 0) ? Math.round(rawVal) : 0;
    const effortKey = String(raw.effortKey || '').trim().toLowerCase().slice(0, 16);
    const orchestrator = Boolean(raw.orchestrator === true || plannerModelId || plannerLabel || plannerValue > 0);
    if (!label && !modelId && !plannerModelId && !plannerLabel && plannerValue <= 0) {
      return null;
    }
    return {
      ...(label ? { label } : {}),
      ...(modelId ? { modelId } : {}),
      orchestrator,
      ...(orchestrator && plannerModelId ? { plannerModelId } : {}),
      ...(orchestrator && plannerLabel ? { plannerLabel } : {}),
      ...(orchestrator && plannerValue > 0 ? { plannerValue } : {}),
      ...(orchestrator && effortKey ? { effortKey } : {})
    };
  }

  function extractDesktopCurrentModelSpec(modelCtx) {
    if (!modelCtx) return null;
    const snap = buildModelSelectionSnapshot(modelCtx);
    if (!snap) return null;
    if (snap.orchestratorConfig?.active === true) {
      return sanitizeNewChatDefaultModel({
        label: snap.model || '',
        modelId: snap.orchestratorConfig.orchestratorModelId || snap.selectedModelId || '',
        orchestrator: true,
        plannerModelId: snap.orchestratorConfig.pickedModelId || '',
        plannerLabel: snap.orchestratorConfig.pickedLabel || '',
        plannerValue: Number(snap.orchestratorConfig.pickedValue || 0) || 0
      });
    }
    return sanitizeNewChatDefaultModel({
      label: snap.baseModel || snap.model || '',
      modelId: snap.selectedModelId || '',
      orchestrator: false
    });
  }

  function getModelSelectionMeta() {
    const modelCtx = typeof getModelSelectorContext === 'function' ? getModelSelectorContext() : null;
    if (!modelCtx && !resolveSelectableModelPool(null).options.length) {
      return { current: null, modelOptions: [], orchestratorConfig: null };
    }
    const snap = buildModelSelectionSnapshot(modelCtx);
    return {
      current: modelCtx ? extractDesktopCurrentModelSpec(modelCtx) : null,
      modelOptions: snap?.modelOptions || [],
      orchestratorConfig: snap?.orchestratorConfig || null
    };
  }

  function isModelCtxMatchingSpec(modelCtx, spec) {
    const cleanSpec = sanitizeNewChatDefaultModel(spec);
    if (!modelCtx || !cleanSpec) return false;
    const snap = buildModelSelectionSnapshot(modelCtx);
    if (!snap) return false;
    const normLbl = (s) => String(s || '').trim().replace(/\(Extra\s+High\)/i, '(XHigh)').toLowerCase();
    if (cleanSpec.orchestrator === true) {
      const orch = snap.orchestratorConfig;
      if (!orch || orch.active !== true) return false;
      if (cleanSpec.plannerValue > 0) {
        return Number(orch.pickedValue || 0) === Number(cleanSpec.plannerValue);
      }
      if (cleanSpec.plannerModelId) {
        return String(orch.pickedModelId || '').trim().toLowerCase() === cleanSpec.plannerModelId.toLowerCase();
      }
      if (cleanSpec.plannerLabel) {
        return normLbl(orch.pickedLabel) === normLbl(cleanSpec.plannerLabel);
      }
      if (cleanSpec.modelId) {
        return String(orch.orchestratorModelId || '').trim().toLowerCase() === cleanSpec.modelId.toLowerCase();
      }
      return true;
    }
    if (snap.orchestratorConfig?.active === true) return false;
    const curId = String(snap.selectedModelId || '').trim().toLowerCase();
    const curLbl = normLbl(snap.baseModel || snap.model || '');
    if (cleanSpec.modelId && curId) {
      return curId === cleanSpec.modelId.toLowerCase();
    }
    if (cleanSpec.label && curLbl) {
      return curLbl === normLbl(cleanSpec.label);
    }
    return false;
  }

  async function applyModelSpecToDesktopContext(modelCtx, spec, isStillValidFn = null) {
    const cleanSpec = sanitizeNewChatDefaultModel(spec);
    if (!modelCtx || typeof modelCtx.setSelectedModel !== 'function' || !cleanSpec) {
      return { ok: false, error: '无效的目标模型或模型选择器不可用' };
    }
    const pool = resolveSelectableModelPool(modelCtx, { allowCache: false });
    if (!pool.options.length) {
      return { ok: false, error: '桌面端模型列表为空' };
    }
    const normLbl = (s) => String(s || '').trim().replace(/\(Extra\s+High\)/i, '(XHigh)').toLowerCase();
    if (cleanSpec.orchestrator === true) {
      if (typeof modelCtx.orchestratorPick?.select !== 'function') {
        return { ok: false, error: '当前不支持切换 Orchestrator 编排模型' };
      }
      const rawPlanners = Array.isArray(modelCtx.orchestratorPlanners)
        ? modelCtx.orchestratorPlanners.filter((p) =>
            p && typeof p === 'object' && !p.disabled && p.label && typeof p.value === 'number' && p.value > 0
          )
        : [];
      const pickedPlanner = rawPlanners.find((p) => {
        if (cleanSpec.plannerValue > 0 && Number(p.value) === Number(cleanSpec.plannerValue)) return true;
        if (cleanSpec.plannerModelId && String(p.modelId || '').trim().toLowerCase() === cleanSpec.plannerModelId.toLowerCase()) return true;
        if (cleanSpec.plannerLabel && normLbl(p.label) === normLbl(cleanSpec.plannerLabel)) return true;
        return false;
      }) || null;
      if (!pickedPlanner) {
        return { ok: false, error: '未找到目标 Orchestrator 编排子模型' };
      }
      const orchCandidates = pool.options.filter((o) => o && !o.disabled && /orchestrator/i.test(`${o.modelId || ''} ${o.label || ''}`));
      const slugMatch = String(pickedPlanner.modelId || cleanSpec.plannerModelId || '').toLowerCase().match(/(neon|argon|carbon|hydrogen)/);
      const slug = slugMatch ? slugMatch[1] : '';
      const pickedOrchBase = orchCandidates.find((o) =>
        (cleanSpec.modelId && String(o.modelId || '').toLowerCase() === cleanSpec.modelId.toLowerCase()) ||
        (slug === 'carbon' && /^gemini-pro-orchestrator$/i.test(String(o.modelId || ''))) ||
        (slug && String(o.modelId || '').toLowerCase().includes(`orchestrator-${slug}`))
      ) || orchCandidates[0] || null;
      if (!pickedOrchBase) {
        return { ok: false, error: '未找到 Orchestrator 基座模型' };
      }
      modelCtx.setSelectedModel(pickedOrchBase);
      await new Promise((r) => setTimeout(r, 30));
      if (typeof isStillValidFn === 'function' && !isStillValidFn()) {
        return { ok: false, cancelled: true };
      }
      modelCtx.orchestratorPick.select(pickedPlanner.value);
      return {
        ok: true,
        orchestrator: true,
        modelId: String(pickedOrchBase.modelId || ''),
        plannerModelId: String(pickedPlanner.modelId || ''),
        plannerValue: Number(pickedPlanner.value || 0)
      };
    }
    const matchedOpt = resolveModelOptionFromPool(modelCtx, {
      modelId: cleanSpec.modelId || '',
      label: cleanSpec.label || ''
    }, { allowCache: false });
    if (!matchedOpt) {
      return { ok: false, error: '未找到目标模型' };
    }
    modelCtx.setSelectedModel(matchedOpt);
    return {
      ok: true,
      orchestrator: false,
      model: String(matchedOpt.label || ''),
      modelId: String(matchedOpt.modelId || '')
    };
  }

  const fallbackNewChatAutoApplyState = {
    lastRouteKey: '',
    visitSeq: 0,
    activeVisitKey: '',
    startedAt: 0,
    settled: false,
    userManualPick: false,
    applying: false,
    lastHostSyncAt: 0
  };
  let fallbackLastDesktopConvModel = null;

  async function tickNewChatModelPolicy(opts = {}) {
    const isDisposed = typeof opts.isDisposed === 'function'
      ? Boolean(opts.isDisposed())
      : (typeof disposed !== 'undefined' && Boolean(disposed));
    const bgDepth = typeof opts.getBgSwitchDepth === 'function'
      ? Number(opts.getBgSwitchDepth() || 0)
      : (typeof mobileBgSwitchDepth !== 'undefined' ? Number(mobileBgSwitchDepth || 0) : 0);
    if (isDisposed || bgDepth > 0) {
      return { skipped: 'busy-or-disposed' };
    }
    const st = (typeof newChatAutoApplyState !== 'undefined' && newChatAutoApplyState) ? newChatAutoApplyState : fallbackNewChatAutoApplyState;
    const nowMs = typeof opts.now === 'function' ? Number(opts.now()) : Date.now();
    const readCid = () => String(
      typeof opts.getSessionId === 'function'
        ? (opts.getSessionId() || '')
        : (typeof getSessionIdFromLocation === 'function' ? (getSessionIdFromLocation() || '') : '')
    ).trim();
    const curCid = readCid();
    const rawSearch = typeof opts.getLocationSearch === 'function'
      ? String(opts.getLocationSearch() || '')
      : (typeof location !== 'undefined' ? String(location?.search || '') : '');
    const curPid = (typeof parseProjectIdFromHref === 'function')
      ? String(parseProjectIdFromHref(rawSearch) || '').trim()
      : (() => {
          const m = rawSearch.match(/[?&]project=([^&#]+)/);
          return m ? decodeURIComponent(m[1]).trim() : '';
        })();
    const routeKey = curCid ? `c:${curCid}` : `new:${curPid}`;

    if (curCid && curCid !== '__new__') {
      st.lastRouteKey = routeKey;
      st.activeVisitKey = '';
      st.settled = false;
      st.userManualPick = false;
      const modelCtx = typeof getModelSelectorContext === 'function' ? getModelSelectorContext() : null;
      if (modelCtx) {
        const curSpec = extractDesktopCurrentModelSpec(modelCtx);
        if (curSpec) {
          if (typeof opts.setLastConvModel === 'function') {
            opts.setLastConvModel(curSpec);
          } else {
            if (typeof lastDesktopConvModel !== 'undefined') lastDesktopConvModel = curSpec;
            fallbackLastDesktopConvModel = curSpec;
            try {
              if (typeof localStorage !== 'undefined') {
                localStorage.setItem('ag_suite_last_conv_model', JSON.stringify(curSpec));
              }
            } catch {}
          }
        }
      }
      return { mode: 'existing-conversation', curCid };
    }

    if (routeKey !== st.lastRouteKey) {
      st.visitSeq += 1;
      st.lastRouteKey = routeKey;
      st.activeVisitKey = `${routeKey}#${st.visitSeq}`;
      st.startedAt = nowMs;
      st.settled = false;
      st.userManualPick = false;
    }
    const visitKeyAtStart = st.activeVisitKey;
    if (st.settled || st.userManualPick || st.applying) {
      return { skipped: 'already-handled' };
    }

    if (!opts.skipHostSync && typeof postToLiveHost === 'function' && (nowMs - st.lastHostSyncAt) >= 2000) {
      st.lastHostSyncAt = nowMs;
      try {
        const res = await Promise.race([
          postToLiveHost('/get-settings', {}),
          new Promise((resolve) => setTimeout(() => resolve(null), 300))
        ]);
        const ui = res?.uiPreferences;
        if (ui && typeof ui === 'object') {
          if (typeof ui.newChatModelPolicy === 'string') {
            const p = normalizeNewChatModelPolicy(ui.newChatModelPolicy);
            if (typeof newChatModelPolicyPref !== 'undefined') newChatModelPolicyPref = p;
            try { if (typeof localStorage !== 'undefined') localStorage.setItem('ag_suite_new_chat_model_policy', p); } catch {}
          }
          if (Object.prototype.hasOwnProperty.call(ui, 'newChatDefaultModel')) {
            const dm = sanitizeNewChatDefaultModel(ui.newChatDefaultModel);
            if (typeof newChatDefaultModelPref !== 'undefined') newChatDefaultModelPref = dm;
            try {
              if (typeof localStorage !== 'undefined') {
                if (dm) localStorage.setItem('ag_suite_new_chat_default_model', JSON.stringify(dm));
                else localStorage.removeItem('ag_suite_new_chat_default_model');
              }
            } catch {}
          }
        }
      } catch {}
    }

    const stillOnSameNewVisit = () => {
      const curDisposed = typeof opts.isDisposed === 'function'
        ? Boolean(opts.isDisposed())
        : (typeof disposed !== 'undefined' && Boolean(disposed));
      const curBg = typeof opts.getBgSwitchDepth === 'function'
        ? Number(opts.getBgSwitchDepth() || 0)
        : (typeof mobileBgSwitchDepth !== 'undefined' ? Number(mobileBgSwitchDepth || 0) : 0);
      return !curDisposed && curBg === 0 && !st.userManualPick && st.activeVisitKey === visitKeyAtStart && !readCid();
    };
    if (!stillOnSameNewVisit()) {
      return { skipped: 'aborted' };
    }

    const policy = normalizeNewChatModelPolicy(
      typeof opts.getPolicy === 'function'
        ? opts.getPolicy()
        : (typeof newChatModelPolicyPref !== 'undefined' ? newChatModelPolicyPref : 'preset')
    );
    const rawLast = typeof opts.getLastConvModel === 'function'
      ? opts.getLastConvModel()
      : (typeof lastDesktopConvModel !== 'undefined' && lastDesktopConvModel ? lastDesktopConvModel : fallbackLastDesktopConvModel);
    const rawDef = typeof opts.getDefaultModel === 'function'
      ? opts.getDefaultModel()
      : (typeof newChatDefaultModelPref !== 'undefined' ? newChatDefaultModelPref : null);
    const targetSpec = policy === 'inherit'
      ? sanitizeNewChatDefaultModel(rawLast)
      : sanitizeNewChatDefaultModel(rawDef);

    if (!targetSpec) {
      st.settled = true;
      return { settled: true, reason: 'no-target' };
    }

    const modelCtx = typeof getModelSelectorContext === 'function' ? getModelSelectorContext() : null;
    const pool = modelCtx ? resolveSelectableModelPool(modelCtx, { allowCache: false }) : { options: [] };
    if (!modelCtx || !pool.options.length) {
      if ((nowMs - st.startedAt) >= 2000) {
        st.settled = true;
        return { settled: true, reason: 'timeout-no-ctx' };
      }
      return { pending: true, reason: 'waiting-model-ctx' };
    }

    if (isModelCtxMatchingSpec(modelCtx, targetSpec)) {
      st.settled = true;
      return { settled: true, reason: 'already-matched' };
    }

    st.applying = true;
    try {
      const applyRes = await applyModelSpecToDesktopContext(modelCtx, targetSpec, stillOnSameNewVisit);
      st.settled = true;
      return { applied: Boolean(applyRes?.ok), ...applyRes };
    } finally {
      st.applying = false;
    }
  }

  function getPermissionPresetsMeta() {
    return [
      { key: 'turbo', label: '⚡ 无限 (Turbo)' },
      { key: 'auto', label: '🛡️ 自动 (Auto)' },
      { key: 'default', label: '🔒 默认 (Default)' },
      { key: 'request_review', label: '👁️ 请求审核 (Review)' }
    ];
  }

  function normalizeContextCidKey(val) {
    if (!val || typeof val !== 'string') return '';
    const parts = val.trim().split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  }

  function resolveEnhancerPhysicalMaxTokens(modelId, modelLabel) {
    try {
      const viaCaps = window.__AGY_CTX_CAPSULE_API__?.getPhysicalMaxTokensForModel?.(modelId, modelLabel);
      if (typeof viaCaps === 'number' && viaCaps > 0) return Math.round(viaCaps);
    } catch {}
    const combined = `${modelId || ''} ${modelLabel || ''}`.trim().toUpperCase();
    if (!combined) return 0;
    if (combined.includes('GPT_OSS') || combined.includes('GPT-OSS') || combined.includes('120B')) return 131072;
    if (combined.includes('CLAUDE') || combined.includes('OPUS') || combined.includes('SONNET')) return /5[._-]5|M40[0-5]/.test(combined) ? 1000000 : 200000;
    if (/GEMINI|NEON|CARBON|ARGON|HYDROGEN|ORCHESTRATOR|FLASH|M41[789]|M427|M43[78]|M52[5-8]|M53[2-7]|M667|M669|M681|M31[89]|M320/.test(combined)) return 1048576;
    return 256000;
  }

  function resolveEnhancerCustomFixedLimit(modelId, modelLabel, explicitCustom = 0) {
    const direct = Number(explicitCustom || 0);
    if (Number.isFinite(direct) && direct > 0) return Math.round(direct);
    try {
      const cp = window.__AGContextMeterSettings?.customPlan;
      if (!cp || typeof cp !== 'object') return 0;
      if (cp.contextScopeMode !== 'per_model') {
        return (cp.contextUnifiedPreference?.mode === 'fixed' && Number(cp.contextUnifiedPreference.limitTokens) > 0)
          ? Math.round(Number(cp.contextUnifiedPreference.limitTokens)) : 0;
      }
      const prefs = cp.contextPreferences;
      if (!prefs || typeof prefs !== 'object') return 0;
      const cand = [modelId, modelLabel].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
      for (const [k, entry] of Object.entries(prefs)) {
        if (!entry || entry.mode !== 'fixed' || !(Number(entry.limitTokens) > 0)) continue;
        const keys = [k, entry.modelId, entry.label].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
        if (!cand.length || cand.some((c) => keys.includes(c))) return Math.round(Number(entry.limitTokens));
      }
    } catch {}
    return 0;
  }

  function resolveEnhancerCompressionBudget(modelId, modelLabel, observedRuntimeBudget = 0, explicitCustom = 0) {
    const customFixed = resolveEnhancerCustomFixedLimit(modelId, modelLabel, explicitCustom);
    if (customFixed > 0) return customFixed;
    const rt = Number(observedRuntimeBudget || 0);
    if (Number.isFinite(rt) && rt > 0) return Math.round(rt);
    try {
      const viaCaps = window.__AGY_CTX_CAPSULE_API__?.resolveCompressionBudgetForModel?.(modelId, modelLabel, {});
      if (typeof viaCaps === 'number' && viaCaps > 0) return Math.round(viaCaps);
    } catch {}
    const phys = resolveEnhancerPhysicalMaxTokens(modelId, modelLabel);
    return (phys > 0 && phys < 512000) ? phys : 512000;
  }

  function makeAuthMetricsRecord(source, cid, p) {
    const usedTokens = Math.max(0, Math.round(Number(p.usedTokens || 0) || 0));
    const limitTokens = Math.max(0, Math.round(Number(p.limitTokens || 0) || 0));
    const usagePercent = (usedTokens > 0 && limitTokens > 0 && !p.exceeded)
      ? Number(((usedTokens / limitTokens) * 100).toFixed(1))
      : (typeof p.fallbackPct === 'number' ? Number(p.fallbackPct.toFixed(1)) : (p.zeroWhenLimit && limitTokens > 0 ? 0 : null));
    return {
      source, conversationId: String(cid || ''),
      ...(p.isReported !== undefined ? { isReported: Boolean(p.isReported) } : {}),
      usedTokens, limitTokens, physicalMaxTokens: Number(p.physicalMaxTokens || 0) || null, usagePercent,
      cacheHitRate: typeof p.cacheHitRate === 'number' ? Number(p.cacheHitRate.toFixed(1)) : null,
      tokPerSec: Number(p.tokPerSec || 0) > 0 ? Number(Number(p.tokPerSec).toFixed(1)) : null,
      lastDurationSec: Number(p.lastDurationSec || 0) > 0 ? Number(p.lastDurationSec) : null,
      ttftSec: Number(p.ttftSec || 0) > 0 ? Number(p.ttftSec) : null,
      outputTokens: Number(p.outputTokens || 0) > 0 ? Math.round(Number(p.outputTokens)) : null,
      modelId: String(p.modelId || '').trim(), modelDisplayName: String(p.modelDisplayName || '').trim(),
      compressionDetected: Boolean(p.compressionDetected), compressionBefore: Number(p.compressionBefore || 0) || 0,
      compressionAfter: Number(p.compressionAfter || 0) || 0, cacheDropDetected: Boolean(p.cacheDropDetected),
      exactUsageStepIndex: typeof p.exactUsageStepIndex === 'number' ? p.exactUsageStepIndex : (typeof p.metaMaxStepIndex === 'number' ? p.metaMaxStepIndex : -1),
      lastCheckpointStepIdx: typeof p.lastCheckpointStepIdx === 'number' ? p.lastCheckpointStepIdx : -1,
      stepCount: Number(p.stepCount || 0) || 0, updatedAtMs: Number(p.updatedAtMs || 0) || 0
    };
  }

  // 全端上下文与速度单一权威数据源（SSOT）：严禁 Math.max 或跨源文本缝合，按压缩状态/步骤数/时间戳择一采用
  function resolveAuthoritativeContextMetrics(conversationId = '', options = {}) {
    const fallbackModel = String(options.fallbackModel || '').trim();
    if (options.isolatedMetrics && typeof options.isolatedMetrics === 'object') {
      const iso = options.isolatedMetrics;
      const modelId = String(iso.modelId || '').trim();
      const modelDisplayName = String(iso.modelDisplayName || fallbackModel || '').trim();
      const rtBudget = Math.max(0, Math.round(Number(iso.runtimeBudget || 0) || 0));
      const basePhys = Number(iso.physicalMaxTokens || 0) || resolveEnhancerPhysicalMaxTokens(modelId, modelDisplayName) || 0;
      return makeAuthMetricsRecord('isolated', conversationId || iso.conversationId || '', {
        ...iso, modelId, modelDisplayName, zeroWhenLimit: true,
        limitTokens: resolveEnhancerCompressionBudget(modelId, modelDisplayName, rtBudget, options.customLimitTokens),
        physicalMaxTokens: basePhys || null, updatedAtMs: iso.updatedAtMs || Date.now()
      });
    }

    const targetCid = normalizeContextCidKey(conversationId || getSessionIdFromLocation() || '');
    const pulseEl = options.pulseEl !== undefined ? options.pulseEl : document.querySelector('[data-agy-context-capsule="1"]');
    const capRaw = pulseEl?.__ctxUsageData || null;
    const capCid = normalizeContextCidKey(capRaw?.conversationId || '');
    const capMatchesRoute = !targetCid || !capCid || capCid === targetCid;
    const meterSnap = (() => { try { return (window.__AGContextMeter || globalThis.__AGContextMeter)?.snapshot?.() || null; } catch { return null; } })();
    const meterRoute = normalizeContextCidKey(meterSnap?.route || '');
    const meterRaw = (!targetCid || !meterRoute || meterRoute === targetCid) ? (meterSnap?.latest || null) : null;

    let cap = null;
    if (capRaw && capMatchesRoute && (Number(capRaw.contextUsed || 0) > 0 || typeof capRaw.usagePercent === 'number')) {
      const usedTokens = Math.max(0, Math.round(Number(capRaw.contextUsed || 0) || 0));
      const rawLimit = Math.max(0, Math.round(Number(capRaw.contextLimit || 0) || 0));
      const explicitRt = Math.max(0, Math.round(Number(capRaw.runtimeBudget || 0) || 0));
      const isLegacyPhys = !explicitRt && !capRaw.hasExplicitRuntimeBudget && !capRaw.hasCustomFixedLimit && (rawLimit === 1000000 || rawLimit === 1048576);
      const rtBudget = explicitRt > 0 ? explicitRt : (isLegacyPhys ? 0 : rawLimit);
      const modelId = String(capRaw.modelId || '').trim();
      const modelDisplayName = String(capRaw.modelDisplayName || fallbackModel || '').trim();
      const basePhys = Math.max(0, Math.round(Number(capRaw.physicalMaxTokens || 0) || 0)) || (isLegacyPhys ? rawLimit : resolveEnhancerPhysicalMaxTokens(modelId, modelDisplayName));
      const capHit = (typeof capRaw.cacheHitRate === 'number' && (capRaw.hasPreciseSnapshot || usedTokens > 0 || Number(capRaw.cacheReadTokens || 0) > 0)) ? capRaw.cacheHitRate : null;
      const capDrop = Boolean(capRaw.cacheDropDetected || (capRaw.hasPreciseSnapshot && usedTokens >= 240000 && Number(capRaw.inputTokens || 0) >= 200000 && Number(capRaw.cacheHitRate ?? 100) < 25));
      cap = makeAuthMetricsRecord('capsule', targetCid, {
        ...capRaw, usedTokens, modelId, modelDisplayName, fallbackPct: capRaw.usagePercent, cacheHitRate: capHit, cacheDropDetected: capDrop,
        limitTokens: resolveEnhancerCompressionBudget(modelId, modelDisplayName, rtBudget, options.customLimitTokens),
        physicalMaxTokens: basePhys || null
      });
    }

    let met = null;
    const metUsedRaw = Number(meterRaw?.actual ?? meterRaw?.used ?? meterRaw?.estimate ?? 0) || 0;
    if (meterRaw && metUsedRaw > 0) {
      const rtBudget = Math.max(0, Math.round(Number(meterRaw.runtimeBudget ?? meterRaw.budget ?? 0) || 0));
      const modelId = String(meterRaw.modelId || meterRaw.modelRaw || '').trim();
      const modelDisplayName = String(meterRaw.model || fallbackModel || '').trim();
      const basePhys = Math.max(0, Math.round(Number(meterRaw.physicalMaxTokens || 0) || 0)) || resolveEnhancerPhysicalMaxTokens(modelId, modelDisplayName);
      const sp = meterRaw.speed || null;
      met = makeAuthMetricsRecord('meter', targetCid, {
        ...meterRaw, modelId, modelDisplayName, usedTokens: metUsedRaw, fallbackPct: meterRaw.percent,
        isReported: Boolean(meterRaw.actual != null && meterRaw.actual > 0 && !meterRaw.estimated),
        limitTokens: resolveEnhancerCompressionBudget(modelId, modelDisplayName, rtBudget, options.customLimitTokens),
        physicalMaxTokens: basePhys || null,
        tokPerSec: sp?.streamingTps ?? sp?.tps ?? null, lastDurationSec: sp?.duration, ttftSec: sp?.ttft, outputTokens: sp?.outputTokens ?? meterRaw.output
      });
    }

    if (cap && !met) return cap;
    if (met && !cap) return met;
    if (cap && met) {
      const cpIdx = Math.max(cap.lastCheckpointStepIdx, met.lastCheckpointStepIdx);
      const metProvenAfterCp = cpIdx >= 0 && met.exactUsageStepIndex > cpIdx;
      const capProvenAfterCp = cpIdx >= 0 && cap.exactUsageStepIndex > cpIdx;
      const capRegrown = cap.compressionAfter > 0 && cap.usedTokens > cap.compressionAfter + 50000;
      const metRegrown = met.compressionAfter > 0 && met.usedTokens > met.compressionAfter + 50000;
      const capHasNewerCp = cap.lastCheckpointStepIdx >= 0 && (met.exactUsageStepIndex < 0 || cap.lastCheckpointStepIdx >= met.exactUsageStepIndex);
      const metHasNewerCp = met.lastCheckpointStepIdx >= 0 && (cap.exactUsageStepIndex < 0 || met.lastCheckpointStepIdx >= cap.exactUsageStepIndex);
      if (cap.compressionDetected && !capRegrown && !met.compressionDetected && !metProvenAfterCp && cap.usedTokens > 0 && (met.usedTokens > cap.usedTokens + 5000 || (capHasNewerCp && cap.usedTokens < met.usedTokens))) {
        try { window.__AGContextMeter?.invalidateAfterCompact?.(targetCid, capRaw); } catch {}
        return cap;
      }
      if (met.compressionDetected && !metRegrown && !cap.compressionDetected && !capProvenAfterCp && met.usedTokens > 0 && (cap.usedTokens > met.usedTokens + 5000 || (metHasNewerCp && met.usedTokens < cap.usedTokens))) return met;
      if (metProvenAfterCp && !capProvenAfterCp) return met;
      if (capProvenAfterCp && !metProvenAfterCp) return cap;
      if (cap.exactUsageStepIndex >= 0 && met.exactUsageStepIndex >= 0 && cap.exactUsageStepIndex !== met.exactUsageStepIndex) {
        return cap.exactUsageStepIndex > met.exactUsageStepIndex ? cap : met;
      }
      if (cap.stepCount > 0 && met.stepCount > 0 && cap.stepCount !== met.stepCount) return cap.stepCount > met.stepCount ? cap : met;
      if (cap.updatedAtMs > 0 && met.updatedAtMs > 0 && Math.abs(cap.updatedAtMs - met.updatedAtMs) > 500) return cap.updatedAtMs > met.updatedAtMs ? cap : met;
      const primary = met.isReported ? met : cap;
      const secondary = primary === met ? cap : met;
      const sameTurnForSpeed = !primary.compressionDetected && !secondary.compressionDetected && (
        (primary.exactUsageStepIndex >= 0 && primary.exactUsageStepIndex === secondary.exactUsageStepIndex) ||
        (primary.exactUsageStepIndex < 0 && secondary.exactUsageStepIndex < 0 && primary.stepCount > 0 && primary.stepCount === secondary.stepCount && primary.usedTokens === secondary.usedTokens)
      );
      const speedSrc = primary.tokPerSec != null ? primary : (sameTurnForSpeed && secondary.tokPerSec != null ? secondary : primary);
      return {
        ...primary,
        tokPerSec: speedSrc.tokPerSec,
        lastDurationSec: speedSrc.lastDurationSec,
        ttftSec: speedSrc.ttftSec,
        outputTokens: speedSrc.tokPerSec != null ? speedSrc.outputTokens : primary.outputTokens,
        cacheHitRate: sameTurnForSpeed ? (primary.cacheHitRate ?? secondary.cacheHitRate) : primary.cacheHitRate,
        modelDisplayName: primary.modelDisplayName || secondary.modelDisplayName
      };
    }

    return makeAuthMetricsRecord('empty', targetCid, {
      usedTokens: 0, modelDisplayName: fallbackModel,
      limitTokens: resolveEnhancerCompressionBudget('', fallbackModel, 0, options.customLimitTokens),
      physicalMaxTokens: resolveEnhancerPhysicalMaxTokens('', fallbackModel)
    });
  }

  function buildCanonicalContextPanelPayload(auth, extra = {}) {
    const usedTokens = Number(auth?.usedTokens || 0) || 0;
    const limitTokens = Number(auth?.limitTokens || 0) || 0;
    const physicalMaxTokens = Number(auth?.physicalMaxTokens || 0) || null;
    const pct = typeof auth?.usagePercent === 'number' ? Number(auth.usagePercent.toFixed(1)) : (usedTokens > 0 && limitTokens > 0 ? Number(((usedTokens / limitTokens) * 100).toFixed(1)) : null);
    const usedShort = usedTokens > 0 ? formatRpcTokensShort(usedTokens) : '';
    const limitShort = limitTokens > 0 ? formatRpcTokensShort(limitTokens) : '';
    const remainTokens = (limitTokens > 0 && usedTokens > 0) ? Math.max(0, limitTokens - usedTokens) : (limitTokens > 0 && pct === 0 ? limitTokens : null);
    const remainPct = pct != null ? Number(Math.max(0, 100 - pct).toFixed(1)) : null;
    const contextBadge = (usedTokens > 0 && limitTokens > 0 && pct != null) ? `${usedShort}/${limitShort} (${pct}%)` : (usedTokens > 0 ? usedShort : (extra.fallbackBadge || ''));
    const tokPerSec = typeof auth?.tokPerSec === 'number' && auth.tokPerSec > 0 ? Number(auth.tokPerSec.toFixed(1)) : null;
    const pulseText = [tokPerSec ? `${tokPerSec} tok/s` : '', contextBadge].filter(Boolean).join(' · ') || (extra.fallbackPulse || '');
    const dur = typeof auth?.lastDurationSec === 'number' && auth.lastDurationSec > 0 ? auth.lastDurationSec : null;
    const ttft = typeof auth?.ttftSec === 'number' && auth.ttftSec > 0 ? auth.ttftSec : null;
    const outTok = typeof auth?.outputTokens === 'number' && auth.outputTokens > 0 ? auth.outputTokens : null;
    const keyBadge = auth?.cacheDropDetected ? '缓存脱落' : (pct != null ? `${pct}%` : (extra.fallbackKeyBadge || '--%'));

    return {
      contextBadge, pulseText,
      contextPanel: {
        source: auth?.source || 'empty', usedTokens: usedTokens || null, limitTokens: limitTokens || null,
        physicalMaxTokens, usagePercent: pct,
        cacheHitRate: typeof auth?.cacheHitRate === 'number' ? Number(auth.cacheHitRate.toFixed(1)) : null,
        tokPerSec, lastDurationSec: dur, ttftSec: ttft, outputTokens: outTok,
        compressionDetected: Boolean(auth?.compressionDetected), cacheDropDetected: Boolean(auth?.cacheDropDetected),
        modelDisplayName: auth?.modelDisplayName || extra.fallbackModel || '', contextBadge,
        usedText: usedTokens > 0 ? (pct != null ? `${usedShort} (${pct}%)` : usedShort) : '—',
        limitText: limitTokens > 0 ? limitShort : '—',
        remainingText: remainTokens != null ? (remainPct != null ? `${formatRpcTokensShort(remainTokens)} (${remainPct}%)` : formatRpcTokensShort(remainTokens)) : '—',
        keyBadge, speedText: tokPerSec ? `${tokPerSec} tok/s` : '—', durationText: dur != null ? `${dur}s` : '—',
        ttftText: ttft != null ? `${ttft}s` : '—', outputTokensText: outTok != null ? `${outTok}` : '—',
        roundCostText: extra.roundCostText || '', sessionCostText: extra.sessionCostText || ''
      }
    };
  }

  function collectDesktopContextPanelData(sr, pulseEl, contextBadge, model, precomputedAuth = null) {
    const readText = (id) => (sr?.getElementById(id)?.textContent || '').replace(/\s+/g, ' ').trim();
    const auth = precomputedAuth || resolveAuthoritativeContextMetrics('', { pulseEl, fallbackModel: model });
    const roundCostText = auth.source === 'capsule' && auth.compressionDetected ? '' : readText('round-cost-text');
    const sessionCostText = readText('session-cost-text');
    if (auth && (auth.usedTokens > 0 || typeof auth.usagePercent === 'number')) {
      return buildCanonicalContextPanelPayload(auth, { fallbackBadge: contextBadge || '', fallbackModel: model || '', roundCostText, sessionCostText }).contextPanel;
    }
    const usedText = readText('key-used'), limitText = readText('key-limit'), remainingText = readText('key-remaining');
    const keyBadge = readText('key-badge'), speedVal = readText('speed-val'), durationText = readText('speed-duration');
    const ttftText = readText('speed-ttft'), outputTokensText = readText('speed-tokens');
    const pctMatch = (readText('badge-pct-val') || usedText || contextBadge || '').match(/(\d+(?:\.\d+)?)\s*%/);
    const speedMatch = speedVal.match(/(\d+(?:\.\d+)?)/), durMatch = durationText.match(/(\d+(?:\.\d+)?)/);
    return {
      source: 'dom', usedTokens: null, limitTokens: auth?.limitTokens || null, physicalMaxTokens: auth?.physicalMaxTokens || null,
      usagePercent: pctMatch ? Number(pctMatch[1]) : null, cacheHitRate: null,
      tokPerSec: speedMatch ? Number(speedMatch[1]) : null, lastDurationSec: durMatch ? Number(durMatch[1]) : null,
      ttftSec: null, outputTokens: null, compressionDetected: false, cacheDropDetected: false,
      modelDisplayName: model || '', contextBadge: contextBadge || '', usedText: usedText || '—',
      limitText: limitText || (auth?.limitTokens ? formatRpcTokensShort(auth.limitTokens) : '—'),
      remainingText: remainingText || '—', keyBadge: keyBadge || '--%', speedText: speedVal || '—',
      durationText: durationText || '—', ttftText: ttftText || '—', outputTokensText: outputTokensText || '—',
      roundCostText, sessionCostText
    };
  }

  function collectDesktopUsageSummary(sr) {
    const hist = window.__AGContextMeterHistory || null;
    const sum = hist?.summary || null;
    const badgeText = (sr?.getElementById('badge-tokens')?.textContent || '').replace(/\s+/g, ' ').trim();
    const refCost = hist?.referenceCost || hist?.costEstimate || null;
    return {
      todayTokens: Number(sum?.todayTokens || 0) || 0,
      sevenDayTokens: Number(sum?.sevenDayTokens || 0) || 0,
      thirtyDayTokens: Number(sum?.thirtyDayTokens || 0) || 0,
      totalTokens: Number(sum?.totalTokens || 0) || 0,
      sessionCount: Number(sum?.sessionCount || 0) || 0,
      totalCostUsd: Number(refCost?.totalUsd ?? sum?.totalCostUsd ?? 0) || 0,
      badgeText
    };
  }

  function parseRpcDurationSec(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (!raw || typeof raw !== 'string') return null;
    const m = raw.trim().match(/^(-?\d+(?:\.\d+)?)\s*(ms|s)?$/i);
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) return null;
    return String(m[2] || '').toLowerCase() === 'ms' ? val / 1000 : val;
  }

  function formatRpcTokensShort(n) {
    const v = Number(n || 0);
    if (!Number.isFinite(v) || v <= 0) return '0';
    if (v >= 1000000) return `${(v / 1000000).toFixed(v >= 10000000 ? 1 : 2).replace(/\.0+$/, '')}M`;
    if (v >= 1000) return `${(v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '')}k`;
    return String(Math.round(v));
  }

  async function callLanguageServerRpc(method, body = {}, timeoutMs = 4500) {
    const csrf = resolveLanguageServerCsrfToken();
    if (!csrf) throw new Error('缺少语言服务凭证 (csrfToken)');
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch {} }, timeoutMs) : null;
    try {
      const resp = await fetch(`/exa.language_server_pb.LanguageServerService/${method}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf
        },
        body: JSON.stringify(body || {}),
        signal: controller ? controller.signal : undefined
      });
      if (!resp.ok) throw new Error(`RPC ${method} HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function isQueuedTrajectoryUserStep(step) {
    if (!step || typeof step !== 'object') return false;
    const type = String(step.type || '');
    if (type ? type !== 'CORTEX_STEP_TYPE_USER_INPUT' : !step.userInput) return false;
    const st = String(step.status || '').trim().toUpperCase();
    return st === 'CORTEX_STEP_STATUS_QUEUED'
      || step.queued === true
      || step.userInput?.queued === true
      || step.userInput?.isQueuedMessage === true
      || step.userInput?.is_queued_message === true
      || step.metadata?.queued === true;
  }

  function isStepWaitingForUser(step) {
    if (!step || typeof step !== 'object') return false;
    const st = step.status;
    if (st === 9 || st === '9') return true;
    return String(st || '').trim().toUpperCase() === 'CORTEX_STEP_STATUS_WAITING';
  }

  function isReadableStopHookSystemStep(step) {
    if (!step || typeof step !== 'object') return false;
    const type = String(step.type || '');
    if (type && type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return false;
    const sysMsg = step.systemMessage;
    if (!sysMsg || typeof sysMsg !== 'object') return false;
    return /^\s*Stop hook blocked termination(?::|\b)/i.test(String(sysMsg.message || ''));
  }

  function normalizeAskQuestionOptions(rawOptions) {
    const list = Array.isArray(rawOptions) ? rawOptions : [];
    return list.map((opt, idx) => {
      if (opt && typeof opt === 'object') {
        const id = String(opt.id ?? (idx + 1)).trim() || String(idx + 1);
        const text = String(opt.text ?? opt.label ?? opt.value ?? '').trim();
        return { id, text, index: idx, label: text, recommended: /\(Recommended\)/i.test(text) };
      }
      const text = String(opt ?? '').trim();
      return { id: String(idx + 1), text, index: idx, label: text, recommended: /\(Recommended\)/i.test(text) };
    }).filter((o) => o.text);
  }

  function extractAskQuestionQuestions(step) {
    if (!step || typeof step !== 'object') return [];
    let rawQuestions = Array.isArray(step.askQuestion?.questions) ? step.askQuestion.questions : null;
    if ((!rawQuestions || !rawQuestions.length) && step.metadata?.toolCall) {
      const tc = step.metadata.toolCall;
      let args = tc.arguments && typeof tc.arguments === 'object' ? tc.arguments : null;
      if (!args && typeof tc.argumentsJson === 'string' && tc.argumentsJson.trim()) {
        try { args = JSON.parse(tc.argumentsJson); } catch {}
      }
      if (args && Array.isArray(args.questions)) rawQuestions = args.questions;
    }
    if (!Array.isArray(rawQuestions) || !rawQuestions.length) return [];
    return rawQuestions.map((q, qi) => ({
      index: qi,
      question: String(q?.question || q?.prompt || q?.title || '').trim(),
      isMultiSelect: Boolean(q?.isMultiSelect || q?.is_multi_select || q?.multiSelect),
      options: normalizeAskQuestionOptions(q?.options)
    })).filter((q) => q.question || q.options.length > 0);
  }

  function extractAskQuestionAnsweredSummary(step) {
    if (!step || typeof step !== 'object') return null;
    const st = String(step.status || '').trim().toUpperCase();
    if (
      isStepWaitingForUser(step) ||
      st === 'CORTEX_STEP_STATUS_RUNNING' ||
      st === 'CORTEX_STEP_STATUS_PENDING' ||
      st === 'CORTEX_STEP_STATUS_ERROR' ||
      st === 'CORTEX_STEP_STATUS_CANCELLED' ||
      st === 'CORTEX_STEP_STATUS_CANCELED'
    ) {
      return null;
    }
    const completed = Array.isArray(step.completedInteractions) ? step.completedInteractions : [];
    let responses = [];
    for (let i = completed.length - 1; i >= 0; i--) {
      const resps = completed[i]?.response?.askQuestion?.responses || completed[i]?.askQuestion?.responses;
      if (Array.isArray(resps) && resps.length) { responses = resps; break; }
    }
    if (!responses.length && Array.isArray(step.askQuestion?.responses)) responses = step.askQuestion.responses;
    if (!responses.length) return null;
    const questions = extractAskQuestionQuestions(step);
    const items = [];
    for (let i = 0; i < responses.length; i++) {
      const r = responses[i];
      if (!r || typeof r !== 'object') continue;
      const q = questions[i] || null;
      const qText = String(r.question || q?.question || '').trim();
      const opts = normalizeAskQuestionOptions(r.options?.length ? r.options : q?.options);
      const optById = new Map(opts.map((o) => [String(o.id), o.text]));
      const answers = [];
      for (const sid of (Array.isArray(r.selectedOptionIds) ? r.selectedOptionIds : [])) {
        const key = String(sid ?? '').trim();
        if (!key) continue;
        const matched = optById.get(key) || opts[Number(key) - 1]?.text || key;
        if (matched && !answers.includes(matched)) answers.push(matched);
      }
      const writeIn = String(r.writeInResponse || '').trim();
      if (writeIn && !answers.includes(writeIn)) answers.push(writeIn);
      const skipped = Boolean(r.skipped);
      if (!answers.length && !skipped) continue;
      items.push({ question: qText, answers, skipped });
    }
    if (!items.length) return null;
    return {
      items,
      text: items.map((it) => `${it.question ? `${it.question} → ` : ''}${it.skipped ? '已跳过' : it.answers.join('、')}`).join('\n')
    };
  }

  function parseValidRawStepIndex(raw) {
    if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw;
    if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return Number(raw.trim());
    return -1;
  }

  function extractInteractionsFromTrajectorySteps(steps, options = {}) {
    const list = Array.isArray(steps) ? steps : [];
    const defaultCascadeId = String(options.cascadeId || '').trim();
    const defaultTrajectoryId = String(options.trajectoryId || '').trim();
    const pendingPrompts = [];
    const pendingApprovals = [];
    let hasWaitingStep = false;
    for (let i = 0; i < list.length; i++) {
      const step = list[i];
      if (!step || typeof step !== 'object' || !isStepWaitingForUser(step)) continue;
      hasWaitingStep = true;
      const type = String(step.type || '').trim();
      const srcInfo = step.metadata?.sourceTrajectoryStepInfo || {};
      const stepCascadeId = String(srcInfo.cascadeId || defaultCascadeId || '').trim();
      const stepTrajectoryId = String(srcInfo.trajectoryId || defaultTrajectoryId || '').trim();
      const hasExplicitRawIdx = (srcInfo.stepIndex !== undefined) || (step.stepIndex !== undefined);
      const parsedSrcIdx = parseValidRawStepIndex(srcInfo.stepIndex);
      const parsedStepIdx = parsedSrcIdx >= 0 ? parsedSrcIdx : parseValidRawStepIndex(step.stepIndex);
      const hasReliableAbsoluteFallback = options.absoluteIndices !== false
        && (!hasExplicitRawIdx)
        && (options.stepOffset === undefined || (typeof options.stepOffset === 'number' && Number.isInteger(options.stepOffset) && options.stepOffset >= 0));
      const stepIndex = parsedStepIdx >= 0
        ? parsedStepIdx
        : (hasReliableAbsoluteFallback ? ((Number(options.stepOffset) || 0) + i) : null);
      if (type === 'CORTEX_STEP_TYPE_ASK_QUESTION' || step.askQuestion) {
        const questions = extractAskQuestionQuestions(step);
        if (questions.length > 0) {
          const firstQ = questions[0];
          pendingPrompts.push({
            id: `traj-ask-${stepIndex}`,
            promptKey: `traj-ask:${stepTrajectoryId || stepCascadeId || 'local'}:${stepIndex}`,
            source: 'trajectory',
            interactionType: 'ask_question',
            cascadeId: stepCascadeId,
            trajectoryId: stepTrajectoryId,
            stepIndex,
            index: pendingPrompts.length,
            title: questions.length > 1 ? `需要你确认 (${questions.length} 题)` : (firstQ.question || '需要你的确认'),
            description: questions.length > 1 ? (firstQ.question || '') : '',
            multiSelect: Boolean(firstQ.isMultiSelect),
            options: firstQ.options.map((o, oi) => ({
              index: oi,
              id: o.id,
              label: o.text,
              recommended: Boolean(o.recommended),
              selected: false
            })),
            questions: questions.map((q, qi) => ({
              index: qi,
              question: q.question,
              isMultiSelect: Boolean(q.isMultiSelect),
              options: q.options.map((o, oi) => ({
                index: oi,
                id: o.id,
                label: o.text,
                recommended: Boolean(o.recommended)
              }))
            })),
            hasOtherInput: true,
            otherPlaceholder: 'Other · 输入自定义回答…',
            otherValue: '',
            actions: [
              { index: 0, label: 'Skip', kind: 'secondary', actionType: 'skip' },
              { index: 1, label: 'Submit', kind: 'primary', actionType: 'submit' }
            ],
            highRisk: false,
            riskText: ''
          });
        }
        continue;
      }
      const rawReqInter = step.requestedInteraction;
      if (!rawReqInter || typeof rawReqInter !== 'object') continue;
      const reqInter = (rawReqInter.interaction && typeof rawReqInter.interaction === 'object')
        ? rawReqInter.interaction
        : rawReqInter;
      if (!reqInter.permission || typeof reqInter.permission !== 'object') continue;
      const interactionType = 'permission';
      const cmdLine = String(
        step.runCommand?.commandLine || step.runCommand?.proposedCommandLine || step.runCommand?.command ||
        reqInter.runCommand?.commandLine || reqInter.permission?.commandLine || reqInter.permission?.description || reqInter.description || ''
      ).trim();
      const toolName = String(step.metadata?.toolCall?.name || reqInter.permission?.toolName || '').trim();
      const contextText = cmdLine ? `待执行命令: ${cmdLine}` : (toolName ? `等待授权工具: ${toolName}` : '等待你的操作确认');
      const isHighRisk = (
        typeof detectHighRiskLabels === 'function'
          ? detectHighRiskLabels(cmdLine).length > 0
          : /(?:^|[\s;|&`(])rm\s+(?:-[a-zA-Z]*[rRfF][a-zA-Z]*|--recursive|--force)\b|\bgit\s+(?:reset\s+--hard|clean\s+-[a-zA-Z]*f|push|checkout\s+--|restore)\b|(?:^|[\s;|&`(])(?:sudo|mkfs(?:\.\w+)?|kill\s+-9|pkill|killall)\b|\bdd\s+if=|\b(?:DROP\s+(?:TABLE|DATABASE)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b|\bop\s+item\s+(?:delete|edit|create)\b/i.test(cmdLine)
      ) || /\b(?:chmod\s+777|chown\s+-R|DROP\s+SCHEMA|TRUNCATE\b)\b/i.test(cmdLine);
      const baseIdx = pendingApprovals.length;
      pendingApprovals.push(
        {
          index: baseIdx, source: 'trajectory', interactionType,
          cascadeId: stepCascadeId, trajectoryId: stepTrajectoryId, stepIndex, allow: true, scope: 1,
          label: '允许执行', kind: 'approve', contextText, highRisk: isHighRisk,
          riskText: isHighRisk ? '🛡️ 检测到高危命令，请人工核对' : ''
        },
        {
          index: baseIdx + 1, source: 'trajectory', interactionType,
          cascadeId: stepCascadeId, trajectoryId: stepTrajectoryId, stepIndex, allow: false, scope: 1,
          label: '拒绝', kind: 'reject', contextText, highRisk: isHighRisk,
          riskText: isHighRisk ? '🛡️ 检测到高危命令，请人工核对' : ''
        }
      );
    }
    return { pendingPrompts, pendingApprovals, hasWaitingStep };
  }

  function isCollapsibleWorkStep(step) {
    if (!step || typeof step !== 'object') return false;
    const t = String(step.type || '').trim();
    if (!t) return false;
    if (
      t === 'CORTEX_STEP_TYPE_USER_INPUT' ||
      t === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' ||
      t === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
      t === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE' ||
      t === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' ||
      t === 'CORTEX_STEP_TYPE_CHECKPOINT' ||
      t === 'CORTEX_STEP_TYPE_ASK_QUESTION' ||
      t === 'CORTEX_STEP_TYPE_CONVERSATION_HISTORY' ||
      t === 'CORTEX_STEP_TYPE_KNOWLEDGE_ARTIFACTS' ||
      t === 'CORTEX_STEP_TYPE_KI_INSERTION' ||
      t === 'CORTEX_STEP_TYPE_DIRECTORY_RULES'
    ) {
      return false;
    }
    return true;
  }

  function collectExecutionBodyStepIndices(steps) {
    const hidden = new Set();
    if (!Array.isArray(steps) || !steps.length) return hidden;
    let gStart = 0;
    while (gStart < steps.length) {
      const s0 = steps[gStart];
      const t0 = String(s0?.type || '');
      if ((t0 === 'CORTEX_STEP_TYPE_USER_INPUT' || (!t0 && s0?.userInput)) && !isQueuedTrajectoryUserStep(s0)) {
        gStart += 1;
        continue;
      }
      const execId = String(s0?.metadata?.executionId || '').trim();
      let gEnd = gStart + 1;
      if (execId) {
        while (gEnd < steps.length) {
          const sg = steps[gEnd];
          const tg = String(sg?.type || '');
          if ((tg === 'CORTEX_STEP_TYPE_USER_INPUT' || (!tg && sg?.userInput)) && !isQueuedTrajectoryUserStep(sg)) break;
          if (String(sg?.metadata?.executionId || '').trim() !== execId) break;
          gEnd += 1;
        }
      }
      let firstWork = -1;
      let lastWork = -1;
      for (let k = gStart; k < gEnd; k++) {
        if (isCollapsibleWorkStep(steps[k])) {
          if (firstWork < 0) firstWork = k;
          lastWork = k;
        }
      }
      if (firstWork >= 0 && lastWork > firstWork) {
        for (let k = firstWork; k <= lastWork; k++) hidden.add(k);
      }
      gStart = gEnd;
    }
    return hidden;
  }

  function extractMessagesFromTrajectorySteps(steps, limit = 20) {
    const list = Array.isArray(steps) ? steps : [];
    const bodyStepIndices = collectExecutionBodyStepIndices(list);
    const out = [];
    let turnThoughts = [];
    let turnAssistantIndices = [];

    const clearEarlierTurnThoughts = () => {
      for (const idx of turnAssistantIndices) {
        if (out[idx]) {
          out[idx].thoughtLabel = '';
          out[idx].thoughtText = '';
          out[idx].thoughts = [];
          out[idx].thoughtCount = 0;
        }
      }
    };

    const flushPendingThoughts = (idxTag) => {
      if (!turnThoughts.length) {
        turnAssistantIndices = [];
        return;
      }
      const thoughts = turnThoughts.slice();
      if (turnAssistantIndices.length) {
        const lastIdx = turnAssistantIndices[turnAssistantIndices.length - 1];
        clearEarlierTurnThoughts();
        out[lastIdx].thoughtLabel = tr('思考过程', 'Thinking');
        out[lastIdx].thoughtText = thoughts.join('\n\n');
        out[lastIdx].thoughts = thoughts;
        out[lastIdx].thoughtCount = thoughts.length;
      } else {
        out.push({
          id: `rpc-think-${idxTag}`,
          role: 'assistant',
          text: '',
          html: '',
          thoughtLabel: tr('思考过程', 'Thinking'),
          thoughtText: thoughts.join('\n\n'),
          thoughts,
          thoughtCount: thoughts.length,
          highRisk: false,
          riskText: ''
        });
      }
      turnThoughts = [];
      turnAssistantIndices = [];
    };

    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || typeof s !== 'object') continue;
      const type = String(s.type || '');
      if (s.userInput) {
        if (isQueuedTrajectoryUserStep(s)) continue;
        const u = s.userInput;
        const text = String(
          u.userResponse ||
          (Array.isArray(u.items) ? u.items.map((item) => item?.text || '').filter(Boolean).join('\n') : '') ||
          ''
        ).trim();
        const atts = [];
        const collectRpcMedia = (arr, forceImg) => {
          if (!Array.isArray(arr)) return;
          for (const m of arr) {
            if (!m || typeof m !== 'object') continue;
            const rawUri = String(m.uri || m.fileUri || m.path || m.absoluteUri || '').trim();
            let localPath = rawUri.startsWith('file://') ? rawUri.replace(/^file:\/\//i, '') : (rawUri.startsWith('/') ? rawUri : '');
            if (localPath) { try { localPath = decodeURIComponent(localPath); } catch {} }
            const mime = String(m.mimeType || m.mime_type || 'image/png').trim().toLowerCase();
            const rawB64 = String(m.base64Data || m.base64_data || m.inlineData || m.inline_data || m.thumbnail || m.data || '').trim();
            let inlineUrl = '';
            if (rawB64 && rawB64.length <= 512 * 1024 && /^image\/(?:png|jpeg|jpg|webp|gif)$/i.test(mime)) {
              inlineUrl = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(rawB64) ? rawB64 : `data:${mime};base64,${rawB64.replace(/\s+/g, '')}`;
            }
            const isImg = forceImg || Boolean(inlineUrl) || /^image\//i.test(mime) || /\.(?:png|jpe?g|webp|gif)$/i.test(localPath);
            if (!localPath && !inlineUrl) continue;
            atts.push({
              kind: isImg ? 'image' : 'file',
              name: String(m.displayName || m.name || (localPath ? localPath.split('/').pop() : 'image.png')),
              ...(localPath ? { path: localPath } : {}),
              ...(inlineUrl ? { inlineUrl } : {})
            });
          }
        };
        collectRpcMedia(u.media, false);
        collectRpcMedia(u.images, true);
        const rawSrcIdx = s.metadata?.sourceTrajectoryStepInfo?.stepIndex;
        const parsedSrcIdx = (typeof rawSrcIdx === 'number' && Number.isInteger(rawSrcIdx) && rawSrcIdx >= 0)
          ? rawSrcIdx
          : (/^\d+$/.test(String(rawSrcIdx ?? '').trim()) ? Number(String(rawSrcIdx).trim()) : -1);
        const parsedOwnIdx = (typeof s.stepIndex === 'number' && Number.isInteger(s.stepIndex) && s.stepIndex >= 0)
          ? s.stepIndex
          : (/^\d+$/.test(String(s.stepIndex ?? '').trim()) ? Number(String(s.stepIndex).trim()) : -1);
        const resolvedStepIndex = parsedSrcIdx >= 0 ? parsedSrcIdx : (parsedOwnIdx >= 0 ? parsedOwnIdx : i);
        if (text || atts.length) {
          flushPendingThoughts(i);
          out.push({
            id: `rpc-u-${i}`,
            role: 'user',
            text: text.slice(0, 4000),
            html: '',
            stepIndex: resolvedStepIndex,
            ...(atts.length ? { attachments: atts } : {})
          });
        }
      } else if (type === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' && !bodyStepIndices.has(i) && isReadableStopHookSystemStep(s)) {
        const sysText = String(s.systemMessage?.message || '').trim();
        out.push({
          id: `rpc-sys-${i}`,
          role: 'system-notice',
          noticeKind: 'stop-hook',
          text: 'Stop hook blocked termination',
          detail: sysText,
          html: ''
        });
      } else if (type === 'CORTEX_STEP_TYPE_ASK_QUESTION' || s.askQuestion) {
        if (!isStepWaitingForUser(s)) {
          const answered = extractAskQuestionAnsweredSummary(s);
          if (answered) {
            out.push({
              id: `rpc-ask-done-${i}`,
              role: 'system-notice',
              noticeKind: 'ask-question-answered',
              text: answered.text,
              askAnswers: answered.items,
              html: ''
            });
          }
        }
      } else if (s.plannerResponse) {
        if (String(s.status || '').trim() === 'CORTEX_STEP_STATUS_ERROR') continue;
        const pr = s.plannerResponse;
        const text = String(pr.modifiedResponse || pr.response || '').trim();
        const thoughtText = String(pr.thinking || pr.thought || '').trim();
        if (thoughtText) turnThoughts.push(thoughtText);
        if (text) {
          clearEarlierTurnThoughts();
          const thoughts = turnThoughts.slice();
          out.push({
            id: `rpc-a-${i}`,
            role: 'assistant',
            text: text.slice(0, 4000),
            html: '',
            thoughtLabel: thoughts.length ? tr('思考过程', 'Thinking') : '',
            thoughtText: thoughts.join('\n\n'),
            thoughts,
            thoughtCount: thoughts.length,
            highRisk: false,
            riskText: ''
          });
          turnAssistantIndices.push(out.length - 1);
        }
      } else if (s.errorMessage) {
        const errObj = s.errorMessage.error || s.errorMessage || {};
        const errText = String(errObj.modelErrorMessage || errObj.shortError || errObj.fullError || '').trim();
        if (errText) {
          flushPendingThoughts(i);
          out.push({
            id: `rpc-e-${i}`,
            role: 'assistant',
            text: errText.slice(0, 2000),
            html: '',
            thoughtLabel: '',
            thoughtText: '',
            thoughts: [],
            thoughtCount: 0,
            highRisk: true,
            riskText: tr('步骤异常', 'Step Error')
          });
        }
      }
    }
    flushPendingThoughts('end');
    return out.slice(-limit);
  }

  function cloneSidebarWithActiveConversation(conversations, projectGroups, activeId) {
    const nextConvs = (Array.isArray(conversations) ? conversations : []).map((c) => ({
      ...c,
      active: Boolean(activeId && c.id === activeId)
    }));
    const nextGroups = (Array.isArray(projectGroups) ? projectGroups : []).map((g) => ({
      ...g,
      conversations: (Array.isArray(g.conversations) ? g.conversations : []).map((c) => ({
        ...c,
        active: Boolean(activeId && c.id === activeId)
      }))
    }));
    return { conversations: nextConvs, projectGroups: nextGroups };
  }

  let lastKnownPermissionState = null;

  function getMobileSnapshot(opts = {}) {
    const lightForIsolated = Boolean(opts?.lightForIsolated);
    const parsedMsgLimit = (opts && opts.msgLimit !== undefined && opts.msgLimit !== null && opts.msgLimit !== '')
      ? Number.parseInt(opts.msgLimit, 10)
      : NaN;
    const isModelMetaFastPath = !lightForIsolated && Number.isFinite(parsedMsgLimit) && parsedMsgLimit <= 0;
    const skipHeavyDom = lightForIsolated || isModelMetaFastPath;
    const effectiveMsgLimit = (!skipHeavyDom && Number.isFinite(parsedMsgLimit) && parsedMsgLimit > 0) ? parsedMsgLimit : 60;
    const parsedConvLimit = (opts && opts.convLimit !== undefined && opts.convLimit !== null && opts.convLimit !== '')
      ? Number.parseInt(opts.convLimit, 10)
      : 0;
    const effectiveConvLimit = (Number.isFinite(parsedConvLimit) && parsedConvLimit > 0) ? parsedConvLimit : 0;
    const sessionId = getSessionIdFromLocation() || '';
    if (!isModelMetaFastPath && resolveLanguageServerCsrfToken() && (Date.now() - lastCascadeSummaryFetchAt) >= 20000) {
      lastCascadeSummaryFetchAt = Date.now();
      void refreshCascadeTrajectorySummaries();
    }
    const storeCatalog = isModelMetaFastPath
      ? { projects: [], conversations: [] }
      : extractSidebarStoreCatalog();
    const conversations = isModelMetaFastPath
      ? []
      : collectSidebarConversations(effectiveConvLimit, storeCatalog);
    const { projectGroups } = isModelMetaFastPath
      ? { projectGroups: [] }
      : collectSidebarProjectGroups(effectiveConvLimit > 0 ? Math.min(60, effectiveConvLimit) : 60, storeCatalog);
    const activeConv = conversations.find((c) => c.active);
    const busySignal = detectAssistantBusySignal();
    const busy = Boolean(busySignal);
    const isNewConversation = !sessionId;
    const locProjectId = getProjectIdFromLocation();
    const cleanLocPid = cleanSidebarPid(locProjectId);
    const activeSumMeta = sessionId ? cascadeSummaryMap.get(sessionId) : null;
    const activeGrp = sessionId
      ? projectGroups.find((g) => Array.isArray(g.conversations) && g.conversations.some((c) => c.id === sessionId))
      : null;
    const cleanActiveAuthPid = cleanSidebarPid(activeConv?.authoritativeProjectId)
      || cleanSidebarPid(activeSumMeta?.projectId);
    const cleanActivePid = cleanSidebarPid(activeConv?.projectId)
      || cleanSidebarPid(activeGrp?.id);
    // 已有会话优先采用会话权威项目归属，防止 URL 残留 ?project=... 反客为主覆盖真实会话归属；仅新建空白对话页优先取 URL 项目选择
    const currentProjectId = isNewConversation
      ? (cleanLocPid || cleanActivePid || '')
      : (cleanActiveAuthPid || cleanActivePid || cleanLocPid || '');
    const isStandalonePid = currentProjectId === 'outside-of-project' || currentProjectId === 'standalone';
    const matchedProj = (!isStandalonePid && currentProjectId)
      ? storeCatalog.projects.find((p) => p.id === currentProjectId)
      : null;
    const matchedGrp = (!isStandalonePid && currentProjectId)
      ? projectGroups.find((g) => g.id === currentProjectId)
      : null;
    const cleanActiveName = (!isStandalonePid && !isSyntheticSidebarProjectName(activeConv?.projectName) && (!currentProjectId || cleanActivePid === currentProjectId || cleanActiveAuthPid === currentProjectId))
      ? String(activeConv.projectName).trim()
      : '';
    const currentProjectName = isStandalonePid
      ? ''
      : (
        (matchedProj?.name && !isSyntheticSidebarProjectName(matchedProj.name) ? String(matchedProj.name).trim() : '')
        || (matchedGrp?.name && !isSyntheticSidebarProjectName(matchedGrp.name) ? String(matchedGrp.name).trim() : '')
        || cleanActiveName
        || (!isNewConversation && activeSumMeta?.project && (!currentProjectId || currentProjectId === cleanSidebarPid(activeSumMeta.projectId)) && !isSyntheticSidebarProjectName(activeSumMeta.project) ? String(activeSumMeta.project).trim() : '')
      );
    const { sr } = getMeterHostAndShadow();
    const modelCtx = getModelSelectorContext();
    const modelSnap = buildModelSelectionSnapshot(modelCtx);
    const model = modelSnap.baseModel;
    const effectiveDisplayModel = modelSnap.model;
    const modelOptions = modelSnap.modelOptions;
    const orchestratorConfig = modelSnap.orchestratorConfig;
    const defaultModelSnap = resolveConversationModelSnapshot('__new__', modelCtx);
    const defaultModelSnapshot = defaultModelSnap
      ? {
          model: defaultModelSnap.model,
          selectedModelId: defaultModelSnap.selectedModelId || '',
          orchestrator: Boolean(defaultModelSnap.orchestratorConfig?.active),
          plannerModelId: defaultModelSnap.orchestratorConfig?.active ? String(defaultModelSnap.orchestratorConfig.pickedModelId || '') : '',
          plannerValue: defaultModelSnap.orchestratorConfig?.active ? Number(defaultModelSnap.orchestratorConfig.pickedValue || 0) : 0
        }
      : null;
    let contextBadge = '';
    let pulseText = '';
    let pulseEl = null;
    let authCtx = null;
    let contextPanel = null;
    if (!skipHeavyDom) {
      const rawContextBadge = (
        sr?.getElementById('amount')?.textContent ||
        sr?.getElementById('badge-pct-val')?.textContent ||
        sr?.getElementById('badge')?.textContent ||
        ''
      ).replace(/\s+/g, ' ').trim();
      const speedBadge = (sr?.getElementById('badge-speed')?.textContent || '').replace(/\s+/g, ' ').trim();
      pulseEl = document.querySelector('[data-agy-context-capsule="1"]');
      const rawPulse = (pulseEl?.textContent || speedBadge || '').replace(/\s+/g, ' ').trim();
      const speedMatch = rawPulse.match(/(\d+(?:\.\d+)?\s*tok\/s)/i);
      const ratioMatch = rawContextBadge.match(/(\d+(?:\.\d+)?[KM]?\s*\(\d+(?:\.\d+)?%\))/i);
      const fallbackPulseText = [speedMatch ? speedMatch[1] : '', ratioMatch ? ratioMatch[1] : rawContextBadge].filter(Boolean).join(' · ') || rawPulse;
      authCtx = resolveAuthoritativeContextMetrics(sessionId, {
        pulseEl,
        fallbackModel: model
      });
      const canonicalCtx = (authCtx && (authCtx.usedTokens > 0 || typeof authCtx.usagePercent === 'number'))
        ? buildCanonicalContextPanelPayload(authCtx, {
            fallbackBadge: rawContextBadge,
            fallbackPulse: fallbackPulseText,
            fallbackModel: model
          })
        : null;
      contextBadge = canonicalCtx ? canonicalCtx.contextBadge : rawContextBadge;
      pulseText = canonicalCtx ? canonicalCtx.pulseText : fallbackPulseText;
      contextPanel = collectDesktopContextPanelData(sr, pulseEl, contextBadge, model, authCtx);
    }
    const permBtn = document.querySelector('[data-testid="permissions-selector-trigger"]');
    const rawPerm = resolvePermissionStateFromDom(permBtn);
    if (permBtn && rawPerm.permissionKey && rawPerm.permissionKey !== 'unknown') {
      lastKnownPermissionState = { ...rawPerm, at: Date.now() };
    }
    const { permissionKey, permissionLabel } = (!permBtn && lastKnownPermissionState)
      ? lastKnownPermissionState
      : rawPerm;
    const pendingApprovals = skipHeavyDom ? [] : collectPendingApprovals();
    const pendingPrompts = skipHeavyDom ? [] : collectPendingPrompts();
    const queuedMessages = skipHeavyDom ? [] : collectQueuedMessagesFromDom();
    const messages = skipHeavyDom ? [] : collectRecentMessages(effectiveMsgLimit);
    const suggestions = (!skipHeavyDom && !busy) ? computeNextStepCandidates().candidates : [];
    const usageSummary = isModelMetaFastPath ? null : collectDesktopUsageSummary(sr);

    if (activeConv) {
      if (pendingApprovals.length > 0 || pendingPrompts.length > 0) activeConv.status = 'waiting';
      else if (busy) activeConv.status = 'running';
    }

    const title = activeConv?.title
      || (isNewConversation ? (currentProjectName ? `新建对话 · ${currentProjectName}` : '新建对话') : (document.title || 'Antigravity'));

    return {
      ok: true,
      version: '1.8.0',
      timestamp: Date.now(),
      sessionId,
      activeConversationId: sessionId,
      desktopSessionId: sessionId,
      isolated: false,
      isNewConversation,
      currentProjectId,
      currentProjectName,
      title,
      busy,
      busySignal,
      strongDomBusy: busySignal === 'cancel-btn' || busySignal === 'thinking' || busySignal === 'spinner' || busySignal === 'recent-submit',
      autoAccept: autoAcceptEnabled,
      model: effectiveDisplayModel,
      modelOptions,
      ...(orchestratorConfig ? { orchestratorConfig } : {}),
      ...(defaultModelSnapshot ? { defaultModelSnapshot } : {}),
      permissionKey,
      permissionLabel,
      permissionOptions: getPermissionPresetsMeta(),
      contextBadge,
      pulseText,
      contextPanel,
      usageSummary,
      quota: {
        activePoolKey: quotaState.activePoolKey,
        gemini: quotaState.gemini,
        claude: quotaState.claude,
        lastFetchedAt: quotaState.lastFetchedAt
      },
      pendingApprovals,
      pendingPrompts,
      queuedMessages,
      suggestions,
      messages,
      projects: storeCatalog.projects,
      conversations,
      projectGroups
    };
  }

  const isolatedSnapCache = new Map();
  const isolatedSnapInflight = new Map();
  const isolatedGenCountCache = new Map();
  const MAX_ISOLATED_SNAP_CACHE = 6;
  const MAX_ISOLATED_GEN_COUNT_CACHE = 12;

  function resolveIsolatedCacheSig(reqConvId, opts) {
    const optSig = String(opts?.trajSig || '').trim();
    if (optSig) return optSig;
    const sum = cascadeSummaryMap.get(reqConvId);
    if (!sum || typeof sum !== 'object') return '';
    const status = String(sum.status || '').trim();
    const hasVer = sum.stepCount !== undefined && sum.stepCount !== null && sum.stepCount !== '';
    const modTime = String(sum.lastModifiedTime || '').trim();
    if (!status && !hasVer && !modTime) return '';
    return `${status}|${hasVer ? sum.stepCount : ''}|${modTime}`;
  }

  function touchIsolatedSnapCache(convId, entry) {
    if (isolatedSnapCache.has(convId)) isolatedSnapCache.delete(convId);
    isolatedSnapCache.set(convId, entry);
    if (isolatedSnapCache.size > MAX_ISOLATED_SNAP_CACHE) {
      const oldest = isolatedSnapCache.keys().next().value;
      if (oldest !== undefined) isolatedSnapCache.delete(oldest);
    }
  }

  function materializeIsolatedFromCached(baseSnap, reqConvId, cached) {
    const cloned = cloneSidebarWithActiveConversation(baseSnap.conversations, baseSnap.projectGroups, reqConvId);
    const matchedConv = cloned.conversations.find((c) => c.id === reqConvId);
    const matchedGroup = (cloned.projectGroups || []).find((g) => (g.conversations || []).some((c) => c.id === reqConvId)) || null;
    const targetProjectId = cached.targetProjectId || '';
    const isStandaloneTarget = !targetProjectId || targetProjectId === 'outside-of-project' || targetProjectId === 'standalone';
    const matchedBaseProj = (!isStandaloneTarget && Array.isArray(baseSnap.projects))
      ? baseSnap.projects.find((p) => p && p.id === targetProjectId)
      : null;
    const cleanConvPid = isSyntheticSidebarProjectId(matchedConv?.projectId) ? '' : String(matchedConv?.projectId || '').trim();
    const cleanGrpPid = isSyntheticSidebarProjectId(matchedGroup?.id) ? '' : String(matchedGroup?.id || '').trim();
    const targetProjectName = isStandaloneTarget
      ? ''
      : String(
          (matchedBaseProj?.name && !isSyntheticSidebarProjectName(matchedBaseProj.name) ? matchedBaseProj.name : '')
          || cached.targetProjectName
          || (cleanConvPid === targetProjectId && !isSyntheticSidebarProjectName(matchedConv?.projectName) ? matchedConv.projectName : '')
          || (cleanGrpPid === targetProjectId && !isSyntheticSidebarProjectName(matchedGroup?.name) ? matchedGroup.name : '')
          || ''
        ).trim();
    const title = matchedConv?.title || cascadeSummaryMap.get(reqConvId)?.title || cached.title || `会话 ${reqConvId.slice(0, 8)}`;
    if (cached.hasWaitingStep && matchedConv) {
      matchedConv.status = 'waiting';
    }
    const isoPendingApprovals = (Array.isArray(cached.pendingApprovals) && cached.pendingApprovals.length > 0)
      ? cached.pendingApprovals
      : ((reqConvId && reqConvId === (baseSnap.sessionId || '')) ? (baseSnap.pendingApprovals || []) : []);
    const isoPendingPrompts = (Array.isArray(cached.pendingPrompts) && cached.pendingPrompts.length > 0)
      ? cached.pendingPrompts
      : ((reqConvId && reqConvId === (baseSnap.sessionId || '')) ? (baseSnap.pendingPrompts || []) : []);
    const sameAsDesktop = Boolean(reqConvId && reqConvId === (baseSnap.sessionId || ''));
    const convModelSnap = sameAsDesktop
      ? null
      : resolveConversationModelSnapshot(reqConvId, getModelSelectorContext(), {
          isolatedTrajectoryModel: cached.isolatedTrajectoryModel || '',
          isolatedTrajectoryModelId: cached.isolatedModelId || ''
        });
    const resolvedIsoModel = convModelSnap?.model || baseSnap.model || cached.isolatedModel || '';
    const resolvedIsoModelOptions = convModelSnap?.modelOptions || baseSnap.modelOptions;
    const resolvedIsoOrchCfg = convModelSnap
      ? (convModelSnap.orchestratorConfig || undefined)
      : baseSnap.orchestratorConfig;
    return {
      ...baseSnap,
      sessionId: reqConvId,
      activeConversationId: reqConvId,
      desktopSessionId: baseSnap.sessionId || '',
      isolated: true,
      isNewConversation: false,
      currentProjectId: targetProjectId,
      currentProjectName: targetProjectName,
      currentProjectPath: '',
      currentWorkspacePaths: undefined,
      isolatedWorkspaceUris: cached.isolatedWorkspaceUris,
      title,
      busy: cached.busy,
      busySignal: sameAsDesktop ? (baseSnap.busySignal || '') : '',
      strongDomBusy: sameAsDesktop ? Boolean(baseSnap.strongDomBusy) : false,
      // 隔离会话按目标会话自身的 Redux modelSelection / 已切换记录 / 轨迹模型独立解析，
      // 避免被桌面当前焦点会话的 baseSnap.model 覆盖导致所有隔离会话误显旧模型或切换后回弹。
      model: resolvedIsoModel,
      modelOptions: resolvedIsoModelOptions,
      ...(resolvedIsoOrchCfg ? { orchestratorConfig: resolvedIsoOrchCfg } : { orchestratorConfig: undefined }),
      contextBadge: cached.isolatedContextBadge,
      pulseText: cached.isolatedPulseText,
      contextPanel: cached.contextPanel,
      pendingApprovals: isoPendingApprovals,
      pendingPrompts: isoPendingPrompts,
      queuedMessages: (reqConvId && reqConvId === (baseSnap.sessionId || '')) ? (baseSnap.queuedMessages || []) : [],
      suggestions: cached.suggestions,
      messages: cached.messages,
      conversations: cloned.conversations,
      projectGroups: cloned.projectGroups
    };
  }

  async function fetchIsolatedConversationSnapshot(baseSnap, reqConvId, opts = {}) {
    const effSig = resolveIsolatedCacheSig(reqConvId, opts);
    if (!opts?.bypassCache && effSig) {
      const cached = isolatedSnapCache.get(reqConvId);
      const ttlMs = cached?.busy ? 1500 : 30000;
      if (cached && cached.sig === effSig && (Date.now() - cached.at) < ttlMs) {
        touchIsolatedSnapCache(reqConvId, cached);
        return materializeIsolatedFromCached(baseSnap, reqConvId, cached);
      }
    }

    const inflightKey = effSig ? `${reqConvId}|${effSig}` : '';
    if (!opts?.bypassCache && inflightKey && isolatedSnapInflight.has(inflightKey)) {
      const cachedEntry = await isolatedSnapInflight.get(inflightKey);
      if (cachedEntry && !cachedEntry.isError) {
        return materializeIsolatedFromCached(baseSnap, reqConvId, cachedEntry);
      }
    }

    const workPromise = (async () => {
      try {
        const knownStepCount = Math.max(0, Number(opts?.knownStepCount || 0) || 0);
        let trajectory = null;
        let steps = [];
        let stepBaseOffset = 0;
        let expected = 0;
        let genList = [];

        if (knownStepCount >= 120) {
          const isVeryLong = knownStepCount >= 600;
          const tailStart = Math.max(0, knownStepCount - (isVeryLong ? 240 : 80));
          const maxTailPages = isVeryLong ? 3 : 2;
          const prevGenCount = Number(isolatedGenCountCache.get(reqConvId) || 0) || 0;
          const reqGenOffset = prevGenCount > 3 ? (prevGenCount - 3) : 0;
          const tailStepsPromise = (async () => {
            const collected = [];
            let off = tailStart;
            for (let n = 0; n < maxTailPages && off < knownStepCount + 120; n++) {
              const pRes = await callLanguageServerRpc('GetCascadeTrajectorySteps', {
                cascadeId: reqConvId,
                stepOffset: off,
                trajectoryVerbosity: 3
              }, 3000).catch(() => null);
              const chunk = Array.isArray(pRes?.steps) ? pRes.steps : [];
              if (!chunk.length) break;
              collected.push(...chunk);
              off += chunk.length;
              if (off >= knownStepCount) break;
            }
            return collected;
          })();
          const fastGenPromise = callLanguageServerRpc('GetCascadeTrajectoryGeneratorMetadata', {
            cascadeId: reqConvId,
            generatorMetadataOffset: reqGenOffset,
            includeMessages: false
          }, 3000).catch(() => null);

          const [tailSteps, fastGenRes] = await Promise.all([tailStepsPromise, fastGenPromise]);
          if (tailSteps.length > 0) {
            steps = tailSteps;
            stepBaseOffset = tailStart;
            expected = Math.max(knownStepCount, stepBaseOffset + steps.length);
            let fgList = Array.isArray(fastGenRes?.generatorMetadata) ? fastGenRes.generatorMetadata : [];
            if (!fgList.length && reqGenOffset > 0) {
              const fullGenRes = await callLanguageServerRpc('GetCascadeTrajectoryGeneratorMetadata', {
                cascadeId: reqConvId,
                generatorMetadataOffset: 0,
                includeMessages: false
              }, 3000).catch(() => null);
              if (Array.isArray(fullGenRes?.generatorMetadata)) {
                fgList = fullGenRes.generatorMetadata;
                isolatedGenCountCache.set(reqConvId, fgList.length);
              }
            } else if (fgList.length) {
              isolatedGenCountCache.set(reqConvId, reqGenOffset + fgList.length);
            }
            while (isolatedGenCountCache.size > MAX_ISOLATED_GEN_COUNT_CACHE) {
              const oldestGenK = isolatedGenCountCache.keys().next().value;
              if (oldestGenK !== undefined) isolatedGenCountCache.delete(oldestGenK);
              else break;
            }
            genList = fgList;
          }
        }

        if (!steps.length) {
          stepBaseOffset = 0;
          const full = await callLanguageServerRpc('GetCascadeTrajectory', {
            cascadeId: reqConvId,
            trajectoryVerbosity: 3
          }, 4500).catch(() => null);
          trajectory = full?.trajectory;
          if (!trajectory || typeof trajectory !== 'object' || !Array.isArray(trajectory.steps)) {
            // Antigravity 2.39+ cloudproxy 云端会话 GetCascadeTrajectory 返回 501，回退分页 GetCascadeTrajectorySteps + GeneratorMetadata
            const fbSteps = [];
            let fbOff = 0;
            for (let n = 0; n < 40; n++) {
              const page = await callLanguageServerRpc('GetCascadeTrajectorySteps', {
                cascadeId: reqConvId,
                stepOffset: fbOff,
                trajectoryVerbosity: 3
              }, 3500).catch(() => null);
              const chunk = Array.isArray(page?.steps) ? page.steps : [];
              if (!chunk.length) break;
              fbSteps.push(...chunk);
              fbOff += chunk.length;
            }
            if (!fbSteps.length) {
              throw new Error('未取得目标会话历史');
            }
            steps = fbSteps;
            expected = fbSteps.length;
            const lastSt = String(fbSteps[fbSteps.length - 1]?.status || '').toUpperCase();
            const inferredStatus = /RUNNING|PENDING|WAITING|STREAMING|GENERATING/.test(lastSt)
              ? 'CASCADE_RUN_STATUS_RUNNING'
              : 'CASCADE_RUN_STATUS_IDLE';
            trajectory = { steps: fbSteps, status: inferredStatus };
            const fbGenRes = await callLanguageServerRpc('GetCascadeTrajectoryGeneratorMetadata', {
              cascadeId: reqConvId,
              generatorMetadataOffset: 0,
              includeMessages: false
            }, 3000).catch(() => null);
            genList = Array.isArray(fbGenRes?.generatorMetadata) ? fbGenRes.generatorMetadata : [];
            if (genList.length > 0) isolatedGenCountCache.set(reqConvId, genList.length);
          } else {
            steps = trajectory.steps.slice();
            expected = Number(full?.numTotalSteps ?? steps.length);
            const genCount = Number(full?.numTotalGeneratorMetadata ?? trajectory.generatorMetadata?.length ?? 0);

            const stepsPromise = (async () => {
              if (!(expected > steps.length)) return [];
              const appended = [];
              let offset = Math.max(steps.length, expected - 80);
              for (let n = 0; n < 4 && offset < expected; n++) {
                const page = await callLanguageServerRpc('GetCascadeTrajectorySteps', {
                  cascadeId: reqConvId,
                  stepOffset: offset,
                  trajectoryVerbosity: 3
                }, 3500).catch(() => null);
                const chunk = Array.isArray(page?.steps) ? page.steps : [];
                if (!chunk.length) break;
                appended.push(...chunk);
                offset += chunk.length;
              }
              return appended;
            })();

            const genPromise = (genCount > 0)
              ? callLanguageServerRpc('GetCascadeTrajectoryGeneratorMetadata', {
                  cascadeId: reqConvId,
                  generatorMetadataOffset: Math.max(0, genCount - 3),
                  includeMessages: false
                }, 3000).catch(() => null)
              : Promise.resolve(null);

            const [appendedSteps, tailGenRes] = await Promise.all([stepsPromise, genPromise]);
            if (appendedSteps.length) steps.push(...appendedSteps);

            genList = Array.isArray(trajectory.generatorMetadata) ? trajectory.generatorMetadata : [];
            if (Array.isArray(tailGenRes?.generatorMetadata) && tailGenRes.generatorMetadata.length) {
              genList = tailGenRes.generatorMetadata;
            }
            if (genCount > 0) isolatedGenCountCache.set(reqConvId, genCount);
          }
        }

        const estimateQuickTok = (text) => {
        if (!text || typeof text !== 'string') return 0;
        let ascii = 0, nonAscii = 0;
        for (let i = 0, len = Math.min(text.length, 250000); i < len; i++) {
          if (text.charCodeAt(i) < 128) ascii++; else nonAscii++;
        }
        return Math.ceil(ascii / 4 + nonAscii / 1.5);
      };
      const extractRowMaxStep = (row) => {
        if (!row || typeof row !== 'object') return -1;
        let maxIdx = -1;
        if (Array.isArray(row.stepIndices)) {
          for (const v of row.stepIndices) if (Number.isFinite(Number(v)) && Number(v) > maxIdx) maxIdx = Math.trunc(Number(v));
        }
        const single = row.stepIndex ?? row.step_index;
        return (single !== undefined && single !== null && Number.isFinite(Number(single))) ? Math.max(maxIdx, Math.trunc(Number(single))) : maxIdx;
      };
      const parseIsoOrTsMs = (raw) => {
        if (!raw) return 0;
        if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e11 ? raw * 1000 : raw;
        if (typeof raw === 'string') {
          const t = Date.parse(raw.trim().replace(/(\.\d{3})\d+(Z|[+-]\d{2}:?\d{2})$/, '$1$2'));
          return Number.isFinite(t) && t > 946684800000 ? t : 0;
        }
        if (typeof raw === 'object' && raw.seconds != null) {
          const s = Number(raw.seconds || 0);
          return Number.isFinite(s) && s > 946684800 ? Math.round(s * 1000 + Number(raw.nanos || 0) / 1e6) : 0;
        }
        return 0;
      };

      let validMeta = null, validMetaIdx = -1;
      for (let i = genList.length - 1; i >= 0; i--) {
        const cand = genList[i];
        if (cand && (cand.chatModel || cand.usage)) { validMeta = cand; validMetaIdx = i; break; }
      }

      const isCpStepFn = (st) => Boolean(st && typeof st === 'object' && ((st.checkpoint && typeof st.checkpoint === 'object') || /CHECKPOINT/i.test(String(st.type || ''))));
      const isCompletedCpStepFn = (st) => {
        if (!isCpStepFn(st)) return false;
        if (st.checkpoint && st.checkpoint.modelSummarizationFailed === true) return false;
        const rawStatus = String(st.status || st.metadata?.status || '').trim().toUpperCase();
        if (rawStatus && /(?:^|_)(?:RUNNING|PENDING|GENERATING|IN_PROGRESS|STREAMING|QUEUED|ERROR|FAILED|CANCELED|CANCELLED|ABORTED)$/.test(rawStatus)) {
          return false;
        }
        return true;
      };

      let lastCheckpointStepIdx = -1;
      for (let sIdx = steps.length - 1; sIdx >= 0; sIdx--) {
        if (isCompletedCpStepFn(steps[sIdx])) {
          lastCheckpointStepIdx = sIdx; break;
        }
      }
      const lastCheckpointGlobalIdx = lastCheckpointStepIdx >= 0 ? (stepBaseOffset + lastCheckpointStepIdx) : -1;

      const cm = validMeta?.chatModel || null;
      const isolatedModelId = String(cm?.model || cm?.modelId || cm?.responseModel || '').trim();
      const isolatedTrajectoryModel = String(cm?.modelDisplayName || cm?.responseModel || cm?.model || '').trim();
      const isolatedModel = isolatedTrajectoryModel || baseSnap.model || '';
      const ctxMeta = cm?.chatStartMetadata?.contextWindowMetadata || {};
      const observedRuntimeBudget = Number(ctxMeta.maxContextTokens || 0) || 0;
      const ttft = parseRpcDurationSec(cm?.timeToFirstToken);
      const streaming = parseRpcDurationSec(cm?.streamingDuration);
      const dur = (ttft != null && streaming != null)
        ? Number((ttft + streaming).toFixed(2))
        : (streaming != null ? Number(streaming.toFixed(2)) : (ttft != null ? Number(ttft.toFixed(2)) : null));

      const extractStepEstimateTextUnified = (step) => {
        if (!step || typeof step !== 'object') return '';
        const parts = [];
        const pushUniq = (s) => { if (typeof s === 'string' && s && !parts.includes(s)) parts.push(s); };
        const pushCalls = (list) => {
          if (!Array.isArray(list)) return;
          for (const tc of list) {
            if (!tc) continue;
            const args = tc.argumentsJson ?? tc.arguments ?? tc.args ?? tc.function?.arguments;
            pushUniq(typeof args === 'string' ? args : (args && typeof args === 'object' ? JSON.stringify(args) : ''));
          }
        };
        try {
          if (step.checkpoint && typeof step.checkpoint === 'object') {
            const sum = step.checkpoint.sessionSummary || step.checkpoint.summary || '';
            if (typeof sum === 'string' && sum) parts.push(sum);
          } else if (/CHECKPOINT/i.test(String(step.type || ''))) {
            const topSum = step.sessionSummary || step.summary || '';
            if (typeof topSum === 'string' && topSum) parts.push(topSum);
          }
          if (step.userInput) {
            const u = step.userInput;
            if (typeof u.userResponse === 'string' && u.userResponse) parts.push(u.userResponse);
            if (typeof u.text === 'string' && u.text && u.text !== u.userResponse) parts.push(u.text);
            if (Array.isArray(u.items)) for (const it of u.items) pushUniq(it?.text);
          }
          if (step.plannerResponse) {
            const pr = step.plannerResponse;
            const mainResp = (typeof pr.modifiedResponse === 'string' && pr.modifiedResponse) ? pr.modifiedResponse : (typeof pr.response === 'string' ? pr.response : '');
            if (mainResp) parts.push(mainResp);
            if (typeof pr.thinking === 'string' && pr.thinking) parts.push(pr.thinking);
            if (typeof pr.text === 'string' && pr.text && pr.text !== mainResp) parts.push(pr.text);
            pushCalls(pr.toolCalls);
          }
          pushUniq(step.metadata?.toolCall?.argumentsJson);
          if (typeof step.content === 'string' && step.content) parts.push(step.content);
          else if (Array.isArray(step.content)) {
            for (const c of step.content) {
              if (typeof c === 'string' && c) parts.push(c);
              else if (c && typeof c.text === 'string' && c.text) parts.push(c.text);
            }
          }
          for (const k of ['text', 'thinking', 'response', 'message']) pushUniq(step[k]);
          pushCalls(step.toolCalls || step.tool_calls);
        } catch {}
        return parts.join('\n');
      };
      const isShadowStepModel = (m) => {
        if (!m) return false;
        const s = String(m).toUpperCase();
        return s.includes('_M50') || s === 'M50' || s.includes('FLASH_LITE') || s.includes('_M21') || s === 'M21' || s.includes('IMAGE') || s.includes('BANANA');
      };

      const extractIsoOutTok = (mu) => {
        if (!mu || typeof mu !== 'object') return 0;
        const d = Math.max(0, parseInt(mu.outputTokens ?? mu.completionTokens ?? '0', 10) || 0);
        return d > 0 ? d : (Math.max(0, parseInt(mu.thinkingOutputTokens ?? '0', 10) || 0) + Math.max(0, parseInt(mu.responseOutputTokens ?? '0', 10) || 0));
      };
      const usageSig = (mu) => {
        if (!mu || typeof mu !== 'object') return '';
        let i = Math.max(0, parseInt(mu.inputTokens ?? mu.promptTokens ?? '0', 10) || 0);
        const c = Math.max(0, parseInt(mu.cacheReadTokens ?? mu.cachedTokens ?? '0', 10) || 0);
        const cr = Math.max(0, parseInt(mu.cacheCreationTokens ?? '0', 10) || 0);
        const o = extractIsoOutTok(mu);
        if ((i + c + cr + o) === 0 && mu.totalTokens !== undefined) i = Math.max(0, parseInt(mu.totalTokens || '0', 10) || 0);
        return (i + c + cr + o) > 0 ? `${i}:${c}:${cr}:${o}` : '';
      };
      const rawMetaStep = extractRowMaxStep(validMeta);
      const cpStep = lastCheckpointStepIdx >= 0 ? steps[lastCheckpointStepIdx] : null;
      const cpTimeMs = parseIsoOrTsMs(cpStep?.metadata?.createdAt || cpStep?.createdAt || cpStep?.metadata?.completedAt);
      const metaTimeMs = parseIsoOrTsMs(cm?.chatStartMetadata?.createdAt || validMeta?.createdAt);
      const gmUsageSig = usageSig(cm?.usage || validMeta?.usage);
      const matchGmSig = (st) => {
        if (!gmUsageSig || !st || typeof st !== 'object' || isCpStepFn(st)) return false;
        const meta = st.metadata || st;
        const mu = meta.modelUsage || st.modelUsage || st.usage || null;
        const m = (mu && (mu.model || mu.modelId)) || meta.generatorModel || st.model || '';
        return !isShadowStepModel(m) && usageSig(mu) === gmUsageSig;
      };
      const resolveUniqueGmStep = () => {
        if (!gmUsageSig) return -1;
        let hit = -1;
        for (let sIdx = 0; sIdx < steps.length; sIdx++) {
          if (matchGmSig(steps[sIdx])) {
            if (hit >= 0) return -1;
            hit = stepBaseOffset + sIdx;
          }
        }
        return hit;
      };
      const metaMaxStep = rawMetaStep >= 0 ? rawMetaStep : resolveUniqueGmStep();
      const gmMatchesPostStep = Boolean(gmUsageSig && lastCheckpointStepIdx >= 0 && !steps.slice(0, lastCheckpointStepIdx).some(matchGmSig) && steps.slice(lastCheckpointStepIdx + 1).some(matchGmSig));
      const metaInvalidatedByCheckpoint = lastCheckpointStepIdx >= 0 && (
        !validMeta || (metaMaxStep >= 0 ? metaMaxStep <= lastCheckpointGlobalIdx : ((metaTimeMs > 0 && cpTimeMs > 0) ? metaTimeMs <= cpTimeMs : !gmMatchesPostStep))
      );

      let lastIsoInlineUsageIdx = -1, isoPlannerCount = 0;
      for (let sIdx = Math.max(0, lastCheckpointStepIdx + 1); sIdx < steps.length; sIdx++) {
        const st = steps[sIdx];
        if (isCpStepFn(st)) continue;
        const meta = st?.metadata || st, mu = meta?.modelUsage || st?.modelUsage || st?.usage || null;
        const m = (mu && (mu.model || mu.modelId)) || meta?.generatorModel || st?.model || '';
        if (usageSig(mu) && !isShadowStepModel(m)) { lastIsoInlineUsageIdx = sIdx; isoPlannerCount += 1; continue; }
        const sType = String(st?.type || st?.role || (st?.plannerResponse ? 'PLANNER_RESPONSE' : '')).toUpperCase();
        if (sType.includes('PLANNER') || sType.includes('MODEL') || sType.includes('ASSISTANT') || Boolean(st?.plannerResponse)) isoPlannerCount += 1;
      }
      let laterUsageStepIdx = -1;
      if (!metaInvalidatedByCheckpoint && metaMaxStep >= 0) {
        const metaMaxLocal = metaMaxStep - stepBaseOffset;
        const startLocal = Math.max(0, metaMaxLocal + 1);
        for (let sIdx = startLocal; sIdx < steps.length; sIdx++) {
          const st = steps[sIdx];
          if (isCpStepFn(st)) continue;
          const meta = st?.metadata || st, mu = meta?.modelUsage || st?.modelUsage || st?.usage || null;
          const m = (mu && (mu.model || mu.modelId)) || meta?.generatorModel || st?.model || '';
          if (usageSig(mu) && !isShadowStepModel(m)) { laterUsageStepIdx = sIdx; break; }
        }
        if (laterUsageStepIdx < 0 && metaMaxLocal >= 0 && metaMaxLocal < steps.length - 1 && matchGmSig(steps[metaMaxLocal]) && steps.slice(metaMaxLocal + 1).some((s) => !isCpStepFn(s) && Boolean(extractStepEstimateTextUnified(s)))) {
          laterUsageStepIdx = metaMaxLocal;
        }
      } else if (!metaInvalidatedByCheckpoint && rawMetaStep < 0 && metaMaxStep < 0 && lastIsoInlineUsageIdx >= 0) {
        laterUsageStepIdx = lastIsoInlineUsageIdx;
      }
      const sliceStartIdx = metaInvalidatedByCheckpoint ? lastCheckpointStepIdx : laterUsageStepIdx;

      let usedTokens = 0, cacheHitRate = null, output = 0, tokPerSec = null;
      let effectiveDur = dur, effectiveTtft = ttft;
      let compressionDetected = false, compressionBefore = 0, compressionAfter = 0, cacheDropDetected = false;

      if (sliceStartIdx >= 0) {
        const uPrior = cm?.usage || validMeta?.usage || {};
        const priorTotal = (Math.max(0, parseInt(uPrior.inputTokens ?? uPrior.promptTokens ?? '0', 10) || 0) + Math.max(0, parseInt(uPrior.cacheReadTokens ?? uPrior.cachedTokens ?? '0', 10) || 0) + Math.max(0, parseInt(uPrior.cacheCreationTokens ?? '0', 10) || 0) + extractIsoOutTok(uPrior)) || Math.max(0, parseInt(uPrior.totalTokens ?? '0', 10) || 0);
        const postSlice = steps.slice(sliceStartIdx);
        let baseUsed = 0, baseIn = 0, baseCached = 0, baseCreate = 0, baseOut = 0, deltaTok = 0;
        effectiveDur = null; effectiveTtft = null; tokPerSec = null;

        for (let idx = 0; idx < postSlice.length; idx++) {
          const st = postSlice[idx];
          if (!st || typeof st !== 'object') continue;
          const meta = st.metadata || st;
          const isAnyCp = (idx === 0 && metaInvalidatedByCheckpoint) || isCpStepFn(st);
          const isCp = (idx === 0 && metaInvalidatedByCheckpoint) || isCompletedCpStepFn(st);
          if (isAnyCp && !isCp) continue;
          // 真实 Language Server 的 CHECKPOINT.metadata.modelUsage 记录的是摘要器读取旧历史的账单，绝不能混作压缩后占用
          const mu = isCp
            ? (st.checkpoint?.modelUsage || st.checkpoint?.usage || meta.checkpoint?.modelUsage || meta.checkpoint?.usage || null)
            : (meta.modelUsage || st.modelUsage || st.usage || null);
          const stepModel = isCp
            ? ((mu && (mu.model || mu.modelId)) || '')
            : ((mu && (mu.model || mu.modelId)) || meta.generatorModel || st.model || '');
          const hasFields = Boolean(mu && typeof mu === 'object' && (
            mu.inputTokens !== undefined || mu.promptTokens !== undefined || mu.cacheReadTokens !== undefined || mu.cachedTokens !== undefined ||
            mu.cacheCreationTokens !== undefined || mu.outputTokens !== undefined || mu.completionTokens !== undefined ||
            mu.thinkingOutputTokens !== undefined || mu.responseOutputTokens !== undefined || mu.totalTokens !== undefined
          ));
          if (isCp) { tokPerSec = null; effectiveDur = null; effectiveTtft = null; }
          let adoptedMu = false;
          if (hasFields && !isShadowStepModel(stepModel)) {
            let inTok = Math.max(0, parseInt(mu.inputTokens ?? mu.promptTokens ?? '0', 10) || 0);
            const cRead = Math.max(0, parseInt(mu.cacheReadTokens ?? mu.cachedTokens ?? '0', 10) || 0);
            const cCreate = Math.max(0, parseInt(mu.cacheCreationTokens ?? '0', 10) || 0);
            const outTok = extractIsoOutTok(mu);
            let tot = inTok + cRead + cCreate + outTok;
            if (tot === 0 && mu.totalTokens !== undefined) {
              const totFallback = Math.max(0, parseInt(mu.totalTokens || '0', 10) || 0);
              if (totFallback > 0) { inTok = totFallback; tot = totFallback; }
            }
            if (tot > 0 && !(isCp && priorTotal > 0 && tot >= priorTotal)) {
              baseIn = inTok; baseCached = cRead; baseCreate = cCreate; baseOut = outTok; baseUsed = tot; deltaTok = 0; adoptedMu = true;
              if (!isCp) { tokPerSec = null; effectiveDur = null; effectiveTtft = null; }
              if (!isCp && outTok >= 30) {
                const stStream = parseRpcDurationSec(meta.streamingDuration ?? st.streamingDuration ?? mu.streamingDuration);
                const stTtft = parseRpcDurationSec(meta.timeToFirstToken ?? st.timeToFirstToken ?? mu.timeToFirstToken);
                const tS = parseIsoOrTsMs(meta.createdAt || meta.created_at || meta.startedAt || st.createdAt || st.created_at);
                const tE = parseIsoOrTsMs(meta.finishedGeneratingAt || meta.completedAt || meta.updatedAt || st.finishedGeneratingAt || st.completedAt || st.updatedAt);
                const wallD = (tS > 0 && tE > tS) ? (tE - tS) / 1000 : 0;
                const totD = (stTtft != null && stStream != null) ? (stTtft + stStream) : (wallD > 0 ? wallD : (stStream || 0));
                const denom = (stStream != null && stStream >= 1.0) ? stStream : (stStream == null && totD >= 1.0 ? totD : 0);
                if (denom >= 1.0 && denom < 600) {
                  tokPerSec = Number((outTok / denom).toFixed(1));
                  effectiveDur = Number((totD || denom).toFixed(2));
                  effectiveTtft = stTtft != null && stTtft > 0 ? Number(stTtft.toFixed(2)) : null;
                }
              }
            }
          }
          if (adoptedMu) continue;
          if (isCp) {
            const summaryTok = estimateQuickTok(extractStepEstimateTextUnified(st));
            baseCached = 12500; baseIn = summaryTok; baseCreate = 0; baseOut = 0; baseUsed = 12500 + summaryTok; deltaTok = 0;
            continue;
          }
          if (isShadowStepModel(stepModel) && hasFields) continue;
          const stepType = String(st.type || st.role || (st.plannerResponse ? 'PLANNER_RESPONSE' : '')).toUpperCase();
          const isPlanner = stepType.includes('PLANNER') || stepType.includes('MODEL') || stepType.includes('ASSISTANT') || Boolean(st.plannerResponse);
          if (isPlanner) { tokPerSec = null; effectiveDur = null; effectiveTtft = null; }
          const estText = extractStepEstimateTextUnified(st);
          if (estText) {
            const stepTok = estimateQuickTok(estText);
            deltaTok += stepTok;
            if (isPlanner) {
              const tS = parseIsoOrTsMs(meta.createdAt || meta.created_at || meta.startedAt || st.createdAt || st.created_at);
              const tE = parseIsoOrTsMs(meta.finishedGeneratingAt || meta.completedAt || meta.updatedAt || st.finishedGeneratingAt || st.completedAt || st.updatedAt);
              const durSec = (tS > 0 && tE > tS) ? (tE - tS) / 1000 : 0;
              if (stepTok > 5 && durSec >= 0.2 && durSec < 600) {
                tokPerSec = Number((stepTok / durSec).toFixed(1));
                effectiveDur = Number(durSec.toFixed(2));
              }
            }
          }
        }
        usedTokens = baseUsed + deltaTok;
        output = baseOut;
        const baseTotIn = baseIn + baseCached + baseCreate;
        cacheHitRate = baseTotIn > 0 ? Number(((baseCached / baseTotIn) * 100).toFixed(1)) : (metaInvalidatedByCheckpoint ? 100 : null);
        compressionDetected = metaInvalidatedByCheckpoint;
        compressionBefore = metaInvalidatedByCheckpoint && priorTotal > usedTokens ? priorTotal : 0;
        compressionAfter = metaInvalidatedByCheckpoint ? usedTokens : 0;
        cacheDropDetected = !metaInvalidatedByCheckpoint && baseTotIn >= 150000 && cacheHitRate != null && cacheHitRate < 25 && (baseIn + baseCreate) >= 240000;
      } else {
        const u = cm?.usage || validMeta?.usage || {};
        let input = Math.max(0, parseInt(u.inputTokens ?? u.promptTokens ?? '0', 10) || 0);
        const cached = Math.max(0, parseInt(u.cacheReadTokens ?? u.cachedTokens ?? '0', 10) || 0);
        const cacheCreate = Math.max(0, parseInt(u.cacheCreationTokens ?? '0', 10) || 0);
        output = extractIsoOutTok(u);
        let sumTok = input + cached + cacheCreate + output;
        if (sumTok === 0 && u.totalTokens !== undefined) {
          const totFb = Math.max(0, parseInt(u.totalTokens || '0', 10) || 0);
          if (totFb > 0) { input = totFb; sumTok = totFb; }
        }
        usedTokens = sumTok || Math.max(0, parseInt(ctxMeta.estimatedTokensUsed || '0', 10) || 0) || 0;
        const totalIn = input + cached + cacheCreate;
        cacheHitRate = totalIn > 0
          ? Number(((cached / totalIn) * 100).toFixed(1))
          : null;
        const unprovenIsoSpeed = rawMetaStep < 0 && metaMaxStep < 0 && (lastCheckpointStepIdx >= 0 || isoPlannerCount > 1);
        if (unprovenIsoSpeed) {
          tokPerSec = null; effectiveDur = null; effectiveTtft = null;
        } else {
          const speedDenom = (streaming != null && streaming >= 1.0) ? streaming : (streaming == null && dur != null && dur >= 1.0 ? dur : null);
          tokPerSec = (output >= 30 && speedDenom && speedDenom < 600) ? Number((output / speedDenom).toFixed(1)) : null;
        }
        const hadPriorHighCache = validMetaIdx > 0 && genList.slice(0, validMetaIdx).some((r) => {
          const ru = r?.chatModel?.usage || r?.usage || {};
          return Number(ru.cacheReadTokens ?? ru.cachedTokens ?? 0) >= 50000;
        });
        cacheDropDetected = Boolean(
          totalIn >= 150000 && cacheHitRate != null && cacheHitRate < 25 && (hadPriorHighCache || (input + cacheCreate) >= 240000)
        );
      }

      const isoAuth = resolveAuthoritativeContextMetrics(reqConvId, {
        fallbackModel: isolatedModel,
        isolatedMetrics: {
          conversationId: reqConvId, usedTokens, runtimeBudget: observedRuntimeBudget, cacheHitRate,
          tokPerSec, lastDurationSec: effectiveDur, ttftSec: effectiveTtft, outputTokens: output,
          modelId: isolatedModelId, modelDisplayName: isolatedModel, compressionDetected,
          compressionBefore, compressionAfter, cacheDropDetected,
          stepCount: Math.max(expected, steps.length), updatedAtMs: Date.now()
        }
      });
      const isoCanonical = buildCanonicalContextPanelPayload(isoAuth, { fallbackBadge: '独立视图', fallbackModel: isolatedModel });
      const usagePercent = isoCanonical.contextPanel.usagePercent;
      const isolatedContextBadge = isoCanonical.contextBadge || '独立视图';
      const isolatedPulseText = isoCanonical.pulseText;

      const skipMessages = opts?.skipMessages === true;
      const messages = skipMessages ? [] : extractMessagesFromTrajectorySteps(steps, 20);
      const trajId = String(trajectory?.trajectoryId || '').trim();
      const trajInteractions = extractInteractionsFromTrajectorySteps(steps, {
        cascadeId: reqConvId,
        trajectoryId: trajId,
        stepOffset: stepBaseOffset
      });
      const lastStep = steps.length ? steps[steps.length - 1] : null;
      const trajStatusStr = String(trajectory?.status || opts?.knownStatus || cascadeSummaryMap.get(reqConvId)?.status || '').trim();
      const isTrajTerminalIdle = /IDLE|CANCELED|CANCELLED|COMPLETED|DONE/i.test(trajStatusStr);
      const hasWaitingStep = Boolean(trajInteractions.hasWaitingStep);
      const busy = hasWaitingStep
        ? false
        : (isTrajTerminalIdle
          ? false
          : (/RUNNING|IN_PROGRESS|ACTIVE|EXECUTING/i.test(trajStatusStr) ||
            /RUNNING|PENDING|GENERATING/i.test(String(lastStep?.status || ''))));

      let lastAssistantText = '';
      if (messages.length) {
        for (let i = messages.length - 1; i >= 0; i--) {
          if (messages[i].role === 'assistant' && messages[i].text) {
            lastAssistantText = messages[i].text;
            break;
          }
        }
      } else if (skipMessages) {
        for (let i = steps.length - 1; i >= 0; i--) {
          const pr = steps[i]?.plannerResponse;
          const raw = pr ? String(pr.modifiedResponse ?? pr.response ?? '').trim() : '';
          if (raw) {
            lastAssistantText = raw;
            break;
          }
        }
      }
      const suggestions = !busy
        ? computeNextStepCandidatesFromText(reqConvId, lastAssistantText, usagePercent || 0, Math.max(expected, steps.length)).candidates
        : [];
      const cloned = cloneSidebarWithActiveConversation(baseSnap.conversations, baseSnap.projectGroups, reqConvId);
      const matchedConv = cloned.conversations.find((c) => c.id === reqConvId);
      const matchedGroup = (cloned.projectGroups || []).find((g) => (g.conversations || []).some((c) => c.id === reqConvId)) || null;
      const rawTrajPid = String(trajectory?.trajectoryMetadata?.projectId || '').trim();
      const cleanTrajPid = isSyntheticSidebarProjectId(rawTrajPid) ? '' : rawTrajPid;
      const cleanConvPid = isSyntheticSidebarProjectId(matchedConv?.projectId) ? '' : String(matchedConv?.projectId || '').trim();
      const cleanGrpPid = isSyntheticSidebarProjectId(matchedGroup?.id) ? '' : String(matchedGroup?.id || '').trim();
      const targetProjectId = cleanTrajPid || cleanConvPid || cleanGrpPid || '';
      const isStandaloneTarget = !targetProjectId || targetProjectId === 'outside-of-project' || targetProjectId === 'standalone';
      const matchedBaseProj = (!isStandaloneTarget && Array.isArray(baseSnap.projects))
        ? baseSnap.projects.find((p) => p && p.id === targetProjectId)
        : null;
      const targetProjectName = isStandaloneTarget
        ? ''
        : String(
            (matchedBaseProj?.name && !isSyntheticSidebarProjectName(matchedBaseProj.name) ? matchedBaseProj.name : '')
            || (cleanConvPid === targetProjectId && !isSyntheticSidebarProjectName(matchedConv?.projectName) ? matchedConv.projectName : '')
            || (cleanGrpPid === targetProjectId && !isSyntheticSidebarProjectName(matchedGroup?.name) ? matchedGroup.name : '')
            || ''
          ).trim();
      const isolatedWorkspaceUris = [];
      for (const ws of (Array.isArray(trajectory?.workspaces) ? trajectory.workspaces : [])) {
        if (ws?.workspaceFolderAbsoluteUri) isolatedWorkspaceUris.push(String(ws.workspaceFolderAbsoluteUri));
        if (ws?.gitRootAbsoluteUri) isolatedWorkspaceUris.push(String(ws.gitRootAbsoluteUri));
      }
      const tMeta = trajectory?.trajectoryMetadata || {};
      for (const ws of (Array.isArray(tMeta.workspaces) ? tMeta.workspaces : [])) {
        if (ws?.workspaceFolderAbsoluteUri) isolatedWorkspaceUris.push(String(ws.workspaceFolderAbsoluteUri));
        if (ws?.gitRootAbsoluteUri) isolatedWorkspaceUris.push(String(ws.gitRootAbsoluteUri));
      }
      for (const u of (Array.isArray(tMeta.workspaceUris) ? tMeta.workspaceUris : [])) {
        if (u) isolatedWorkspaceUris.push(String(u));
      }
      const title = matchedConv?.title || cascadeSummaryMap.get(reqConvId)?.title || String(opts?.knownTitle || trajectory?.summary || '').trim() || `会话 ${reqConvId.slice(0, 8)}`;
      const cacheEntry = {
        sig: effSig,
        at: Date.now(),
        title,
        busy,
        isolatedModel,
        isolatedModelId,
        isolatedTrajectoryModel,
        isolatedContextBadge,
        isolatedPulseText,
        contextPanel: isoCanonical.contextPanel,
        pendingApprovals: trajInteractions.pendingApprovals,
        pendingPrompts: trajInteractions.pendingPrompts,
        hasWaitingStep,
        suggestions,
        messages,
        isolatedWorkspaceUris,
        targetProjectId,
        targetProjectName,
        isError: false
      };
      if (effSig) {
        touchIsolatedSnapCache(reqConvId, cacheEntry);
      }
      return materializeIsolatedFromCached(baseSnap, reqConvId, cacheEntry);
    } catch (err) {
      const cloned = cloneSidebarWithActiveConversation(baseSnap.conversations, baseSnap.projectGroups, reqConvId);
      const matchedConv = cloned.conversations.find((c) => c.id === reqConvId);
      const matchedGroup = (cloned.projectGroups || []).find((g) => (g.conversations || []).some((c) => c.id === reqConvId)) || null;
      const summaryPid = cleanSidebarPid(cascadeSummaryMap.get(reqConvId)?.projectId);
      const convAuthPid = cleanSidebarPid(matchedConv?.authoritativeProjectId);
      const cleanConvPid = cleanSidebarPid(matchedConv?.projectId);
      const cleanGrpPid = cleanSidebarPid(matchedGroup?.id);
      const targetProjectId = convAuthPid || summaryPid || cleanConvPid || cleanGrpPid || '';
      const isStandaloneTarget = !targetProjectId || targetProjectId === 'outside-of-project' || targetProjectId === 'standalone';
      const matchedBaseProj = (!isStandaloneTarget && Array.isArray(baseSnap.projects))
        ? baseSnap.projects.find((p) => p && p.id === targetProjectId)
        : null;
      const targetProjectName = isStandaloneTarget
        ? ''
        : String(
            (matchedBaseProj?.name && !isSyntheticSidebarProjectName(matchedBaseProj.name) ? matchedBaseProj.name : '')
            || (cleanConvPid === targetProjectId && !isSyntheticSidebarProjectName(matchedConv?.projectName) ? matchedConv.projectName : '')
            || (cleanGrpPid === targetProjectId && !isSyntheticSidebarProjectName(matchedGroup?.name) ? matchedGroup.name : '')
            || ''
          ).trim();
      const title = matchedConv?.title || cascadeSummaryMap.get(reqConvId)?.title || `会话 ${reqConvId.slice(0, 8)}`;
      const errSameAsDesktop = Boolean(reqConvId && reqConvId === (baseSnap.sessionId || ''));
      const errConvModelSnap = errSameAsDesktop
        ? null
        : resolveConversationModelSnapshot(reqConvId, getModelSelectorContext());
      return {
        ...baseSnap,
        ...(errConvModelSnap ? {
          model: errConvModelSnap.model || baseSnap.model || '',
          modelOptions: errConvModelSnap.modelOptions || baseSnap.modelOptions,
          orchestratorConfig: errConvModelSnap.orchestratorConfig || undefined
        } : {}),
        sessionId: reqConvId,
        activeConversationId: reqConvId,
        desktopSessionId: baseSnap.sessionId || '',
        isolated: true,
        isolatedError: true,
        historySource: 'isolated_error',
        isNewConversation: false,
        currentProjectId: targetProjectId,
        currentProjectName: targetProjectName,
        currentProjectPath: '',
        currentWorkspacePaths: undefined,
        title,
        busy: false,
        busySignal: '',
        strongDomBusy: false,
        pendingApprovals: (reqConvId && reqConvId === (baseSnap.sessionId || '')) ? (baseSnap.pendingApprovals || []) : [],
        pendingPrompts: (reqConvId && reqConvId === (baseSnap.sessionId || '')) ? (baseSnap.pendingPrompts || []) : [],
        queuedMessages: (reqConvId && reqConvId === (baseSnap.sessionId || '')) ? (baseSnap.queuedMessages || []) : [],
        suggestions: [],
        messages: [],
        contextBadge: '读取失败',
        pulseText: '',
        contextPanel: null,
        conversations: cloned.conversations,
        projectGroups: cloned.projectGroups,
        isolationWarning: err?.message || '无法独立读取该会话'
      };
    }
    })();

    if (!opts?.bypassCache && inflightKey) {
      isolatedSnapInflight.set(inflightKey, workPromise);
      try {
        return await workPromise;
      } finally {
        if (isolatedSnapInflight.get(inflightKey) === workPromise) {
          isolatedSnapInflight.delete(inflightKey);
        }
      }
    }
    return await workPromise;
  }

  async function getMobileSnapshotAsync(opts = {}) {
    const desktopSessionId = getSessionIdFromLocation() || '';
    const reqConvId = String(opts?.conversationId || '').trim();
    const isIsolatedReq = Boolean(reqConvId && reqConvId !== desktopSessionId && reqConvId !== '__new__');
    const baseSnap = getMobileSnapshot({ lightForIsolated: isIsolatedReq });
    if (!reqConvId || reqConvId === (baseSnap.sessionId || '') || reqConvId === '__new__') {
      return {
        ...baseSnap,
        activeConversationId: baseSnap.sessionId || '',
        desktopSessionId: baseSnap.sessionId || '',
        isolated: false
      };
    }
    return await fetchIsolatedConversationSnapshot(baseSnap, reqConvId, opts);
  }

  async function waitForComposerReadyAfterSwitch(targetId, maxMs = 240) {
    const cid = String(targetId || '').trim();
    const start = Date.now();
    const minNewWaitMs = cid ? 0 : 40;
    while ((Date.now() - start) <= maxMs) {
      const st = typeof readDesktopAppNavigationState === 'function' ? readDesktopAppNavigationState() : null;
      let routeMatched = false;
      if (!cid) {
        const elapsedOk = (Date.now() - start) >= minNewWaitMs;
        routeMatched = elapsedOk && (!st || (!st.isConvoLoading && !st.inputCascadeId));
      } else if (st && (st.hasInputProps || st.hasRouter)) {
        const inputOk = st.hasInputProps && st.inputCascadeId === cid && !st.isConvoLoading;
        const routerOk = !st.hasInputProps && st.hasRouter && st.routerReady && st.matchedCascadeId === cid;
        routeMatched = Boolean(inputOk || routerOk);
      } else {
        routeMatched = Boolean(st?.activeDomRowId === cid || String(location?.pathname || '').includes(cid));
      }
      const hasEd = Boolean(getComposerEditor() || st?.hasComposer);
      if (routeMatched && hasEd) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  }

  async function switchToConversationInternal(rawTargetId, opts = {}) {
    const targetId = String(rawTargetId || '').trim();
    if (!targetId) return { ok: false, error: '缺少会话 ID' };
    const settleWait = (id) => opts.fastSwitch
      ? waitForComposerReadyAfterSwitch(id, Number(opts.maxWaitMs) || 180)
      : new Promise((r) => setTimeout(r, 180));
    if (targetId === 'new') {
      const newBtn = document.querySelector('a[data-testid="new-conversation-button"], [data-testid="new-conversation-button"] a, [data-testid="new-conversation-button"]');
      if (!newBtn) return { ok: false, error: '未找到新建对话按钮' };
      newBtn.click();
      await settleWait('');
      return { ok: true, id: 'new' };
    }
    let row = findSidebarRowById(targetId);
    let link = row?.querySelector('a[href]') || document.querySelector(`a[href*="/c/${escapeCssIdent(targetId)}"]`);
    let clickTarget = link || row;
    if (!clickTarget && !opts.avoidExpandNative) {
      const props = findSidebarFiberProps();
      const rowItem = props?.items?.find((x) => x && x.type === 'row' && (x.cascadeId === targetId || x.id === targetId));
      if (rowItem?.groupId) {
        const hdrItem = props.items.find((x) => x && x.type === 'header' && (x.id === `header-${rowItem.groupId}` || x.id === rowItem.groupId));
        if (hdrItem?.isCollapsed) {
          const domHdr = Array.from(document.querySelectorAll('[data-testid="project-header"]'))
            .find((el) => (el.textContent || '').replace(/\s+/g, ' ').trim() === String(hdrItem.label || '').trim());
          if (domHdr) domHdr.click();
          else if (typeof props.onToggleCollapseSection === 'function') props.onToggleCollapseSection(hdrItem.collapseId || hdrItem.id);
          await new Promise((r) => setTimeout(r, 140));
          row = findSidebarRowById(targetId);
          link = row?.querySelector('a[href]') || document.querySelector(`a[href*="/c/${escapeCssIdent(targetId)}"]`);
          clickTarget = link || row;
        }
      }
    }
    if (clickTarget) {
      clickTarget.click();
      await settleWait(targetId);
      return { ok: true, id: targetId, pathname: location.pathname };
    }
    if (typeof window.history?.pushState === 'function') {
      window.history.pushState(null, '', `/c/${encodeURIComponent(targetId)}`);
      if (typeof PopStateEvent === 'function') {
        window.dispatchEvent(new PopStateEvent('popstate'));
      } else {
        window.dispatchEvent(new Event('popstate'));
      }
      await settleWait(targetId);
      return { ok: true, id: targetId, pathname: location.pathname, method: 'history' };
    }
    return { ok: false, error: '未在侧边栏找到该会话' };
  }

  function findComposerAttachmentRemoveButtons() {
    const composerEl = document.querySelector('.surface-composer');
    if (!composerEl) return [];
    const composerScope = composerEl.parentElement || composerEl;
    const isSuiteOverlayNode = (el) => Boolean(el?.closest?.(`#${QUICK_BAR_ID}, #${CHAT_NAV_ID}, #${METER_HOST_ID}, [data-agy-hans-ui], [data-agy-context-capsule]`));
    return Array.from(composerScope.querySelectorAll('button')).filter((btn) => {
      if (isSuiteOverlayNode(btn)) return false;
      const meta = `${btn.getAttribute?.('aria-label') || ''} ${btn.getAttribute?.('title') || ''} ${btn.textContent || ''}`.trim();
      const isRemoveBtn = /^(?:×|✕|x)$/i.test(meta) || /remove|delete|close|clear|移除|删除|取消附件/i.test(meta);
      if (!isRemoveBtn) return false;
      const container = btn.parentElement;
      if (!container) return false;
      return Boolean(container.querySelector('img') || /\.(?:png|jpe?g|webp|gif|pdf|txt|md|json|csv|zip|docx?|xlsx?|js|ts|py)/i.test(container.textContent || '') || container.getAttribute?.('data-testid')?.match(/attach|file|image|media/i));
    });
  }

  async function executeMobileActionCore(action, payload) {
    if (action === 'send') {
      const text = String(payload?.text || '').trim();
      const pendingUploads = Array.isArray(payload?.pendingUploads) ? payload.pendingUploads : [];
      if (!text && !pendingUploads.length) return { ok: false, confirmedNotExecuted: true, error: '发送内容不能为空' };
      const beforeRemoveBtns = pendingUploads.length > 0 ? new Set(findComposerAttachmentRemoveButtons()) : null;
      let injectedCount = 0;
      const rollbackNewlyInjected = () => {
        if (!beforeRemoveBtns || injectedCount <= 0) return;
        const newlyAdded = findComposerAttachmentRemoveButtons().filter((b) => !beforeRemoveBtns.has(b));
        for (let i = newlyAdded.length - 1; i >= 0; i -= 1) {
          try { newlyAdded[i].click(); } catch {}
        }
      };
      try {
        if (pendingUploads.length > 0) {
          for (const att of pendingUploads) {
            const upRes = await injectUploadedFileToDesktopComposer(att?.name, att?.mimeType, att?.base64);
            if (!upRes?.ok) {
              rollbackNewlyInjected();
              return { ok: false, confirmedNotExecuted: true, error: upRes?.error || '附件未能成功附带到电脑端输入框，本次发送已取消且原有内容不受影响，请重试' };
            }
            injectedCount += 1;
          }
          await new Promise((r) => setTimeout(r, 60));
        }
        if (text) {
          const filled = await fillComposerText(text);
          if (!filled) {
            rollbackNewlyInjected();
            return { ok: false, confirmedNotExecuted: true, error: '电脑端输入框暂未就绪，已输入的内容未丢失，请稍后再试' };
          }
        }
        let submitRes = await submitCurrentComposer({
          allowEnterFallback: pendingUploads.length === 0,
          allowEnterOnDisabled: true,
          checkBusyOnEnter: false
        });
        if (!submitRes?.ok && pendingUploads.length > 0 && (submitRes?.reason === 'send_disabled' || submitRes?.reason === 'no_send_button')) {
          await new Promise((r) => setTimeout(r, 40));
          submitRes = await submitCurrentComposer({ allowEnterOnDisabled: true, checkBusyOnEnter: false });
        }
        if (!submitRes?.ok) {
          rollbackNewlyInjected();
          return {
            ...submitRes,
            ok: false,
            ...(submitRes?.confirmedNotExecuted === true ? { confirmedNotExecuted: true } : {})
          };
        }
        return submitRes;
      } catch (err) {
        rollbackNewlyInjected();
        throw err;
      }
    }

    if (action === 'fill') {
      const ok = await fillComposerText(String(payload?.text || ''));
      return { ok };
    }

    if (action === 'stop') {
      const cancelBtn =
        document.querySelector('.surface-composer [data-testid="input-cancel-button"]') ||
        document.querySelector('[data-testid="input-cancel-button"]');
      if (!cancelBtn || cancelBtn.disabled) return { ok: false, error: '当前未在执行中' };
      cancelBtn.click();
      return { ok: true };
    }

    if (action === 'revert-message' || action === 'edit-sent-message') {
      const curLocCid = getSessionIdFromLocation() || '';
      const reqConvId = String(payload?.conversationId || curLocCid || '').trim();
      if (!curLocCid || !reqConvId || reqConvId === '__new__' || reqConvId === 'new') {
        return { ok: false, reverted: false, error: '桌面端当前会话未就绪，已取消撤回操作' };
      }
      if (curLocCid !== reqConvId) {
        return { ok: false, reverted: false, error: '桌面端当前未定位到目标会话，已取消操作' };
      }
      const rawStepIdx = payload?.stepIndex;
      const stepIndex = (typeof rawStepIdx === 'number' && Number.isInteger(rawStepIdx) && rawStepIdx >= 0)
        ? rawStepIdx
        : (typeof rawStepIdx === 'string' && /^\d+$/.test(rawStepIdx.trim()) ? Number(rawStepIdx.trim()) : -1);
      if (!Number.isInteger(stepIndex) || stepIndex < 0) {
        return { ok: false, reverted: false, error: '消息缺少有效步骤索引，无法撤回' };
      }
      const stopBeforeRevert = payload?.stopBeforeRevert === true;
      if (isAssistantBusy()) {
        if (!stopBeforeRevert) {
          return { ok: false, reverted: false, error: '智能体正在生成中，请等当前回复结束后再操作' };
        }
        const cancelBtn =
          document.querySelector?.('.surface-composer [data-testid="input-cancel-button"]') ||
          document.querySelector?.('[data-testid="input-cancel-button"]');
        if (cancelBtn && !cancelBtn.disabled) {
          try { cancelBtn.click(); } catch {}
        }
        const maxStopWait = Number(payload?._testStopWaitMs) > 0 ? Number(payload._testStopWaitMs) : 2800;
        const pollStepMs = Number(payload?._testStopWaitMs) > 0 ? 15 : 60;
        const stopDeadline = Date.now() + maxStopWait;
        while (isAssistantBusy() && Date.now() < stopDeadline) {
          await new Promise((r) => setTimeout(r, pollStepMs));
        }
        if (isAssistantBusy()) {
          return {
            ok: false,
            reverted: false,
            stopFailed: true,
            error: '尝试停止当前生成超时，请手动停止后再撤回'
          };
        }
        await new Promise((r) => setTimeout(r, Number(payload?._testStopWaitMs) > 0 ? 10 : 120));
      }
      const nextText = action === 'edit-sent-message' ? String(payload?.text || '').trim() : '';
      if (action === 'edit-sent-message' && !nextText) {
        return { ok: false, reverted: false, error: '编辑后的消息内容不能为空' };
      }
      const conversationOnly = payload?.conversationOnly !== false;
      if (!conversationOnly && payload?.confirmFileRollback !== true) {
        return { ok: false, reverted: false, error: '回滚本地代码改动需要明确二次确认' };
      }
      let stepHandler = findStepHandlerFromPage();
      if (!stepHandler && payload?._isBackgroundSwitch) {
        const deadline = Date.now() + 600;
        while (!stepHandler && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 40));
          stepHandler = findStepHandlerFromPage();
        }
      }
      if (!stepHandler || typeof stepHandler.revertToIndex !== 'function') {
        return { ok: false, reverted: false, error: '当前对话界面暂不支持撤回操作' };
      }
      if (stepHandler.isViewOnlyMode?.()) {
        return { ok: false, reverted: false, error: '只读预览模式不支持撤回或编辑重发' };
      }
      // Antigravity 官方 GTb 语义：revertToIndex(cid, E) 保留 0..E、删除 E+1..；撤回消息 stepIndex 本身需传 stepIndex - 1（含 stepIndex=0 -> -1）
      const revertTargetIdx = stepIndex - 1;
      try {
        await stepHandler.revertToIndex(reqConvId, revertTargetIdx, { conversationOnly });
      } catch (err) {
        const rawErrMsg = String(err?.message || '').trim();
        const isStepOutOfBounds = /step[_\s-]?index\s+out\s+of\s+bounds/i.test(rawErrMsg);
        if (isStepOutOfBounds) {
          return {
            ok: false,
            reverted: false,
            errorCode: 'step_index_out_of_bounds',
            softRecallEligible: Boolean(conversationOnly),
            rawError: rawErrMsg,
            error: conversationOnly
              ? '该消息在助手回复前已中断，Antigravity 底层暂不支持删除末尾无回复步骤'
              : '该消息在助手回复前已中断，Antigravity 底层不支持对该末尾步骤执行文件回滚（原对话与本地代码均未受影响）'
          };
        }
        return {
          ok: false,
          reverted: false,
          error: rawErrMsg || '未能撤回该条消息，原对话记录和本地代码均未受影响'
        };
      }
      await new Promise((r) => setTimeout(r, 120));
      if (action === 'revert-message') {
        return { ok: true, reverted: true, conversationId: reqConvId, stepIndex, revertedToIndex: revertTargetIdx, conversationOnly };
      }
      try {
        const filled = await fillComposerText(nextText, { preserveNewlines: true });
        if (!filled) {
          return {
            ok: false,
            reverted: true,
            resendFailed: true,
            conversationId: reqConvId,
            stepIndex,
            error: '旧对话已撤回，但未找到可用输入框，请从草稿重试发送'
          };
        }
        const sent = await submitCurrentComposer({ allowEnterFallback: true, checkBusyOnEnter: false });
        if (!sent?.ok) {
          return {
            ok: false,
            reverted: true,
            resendFailed: true,
            conversationId: reqConvId,
            stepIndex,
            error: sent?.error
              ? `旧对话已撤回，但自动重发失败（${sent.error}），请从输入框/草稿重试发送`
              : '旧对话已撤回，但自动重发失败，请从输入框/草稿重试发送'
          };
        }
        return { ok: true, reverted: true, resent: true, conversationId: reqConvId, stepIndex, revertedToIndex: revertTargetIdx, conversationOnly };
      } catch (err) {
        return {
          ok: false,
          reverted: true,
          resendFailed: true,
          conversationId: reqConvId,
          stepIndex,
          error: `旧对话已撤回，但自动重发异常（${String(err?.message || err)}），请从输入框/草稿重试发送`
        };
      }
    }

    if (action === 'toggle-auto-accept') {
      autoAcceptEnabled = !autoAcceptEnabled;
      updateAutoAcceptBtn();
      showQuickToast(autoAcceptEnabled ? '自动确认已开启（仅限安全确认按钮）' : '自动确认已关闭');
      if (autoAcceptEnabled) runAutoAcceptTick();
      return { ok: true, autoAccept: autoAcceptEnabled };
    }

    if (action === 'click-approval') {
      const candidates = findApprovalCandidateButtons();
      if (!candidates.length) return { ok: false, error: '当前没有待审批操作' };
      const reqLabel = String(payload?.label || '').trim();
      const reqIndex = Number.isInteger(payload?.index) ? payload.index : -1;
      let picked = null;
      if (reqLabel) {
        picked = candidates.find((c) => c.label === reqLabel) || null;
      }
      if (!picked && reqIndex >= 0 && reqIndex < candidates.length) {
        picked = candidates[reqIndex];
      }
      if (!picked) return { ok: false, error: '目标审批按钮已消失或已处理' };
      picked.btn.click();
      return { ok: true, label: picked.label, kind: picked.kind };
    }

    if (action === 'respond-prompt') {
      const reqKey = String(payload?.promptKey || payload?.promptId || '').trim();
      const pIdx = Number.isInteger(payload?.promptIndex) ? payload.promptIndex : -1;
      const isTrajPrompt = payload?.promptSource === 'trajectory' || reqKey.startsWith('traj|');
      const reqMatch = (payload?.promptMatch && typeof payload.promptMatch === 'object') ? payload.promptMatch : null;

      const matchPromptTitle = (domTitle, expectedTitle) => {
        const a = normPromptText(domTitle);
        const b = normPromptText(expectedTitle);
        if (!a || !b) return false;
        if (a === b) return true;
        const shorter = a.length <= b.length ? a : b;
        const longer = a.length <= b.length ? b : a;
        return shorter.length >= 6 && longer.includes(shorter) && (shorter.length / longer.length) >= 0.6;
      };

      const matchPromptOptions = (domOptions, expectedLabels) => {
        const expList = Array.isArray(expectedLabels) ? expectedLabels.map(normPromptText).filter(Boolean) : [];
        if (!expList.length) return true;
        const domNorms = (domOptions || []).map((o) => normPromptText(o.label)).filter(Boolean);
        if (domNorms.length < expList.length || domNorms.length > expList.length + 1) return false;
        return expList.every((exp) => domNorms.some((dn) => dn === exp || dn.startsWith(exp)));
      };

      const resolveTargetPromptCard = (cardList) => {
        if (!cardList.length) return null;
        if (isTrajPrompt) {
          const expTitle = String(reqMatch?.title || '').trim();
          const expOpts = Array.isArray(reqMatch?.optionLabels) ? reqMatch.optionLabels : [];
          if (!expTitle && !expOpts.length) return null;
          const candidates = cardList.filter((c) => {
            if (typeof reqMatch?.multiSelect === 'boolean' && Boolean(c.multiSelect) !== Boolean(reqMatch.multiSelect)) {
              return false;
            }
            if (expTitle && !matchPromptTitle(c.title, expTitle)) return false;
            if (expOpts.length && !matchPromptOptions(c.options, expOpts)) return false;
            return true;
          });
          return candidates.length === 1 ? candidates[0] : null;
        }
        if (reqKey) {
          return cardList.find((c) => c.promptKey === reqKey || c.id === reqKey) || null;
        }
        if (pIdx >= 0 && pIdx < cardList.length) {
          return cardList[pIdx];
        }
        return null;
      };

      let cards = findInteractivePromptCards();
      let card = resolveTargetPromptCard(cards);

      if (!card && payload?._isBackgroundSwitch === true) {
        const waitMaxMs = Number(payload?._testWaitMs) >= 0 ? Number(payload._testWaitMs) : 2200;
        const waitStepMs = 60;
        const deadline = Date.now() + waitMaxMs;
        while (!card && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, waitStepMs));
          cards = findInteractivePromptCards();
          card = resolveTargetPromptCard(cards);
        }
      }

      // 若是来自轨迹的后台多题卡片且当前显示的是别的题号，尝试按期望题号对齐并复核标题+选项吻合
      if (!card && isTrajPrompt && cards.length && Number.isInteger(reqMatch?.questionIndex) && Number(reqMatch?.questionCount) > 1) {
        const navRoot = cards.find((c) => c.isTakeoverCard)?.root || null;
        const curProg = navRoot ? readTakeoverProgressText(navRoot) : '';
        const pm = curProg.match(/^(\d+)\/(\d+)$/);
        if (pm) {
          let curIdx = Number(pm[1]) - 1;
          const totalQ = Number(pm[2]);
          const targetQ = reqMatch.questionIndex;
          if (targetQ >= 0 && targetQ < totalQ && curIdx !== targetQ) {
            const stepsMax = Math.min(totalQ, Math.abs(targetQ - curIdx));
            for (let step = 0; step < stepsMax; step++) {
              const btnLabel = targetQ > curIdx ? 'Next question' : 'Previous question';
              const navBtn = Array.from((cards.find((c) => c.isTakeoverCard)?.root || document).querySelectorAll('button')).find((b) => (
                String(b.getAttribute?.('aria-label') || '').trim().toLowerCase() === btnLabel.toLowerCase()
              ));
              if (!navBtn || navBtn.disabled) break;
              navBtn.click();
              await new Promise((r) => setTimeout(r, 60));
              cards = findInteractivePromptCards();
              card = resolveTargetPromptCard(cards);
              if (card) break;
              const nextProg = readTakeoverProgressText((cards.find((c) => c.isTakeoverCard)?.root) || navRoot);
              const pm2 = nextProg.match(/^(\d+)\/(\d+)$/);
              if (!pm2) break;
              curIdx = Number(pm2[1]) - 1;
            }
          }
        }
      }

      if (!cards.length) return { ok: false, error: '当前没有待确认选择框' };
      if (!card) {
        return {
          ok: false,
          error: '该选择卡片可能已在电脑端处理或更新，请刷新页面查看最新状态'
        };
      }

      // 若桌面卡片处于折叠状态，先自动展开并重新获取最新句柄
      const collapseBtn = card.root?.querySelector?.('[data-testid="ask-question-collapse-button"]');
      if (collapseBtn && collapseBtn.getAttribute?.('aria-expanded') === 'false') {
        collapseBtn.click();
        await new Promise((r) => setTimeout(r, 60));
        cards = findInteractivePromptCards();
        const expandedCard = resolveTargetPromptCard(cards);
        if (!expandedCard) return { ok: false, error: '该选择卡片可能已在电脑端处理或更新，请刷新页面查看最新状态' };
        card = expandedCard;
      }

      const resolveTargetActionButton = (targetCard, reqLabel, reqIdx) => {
        const acts = Array.isArray(targetCard?.actions) ? targetCard.actions : [];
        if (reqLabel) {
          const exact = acts.find((a) => a.label === reqLabel);
          if (exact) return exact;
          const normReq = normPromptActionLabel(reqLabel);
          const normMatches = acts.filter((a) => normPromptActionLabel(a.label) === normReq);
          if (normMatches.length === 1) return normMatches[0];
          const isSkipWord = /^(?:skip|跳过)$/i.test(normReq);
          const isContWord = /^(?:submit|continue|提交|继续|confirm|确认)$/i.test(normReq);
          if (isSkipWord) {
            const skipMatches = acts.filter((a) => a.testId === 'interaction-skip-button' || a.isSkip);
            if (skipMatches.length === 1) return skipMatches[0];
          }
          if (isContWord) {
            const contMatches = acts.filter((a) => a.testId === 'interaction-continue-button' || (a.kind === 'primary' && !a.isSkip));
            if (contMatches.length === 1) return contMatches[0];
          }
          return null;
        }
        if (reqIdx >= 0 && reqIdx < acts.length) {
          return acts[reqIdx];
        }
        return null;
      };

      // 在修改任何选项/输入前先原子校验目标操作按钮是否存在，防止失败时留下半成品状态
      const reqActionLabel = String(payload?.actionLabel || '').trim();
      const reqActionIdx = Number.isInteger(payload?.actionIndex) ? payload.actionIndex : -1;
      const targetBtn = resolveTargetActionButton(card, reqActionLabel, reqActionIdx);
      if ((reqActionLabel || reqActionIdx >= 0) && !targetBtn?.el) {
        return { ok: false, error: '目标确认按钮已消失或不可用' };
      }

      const isSkipOrReject = Boolean(targetBtn && (targetBtn.isSkip || targetBtn.kind === 'reject'));
      const beforeProgress = String(card.progressText || readTakeoverProgressText(card.root) || '');
      const progMatch = beforeProgress.match(/^(\d+)\/(\d+)$/);
      const isMultiQuestionNonLast = Boolean(progMatch && Number(progMatch[2]) > 1 && Number(progMatch[1]) < Number(progMatch[2]));

      const desiredIndices = Array.isArray(payload?.selectedIndices)
        ? new Set(payload.selectedIndices.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0))
        : null;
      const desiredLabels = Array.isArray(payload?.selectedLabels)
        ? payload.selectedLabels.map((s) => String(s || '').trim()).filter(Boolean)
        : null;
      const desiredNormLabels = desiredLabels ? desiredLabels.map(normPromptText).filter(Boolean) : null;

      const hasOtherText = payload?.otherText !== undefined && String(payload.otherText || '').trim() !== '';
      let didClickSingleRadio = false;
      let selectedCount = 0;

      if (!isSkipOrReject) {
        if (!card.multiSelect && card.isTakeoverCard && hasOtherText && card.otherInput) {
          // 真实单选 takeover 卡填写 Other 时，onChange 会自动切换 __write_in__ 并清空已选普通选项
          setNativePromptInputValue(card.otherInput, String(payload.otherText));
        } else {
          if ((desiredIndices || desiredNormLabels) && card.options.length > 0) {
            for (const opt of card.options) {
              const optNorm = normPromptText(opt.label);
              const matchedByLabel = Boolean(
                desiredLabels && desiredLabels.includes(opt.label)
                || (desiredNormLabels && desiredNormLabels.some((dn) => optNorm === dn || optNorm.startsWith(dn)))
              );
              const wantSelected = Boolean(
                (isTrajPrompt && desiredNormLabels?.length)
                  ? matchedByLabel
                  : ((desiredIndices && desiredIndices.has(opt.index)) || matchedByLabel)
              );
              if (wantSelected) selectedCount += 1;
              const curSelected = isPromptControlSelected(opt.el);
              if (card.multiSelect) {
                if (wantSelected !== curSelected) {
                  opt.el.click();
                }
              } else if (wantSelected && !curSelected) {
                opt.el.click();
                didClickSingleRadio = true;
              }
            }
          }

          if (payload?.otherText !== undefined && card.otherInput) {
            // 真实 takeover 单选卡已选择普通选项且 otherText 为空时，不得向 writein 派发空 input 事件，否则 p2c 会反清刚选中的单选项
            const shouldSkipEmptyWriteIn = Boolean(
              card.isTakeoverCard
              && !card.multiSelect
              && !hasOtherText
              && String(card.otherInput.value || '') === ''
            );
            if (!shouldSkipEmptyWriteIn) {
              setNativePromptInputValue(card.otherInput, String(payload.otherText || ''));
            }
          }
        }
      }

      if (targetBtn?.el) {
        const findLiveButton = () => {
          if (targetBtn.el && (!card.root?.contains || card.root.contains(targetBtn.el))) {
            return targetBtn.el;
          }
          const latestCard = findInteractivePromptCards().find((c) => c.root === card.root) || card;
          const liveAct = resolveTargetActionButton(latestCard, targetBtn.label, targetBtn.index);
          return liveAct?.el || targetBtn.el;
        };

        let liveBtn = findLiveButton();
        const isLiveBtnDisabled = (el) => Boolean(!el || el.disabled || el.getAttribute?.('aria-disabled') === 'true');
        let autoAdvanced = false;
        const needGiveReactFrame = Boolean(!isSkipOrReject && !card.multiSelect && didClickSingleRadio && isMultiQuestionNonLast);

        if (isLiveBtnDisabled(liveBtn) || needGiveReactFrame) {
          if (needGiveReactFrame) {
            await new Promise((r) => setTimeout(r, 25));
          }
          const unlockWaitMs = Number(payload?._testUnlockMs) >= 0 ? Number(payload._testUnlockMs) : 600;
          const unlockDeadline = Date.now() + unlockWaitMs;
          while (Date.now() < unlockDeadline) {
            if (isMultiQuestionNonLast && !isSkipOrReject) {
              const curProg = readTakeoverProgressText(card.root);
              if (curProg && curProg !== beforeProgress) {
                autoAdvanced = true;
                break;
              }
            }
            liveBtn = findLiveButton();
            if (!needGiveReactFrame && !isLiveBtnDisabled(liveBtn)) {
              break;
            }
            if (needGiveReactFrame && !isLiveBtnDisabled(liveBtn)) {
              // 非末题单选按钮可用且题号仍停留在当前题，放行立刻点击 Continue
              break;
            }
            await new Promise((r) => setTimeout(r, 30));
          }
          if (isMultiQuestionNonLast && !isSkipOrReject) {
            const curProgAfter = readTakeoverProgressText(card.root);
            if (curProgAfter && curProgAfter !== beforeProgress) {
              autoAdvanced = true;
            }
          }
        }

        if (!autoAdvanced) {
          liveBtn = findLiveButton();
          if (isLiveBtnDisabled(liveBtn)) {
            return { ok: false, error: '目标确认按钮当前仍处于禁用状态，请先完成必选项' };
          }
          if (targetBtn.kind !== 'reject') {
            const otherReq = Boolean(card.otherInput && (card.otherInput.required || card.otherInput.getAttribute?.('required') !== null));
            if (otherReq && !String(card.otherInput.value || '').trim()) {
              return { ok: false, error: String(card.otherInput.validationMessage || '').trim() || '请先填写必填项后再提交' };
            }
            if (card.otherInput && typeof card.otherInput.checkValidity === 'function' && !card.otherInput.checkValidity()) {
              return { ok: false, error: String(card.otherInput.validationMessage || '').trim() || '输入内容未通过校验，请修改后重试' };
            }
            const formEl = String(card.root?.tagName || '').toUpperCase() === 'FORM'
              ? card.root
              : card.root?.querySelector?.('form');
            if (formEl && typeof formEl.checkValidity === 'function' && !formEl.checkValidity()) {
              return { ok: false, error: '表单存在未通过校验的必填项，请完善后重试' };
            }
          }
          liveBtn.click();
        }
      }

      let nextPrompts;
      if (payload?._isBackgroundSwitch === true) {
        const afterSubmitMs = Number(payload?._testAfterSubmitMs) >= 0 ? Number(payload._testAfterSubmitMs) : 350;
        if (afterSubmitMs > 0) {
          const minWait = Math.min(100, afterSubmitMs);
          await new Promise((r) => setTimeout(r, minWait));
          const submitDeadline = Date.now() + Math.max(0, afterSubmitMs - minWait);
          while (Date.now() < submitDeadline) {
            const curCards = findInteractivePromptCards();
            const stillSame = curCards.some((c) => c.promptKey === card.promptKey && c.title === card.title && String(c.progressText || '') === beforeProgress);
            if (!stillSame) break;
            await new Promise((r) => setTimeout(r, 40));
          }
        }
        nextPrompts = collectPendingPrompts();
      }

      return {
        ok: true,
        promptId: card.id,
        promptKey: card.promptKey,
        actionLabel: targetBtn?.label || '',
        selectedCount: selectedCount || (desiredIndices ? desiredIndices.size : (desiredLabels ? desiredLabels.length : 0)),
        ...(payload?._isBackgroundSwitch === true ? { isBackgroundSwitch: true, nextPrompts } : {})
      };
    }

    if (action === 'expand-project') {
      const groupId = String(payload?.groupId || '').trim();
      const groupName = String(payload?.name || '').trim();
      const headers = Array.from(document.querySelectorAll('[data-testid="project-header"]'));
      const domHdr = groupName ? headers.find((el) => (el.textContent || '').replace(/\s+/g, ' ').trim() === groupName) : null;
      const props = findSidebarFiberProps();
      const hdrItem = props?.items?.find((x) =>
        x && x.type === 'header' && (
          (groupId && (String(x.id || '') === groupId || String(x.id || '') === `header-${groupId}`))
          || (groupName && String(x.label || '').trim() === groupName)
        )
      );
      if (hdrItem?.isCollapsed) {
        if (domHdr) {
          domHdr.click();
        } else if (typeof props?.onToggleCollapseSection === 'function') {
          props.onToggleCollapseSection(hdrItem.collapseId || hdrItem.id || groupId);
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      return { ok: true, groupId, name: groupName };
    }

    if (action === 'new-conversation' || (action === 'switch-conversation' && String(payload?.id || '').trim() === 'new')) {
      const projectId = String(payload?.projectId || '').trim();
      const skipProject = !projectId || projectId === 'ungrouped' || projectId === 'outside-of-project' || projectId === 'standalone';
      const expectedPid = skipProject ? '' : projectId;
      const targetHref = skipProject ? '/' : `/?project=${encodeURIComponent(projectId)}`;
      const nav = await navigateSpaRoute(targetHref, { preferNativeProjectAction: Boolean(expectedPid) });
      if (!nav.ok) return { ok: false, error: nav.error || '新建对话导航失败' };
      const verified = await waitForVerifiedNavigationState('new', expectedPid, 1200);
      if (!verified.ok) {
        return {
          ok: false,
          error: expectedPid ? `桌面端未进入目标项目新建对话状态: ${expectedPid}` : '桌面端未进入新建对话状态',
          method: nav.method,
          verifiedState: verified.state
        };
      }
      return {
        ok: true,
        id: 'new',
        projectId: expectedPid,
        method: nav.method,
        pathname: location?.pathname || '/',
        search: location?.search || '',
        verifiedState: verified.state
      };
    }

    if (action === 'switch-conversation') {
      const targetId = String(payload?.id || '').trim();
      if (!targetId) return { ok: false, error: '缺少会话 ID' };
      const nav = await navigateSpaRoute(`/c/${targetId}`);
      if (!nav.ok) return { ok: false, error: nav.error || '未找到该会话的跳转入口' };
      const verified = await waitForVerifiedNavigationState('switch', targetId, 1200);
      if (!verified.ok) {
        return {
          ok: false,
          error: `桌面端未切换至目标会话状态: ${targetId}`,
          method: nav.method,
          verifiedState: verified.state
        };
      }
      return {
        ok: true,
        id: targetId,
        method: nav.method,
        pathname: location?.pathname || `/c/${targetId}`,
        verifiedState: verified.state
      };
    }

    if (action === 'toggle-thinking') {
      const toggled = toggleAllThinking();
      return { ok: true, toggled };
    }

    if (action === 'refresh-quota') {
      await refreshQuota();
      return {
        ok: true,
        quota: {
          activePoolKey: quotaState.activePoolKey,
          gemini: quotaState.gemini,
          claude: quotaState.claude,
          lastFetchedAt: quotaState.lastFetchedAt
        }
      };
    }

    if (action === 'select-model') {
      const targetLabel = String(payload?.label || '').trim();
      const targetModelId = String(payload?.modelId || '').trim();
      const reqEffortKey = String(payload?.effortKey || '').trim().toLowerCase();
      const isOrchReq = Boolean(payload?.orchestrator === true || payload?.plannerModelId || payload?.plannerLabel);
      const expectedBgConvId = (payload?._isBackgroundSwitch === true && payload?.conversationId && payload.conversationId !== '__new__')
        ? String(payload.conversationId).trim()
        : '';
      const readBoundConvId = () => (
        (typeof getModelSelectorConversationId === 'function' ? getModelSelectorConversationId() : '') ||
        (typeof getSessionIdFromLocation === 'function' ? getSessionIdFromLocation() : '') ||
        ''
      );
      if (expectedBgConvId) {
        const bindDeadline = Date.now() + 600;
        let boundCid = readBoundConvId();
        while (boundCid !== expectedBgConvId && Date.now() < bindDeadline) {
          await new Promise((r) => setTimeout(r, 25));
          boundCid = readBoundConvId();
        }
        if (boundCid !== expectedBgConvId) {
          return {
            ok: false,
            error: '桌面端尚未切换到目标会话，已取消切换模型以免误改其他对话'
          };
        }
      }
      let modelCtx = getModelSelectorContext();
      if (!modelCtx || typeof modelCtx.setSelectedModel !== 'function') {
        return { ok: false, error: '未找到桌面端模型选择器' };
      }
      if ((!Array.isArray(modelCtx.modelOptions) || modelCtx.modelOptions.length === 0) && typeof modelCtx.refreshModels === 'function') {
        try { await modelCtx.refreshModels(); } catch {}
        modelCtx = getModelSelectorContext() || modelCtx;
      }
      const selectablePool = resolveSelectableModelPool(modelCtx, { allowCache: false });
      if (!selectablePool.options.length) {
        return { ok: false, error: '桌面端模型列表为空，暂无法切换模型' };
      }
      const normEffLbl = (s) => String(s || '').trim().replace(/\(Extra\s+High\)/i, '(XHigh)').toLowerCase();
      const extractVariantEffKey = (lbl, mid) => {
        const idM = String(mid || '').trim().match(/-(xhigh|high|medium|low|max)$/i);
        if (idM) return idM[1].toLowerCase();
        const lblM = String(lbl || '').trim().match(/\((Extra\s+High|XHigh|High|Medium|Low|Max)\)\s*$/i);
        if (!lblM) return '';
        const k = lblM[1].toLowerCase().replace(/\s+/g, '');
        return k === 'extrahigh' ? 'xhigh' : k;
      };

      if (isOrchReq) {
        const plannerModelId = String(payload?.plannerModelId || '').trim();
        const plannerLabel = String(payload?.plannerLabel || '').trim();
        const plannerValNum = Number(payload?.plannerValue || 0);
        if (typeof modelCtx.orchestratorPick?.select !== 'function') {
          return { ok: false, error: '当前桌面端不支持切换 Orchestrator 编排子模型或推理强度' };
        }
        const rawPlanners = Array.isArray(modelCtx.orchestratorPlanners)
          ? modelCtx.orchestratorPlanners.filter((p) =>
              p && typeof p === 'object' && !p.disabled && p.label && typeof p.value === 'number' && p.value > 0
            )
          : [];
        if (!rawPlanners.length) {
          return { ok: false, error: '当前桌面端未提供可用的 Orchestrator 候选编排模型列表' };
        }
        const pickedPlanner = rawPlanners.find((p) => {
          const valHit = Number.isFinite(plannerValNum) && plannerValNum > 0 && Number(p.value) === plannerValNum;
          const idHit = Boolean(plannerModelId && String(p.modelId || '') === plannerModelId);
          const lblHit = Boolean(plannerLabel && normEffLbl(p.label) === normEffLbl(plannerLabel));
          if (!valHit && !idHit && !lblHit) return false;
          if (reqEffortKey) {
            const pEff = extractVariantEffKey(p.label, p.modelId);
            if (pEff && pEff !== reqEffortKey) return false;
          }
          return true;
        }) || null;

        if (!pickedPlanner) {
          return {
            ok: false,
            error: `未找到可执行的目标编排模型或推理强度: ${plannerLabel || plannerModelId || reqEffortKey || targetLabel}`
          };
        }

        const orchCandidates = selectablePool.options.filter((o) => o && !o.disabled && /orchestrator/i.test(`${o.modelId || ''} ${o.label || ''}`));
        const plannerSlugMatch = String(pickedPlanner.modelId || plannerModelId || '').toLowerCase().match(/(neon|argon|carbon|hydrogen)/);
        const plannerSlug = plannerSlugMatch ? plannerSlugMatch[1] : '';
        const pickedOrchBase = orchCandidates.find((o) =>
          (targetModelId && o.modelId === targetModelId) ||
          (plannerSlug === 'carbon' && /^gemini-pro-orchestrator$/i.test(String(o.modelId || ''))) ||
          (plannerSlug && String(o.modelId || '').toLowerCase().includes(`orchestrator-${plannerSlug}`))
        ) || (() => {
          if (Array.isArray(modelCtx.groups)) {
            for (const grp of modelCtx.groups) {
              const gOpt = Array.isArray(grp?.options) ? grp.options.find((o) => o && !o.disabled && /orchestrator/i.test(`${o.modelId || ''} ${o.label || ''}`)) : null;
              if (gOpt) return gOpt;
            }
          }
          return orchCandidates[0] || null;
        })();

        if (!pickedOrchBase) {
          return { ok: false, error: '未找到桌面端 Orchestrator 基座模型选项' };
        }

        modelCtx.setSelectedModel(pickedOrchBase);
        await new Promise((r) => setTimeout(r, 30));
        modelCtx.orchestratorPick.select(pickedPlanner.value);

        let postSnap = null;
        let postOrch = null;
        let baseVerified = false;
        let plannerVerified = false;
        let verifiedStreak = 0;
        for (let attempt = 0; attempt < 10; attempt += 1) {
          await new Promise((r) => setTimeout(r, 40));
          postSnap = getMobileSnapshot({ convLimit: 5, msgLimit: 0 });
          postOrch = postSnap?.orchestratorConfig || null;
          const postOrchModelId = String(postOrch?.orchestratorModelId || '').toLowerCase();
          const pickedBaseModelId = String(pickedOrchBase.modelId || '').toLowerCase();
          baseVerified = Boolean(
            postOrch?.active === true &&
            (
              !pickedBaseModelId ||
              postOrchModelId === pickedBaseModelId ||
              (/orchestrator/i.test(postOrchModelId) && /orchestrator/i.test(pickedBaseModelId))
            )
          );
          plannerVerified = Boolean(
            postOrch &&
            Number(postOrch.pickedValue) === Number(pickedPlanner.value) &&
            (!pickedPlanner.modelId || postOrch.pickedModelId === pickedPlanner.modelId)
          );
          if (baseVerified && plannerVerified) {
            verifiedStreak += 1;
            if (verifiedStreak >= 2) break;
          } else {
            verifiedStreak = 0;
          }
        }
        if (verifiedStreak < 2) {
          return {
            ok: false,
            error: '桌面端编排基座或目标推理强度切换后校验未生效，请确认客户端状态后重试'
          };
        }
        const verifiedOrchModel = String(postSnap.model || targetLabel || `Orchestrator · ${pickedPlanner.label}`);
        const verifiedOrchBaseId = String(postOrch.orchestratorModelId || pickedOrchBase.modelId || '');
        const verifiedPlannerId = String(postOrch.pickedModelId || pickedPlanner.modelId || '');
        const verifiedPlannerVal = Number(postOrch.pickedValue || pickedPlanner.value);
        const boundConvId = expectedBgConvId || readBoundConvId();
        if (boundConvId && boundConvId !== '__new__' && typeof touchIsolatedSelectedModel === 'function') {
          touchIsolatedSelectedModel(boundConvId, {
            model: verifiedOrchModel,
            selectedModelId: verifiedOrchBaseId,
            selectedValue: typeof pickedOrchBase.value === 'number' ? pickedOrchBase.value : 0,
            orchestrator: true,
            plannerModelId: verifiedPlannerId,
            plannerValue: verifiedPlannerVal
          });
        }
        return {
          ok: true,
          model: verifiedOrchModel,
          selectedModelId: verifiedOrchBaseId,
          orchestrator: true,
          plannerModelId: verifiedPlannerId,
          plannerValue: verifiedPlannerVal,
          effortKey: reqEffortKey || extractVariantEffKey(pickedPlanner.label, pickedPlanner.modelId),
          source: selectablePool.source,
          verifiedBySnapshot: true
        };
      }

      const picked = selectablePool.options.find((o) =>
        o && !o.disabled && (
          (targetLabel && o.label === targetLabel) ||
          (targetModelId && o.modelId === targetModelId) ||
          (targetLabel && normEffLbl(o.label) === normEffLbl(targetLabel))
        )
      );
      if (!picked) {
        return { ok: false, error: `未找到目标模型: ${targetLabel || targetModelId}` };
      }
      modelCtx.setSelectedModel(picked);

      let postSnap = null;
      let postCtx = null;
      let postSel = null;
      let regularVerified = false;
      let regularVerifiedStreak = 0;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await new Promise((r) => setTimeout(r, 40));
        postSnap = getMobileSnapshot({ convLimit: 5, msgLimit: 0 });
        postCtx = getModelSelectorContext() || modelCtx;
        postSel = postCtx?.selectedModel || null;
        regularVerified = Boolean(
          (picked.modelId && (
            postSel?.modelId === picked.modelId ||
            postSnap?.modelOptions?.some((m) => m.modelId === picked.modelId && m.selected)
          )) ||
          (!picked.modelId && (
            postSel?.label === picked.label ||
            postSnap?.model === picked.label
          ))
        );
        if (regularVerified) {
          regularVerifiedStreak += 1;
          if (regularVerifiedStreak >= 2) break;
        } else {
          regularVerifiedStreak = 0;
        }
      }
      if (regularVerifiedStreak < 2) {
        return {
          ok: false,
          error: `桌面端未能激活目标模型: ${picked.label || targetLabel || targetModelId}`
        };
      }
      const verifiedRegModel = String(postSnap?.model || picked.label);
      const verifiedRegId = String(postSel?.modelId || picked.modelId || '');
      const boundConvId = expectedBgConvId || readBoundConvId();
      if (boundConvId && boundConvId !== '__new__' && typeof touchIsolatedSelectedModel === 'function') {
        touchIsolatedSelectedModel(boundConvId, {
          model: verifiedRegModel,
          selectedModelId: verifiedRegId,
          selectedValue: typeof picked.value === 'number' ? picked.value : 0,
          orchestrator: false,
          plannerModelId: '',
          plannerValue: 0
        });
      }
      return {
        ok: true,
        model: verifiedRegModel,
        selectedModelId: verifiedRegId,
        orchestrator: false,
        source: selectablePool.source,
        verifiedBySnapshot: true
      };
    }

    if (action === 'select-permission') {
      const preset = String(payload?.preset || '').trim();
      if (!preset) return { ok: false, error: '缺少权限预设名称' };
      const permBtn = document.querySelector('[data-testid="permissions-selector-trigger"]');
      if (!permBtn) return { ok: false, error: '未找到桌面端权限选择器' };
      if (permBtn.getAttribute('aria-disabled') === 'true' || permBtn.disabled) {
        return { ok: false, error: '当前会话不允许切换权限预设' };
      }

      let menuCtx = null;
      try {
        const fk = Object.keys(permBtn).find((k) => k.startsWith('__reactFiber$'));
        let f = fk ? permBtn[fk] : null;
        for (let i = 0; i < 20 && f; i++) {
          const v = f.memoizedProps?.value;
          if (v && typeof v.setIsOpen === 'function' && 'open' in v) {
            menuCtx = v;
            break;
          }
          f = f.return;
        }
      } catch {}

      if (menuCtx) menuCtx.setIsOpen(true);
      else permBtn.click();

      let opt = null;
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 40));
        opt = document.querySelector(`[data-testid="permissions-preset-option-${CSS.escape(preset)}"]`);
        if (opt) break;
      }
      if (!opt) {
        if (menuCtx) menuCtx.setIsOpen(false);
        return { ok: false, error: `权限选项不可用: ${preset}` };
      }
      if (opt.getAttribute('aria-disabled') === 'true' || opt.hasAttribute('disabled')) {
        if (menuCtx) menuCtx.setIsOpen(false);
        return { ok: false, error: `该权限预设当前被锁定: ${preset}` };
      }
      opt.click();
      await new Promise((r) => setTimeout(r, 90));
      if (menuCtx && menuCtx.open) {
        menuCtx.setIsOpen(false);
      }
      const resolved = resolvePermissionStateFromDom(permBtn);
      const nextKey = resolved.permissionKey !== 'unknown' ? resolved.permissionKey : preset;
      return { ok: true, preset, permissionKey: nextKey, permissionLabel: resolved.permissionLabel };
    }

    async function injectUploadedFileToDesktopComposer(fileName, mimeType, rawB64) {
      const rawStr = String(rawB64 || '').trim();
      if (!rawStr) return { ok: false, error: '缺少附件数据' };
      const dataUrlMatch = rawStr.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
      const cleanB64 = (dataUrlMatch ? dataUrlMatch[2] : rawStr.replace(/^data:[^;]+;base64,/, '')).replace(/\s+/g, '');
      if (!cleanB64) return { ok: false, error: '缺少附件数据' };
      const resolvedMime = String(dataUrlMatch?.[1] || mimeType || 'image/jpeg').trim() || 'image/jpeg';
      const resolvedName = String(fileName || `mobile-${Date.now()}.jpg`).trim();

      let bytes;
      try {
        const binStr = atob(cleanB64);
        bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      } catch {
        return { ok: false, error: '图片数据解析失败，请重新选择图片' };
      }

      const inp =
        document.querySelector('.surface-composer input[type="file"]') ||
        document.querySelector('input[type="file"][multiple]') ||
        document.querySelector('input[type="file"]');
      if (!inp) return { ok: false, error: '未找到桌面端文件上传控件' };

      const file = new File([bytes], resolvedName, { type: resolvedMime });
      const dt = new DataTransfer();
      dt.items.add(file);
      let usedDefineProperty = false;
      const protoFilesDesc = typeof HTMLInputElement !== 'undefined'
        ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')
        : null;
      if (protoFilesDesc && Object.prototype.hasOwnProperty.call(inp, 'files')) {
        try { delete inp.files; } catch {}
      }
      try {
        inp.files = dt.files;
      } catch {}
      if (!inp.files || inp.files.length !== 1 || inp.files[0]?.name !== file.name) {
        try {
          Object.defineProperty(inp, 'files', { configurable: true, writable: true, value: dt.files });
          usedDefineProperty = true;
        } catch {
          return { ok: false, error: '电脑端窗口暂未准备好接收附件，已输入的内容未丢失，请稍等几秒重试或直接在电脑端粘贴' };
        }
      }

      try {
        const pk = Object.keys(inp).find((k) => k.startsWith('__reactProps$'));
        if (pk && typeof inp[pk]?.onChange === 'function') {
          inp[pk].onChange({ target: inp, currentTarget: inp });
        } else {
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        }
        await new Promise((r) => setTimeout(r, 60));
      } finally {
        if (usedDefineProperty) {
          try { delete inp.files; } catch {}
        }
        if (protoFilesDesc) {
          try { inp.value = ''; } catch {}
        }
      }
      return { ok: true, name: file.name, mimeType: resolvedMime, size: file.size };
    }

    if (action === 'upload-image') {
      const rawB64 = String(payload?.base64 || '').trim();
      if (!rawB64) return { ok: false, error: '缺少图片数据' };
      return await injectUploadedFileToDesktopComposer(
        String(payload?.name || `mobile-${Date.now()}.jpg`).trim(),
        String(payload?.mimeType || 'image/jpeg').trim() || 'image/jpeg',
        rawB64
      );
    }

    if (action === 'remove-uploaded-attachment') {
      const clearAll = payload?.clearAll === true;
      const reqName = String(payload?.name || '').trim().toLowerCase();
      const reqIdx = Number.isInteger(payload?.index) ? payload.index : -1;
      const composerEl = document.querySelector('.surface-composer');
      if (!composerEl) {
        return { ok: false, removed: 0, error: '未找到桌面端输入区域，已取消删除以防误删' };
      }
      const candidates = findComposerAttachmentRemoveButtons();
      if (!candidates.length) {
        return clearAll
          ? { ok: true, removed: 0 }
          : { ok: false, removed: 0, error: '桌面端当前未找到可移除的附件' };
      }
      if (clearAll) {
        let removed = 0;
        for (let i = candidates.length - 1; i >= 0; i--) {
          try { candidates[i].click(); removed += 1; } catch {}
        }
        return { ok: true, removed };
      }
      const normName = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
      const matchesBtnName = (b) => {
        if (!reqName) return true;
        const box = b.parentElement;
        const imgAlt = normName(box?.querySelector?.('img')?.getAttribute?.('alt'));
        if (imgAlt && imgAlt === reqName) return true;
        const aria = normName(b.getAttribute?.('aria-label'))
          .replace(/^(?:remove|delete|close|clear|移除|删除|取消附件)\s*[:：-]?\s*/i, '')
          .trim();
        if (aria && aria === reqName) return true;
        const boxTxt = normName(box?.textContent)
          .replace(/[×✕]\s*$/g, '')
          .trim();
        if (boxTxt && boxTxt === reqName) return true;
        return false;
      };
      let targetBtn = null;
      if (reqName) {
        // 同名多附件场景优先按 index + 精确名称命中，避免误删前一个同名项；其次按精确名称命中
        if (reqIdx >= 0 && reqIdx < candidates.length && matchesBtnName(candidates[reqIdx])) {
          targetBtn = candidates[reqIdx];
        }
        if (!targetBtn) {
          targetBtn = candidates.find(matchesBtnName) || null;
        }
        if (!targetBtn) {
          return { ok: false, removed: 0, error: '未在桌面端找到匹配的附件，已取消删除以防误删' };
        }
      } else {
        if (reqIdx >= 0 && reqIdx < candidates.length) {
          targetBtn = candidates[reqIdx];
        } else {
          return { ok: false, removed: 0, error: '目标附件索引已失效，已取消删除以防误删' };
        }
      }
      try {
        targetBtn.click();
        return { ok: true, removed: 1 };
      } catch (err) {
        return { ok: false, error: err?.message || '移除桌面端附件失败' };
      }
    }

    const normQueuedText = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    const stripQueuedMediaSuffix = (s) => normQueuedText(s)
      .replace(/(?:\s*\[附带\s*\d+\s*张图片\]|\s*\[图片附件\]|\s*\[图片\s*×\d+\])+$/g, '')
      .trim();

    const resolveStrictQueuedDomTarget = (entries, reqPayload, actionVerb) => {
      if (!Array.isArray(entries) || !entries.length) {
        return { ok: false, error: '当前没有排队中的消息' };
      }
      const reqText = normQueuedText(reqPayload?.text);
      const reqTextCore = stripQueuedMediaSuffix(reqText);
      const matchesEntryText = (entry) => {
        const et = normQueuedText(entry?.text);
        if (!reqText) return true;
        if (et === reqText) return true;
        const etCore = stripQueuedMediaSuffix(et);
        if (reqTextCore) return Boolean(etCore && etCore === reqTextCore);
        return !etCore && ((Array.isArray(entry?.images) && entry.images.length > 0) || Boolean(entry?.hasMedia) || /\[(?:图片附件|图片\s*×\d+)\]/.test(et));
      };
      const reqMsgId = String(reqPayload?.messageId || '').trim();
      if (reqMsgId) {
        const matched = entries.find((e) => (e.messageId && e.messageId === reqMsgId) || (e.clientMessageId && e.clientMessageId === reqMsgId)) || null;
        if (matched) {
          return { ok: true, target: matched };
        }
        // 仅在全部桌面项均处于未对账 opt-* 态、无任何其他真实服务端 ID，且当前队列中该文本能够唯一匹配单条 opt-* 项时才允许回退绑定；
        // 若存在同文多条、发生替换/重排或无文本，即使总数量相同也一律拒绝（绝不回落按 domIndex 盲选）
        if (
          !/^opt-/i.test(reqMsgId) &&
          reqText &&
          !entries.some((e) => e?.messageId && !/^opt-/i.test(String(e.messageId)))
        ) {
          const uniqueOptMatches = entries.filter((e) => matchesEntryText(e));
          if (uniqueOptMatches.length === 1 && /^opt-/i.test(String(uniqueOptMatches[0]?.messageId || ''))) {
            return { ok: true, target: uniqueOptMatches[0] };
          }
        }
        return { ok: false, error: `目标排队消息已变化或不存在，已取消${actionVerb}以防误操作` };
      }
      const expQueueCount = Number(reqPayload?.expectedQueueCount);
      if (Number.isInteger(expQueueCount) && expQueueCount > 0 && entries.length !== expQueueCount) {
        return { ok: false, error: `桌面排队数量已变化，已取消${actionVerb}以防索引移位误操作` };
      }
      const hasReqIdx = Number.isInteger(reqPayload?.domIndex);
      const reqIdx = hasReqIdx ? reqPayload.domIndex : -1;
      if (hasReqIdx) {
        if (reqIdx < 0 || reqIdx >= entries.length) {
          return { ok: false, error: `目标排队索引越界，已取消${actionVerb}以防误操作` };
        }
        const indexedTarget = entries[reqIdx];
        if (reqText && !matchesEntryText(indexedTarget)) {
          return { ok: false, error: `目标排队消息文本已变化，已取消${actionVerb}以防误操作` };
        }
        return { ok: true, target: indexedTarget };
      }
      if (reqText) {
        const textMatches = entries.filter((e) => matchesEntryText(e));
        if (textMatches.length === 1) {
          return { ok: true, target: textMatches[0] };
        }
        return {
          ok: false,
          error: textMatches.length > 1
            ? `存在多条相同文本排队消息，无法确认唯一目标，已取消${actionVerb}`
            : `目标排队消息文本未匹配，已取消${actionVerb}以防误操作`
        };
      }
      if (entries.length === 1) {
        return { ok: true, target: entries[0] };
      }
      return { ok: false, error: `多条排队消息缺少唯一目标标识，已取消${actionVerb}以防误操作` };
    };

    if (action === 'send-queued-dom') {
      const entries = await ensureQueuedMessagesExpanded(findQueuedMessagesDomEntries(), 'sendBtn');
      if (!entries.length) return { ok: false, confirmedNotExecuted: true, error: '当前没有排队中的消息' };
      if (payload?.sendAll === true) {
        let sentCount = 0;
        for (const entry of entries) {
          if (entry?.sendBtn) {
            entry.sendBtn.click();
            sentCount += 1;
          }
        }
        if (!sentCount) return { ok: false, confirmedNotExecuted: true, error: '未找到桌面端排队消息发送按钮' };
        return { ok: true, source: 'dom', sentCount };
      }
      const resolved = resolveStrictQueuedDomTarget(entries, payload, '发送');
      if (!resolved.ok) return { ok: false, confirmedNotExecuted: true, error: resolved.error };
      const target = resolved.target;
      if (!target?.sendBtn) return { ok: false, confirmedNotExecuted: true, error: '未找到桌面端排队消息发送按钮' };
      target.sendBtn.click();
      return { ok: true, source: 'dom', sentCount: 1 };
    }

    if (action === 'edit-queued-dom') {
      const entries = await ensureQueuedMessagesExpanded(findQueuedMessagesDomEntries(), 'editOrDelete');
      const resolved = resolveStrictQueuedDomTarget(entries, payload, '编辑');
      if (!resolved.ok) return { ok: false, error: resolved.error };
      const target = resolved.target;
      const rawAtts = (Array.isArray(target.attachments) && target.attachments.length)
        ? target.attachments
        : (Array.isArray(target.images) ? target.images.map((im, idx) => {
            const srcStr = String(im?.src || '').trim();
            const m = srcStr.match(/^data:([^;,\s]+);base64,/i);
            return {
              name: String(im?.alt || `image-${idx + 1}.png`).trim(),
              mimeType: m ? m[1].toLowerCase() : 'image/png',
              size: 0,
              isImage: true,
              previewUrl: srcStr,
              inlineData: m ? srcStr : ''
            };
          }) : []);
      const hasMedia = Boolean(
        payload?.hasMedia ||
        target.hasMedia ||
        rawAtts.length > 0 ||
        /\[(?:附带\s*\d+\s*张图片|图片附件|图片\s*×\d+)\]/.test(String(target.text || ''))
      );
      const cleanText = hasMedia ? stripQueuedMediaSuffix(target.text || '') : String(target.text || '');
      if (!hasMedia) {
        if (target.editBtn) {
          target.editBtn.click();
          return { ok: true, source: 'dom', nativeEditRestored: true, editedText: cleanText };
        }
        if (!target.deleteBtn) return { ok: false, error: '未找到桌面端排队消息编辑/删除按钮' };
        target.deleteBtn.click();
        return { ok: true, source: 'dom', editedText: cleanText };
      }
      const editedAttachments = rawAtts
        .map((att, idx) => {
          const rawPrev = String(att?.previewUrl || att?.inlineData || '').trim();
          const safePrev = /^blob:/i.test(rawPrev) ? '' : rawPrev;
          const mimeType = String(att?.mimeType || 'image/png').trim() || 'image/png';
          return {
            name: String(att?.name || `image-${idx + 1}.png`).trim(),
            mimeType,
            size: Number(att?.size || 0),
            isImage: att?.isImage !== false,
            previewUrl: safePrev
          };
        })
        .filter((att) => Boolean(att.previewUrl || att.name));
      const isBgSwitch = payload?._isBackgroundSwitch === true;
      const inlineRestoreList = rawAtts
        .map((att, idx) => {
          const inlineB64 = String(att?.inlineData || (String(att?.previewUrl || '').startsWith('data:') ? att.previewUrl : '')).trim();
          if (!/^data:([^;,\s]+);base64,[A-Za-z0-9+/=\s]+$/i.test(inlineB64)) return null;
          return {
            name: String(att?.name || `image-${idx + 1}.png`).trim(),
            mimeType: String(att?.mimeType || 'image/png').trim(),
            base64: inlineB64
          };
        });
      const allInlineRecoverable = rawAtts.length > 0 && !inlineRestoreList.some((x) => !x);
      if (isBgSwitch) {
        if (!allInlineRecoverable) {
          return {
            ok: false,
            mediaRecoveryUnavailable: true,
            error: '后台会话切回桌面原会话会清空临时输入区附件，当前无法无损提取完整附件数据，已取消撤回以避免丢失附件'
          };
        }
        const clickBtn = target.editBtn || target.deleteBtn;
        if (!clickBtn) return { ok: false, error: '未找到桌面端排队消息编辑/删除按钮' };
        clickBtn.click();
        return {
          ok: true,
          source: 'dom',
          editedText: cleanText,
          editedAttachments: inlineRestoreList.map((item) => ({
            name: item.name,
            mimeType: item.mimeType,
            size: 0,
            isImage: /^image\//i.test(item.mimeType),
            previewUrl: /^image\//i.test(item.mimeType) ? item.base64 : ''
          })),
          stageableAttachments: inlineRestoreList
        };
      }
      if (target.editBtn) {
        if (!editedAttachments.length) {
          return { ok: false, mediaRecoveryUnavailable: true, error: '该排队消息包含媒体附件，但未能获取可恢复的附件元数据，已取消撤回以避免丢失附件' };
        }
        target.editBtn.click();
        return {
          ok: true,
          source: 'dom',
          nativeEditRestored: true,
          editedText: cleanText,
          editedAttachments
        };
      }
      if (!target.deleteBtn) return { ok: false, error: '未找到桌面端排队消息编辑/删除按钮' };
      if (!allInlineRecoverable) {
        return { ok: false, mediaRecoveryUnavailable: true, error: '该排队消息包含媒体附件且无原生编辑按钮，无法完整恢复附件数据，已取消撤回以避免丢失附件' };
      }
      const beforeRemoveBtns = new Set(findComposerAttachmentRemoveButtons());
      const rollbackEditInjected = () => {
        const newlyAdded = findComposerAttachmentRemoveButtons().filter((b) => !beforeRemoveBtns.has(b));
        for (const btn of newlyAdded) {
          try { btn.click(); } catch {}
        }
      };
      const restoredMeta = [];
      for (let i = 0; i < inlineRestoreList.length; i += 1) {
        const item = inlineRestoreList[i];
        const upRes = await injectUploadedFileToDesktopComposer(item.name, item.mimeType, item.base64);
        if (!upRes?.ok) {
          rollbackEditInjected();
          return {
            ok: false,
            mediaRecoveryUnavailable: true,
            error: upRes?.error || '恢复附件至桌面端输入框失败，已取消删除原排队消息'
          };
        }
        restoredMeta.push({
          name: upRes.name || item.name,
          mimeType: upRes.mimeType || item.mimeType,
          size: Number(upRes.size || 0),
          isImage: /^image\//i.test(upRes.mimeType || item.mimeType),
          previewUrl: item.base64
        });
      }
      target.deleteBtn.click();
      return {
        ok: true,
        source: 'dom',
        editedText: cleanText,
        editedAttachments: restoredMeta
      };
    }

    if (action === 'delete-queued-dom') {
      const entries = await ensureQueuedMessagesExpanded(findQueuedMessagesDomEntries(), 'deleteBtn');
      const resolved = resolveStrictQueuedDomTarget(entries, payload, '删除');
      if (!resolved.ok) return { ok: false, error: resolved.error };
      const target = resolved.target;
      if (!target.deleteBtn) return { ok: false, error: '未找到桌面端排队消息删除按钮' };
      target.deleteBtn.click();
      return { ok: true, source: 'dom' };
    }

    return { ok: false, error: `未知操作: ${action}` };
  }

  let mobileActionQueue = Promise.resolve();
  let mobileBgSwitchDepth = 0;

  function performMobileAction(payload) {
    const run = mobileActionQueue.then(() => performMobileActionInner(payload));
    mobileActionQueue = run.catch(() => {});
    return run;
  }

  async function performMobileActionInner(payload) {
    const action = String(payload?.action || '').trim();
    if (!action) return { ok: false, error: '缺少 action 参数' };

    const scopedActions = ['send', 'fill', 'stop', 'click-approval', 'respond-prompt', 'select-model', 'select-permission', 'upload-image', 'remove-uploaded-attachment', 'send-queued-dom', 'edit-queued-dom', 'delete-queued-dom', 'revert-message', 'edit-sent-message'];
    const reqConvId = String(payload?.conversationId || '').trim();
    const prevConvId = getSessionIdFromLocation() || '';

    // 方案 B：隔离态新建对话草稿在首次发送时才按需切桌面新建并发送，结束后自动恢复桌面原会话或原新对话页
    if (action === 'send' && reqConvId === '__new__' && payload?.draftNewIsolated === true) {
      mobileBgSwitchDepth += 1;
      const draftProjectId = String(payload?.draftProjectId || payload?.projectId || '').trim();
      const prevSearch = String(location?.search || '');
      let prevProjectId = parseProjectIdFromHref(prevSearch);
      if (!prevProjectId && typeof getActiveProjectMeta === 'function') {
        try { prevProjectId = String(getActiveProjectMeta()?.id || '').trim(); } catch {}
      }
      let createdConversationId = '';
      let actionOutcome = null;
      let actionThrown = null;
      let restoreDesktopOk = true;
      let restoreDesktopError = '';
      try {
        const navNew = await executeMobileActionCore('new-conversation', { projectId: draftProjectId });
        if (!navNew?.ok) {
          actionOutcome = navNew || { ok: false, error: '新建对话失败' };
        } else {
          await new Promise((r) => setTimeout(r, 120));
          let draftModelFailedOutcome = null;
          let appliedDraftModelRes = null;
          if (payload?.draftModelSelection && typeof payload.draftModelSelection === 'object') {
            appliedDraftModelRes = await executeMobileActionCore('select-model', payload.draftModelSelection);
            if (!appliedDraftModelRes?.ok) {
              draftModelFailedOutcome = {
                ok: false,
                confirmedNotExecuted: true,
                error: appliedDraftModelRes?.error || '新建对话应用所选模型失败，本次发送已取消，请重试'
              };
            } else {
              await new Promise((r) => setTimeout(r, 40));
            }
          }
          const pendingUploads = (!draftModelFailedOutcome && Array.isArray(payload?.draftPendingUploads)) ? payload.draftPendingUploads : [];
          let uploadFailedOutcome = null;
          if (!draftModelFailedOutcome && pendingUploads.length > 0) {
            for (const att of pendingUploads) {
              const upRes = await executeMobileActionCore('upload-image', att);
              if (!upRes?.ok) {
                uploadFailedOutcome = upRes || { ok: false, error: '草稿附件上传失败，请重试' };
                break;
              }
            }
            if (!uploadFailedOutcome) {
              await new Promise((r) => setTimeout(r, 60));
            }
          }
          if (draftModelFailedOutcome) {
            actionOutcome = draftModelFailedOutcome;
          } else if (uploadFailedOutcome) {
            actionOutcome = uploadFailedOutcome;
          } else {
            const sendRes = await executeMobileActionCore('send', payload);
            if (!sendRes?.ok) {
              actionOutcome = sendRes || { ok: false, error: '发送消息失败' };
            } else {
              // 等待新会话 ID 出现在路由中，便于远程端绑定到新对话
              const maxPoll = Number(payload?._testPollTries) > 0 ? Number(payload._testPollTries) : 15;
              const pollGap = Number(payload?._testPollDelayMs) >= 0 ? Number(payload._testPollDelayMs) : 100;
              for (let i = 0; i < maxPoll; i++) {
                const curId = getSessionIdFromLocation() || '';
                if (curId && curId !== prevConvId && curId !== '__new__') {
                  createdConversationId = curId;
                  break;
                }
                if (pollGap > 0) await new Promise((r) => setTimeout(r, pollGap));
              }
              if (createdConversationId && appliedDraftModelRes?.ok) {
                touchIsolatedSelectedModel(createdConversationId, {
                  model: String(appliedDraftModelRes.model || ''),
                  selectedModelId: String(appliedDraftModelRes.selectedModelId || ''),
                  orchestrator: Boolean(appliedDraftModelRes.orchestrator),
                  plannerModelId: String(appliedDraftModelRes.plannerModelId || ''),
                  plannerValue: Number(appliedDraftModelRes.plannerValue || 0)
                });
              }
              actionOutcome = {
                ...sendRes,
                createdConversationId,
                projectId: draftProjectId
              };
            }
          }
        }
      } catch (err) {
        actionThrown = err;
      } finally {
        if (payload?.restoreDesktop !== false) {
          try {
            const curId = getSessionIdFromLocation() || '';
            if (prevConvId) {
              if (curId !== prevConvId) {
                await new Promise((r) => setTimeout(r, 60));
                let r = await executeMobileActionCore('switch-conversation', { id: prevConvId });
                if (!r?.ok) {
                  r = await switchToConversationInternal(prevConvId);
                }
                if (r && r.ok === false) {
                  restoreDesktopOk = false;
                  restoreDesktopError = String(r.error || '未能恢复桌面原会话');
                }
              }
            } else {
              const curPid = parseProjectIdFromHref(String(location?.search || ''));
              if (curId || curPid !== prevProjectId) {
                await new Promise((r) => setTimeout(r, 60));
                const r = await executeMobileActionCore('new-conversation', { projectId: prevProjectId });
                if (r && r.ok === false) {
                  restoreDesktopOk = false;
                  restoreDesktopError = String(r.error || '未能恢复桌面原新对话页');
                }
              }
            }
          } catch (restoreErr) {
            restoreDesktopOk = false;
            restoreDesktopError = String(restoreErr?.message || restoreErr || '恢复桌面窗口异常');
          }
        }
        mobileBgSwitchDepth = Math.max(0, mobileBgSwitchDepth - 1);
      }
      if (actionThrown) {
        return {
          ok: false,
          error: String(actionThrown?.message || actionThrown || '发送消息异常'),
          restoreDesktopOk,
          ...(restoreDesktopError ? { restoreDesktopError } : {})
        };
      }
      return {
        ...(actionOutcome || { ok: false, error: '未知错误' }),
        restoreDesktopOk,
        ...(restoreDesktopError ? { restoreDesktopError } : {})
      };
    }

    const needsSwitch = Boolean(
      scopedActions.includes(action) &&
      reqConvId &&
      reqConvId !== '__new__' &&
      reqConvId !== prevConvId
    );

    if (!needsSwitch) {
      return await executeMobileActionCore(action, payload);
    }

    mobileBgSwitchDepth += 1;
    try {
      const needsLongerSwitchWait = action === 'select-model' || action === 'revert-message' || action === 'edit-sent-message';
      const swMaxWait = needsLongerSwitchWait ? 450 : 240;
      const sw = await switchToConversationInternal(reqConvId, { fastSwitch: true, maxWaitMs: swMaxWait });
      if (!sw?.ok) return sw;
      if (action === 'respond-prompt' && typeof waitForVerifiedNavigationState === 'function') {
        await waitForVerifiedNavigationState('switch', reqConvId, 1200).catch(() => {});
        await new Promise((r) => setTimeout(r, 60));
      } else {
        await waitForComposerReadyAfterSwitch(reqConvId, needsLongerSwitchWait ? 600 : 240);
      }

      return await executeMobileActionCore(action, { ...payload, _isBackgroundSwitch: true });
    } finally {
      try {
        if (prevConvId && prevConvId !== reqConvId && payload?.restoreDesktop !== false) {
          await new Promise((r) => setTimeout(r, 60));
          await switchToConversationInternal(prevConvId, { fastSwitch: true, maxWaitMs: 120 }).catch(() => {});
        }
      } finally {
        mobileBgSwitchDepth = Math.max(0, mobileBgSwitchDepth - 1);
      }
    }
  }

  // ==================== 桌面端左侧自定义项目分组（方案 A：原生级接管融合视图，与远程端共用 project-groups.json） ====================
  const SIDEBAR_PGRP_LS_KEY = 'ag_suite_sidebar_project_groups_v1';
  const SIDEBAR_PGRP_NATIVE_VIEW_LS_KEY = 'ag_suite_pgrp_native_view_v1';
  const SIDEBAR_PGRP_EXPANDED_PROJS_LS_KEY = 'ag_suite_pgrp_expanded_projs_v1';
  const SIDEBAR_PGRP_SECTION_ID = 'ag-sidebar-project-groups-section';
  const SIDEBAR_PGRP_STYLE_ID = 'ag-sidebar-project-groups-style';
  const SIDEBAR_PGRP_MENU_ID = 'ag-pgrp-action-menu';
  const SIDEBAR_PGRP_MODAL_ID = 'ag-pgrp-modal-backdrop';

  const sidebarProjectGroupsState = {
    loaded: false,
    hydratedFromHost: false,
    hydratePromise: null,
    explicitCleared: false,
    rev: 0,
    updatedAt: 0,
    sectionCollapsed: false,
    nativeFallbackView: false,
    groups: [],
    expandedProjectIds: new Set(),
    collapsedProjectIds: new Set(),
    catalogProjects: [],
    catalogConvs: [],
    catalogLoadedAt: 0,
    projectConvLimitMap: new Map(),
    lastRenderSig: '',
    saveTimer: null
  };

  function normalizeDesktopProjectGroupsPayload(raw) {
    const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    const rawGroups = Array.isArray(src.groups) ? src.groups : [];
    const groups = [];
    const seenIds = new Set();
    const assigned = new Set();
    for (const item of rawGroups) {
      if (groups.length >= 100) break;
      if (!item || typeof item !== 'object') continue;
      const name = String(item.name || '').trim().slice(0, 40);
      if (!name) continue;
      let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
      if (!id || seenIds.has(id)) id = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      seenIds.add(id);
      const pids = [];
      for (const pv of (Array.isArray(item.projectIds) ? item.projectIds : [])) {
        if (pids.length >= 500) break;
        const pid = String(pv || '').trim().slice(0, 160);
        if (!pid || pid === 'ungrouped' || assigned.has(pid)) continue;
        assigned.add(pid);
        pids.push(pid);
      }
      groups.push({ id, name, collapsed: Boolean(item.collapsed), projectIds: pids });
    }
    return {
      version: 1,
      updatedAt: Number(src.updatedAt) > 0 ? Number(src.updatedAt) : 0,
      sectionCollapsed: Boolean(src.sectionCollapsed),
      groups
    };
  }

  function loadSidebarProjectGroupsFromLocalStorage() {
    if (sidebarProjectGroupsState.loaded) return;
    sidebarProjectGroupsState.loaded = true;
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SIDEBAR_PGRP_LS_KEY) : '';
      if (raw) {
        const parsed = normalizeDesktopProjectGroupsPayload(JSON.parse(raw));
        sidebarProjectGroupsState.sectionCollapsed = parsed.sectionCollapsed;
        sidebarProjectGroupsState.groups = parsed.groups;
        sidebarProjectGroupsState.updatedAt = parsed.updatedAt;
      }
    } catch {}
    try {
      const nv = typeof localStorage !== 'undefined' ? localStorage.getItem(SIDEBAR_PGRP_NATIVE_VIEW_LS_KEY) : '';
      sidebarProjectGroupsState.nativeFallbackView = nv === '1';
    } catch {}
    try {
      const expRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(SIDEBAR_PGRP_EXPANDED_PROJS_LS_KEY) : '';
      if (expRaw) {
        const parsedExp = JSON.parse(expRaw);
        if (Array.isArray(parsedExp)) {
          sidebarProjectGroupsState.expandedProjectIds = new Set(parsedExp.map((x) => String(x || '').trim()).filter(Boolean));
        } else if (parsedExp && typeof parsedExp === 'object') {
          if (Array.isArray(parsedExp.expanded)) {
            sidebarProjectGroupsState.expandedProjectIds = new Set(parsedExp.expanded.map((x) => String(x || '').trim()).filter(Boolean));
          }
          if (Array.isArray(parsedExp.collapsed)) {
            sidebarProjectGroupsState.collapsedProjectIds = new Set(parsedExp.collapsed.map((x) => String(x || '').trim()).filter(Boolean));
          }
        }
      }
    } catch {}
  }

  function persistSidebarExpandedProjectsMemory() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SIDEBAR_PGRP_EXPANDED_PROJS_LS_KEY, JSON.stringify({
          expanded: Array.from(sidebarProjectGroupsState.expandedProjectIds),
          collapsed: Array.from(sidebarProjectGroupsState.collapsedProjectIds)
        }));
      }
    } catch {}
  }

  function buildSidebarProjectGroupsPayload() {
    return {
      version: 1,
      updatedAt: sidebarProjectGroupsState.updatedAt || Date.now(),
      sectionCollapsed: Boolean(sidebarProjectGroupsState.sectionCollapsed),
      groups: sidebarProjectGroupsState.groups.map((g) => ({
        id: g.id,
        name: g.name,
        collapsed: Boolean(g.collapsed),
        projectIds: [...g.projectIds]
      }))
    };
  }

  function findNativeProjectsContainer(host) {
    if (!host || !host.children) return null;
    for (const ch of host.children) {
      if (!ch || ch.id === SIDEBAR_FOLDERS_SECTION_ID || ch.id === SIDEBAR_PGRP_SECTION_ID) continue;
      if (
        ch.getAttribute?.('data-testid') === 'conversation-list-sidebar'
        || ch.querySelector?.('[data-testid="conversation-list-sidebar"]')
        || ch.querySelector?.('[data-testid="project-header"]')
        || ch.querySelector?.('[data-testid="conversation-row-sidebar"]')
      ) {
        return ch;
      }
    }
    return null;
  }

  function setNativeProjectsContainerHidden(host, hidden) {
    const scope = host || (typeof document !== 'undefined' ? document : null);
    if (!scope) return;
    if (!hidden) {
      scope.querySelectorAll?.('[data-ag-pgrp-hidden]')?.forEach?.((el) => {
        el.removeAttribute?.('data-ag-pgrp-hidden');
      });
      return;
    }
    const nativeBox = host ? findNativeProjectsContainer(host) : null;
    if (nativeBox) {
      nativeBox.setAttribute?.('data-ag-pgrp-hidden', '1');
    }
  }

  function setSidebarProjectGroupsNativeView(forceVal, opts = {}) {
    loadSidebarProjectGroupsFromLocalStorage();
    const next = typeof forceVal === 'boolean' ? forceVal : !sidebarProjectGroupsState.nativeFallbackView;
    sidebarProjectGroupsState.nativeFallbackView = next;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SIDEBAR_PGRP_NATIVE_VIEW_LS_KEY, next ? '1' : '0');
      }
    } catch {}
    if (featureFlags.showProjectGroups === true) {
      syncSidebarProjectGroupsUi({ force: true });
      if (typeof syncSidebarFoldersUi === 'function' && featureFlags.showSidebarFolders === true) {
        syncSidebarFoldersUi({ force: true });
      }
      syncSidebarShortcutBadges();
    }
    if (!opts.silent) {
      showQuickToast(next ? tr('已切回官方原生项目列表', 'Switched to native project list') : tr('已启用项目分组融合视图', 'Project groups view active'));
    }
    return { ok: true, nativeView: next };
  }

  async function saveSidebarProjectGroupsToHostNow(opts = {}) {
    if (disposed) return null;
    if (!window.__AGContextMeterLive?.port || !window.__AGContextMeterLive?.token) return null;
    const payload = buildSidebarProjectGroupsPayload();
    const res = await postToLiveHost('/save-project-groups', { ...payload, allowEmpty: Boolean(opts.allowEmpty) });
    if (res?.ok && res.data && typeof res.data === 'object') {
      const remote = normalizeDesktopProjectGroupsPayload(res.data);
      sidebarProjectGroupsState.groups = remote.groups;
      sidebarProjectGroupsState.sectionCollapsed = remote.sectionCollapsed;
      sidebarProjectGroupsState.updatedAt = remote.updatedAt || Date.now();
      sidebarProjectGroupsState.hydratedFromHost = true;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(SIDEBAR_PGRP_LS_KEY, JSON.stringify(buildSidebarProjectGroupsPayload()));
        }
      } catch {}
      if (featureFlags.showProjectGroups === true) syncSidebarProjectGroupsUi({ force: true });
    }
    return res;
  }

  function persistSidebarProjectGroups(opts = {}) {
    loadSidebarProjectGroupsFromLocalStorage();
    sidebarProjectGroupsState.rev += 1;
    sidebarProjectGroupsState.updatedAt = Date.now();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(SIDEBAR_PGRP_LS_KEY, JSON.stringify(buildSidebarProjectGroupsPayload()));
      }
    } catch {}
    if (sidebarProjectGroupsState.saveTimer) {
      clearTimeout(sidebarProjectGroupsState.saveTimer);
      sidebarProjectGroupsState.saveTimer = null;
    }
    if (opts.syncHost !== false && window.__AGContextMeterLive?.port && window.__AGContextMeterLive?.token) {
      if (opts.immediate) {
        void saveSidebarProjectGroupsToHostNow({ allowEmpty: Boolean(opts.allowEmpty) });
      } else {
        sidebarProjectGroupsState.saveTimer = setTimeout(() => {
          sidebarProjectGroupsState.saveTimer = null;
          void saveSidebarProjectGroupsToHostNow({ allowEmpty: Boolean(opts.allowEmpty) });
        }, 120);
      }
    }
  }

  async function refreshSidebarProjectCatalog() {
    if (disposed || !window.__AGContextMeterLive?.port || !window.__AGContextMeterLive?.token) return null;
    try {
      const res = await postToLiveHost('/get-project-catalog', {});
      if (disposed || !res?.ok) return null;
      if (Array.isArray(res.projects)) sidebarProjectGroupsState.catalogProjects = res.projects;
      if (Array.isArray(res.conversations)) sidebarProjectGroupsState.catalogConvs = res.conversations;
      sidebarProjectGroupsState.catalogLoadedAt = Date.now();
      if (featureFlags.showProjectGroups === true) syncSidebarProjectGroupsUi({ force: true });
      return res;
    } catch {
      return null;
    }
  }

  async function hydrateSidebarProjectGroupsFromHost() {
    if (disposed) return null;
    if (sidebarProjectGroupsState.hydratePromise) return sidebarProjectGroupsState.hydratePromise;
    loadSidebarProjectGroupsFromLocalStorage();
    if (!window.__AGContextMeterLive?.port || !window.__AGContextMeterLive?.token) return null;
    const task = (async () => {
      try {
        const [grpRes] = await Promise.all([
          postToLiveHost('/get-project-groups', {}),
          refreshSidebarProjectCatalog()
        ]);
        if (disposed) return null;
        if (grpRes?.ok && grpRes.data && typeof grpRes.data === 'object') {
          const remote = normalizeDesktopProjectGroupsPayload(grpRes.data);
          sidebarProjectGroupsState.hydratedFromHost = true;
          sidebarProjectGroupsState.sectionCollapsed = remote.sectionCollapsed;
          sidebarProjectGroupsState.groups = remote.groups;
          sidebarProjectGroupsState.updatedAt = remote.updatedAt || Date.now();
          sidebarProjectGroupsState.rev += 1;
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(SIDEBAR_PGRP_LS_KEY, JSON.stringify(buildSidebarProjectGroupsPayload()));
            }
          } catch {}
          if (featureFlags.showProjectGroups === true) syncSidebarProjectGroupsUi({ force: true });
          return remote;
        }
      } catch {} finally {
        if (sidebarProjectGroupsState.hydratePromise === task) sidebarProjectGroupsState.hydratePromise = null;
      }
      return null;
    })();
    sidebarProjectGroupsState.hydratePromise = task;
    return task;
  }

  function createSidebarProjectGroup(rawName, opts = {}) {
    loadSidebarProjectGroupsFromLocalStorage();
    const name = String(rawName || '').trim().slice(0, 40);
    if (!name) return { ok: false, error: tr('请输入分组名称', 'Please enter a group name') };
    if (sidebarProjectGroupsState.groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: tr('已存在同名分组', 'A group with this name already exists') };
    }
    const id = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const initPids = Array.isArray(opts.projectIds) ? opts.projectIds.map((x) => String(x || '').trim()).filter(Boolean) : [];
    const initSet = new Set(initPids);
    for (const g of sidebarProjectGroupsState.groups) {
      g.projectIds = g.projectIds.filter((pid) => !initSet.has(pid));
    }
    const group = { id, name, collapsed: false, projectIds: initPids };
    sidebarProjectGroupsState.groups.push(group);
    sidebarProjectGroupsState.sectionCollapsed = false;
    sidebarProjectGroupsState.nativeFallbackView = false;
    persistSidebarProjectGroups({ immediate: true });
    syncSidebarProjectGroupsUi({ force: true });
    return { ok: true, group: { ...group, projectIds: [...group.projectIds] } };
  }

  function renameSidebarProjectGroup(groupId, rawName) {
    loadSidebarProjectGroupsFromLocalStorage();
    const grp = sidebarProjectGroupsState.groups.find((g) => g.id === groupId);
    if (!grp) return { ok: false, error: tr('分组不存在', 'Group not found') };
    const name = String(rawName || '').trim().slice(0, 40);
    if (!name) return { ok: false, error: tr('请输入分组名称', 'Please enter a group name') };
    if (sidebarProjectGroupsState.groups.some((g) => g.id !== groupId && g.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: tr('已存在同名分组', 'A group with this name already exists') };
    }
    grp.name = name;
    persistSidebarProjectGroups({ immediate: true });
    syncSidebarProjectGroupsUi({ force: true });
    return { ok: true };
  }

  function deleteSidebarProjectGroup(groupId) {
    loadSidebarProjectGroupsFromLocalStorage();
    const idx = sidebarProjectGroupsState.groups.findIndex((g) => g.id === groupId);
    if (idx < 0) return { ok: false };
    sidebarProjectGroupsState.groups.splice(idx, 1);
    const isCleared = sidebarProjectGroupsState.groups.length === 0;
    sidebarProjectGroupsState.explicitCleared = isCleared;
    persistSidebarProjectGroups({ immediate: true, allowEmpty: isCleared });
    syncSidebarProjectGroupsUi({ force: true });
    return { ok: true };
  }

  function moveSidebarProjectGroup(groupId, delta) {
    loadSidebarProjectGroupsFromLocalStorage();
    const idx = sidebarProjectGroupsState.groups.findIndex((g) => g.id === groupId);
    const nextIdx = idx + (Number(delta) < 0 ? -1 : 1);
    if (idx < 0 || nextIdx < 0 || nextIdx >= sidebarProjectGroupsState.groups.length) return { ok: false };
    const [item] = sidebarProjectGroupsState.groups.splice(idx, 1);
    sidebarProjectGroupsState.groups.splice(nextIdx, 0, item);
    persistSidebarProjectGroups({ immediate: true });
    syncSidebarProjectGroupsUi({ force: true });
    return { ok: true };
  }

  function setSidebarProjectGroupProjects(groupId, projectIds = []) {
    loadSidebarProjectGroupsFromLocalStorage();
    const grp = sidebarProjectGroupsState.groups.find((g) => g.id === groupId);
    if (!grp) return { ok: false };
    const clean = [];
    const seen = new Set();
    for (const pv of (Array.isArray(projectIds) ? projectIds : [])) {
      const pid = String(pv || '').trim();
      if (!pid || pid === 'ungrouped' || seen.has(pid)) continue;
      seen.add(pid);
      clean.push(pid);
    }
    for (const g of sidebarProjectGroupsState.groups) {
      if (g.id !== groupId) g.projectIds = g.projectIds.filter((pid) => !seen.has(pid));
    }
    grp.projectIds = clean;
    grp.collapsed = false;
    persistSidebarProjectGroups({ immediate: true });
    syncSidebarProjectGroupsUi({ force: true });
    return { ok: true };
  }

  function assignDesktopProjectToGroup(pid, targetGroupId = '') {
    loadSidebarProjectGroupsFromLocalStorage();
    const cleanPid = String(pid || '').trim();
    if (!cleanPid || cleanPid === 'ungrouped') return { ok: false };
    for (const g of sidebarProjectGroupsState.groups) {
      g.projectIds = g.projectIds.filter((x) => x !== cleanPid);
    }
    if (targetGroupId) {
      const target = sidebarProjectGroupsState.groups.find((g) => g.id === targetGroupId);
      if (!target) return { ok: false };
      target.projectIds.unshift(cleanPid);
      target.collapsed = false;
    }
    persistSidebarProjectGroups({ immediate: true });
    syncSidebarProjectGroupsUi({ force: true });
    return { ok: true };
  }

  function toggleSidebarProjectGroupsSectionCollapsed() {
    loadSidebarProjectGroupsFromLocalStorage();
    sidebarProjectGroupsState.sectionCollapsed = !sidebarProjectGroupsState.sectionCollapsed;
    persistSidebarProjectGroups({ immediate: true });
    syncSidebarProjectGroupsUi({ force: true });
  }

  function toggleSidebarProjectGroupCollapsed(groupId) {
    loadSidebarProjectGroupsFromLocalStorage();
    const grp = sidebarProjectGroupsState.groups.find((g) => g.id === groupId);
    if (!grp) return;
    grp.collapsed = !grp.collapsed;
    persistSidebarProjectGroups();
    syncSidebarProjectGroupsUi({ force: true });
  }

  function closeSidebarProjectGroupPopovers(keepModal = false) {
    if (typeof document === 'undefined') return;
    safeRemove(document.getElementById(SIDEBAR_PGRP_MENU_ID));
    if (!keepModal) safeRemove(document.getElementById(SIDEBAR_PGRP_MODAL_ID));
  }

  function clearSidebarProjectGroupsUi() {
    closeSidebarProjectGroupPopovers(false);
    sidebarProjectGroupsState.lastRenderSig = '';
    if (sidebarProjectGroupsState.saveTimer) {
      clearTimeout(sidebarProjectGroupsState.saveTimer);
      sidebarProjectGroupsState.saveTimer = null;
    }
    if (typeof document !== 'undefined') {
      setNativeProjectsContainerHidden(null, false);
      safeRemove(document.getElementById(SIDEBAR_PGRP_SECTION_ID));
      safeRemove(document.getElementById(SIDEBAR_PGRP_STYLE_ID));
      syncSidebarShortcutBadges();
    }
  }

  function ensureSidebarProjectGroupsStyles() {
    if (typeof document === 'undefined' || !document.head || document.getElementById(SIDEBAR_PGRP_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = SIDEBAR_PGRP_STYLE_ID;
    style.textContent = `
      [data-ag-pgrp-hidden="1"]{display:none!important}
      #${SIDEBAR_PGRP_SECTION_ID}{box-sizing:border-box;display:flex;flex-direction:column;gap:1px;padding:4px 8px 8px 8px;flex:1 1 auto;min-height:0;overflow-y:auto;scrollbar-width:thin;font-size:14px}
      #${SIDEBAR_PGRP_SECTION_ID}[data-view-mode="native"]{flex:0 0 auto;min-height:auto;overflow:visible;padding:2px 8px 0 8px}
      #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="dark"]{color:rgba(244,244,245,.92)}
      #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="light"]{color:#18181b}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-hdr{display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;height:24px;padding:0 6px 0 8px;user-select:none;flex-shrink:0}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-hdr-toggle{display:inline-flex;align-items:center;gap:2px;min-width:0;border:none;background:transparent;color:inherit;padding:0;margin:0;cursor:pointer;font-size:12px;font-weight:450;line-height:16px;opacity:.5;outline:none!important;box-shadow:none!important;--tw-ring-shadow:0 0 #0000!important;transition:opacity .14s ease}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-hdr-toggle:hover{opacity:.85}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-hdr-acts{display:inline-flex;align-items:center;gap:2px}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-mode-btn{display:inline-flex;align-items:center;gap:3px;height:20px;padding:0 6px;border-radius:6px;border:none;background:transparent;color:inherit;font-size:11.5px;line-height:16px;font-weight:500;opacity:.62;cursor:pointer;transition:background-color .14s ease,opacity .14s ease,color .14s ease}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-mode-btn:hover{opacity:1;background:rgba(128,128,128,.14)}
      #${SIDEBAR_PGRP_SECTION_ID}[data-view-mode="native"] .ag-pg-mode-btn{opacity:1;color:var(--ag-effective-accent,#a78bfa);background:var(--ag-accent-bg,rgba(167,139,250,.14))}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;border:none;background:transparent;color:inherit;opacity:.65;cursor:pointer;padding:0;transition:background-color .14s ease,opacity .14s ease,color .14s ease}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-icon-btn:hover{opacity:1;background:rgba(128,128,128,.14)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-empty{padding:5px 8px 6px 8px;font-size:12.5px;line-height:18px;opacity:.52;cursor:pointer}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-empty:hover{opacity:.85;color:var(--ag-effective-accent,#a78bfa)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-group{margin-top:3px}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-group.is-ungrouped-grp{margin-top:6px;padding-top:4px;border-top:1px dashed rgba(128,128,128,.16)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-grow{position:relative;display:flex;align-items:center;gap:5px;min-height:26px;padding:3px 6px 3px 8px;border-radius:7px;cursor:pointer;font-size:12.5px;line-height:18px;font-weight:500;user-select:none;transition:background-color .12s ease}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-grow:hover{background:rgba(128,128,128,.09)}
      #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="dark"] .ag-pg-grow:hover{background:rgba(255,255,255,.06)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-caret{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;opacity:.52;flex-shrink:0;transition:transform .14s ease}
      #${SIDEBAR_PGRP_SECTION_ID} [data-collapsed="true"]>.ag-pg-caret{transform:rotate(-90deg)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-gname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.72}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-cnt{font-size:11.5px;line-height:16px;opacity:.45;padding:0 2px;flex-shrink:0;font-variant-numeric:tabular-nums}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-more{display:none;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;border:none;background:transparent;color:inherit;opacity:.65;cursor:pointer;flex-shrink:0;padding:0}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-grow:hover .ag-pg-more,#${SIDEBAR_PGRP_SECTION_ID} .ag-pg-prow:hover .ag-pg-more,#${SIDEBAR_PGRP_SECTION_ID} .ag-pg-more:focus-visible{display:inline-flex}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-more:hover{opacity:1;background:rgba(128,128,128,.16)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-projs{display:flex;flex-direction:column;gap:1px;padding-left:6px}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-group.is-ungrouped-grp .ag-pg-projs{padding-left:0}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-prow{position:relative;display:flex;align-items:center;gap:6px;min-height:32px;padding:5px 8px;margin:1px 0;border-radius:8px;cursor:pointer;font-size:14px;line-height:20px;font-weight:500;user-select:none;transition:background-color .12s ease}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-prow:hover{background:rgba(128,128,128,.09)}
      #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="dark"] .ag-pg-prow:hover{background:rgba(255,255,255,.06)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-picon{display:inline-flex;align-items:center;opacity:.68;flex-shrink:0}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-pname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-pnew{display:none;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;border:none;background:transparent;color:inherit;opacity:.65;cursor:pointer;flex-shrink:0;padding:0;font-size:14px}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-prow:hover .ag-pg-pnew,#${SIDEBAR_PGRP_SECTION_ID} .ag-pg-pnew:focus-visible{display:inline-flex}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-pnew:hover{opacity:1;background:var(--ag-accent-bg,rgba(167,139,250,.14));color:var(--ag-effective-accent,#a78bfa)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-convs{display:flex;flex-direction:column;gap:1px;padding:1px 0 3px 0}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow{position:relative;display:flex;flex-direction:row;align-items:center;gap:5px;min-height:32px;margin:1px 0 1px 18px;padding:5px 8px 5px 10px;border-radius:8px;cursor:pointer;font-size:14px;line-height:20px;font-weight:400;transition:background-color .12s ease}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow-main{display:flex;align-items:center;gap:5px;min-width:0;width:100%}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow-main > .ag-sf-ctitle{flex:0 1 auto;min-width:0}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow-main > .ag-sf-cstatus{margin-left:auto}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-sf-ftags{display:inline-flex;flex-wrap:nowrap;align-items:center;gap:3px;min-width:0;max-width:44%;flex-shrink:0;overflow:hidden;pointer-events:none}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-sf-ftag{display:inline-flex;align-items:center;gap:2.5px;min-width:0;max-width:74px;height:16px;padding:0 5px;border-radius:999px;font-size:10px;line-height:14px;font-weight:500;flex-shrink:0;background:var(--ag-accent-bg,rgba(167,139,250,.14));border:1px solid var(--ag-accent-border,rgba(167,139,250,.32));color:var(--ag-effective-accent,#a78bfa)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-sf-ftag-ico{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;opacity:.85}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-sf-ftag-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="light"] .ag-sf-ftag{color:var(--ag-effective-accent,#7c3aed)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow:hover{background:rgba(128,128,128,.09)}
      #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="dark"] .ag-pg-crow:hover{background:rgba(255,255,255,.06)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-active="true"]{background:var(--ag-accent-bg,rgba(167,139,250,.14));font-weight:500}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-active="true"] .ag-sf-ftag{background:rgba(255,255,255,.10)}
      #${SIDEBAR_PGRP_SECTION_ID}[data-ag-theme="light"] .ag-pg-crow[data-active="true"] .ag-sf-ftag{background:rgba(255,255,255,.88)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-active="true"]::before{content:"";position:absolute;left:2px;top:6px;bottom:6px;width:2.5px;border-radius:2px;background:var(--ag-effective-accent,#a78bfa)}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-unread="true"] .ag-sf-ctitle{font-weight:500}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-more-convs{display:flex;align-items:center;gap:6px;width:calc(100% - 18px);box-sizing:border-box;min-height:26px;margin:2px 0 2px 18px;padding:4px 10px;border:none;border-radius:7px;background:transparent;color:inherit;opacity:.62;font-size:12px;line-height:17px;text-align:left;cursor:pointer;transition:background-color .12s ease,color .12s ease,opacity .12s ease}
      #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-more-convs:hover{opacity:1;background:var(--ag-accent-bg,rgba(167,139,250,.14));color:var(--ag-effective-accent,#a78bfa)}
      html[data-ag-cmd-down="1"] #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut] .ag-sf-cstatus{display:none!important}
      html[data-ag-cmd-down="1"] #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut]::after{position:absolute;right:8px;top:6px;margin-left:0}
      html[data-ag-cmd-down="1"] #${SIDEBAR_PGRP_SECTION_ID} .ag-pg-crow[data-ag-shortcut] .ag-pg-crow-main{padding-right:26px;box-sizing:border-box}
      #${SIDEBAR_PGRP_MENU_ID}{position:fixed;z-index:2147483000;min-width:184px;max-width:250px;border-radius:10px;padding:6px;border:1px solid rgba(128,128,128,.22);box-shadow:0 12px 32px rgba(0,0,0,.22);font-size:13.5px;backdrop-filter:blur(12px)}
      #${SIDEBAR_PGRP_MENU_ID}[data-ag-theme="dark"]{background:rgba(24,24,27,.97);color:#f4f4f5;border-color:rgba(255,255,255,.14);box-shadow:0 14px 36px rgba(0,0,0,.45)}
      #${SIDEBAR_PGRP_MENU_ID}[data-ag-theme="light"]{background:rgba(255,255,255,.97);color:#18181b;border-color:rgba(0,0,0,.12);box-shadow:0 12px 30px rgba(0,0,0,.14)}
      #${SIDEBAR_PGRP_MENU_ID} button{display:flex;align-items:center;gap:8px;width:100%;text-align:left;border:none;background:transparent;color:inherit;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:13.5px;line-height:19px}
      #${SIDEBAR_PGRP_MENU_ID} button:hover{background:rgba(128,128,128,.12)}
      #${SIDEBAR_PGRP_MENU_ID} button.checked{background:var(--ag-accent-bg,rgba(167,139,250,.14));color:var(--ag-effective-accent,#a78bfa);font-weight:500}
      #${SIDEBAR_PGRP_MENU_ID} button.danger{color:#f87171}
      #${SIDEBAR_PGRP_MENU_ID} button.danger:hover{background:rgba(248,113,113,.14)}
      #${SIDEBAR_PGRP_MODAL_ID}{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.46);display:flex;align-items:center;justify-content:center;padding:16px}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-modal{width:100%;max-width:400px;border-radius:12px;padding:16px;border:1px solid rgba(128,128,128,.22);display:flex;flex-direction:column;gap:10px}
      #${SIDEBAR_PGRP_MODAL_ID}[data-ag-theme="dark"] .ag-pg-modal{background:#18181b;color:#f4f4f5}
      #${SIDEBAR_PGRP_MODAL_ID}[data-ag-theme="light"] .ag-pg-modal{background:#ffffff;color:#18181b}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-input{width:100%;box-sizing:border-box;padding:8px 10px;border-radius:8px;border:1px solid rgba(128,128,128,.32);background:var(--ag-bg-input,rgba(128,128,128,.08));color:inherit;font-size:13.5px;outline:none}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-input:focus{border-color:var(--ag-effective-accent,#a78bfa)}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-list{max-height:240px;overflow-y:auto;border:1px solid rgba(128,128,128,.2);border-radius:8px;padding:4px;display:flex;flex-direction:column;gap:2px}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-chk{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:13px}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-chk:hover{background:rgba(128,128,128,.12)}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-chk input{accent-color:var(--ag-effective-accent,#a78bfa)}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-foot{display:flex;justify-content:flex-end;gap:8px}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-btn{padding:6px 14px;border-radius:7px;font-size:13px;cursor:pointer;border:1px solid rgba(128,128,128,.28);background:transparent;color:inherit}
      #${SIDEBAR_PGRP_MODAL_ID} .ag-pg-btn.primary{border-color:var(--ag-accent-border,rgba(167,139,250,.34));background:var(--ag-accent-bg,rgba(167,139,250,.14));color:var(--ag-effective-accent,#a78bfa);font-weight:600}
    `;
    document.head.appendChild(style);
  }

  function collectDesktopMergedProjectsAndConvs() {
    const projById = new Map();
    const convsByProj = new Map();
    const seenConvByProj = new Map();
    const addProject = (id, name) => {
      const cleanId = String(id || '').trim();
      if (!cleanId || cleanId === 'ungrouped' || cleanId === 'default' || cleanId === 'pinned') return null;
      const existing = projById.get(cleanId);
      const cleanName = String(name || '').trim();
      if (existing) {
        if (cleanName && (!existing.name || existing.name === existing.id)) existing.name = cleanName;
        return existing;
      }
      const p = { id: cleanId, name: cleanName || cleanId };
      projById.set(cleanId, p);
      return p;
    };
    const addConv = (pid, conv) => {
      const cleanPid = String(pid || '').trim();
      const cid = String(conv?.id || '').trim();
      if (!cleanPid || cleanPid === 'ungrouped' || !cid) return;
      if (conv?.archived === true || conv?.isSubagent === true || Boolean(conv?.parentConversationId) || sidebarArchivedConvIds.has(cid) || sidebarHiddenSubagentIds.has(cid)) return;
      if (!convsByProj.has(cleanPid)) {
        convsByProj.set(cleanPid, []);
        seenConvByProj.set(cleanPid, new Set());
      }
      const seen = seenConvByProj.get(cleanPid);
      if (seen.has(cid)) return;
      seen.add(cid);
      convsByProj.get(cleanPid).push({
        id: cid,
        title: String(conv.title || '').trim(),
        mtime: Number(conv.mtime || 0)
      });
    };

    try {
      const liveGroups = collectSidebarProjectGroups(120)?.projectGroups || [];
      for (const lg of liveGroups) {
        const pid = String(lg?.id || '').trim();
        if (!pid || isSyntheticSidebarProjectId(pid)) continue;
        addProject(pid, lg.name || pid);
        for (const c of (Array.isArray(lg.conversations) ? lg.conversations : [])) {
          addConv(pid, { id: c.id, title: c.title, mtime: cascadeSummaryMap.get(c.id)?.mtime || 0 });
        }
      }
    } catch {}

    for (const p of sidebarProjectGroupsState.catalogProjects) {
      if (p && p.id && p.archived !== true) {
        addProject(p.id, p.name || p.id);
        if (Array.isArray(p.conversations)) {
          for (const c of p.conversations) {
            if (c && c.id && c.archived !== true && c.isSubagent !== true && !c.parentConversationId) {
              addConv(p.id, { id: c.id, title: c.title, mtime: Number(c.mtime || c.updatedAtMs || 0) });
            }
          }
        }
      }
    }
    for (const c of sidebarProjectGroupsState.catalogConvs) {
      if (!c || !c.id || !c.projectId) continue;
      if (c.archived === true || c.isSubagent === true || Boolean(c.parentConversationId) || sidebarArchivedConvIds.has(c.id) || sidebarHiddenSubagentIds.has(c.id)) continue;
      addProject(c.projectId, c.projectName || c.projectId);
      addConv(c.projectId, { id: c.id, title: c.title, mtime: Number(c.mtime || 0) });
    }
    for (const sum of cascadeSummaryMap.values()) {
      if (!sum || !sum.id || sum.archived === true || sidebarArchivedConvIds.has(sum.id) || sidebarHiddenSubagentIds.has(sum.id)) continue;
      const pid = String(sum?.projectId || '').trim();
      if (!pid || isSyntheticSidebarProjectId(pid)) continue;
      addProject(pid, sum.project || pid);
      addConv(pid, { id: sum.id, title: sum.title, mtime: Number(sum.mtime || 0) });
    }
    for (const list of convsByProj.values()) {
      list.sort((a, b) => (Number(b.mtime || 0) - Number(a.mtime || 0)));
    }
    return {
      projects: Array.from(projById.values()),
      projById,
      convsByProj
    };
  }

  function collectDesktopKnownProjects() {
    return collectDesktopMergedProjectsAndConvs().projects;
  }

  function handleSidebarProjectGroupsContextMenu(ev) {
    if (disposed || featureFlags.showProjectGroups !== true || sidebarProjectGroupsState.nativeFallbackView || typeof document === 'undefined') return false;
    const t = (ev?.target && ev.target.nodeType === 1) ? ev.target : ev?.target?.parentElement;
    if (!t) return false;
    if (t.closest?.(`#${SIDEBAR_PGRP_MENU_ID}, #${SIDEBAR_PGRP_MODAL_ID}`)) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      return true;
    }
    const sec = document.getElementById(SIDEBAR_PGRP_SECTION_ID);
    if (!sec || !sec.contains?.(t)) return false;
    const convRow = t.closest?.('.ag-pg-crow');
    if (convRow) {
      const cid = convRow.getAttribute('data-cid') || '';
      if (cid) {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        openFolderConvContextMenu(cid, '', { clientX: Number(ev.clientX) || 0, clientY: Number(ev.clientY) || 0 });
        return true;
      }
    }
    const grpRow = t.closest?.('.ag-pg-grow');
    if (grpRow) {
      const gid = grpRow.getAttribute('data-gid') || '';
      if (gid && gid !== '__ungrouped__') {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        openDesktopProjectGroupMenu(gid, grpRow);
        return true;
      }
    }
    const projRow = t.closest?.('.ag-pg-prow');
    if (projRow) {
      const pid = projRow.getAttribute('data-pid') || '';
      if (pid) {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        openDesktopProjectMoveMenu(pid, projRow);
        return true;
      }
    }
    return false;
  }

  function openDesktopProjectMoveMenu(pid, anchorEl) {
    if (typeof document === 'undefined' || !pid) return;
    closeSidebarProjectGroupPopovers(true);
    const menu = document.createElement('div');
    menu.id = SIDEBAR_PGRP_MENU_ID;
    menu.setAttribute('data-ag-theme', resolveSidebarFolderTheme());
    const curGroup = sidebarProjectGroupsState.groups.find((g) => g.projectIds.includes(pid));
    menu.innerHTML = `<div class="ag-sf-pop-title">${escapeHtml(tr('移至项目分组', 'Move to project group'))}</div>`
      + sidebarProjectGroupsState.groups.map((g) => {
          const isCur = Boolean(curGroup && curGroup.id === g.id);
          return `<button type="button" class="${isCur ? 'checked' : ''}" data-pmv="${escapeHtml(g.id)}">${isCur ? '✓ ' : ''}${escapeHtml(g.name)}</button>`;
        }).join('')
      + (curGroup ? `<button type="button" data-pmv="__none__">${escapeHtml(tr('移出分组（放回未分组）', 'Remove from group'))}</button>` : '');
    const rect = anchorEl?.getBoundingClientRect?.() || { left: 80, bottom: 100 };
    menu.style.left = `${Math.min(Math.max(8, rect.left), (window.innerWidth || 1200) - 200)}px`;
    menu.style.top = `${Math.min(Math.max(8, rect.bottom + 4), (window.innerHeight || 800) - 220)}px`;
    menu.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('[data-pmv]');
      if (!btn) return;
      ev.stopPropagation();
      const targetGid = btn.getAttribute('data-pmv') || '';
      closeSidebarProjectGroupPopovers(true);
      assignDesktopProjectToGroup(pid, targetGid === '__none__' ? '' : targetGid);
    });
    document.body.appendChild(menu);
  }

  function openDesktopProjectGroupModal(opts = {}) {
    if (typeof document === 'undefined') return;
    closeSidebarProjectGroupPopovers(false);
    if (!sidebarProjectGroupsState.catalogProjects.length) void refreshSidebarProjectCatalog();
    const mode = opts.mode || 'create';
    const existing = mode !== 'create' ? sidebarProjectGroupsState.groups.find((g) => g.id === opts.groupId) : null;
    if (mode !== 'create' && !existing) return;
    const theme = resolveSidebarFolderTheme();
    const projects = collectDesktopKnownProjects();
    const checkedSet = new Set(existing ? existing.projectIds : []);
    const bd = document.createElement('div');
    bd.id = SIDEBAR_PGRP_MODAL_ID;
    bd.setAttribute('data-ag-theme', theme);
    const title = mode === 'create' ? tr('新建项目分组', 'New Project Group') : (mode === 'rename' ? tr('重命名分组', 'Rename Group') : tr('管理组内项目', 'Manage Group Projects'));
    const showName = mode === 'create' || mode === 'rename';
    const showList = mode === 'create' || mode === 'manage';
    bd.innerHTML = `<div class="ag-pg-modal" role="dialog" aria-modal="true">`
      + `<div style="font-size:14.5px;font-weight:600">${escapeHtml(title)}</div>`
      + (showName ? `<input class="ag-pg-input" id="ag-pg-name-in" type="text" maxlength="40" placeholder="${escapeHtml(tr('输入分组名称…', 'Group name...'))}" value="${escapeHtml(existing?.name || '')}" />` : '')
      + (showList ? `<div class="ag-pg-list" id="ag-pg-proj-list">${projects.length ? projects.map((p) => `<label class="ag-pg-chk"><input type="checkbox" value="${escapeHtml(p.id)}"${checkedSet.has(p.id) ? ' checked' : ''} /><span>${escapeHtml(p.name)}</span></label>`).join('') : `<div style="padding:8px;opacity:.6;font-size:12px">${escapeHtml(tr('暂未发现项目，稍后自动同步', 'No projects found yet'))}</div>`}</div>` : '')
      + `<div id="ag-pg-err" style="font-size:12px;color:#f87171;display:none"></div>`
      + `<div class="ag-pg-foot"><button type="button" class="ag-pg-btn" data-pg-close="1">${escapeHtml(tr('取消', 'Cancel'))}</button><button type="button" class="ag-pg-btn primary" id="ag-pg-ok">${escapeHtml(tr('保存', 'Save'))}</button></div>`
      + `</div>`;
    bd.addEventListener('click', (ev) => {
      if (ev.target === bd || ev.target?.closest?.('[data-pg-close]')) closeSidebarProjectGroupPopovers(false);
    });
    document.body.appendChild(bd);
    const inp = bd.querySelector('#ag-pg-name-in');
    const errEl = bd.querySelector('#ag-pg-err');
    const submit = () => {
      const selected = showList ? Array.from(bd.querySelectorAll('#ag-pg-proj-list input:checked')).map((el) => el.value) : [];
      let res = { ok: true };
      if (mode === 'create') res = createSidebarProjectGroup(inp?.value || '', { projectIds: selected });
      else if (mode === 'rename') res = renameSidebarProjectGroup(existing.id, inp?.value || '');
      else if (mode === 'manage') res = setSidebarProjectGroupProjects(existing.id, selected);
      if (!res?.ok) {
        if (errEl) { errEl.textContent = res?.error || tr('操作失败', 'Failed'); errEl.style.display = 'block'; }
        return;
      }
      closeSidebarProjectGroupPopovers(false);
    };
    bd.querySelector('#ag-pg-ok')?.addEventListener('click', submit);
    inp?.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } });
    setTimeout(() => inp?.focus?.(), 20);
  }

  function openDesktopProjectGroupMenu(groupId, anchorEl) {
    if (typeof document === 'undefined') return;
    closeSidebarProjectGroupPopovers(true);
    const idx = sidebarProjectGroupsState.groups.findIndex((g) => g.id === groupId);
    if (idx < 0) return;
    const menu = document.createElement('div');
    menu.id = SIDEBAR_PGRP_MENU_ID;
    menu.setAttribute('data-ag-theme', resolveSidebarFolderTheme());
    menu.innerHTML = `<button type="button" data-pgm="manage">${escapeHtml(tr('管理组内项目', 'Manage projects'))}</button>`
      + `<button type="button" data-pgm="rename">${escapeHtml(tr('重命名分组', 'Rename group'))}</button>`
      + (idx > 0 ? `<button type="button" data-pgm="up">${escapeHtml(tr('上移', 'Move up'))}</button>` : '')
      + (idx < sidebarProjectGroupsState.groups.length - 1 ? `<button type="button" data-pgm="down">${escapeHtml(tr('下移', 'Move down'))}</button>` : '')
      + `<button type="button" class="danger" data-pgm="delete">${escapeHtml(tr('删除分组', 'Delete group'))}</button>`;
    const rect = anchorEl?.getBoundingClientRect?.() || { left: 80, bottom: 100 };
    menu.style.left = `${Math.min(Math.max(8, rect.left), (window.innerWidth || 1200) - 190)}px`;
    menu.style.top = `${Math.min(Math.max(8, rect.bottom + 4), (window.innerHeight || 800) - 180)}px`;
    menu.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('[data-pgm]');
      if (!btn) return;
      ev.stopPropagation();
      const act = btn.getAttribute('data-pgm');
      closeSidebarProjectGroupPopovers(true);
      if (act === 'manage') openDesktopProjectGroupModal({ mode: 'manage', groupId });
      else if (act === 'rename') openDesktopProjectGroupModal({ mode: 'rename', groupId });
      else if (act === 'up') moveSidebarProjectGroup(groupId, -1);
      else if (act === 'down') moveSidebarProjectGroup(groupId, 1);
      else if (act === 'delete') deleteSidebarProjectGroup(groupId);
    });
    document.body.appendChild(menu);
  }

  function syncSidebarProjectGroupsUi(opts = {}) {
    if (disposed || featureFlags.showProjectGroups !== true || typeof document === 'undefined') return false;
    loadSidebarProjectGroupsFromLocalStorage();
    const host = findSidebarFoldersHost();
    if (!host) return false;
    ensureSidebarProjectGroupsStyles();
    if (typeof ensureSidebarFoldersStyles === 'function') ensureSidebarFoldersStyles();

    const nativeBox = findNativeProjectsContainer(host);
    const useNativeView = Boolean(sidebarProjectGroupsState.nativeFallbackView);
    setNativeProjectsContainerHidden(host, !useNativeView && Boolean(nativeBox));

    let sec = document.getElementById(SIDEBAR_PGRP_SECTION_ID);
    const anchorAfterFolders = (() => {
      const sfSec = document.getElementById(SIDEBAR_FOLDERS_SECTION_ID);
      if (sfSec && sfSec.parentElement === host) return sfSec.nextElementSibling || null;
      return nativeBox || host.firstChild || null;
    })();
    if (!sec || sec.parentElement !== host) {
      if (sec) safeRemove(sec);
      sec = document.createElement('section');
      sec.id = SIDEBAR_PGRP_SECTION_ID;
      sec.setAttribute('aria-label', tr('项目分组管理', 'Project Groups'));
      if (anchorAfterFolders && typeof host.insertBefore === 'function') {
        host.insertBefore(sec, anchorAfterFolders);
      } else {
        host.appendChild(sec);
      }
      sec.addEventListener('click', (ev) => {
        const actEl = ev.target?.closest?.('[data-pg-act]');
        if (!actEl) return;
        const act = actEl.getAttribute('data-pg-act');
        const gid = actEl.getAttribute('data-gid') || '';
        const pid = actEl.getAttribute('data-pid') || '';
        const cid = actEl.getAttribute('data-cid') || '';
        ev.preventDefault();
        ev.stopPropagation();
        if (act === 'toggle-native') setSidebarProjectGroupsNativeView();
        else if (act === 'create') openDesktopProjectGroupModal({ mode: 'create' });
        else if (act === 'toggle-grp' && gid) toggleSidebarProjectGroupCollapsed(gid);
        else if (act === 'grp-menu' && gid) openDesktopProjectGroupMenu(gid, actEl);
        else if (act === 'manage-grp' && gid) openDesktopProjectGroupModal({ mode: 'manage', groupId: gid });
        else if (act === 'proj-move' && pid) openDesktopProjectMoveMenu(pid, actEl);
        else if (act === 'toggle-proj' && pid) {
          const isExp = sec.querySelector(`.ag-pg-prow[data-pid="${escapeCssIdent(pid)}"]`)?.getAttribute('data-expanded') === 'true';
          if (isExp) {
            sidebarProjectGroupsState.expandedProjectIds.delete(pid);
            sidebarProjectGroupsState.collapsedProjectIds.add(pid);
          } else {
            sidebarProjectGroupsState.expandedProjectIds.add(pid);
            sidebarProjectGroupsState.collapsedProjectIds.delete(pid);
          }
          persistSidebarExpandedProjectsMemory();
          syncSidebarProjectGroupsUi({ force: true });
          syncSidebarShortcutBadges();
        } else if (act === 'more-convs' && pid) {
          const curLimit = Math.max(15, Number(sidebarProjectGroupsState.projectConvLimitMap.get(pid) || 15));
          sidebarProjectGroupsState.projectConvLimitMap.set(pid, curLimit + 30);
          syncSidebarProjectGroupsUi({ force: true });
          syncSidebarShortcutBadges();
        } else if (act === 'less-convs' && pid) {
          sidebarProjectGroupsState.projectConvLimitMap.delete(pid);
          syncSidebarProjectGroupsUi({ force: true });
          syncSidebarShortcutBadges();
        } else if (act === 'new-chat' && pid) {
          if (typeof triggerNativeProjectNewChat === 'function') triggerNativeProjectNewChat(pid);
        } else if (act === 'switch-conv' && cid) {
          applySidebarFolderActiveImmediate(cid);
          void switchToConversationInternal(cid, { fastSwitch: true, avoidExpandNative: true }).finally(() => {
            if (!disposed && featureFlags.showProjectGroups === true) {
              syncSidebarProjectGroupsUi({ force: true });
              syncSidebarShortcutBadges();
            }
          });
        }
      });
      sec.addEventListener('contextmenu', (ev) => {
        handleSidebarProjectGroupsContextMenu(ev);
      });
    } else if (nativeBox && sec.nextElementSibling !== nativeBox && typeof host.insertBefore === 'function') {
      host.insertBefore(sec, nativeBox);
    }

    const theme = resolveSidebarFolderTheme();
    sec.setAttribute('data-ag-theme', theme);
    sec.setAttribute('data-view-mode', useNativeView ? 'native' : 'grouped');

    const activeCid = resolveEffectiveSidebarActiveCid();
    const domStatusMap = collectNativeSidebarRowStatusMap();
    const merged = collectDesktopMergedProjectsAndConvs();
    const rank = { waiting: 4, running: 3, error: 2, unread: 1, idle: 0 };

    const resolveGroupConvTitle = (c) => {
      const raw = resolveConversationDisplayTitle(c.id);
      const fallbackPrefix = `${tr('对话', 'Chat')} ${c.id.slice(0, 8)}`;
      return (raw === fallbackPrefix && c.title) ? String(c.title).trim() : raw;
    };
    const visibleLimitForProj = (pid) => Math.max(15, Number(sidebarProjectGroupsState.projectConvLimitMap.get(pid) || 15));
    const projSigParts = merged.projects.map((p) => {
      const pid = p.id;
      const pName = merged.projById.get(pid)?.name || pid;
      const pConvs = merged.convsByProj.get(pid) || [];
      const convSig = pConvs.map((c) => {
        const st = resolveConversationStatusMeta(c.id, activeCid, domStatusMap);
        return `${c.id}=${resolveGroupConvTitle(c)}=${st.state}=${st.timeText}`;
      }).join(',');
      return `${pid}@${pName}#${visibleLimitForProj(pid)}[${convSig}]`;
    }).join('|');
    const grpSig = sidebarProjectGroupsState.groups
      .map((g) => `${g.id}:${g.name}:${g.collapsed ? 1 : 0}:${g.projectIds.join(',')}`)
      .join(';');
    const folderTagSig = featureFlags.showSidebarFolders === false
      ? 'off'
      : sidebarFoldersState.folders.map((f) => `${f.id}:${f.name}:${(f.conversationIds || []).join(',')}`).join(';');

    const sig = `${theme}|${uiLang}|${useNativeView ? '1' : '0'}|${sidebarProjectGroupsState.rev}|${activeCid}|${Array.from(sidebarProjectGroupsState.expandedProjectIds).join(',')}|${Array.from(sidebarProjectGroupsState.collapsedProjectIds).join(',')}|${grpSig}|${folderTagSig}|${projSigParts}|${sidebarProjectGroupsState.catalogLoadedAt}`;
    if (!opts.force && sidebarProjectGroupsState.lastRenderSig === sig) {
      syncSidebarShortcutBadges();
      return true;
    }
    sidebarProjectGroupsState.lastRenderSig = sig;

    const modeBtnLabel = useNativeView ? tr('分组', 'Grouped') : tr('原生', 'Native');
    const modeBtnTitle = useNativeView
      ? tr('切换为项目分组融合视图', 'Switch to grouped projects view')
      : tr('临时切回官方原生项目列表', 'Switch back to native project list');

    if (useNativeView) {
      sec.innerHTML = `<div class="ag-pg-hdr">`
        + `<button type="button" class="ag-pg-hdr-toggle" data-pg-act="toggle-native" title="${escapeHtml(modeBtnTitle)}">`
        + `<span>${escapeHtml(tr('项目分组', 'Project Groups'))}</span>`
        + `<span class="ag-sf-hdr-caret">${sectionChevronSvgIcon()}</span>`
        + `</button>`
        + `<div class="ag-pg-hdr-acts">`
        + `<button type="button" class="ag-pg-mode-btn" data-pg-act="toggle-native" title="${escapeHtml(modeBtnTitle)}">${escapeHtml(modeBtnLabel)}</button>`
        + `<button type="button" class="ag-pg-icon-btn" data-pg-act="create" title="${escapeHtml(tr('新建项目分组', 'New project group'))}">${plusSvgIcon()}</button>`
        + `</div>`
        + `</div>`;
      syncSidebarShortcutBadges();
      return true;
    }

    const groups = sidebarProjectGroupsState.groups;
    const assignedPids = new Set();
    const renderProjectNode = (pid) => {
      const projMeta = merged.projById.get(pid);
      const pName = projMeta?.name || pid;
      const pConvs = merged.convsByProj.get(pid) || [];
      const hasActive = Boolean(activeCid && pConvs.some((c) => c.id === activeCid));
      const manuallyCollapsed = sidebarProjectGroupsState.collapsedProjectIds.has(pid);
      const expanded = sidebarProjectGroupsState.expandedProjectIds.has(pid) || (hasActive && !manuallyCollapsed);
      let pBest = 'idle';
      for (const c of pConvs) {
        const st = resolveConversationStatusMeta(c.id, activeCid, domStatusMap);
        if ((rank[st.state] || 0) > (rank[pBest] || 0)) pBest = st.state;
      }
      const limit = visibleLimitForProj(pid);
      const sliceConvs = pConvs.slice(0, limit);
      const activeInSlice = Boolean(activeCid && sliceConvs.some((c) => c.id === activeCid));
      const extraActiveConv = (!activeInSlice && activeCid) ? (pConvs.find((c) => c.id === activeCid) || null) : null;
      const displayedConvs = extraActiveConv ? [...sliceConvs, extraActiveConv] : sliceConvs;
      const hiddenCount = Math.max(0, pConvs.length - displayedConvs.length);
      const moreBtnHtml = hiddenCount > 0
        ? `<button type="button" class="ag-pg-more-convs" data-pg-act="more-convs" data-pid="${escapeHtml(pid)}">${escapeHtml(tr(`显示更多对话（还有 ${hiddenCount} 条）`, `Show ${hiddenCount} more chats`))}</button>`
        : (limit > 15 && pConvs.length > 15
          ? `<button type="button" class="ag-pg-more-convs" data-pg-act="less-convs" data-pid="${escapeHtml(pid)}">${escapeHtml(tr('收起较早对话', 'Show fewer chats'))}</button>`
          : '');
      const convsHtml = expanded ? `<div class="ag-pg-convs">${
        pConvs.length === 0
          ? `<div class="ag-sf-conv-empty" data-pg-act="new-chat" data-pid="${escapeHtml(pid)}">${escapeHtml(tr('暂无对话 · 点击新建', 'No chats · Click to start'))}</div>`
          : (displayedConvs.map((c) => {
              const title = resolveGroupConvTitle(c);
              const st = resolveConversationStatusMeta(c.id, activeCid, domStatusMap);
              const isActive = Boolean(activeCid && activeCid === c.id);
              const isUnread = st.state === 'unread';
              const folderTagsHtml = renderDesktopFolderTagsHtml(c.id);
              return `<div class="ag-pg-crow" data-pg-act="switch-conv" data-cid="${escapeHtml(c.id)}" data-pid="${escapeHtml(pid)}" data-active="${isActive ? 'true' : 'false'}" data-status="${escapeHtml(st.state)}" data-unread="${isUnread ? 'true' : 'false'}" title="${escapeHtml(title)}">`
                + `<div class="ag-pg-crow-main">`
                + `<span class="ag-sf-ctitle">${escapeHtml(title)}</span>`
                + folderTagsHtml
                + renderConvStatusHtml(st)
                + `</div>`
                + `</div>`;
            }).join('') + moreBtnHtml)
      }</div>` : '';
      const isRawUuidProj = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pid) && (!pName || pName === pid);
      const sampleAutoTitle = isRawUuidProj && pConvs[0] ? resolveGroupConvTitle(pConvs[0]) : '';
      const displayPName = (pid === 'outside-of-project' || pid === 'standalone' || pName === 'outside-of-project' || pName === 'standalone')
        ? tr('独立对话', 'Standalone')
        : (isRawUuidProj
            ? tr(`定时任务 · ${sampleAutoTitle ? (sampleAutoTitle.length > 16 ? sampleAutoTitle.slice(0, 16) + '…' : sampleAutoTitle) : pid.slice(0, 8)}`, `Automation · ${sampleAutoTitle ? sampleAutoTitle.slice(0, 16) : pid.slice(0, 8)}`)
            : pName);
      return `<div class="ag-pg-prow" data-pg-act="toggle-proj" data-pid="${escapeHtml(pid)}" data-expanded="${expanded ? 'true' : 'false'}" data-collapsed="${expanded ? 'false' : 'true'}">`
        + `<span class="ag-pg-caret">${chevronSvgIcon()}</span>`
        + `<span class="ag-pg-picon">${folderSvgIcon(15)}</span>`
        + `<span class="ag-pg-pname" title="${escapeHtml(displayPName)}">${escapeHtml(displayPName)}</span>`
        + (!expanded && pBest !== 'idle' ? `<span class="ag-sf-fdot" data-state="${escapeHtml(pBest)}"></span>` : '')
        + (!isRawUuidProj ? `<button type="button" class="ag-pg-more" data-pg-act="proj-move" data-pid="${escapeHtml(pid)}" title="${escapeHtml(tr('移至项目分组', 'Move to group'))}" aria-label="${escapeHtml(tr('移至项目分组', 'Move to group'))}">${dotsSvgIcon()}</button>` : '')
        + (!isRawUuidProj ? `<button type="button" class="ag-pg-pnew" data-pg-act="new-chat" data-pid="${escapeHtml(pid)}" title="${escapeHtml(tr('在该项目新建对话', 'New chat in project'))}" aria-label="${escapeHtml(tr('新建对话', 'New chat'))}">${plusSvgIcon()}</button>` : '')
        + `</div>${convsHtml}`;
    };

    const groupedHtmlList = groups.map((g) => {
      let best = 'idle';
      const validPids = [];
      for (const pid of g.projectIds) {
        assignedPids.add(pid);
        validPids.push(pid);
        for (const c of (merged.convsByProj.get(pid) || [])) {
          const st = resolveConversationStatusMeta(c.id, activeCid, domStatusMap);
          if ((rank[st.state] || 0) > (rank[best] || 0)) best = st.state;
        }
      }
      const projRowsHtml = g.collapsed ? '' : `<div class="ag-pg-projs">${
        validPids.length === 0
          ? `<div class="ag-pg-empty" data-pg-act="manage-grp" data-gid="${escapeHtml(g.id)}">${escapeHtml(tr('空分组 · 点击添加项目', 'Empty · Click to add projects'))}</div>`
          : validPids.map(renderProjectNode).join('')
      }</div>`;
      return `<div class="ag-pg-group" data-gid="${escapeHtml(g.id)}">`
        + `<div class="ag-pg-grow" data-pg-act="toggle-grp" data-gid="${escapeHtml(g.id)}" data-collapsed="${g.collapsed ? 'true' : 'false'}">`
        + `<span class="ag-pg-caret">${chevronSvgIcon()}</span>`
        + `<span class="ag-pg-gname" title="${escapeHtml(g.name)}">${escapeHtml(g.name)}</span>`
        + (g.collapsed && best !== 'idle' ? `<span class="ag-sf-fdot" data-state="${escapeHtml(best)}"></span>` : '')
        + `<span class="ag-pg-cnt">${validPids.length}</span>`
        + `<button type="button" class="ag-pg-more" data-pg-act="grp-menu" data-gid="${escapeHtml(g.id)}" title="${escapeHtml(tr('管理分组', 'Group actions'))}" aria-label="${escapeHtml(tr('管理分组', 'Group actions'))}">${dotsSvgIcon()}</button>`
        + `</div>${projRowsHtml}</div>`;
    });

    const ungroupedPids = merged.projects.map((p) => p.id).filter((pid) => !assignedPids.has(pid));
    if (ungroupedPids.length > 0) {
      groupedHtmlList.push(
        `<div class="ag-pg-group is-ungrouped-grp" data-gid="__ungrouped__">`
        + (groups.length > 0
            ? `<div class="ag-pg-grow" style="cursor:default"><span class="ag-pg-gname">${escapeHtml(tr('未分组项目', 'Ungrouped'))}</span><span class="ag-pg-cnt">${ungroupedPids.length}</span></div>`
            : '')
        + `<div class="ag-pg-projs">${ungroupedPids.map(renderProjectNode).join('')}</div>`
        + `</div>`
      );
    }

    const bodyHtml = (!groups.length && !ungroupedPids.length)
      ? `<div class="ag-pg-empty" data-pg-act="create">${escapeHtml(tr('点击 ＋ 创建项目分组', 'Click + to create project groups'))}</div>`
      : groupedHtmlList.join('');

    sec.innerHTML = `<div class="ag-pg-hdr">`
      + `<button type="button" class="ag-pg-hdr-toggle" data-pg-act="toggle-native" title="${escapeHtml(modeBtnTitle)}">`
      + `<span>${escapeHtml(tr('项目', 'Projects'))}</span>`
      + `<span class="ag-sf-hdr-caret" style="transform:rotate(90deg)">${sectionChevronSvgIcon()}</span>`
      + `</button>`
      + `<div class="ag-pg-hdr-acts">`
      + `<button type="button" class="ag-pg-mode-btn" data-pg-act="toggle-native" title="${escapeHtml(modeBtnTitle)}">${escapeHtml(modeBtnLabel)}</button>`
      + `<button type="button" class="ag-pg-icon-btn" data-pg-act="create" title="${escapeHtml(tr('新建项目分组', 'New project group'))}" aria-label="${escapeHtml(tr('新建项目分组', 'New project group'))}">${plusSvgIcon()}</button>`
      + `</div>`
      + `</div>${bodyHtml}`;
    syncSidebarShortcutBadges();
    return true;
  }

  // ==================== 桌面端左侧自定义会话文件夹（零改包本机存储） ====================
  const SIDEBAR_FOLDERS_LS_KEY = 'ag_suite_sidebar_folders_v1';
  const SIDEBAR_FOLDERS_STYLE_ID = 'ag-sidebar-folders-style';
  const SIDEBAR_FOLDERS_SECTION_ID = 'ag-sidebar-folders-section';
  const SIDEBAR_FOLDER_PICKER_ID = 'ag-folder-picker-popover';
  const SIDEBAR_FOLDER_MENU_ID = 'ag-folder-action-menu';
  const SIDEBAR_FOLDER_MODAL_ID = 'ag-folder-modal-backdrop';

  const sidebarFoldersState = {
    loaded: false,
    hydratedFromHost: false,
    hydratePromise: null,
    hydrateRetryCount: 0,
    hydrateRetryTimer: null,
    explicitCleared: false,
    pendingAllowEmpty: false,
    dirty: false,
    rev: 0,
    updatedAt: 0,
    sectionCollapsed: false,
    sortMode: 'manual',
    folders: [],
    titleCache: {},
    lastRenderSig: '',
    saveTimer: null
  };
  let folderPickerState = { open: false, cid: '', anchorEl: null };
  let folderMenuState = { open: false, kind: '', folderId: '', cid: '', anchorEl: null };
  let folderModalState = { open: false, mode: '', folderId: '', cid: '', assignCid: '', selectedIds: new Set(), search: '', error: '', busy: false };
  const sidebarFolderTitleOverrideMap = new Map(); // cid -> { title, until }
  const sidebarFolderManualReadUntilMap = new Map(); // cid -> untilMs

  function normalizeClientFoldersPayload(raw) {
    const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    const rawFolders = Array.isArray(src.folders) ? src.folders : [];
    const folders = [];
    const seen = new Set();
    for (const item of rawFolders) {
      if (folders.length >= 100) break;
      if (!item || typeof item !== 'object') continue;
      const name = String(item.name || '').trim().slice(0, 40);
      if (!name) continue;
      let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
      if (!id || seen.has(id)) {
        id = `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      }
      seen.add(id);
      const rawCids = Array.isArray(item.conversationIds) ? item.conversationIds : [];
      const cids = [];
      const seenCid = new Set();
      for (const cv of rawCids) {
        if (cids.length >= 500) break;
        const cid = String(cv || '').trim().slice(0, 128);
        if (!cid || seenCid.has(cid)) continue;
        seenCid.add(cid);
        cids.push(cid);
      }
      folders.push({ id, name, collapsed: Boolean(item.collapsed), conversationIds: cids });
    }
    const rawTitles = (src.titleCache && typeof src.titleCache === 'object' && !Array.isArray(src.titleCache))
      ? src.titleCache
      : {};
    const titleCache = {};
    for (const [k, v] of Object.entries(rawTitles)) {
      if (Object.keys(titleCache).length >= 1000) break;
      const cid = String(k || '').trim().slice(0, 128);
      if (!cid || typeof v !== 'string') continue;
      const val = v.trim().slice(0, 160);
      if (val) titleCache[cid] = val;
    }
    const uAt = Number(src.updatedAt);
    return {
      version: 1,
      updatedAt: Number.isFinite(uAt) && uAt > 0 ? uAt : 0,
      sectionCollapsed: Boolean(src.sectionCollapsed),
      sortMode: src.sortMode === 'recent' ? 'recent' : 'manual',
      folders,
      titleCache
    };
  }

  function loadSidebarFoldersFromLocalStorage() {
    if (sidebarFoldersState.loaded) return;
    sidebarFoldersState.loaded = true;
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SIDEBAR_FOLDERS_LS_KEY) : '';
      if (raw) {
        const parsed = normalizeClientFoldersPayload(JSON.parse(raw));
        sidebarFoldersState.sectionCollapsed = Boolean(parsed.sectionCollapsed);
        sidebarFoldersState.sortMode = parsed.sortMode;
        sidebarFoldersState.folders = parsed.folders;
        sidebarFoldersState.titleCache = parsed.titleCache;
        sidebarFoldersState.updatedAt = parsed.updatedAt;
      }
    } catch {}
  }

  function buildSidebarFoldersPayload() {
    return {
      version: 1,
      updatedAt: sidebarFoldersState.updatedAt || Date.now(),
      sectionCollapsed: Boolean(sidebarFoldersState.sectionCollapsed),
      sortMode: sidebarFoldersState.sortMode === 'recent' ? 'recent' : 'manual',
      folders: sidebarFoldersState.folders.map((f) => ({
        id: f.id,
        name: f.name,
        collapsed: Boolean(f.collapsed),
        conversationIds: [...f.conversationIds]
      })),
      titleCache: { ...sidebarFoldersState.titleCache }
    };
  }

  function mergeFoldersWithRemote(remoteFolders, localFolders) {
    const merged = (Array.isArray(remoteFolders) ? remoteFolders : []).map((f) => ({
      id: f.id,
      name: f.name,
      collapsed: Boolean(f.collapsed),
      conversationIds: [...(Array.isArray(f.conversationIds) ? f.conversationIds : [])]
    }));
    const seenIds = new Set(merged.map((f) => f.id));
    for (const lf of (Array.isArray(localFolders) ? localFolders : [])) {
      if (!lf || !lf.name || seenIds.has(lf.id)) continue;
      seenIds.add(lf.id);
      merged.push({
        id: lf.id,
        name: lf.name,
        collapsed: Boolean(lf.collapsed),
        conversationIds: [...(Array.isArray(lf.conversationIds) ? lf.conversationIds : [])]
      });
    }
    return merged.slice(0, 100);
  }

  function scheduleHydrateRetry() {
    if (disposed || sidebarFoldersState.hydratedFromHost) return;
    const delays = [800, 1500, 3000, 5000, 8000, 12000];
    if (sidebarFoldersState.hydrateRetryCount >= delays.length) return;
    if (sidebarFoldersState.hydrateRetryTimer) return;
    const delay = delays[sidebarFoldersState.hydrateRetryCount];
    sidebarFoldersState.hydrateRetryCount += 1;
    sidebarFoldersState.hydrateRetryTimer = setTimeout(() => {
      sidebarFoldersState.hydrateRetryTimer = null;
      if (!disposed && !sidebarFoldersState.hydratedFromHost) {
        void hydrateSidebarFoldersFromHost();
      }
    }, delay);
  }

  async function saveSidebarFoldersToHostNow(opts = {}) {
    if (disposed) return null;
    const allowEmpty = Boolean(opts.allowEmpty || sidebarFoldersState.pendingAllowEmpty);
    sidebarFoldersState.pendingAllowEmpty = false;
    if (!sidebarFoldersState.hydratedFromHost && !allowEmpty) {
      if (sidebarFoldersState.folders.length === 0) {
        void hydrateSidebarFoldersFromHost();
        return { ok: true, skipped: true };
      }
      if (window.__AGContextMeterLive?.port && window.__AGContextMeterLive?.token) {
        try {
          const preRes = await postToLiveHost('/get-conversation-folders', {});
          if (disposed) return null;
          if (preRes?.ok && preRes.data && typeof preRes.data === 'object') {
            sidebarFoldersState.hydratedFromHost = true;
            sidebarFoldersState.hydrateRetryCount = 0;
            if (sidebarFoldersState.hydrateRetryTimer) {
              clearTimeout(sidebarFoldersState.hydrateRetryTimer);
              sidebarFoldersState.hydrateRetryTimer = null;
            }
            const remote = normalizeClientFoldersPayload(preRes.data);
            if (remote.folders.length > 0) {
              sidebarFoldersState.folders = mergeFoldersWithRemote(remote.folders, sidebarFoldersState.folders);
              sidebarFoldersState.titleCache = { ...remote.titleCache, ...sidebarFoldersState.titleCache };
              sidebarFoldersState.rev += 1;
              try {
                if (typeof localStorage !== 'undefined') {
                  localStorage.setItem(SIDEBAR_FOLDERS_LS_KEY, JSON.stringify(buildSidebarFoldersPayload()));
                }
              } catch {}
              if (featureFlags.showSidebarFolders !== false) {
                syncSidebarFoldersUi({ force: true, skipPersistTitle: true });
              }
            }
          }
        } catch {}
      }
    }
    const payload = buildSidebarFoldersPayload();
    const res = await postToLiveHost('/save-conversation-folders', { ...payload, allowEmpty });
    if (!res || res.ok === false) {
      notifyEnhancerToast(tr('保存文件夹失败（不影响原对话），请重试', 'Failed to save folders (chats intact). Please retry.'), { tone: 'warn' });
      return res;
    }
    if (res.preserved === true && Array.isArray(res.data?.folders) && res.data.folders.length > 0) {
      const preservedRemote = normalizeClientFoldersPayload(res.data);
      sidebarFoldersState.folders = preservedRemote.folders;
      sidebarFoldersState.titleCache = { ...preservedRemote.titleCache, ...sidebarFoldersState.titleCache };
      sidebarFoldersState.hydratedFromHost = true;
      sidebarFoldersState.explicitCleared = false;
      sidebarFoldersState.rev += 1;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(SIDEBAR_FOLDERS_LS_KEY, JSON.stringify(buildSidebarFoldersPayload()));
        }
      } catch {}
      if (featureFlags.showSidebarFolders !== false) {
        syncSidebarFoldersUi({ force: true, skipPersistTitle: true });
      }
    } else if (res.ok) {
      sidebarFoldersState.hydratedFromHost = true;
    }
    return res;
  }

  function persistSidebarFolders(opts = {}) {
    loadSidebarFoldersFromLocalStorage();
    sidebarFoldersState.dirty = true;
    sidebarFoldersState.rev += 1;
    sidebarFoldersState.updatedAt = Date.now();
    const allowEmpty = Boolean(opts.allowEmpty);
    if (allowEmpty) {
      sidebarFoldersState.pendingAllowEmpty = true;
    }
    if (sidebarFoldersState.hydratedFromHost || sidebarFoldersState.folders.length > 0 || allowEmpty) {
      const payload = buildSidebarFoldersPayload();
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(SIDEBAR_FOLDERS_LS_KEY, JSON.stringify(payload));
        }
      } catch {}
    }
    if (sidebarFoldersState.saveTimer) {
      clearTimeout(sidebarFoldersState.saveTimer);
      sidebarFoldersState.saveTimer = null;
    }
    if (opts.syncHost !== false && window.__AGContextMeterLive?.port && window.__AGContextMeterLive?.token) {
      if (opts.immediate) {
        void saveSidebarFoldersToHostNow({ allowEmpty });
      } else {
        sidebarFoldersState.saveTimer = setTimeout(() => {
          sidebarFoldersState.saveTimer = null;
          void saveSidebarFoldersToHostNow({ allowEmpty });
        }, 120);
      }
    }
  }

  async function hydrateSidebarFoldersFromHost() {
    if (disposed) return null;
    if (sidebarFoldersState.hydratePromise) return sidebarFoldersState.hydratePromise;
    loadSidebarFoldersFromLocalStorage();
    if (!window.__AGContextMeterLive?.port || !window.__AGContextMeterLive?.token) {
      scheduleHydrateRetry();
      return null;
    }
    const revAtStart = sidebarFoldersState.rev;
    const task = (async () => {
      try {
        const res = await postToLiveHost('/get-conversation-folders', {});
        if (disposed) return null;
        if (!res?.ok || !res.data || typeof res.data !== 'object') {
          scheduleHydrateRetry();
          return null;
        }
        const wasHydrated = sidebarFoldersState.hydratedFromHost;
        sidebarFoldersState.hydratedFromHost = true;
        sidebarFoldersState.hydrateRetryCount = 0;
        if (sidebarFoldersState.hydrateRetryTimer) {
          clearTimeout(sidebarFoldersState.hydrateRetryTimer);
          sidebarFoldersState.hydrateRetryTimer = null;
        }
        const remote = normalizeClientFoldersPayload(res.data);
        if (sidebarFoldersState.explicitCleared) {
          return remote;
        }
        let needResaveMerged = false;
        let updated = false;
        if (remote.folders.length > 0) {
          if (!sidebarFoldersExplicitPref && featureFlags.showSidebarFolders !== true) {
            featureFlags.showSidebarFolders = true;
            try {
              const { sr } = getMeterHostAndShadow();
              const fChk = sr?.getElementById?.('set-feat-folders');
              if (fChk) fChk.checked = true;
            } catch {}
          }
          if (sidebarFoldersState.folders.length === 0) {
            if (!sidebarFoldersState.dirty) {
              sidebarFoldersState.sectionCollapsed = Boolean(remote.sectionCollapsed);
              sidebarFoldersState.sortMode = remote.sortMode;
            } else {
              needResaveMerged = true;
            }
            sidebarFoldersState.folders = remote.folders;
            sidebarFoldersState.titleCache = { ...remote.titleCache, ...sidebarFoldersState.titleCache };
            sidebarFoldersState.updatedAt = remote.updatedAt || Date.now();
            updated = true;
          } else if (!wasHydrated && sidebarFoldersState.dirty) {
            sidebarFoldersState.folders = mergeFoldersWithRemote(remote.folders, sidebarFoldersState.folders);
            sidebarFoldersState.titleCache = { ...remote.titleCache, ...sidebarFoldersState.titleCache };
            sidebarFoldersState.updatedAt = Math.max(sidebarFoldersState.updatedAt || 0, remote.updatedAt || 0) || Date.now();
            needResaveMerged = true;
            updated = true;
          } else if (!sidebarFoldersState.dirty || sidebarFoldersState.rev === revAtStart) {
            sidebarFoldersState.sectionCollapsed = Boolean(remote.sectionCollapsed);
            sidebarFoldersState.sortMode = remote.sortMode;
            sidebarFoldersState.folders = remote.folders;
            sidebarFoldersState.titleCache = { ...remote.titleCache, ...sidebarFoldersState.titleCache };
            sidebarFoldersState.updatedAt = remote.updatedAt || Date.now();
            updated = true;
          }
        } else if (sidebarFoldersState.folders.length === 0 && !sidebarFoldersState.dirty) {
          sidebarFoldersState.sectionCollapsed = Boolean(remote.sectionCollapsed);
          sidebarFoldersState.sortMode = remote.sortMode;
          sidebarFoldersState.titleCache = { ...remote.titleCache, ...sidebarFoldersState.titleCache };
          sidebarFoldersState.updatedAt = remote.updatedAt || Date.now();
          updated = true;
        }
        if (updated) {
          sidebarFoldersState.rev += 1;
          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem(SIDEBAR_FOLDERS_LS_KEY, JSON.stringify(buildSidebarFoldersPayload()));
            }
          } catch {}
          if (featureFlags.showSidebarFolders !== false) {
            syncSidebarFoldersUi({ force: true, skipPersistTitle: true });
          }
          if (needResaveMerged) {
            void saveSidebarFoldersToHostNow();
          }
        }
        return remote;
      } catch {
        scheduleHydrateRetry();
        return null;
      } finally {
        if (sidebarFoldersState.hydratePromise === task) {
          sidebarFoldersState.hydratePromise = null;
        }
      }
    })();
    sidebarFoldersState.hydratePromise = task;
    return task;
  }

  function resolveConversationDisplayTitle(cid, liveMap = null) {
    const id = String(cid || '').trim();
    if (!id) return '';
    const ov = sidebarFolderTitleOverrideMap.get(id);
    if (ov && Date.now() < ov.until && ov.title) {
      const rowCheck = findSidebarRowById(id);
      const rowTitle = rowCheck ? String(getSidebarRowDisplayTitle(rowCheck) || '').trim() : '';
      if (rowTitle && rowTitle === ov.title) {
        sidebarFolderTitleOverrideMap.delete(id);
      } else {
        return ov.title;
      }
    } else if (ov) {
      sidebarFolderTitleOverrideMap.delete(id);
    }
    if (liveMap && liveMap.has(id)) {
      const t = String(liveMap.get(id) || '').trim();
      if (t) return t;
    }
    const row = findSidebarRowById(id);
    if (row) {
      const rt = String(getSidebarRowDisplayTitle(row) || '').trim();
      if (rt) return rt;
    }
    if (typeof sidebarFoldersState.titleCache[id] === 'string' && sidebarFoldersState.titleCache[id].trim()) {
      return sidebarFoldersState.titleCache[id].trim();
    }
    const sum = cascadeSummaryMap.get(id);
    if (sum && typeof sum.title === 'string' && sum.title.trim()) return sum.title.trim();
    return `${tr('对话', 'Chat')} ${id.slice(0, 8)}`;
  }

  function refreshCachedTitlesFromVisibleRows() {
    let changed = false;
    try {
      const rows = document.querySelectorAll('[data-testid="conversation-row-sidebar"]');
      for (const row of rows) {
        const cid = extractSidebarRowId(row);
        if (!cid) continue;
        const isTracked = sidebarFoldersState.folders.some((f) => f.conversationIds.includes(cid));
        if (!isTracked) continue;
        const t = String(getSidebarRowDisplayTitle(row) || '').trim().slice(0, 160);
        const ov = sidebarFolderTitleOverrideMap.get(cid);
        if (ov && Date.now() < ov.until && t !== ov.title) continue;
        if (t && sidebarFoldersState.titleCache[cid] !== t) {
          sidebarFoldersState.titleCache[cid] = t;
          changed = true;
        }
      }
    } catch {}
    return changed;
  }

  function createSidebarFolder(rawName, opts = {}) {
    loadSidebarFoldersFromLocalStorage();
    const name = String(rawName || '').trim().slice(0, 40);
    if (!name) return { ok: false, error: tr('请输入文件夹名称', 'Please enter a folder name') };
    if (sidebarFoldersState.folders.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: tr('已存在同名文件夹', 'A folder with this name already exists') };
    }
    if (sidebarFoldersState.folders.length >= 100) {
      return { ok: false, error: tr('最多支持 100 个文件夹', 'Maximum 100 folders supported') };
    }
    const id = `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const initialCid = String(opts.initialConversationId || '').trim();
    const initialCids = initialCid ? [initialCid] : [];
    if (initialCid) {
      const t = resolveConversationDisplayTitle(initialCid);
      if (t) sidebarFoldersState.titleCache[initialCid] = t;
    }
    const folder = { id, name, collapsed: false, conversationIds: initialCids };
    sidebarFoldersState.folders.push(folder);
    sidebarFoldersState.explicitCleared = false;
    if (sidebarFoldersState.sectionCollapsed) {
      sidebarFoldersState.sectionCollapsed = false;
    }
    persistSidebarFolders({ immediate: Boolean(opts.immediate), syncHost: opts.syncHost });
    syncSidebarFoldersUi({ force: true });
    return { ok: true, folder: { ...folder, conversationIds: [...folder.conversationIds] } };
  }

  function toggleSidebarFoldersSectionCollapsed(forceState) {
    loadSidebarFoldersFromLocalStorage();
    const next = typeof forceState === 'boolean' ? forceState : !sidebarFoldersState.sectionCollapsed;
    sidebarFoldersState.sectionCollapsed = Boolean(next);
    persistSidebarFolders({ immediate: true });
    syncSidebarFoldersUi({ force: true });
    return { ok: true, sectionCollapsed: sidebarFoldersState.sectionCollapsed };
  }

  function renameSidebarFolder(folderId, rawName) {
    loadSidebarFoldersFromLocalStorage();
    const folder = sidebarFoldersState.folders.find((f) => f.id === folderId);
    if (!folder) return { ok: false, error: tr('文件夹不存在', 'Folder not found') };
    const name = String(rawName || '').trim().slice(0, 40);
    if (!name) return { ok: false, error: tr('请输入文件夹名称', 'Please enter a folder name') };
    if (sidebarFoldersState.folders.some((f) => f.id !== folderId && f.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: tr('已存在同名文件夹', 'A folder with this name already exists') };
    }
    folder.name = name;
    persistSidebarFolders();
    syncSidebarFoldersUi({ force: true });
    return { ok: true, folder: { ...folder, conversationIds: [...folder.conversationIds] } };
  }

  function deleteSidebarFolder(folderId) {
    loadSidebarFoldersFromLocalStorage();
    const idx = sidebarFoldersState.folders.findIndex((f) => f.id === folderId);
    if (idx < 0) return { ok: false, error: tr('文件夹不存在', 'Folder not found') };
    const removed = sidebarFoldersState.folders.splice(idx, 1)[0];
    const isCleared = sidebarFoldersState.folders.length === 0;
    if (isCleared) {
      sidebarFoldersState.explicitCleared = true;
    }
    persistSidebarFolders({ immediate: true, allowEmpty: isCleared });
    syncSidebarFoldersUi({ force: true });
    return { ok: true, removedId: removed.id };
  }

  function moveSidebarFolder(folderId, delta) {
    loadSidebarFoldersFromLocalStorage();
    const idx = sidebarFoldersState.folders.findIndex((f) => f.id === folderId);
    const nextIdx = idx + (Number(delta) < 0 ? -1 : 1);
    if (idx < 0 || nextIdx < 0 || nextIdx >= sidebarFoldersState.folders.length) return { ok: false };
    const [item] = sidebarFoldersState.folders.splice(idx, 1);
    sidebarFoldersState.folders.splice(nextIdx, 0, item);
    persistSidebarFolders();
    syncSidebarFoldersUi({ force: true });
    return { ok: true, index: nextIdx };
  }

  function toggleSidebarFolderCollapsed(folderId, forceVal) {
    loadSidebarFoldersFromLocalStorage();
    const folder = sidebarFoldersState.folders.find((f) => f.id === folderId);
    if (!folder) return false;
    folder.collapsed = typeof forceVal === 'boolean' ? forceVal : !folder.collapsed;
    persistSidebarFolders();
    syncSidebarFoldersUi({ force: true });
    return folder.collapsed;
  }

  function assignConversationToFolder(cid, folderId, titleHint = '') {
    loadSidebarFoldersFromLocalStorage();
    const cleanCid = String(cid || '').trim();
    const folder = sidebarFoldersState.folders.find((f) => f.id === folderId);
    if (!cleanCid || !folder) return { ok: false };
    if (!folder.conversationIds.includes(cleanCid)) {
      if (folder.conversationIds.length >= 500) return { ok: false, error: tr('单个文件夹最多 500 条对话', 'Max 500 chats per folder') };
      folder.conversationIds.unshift(cleanCid);
    }
    const hint = String(titleHint || '').trim() || resolveConversationDisplayTitle(cleanCid);
    if (hint) sidebarFoldersState.titleCache[cleanCid] = hint.slice(0, 160);
    folder.collapsed = false;
    persistSidebarFolders();
    syncSidebarFoldersUi({ force: true });
    return { ok: true };
  }

  function removeConversationFromFolder(cid, folderId) {
    loadSidebarFoldersFromLocalStorage();
    const cleanCid = String(cid || '').trim();
    const folder = sidebarFoldersState.folders.find((f) => f.id === folderId);
    if (!cleanCid || !folder) return { ok: false };
    const prevLen = folder.conversationIds.length;
    folder.conversationIds = folder.conversationIds.filter((x) => x !== cleanCid);
    if (folder.conversationIds.length === prevLen) return { ok: false };
    persistSidebarFolders();
    syncSidebarFoldersUi({ force: true });
    return { ok: true };
  }

  function setFolderConversations(folderId, conversationIds = [], titleMap = {}) {
    loadSidebarFoldersFromLocalStorage();
    const folder = sidebarFoldersState.folders.find((f) => f.id === folderId);
    if (!folder) return { ok: false };
    const clean = [];
    const seen = new Set();
    for (const rawId of (Array.isArray(conversationIds) ? conversationIds : [])) {
      if (clean.length >= 500) break;
      const cid = String(rawId || '').trim();
      if (!cid || seen.has(cid)) continue;
      seen.add(cid);
      clean.push(cid);
      const t = (titleMap && typeof titleMap[cid] === 'string' && titleMap[cid].trim())
        ? titleMap[cid].trim()
        : resolveConversationDisplayTitle(cid);
      if (t) sidebarFoldersState.titleCache[cid] = t.slice(0, 160);
    }
    folder.conversationIds = clean;
    folder.collapsed = false;
    persistSidebarFolders({ immediate: true });
    syncSidebarFoldersUi({ force: true });
    return { ok: true, count: clean.length };
  }

  function reorderSidebarFolder(dragFolderId, targetFolderId, position = 'before') {
    loadSidebarFoldersFromLocalStorage();
    const dragId = String(dragFolderId || '').trim();
    const targetId = String(targetFolderId || '').trim();
    if (!dragId || !targetId || dragId === targetId) return { ok: false };
    const fromIdx = sidebarFoldersState.folders.findIndex((f) => f.id === dragId);
    if (fromIdx < 0) return { ok: false };
    if (!sidebarFoldersState.folders.some((f) => f.id === targetId)) return { ok: false };
    const [moving] = sidebarFoldersState.folders.splice(fromIdx, 1);
    const targetIdx = sidebarFoldersState.folders.findIndex((f) => f.id === targetId);
    if (targetIdx < 0) {
      sidebarFoldersState.folders.splice(fromIdx, 0, moving);
      return { ok: false };
    }
    const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx;
    sidebarFoldersState.folders.splice(insertIdx, 0, moving);
    persistSidebarFolders({ immediate: true });
    syncSidebarFoldersUi({ force: true });
    return { ok: true, folderId: dragId, index: insertIdx };
  }

  function moveConversationInFolders(cid, fromFolderId, toFolderId, targetCid = '', position = 'after') {
    loadSidebarFoldersFromLocalStorage();
    const cleanCid = String(cid || '').trim();
    const srcId = String(fromFolderId || '').trim();
    const dstId = String(toFolderId || '').trim();
    const anchorCid = String(targetCid || '').trim();
    if (!cleanCid || !dstId) return { ok: false };
    const dstFolder = sidebarFoldersState.folders.find((f) => f.id === dstId);
    if (!dstFolder) return { ok: false };
    const srcFolder = srcId ? sidebarFoldersState.folders.find((f) => f.id === srcId) : null;

    if (srcFolder && srcFolder.id === dstFolder.id) {
      if (anchorCid && cleanCid === anchorCid) return { ok: false };
      let switchedManual = false;
      if (sidebarFoldersState.sortMode === 'recent') {
        const activeCid = resolveEffectiveSidebarActiveCid();
        const domStatusMap = collectNativeSidebarRowStatusMap();
        const nativeOrderMap = collectNativeSidebarRowOrderMap();
        dstFolder.conversationIds = getDisplayedFolderConversationIds(dstFolder, activeCid, domStatusMap, nativeOrderMap);
        sidebarFoldersState.sortMode = 'manual';
        switchedManual = true;
      }
      const curIdx = dstFolder.conversationIds.indexOf(cleanCid);
      if (curIdx < 0) return { ok: false };
      dstFolder.conversationIds.splice(curIdx, 1);
      if (anchorCid) {
        const anchorIdx = dstFolder.conversationIds.indexOf(anchorCid);
        if (anchorIdx >= 0) {
          dstFolder.conversationIds.splice(position === 'before' ? anchorIdx : anchorIdx + 1, 0, cleanCid);
        } else {
          dstFolder.conversationIds.push(cleanCid);
        }
      } else {
        dstFolder.conversationIds.push(cleanCid);
      }
      if (switchedManual) {
        showQuickToast(tr('已自动切回手动排序', 'Switched to manual order'));
      }
    } else {
      if (!dstFolder.conversationIds.includes(cleanCid) && dstFolder.conversationIds.length >= 500) {
        return { ok: false, error: tr('单个文件夹最多 500 条对话', 'Max 500 chats per folder') };
      }
      if (srcFolder) {
        srcFolder.conversationIds = srcFolder.conversationIds.filter((x) => x !== cleanCid);
      }
      dstFolder.conversationIds = dstFolder.conversationIds.filter((x) => x !== cleanCid);
      if (anchorCid && anchorCid !== cleanCid) {
        const anchorIdx = dstFolder.conversationIds.indexOf(anchorCid);
        if (anchorIdx >= 0) {
          dstFolder.conversationIds.splice(position === 'before' ? anchorIdx : anchorIdx + 1, 0, cleanCid);
        } else {
          dstFolder.conversationIds.push(cleanCid);
        }
      } else {
        dstFolder.conversationIds.push(cleanCid);
      }
      const titleHint = resolveConversationDisplayTitle(cleanCid);
      if (titleHint) sidebarFoldersState.titleCache[cleanCid] = titleHint.slice(0, 160);
      dstFolder.collapsed = false;
    }

    persistSidebarFolders({ immediate: true });
    syncSidebarFoldersUi({ force: true });
    return { ok: true, cid: cleanCid, folderId: dstFolder.id };
  }

  const sidebarFolderDragState = {
    kind: '',
    folderId: '',
    cid: '',
    sourceEl: null,
    dropTargetEl: null,
    dropPos: '',
    expandTimer: null
  };

  function clearSidebarFolderDragState() {
    if (sidebarFolderDragState.expandTimer) {
      clearTimeout(sidebarFolderDragState.expandTimer);
      sidebarFolderDragState.expandTimer = null;
    }
    if (sidebarFolderDragState.sourceEl) {
      try { sidebarFolderDragState.sourceEl.classList?.remove?.('ag-sf-dragging'); } catch {}
    }
    if (sidebarFolderDragState.dropTargetEl) {
      try { sidebarFolderDragState.dropTargetEl.removeAttribute?.('data-drop-pos'); } catch {}
    }
    if (typeof document !== 'undefined') {
      const sec = document.getElementById(SIDEBAR_FOLDERS_SECTION_ID);
      sec?.querySelectorAll?.('[data-drop-pos]')?.forEach?.((el) => el.removeAttribute('data-drop-pos'));
      sec?.querySelectorAll?.('.ag-sf-dragging')?.forEach?.((el) => el.classList?.remove?.('ag-sf-dragging'));
    }
    sidebarFolderDragState.kind = '';
    sidebarFolderDragState.folderId = '';
    sidebarFolderDragState.cid = '';
    sidebarFolderDragState.sourceEl = null;
    sidebarFolderDragState.dropTargetEl = null;
    sidebarFolderDragState.dropPos = '';
  }

  function setSidebarFolderDropIndicator(el, pos) {
    if (sidebarFolderDragState.dropTargetEl && sidebarFolderDragState.dropTargetEl !== el) {
      try { sidebarFolderDragState.dropTargetEl.removeAttribute?.('data-drop-pos'); } catch {}
    }
    sidebarFolderDragState.dropTargetEl = el || null;
    sidebarFolderDragState.dropPos = el ? String(pos || '') : '';
    if (el && pos) {
      try { el.setAttribute('data-drop-pos', pos); } catch {}
    }
  }
  function ensureSidebarFoldersStyles() {
    if (typeof document === 'undefined' || !document.head) return;
    if (document.getElementById(SIDEBAR_FOLDERS_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = SIDEBAR_FOLDERS_STYLE_ID;
    style.textContent = `
      @keyframes ag-sf-dot-pulse{0%,100%{opacity:.28;transform:scale(.82)}50%{opacity:.95;transform:scale(1)}}
      #${SIDEBAR_FOLDERS_SECTION_ID}{box-sizing:border-box;flex-shrink:0;margin:0;padding:0 8px 8px 8px;border-bottom:1px solid rgba(128,128,128,.16);max-height:58%;overflow-y:auto;scrollbar-width:thin}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-height-mode="full"]{flex:0 1 auto;max-height:calc(100% - 64px);border-bottom-color:rgba(128,128,128,.12)}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-section-collapsed="true"]{flex:0 0 auto;margin:0;padding:0 8px;border-bottom:none!important;max-height:none;overflow:visible}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-ag-theme="dark"]{border-bottom-color:rgba(255,255,255,.10);color:rgba(244,244,245,.92)}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-ag-theme="light"]{border-bottom-color:rgba(0,0,0,.09);color:#18181b}
      .ag-sf-hdr{display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;height:24px;padding:0 6px 0 8px;user-select:none}
      .ag-sf-hdr-toggle{display:inline-flex;align-items:center;gap:2px;min-width:0;border:none;background:transparent;color:inherit;padding:0;margin:0;cursor:pointer;font-size:12px;font-weight:450;line-height:16px;opacity:.5;outline:none!important;box-shadow:none!important;--tw-ring-shadow:0 0 #0000!important;transition:opacity .14s ease}
      .ag-sf-hdr-toggle:hover{opacity:.85}
      .ag-sf-hdr-title{font-size:12px;font-weight:450;line-height:16px}
      .ag-sf-hdr-caret{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex-shrink:0;opacity:.5;transition:transform .15s ease,opacity .15s ease}
      .ag-sf-hdr-toggle:hover .ag-sf-hdr-caret{opacity:.85}
      .ag-sf-hdr-toggle[aria-expanded="true"] .ag-sf-hdr-caret{transform:rotate(90deg)}
      .ag-sf-hdr-acts{display:inline-flex;align-items:center;gap:2px}
      .ag-sf-sort-btn{display:inline-flex;align-items:center;gap:3px;height:20px;padding:0 5px;border-radius:6px;border:none;background:transparent;color:inherit;font-size:11.5px;line-height:16px;font-weight:500;opacity:.68;cursor:pointer;transition:background-color .14s ease,opacity .14s ease,color .14s ease}
      .ag-sf-sort-btn:hover{opacity:1;background:rgba(128,128,128,.14)}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-ag-theme="dark"] .ag-sf-sort-btn:hover{background:rgba(255,255,255,.11)}
      .ag-sf-sort-btn[data-sort-mode="recent"]{opacity:1;color:var(--ag-effective-accent,#a78bfa);background:var(--ag-accent-bg,rgba(167,139,250,.14))}
      .ag-sf-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;border:none;background:transparent;color:inherit;opacity:.65;cursor:pointer;padding:0;transition:background-color .14s ease,opacity .14s ease,color .14s ease}
      .ag-sf-icon-btn:hover{opacity:1;background:rgba(128,128,128,.14)}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-ag-theme="dark"] .ag-sf-icon-btn:hover{background:rgba(255,255,255,.11)}
      .ag-sf-empty{padding:4px 8px 6px 8px;font-size:12.5px;line-height:18px;opacity:.52;cursor:pointer}
      .ag-sf-empty:hover{opacity:.82;color:var(--ag-effective-accent,#a78bfa)}
      .ag-sf-folder{margin-top:2px}
      .ag-sf-folder-row{position:relative;display:flex;align-items:center;gap:6px;min-height:32px;padding:5px 8px;margin:1px 0;border-radius:8px;cursor:pointer;font-size:14px;line-height:20px;font-weight:500;user-select:none;transition:background-color .12s ease}
      .ag-sf-folder-row:hover{background:rgba(128,128,128,.10)}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-ag-theme="dark"] .ag-sf-folder-row:hover{background:rgba(255,255,255,.07)}
      .ag-sf-caret{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;opacity:.55;flex-shrink:0;transition:transform .14s ease}
      .ag-sf-folder-row[data-collapsed="true"] .ag-sf-caret{transform:rotate(-90deg)}
      .ag-sf-ficon{display:inline-flex;align-items:center;color:var(--ag-effective-accent,#a78bfa);opacity:.88;flex-shrink:0}
      .ag-sf-fname{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ag-sf-fdot{width:6px;height:6px;border-radius:999px;flex-shrink:0;background:var(--ag-effective-accent,#a78bfa)}
      .ag-sf-fdot[data-state="running"]{animation:ag-sf-dot-pulse 1.2s ease-in-out infinite}
      .ag-sf-fdot[data-state="waiting"]{background:#f59e0b}
      .ag-sf-fdot[data-state="error"]{background:#f87171}
      .ag-sf-fdot[data-state="unread"]{background:var(--ag-effective-accent,#a78bfa);box-shadow:0 0 0 3px var(--ag-accent-bg,rgba(167,139,250,.18))}
      .ag-sf-fcount{font-size:12px;line-height:16px;opacity:.52;padding:0 2px;flex-shrink:0;font-variant-numeric:tabular-nums}
      .ag-sf-fmore{display:none;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;border:none;background:transparent;color:inherit;opacity:.65;cursor:pointer;flex-shrink:0;padding:0}
      .ag-sf-folder-row:hover .ag-sf-fmore,.ag-sf-fmore:focus-visible{display:inline-flex}
      .ag-sf-fmore:hover{opacity:1;background:rgba(128,128,128,.16)}
      .ag-sf-items{padding:1px 0 3px 0}
      .ag-sf-conv-empty{padding:4px 10px 6px 28px;font-size:12.5px;line-height:18px;opacity:.52;cursor:pointer}
      .ag-sf-conv-empty:hover{opacity:.85;color:var(--ag-effective-accent,#a78bfa)}
      .ag-sf-conv-row{position:relative;display:flex;align-items:center;gap:6px;min-height:32px;margin:1px 0 1px 12px;padding:5px 8px 5px 10px;border-radius:8px;cursor:pointer;font-size:14px;line-height:20px;font-weight:400;transition:background-color .12s ease}
      .ag-sf-conv-row:hover{background:rgba(128,128,128,.09)}
      #${SIDEBAR_FOLDERS_SECTION_ID}[data-ag-theme="dark"] .ag-sf-conv-row:hover{background:rgba(255,255,255,.06)}
      .ag-sf-conv-row[data-active="true"]{background:var(--ag-accent-bg,rgba(167,139,250,.14));font-weight:500}
      .ag-sf-conv-row[data-active="true"]::before{content:"";position:absolute;left:2px;top:6px;bottom:6px;width:2.5px;border-radius:2px;background:var(--ag-effective-accent,#a78bfa)}
      .ag-sf-conv-row[data-unread="true"] .ag-sf-ctitle{font-weight:500}
      .ag-sf-ctitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ag-sf-cstatus{display:inline-flex;align-items:center;justify-content:flex-end;flex-shrink:0;transition:opacity .12s ease}
      .ag-sf-conv-row:hover .ag-sf-cstatus{display:none!important}
      html[data-ag-cmd-down="1"] #${SIDEBAR_FOLDERS_SECTION_ID} .ag-sf-conv-row[data-ag-shortcut] .ag-sf-cstatus,
      html[data-ag-cmd-down="1"] #${SIDEBAR_FOLDERS_SECTION_ID} .ag-sf-conv-row[data-ag-shortcut] .ag-sf-cremove{display:none!important}
      .ag-sf-folder-row.ag-sf-dragging,.ag-sf-conv-row.ag-sf-dragging{opacity:.42;cursor:grabbing}
      .ag-sf-folder-row[data-drop-pos="before"],.ag-sf-conv-row[data-drop-pos="before"]{box-shadow:inset 0 2px 0 0 var(--ag-effective-accent,#a78bfa)}
      .ag-sf-folder-row[data-drop-pos="after"],.ag-sf-conv-row[data-drop-pos="after"]{box-shadow:inset 0 -2px 0 0 var(--ag-effective-accent,#a78bfa)}
      .ag-sf-folder-row[data-drop-pos="inside"],.ag-sf-conv-empty[data-drop-pos="inside"]{background:var(--ag-accent-bg,rgba(167,139,250,.18))!important;box-shadow:inset 0 0 0 1.5px var(--ag-effective-accent,#a78bfa)}
      .ag-sf-st-running{display:grid;place-content:center;width:16px;height:16px;grid-template-columns:repeat(2,4px);gap:2px;opacity:.78;color:var(--ag-effective-accent,#a78bfa)}
      .ag-sf-st-running span{width:4px;height:4px;border-radius:999px;background:currentColor;animation:ag-sf-dot-pulse 1.4s ease-in-out infinite}
      .ag-sf-st-running span:nth-child(2){animation-delay:-1.05s}
      .ag-sf-st-running span:nth-child(3){animation-delay:-0.35s}
      .ag-sf-st-running span:nth-child(4){animation-delay:-0.7s}
      .ag-sf-st-dot{position:relative;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px}
      .ag-sf-st-dot::before{content:"";position:absolute;width:14px;height:14px;border-radius:999px;opacity:.16}
      .ag-sf-st-dot::after{content:"";width:6px;height:6px;border-radius:999px}
      .ag-sf-st-unread::before,.ag-sf-st-unread::after{background:var(--ag-effective-accent,#a78bfa)}
      .ag-sf-st-waiting::before,.ag-sf-st-waiting::after{background:#f59e0b}
      .ag-sf-st-error::before,.ag-sf-st-error::after{background:#f87171}
      .ag-sf-st-time{font-size:12px;line-height:16px;opacity:.58;min-width:16px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      .ag-sf-cremove{display:none;align-items:center;justify-content:center;width:20px;height:20px;border-radius:5px;border:none;background:transparent;color:inherit;opacity:.55;cursor:pointer;padding:0;flex-shrink:0}
      .ag-sf-conv-row:hover .ag-sf-cremove,.ag-sf-cremove:focus-visible{display:inline-flex}
      .ag-sf-cremove:hover{opacity:1;background:rgba(248,113,113,.16);color:#f87171}
      [data-ag-folder-row-btn]{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:6px;border:none;background:transparent;color:inherit;opacity:.7;cursor:pointer;padding:0;transition:background-color .12s ease,color .12s ease,opacity .12s ease}
      [data-ag-folder-row-btn]:hover{opacity:1;background:rgba(128,128,128,.16)}
      [data-ag-folder-row-btn][data-in-folder="true"]{opacity:1;color:var(--ag-effective-accent,#a78bfa)}
      [data-testid="conversation-row-sidebar"] [data-ag-ftags-host="inline"]{display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;align-items:center!important;gap:5px!important;min-width:0!important}
      [data-testid="conversation-row-sidebar"] [data-ag-ftags-host="inline"] > span.truncate{width:auto!important;flex:0 1 auto!important;min-width:0!important;max-width:100%}
      [data-testid="conversation-row-sidebar"] .ag-sf-ftags{display:inline-flex;flex-wrap:nowrap;align-items:center;gap:3px;min-width:0;max-width:44%;flex-shrink:0;overflow:hidden;pointer-events:none}
      [data-testid="conversation-row-sidebar"] .ag-sf-ftag{display:inline-flex;align-items:center;gap:2.5px;min-width:0;max-width:74px;height:16px;padding:0 5px;border-radius:999px;font-size:10px;line-height:14px;font-weight:500;flex-shrink:0;background:var(--ag-accent-bg,rgba(167,139,250,.14));border:1px solid var(--ag-accent-border,rgba(167,139,250,.32));color:var(--ag-effective-accent,#a78bfa)}
      [data-testid="conversation-row-sidebar"] .ag-sf-ftag-ico{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;opacity:.85}
      [data-testid="conversation-row-sidebar"] .ag-sf-ftag-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      html.light [data-testid="conversation-row-sidebar"] .ag-sf-ftag,
      html[data-theme="light"] [data-testid="conversation-row-sidebar"] .ag-sf-ftag,
      body.theme-light [data-testid="conversation-row-sidebar"] .ag-sf-ftag,
      body[data-agy-theme]:not(.dark) [data-testid="conversation-row-sidebar"] .ag-sf-ftag{color:var(--ag-effective-accent,#7c3aed)}
      #${SIDEBAR_FOLDER_PICKER_ID},#${SIDEBAR_FOLDER_MENU_ID}{position:fixed;z-index:2147483000;min-width:196px;max-width:260px;border-radius:10px;padding:6px;box-shadow:0 12px 32px rgba(0,0,0,.22);border:1px solid rgba(128,128,128,.22);font-size:13.5px;backdrop-filter:blur(12px)}
      #${SIDEBAR_FOLDER_PICKER_ID}[data-ag-theme="light"],#${SIDEBAR_FOLDER_MENU_ID}[data-ag-theme="light"]{background:rgba(255,255,255,.97);color:#18181b;border-color:rgba(0,0,0,.12);box-shadow:0 12px 30px rgba(0,0,0,.14)}
      #${SIDEBAR_FOLDER_PICKER_ID}[data-ag-theme="dark"],#${SIDEBAR_FOLDER_MENU_ID}[data-ag-theme="dark"]{background:rgba(24,24,27,.97);color:#f4f4f5;border-color:rgba(255,255,255,.14);box-shadow:0 14px 36px rgba(0,0,0,.45)}
      .ag-sf-pop-title{padding:4px 8px 6px 8px;font-size:11.5px;font-weight:600;opacity:.58;border-bottom:1px solid rgba(128,128,128,.14);margin-bottom:4px}
      .ag-sf-pop-list{max-height:220px;overflow-y:auto}
      .ag-sf-pop-item{display:flex;align-items:center;gap:8px;width:100%;text-align:left;border:none;background:transparent;color:inherit;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:13.5px;line-height:19px}
      .ag-sf-pop-item:hover{background:rgba(128,128,128,.12)}
      .ag-sf-pop-item[data-checked="true"]{background:var(--ag-accent-bg,rgba(167,139,250,.14));font-weight:500}
      .ag-sf-pop-item.danger{color:#f87171}
      .ag-sf-pop-item.danger:hover{background:rgba(248,113,113,.14)}
      .ag-sf-pop-check{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:4px;border:1px solid rgba(128,128,128,.45);font-size:10px;flex-shrink:0}
      .ag-sf-pop-item[data-checked="true"] .ag-sf-pop-check{background:var(--ag-effective-accent,#a78bfa);border-color:var(--ag-effective-accent,#a78bfa);color:#fff}
      .ag-sf-pop-div{height:1px;background:rgba(128,128,128,.16);margin:4px 0}
      #${SIDEBAR_FOLDER_MODAL_ID}{position:fixed;inset:0;z-index:2147483100;background:rgba(0,0,0,.46);display:flex;align-items:center;justify-content:center;padding:16px}
      .ag-sf-modal{width:100%;max-width:420px;border-radius:12px;padding:16px;border:1px solid rgba(128,128,128,.22);box-shadow:0 20px 48px rgba(0,0,0,.35);display:flex;flex-direction:column;gap:12px}
      #${SIDEBAR_FOLDER_MODAL_ID}[data-ag-theme="light"] .ag-sf-modal{background:#fff;color:#18181b;border-color:rgba(0,0,0,.12)}
      #${SIDEBAR_FOLDER_MODAL_ID}[data-ag-theme="dark"] .ag-sf-modal{background:#18181b;color:#f4f4f5;border-color:rgba(255,255,255,.14)}
      .ag-sf-modal-hdr{display:flex;align-items:center;justify-content:space-between;font-size:15px;font-weight:600}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-input{width:100%;box-sizing:border-box;padding:8px 10px;border-radius:8px;border:1px solid rgba(128,128,128,.32);background:var(--ag-bg-input,rgba(128,128,128,.08));color:inherit;font-size:14px;outline:none!important;box-shadow:none!important;--tw-ring-shadow:0 0 #0000!important;--tw-ring-offset-shadow:0 0 #0000!important;--tw-ring-offset-width:0px!important;-webkit-appearance:none;appearance:none;transition:border-color .14s ease}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-input:focus,#${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-input:focus-visible{border-color:var(--ag-effective-accent,#a78bfa)!important;outline:none!important;box-shadow:none!important;--tw-ring-shadow:0 0 #0000!important;--tw-ring-offset-shadow:0 0 #0000!important}
      .ag-sf-err{font-size:12.5px;color:#f87171}
      .ag-sf-manage-list{max-height:290px;overflow-y:auto;border:1px solid rgba(128,128,128,.18);border-radius:8px;padding:4px}
      .ag-sf-manage-item{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;font-size:13.5px;line-height:19px}
      .ag-sf-manage-item:hover{background:rgba(128,128,128,.10)}
      .ag-sf-manage-proj{font-size:11.5px;opacity:.52;flex-shrink:0;max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .ag-sf-modal-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-btn{padding:6px 14px;border-radius:7px;font-size:13px;font-weight:500;cursor:pointer;border:1px solid rgba(128,128,128,.28);background:transparent;color:inherit;outline:none;box-shadow:none}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-btn:focus-visible{--tw-ring-shadow:0 0 #0000!important;--tw-ring-offset-shadow:0 0 #0000!important;box-shadow:none!important;outline:1px solid var(--ag-effective-accent,#a78bfa);outline-offset:1px}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-btn:hover{background:rgba(128,128,128,.12)}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-btn.primary{border-color:var(--ag-accent-border,rgba(167,139,250,.34));background:var(--ag-accent-bg,rgba(167,139,250,.14));color:var(--ag-effective-accent,#a78bfa);font-weight:600}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-btn.primary:hover{background:var(--ag-accent-bg-hover,rgba(167,139,250,.24))}
      #${SIDEBAR_FOLDER_MODAL_ID} .ag-sf-btn.danger{border-color:rgba(248,113,113,.42);background:rgba(248,113,113,.14);color:#f87171}
    `;
    document.head.appendChild(style);
  }
  function resolveSidebarFolderTheme() {
    const { host } = getMeterHostAndShadow();
    return resolveSurfaceTheme(host);
  }

  function findSidebarFoldersHost() {
    if (typeof document === 'undefined') return null;
    const explicit = document.querySelector?.('[data-testid="sidebar-folders-host"]');
    if (explicit) return explicit;
    const sidebars = document.querySelectorAll?.('div.bg-sidebar, aside') || [];
    for (const sb of sidebars) {
      if (!sb || !sb.children) continue;
      for (const ch of sb.children) {
        const cls = String(ch?.className || '');
        if (cls.includes('overflow-y-auto') && cls.includes('flex-col')) {
          return ch;
        }
      }
    }
    const row = document.querySelector?.('[data-testid="conversation-row-sidebar"]');
    let cur = row?.parentElement;
    for (let i = 0; i < 8 && cur; i++, cur = cur.parentElement) {
      const cls = String(cur.className || '');
      if (cls.includes('overflow-y-auto') && cls.includes('flex-col')) return cur;
    }
    return null;
  }

  function folderSvgIcon(size = 15) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
  }

  function chevronSvgIcon() {
    return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  }

  function sectionChevronSvgIcon() {
    return '<svg width="14" height="14" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M517.85-480l-184-184L376-706.15L602.15-480L376-253.85L333.85-296l184-184Z"/></svg>';
  }

  function plusSvgIcon() {
    return '<svg width="16" height="16" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="M450-450H250q-12.75,0-21.37-8.63T220-480.01t8.62-21.37T250-510H450V-710q0-12.75 8.63-21.37T480.01-740t21.37,8.62T510-710v200H710q12.75,0 21.37,8.63T740-479.99t-8.62,21.37T710-450H510v200q0,12.75-8.63,21.37T479.99-220t-21.37-8.62T450-250V-450Z"/></svg>';
  }

  function dotsSvgIcon() {
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
  }

  function sortModeSvgIcon(mode) {
    if (mode === 'recent') {
      return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>';
    }
    return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15l5 5 5-5"/><path d="M7 9l5-5 5 5"/></svg>';
  }

  function parseCompactRelativeTimeToMs(text, nowMs = Date.now()) {
    const raw = String(text || '').trim().toLowerCase();
    if (!raw) return 0;
    if (raw === 'now' || raw === 'just now' || raw === '刚刚') return nowMs;
    const m = raw.match(/^(\d+)\s*(s|sec|秒|m|min|分|分钟|h|hr|小时|时|d|day|天|w|wk|周|mo|mon|月|个月|y|yr|年)$/);
    if (!m) return 0;
    const n = Number(m[1]);
    const u = m[2];
    let sec = 0;
    if (u === 's' || u === 'sec' || u === '秒') sec = n;
    else if (u === 'm' || u === 'min' || u === '分' || u === '分钟') sec = n * 60;
    else if (u === 'h' || u === 'hr' || u === '小时' || u === '时') sec = n * 3600;
    else if (u === 'd' || u === 'day' || u === '天') sec = n * 86400;
    else if (u === 'w' || u === 'wk' || u === '周') sec = n * 7 * 86400;
    else if (u === 'mo' || u === 'mon' || u === '月' || u === '个月') sec = n * 30 * 86400;
    else if (u === 'y' || u === 'yr' || u === '年') sec = n * 365 * 86400;
    return sec > 0 ? Math.max(1, nowMs - sec * 1000) : 0;
  }

  function collectNativeSidebarRowOrderMap() {
    const map = new Map();
    if (typeof document === 'undefined') return map;
    const rows = document.querySelectorAll?.('[data-testid="conversation-row-sidebar"]') || [];
    let rank = 0;
    for (const row of rows) {
      const cid = extractSidebarRowId(row);
      if (cid && !map.has(cid)) {
        map.set(cid, rank++);
      }
    }
    return map;
  }

  const sidebarFolderActiveGuard = { cid: '', switchedAt: 0 };
  const sidebarFolderOptimisticActive = { cid: '', locAtSet: '', until: 0 };
  let sidebarFolderActiveSyncTimer = null;

  function resolveEffectiveSidebarActiveCid() {
    const locCid = getSessionIdFromLocation() || '';
    if (sidebarFolderOptimisticActive.until > 0) {
      if (
        Date.now() >= sidebarFolderOptimisticActive.until ||
        locCid === sidebarFolderOptimisticActive.cid ||
        locCid !== sidebarFolderOptimisticActive.locAtSet
      ) {
        sidebarFolderOptimisticActive.cid = '';
        sidebarFolderOptimisticActive.locAtSet = '';
        sidebarFolderOptimisticActive.until = 0;
        return locCid;
      }
      return sidebarFolderOptimisticActive.cid;
    }
    return locCid;
  }

  function applySidebarFolderActiveImmediate(targetCid, opts = {}) {
    const cleanCid = String(targetCid || '').trim();
    const locCid = getSessionIdFromLocation() || '';
    const now = Date.now();
    sidebarFolderOptimisticActive.cid = cleanCid;
    sidebarFolderOptimisticActive.locAtSet = locCid;
    sidebarFolderOptimisticActive.until = now + 900;
    sidebarFolderActiveGuard.cid = cleanCid;
    sidebarFolderActiveGuard.switchedAt = cleanCid ? now : 0;
    if (cleanCid) {
      sidebarFolderBgUnreadSet.delete(cleanCid);
      sidebarFolderViewedAtMap.set(cleanCid, now);
      const sum = cascadeSummaryMap.get(cleanCid);
      if (sum) {
        sum.markedAsUnread = false;
        sum.unread = false;
      }
    }
    if (typeof document !== 'undefined') {
      const sec = document.getElementById(SIDEBAR_FOLDERS_SECTION_ID);
      if (sec) {
        let scrolled = false;
        const rows = sec.querySelectorAll?.('.ag-sf-conv-row') || [];
        for (const row of rows) {
          const rCid = row.getAttribute?.('data-cid') || '';
          const matched = Boolean(cleanCid && rCid === cleanCid);
          row.setAttribute?.('data-active', matched ? 'true' : 'false');
          if (matched) {
            if (row.getAttribute?.('data-unread') === 'true') {
              row.setAttribute?.('data-unread', 'false');
              const unreadDot = row.querySelector?.('.ag-sf-st-unread');
              if (unreadDot?.parentElement) safeRemove(unreadDot.parentElement);
            }
            if (opts.scrollIntoView && !scrolled) {
              scrolled = true;
              try { row.scrollIntoView?.({ block: 'nearest' }); } catch {}
            }
          }
        }
      }
    }
    sidebarFoldersState.lastRenderSig = '';
    if (sidebarFolderActiveSyncTimer) {
      clearTimeout(sidebarFolderActiveSyncTimer);
      sidebarFolderActiveSyncTimer = null;
    }
    sidebarFolderActiveSyncTimer = setTimeout(() => {
      sidebarFolderActiveSyncTimer = null;
      if (!disposed && featureFlags.showSidebarFolders !== false && typeof syncSidebarFoldersUi === 'function') {
        syncSidebarFoldersUi();
        syncSidebarShortcutBadges();
      }
    }, 60);
  }

  function trackSidebarFolderActiveSession(activeCid = '') {
    const clean = String(activeCid || '').trim();
    if (clean === sidebarFolderActiveGuard.cid) return;
    const prev = sidebarFolderActiveGuard.cid;
    sidebarFolderActiveGuard.cid = clean;
    sidebarFolderActiveGuard.switchedAt = (prev && clean) ? Date.now() : 0;
  }

  function isCurrentActiveConversationWaiting(cid, activeCid = '') {
    if (!cid || !activeCid || cid !== activeCid) return false;
    if (dockStateTracker.lastTrackedCid !== cid) return false;
    if (sidebarFolderActiveGuard.switchedAt > 0 && (Date.now() - sidebarFolderActiveGuard.switchedAt) < 600) {
      return false;
    }
    return dockStateTracker.approvalCount > 0;
  }

  function isCurrentActiveConversationBusy(cid, activeCid = '') {
    if (!cid || !activeCid || cid !== activeCid) return false;
    if (dockStateTracker.lastTrackedCid !== cid) return false;
    if (sidebarFolderActiveGuard.switchedAt > 0 && (Date.now() - sidebarFolderActiveGuard.switchedAt) < 600) {
      return false;
    }
    if (typeof detectAssistantBusySignal !== 'function') return false;
    const sig = detectAssistantBusySignal();
    return sig === 'cancel-btn' || sig === 'thinking';
  }

  function resolveConversationActivityTimestamp(cid, activeCid = '', domStatusMap = null, nativeOrderMap = null, nowMs = Date.now()) {
    const id = String(cid || '').trim();
    if (!id) return 0;
    const domSt = domStatusMap ? domStatusMap.get(id) : null;
    const sum = cascadeSummaryMap.get(id);
    const isActive = Boolean(activeCid && activeCid === id);
    const isBusy = Boolean(
      domSt?.running ||
      sum?.runState === 'running' ||
      sum?.runState === 'waiting' ||
      (!isActive && dockStateTracker.bgBusyIds?.has?.(id)) ||
      isCurrentActiveConversationBusy(id, activeCid) ||
      isCurrentActiveConversationWaiting(id, activeCid)
    );
    if (isBusy) {
      return Math.max(Number(sum?.mtime) || 0, nowMs);
    }
    if (sum?.mtime > 0) return sum.mtime;
    const parsedTime = parseCompactRelativeTimeToMs(domSt?.timeText, nowMs);
    if (parsedTime > 0) return parsedTime;
    if (nativeOrderMap && nativeOrderMap.has(id)) {
      return Math.max(1, 100000 - nativeOrderMap.get(id));
    }
    return 0;
  }

  function getDisplayedFolderConversationIds(folder, activeCid = '', domStatusMap = null, nativeOrderMap = null) {
    const ids = Array.isArray(folder?.conversationIds) ? [...folder.conversationIds] : [];
    if (sidebarFoldersState.sortMode !== 'recent' || ids.length <= 1) {
      return ids;
    }
    const nowMs = Date.now();
    const sMap = domStatusMap || collectNativeSidebarRowStatusMap();
    const oMap = nativeOrderMap || collectNativeSidebarRowOrderMap();
    const decorated = ids.map((cid, idx) => ({
      cid,
      idx,
      ts: resolveConversationActivityTimestamp(cid, activeCid, sMap, oMap, nowMs),
      nativeRank: oMap.has(cid) ? oMap.get(cid) : 999999
    }));
    decorated.sort((a, b) => {
      if (b.ts !== a.ts) return b.ts - a.ts;
      if (a.nativeRank !== b.nativeRank) return a.nativeRank - b.nativeRank;
      return a.idx - b.idx;
    });
    return decorated.map((x) => x.cid);
  }

  function setSidebarFoldersSortMode(mode, opts = {}) {
    loadSidebarFoldersFromLocalStorage();
    const next = mode === 'recent' ? 'recent' : 'manual';
    sidebarFoldersState.sortMode = next;
    if (next === 'recent' && resolveLanguageServerCsrfToken()) {
      lastCascadeSummaryFetchAt = Date.now();
      void refreshCascadeTrajectorySummaries();
    }
    persistSidebarFolders({ immediate: true });
    syncSidebarFoldersUi({ force: true });
    if (!opts.silent) {
      showQuickToast(
        next === 'recent'
          ? tr('文件夹对话已切换为按最近活跃排序', 'Folder chats sorted by recent activity')
          : tr('文件夹对话已切换为手动排序（支持拖拽调序）', 'Folder chats switched to manual order')
      );
    }
    return { ok: true, sortMode: next };
  }

  function toggleSidebarFoldersSortMode(opts = {}) {
    loadSidebarFoldersFromLocalStorage();
    const next = sidebarFoldersState.sortMode === 'recent' ? 'manual' : 'recent';
    return setSidebarFoldersSortMode(next, opts);
  }

  function formatCompactRelativeTime(tsMs, nowMs = Date.now()) {
    const ms = Number(tsMs || 0);
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
    if (diffSec < 60) return '1m';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d`;
    return `${Math.floor(diffDay / 30)}mo`;
  }

  function collectNativeSidebarRowStatusMap() {
    const map = new Map();
    if (typeof document === 'undefined') return map;
    const rows = document.querySelectorAll?.('[data-testid="conversation-row-sidebar"]') || [];
    for (const row of rows) {
      const cid = extractSidebarRowId(row);
      if (!cid) continue;
      const running = Boolean(row.querySelector?.('[data-testid="status-loading-spinner"], button[aria-label*="停止"], button[aria-label*="Stop"]'));
      const unread = Boolean(row.querySelector?.('[data-testid="status-unread-dot"]'));
      const stEl = row.querySelector?.('.agy-row-status');
      const timeText = (!running && !unread && stEl)
        ? String(stEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 12)
        : '';
      map.set(cid, { running, unread, timeText });
    }
    return map;
  }

  function resolveConversationStatusMeta(cid, activeCid = '', domStatusMap = null) {
    const id = String(cid || '').trim();
    if (!id) return { state: 'idle', label: '', timeText: '' };
    const isActive = Boolean(activeCid && activeCid === id);
    const domSt = domStatusMap ? domStatusMap.get(id) : null;
    const sum = cascadeSummaryMap.get(id);

    if (isActive && !sum?.markedAsUnread) {
      sidebarFolderBgUnreadSet.delete(id);
      sidebarFolderViewedAtMap.set(id, Date.now());
    }

    if (sum?.runState === 'waiting' || isCurrentActiveConversationWaiting(id, activeCid)) {
      return { state: 'waiting', label: tr('等待确认', 'Waiting for input'), timeText: '' };
    }
    if (domSt?.running || sum?.runState === 'running' || (!isActive && dockStateTracker.bgBusyIds?.has?.(id)) || isCurrentActiveConversationBusy(id, activeCid)) {
      return { state: 'running', label: tr('运行中', 'Running'), timeText: '' };
    }
    if (sum?.runState === 'error') {
      return { state: 'error', label: tr('执行异常', 'Error'), timeText: '' };
    }

    if (sum?.markedAsUnread) {
      return { state: 'unread', label: tr('未读', 'Unread'), timeText: '' };
    }

    if (!isActive) {
      const manualReadUntil = sidebarFolderManualReadUntilMap.get(id) || 0;
      const recentlyMarkedRead = manualReadUntil > Date.now();
      const viewedAt = sidebarFolderViewedAtMap.get(id) || 0;
      const summaryUnread = Boolean(sum?.unread && !(viewedAt > 0 && viewedAt >= (sum.mtime || 0)));
      const hasUnread = !recentlyMarkedRead && Boolean(
        domSt?.unread ||
        dockStateTracker.domUnreadIds?.has?.(id) ||
        dockStateTracker.bgCompletedUnreadIds?.has?.(id) ||
        sidebarFolderBgUnreadSet.has(id) ||
        summaryUnread
      );
      if (hasUnread) {
        return { state: 'unread', label: tr('未读完成', 'Unread'), timeText: '' };
      }
    }

    const timeText = domSt?.timeText || (sum?.mtime ? formatCompactRelativeTime(sum.mtime) : '');
    return { state: 'idle', label: timeText, timeText };
  }

  function renderConvStatusHtml(statusMeta) {
    if (!statusMeta || statusMeta.state === 'idle') {
      if (!statusMeta?.timeText) return '';
      return `<span class="ag-sf-cstatus"><span class="ag-sf-st-time">${escapeHtml(statusMeta.timeText)}</span></span>`;
    }
    const label = escapeHtml(statusMeta.label || '');
    if (statusMeta.state === 'running') {
      return `<span class="ag-sf-cstatus" title="${label}"><span class="ag-sf-st-running" aria-label="${label}"><span></span><span></span><span></span><span></span></span></span>`;
    }
    const clsMap = {
      waiting: 'ag-sf-st-waiting',
      error: 'ag-sf-st-error',
      unread: 'ag-sf-st-unread'
    };
    const cls = clsMap[statusMeta.state] || 'ag-sf-st-unread';
    return `<span class="ag-sf-cstatus" title="${label}"><span class="ag-sf-st-dot ${cls}" aria-label="${label}"></span></span>`;
  }

  function detectSidebarFolderHeightMode(sec) {
    const parent = sec?.parentElement;
    if (!parent) return 'split';
    let hasVisibleRows = false;
    let toggleCount = 0;
    let allCollapsed = true;
    const siblings = Array.from(parent.children || []);
    for (const sib of siblings) {
      if (!sib || sib === sec) continue;
      if (sib.getAttribute?.('data-testid') === 'conversation-row-sidebar' || sib.querySelector?.('[data-testid="conversation-row-sidebar"]')) {
        hasVisibleRows = true;
      }
      const btns = sib.tagName === 'BUTTON' ? [sib] : Array.from(sib.querySelectorAll?.('button') || []);
      for (const btn of btns) {
        if (!btn.hasAttribute?.('aria-expanded')) continue;
        toggleCount += 1;
        if (btn.getAttribute('aria-expanded') !== 'false') {
          allCollapsed = false;
        }
      }
    }
    return (!hasVisibleRows && toggleCount > 0 && allCollapsed) ? 'full' : 'split';
  }

  function getFoldersContainingConversation(cid) {
    if (!cid) return [];
    return sidebarFoldersState.folders.filter((f) => f.conversationIds.includes(cid));
  }

  function renderDesktopFolderTagsInnerHtml(matchedFolders) {
    if (!Array.isArray(matchedFolders) || matchedFolders.length === 0) return '';
    return matchedFolders.map((f) => {
      const name = String(f?.name || '').trim();
      if (!name) return '';
      return `<span class="ag-sf-ftag" data-folder-tag-id="${escapeHtml(f.id)}" title="${escapeHtml(tr(`所属文件夹：${name}`, `Folder: ${name}`))}">`
        + `<span class="ag-sf-ftag-ico">${folderSvgIcon(10)}</span>`
        + `<span class="ag-sf-ftag-name">${escapeHtml(name)}</span>`
        + `</span>`;
    }).join('');
  }

  function renderDesktopFolderTagsHtml(cid) {
    if (featureFlags.showSidebarFolders === false) return '';
    const matched = getFoldersContainingConversation(cid);
    if (!matched.length) return '';
    const inner = renderDesktopFolderTagsInnerHtml(matched);
    if (!inner) return '';
    const aria = tr(`所属文件夹：${matched.map((f) => f.name).join('、')}`, `Folders: ${matched.map((f) => f.name).join(', ')}`);
    return `<span class="ag-sf-ftags" data-ag-folder-tags="1" aria-label="${escapeHtml(aria)}">${inner}</span>`;
  }

  function clearNativeRowFolderTags(row) {
    if (!row) return;
    const existingTags = Array.from(row.querySelectorAll?.('[data-ag-folder-tags]') || []);
    for (const el of existingTags) safeRemove(el);
    const hostAttrs = Array.from(row.querySelectorAll?.('[data-ag-ftags-host]') || []);
    for (const el of hostAttrs) el.removeAttribute?.('data-ag-ftags-host');
    if (row.hasAttribute?.('data-ag-ftags-host')) row.removeAttribute('data-ag-ftags-host');
  }

  function syncNativeRowFolderTags(row, matchedFolders) {
    if (!row) return;
    if (row.querySelector?.('input, textarea, [contenteditable="true"]')) return;
    const span = row.querySelector?.('span.truncate');
    if (!span || !Array.isArray(matchedFolders) || matchedFolders.length === 0) {
      clearNativeRowFolderTags(row);
      return;
    }
    // 紧跟在标题 span.truncate 同一行右侧展示，不单独起行、不撑高行高
    const hostEl = (span.parentElement && span.parentElement !== row) ? span.parentElement : null;
    if (!hostEl) {
      clearNativeRowFolderTags(row);
      return;
    }
    const innerHtml = renderDesktopFolderTagsInnerHtml(matchedFolders);
    if (!innerHtml) {
      clearNativeRowFolderTags(row);
      return;
    }
    const tagSig = matchedFolders.map((f) => `${f.id}:${f.name}`).join('|');
    const existingInHost = Array.from(hostEl.children || []).find((ch) => ch?.getAttribute?.('data-ag-folder-tags') === '1') || null;
    for (const el of Array.from(row.querySelectorAll?.('[data-ag-folder-tags]') || [])) {
      if (el !== existingInHost) safeRemove(el);
    }
    for (const el of Array.from(row.querySelectorAll?.('[data-ag-ftags-host]') || [])) {
      if (el !== hostEl) el.removeAttribute?.('data-ag-ftags-host');
    }
    if (row !== hostEl && row.hasAttribute?.('data-ag-ftags-host')) row.removeAttribute('data-ag-ftags-host');
    if (hostEl.getAttribute?.('data-ag-ftags-host') !== 'inline') {
      hostEl.setAttribute('data-ag-ftags-host', 'inline');
    }
    let tagsEl = existingInHost;
    if (!tagsEl) {
      tagsEl = document.createElement('span');
      tagsEl.className = 'ag-sf-ftags';
      tagsEl.setAttribute('data-ag-folder-tags', '1');
      if (span.nextSibling) {
        hostEl.insertBefore(tagsEl, span.nextSibling);
      } else {
        hostEl.appendChild(tagsEl);
      }
    }
    if (tagsEl.getAttribute('data-sig') !== tagSig) {
      tagsEl.setAttribute('data-sig', tagSig);
      const aria = tr(`所属文件夹：${matchedFolders.map((f) => f.name).join('、')}`, `Folders: ${matchedFolders.map((f) => f.name).join(', ')}`);
      tagsEl.setAttribute('aria-label', aria);
      tagsEl.innerHTML = innerHtml;
    }
  }

  function syncNativeRowFolderButtons() {
    if (disposed || featureFlags.showSidebarFolders === false || typeof document === 'undefined') return;
    const rows = document.querySelectorAll?.('[data-testid="conversation-row-sidebar"]') || [];
    for (const row of rows) {
      const cid = extractSidebarRowId(row);
      if (!cid) continue;
      const matchedFolders = getFoldersContainingConversation(cid);
      syncNativeRowFolderTags(row, matchedFolders);
      const actionsWrap = row.querySelector?.('.agy-row-actions')
        || row.querySelector?.('[data-testid="conversation-kebab"]')?.parentElement
        || row.querySelector?.('[data-testid="conversation-row-actions"]');
      if (!actionsWrap) continue;
      const inFolder = matchedFolders.length > 0;
      const folderNames = matchedFolders.map((f) => f.name).join(', ');
      const titleTip = inFolder
        ? tr(`已归入：${folderNames}（点击管理文件夹）`, `In: ${folderNames} (manage folders)`)
        : tr('归入自定义文件夹', 'Move to custom folder');
      let btn = actionsWrap.querySelector?.('[data-ag-folder-row-btn]');
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('data-ag-folder-row-btn', '1');
        btn.className = 'agy-button agy-button-icon';
        btn.innerHTML = folderSvgIcon(13);
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
          const btnCid = btn.getAttribute('data-cid') || '';
          if (btnCid) openFolderPickerPopover(btnCid, btn);
        });
        if (actionsWrap.firstChild && typeof actionsWrap.insertBefore === 'function') {
          actionsWrap.insertBefore(btn, actionsWrap.firstChild);
        } else {
          actionsWrap.appendChild(btn);
        }
      }
      if (btn.getAttribute('data-cid') !== cid) btn.setAttribute('data-cid', cid);
      const curFlag = inFolder ? 'true' : 'false';
      if (btn.getAttribute('data-in-folder') !== curFlag) btn.setAttribute('data-in-folder', curFlag);
      if (btn.title !== titleTip) {
        btn.title = titleTip;
        btn.setAttribute('aria-label', titleTip);
      }
    }
  }

  function renderSidebarFoldersSectionDom(sec, domStatusMap = null, nativeOrderMap = null) {
    const activeCid = resolveEffectiveSidebarActiveCid();
    const statusMap = domStatusMap || collectNativeSidebarRowStatusMap();
    const orderMap = nativeOrderMap || collectNativeSidebarRowOrderMap();
    const sortMode = sidebarFoldersState.sortMode === 'recent' ? 'recent' : 'manual';
    const liveTitleMap = new Map();
    try {
      const rows = document.querySelectorAll?.('[data-testid="conversation-row-sidebar"]') || [];
      for (const row of rows) {
        const cid = extractSidebarRowId(row);
        if (cid) liveTitleMap.set(cid, getSidebarRowDisplayTitle(row));
      }
    } catch {}

    const sectionCollapsed = Boolean(sidebarFoldersState.sectionCollapsed);
    sec.setAttribute('data-section-collapsed', sectionCollapsed ? 'true' : 'false');
    let sectionBestState = 'idle';
    const rankState = { waiting: 4, running: 3, error: 2, unread: 1, idle: 0 };
    const aggLabelMap = {
      waiting: tr('有对话等待确认', 'Chat waiting for input'),
      running: tr('有对话运行中', 'Chat running'),
      error: tr('有对话异常', 'Chat error'),
      unread: tr('有未读完成对话', 'Unread chat')
    };

    const folders = sidebarFoldersState.folders;
    let bodyHtml = '';
    if (sectionCollapsed) {
      for (const f of folders) {
        const cids = Array.isArray(f?.conversationIds) ? f.conversationIds : [];
        for (const cid of cids) {
          const st = resolveConversationStatusMeta(cid, activeCid, statusMap);
          if ((rankState[st.state] || 0) > (rankState[sectionBestState] || 0)) {
            sectionBestState = st.state;
          }
        }
      }
    } else if (!folders.length) {
      bodyHtml = `<div class="ag-sf-empty" data-sf-act="create-folder">${escapeHtml(tr('点击右上角 ＋ 创建文件夹整理对话', 'Click + to organize chats into folders'))}</div>`;
    } else {
      bodyHtml = folders.map((f) => {
        let bestState = 'idle';
        const rowHtmlList = [];
        const displayCids = getDisplayedFolderConversationIds(f, activeCid, statusMap, orderMap);
        for (const cid of displayCids) {
          const st = resolveConversationStatusMeta(cid, activeCid, statusMap);
          if ((rankState[st.state] || 0) > (rankState[bestState] || 0)) {
            bestState = st.state;
          }
          if ((rankState[st.state] || 0) > (rankState[sectionBestState] || 0)) {
            sectionBestState = st.state;
          }
          if (!f.collapsed) {
            const titleText = resolveConversationDisplayTitle(cid, liveTitleMap);
            const isActive = Boolean(activeCid && activeCid === cid);
            const isUnread = st.state === 'unread';
            rowHtmlList.push(
              `<div class="ag-sf-conv-row" draggable="true" data-sf-act="switch-conv" data-cid="${escapeHtml(cid)}" data-fid="${escapeHtml(f.id)}" data-active="${isActive ? 'true' : 'false'}" data-status="${escapeHtml(st.state)}" data-unread="${isUnread ? 'true' : 'false'}" title="${escapeHtml(titleText)}">`
              + `<span class="ag-sf-ctitle">${escapeHtml(titleText)}</span>`
              + renderConvStatusHtml(st)
              + `<button class="ag-sf-cremove" type="button" data-sf-act="remove-conv" data-cid="${escapeHtml(cid)}" data-fid="${escapeHtml(f.id)}" title="${escapeHtml(tr('从文件夹移出', 'Remove from folder'))}" aria-label="${escapeHtml(tr('从文件夹移出', 'Remove from folder'))}">×</button>`
              + `</div>`
            );
          }
        }
        const itemsHtml = f.collapsed
          ? ''
          : `<div class="ag-sf-items">${
              f.conversationIds.length === 0
                ? `<div class="ag-sf-conv-empty" data-sf-act="manage-folder" data-fid="${escapeHtml(f.id)}">${escapeHtml(tr('空文件夹 · 点击添加对话', 'Empty · Click to add chats'))}</div>`
                : rowHtmlList.join('')
            }</div>`;
        const folderDotHtml = (f.collapsed && bestState !== 'idle')
          ? `<span class="ag-sf-fdot" data-state="${escapeHtml(bestState)}" title="${escapeHtml(aggLabelMap[bestState] || '')}"></span>`
          : '';
        return `<div class="ag-sf-folder" data-fid="${escapeHtml(f.id)}">`
          + `<div class="ag-sf-folder-row" draggable="true" data-sf-act="toggle-folder" data-fid="${escapeHtml(f.id)}" data-collapsed="${f.collapsed ? 'true' : 'false'}">`
          + `<span class="ag-sf-caret">${chevronSvgIcon()}</span>`
          + `<span class="ag-sf-ficon">${folderSvgIcon(15)}</span>`
          + `<span class="ag-sf-fname" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</span>`
          + folderDotHtml
          + `<span class="ag-sf-fcount">${f.conversationIds.length}</span>`
          + `<button class="ag-sf-fmore" type="button" data-sf-act="folder-menu" data-fid="${escapeHtml(f.id)}" title="${escapeHtml(tr('管理文件夹', 'Folder actions'))}" aria-label="${escapeHtml(tr('管理文件夹', 'Folder actions'))}">${dotsSvgIcon()}</button>`
          + `</div>`
          + itemsHtml
          + `</div>`;
      }).join('');
    }

    const sortTitle = sortMode === 'recent'
      ? tr('当前：按最近活跃时间排序（点击切回手动排序）', 'Sorted by recent activity (click for manual order)')
      : tr('当前：手动排序（点击切换为按最近活跃时间排序）', 'Manual order (click to sort by recent activity)');
    const sortLabel = sortMode === 'recent' ? tr('时间', 'Recent') : tr('手动', 'Manual');
    const sectionToggleTip = sectionCollapsed
      ? tr('展开文件夹列表', 'Expand folders')
      : tr('折叠文件夹列表', 'Collapse folders');
    const sectionDotHtml = (sectionCollapsed && sectionBestState !== 'idle')
      ? `<span class="ag-sf-fdot" data-state="${escapeHtml(sectionBestState)}" title="${escapeHtml(aggLabelMap[sectionBestState] || '')}"></span>`
      : '';
    sec.innerHTML = `<div class="ag-sf-hdr">`
      + `<button class="ag-sf-hdr-toggle" type="button" data-sf-act="toggle-section" aria-expanded="${sectionCollapsed ? 'false' : 'true'}" title="${escapeHtml(sectionToggleTip)}" aria-label="${escapeHtml(sectionToggleTip)}">`
      + `<span class="ag-sf-hdr-title">${escapeHtml(tr('文件夹', 'Folders'))}</span>`
      + `<span class="ag-sf-hdr-caret">${sectionChevronSvgIcon()}</span>`
      + sectionDotHtml
      + `</button>`
      + `<div class="ag-sf-hdr-acts">`
      + (sectionCollapsed ? '' : `<button class="ag-sf-sort-btn" type="button" data-sf-act="toggle-sort" data-sort-mode="${sortMode}" title="${escapeHtml(sortTitle)}" aria-label="${escapeHtml(sortTitle)}">${sortModeSvgIcon(sortMode)}<span>${escapeHtml(sortLabel)}</span></button>`)
      + `<button class="ag-sf-icon-btn" type="button" data-sf-act="create-folder" title="${escapeHtml(tr('新建文件夹', 'New Folder'))}" aria-label="${escapeHtml(tr('新建文件夹', 'New Folder'))}">${plusSvgIcon()}</button>`
      + `</div>`
      + `</div>`
      + bodyHtml;
    syncSidebarShortcutBadges();
  }

  function computeSidebarDropEdgePos(targetEl, clientY, fallbackPos = 'after') {
    if (!targetEl || !Number.isFinite(Number(clientY))) return fallbackPos;
    const rect = targetEl.getBoundingClientRect?.();
    if (!rect || !(Number(rect.height) > 0)) return fallbackPos;
    return Number(clientY) < (rect.top + rect.height / 2) ? 'before' : 'after';
  }

  function resolveSidebarDropContext(sec, ev) {
    const kind = sidebarFolderDragState.kind;
    if (!kind) return null;
    const targetNode = (ev.target && ev.target.nodeType === 1) ? ev.target : ev.target?.parentElement;
    if (!targetNode || (sec && !sec.contains(targetNode))) return null;

    if (kind === 'folder') {
      const folderBox = targetNode.closest?.('.ag-sf-folder');
      const targetRow = targetNode.closest?.('.ag-sf-folder-row') || folderBox?.querySelector?.('.ag-sf-folder-row');
      if (!targetRow) return null;
      const targetFid = targetRow.getAttribute('data-fid') || '';
      if (!targetFid || targetFid === sidebarFolderDragState.folderId) return null;
      const fromChildArea = !targetNode.closest?.('.ag-sf-folder-row');
      const pos = fromChildArea ? 'after' : computeSidebarDropEdgePos(targetRow, ev.clientY, sidebarFolderDragState.dropPos || 'after');
      return { kind: 'folder', el: targetRow, targetFid, targetCid: '', pos };
    }

    if (kind === 'conv') {
      const convRow = targetNode.closest?.('.ag-sf-conv-row');
      if (convRow) {
        const targetFid = convRow.getAttribute('data-fid') || '';
        const targetCid = convRow.getAttribute('data-cid') || '';
        if (!targetFid || !targetCid) return null;
        if (targetFid === sidebarFolderDragState.folderId && targetCid === sidebarFolderDragState.cid) return null;
        const pos = computeSidebarDropEdgePos(convRow, ev.clientY, sidebarFolderDragState.dropPos || 'before');
        return { kind: 'conv', el: convRow, targetFid, targetCid, pos };
      }
      const folderRow = targetNode.closest?.('.ag-sf-folder-row') || targetNode.closest?.('.ag-sf-conv-empty');
      if (folderRow) {
        const targetFid = folderRow.getAttribute('data-fid') || '';
        if (!targetFid) return null;
        return { kind: 'conv', el: folderRow, targetFid, targetCid: '', pos: 'inside' };
      }
    }
    return null;
  }

  function handleSidebarFoldersContextMenu(ev) {
    if (disposed || featureFlags.showSidebarFolders === false || typeof document === 'undefined') return false;
    const t = (ev?.target && ev.target.nodeType === 1) ? ev.target : ev?.target?.parentElement;
    if (!t) return false;
    if (t.closest?.(`#${SIDEBAR_FOLDER_MENU_ID}, #${SIDEBAR_FOLDER_PICKER_ID}, #${SIDEBAR_FOLDER_MODAL_ID}`)) {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
      return true;
    }
    const sec = document.getElementById(SIDEBAR_FOLDERS_SECTION_ID);
    if (!sec || !sec.contains?.(t)) return false;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
    const point = {
      clientX: Number(ev.clientX) || 0,
      clientY: Number(ev.clientY) || 0
    };
    const convRow = t.closest?.('.ag-sf-conv-row');
    if (convRow) {
      const cid = convRow.getAttribute('data-cid') || '';
      const fid = convRow.getAttribute('data-fid') || '';
      if (cid) {
        openFolderConvContextMenu(cid, fid, point);
        return true;
      }
    }
    const folderRow = t.closest?.('.ag-sf-folder-row');
    if (folderRow) {
      const fid = folderRow.getAttribute('data-fid') || '';
      if (fid) {
        openFolderActionMenu(fid, point, { isContextMenu: true });
        return true;
      }
    }
    openFolderSectionContextMenu(point);
    return true;
  }

  function bindSidebarFoldersSectionEvents(sec) {
    if (sec.__agFoldersBound) return;
    sec.__agFoldersBound = true;
    sec.addEventListener('click', (ev) => {
      const actEl = ev.target?.closest?.('[data-sf-act]');
      if (!actEl) return;
      const act = actEl.getAttribute('data-sf-act');
      const fid = actEl.getAttribute('data-fid') || '';
      const cid = actEl.getAttribute('data-cid') || '';
      if (act === 'create-folder') {
        ev.preventDefault();
        ev.stopPropagation();
        openFolderModal({ mode: 'create' });
      } else if (act === 'toggle-section') {
        ev.preventDefault();
        ev.stopPropagation();
        toggleSidebarFoldersSectionCollapsed();
      } else if (act === 'toggle-sort') {
        ev.preventDefault();
        ev.stopPropagation();
        toggleSidebarFoldersSortMode();
      } else if (act === 'folder-menu' && fid) {
        ev.preventDefault();
        ev.stopPropagation();
        openFolderActionMenu(fid, actEl);
      } else if (act === 'toggle-folder' && fid) {
        ev.preventDefault();
        toggleSidebarFolderCollapsed(fid);
      } else if (act === 'manage-folder' && fid) {
        ev.preventDefault();
        openFolderModal({ mode: 'manage', folderId: fid });
      } else if (act === 'remove-conv' && fid && cid) {
        ev.preventDefault();
        ev.stopPropagation();
        removeConversationFromFolder(cid, fid);
      } else if (act === 'switch-conv' && cid) {
        ev.preventDefault();
        applySidebarFolderActiveImmediate(cid);
        void switchToConversationInternal(cid, { fastSwitch: true, avoidExpandNative: true }).finally(() => {
          if (!disposed && featureFlags.showSidebarFolders !== false && typeof syncSidebarFoldersUi === 'function') {
            syncSidebarFoldersUi();
            syncSidebarShortcutBadges();
          }
        });
      }
    });

    sec.addEventListener('contextmenu', (ev) => {
      handleSidebarFoldersContextMenu(ev);
    });

    sec.addEventListener('dragstart', (ev) => {
      const t = (ev.target && ev.target.nodeType === 1) ? ev.target : ev.target?.parentElement;
      if (!t || t.closest?.('button')) {
        ev.preventDefault?.();
        return;
      }
      const convRow = t.closest?.('.ag-sf-conv-row');
      const folderRow = !convRow ? t.closest?.('.ag-sf-folder-row') : null;
      if (!convRow && !folderRow) return;
      clearSidebarFolderDragState();
      closeSidebarFolderPopovers(true);
      if (convRow) {
        const fid = convRow.getAttribute('data-fid') || '';
        const cid = convRow.getAttribute('data-cid') || '';
        if (!fid || !cid) return;
        sidebarFolderDragState.kind = 'conv';
        sidebarFolderDragState.folderId = fid;
        sidebarFolderDragState.cid = cid;
        sidebarFolderDragState.sourceEl = convRow;
      } else {
        const fid = folderRow.getAttribute('data-fid') || '';
        if (!fid) return;
        sidebarFolderDragState.kind = 'folder';
        sidebarFolderDragState.folderId = fid;
        sidebarFolderDragState.cid = '';
        sidebarFolderDragState.sourceEl = folderRow;
      }
      try { sidebarFolderDragState.sourceEl.classList?.add?.('ag-sf-dragging'); } catch {}
      try {
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', `${sidebarFolderDragState.kind}:${sidebarFolderDragState.folderId}:${sidebarFolderDragState.cid}`);
        }
      } catch {}
    });

    sec.addEventListener('dragover', (ev) => {
      if (!sidebarFolderDragState.kind) return;
      const ctx = resolveSidebarDropContext(sec, ev);
      if (!ctx) {
        setSidebarFolderDropIndicator(null, '');
        if (sidebarFolderDragState.expandTimer) {
          clearTimeout(sidebarFolderDragState.expandTimer);
          sidebarFolderDragState.expandTimer = null;
        }
        return;
      }
      ev.preventDefault?.();
      try { if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'; } catch {}
      const prevEl = sidebarFolderDragState.dropTargetEl;
      setSidebarFolderDropIndicator(ctx.el, ctx.pos);

      if (ctx.kind === 'conv' && ctx.pos === 'inside') {
        if (prevEl !== ctx.el) {
          if (sidebarFolderDragState.expandTimer) {
            clearTimeout(sidebarFolderDragState.expandTimer);
            sidebarFolderDragState.expandTimer = null;
          }
          const hoverFolder = sidebarFoldersState.folders.find((f) => f.id === ctx.targetFid);
          if (hoverFolder && hoverFolder.collapsed) {
            const hoverFid = hoverFolder.id;
            sidebarFolderDragState.expandTimer = setTimeout(() => {
              sidebarFolderDragState.expandTimer = null;
              const fObj = sidebarFoldersState.folders.find((f) => f.id === hoverFid);
              if (fObj && fObj.collapsed && sidebarFolderDragState.kind === 'conv') {
                fObj.collapsed = false;
                persistSidebarFolders();
                syncSidebarFoldersUi({ force: true });
                sidebarFolderDragState.dropTargetEl = null;
                const newSrc = Array.from(sec.querySelectorAll?.('.ag-sf-conv-row') || [])
                  .find((el) => el.getAttribute('data-cid') === sidebarFolderDragState.cid && el.getAttribute('data-fid') === sidebarFolderDragState.folderId);
                if (newSrc) {
                  sidebarFolderDragState.sourceEl = newSrc;
                  newSrc.classList?.add?.('ag-sf-dragging');
                }
              }
            }, 550);
          }
        }
      } else if (sidebarFolderDragState.expandTimer) {
        clearTimeout(sidebarFolderDragState.expandTimer);
        sidebarFolderDragState.expandTimer = null;
      }
    });

    sec.addEventListener('dragleave', (ev) => {
      if (!sidebarFolderDragState.kind || !sidebarFolderDragState.dropTargetEl) return;
      const rel = ev.relatedTarget;
      if (rel && sidebarFolderDragState.dropTargetEl.contains?.(rel)) return;
      if (rel && sec.contains?.(rel)) return;
      setSidebarFolderDropIndicator(null, '');
      if (sidebarFolderDragState.expandTimer) {
        clearTimeout(sidebarFolderDragState.expandTimer);
        sidebarFolderDragState.expandTimer = null;
      }
    });

    sec.addEventListener('drop', (ev) => {
      if (!sidebarFolderDragState.kind) return;
      ev.preventDefault?.();
      ev.stopPropagation?.();
      const ctx = resolveSidebarDropContext(sec, ev);
      const dragKind = sidebarFolderDragState.kind;
      const dragFid = sidebarFolderDragState.folderId;
      const dragCid = sidebarFolderDragState.cid;
      const savedPos = sidebarFolderDragState.dropPos;
      clearSidebarFolderDragState();
      if (!ctx) return;
      if (dragKind === 'folder') {
        reorderSidebarFolder(dragFid, ctx.targetFid, ctx.pos || savedPos || 'after');
      } else if (dragKind === 'conv') {
        const finalPos = ctx.pos === 'inside' ? 'after' : (ctx.pos || savedPos || 'before');
        moveConversationInFolders(dragCid, dragFid, ctx.targetFid, ctx.targetCid, finalPos);
      }
    });

    sec.addEventListener('dragend', () => {
      clearSidebarFolderDragState();
    });
  }

  function syncSidebarFoldersUi(opts = {}) {
    if (disposed || featureFlags.showSidebarFolders === false || typeof document === 'undefined') return false;
    loadSidebarFoldersFromLocalStorage();
    if (refreshCachedTitlesFromVisibleRows() && !opts.skipPersistTitle) {
      persistSidebarFolders({ syncHost: true });
    }
    const host = findSidebarFoldersHost();
    if (!host) return false;
    ensureSidebarFoldersStyles();
    const theme = resolveSidebarFolderTheme();
    let sec = document.getElementById(SIDEBAR_FOLDERS_SECTION_ID);
    if (!sec || sec.parentElement !== host) {
      if (sec) safeRemove(sec);
      sec = document.createElement('section');
      sec.id = SIDEBAR_FOLDERS_SECTION_ID;
      sec.setAttribute('aria-label', tr('自定义会话文件夹', 'Custom Chat Folders'));
      if (host.firstChild && typeof host.insertBefore === 'function') {
        host.insertBefore(sec, host.firstChild);
      } else {
        host.appendChild(sec);
      }
      bindSidebarFoldersSectionEvents(sec);
    }
    sec.setAttribute('data-ag-theme', theme);
    const heightMode = detectSidebarFolderHeightMode(sec);
    if (sec.getAttribute('data-height-mode') !== heightMode) {
      sec.setAttribute('data-height-mode', heightMode);
    }
    if (sidebarFolderDragState.kind && !opts.force) {
      return true;
    }
    const activeCid = resolveEffectiveSidebarActiveCid();
    trackSidebarFolderActiveSession(activeCid);
    const domStatusMap = collectNativeSidebarRowStatusMap();
    const nativeOrderMap = collectNativeSidebarRowOrderMap();
    const sortMode = sidebarFoldersState.sortMode === 'recent' ? 'recent' : 'manual';
    const titleSig = sidebarFoldersState.folders.map((f) => {
      const displayCids = getDisplayedFolderConversationIds(f, activeCid, domStatusMap, nativeOrderMap);
      return `${f.id}:${f.collapsed ? 1 : 0}:${f.name}:${displayCids.map((c) => {
        const st = resolveConversationStatusMeta(c, activeCid, domStatusMap);
        return `${c}=${resolveConversationDisplayTitle(c)}=${st.state}=${st.timeText}`;
      }).join(',')}`;
    }).join('|');
    const sig = `${theme}::${uiLang}::${sidebarFoldersState.sectionCollapsed ? '1' : '0'}::${sortMode}::${heightMode}::${activeCid}::${sidebarFoldersState.rev}::${titleSig}`;
    if (opts.force || sidebarFoldersState.lastRenderSig !== sig) {
      sidebarFoldersState.lastRenderSig = sig;
      renderSidebarFoldersSectionDom(sec, domStatusMap, nativeOrderMap);
    }
    syncNativeRowFolderButtons();
    if (featureFlags.showProjectGroups === true && typeof syncSidebarProjectGroupsUi === 'function') {
      syncSidebarProjectGroupsUi();
    }
    return true;
  }

  function closeSidebarFolderPopovers(keepModal = false) {
    folderPickerState = { open: false, cid: '', anchorEl: null };
    folderMenuState = { open: false, kind: '', folderId: '', cid: '', anchorEl: null };
    safeRemove(document.getElementById(SIDEBAR_FOLDER_PICKER_ID));
    safeRemove(document.getElementById(SIDEBAR_FOLDER_MENU_ID));
    if (!keepModal) {
      folderModalState = { open: false, mode: '', folderId: '', cid: '', assignCid: '', selectedIds: new Set(), search: '', error: '', busy: false };
      safeRemove(document.getElementById(SIDEBAR_FOLDER_MODAL_ID));
    }
  }

  function clearSidebarFoldersUi() {
    clearSidebarFolderDragState();
    closeSidebarFolderPopovers(false);
    sidebarFolderActiveGuard.cid = '';
    sidebarFolderActiveGuard.switchedAt = 0;
    sidebarFolderOptimisticActive.cid = '';
    sidebarFolderOptimisticActive.locAtSet = '';
    sidebarFolderOptimisticActive.until = 0;
    if (sidebarFolderActiveSyncTimer) {
      clearTimeout(sidebarFolderActiveSyncTimer);
      sidebarFolderActiveSyncTimer = null;
    }
    sidebarFolderTitleOverrideMap.clear();
    sidebarFolderManualReadUntilMap.clear();
    sidebarFoldersState.lastRenderSig = '';
    if (sidebarFoldersState.saveTimer) {
      clearTimeout(sidebarFoldersState.saveTimer);
      sidebarFoldersState.saveTimer = null;
    }
    if (sidebarFoldersState.hydrateRetryTimer) {
      clearTimeout(sidebarFoldersState.hydrateRetryTimer);
      sidebarFoldersState.hydrateRetryTimer = null;
    }
    if (typeof document !== 'undefined') {
      safeRemove(document.getElementById(SIDEBAR_FOLDERS_SECTION_ID));
      safeRemove(document.getElementById(SIDEBAR_FOLDERS_STYLE_ID));
      document.querySelectorAll?.('[data-ag-folder-row-btn]')?.forEach?.(safeRemove);
      document.querySelectorAll?.('[data-ag-folder-tags]')?.forEach?.(safeRemove);
      document.querySelectorAll?.('[data-ag-ftags-host]')?.forEach?.((el) => el.removeAttribute?.('data-ag-ftags-host'));
    }
    if (!disposed && featureFlags.showProjectGroups === true && typeof syncSidebarProjectGroupsUi === 'function') {
      syncSidebarProjectGroupsUi();
    }
  }

  async function callSidebarConversationLsRpc(rpcPath, payload = {}) {
    if (disposed || typeof fetch !== 'function') {
      return { ok: false, status: 0, error: tr('当前环境不支持该操作', 'Operation unavailable') };
    }
    const csrf = resolveLanguageServerCsrfToken();
    if (!csrf) {
      return { ok: false, status: 0, error: tr('未获取到客户端会话凭证，请稍后重试', 'Missing client session token') };
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch {} }, 6000) : null;
    try {
      const resp = await fetch(rpcPath, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': csrf,
          'x-antigravity-csrf-token': csrf
        },
        body: JSON.stringify(payload || {}),
        signal: controller ? controller.signal : undefined
      });
      let data = null;
      try {
        if (typeof resp.json === 'function') data = await resp.json();
      } catch {}
      if (!resp.ok) {
        const msg = String(data?.message || data?.error || `HTTP ${resp.status}`).trim();
        const unimplemented = resp.status === 404 || resp.status === 501 || /unimplemented/i.test(String(data?.code || msg));
        return { ok: false, status: resp.status, unimplemented, error: msg, data };
      }
      return { ok: true, status: resp.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: String(err?.message || tr('请求失败，请稍后重试', 'Request failed')) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function updateSidebarConversationAnnotations(cid, annotations = {}) {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return { ok: false, error: tr('无效对话 ID', 'Invalid chat ID') };
    let res = await callSidebarConversationLsRpc(
      '/exa.language_server_pb.LanguageServerService/UpdateConversationAnnotations',
      { cascadeId: cleanCid, annotations, mergeAnnotations: true }
    );
    if (!res.ok && res.unimplemented) {
      res = await callSidebarConversationLsRpc(
        '/product.v1.ConversationService/UpdateConversation',
        { conversationId: cleanCid, annotations }
      );
    }
    return res;
  }

  function removeConversationFromAllFolders(cid, opts = {}) {
    loadSidebarFoldersFromLocalStorage();
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return false;
    let changed = false;
    for (const f of sidebarFoldersState.folders) {
      const prevLen = f.conversationIds.length;
      if (prevLen > 0) {
        f.conversationIds = f.conversationIds.filter((x) => x !== cleanCid);
        if (f.conversationIds.length !== prevLen) changed = true;
      }
    }
    if (opts.clearTitleCache && sidebarFoldersState.titleCache[cleanCid]) {
      delete sidebarFoldersState.titleCache[cleanCid];
      changed = true;
    }
    if (changed) {
      persistSidebarFolders({ immediate: true });
    }
    return changed;
  }

  async function renameSidebarConversation(cid, rawTitle) {
    const cleanCid = String(cid || '').trim();
    const cleanTitle = String(rawTitle || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!cleanCid) return { ok: false, error: tr('无效对话', 'Invalid chat') };
    if (!cleanTitle) return { ok: false, error: tr('请输入对话标题', 'Please enter a chat title') };
    const res = await updateSidebarConversationAnnotations(cleanCid, { title: cleanTitle });
    if (!res.ok) return res;
    loadSidebarFoldersFromLocalStorage();
    sidebarFolderTitleOverrideMap.set(cleanCid, { title: cleanTitle, until: Date.now() + 12000 });
    sidebarFoldersState.titleCache[cleanCid] = cleanTitle;
    const prevSum = cascadeSummaryMap.get(cleanCid);
    if (prevSum) {
      prevSum.title = cleanTitle;
      prevSum.annotationTitle = cleanTitle;
      prevSum.hasAnnotationTitle = true;
    } else {
      cascadeSummaryMap.set(cleanCid, {
        id: cleanCid,
        title: cleanTitle,
        annotationTitle: cleanTitle,
        summary: '',
        hasAnnotationTitle: true,
        projectId: '',
        project: '',
        mtime: Date.now(),
        rawStatus: '',
        runState: 'idle',
        lastUserViewMs: 0,
        markedAsUnread: false,
        unread: false
      });
    }
    persistSidebarFolders({ immediate: true });
    syncSidebarFoldersUi({ force: true, skipPersistTitle: true });
    showQuickToast(tr('已重命名对话', 'Chat renamed'));
    return { ok: true, title: cleanTitle };
  }

  async function toggleSidebarConversationUnread(cid, targetUnread) {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return { ok: false, error: tr('无效对话', 'Invalid chat') };
    const activeCid = resolveEffectiveSidebarActiveCid();
    const domStatusMap = collectNativeSidebarRowStatusMap();
    const curState = resolveConversationStatusMeta(cleanCid, activeCid, domStatusMap);
    const nextUnread = typeof targetUnread === 'boolean' ? targetUnread : (curState.state !== 'unread');
    const now = Date.now();
    const annotations = nextUnread
      ? { markedAsUnread: true }
      : { markedAsUnread: false, lastUserViewTime: new Date(now).toISOString() };
    const res = await updateSidebarConversationAnnotations(cleanCid, annotations);
    if (!res.ok) {
      showQuickToast(res.error || tr('更新未读状态失败', 'Failed to update read status'));
      return res;
    }
    const prevSum = cascadeSummaryMap.get(cleanCid);
    if (nextUnread) {
      sidebarFolderManualReadUntilMap.delete(cleanCid);
      sidebarFolderBgUnreadSet.add(cleanCid);
      sidebarFolderViewedAtMap.delete(cleanCid);
      if (prevSum) {
        prevSum.markedAsUnread = true;
        prevSum.unread = true;
      } else {
        cascadeSummaryMap.set(cleanCid, {
          id: cleanCid,
          title: resolveConversationDisplayTitle(cleanCid),
          projectId: '',
          project: '',
          mtime: now,
          rawStatus: '',
          runState: 'idle',
          lastUserViewMs: 0,
          markedAsUnread: true,
          unread: true
        });
      }
    } else {
      sidebarFolderManualReadUntilMap.set(cleanCid, now + 8000);
      sidebarFolderBgUnreadSet.delete(cleanCid);
      dockStateTracker.domUnreadIds?.delete?.(cleanCid);
      dockStateTracker.bgCompletedUnreadIds?.delete?.(cleanCid);
      sidebarFolderViewedAtMap.set(cleanCid, now);
      if (prevSum) {
        prevSum.markedAsUnread = false;
        prevSum.unread = false;
        prevSum.lastUserViewMs = now;
      }
    }
    syncSidebarFoldersUi({ force: true });
    showQuickToast(nextUnread ? tr('已标为未读', 'Marked as unread') : tr('已标为已读', 'Marked as read'));
    return { ok: true, unread: nextUnread };
  }

  async function stopSidebarConversation(cid) {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return { ok: false, error: tr('无效对话', 'Invalid chat') };
    const res = await callSidebarConversationLsRpc(
      '/exa.language_server_pb.LanguageServerService/CancelCascadeInvocation',
      { cascadeId: cleanCid }
    );
    if (!res.ok) {
      showQuickToast(res.error || tr('停止对话失败', 'Failed to stop chat'));
      return res;
    }
    const prevSum = cascadeSummaryMap.get(cleanCid);
    if (prevSum) prevSum.runState = 'idle';
    dockStateTracker.bgBusyIds?.delete?.(cleanCid);
    syncSidebarFoldersUi({ force: true });
    showQuickToast(tr('已发送停止指令', 'Stop requested'));
    void refreshCascadeTrajectorySummaries();
    return { ok: true };
  }

  async function archiveSidebarConversation(cid) {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return { ok: false, error: tr('无效对话', 'Invalid chat') };
    const res = await updateSidebarConversationAnnotations(cleanCid, { archived: true });
    if (!res.ok) {
      showQuickToast(res.error || tr('归档对话失败', 'Failed to archive chat'));
      return res;
    }
    removeConversationFromAllFolders(cleanCid);
    sidebarArchivedConvIds.add(cleanCid);
    cascadeSummaryMap.delete(cleanCid);
    sidebarProjectGroupsState.catalogConvs = sidebarProjectGroupsState.catalogConvs.filter((c) => c && c.id !== cleanCid);
    sidebarFolderBgUnreadSet.delete(cleanCid);
    sidebarFolderTitleOverrideMap.delete(cleanCid);
    syncSidebarFoldersUi({ force: true });
    if (featureFlags.showProjectGroups === true && typeof syncSidebarProjectGroupsUi === 'function') {
      syncSidebarProjectGroupsUi({ force: true });
    }
    showQuickToast(tr('已归档对话', 'Chat archived'));
    return { ok: true };
  }

  async function deleteSidebarConversation(cid) {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return { ok: false, error: tr('无效对话', 'Invalid chat') };
    let res = await callSidebarConversationLsRpc(
      '/exa.language_server_pb.LanguageServerService/DeleteCascadeTrajectory',
      { cascadeId: cleanCid }
    );
    if (!res.ok && res.unimplemented) {
      res = await callSidebarConversationLsRpc(
        '/product.v1.ConversationService/DeleteConversation',
        { conversationId: cleanCid }
      );
    }
    if (!res.ok) return res;
    removeConversationFromAllFolders(cleanCid, { clearTitleCache: true });
    sidebarArchivedConvIds.add(cleanCid);
    cascadeSummaryMap.delete(cleanCid);
    sidebarProjectGroupsState.catalogConvs = sidebarProjectGroupsState.catalogConvs.filter((c) => c && c.id !== cleanCid);
    sidebarFolderBgUnreadSet.delete(cleanCid);
    sidebarFolderTitleOverrideMap.delete(cleanCid);
    syncSidebarFoldersUi({ force: true });
    if (featureFlags.showProjectGroups === true && typeof syncSidebarProjectGroupsUi === 'function') {
      syncSidebarProjectGroupsUi({ force: true });
    }
    showQuickToast(tr('已彻底删除对话', 'Chat deleted'));
    return { ok: true };
  }

  function positionSidebarFolderPopover(pop, anchorOrPoint) {
    if (!pop || typeof window === 'undefined') return;
    const isPoint = Boolean(anchorOrPoint && typeof anchorOrPoint.getBoundingClientRect !== 'function' && (typeof anchorOrPoint.clientX === 'number' || typeof anchorOrPoint.clientY === 'number'));
    const rect = isPoint
      ? {
          left: Number(anchorOrPoint.clientX) || 40,
          right: Number(anchorOrPoint.clientX) || 40,
          top: Number(anchorOrPoint.clientY) || 80,
          bottom: Number(anchorOrPoint.clientY) || 80
        }
      : (anchorOrPoint?.getBoundingClientRect?.() || { left: 40, top: 80, bottom: 100, right: 200 });
    const vw = Number(window.innerWidth) || 1280;
    const vh = Number(window.innerHeight) || 800;
    const pw = Math.max(196, Math.min(280, pop.offsetWidth || 215));
    const ph = Math.min(360, pop.offsetHeight || 220);
    const left = Math.max(8, Math.min(vw - pw - 8, rect.left));
    const top = isPoint
      ? ((rect.top + ph + 8 <= vh) ? Math.max(8, rect.top) : Math.max(8, Math.min(vh - ph - 8, rect.top - ph)))
      : ((rect.bottom + ph + 10 <= vh) ? (rect.bottom + 4) : Math.max(8, rect.top - ph - 4));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function openFolderPickerPopover(cid, anchorOrPoint) {
    if (disposed || typeof document === 'undefined' || !document.body) return;
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return;
    const isPoint = Boolean(anchorOrPoint && typeof anchorOrPoint.getBoundingClientRect !== 'function' && (typeof anchorOrPoint.clientX === 'number' || typeof anchorOrPoint.clientY === 'number'));
    if (!isPoint && folderPickerState.open && folderPickerState.cid === cleanCid && document.getElementById(SIDEBAR_FOLDER_PICKER_ID)) {
      closeSidebarFolderPopovers(true);
      return;
    }
    try { closeFileContextMenu(); } catch {}
    closeSidebarFolderPopovers(true);
    loadSidebarFoldersFromLocalStorage();
    ensureSidebarFoldersStyles();
    folderPickerState = { open: true, cid: cleanCid, anchorEl: isPoint ? null : anchorOrPoint };
    const pop = document.createElement('div');
    pop.id = SIDEBAR_FOLDER_PICKER_ID;
    pop.setAttribute('data-ag-theme', resolveSidebarFolderTheme());
    const renderPicker = () => {
      const folders = sidebarFoldersState.folders;
      const itemsHtml = folders.length
        ? folders.map((f) => {
            const checked = f.conversationIds.includes(cleanCid);
            return `<button class="ag-sf-pop-item" type="button" data-fp-toggle="${escapeHtml(f.id)}" data-checked="${checked ? 'true' : 'false'}">`
              + `<span class="ag-sf-pop-check">${checked ? '✓' : ''}</span>`
              + `<span class="ag-sf-fname">${escapeHtml(f.name)}</span>`
              + `</button>`;
          }).join('')
        : `<div class="ag-sf-conv-empty" style="padding:6px 8px">${escapeHtml(tr('暂无文件夹，请先新建', 'No folders yet'))}</div>`;
      pop.innerHTML = `<div class="ag-sf-pop-title">${escapeHtml(tr('归入自定义文件夹', 'Add to Folder'))}</div>`
        + `<div class="ag-sf-pop-list">${itemsHtml}</div>`
        + `<div class="ag-sf-pop-div"></div>`
        + `<button class="ag-sf-pop-item" type="button" data-fp-new="1"><span>＋</span><span>${escapeHtml(tr('新建文件夹并归入…', 'New folder & add…'))}</span></button>`;
    };
    renderPicker();
    pop.addEventListener('contextmenu', (ev) => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
    });
    pop.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const tBtn = ev.target?.closest?.('[data-fp-toggle]');
      if (tBtn) {
        const fid = tBtn.getAttribute('data-fp-toggle');
        const folder = sidebarFoldersState.folders.find((f) => f.id === fid);
        if (folder) {
          if (folder.conversationIds.includes(cleanCid)) removeConversationFromFolder(cleanCid, fid);
          else assignConversationToFolder(cleanCid, fid);
          renderPicker();
        }
        return;
      }
      if (ev.target?.closest?.('[data-fp-new]')) {
        closeSidebarFolderPopovers(true);
        openFolderModal({ mode: 'create', assignCid: cleanCid });
      }
    });
    document.body.appendChild(pop);
    positionSidebarFolderPopover(pop, anchorOrPoint);
  }

  function openFolderActionMenu(folderId, anchorOrPoint, opts = {}) {
    if (disposed || typeof document === 'undefined' || !document.body) return;
    const isCtx = Boolean(opts.isContextMenu);
    if (!isCtx && folderMenuState.open && folderMenuState.kind === 'folder' && folderMenuState.folderId === folderId && document.getElementById(SIDEBAR_FOLDER_MENU_ID)) {
      closeSidebarFolderPopovers(true);
      return;
    }
    const idx = sidebarFoldersState.folders.findIndex((f) => f.id === folderId);
    if (idx < 0) return;
    const folder = sidebarFoldersState.folders[idx];
    try { closeFileContextMenu(); } catch {}
    closeSidebarFolderPopovers(true);
    ensureSidebarFoldersStyles();
    const isPoint = Boolean(anchorOrPoint && typeof anchorOrPoint.getBoundingClientRect !== 'function' && (typeof anchorOrPoint.clientX === 'number' || typeof anchorOrPoint.clientY === 'number'));
    folderMenuState = { open: true, kind: 'folder', folderId, cid: '', anchorEl: isPoint ? null : anchorOrPoint };
    const menu = document.createElement('div');
    menu.id = SIDEBAR_FOLDER_MENU_ID;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-menu-kind', 'folder');
    menu.setAttribute('data-ag-theme', resolveSidebarFolderTheme());
    const canUp = idx > 0;
    const canDown = idx < sidebarFoldersState.folders.length - 1;
    const collapseLabel = folder.collapsed ? tr('展开文件夹', 'Expand folder') : tr('折叠文件夹', 'Collapse folder');
    menu.innerHTML = `<button class="ag-sf-pop-item" type="button" data-fm-act="toggle-collapse">${escapeHtml(collapseLabel)}</button>`
      + `<button class="ag-sf-pop-item" type="button" data-fm-act="manage">${escapeHtml(tr('管理文件夹对话…', 'Manage chats…'))}</button>`
      + `<button class="ag-sf-pop-item" type="button" data-fm-act="rename">${escapeHtml(tr('重命名文件夹', 'Rename folder'))}</button>`
      + (canUp ? `<button class="ag-sf-pop-item" type="button" data-fm-act="up">${escapeHtml(tr('上移一位', 'Move up'))}</button>` : '')
      + (canDown ? `<button class="ag-sf-pop-item" type="button" data-fm-act="down">${escapeHtml(tr('下移一位', 'Move down'))}</button>` : '')
      + `<div class="ag-sf-pop-div"></div>`
      + `<button class="ag-sf-pop-item danger" type="button" data-fm-act="delete">${escapeHtml(tr('删除文件夹…', 'Delete folder…'))}</button>`;
    menu.addEventListener('contextmenu', (ev) => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
    });
    menu.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const act = ev.target?.closest?.('[data-fm-act]')?.getAttribute('data-fm-act');
      closeSidebarFolderPopovers(true);
      if (act === 'toggle-collapse') toggleSidebarFolderCollapsed(folderId);
      else if (act === 'manage') openFolderModal({ mode: 'manage', folderId });
      else if (act === 'rename') openFolderModal({ mode: 'rename', folderId });
      else if (act === 'up') moveSidebarFolder(folderId, -1);
      else if (act === 'down') moveSidebarFolder(folderId, 1);
      else if (act === 'delete') openFolderModal({ mode: 'delete', folderId });
    });
    document.body.appendChild(menu);
    positionSidebarFolderPopover(menu, anchorOrPoint);
  }

  function openFolderConvContextMenu(cid, folderId, anchorOrPoint) {
    if (disposed || typeof document === 'undefined' || !document.body) return;
    const cleanCid = String(cid || '').trim();
    const cleanFid = String(folderId || '').trim();
    if (!cleanCid) return;
    try { closeFileContextMenu(); } catch {}
    closeSidebarFolderPopovers(true);
    loadSidebarFoldersFromLocalStorage();
    ensureSidebarFoldersStyles();
    const isPoint = Boolean(anchorOrPoint && typeof anchorOrPoint.getBoundingClientRect !== 'function' && (typeof anchorOrPoint.clientX === 'number' || typeof anchorOrPoint.clientY === 'number'));
    folderMenuState = { open: true, kind: 'conv', folderId: cleanFid, cid: cleanCid, anchorEl: isPoint ? null : anchorOrPoint };
    const folder = cleanFid ? sidebarFoldersState.folders.find((f) => f.id === cleanFid) : null;
    const activeCid = resolveEffectiveSidebarActiveCid();
    const domStatusMap = collectNativeSidebarRowStatusMap();
    const statusMeta = resolveConversationStatusMeta(cleanCid, activeCid, domStatusMap);
    const isUnread = statusMeta.state === 'unread';
    const isRunning = statusMeta.state === 'running' || statusMeta.state === 'waiting';
    const removeLabel = folder
      ? tr(`从「${folder.name}」移出`, `Remove from "${folder.name}"`)
      : tr('从文件夹移出', 'Remove from folder');
    const menu = document.createElement('div');
    menu.id = SIDEBAR_FOLDER_MENU_ID;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-menu-kind', 'conv');
    menu.setAttribute('data-cid', cleanCid);
    menu.setAttribute('data-ag-theme', resolveSidebarFolderTheme());
    menu.innerHTML = `<button class="ag-sf-pop-item" type="button" data-fcm-act="assign">${escapeHtml(tr('归入文件夹…', 'Add to folder…'))}</button>`
      + `<button class="ag-sf-pop-item" type="button" data-fcm-act="rename">${escapeHtml(tr('重命名对话…', 'Rename chat…'))}</button>`
      + `<button class="ag-sf-pop-item" type="button" data-fcm-act="toggle-unread">${escapeHtml(isUnread ? tr('标为已读', 'Mark as read') : tr('标为未读', 'Mark as unread'))}</button>`
      + `<button class="ag-sf-pop-item" type="button" data-fcm-act="copy-title">${escapeHtml(tr('复制对话标题', 'Copy chat title'))}</button>`
      + (isRunning ? `<button class="ag-sf-pop-item" type="button" data-fcm-act="stop">${escapeHtml(tr('停止运行', 'Stop running'))}</button>` : '')
      + `<div class="ag-sf-pop-div"></div>`
      + (cleanFid ? `<button class="ag-sf-pop-item" type="button" data-fcm-act="remove-from-folder">${escapeHtml(removeLabel)}</button>` : '')
      + `<button class="ag-sf-pop-item" type="button" data-fcm-act="archive">${escapeHtml(tr('归档对话', 'Archive chat'))}</button>`
      + `<button class="ag-sf-pop-item danger" type="button" data-fcm-act="delete-conv">${escapeHtml(tr('彻底删除对话…', 'Delete chat…'))}</button>`;
    menu.addEventListener('contextmenu', (ev) => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
    });
    menu.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const act = ev.target?.closest?.('[data-fcm-act]')?.getAttribute('data-fcm-act');
      closeSidebarFolderPopovers(true);
      if (act === 'assign') {
        openFolderPickerPopover(cleanCid, anchorOrPoint);
      } else if (act === 'rename') {
        openFolderModal({ mode: 'rename-conv', cid: cleanCid });
      } else if (act === 'toggle-unread') {
        void toggleSidebarConversationUnread(cleanCid, !isUnread);
      } else if (act === 'copy-title') {
        const title = resolveConversationDisplayTitle(cleanCid);
        void copyToClipboard(title).then((ok) => {
          showQuickToast(ok ? tr('已复制对话标题', 'Chat title copied') : tr('复制失败，请检查剪贴板权限', 'Copy failed'));
        });
      } else if (act === 'stop') {
        void stopSidebarConversation(cleanCid);
      } else if (act === 'remove-from-folder' && cleanFid) {
        removeConversationFromFolder(cleanCid, cleanFid);
        showQuickToast(tr('已从文件夹移出（原对话保留）', 'Removed from folder (chat kept)'));
      } else if (act === 'archive') {
        void archiveSidebarConversation(cleanCid);
      } else if (act === 'delete-conv') {
        openFolderModal({ mode: 'delete-conv', cid: cleanCid });
      }
    });
    document.body.appendChild(menu);
    positionSidebarFolderPopover(menu, anchorOrPoint);
  }

  function openFolderSectionContextMenu(anchorOrPoint) {
    if (disposed || typeof document === 'undefined' || !document.body) return;
    try { closeFileContextMenu(); } catch {}
    closeSidebarFolderPopovers(true);
    loadSidebarFoldersFromLocalStorage();
    ensureSidebarFoldersStyles();
    const isPoint = Boolean(anchorOrPoint && typeof anchorOrPoint.getBoundingClientRect !== 'function' && (typeof anchorOrPoint.clientX === 'number' || typeof anchorOrPoint.clientY === 'number'));
    folderMenuState = { open: true, kind: 'section', folderId: '', cid: '', anchorEl: isPoint ? null : anchorOrPoint };
    const isRecent = sidebarFoldersState.sortMode === 'recent';
    const isSecCollapsed = Boolean(sidebarFoldersState.sectionCollapsed);
    const menu = document.createElement('div');
    menu.id = SIDEBAR_FOLDER_MENU_ID;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-menu-kind', 'section');
    menu.setAttribute('data-ag-theme', resolveSidebarFolderTheme());
    menu.innerHTML = `<button class="ag-sf-pop-item" type="button" data-fsm-act="create">${escapeHtml(tr('新建文件夹…', 'New folder…'))}</button>`
      + `<button class="ag-sf-pop-item" type="button" data-fsm-act="toggle-sort">${escapeHtml(isRecent ? tr('切换为手动排序', 'Switch to manual order') : tr('切换为按最近活跃排序', 'Sort by recent activity'))}</button>`
      + `<button class="ag-sf-pop-item" type="button" data-fsm-act="toggle-section">${escapeHtml(isSecCollapsed ? tr('展开「文件夹」区块', 'Expand Folders section') : tr('折叠「文件夹」区块', 'Collapse Folders section'))}</button>`;
    menu.addEventListener('contextmenu', (ev) => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
    });
    menu.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const act = ev.target?.closest?.('[data-fsm-act]')?.getAttribute('data-fsm-act');
      closeSidebarFolderPopovers(true);
      if (act === 'create') openFolderModal({ mode: 'create' });
      else if (act === 'toggle-sort') toggleSidebarFoldersSortMode();
      else if (act === 'toggle-section') toggleSidebarFoldersSectionCollapsed();
    });
    document.body.appendChild(menu);
    positionSidebarFolderPopover(menu, anchorOrPoint);
  }

  function openFolderModal(opts = {}) {
    if (disposed || typeof document === 'undefined' || !document.body) return;
    closeSidebarFolderPopovers(false);
    loadSidebarFoldersFromLocalStorage();
    ensureSidebarFoldersStyles();
    const mode = opts.mode || 'create';
    const folder = opts.folderId ? sidebarFoldersState.folders.find((f) => f.id === opts.folderId) : null;
    const targetCid = String(opts.cid || '').trim();
    if ((mode === 'rename' || mode === 'manage' || mode === 'delete') && !folder) return;
    if ((mode === 'rename-conv' || mode === 'delete-conv') && !targetCid) return;

    folderModalState = {
      open: true,
      mode,
      folderId: folder?.id || '',
      cid: targetCid,
      assignCid: String(opts.assignCid || '').trim(),
      selectedIds: new Set(folder?.conversationIds || []),
      search: '',
      error: '',
      busy: false
    };
    const backdrop = document.createElement('div');
    backdrop.id = SIDEBAR_FOLDER_MODAL_ID;
    backdrop.setAttribute('data-ag-theme', resolveSidebarFolderTheme());

    const convChoices = [];
    const seenChoice = new Set();
    if (mode === 'manage') {
      for (const c of collectSidebarConversations(300)) {
        if (!c?.id || seenChoice.has(c.id)) continue;
        seenChoice.add(c.id);
        convChoices.push({ id: c.id, title: c.title || resolveConversationDisplayTitle(c.id), projectName: c.projectName || '' });
      }
      for (const cid of (folder?.conversationIds || [])) {
        if (!seenChoice.has(cid)) {
          seenChoice.add(cid);
          convChoices.push({ id: cid, title: resolveConversationDisplayTitle(cid), projectName: '' });
        }
      }
    }

    const getManageRowsHtml = () => {
      const kw = folderModalState.search.trim().toLowerCase();
      const filtered = kw
        ? convChoices.filter((c) => c.title.toLowerCase().includes(kw) || c.projectName.toLowerCase().includes(kw))
        : convChoices;
      return filtered.length
        ? filtered.map((c) => {
            const chk = folderModalState.selectedIds.has(c.id);
            return `<label class="ag-sf-manage-item">`
              + `<input type="checkbox" data-fm-cid="${escapeHtml(c.id)}" ${chk ? 'checked' : ''} />`
              + `<span class="ag-sf-fname">${escapeHtml(c.title)}</span>`
              + (c.projectName ? `<span class="ag-sf-manage-proj">${escapeHtml(c.projectName)}</span>` : '')
              + `</label>`;
          }).join('')
        : `<div class="ag-sf-conv-empty" style="padding:12px;text-align:center">${escapeHtml(tr('没有匹配的对话', 'No matching chats'))}</div>`;
    };

    const renderModal = () => {
      const errHtml = folderModalState.error ? `<div class="ag-sf-err">${escapeHtml(folderModalState.error)}</div>` : '';
      if (mode === 'create' || mode === 'rename' || mode === 'rename-conv') {
        const title = mode === 'create'
          ? tr('新建会话文件夹', 'New Chat Folder')
          : (mode === 'rename' ? tr('重命名文件夹', 'Rename Folder') : tr('重命名对话', 'Rename Chat'));
        const defVal = mode === 'rename'
          ? (folder?.name || '')
          : (mode === 'rename-conv' ? resolveConversationDisplayTitle(targetCid) : '');
        const maxLen = mode === 'rename-conv' ? 120 : 40;
        const placeholder = mode === 'rename-conv'
          ? tr('输入新的对话标题…', 'Enter new chat title…')
          : tr('输入文件夹名称，如：运维排查、改造需求', 'Enter folder name…');
        backdrop.innerHTML = `<div class="ag-sf-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">`
          + `<div class="ag-sf-modal-hdr"><span>${escapeHtml(title)}</span></div>`
          + `<input id="ag-sf-name-input" class="ag-sf-input" type="text" maxlength="${maxLen}" value="${escapeHtml(defVal)}" placeholder="${escapeHtml(placeholder)}" />`
          + errHtml
          + `<div class="ag-sf-modal-foot">`
          + `<button class="ag-sf-btn" type="button" data-fm-cancel="1">${escapeHtml(tr('取消', 'Cancel'))}</button>`
          + `<button class="ag-sf-btn primary" type="button" data-fm-confirm="1"${folderModalState.busy ? ' disabled' : ''}>${escapeHtml(tr('确定', 'Confirm'))}</button>`
          + `</div></div>`;
        const inp = backdrop.querySelector('#ag-sf-name-input');
        setTimeout(() => { try { inp?.focus?.(); inp?.select?.(); } catch {} }, 10);
      } else if (mode === 'delete') {
        const title = tr('删除文件夹', 'Delete Folder');
        backdrop.innerHTML = `<div class="ag-sf-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">`
          + `<div class="ag-sf-modal-hdr"><span>${escapeHtml(title)}</span></div>`
          + `<div style="font-size:13px;line-height:1.55">${escapeHtml(tr(`确定移除文件夹「${folder.name}」吗？里面的对话记录会完整保留，不会删除任何聊天内容。`, `Remove folder "${folder.name}"? All chat histories remain intact and will not be deleted.`))}</div>`
          + `<div class="ag-sf-modal-foot">`
          + `<button class="ag-sf-btn" type="button" data-fm-cancel="1">${escapeHtml(tr('取消', 'Cancel'))}</button>`
          + `<button class="ag-sf-btn danger" type="button" data-fm-confirm="1">${escapeHtml(tr('确认移除', 'Remove'))}</button>`
          + `</div></div>`;
      } else if (mode === 'delete-conv') {
        const title = tr('彻底删除对话', 'Delete Chat Permanently');
        const convTitle = resolveConversationDisplayTitle(targetCid);
        backdrop.innerHTML = `<div class="ag-sf-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">`
          + `<div class="ag-sf-modal-hdr"><span>${escapeHtml(title)}</span></div>`
          + `<div style="font-size:13px;line-height:1.55">${escapeHtml(tr(`确定彻底删除对话「${convTitle}」吗？此操作会从 Antigravity 中永久移除聊天记录且无法恢复。如只想移出文件夹，请使用「从文件夹移出」。`, `Permanently delete chat "${convTitle}"? This removes the conversation history from Antigravity and cannot be undone.`))}</div>`
          + errHtml
          + `<div class="ag-sf-modal-foot">`
          + `<button class="ag-sf-btn" type="button" data-fm-cancel="1">${escapeHtml(tr('取消', 'Cancel'))}</button>`
          + `<button class="ag-sf-btn danger" type="button" data-fm-confirm="1"${folderModalState.busy ? ' disabled' : ''}>${escapeHtml(tr('彻底删除', 'Delete Permanently'))}</button>`
          + `</div></div>`;
      } else if (mode === 'manage') {
        const title = tr(`管理「${folder.name}」的对话（已选 ${folderModalState.selectedIds.size}）`, `Manage "${folder.name}" (${folderModalState.selectedIds.size} selected)`);
        backdrop.innerHTML = `<div class="ag-sf-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">`
          + `<div class="ag-sf-modal-hdr"><span>${escapeHtml(title)}</span></div>`
          + `<input id="ag-sf-search-input" class="ag-sf-input" type="text" value="${escapeHtml(folderModalState.search)}" placeholder="${escapeHtml(tr('搜索对话标题或项目名…', 'Search chats or projects…'))}" />`
          + `<div class="ag-sf-manage-list">${getManageRowsHtml()}</div>`
          + `<div class="ag-sf-modal-foot">`
          + `<button class="ag-sf-btn" type="button" data-fm-cancel="1">${escapeHtml(tr('取消', 'Cancel'))}</button>`
          + `<button class="ag-sf-btn primary" type="button" data-fm-confirm="1">${escapeHtml(tr('保存归类', 'Save'))}</button>`
          + `</div></div>`;
        const sInp = backdrop.querySelector('#ag-sf-search-input');
        setTimeout(() => { try { sInp?.focus?.(); const vLen = (sInp?.value || '').length; sInp?.setSelectionRange?.(vLen, vLen); } catch {} }, 10);
      }
    };

    const updateManageRowsOnly = () => {
      const listEl = backdrop.querySelector('.ag-sf-manage-list');
      if (listEl) listEl.innerHTML = getManageRowsHtml();
    };

    const submitModal = async () => {
      if (folderModalState.busy) return;
      if (mode === 'create' || mode === 'rename') {
        const val = backdrop.querySelector('#ag-sf-name-input')?.value || '';
        const res = mode === 'create'
          ? createSidebarFolder(val, { initialConversationId: folderModalState.assignCid, immediate: true })
          : renameSidebarFolder(folder.id, val);
        if (!res.ok) {
          folderModalState.error = res.error || tr('操作失败', 'Operation failed');
          renderModal();
          return;
        }
        closeSidebarFolderPopovers(false);
      } else if (mode === 'rename-conv') {
        const val = backdrop.querySelector('#ag-sf-name-input')?.value || '';
        folderModalState.busy = true;
        const res = await renameSidebarConversation(targetCid, val);
        folderModalState.busy = false;
        if (!res.ok) {
          folderModalState.error = res.error || tr('重命名失败，请稍后重试', 'Rename failed');
          renderModal();
          return;
        }
        closeSidebarFolderPopovers(false);
      } else if (mode === 'delete') {
        deleteSidebarFolder(folder.id);
        closeSidebarFolderPopovers(false);
      } else if (mode === 'delete-conv') {
        folderModalState.busy = true;
        const res = await deleteSidebarConversation(targetCid);
        folderModalState.busy = false;
        if (!res.ok) {
          folderModalState.error = res.error || tr('删除对话失败，请稍后重试', 'Failed to delete chat');
          renderModal();
          return;
        }
        closeSidebarFolderPopovers(false);
      } else if (mode === 'manage') {
        const titleMap = {};
        for (const c of convChoices) titleMap[c.id] = c.title;
        setFolderConversations(folder.id, Array.from(folderModalState.selectedIds), titleMap);
        closeSidebarFolderPopovers(false);
      }
    };

    renderModal();
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop || ev.target?.closest?.('[data-fm-cancel]')) {
        closeSidebarFolderPopovers(false);
        return;
      }
      if (ev.target?.closest?.('[data-fm-confirm]')) {
        void submitModal();
      }
    });
    backdrop.addEventListener('change', (ev) => {
      const chk = ev.target?.closest?.('[data-fm-cid]');
      if (!chk) return;
      const cid = chk.getAttribute('data-fm-cid');
      if (!cid) return;
      if (chk.checked) folderModalState.selectedIds.add(cid);
      else folderModalState.selectedIds.delete(cid);
      const hdr = backdrop.querySelector('.ag-sf-modal-hdr span');
      if (hdr && folder) {
        hdr.textContent = tr(`管理「${folder.name}」的对话（已选 ${folderModalState.selectedIds.size}）`, `Manage "${folder.name}" (${folderModalState.selectedIds.size} selected)`);
      }
    });
    backdrop.addEventListener('input', (ev) => {
      if (ev.target?.id === 'ag-sf-search-input') {
        folderModalState.search = ev.target.value || '';
        updateManageRowsOnly();
      }
    });
    backdrop.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && (mode === 'create' || mode === 'rename' || mode === 'rename-conv') && !ev.isComposing) {
        ev.preventDefault();
        void submitModal();
      }
    });
    document.body.appendChild(backdrop);
  }

  function handleSidebarFoldersDocClick(e, path = []) {
    const t = (e.target && e.target.nodeType === 1) ? e.target : e.target?.parentElement;
    if (folderPickerState.open) {
      const pop = document.getElementById(SIDEBAR_FOLDER_PICKER_ID);
      if (!pop || (!(t && pop.contains(t)) && !path.includes(pop) && !(folderPickerState.anchorEl && path.includes(folderPickerState.anchorEl)))) {
        folderPickerState = { open: false, cid: '', anchorEl: null };
        safeRemove(pop);
      }
    }
    if (folderMenuState.open) {
      const menu = document.getElementById(SIDEBAR_FOLDER_MENU_ID);
      if (!menu || (!(t && menu.contains(t)) && !path.includes(menu) && !(folderMenuState.anchorEl && path.includes(folderMenuState.anchorEl)))) {
        folderMenuState = { open: false, kind: '', folderId: '', cid: '', anchorEl: null };
        safeRemove(menu);
      }
    }
  }

  function handleSidebarFoldersKeydown(e) {
    if (e.key !== 'Escape') return false;
    if (sidebarFolderDragState.kind) {
      clearSidebarFolderDragState();
    }
    if (folderModalState.open || folderPickerState.open || folderMenuState.open) {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      closeSidebarFolderPopovers(false);
      return true;
    }
    return false;
  }

  globalThis.__AGEnhancer = {
    version: '1.7.8',
    isAlive: () => {
      if (disposed) return false;
      const { sr } = getMeterHostAndShadow();
      return Boolean(sr && sr.getElementById(QUOTA_BADGE_ID) && sr.getElementById(REMOTE_BADGE_ID));
    },
    refreshQuota,
    toggleQuotaPopover,
    closeQuotaPopover: () => toggleQuotaPopover(false),
    toggleRemotePopover,
    closeRemotePopover: () => toggleRemotePopover(false),
    configureRemoteTunnel,
    refreshBrainStats,
    scanHighRiskCommands,
    toggleAllThinking,
    guardExpandedThinkingBlocks,
    enterFileEditor,
    saveFileEditor,
    exitFileEditor,
    isAssistantBusy,
    computeNextStepCandidatesFromText,
    truncateNextStepText,
    ensureNextStepGhost,
    acceptNextStepSuggestion,
    cycleNextStepSuggestion,
    getNextStepState: () => ({ ...nextStepState, candidates: [...nextStepState.candidates] }),
    ensurePromptOptimizerControls,
    optimizeComposerPrompt,
    undoPromptOptimize,
    getLastPromptOptError: () => (promptOptState.lastError
      ? { ...promptOptState.lastError, attempts: [...(promptOptState.lastError.attempts || [])] }
      : null),
    getPromptOptModels: () => ({
      ...promptOptState.cacheModel,
      candidates: [...(promptOptState.cacheModel.candidates || [])]
    }),
    syncRemotePairData,
    resolveAuthoritativeContextMetrics,
    getMobileSnapshot,
    getMobileSnapshotAsync,
    buildModelSelectionSnapshot,
    resolveConversationModelSnapshot,
    getModelSelectionMeta,
    getNewChatModelPolicy: () => newChatModelPolicyPref,
    getNewChatDefaultModel: () => newChatDefaultModelPref ? { ...newChatDefaultModelPref } : null,
    tickNewChatModelPolicyForTest: tickNewChatModelPolicy,
    performMobileAction,
    extractExternalUrlFromTarget,
    openExternalUrlInSystemBrowser,
    parseLocalFileReference,
    extractChatLocalFileTarget,
    openFileContextMenu,
    closeFileContextMenu,
    getFileContextMenuState: () => ({
      open: fileCtxMenuState.open,
      clientX: fileCtxMenuState.clientX,
      clientY: fileCtxMenuState.clientY,
      info: fileCtxMenuState.info ? { ...fileCtxMenuState.info } : null
    }),
    copyLocalFileToClipboard,
    revealLocalPathInFinder,
    getBrainStats: () => latestBrainStats,
    getAutoAccept: () => autoAcceptEnabled,
    setAutoAccept: (val) => {
      autoAcceptEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_auto_accept', autoAcceptEnabled ? 'true' : 'false'); } catch {}
      if (autoAcceptEnabled) runAutoAcceptTick();
    },
    getGhostSuggest: () => ghostSuggestEnabled,
    setGhostSuggest: (val) => {
      ghostSuggestEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_ghost_suggest', ghostSuggestEnabled ? 'true' : 'false'); } catch {}
      if (!ghostSuggestEnabled) hideNextStepGhost();
      else ensureNextStepGhost();
    },
    getAutoCompact: () => autoCompactEnabled,
    setAutoCompact: (val) => {
      autoCompactEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_auto_compact', autoCompactEnabled ? 'true' : 'false'); } catch {}
      if (!autoCompactEnabled) autoCompactState.idleSince = 0;
    },
    getLongFold: () => longFoldEnabled,
    setLongFold: (val) => {
      longFoldEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_long_fold', longFoldEnabled ? 'true' : 'false'); } catch {}
      if (!longFoldEnabled) clearAllLongFolds();
      else scanLongFoldables();
    },
    getTranscriptSearch: () => transcriptSearchEnabled,
    setTranscriptSearch: (val) => {
      transcriptSearchEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_transcript_search', transcriptSearchEnabled ? 'true' : 'false'); } catch {}
      if (!transcriptSearchEnabled) clearSearchEnhancerUi();
      else scanNativeSearchOverlay();
    },
    openTranscriptSearchModal,
    closeTranscriptSearchModal,
    getInlineMessageEdit: () => inlineMessageEditEnabled,
    setInlineMessageEdit: (val) => {
      inlineMessageEditEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_inline_message_edit', inlineMessageEditEnabled ? 'true' : 'false'); } catch {}
      if (!inlineMessageEditEnabled) clearInlineEditUi();
      else scanInlineMessageEditButtons();
    },
    openInlineEditForStep,
    getTurnFooterStats: () => turnFooterStatsEnabled,
    setTurnFooterStats: (val) => {
      turnFooterStatsEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_turn_footer_stats', turnFooterStatsEnabled ? 'true' : 'false'); } catch {}
      if (!turnFooterStatsEnabled) clearTurnFooterUi();
      else void scanTurnFooterStats(true);
    },
    getAutoPersistZhTitle: () => autoPersistZhTitleEnabled,
    setAutoPersistZhTitle: (val) => {
      autoPersistZhTitleEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_auto_persist_zh_title', autoPersistZhTitleEnabled ? 'true' : 'false'); } catch {}
      if (!autoPersistZhTitleEnabled) {
        if (autoZhTitleTimer) {
          clearTimeout(autoZhTitleTimer);
          autoZhTitleTimer = null;
        }
      } else if (uiLang === 'zh') {
        if (resolveLanguageServerCsrfToken()) {
          void refreshCascadeTrajectorySummaries();
        }
        scheduleAutoPersistZhTitles(150);
      }
    },
    persistChineseConversationTitles,
    renderTurnFootersForPage,
    scanLongFoldables,
    toggleAllLongFolds,
    getQuickBuiltinAutoSend: () => quickBuiltinAutoSendEnabled,
    setQuickBuiltinAutoSend: (val) => {
      quickBuiltinAutoSendEnabled = Boolean(val);
      try { localStorage.setItem('ag_suite_quick_builtin_autosend', quickBuiltinAutoSendEnabled ? 'true' : 'false'); } catch {}
      const bar = document.getElementById(QUICK_BAR_ID);
      if (bar) syncQuickBarActionButtons(bar);
    },
    triggerCompact: (ev, triggerBtn) => runQuickPromptAction({
      fillText: '/compact',
      slash: 'compact',
      label: '/compact 压缩',
      id: 'compact',
      defaultAutoSend: true,
      event: ev || null,
      triggerBtn: triggerBtn || null
    }),
    runAutoCompactTick,
    getFeatureFlags: () => ({ ...featureFlags }),
    getQuickPool: () => ({ ...quickPoolState }),
    fillComposerText,
    parseQuotaSummaryGroups,
    exportMarkdown,
    localizeSidebarConversations,
    localizeThinkingShells,
    translateExpandedThoughts,
    syncSidebarShortcutBadges,
    getOrderedSidebarNavEntries,
    refreshCascadeTrajectorySummaries,
    getSidebarProjectGroupsState: () => buildSidebarProjectGroupsPayload(),
    createSidebarProjectGroup,
    renameSidebarProjectGroup,
    deleteSidebarProjectGroup,
    moveSidebarProjectGroup,
    setSidebarProjectGroupProjects,
    assignDesktopProjectToGroup,
    setSidebarProjectGroupsNativeView,
    syncSidebarProjectGroupsUi,
    hydrateSidebarProjectGroupsFromHost,
    refreshCascadeTrajectorySummaries,
    clearSidebarProjectGroupsUi,
    closeSidebarProjectGroupPopovers,
    getSidebarFoldersState: () => buildSidebarFoldersPayload(),
    createSidebarFolder,
    renameSidebarFolder,
    deleteSidebarFolder,
    moveSidebarFolder,
    reorderSidebarFolder,
    moveConversationInFolders,
    setSidebarFoldersSortMode,
    toggleSidebarFoldersSortMode,
    toggleSidebarFoldersSectionCollapsed,
    toggleSidebarFolderCollapsed,
    assignConversationToFolder,
    removeConversationFromFolder,
    setFolderConversations,
    syncSidebarFoldersUi,
    hydrateSidebarFoldersFromHost,
    closeSidebarFolderPopovers,
    openFolderActionMenu,
    openFolderConvContextMenu,
    openFolderSectionContextMenu,
    renameSidebarConversation,
    toggleSidebarConversationUnread,
    stopSidebarConversation,
    archiveSidebarConversation,
    deleteSidebarConversation,
    switchConversationByIndex: switchSidebarConversationByIndex,
    cycleConversation: cycleSidebarConversation,
    countDistinctPendingApprovals,
    getDockStateSnapshot,
    tickDockStateForTest,
    dispose
  };

  applyEnhancerFeatureVisibility();
  ensurePromptOptimizerControls();
  ensureNextStepGhost();
  ensureFileViewerEditor();
  syncSidebarShortcutBadges();
  if (featureFlags.showProjectGroups === true) {
    syncSidebarProjectGroupsUi();
    void hydrateSidebarProjectGroupsFromHost();
    if (resolveLanguageServerCsrfToken()) {
      void refreshCascadeTrajectorySummaries();
    }
  }
  if (featureFlags.showSidebarFolders === true) {
    syncSidebarFoldersUi();
    void hydrateSidebarFoldersFromHost().then(() => {
      if (!disposed && sidebarFoldersState.folders.some((f) => f.conversationIds.length > 0) && resolveLanguageServerCsrfToken()) {
        void refreshCascadeTrajectorySummaries();
      }
    });
  } else if (!sidebarFoldersExplicitPref) {
    // 升级无感兼容：从未显式关闭时静默拉取一次，若已有非空旧文件夹则自动继承开启，否则保持零注入
    void hydrateSidebarFoldersFromHost().then(() => {
      if (!disposed && featureFlags.showSidebarFolders === true && sidebarFoldersState.folders.some((f) => f.conversationIds.length > 0) && resolveLanguageServerCsrfToken()) {
        void refreshCascadeTrajectorySummaries();
      }
    });
  }
  scanHighRiskCommands();
  scanLongFoldables();
  scanNativeSearchOverlay();
  scanInlineMessageEditButtons();
  if (turnFooterStatsEnabled) void scanTurnFooterStats(true);
  renderQuotaUI();
  guardExpandedThinkingBlocks();
  startLocalizationObserver();
  if (uiLang === 'zh') {
    localizeThinkingShells();
    void translateExpandedThoughts();
    void localizeSidebarConversations();
    if (autoPersistZhTitleEnabled && resolveLanguageServerCsrfToken()) {
      void refreshCascadeTrajectorySummaries();
    }
  } else {
    revertEnhancerTranslations();
  }
  lastQuotaFetchAt = Date.now();
  lastRemoteFetchAt = Date.now();
  if (featureFlags.showTopbarQuota !== false) void refreshQuota();
  if (featureFlags.showTopbarRemote !== false) void refreshRemotePairInfo(false);
})();
