const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  normalizeTrajectoryStatus,
  statusToLabel,
  extractSubagentsAndTasksFromSteps,
  inspectTrajectoryTailActivity,
  createSessionCatalogStore,
  createConversationHistoryManager,
  buildMobileAppHtml
} = require('../mobile-remote');
const { createWebPushManager } = require('../remote-web-push');

function makeTempDir(prefix = 'ag-status-agg-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('extractSubagentsAndTasksFromSteps: 解析 taskDetails、按 toolCall.id 去重并区分 daemon/cron', () => {
  const nowMs = Date.parse('2026-12-03T10:05:00.000Z');
  const steps = [
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { createdAt: '2026-12-03T10:00:00.000Z' },
      plannerResponse: {
        toolCalls: [
          {
            id: 'call_bg_1',
            name: 'default_api:run_command',
            argumentsJson: JSON.stringify({
              CommandLine: 'node build.mjs',
              NotificationTimeoutSeconds: 300,
              WaitMsBeforeAsync: 10000,
              toolSummary: 'Build release artifact'
            })
          },
          {
            id: 'call_daemon_1',
            name: 'default_api:run_command',
            argumentsJson: JSON.stringify({
              CommandLine: 'node dev-server.mjs',
              IsDaemon: true,
              toolSummary: 'Start dev server'
            })
          }
        ]
      }
    },
    {
      type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
      status: 'CORTEX_STEP_STATUS_RUNNING',
      metadata: {
        startedAt: '2026-12-03T10:00:01.000Z',
        toolCall: {
          id: 'call_bg_1',
          name: 'run_command',
          argumentsJson: JSON.stringify({
            CommandLine: 'node build.mjs',
            NotificationTimeoutSeconds: 300,
            toolSummary: 'Build release artifact'
          })
        }
      },
      taskDetails: {
        id: 'conv-1/task-1',
        title: 'Build release artifact',
        movedToBackgroundAt: '2026-12-03T10:00:11.000Z'
      },
      runCommand: {
        commandLine: 'node build.mjs'
      }
    },
    {
      type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
      status: 'CORTEX_STEP_STATUS_RUNNING',
      metadata: {
        startedAt: '2026-12-03T10:00:02.000Z',
        toolCall: {
          id: 'call_daemon_1',
          name: 'run_command',
          argumentsJson: JSON.stringify({
            CommandLine: 'node dev-server.mjs',
            IsDaemon: true,
            toolSummary: 'Start dev server'
          })
        }
      },
      taskDetails: {
        id: 'conv-1/task-2',
        title: 'Start dev server',
        movedToBackgroundAt: '2026-12-03T10:00:03.000Z'
      },
      runCommand: {
        commandLine: 'node dev-server.mjs'
      }
    },
    {
      type: 'CORTEX_STEP_TYPE_SCHEDULE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { createdAt: '2026-12-03T10:01:00.000Z' },
      schedule: {
        taskId: 'cron-1',
        cronExpression: '*/5 * * * *',
        prompt: 'Periodic health check'
      }
    }
  ];

  const { backgroundTasks } = extractSubagentsAndTasksFromSteps(steps, { nowMs });
  // 2 条 run_command 与 plannerResponse.toolCalls 去重后仅剩 2 条 + 1 条 cron = 3 条
  assert.equal(backgroundTasks.length, 3);

  const bgCmd = backgroundTasks.find((t) => t.taskId === 'conv-1/task-1');
  assert.ok(bgCmd, '应优先使用 step.taskDetails.id 作为规范 taskId');
  assert.equal(bgCmd.title, 'Build release artifact');
  assert.equal(bgCmd.movedToBackgroundAt, '2026-12-03T10:00:11.000Z');
  assert.equal(bgCmd.status, 'running');
  assert.equal(bgCmd.isDaemon, false);
  assert.equal(bgCmd.blockingBackground, true);

  const daemonCmd = backgroundTasks.find((t) => t.taskId === 'conv-1/task-2');
  assert.ok(daemonCmd);
  assert.equal(daemonCmd.isDaemon, true);
  assert.equal(daemonCmd.blockingBackground, false, '常驻 daemon 不应阻断会话判定为后台等待中');

  const cronTask = backgroundTasks.find((t) => t.taskId === 'cron-1');
  assert.ok(cronTask);
  assert.equal(cronTask.kind, 'cron');
  assert.equal(cronTask.blockingBackground, false, '周期 cron 不应让会话永久显示运行中');

  // 命令完成后 blockingBackground 变为 false
  const doneSteps = steps.map((s, idx) => (idx === 1 ? { ...s, status: 'CORTEX_STEP_STATUS_DONE' } : s));
  const afterDone = extractSubagentsAndTasksFromSteps(doneSteps, { nowMs });
  const doneCmd = afterDone.backgroundTasks.find((t) => t.taskId === 'conv-1/task-1');
  assert.equal(doneCmd.status, 'done');
  assert.equal(doneCmd.blockingBackground, false);
});

test('inspectTrajectoryTailActivity: 识别后台任务、收尾检查(>=2s)与子代理交接', () => {
  const baseMs = Date.parse('2026-12-03T10:10:00.000Z');

  // 1. 后台命令运行中 + 主回合结束
  const bgTail = [
    {
      type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
      status: 'CORTEX_STEP_STATUS_RUNNING',
      metadata: { startedAt: '2026-12-03T10:08:00.000Z' },
      taskDetails: {
        id: 'conv-1/task-10',
        title: 'Export bundle',
        movedToBackgroundAt: '2026-12-03T10:08:10.000Z'
      },
      runCommand: { commandLine: 'node export.mjs' }
    },
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { completedAt: '2026-12-03T10:08:15.000Z' },
      plannerResponse: { response: 'Waiting for background command.', toolCalls: [] }
    }
  ];
  const bgAct = inspectTrajectoryTailActivity(bgTail, {
    trajStatus: 'CASCADE_RUN_STATUS_IDLE',
    nowMs: baseMs
  });
  assert.equal(bgAct.hasActiveBgTask, true);
  assert.equal(bgAct.activeBgTaskTitle, 'Export bundle');
  assert.equal(bgAct.isPostHookRunning, false);

  // 2. 收尾检查：顶层 RUNNING 且末步 PLANNER_RESPONSE 已 DONE（无 toolCalls）
  const postHookTail = [
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      status: 'CORTEX_STEP_STATUS_DONE',
      userInput: { items: [{ text: 'sample message' }] }
    },
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { completedAt: '2026-12-03T10:09:57.000Z' },
      plannerResponse: { response: 'All checks passed.', toolCalls: [] }
    }
  ];
  // 经过 3s >= 2s -> isPostHookRunning
  const postHookAct = inspectTrajectoryTailActivity(postHookTail, {
    trajStatus: 'CASCADE_RUN_STATUS_RUNNING',
    nowMs: baseMs,
    postHookDelayMs: 2000
  });
  assert.equal(postHookAct.isPostHookRunning, true);
  assert.equal(postHookAct.pendingPostHookCheck, false);

  // 经过 1s < 2s -> pendingPostHookCheck
  const pendingHookAct = inspectTrajectoryTailActivity(postHookTail, {
    trajStatus: 'CASCADE_RUN_STATUS_RUNNING',
    nowMs: Date.parse('2026-12-03T10:09:58.000Z'),
    postHookDelayMs: 2000
  });
  assert.equal(pendingHookAct.isPostHookRunning, false);
  assert.equal(pendingHookAct.pendingPostHookCheck, true);

  // 存在 GENERATING 步骤时不误判 post_hook
  const genTail = [
    ...postHookTail,
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_GENERATING',
      plannerResponse: { response: 'streaming...' }
    }
  ];
  const genAct = inspectTrajectoryTailActivity(genTail, {
    trajStatus: 'CASCADE_RUN_STATUS_RUNNING',
    nowMs: baseMs
  });
  assert.equal(genAct.isPostHookRunning, false);
  assert.equal(genAct.pendingPostHookCheck, false);

  // 3. 子代理交接：末回合调用 send_message 且尚无后续 SYSTEM_MESSAGE
  const handoffTail = [
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      status: 'CORTEX_STEP_STATUS_DONE',
      userInput: { items: [{ text: 'run audit' }] }
    },
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: {
        toolCalls: [{ id: 'c1', name: 'default_api:send_message', argumentsJson: '{}' }]
      }
    },
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: { response: 'Waiting for subagent.', toolCalls: [] }
    }
  ];
  assert.equal(inspectTrajectoryTailActivity(handoffTail, { nowMs: baseMs }).hasRecentSubagentHandoff, true);

  // 收到 SYSTEM_MESSAGE 回复后 handoff 标记消除
  const repliedTail = [
    ...handoffTail,
    {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: { message: 'subagent done' }
    },
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: { response: 'Done.', toolCalls: [] }
    }
  ];
  assert.equal(inspectTrajectoryTailActivity(repliedTail, { nowMs: baseMs }).hasRecentSubagentHandoff, false);
});

test('normalizeTrajectoryStatus & statusToLabel: 状态优先级与细分标签', () => {
  assert.equal(normalizeTrajectoryStatus('CASCADE_RUN_STATUS_IDLE', '', { bgTaskRunning: true }), 'running');
  assert.equal(normalizeTrajectoryStatus('CASCADE_RUN_STATUS_IDLE', '', { subagentHandoffGrace: true }), 'running');
  // waiting 优先级高于 bgTaskRunning / subagentHandoffGrace
  assert.equal(normalizeTrajectoryStatus('CASCADE_RUN_STATUS_IDLE', '', { bgTaskRunning: true, stepWaiting: true }), 'waiting');
  assert.equal(normalizeTrajectoryStatus('CASCADE_RUN_STATUS_IDLE', '', { subagentHandoffGrace: true, hasPendingApprovals: true }), 'waiting');

  assert.equal(statusToLabel('running', 'background'), '后台等待中');
  assert.equal(statusToLabel('running', 'handoff'), '等待子代理');
  assert.equal(statusToLabel('running', 'post_hook'), '收尾检查中');
  assert.equal(statusToLabel('running', ''), '运行中');
  assert.equal(statusToLabel('waiting'), '待确认');
});

test('createSessionCatalogStore.enrichSnapshot: 后台任务探测、post_hook、子代理 4.5s 防抖与 Web Push 防误推', async () => {
  const tmpDir = makeTempDir();
  try {
    const store = createSessionCatalogStore();
    const pushMgr = createWebPushManager({
      stateDir: tmpDir,
      debounceMs: 0
    });

    const t0 = Date.parse('2026-12-03T10:20:00.000Z');
    let bgStepDone = false;
    let subRunning = true;
    let subModIso = '2026-12-03T10:19:58.000Z';

    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a'] };
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'conv-bg': {
                trajectoryId: 'traj-bg',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 20,
                lastModifiedTime: '2026-12-03T10:19:50.000Z',
                annotations: { title: 'Background Export Task' },
                trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
              },
              'conv-hook': {
                trajectoryId: 'traj-hook',
                status: 'CASCADE_RUN_STATUS_RUNNING',
                stepCount: 12,
                lastModifiedTime: '2026-12-03T10:19:55.000Z',
                annotations: { title: 'Post Hook Check Task' },
                trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
              },
              'conv-parent': {
                trajectoryId: 'traj-parent',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 15,
                lastModifiedTime: '2026-12-03T10:19:59.000Z',
                annotations: { title: 'Parent Handoff Task' },
                trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
              },
              'conv-sub': {
                trajectoryId: 'traj-sub',
                status: subRunning ? 'CASCADE_RUN_STATUS_RUNNING' : 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 8,
                lastModifiedTime: subModIso,
                trajectoryMetadata: {
                  projectId: 'proj-a',
                  parentConversationId: 'conv-parent',
                  rootConversationId: 'conv-parent'
                }
              }
            }
          };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          if (params.cascadeId === 'conv-bg') {
            return {
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                  status: bgStepDone ? 'CORTEX_STEP_STATUS_DONE' : 'CORTEX_STEP_STATUS_RUNNING',
                  metadata: { startedAt: '2026-12-03T10:19:00.000Z' },
                  taskDetails: {
                    id: 'conv-bg/task-18',
                    title: 'Render export bundle',
                    movedToBackgroundAt: '2026-12-03T10:19:10.000Z'
                  },
                  runCommand: { commandLine: 'node render.mjs' }
                },
                {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  metadata: { completedAt: '2026-12-03T10:19:50.000Z' },
                  plannerResponse: { response: 'Waiting for background command.', toolCalls: [] }
                }
              ]
            };
          }
          if (params.cascadeId === 'conv-hook') {
            return {
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  metadata: { completedAt: '2026-12-03T10:19:55.000Z' },
                  plannerResponse: { response: 'Ready for review.', toolCalls: [] }
                }
              ]
            };
          }
          if (params.cascadeId === 'conv-parent') {
            return {
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  plannerResponse: {
                    toolCalls: [{ id: 'c-sub', name: 'default_api:send_message', argumentsJson: '{}' }]
                  }
                },
                {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  metadata: { completedAt: '2026-12-03T10:19:59.000Z' },
                  plannerResponse: { response: 'Waiting for subagent.', toolCalls: [] }
                }
              ]
            };
          }
          return { steps: [] };
        }
        return {};
      }
    };

    const baseSnap = {
      ok: true,
      sessionId: 'conv-bg',
      desktopSessionId: 'conv-bg',
      busy: true,
      conversations: []
    };

    // 1. 首次拉取：后台任务 -> background、钩子 -> post_hook、父子代理 -> handoff
    const s1 = await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0,
      bgActiveProbeTtlMs: 3000,
      subagentHandoffGraceMs: 4500
    });
    const bg1 = s1.conversations.find((c) => c.id === 'conv-bg');
    const hook1 = s1.conversations.find((c) => c.id === 'conv-hook');
    const parent1 = s1.conversations.find((c) => c.id === 'conv-parent');

    assert.equal(bg1.status, 'running');
    assert.equal(bg1.runningPhase, 'background');
    assert.equal(bg1.statusLabel, '后台等待中');
    assert.equal(bg1.activeBgTaskTitle, 'Render export bundle');
    assert.equal(bg1.completedUnread, false);
    assert.equal(s1.busy, false, '官方顶层 IDLE 仅后台命令运行时，输入框不应错显停止生成按钮');
    assert.equal(s1.runningPhase, 'background');
    assert.equal(s1.activeBgTaskTitle, 'Render export bundle');

    assert.equal(hook1.status, 'running');
    assert.equal(hook1.runningPhase, 'post_hook');
    assert.equal(hook1.statusLabel, '收尾检查中');

    assert.equal(parent1.status, 'running');
    assert.equal(parent1.runningPhase, 'handoff');
    assert.equal(parent1.statusLabel, '等待子代理');
    assert.equal(parent1.completedUnread, false);

    // 引导 Web Push 状态追踪器
    pushMgr.observeCatalogItems(s1.conversations, t0);

    // 2. 子代理在 +2s 切为 IDLE（交接间隙，仍在 4.5s 宽限期内）-> 父对话不闪回 idle，不误发 completed 通知
    subRunning = false;
    subModIso = '2026-12-03T10:20:02.000Z';
    const s2 = await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0 + 2000,
      bgActiveProbeTtlMs: 3000,
      subagentHandoffGraceMs: 4500
    });
    const parent2 = s2.conversations.find((c) => c.id === 'conv-parent');
    assert.equal(parent2.status, 'running');
    assert.equal(parent2.runningPhase, 'handoff');
    assert.equal(parent2.completedUnread, false);
    const push2 = pushMgr.observeCatalogItems(s2.conversations, t0 + 2000);
    assert.equal(push2.events.length, 0, '交接宽限期内严禁误发已完成 Web Push');

    // 3. 后台任务完成且超过 bgActiveProbeTtlMs，且子代理宽限期已过（+6s）-> 两者均正常回落 idle
    bgStepDone = true;
    const s3 = await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0 + 6000,
      bgActiveProbeTtlMs: 3000,
      subagentHandoffGraceMs: 4500
    });
    const bg3 = s3.conversations.find((c) => c.id === 'conv-bg');
    const parent3 = s3.conversations.find((c) => c.id === 'conv-parent');
    assert.equal(bg3.status, 'idle');
    assert.equal(bg3.runningPhase || '', '');
    assert.equal(parent3.status, 'idle');
    assert.equal(parent3.runningPhase || '', '');
    assert.equal(parent3.completedUnread, true);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('createConversationHistoryManager.enrichMessages: 反推后台任务状态且 verifiedIdleMatch 不锁死活跃后台缓存', async () => {
  const hist = createConversationHistoryManager();
  let rpcCount = 0;
  let stepRunning = true;

  const mockApi = {
    call: async (method) => {
      if (method === 'GetCascadeTrajectory') {
        rpcCount += 1;
        return {
          numTotalSteps: 2,
          trajectory: {
            trajectoryId: 'traj-1',
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                status: stepRunning ? 'CORTEX_STEP_STATUS_RUNNING' : 'CORTEX_STEP_STATUS_DONE',
                metadata: { startedAt: '2026-12-03T10:00:00.000Z' },
                taskDetails: {
                  id: 'conv-1/task-0',
                  title: 'Run archive job',
                  movedToBackgroundAt: '2026-12-03T10:00:10.000Z'
                },
                runCommand: { commandLine: 'node archive.mjs' }
              },
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_DONE',
                plannerResponse: { response: 'Waiting for job.', toolCalls: [] }
              }
            ]
          }
        };
      }
      return {};
    }
  };

  const snap = {
    ok: true,
    sessionId: 'conv-1',
    busy: false,
    messages: [],
    conversations: [
      { id: 'conv-1', title: 'Sample Conv', status: 'idle', completedUnread: true }
    ],
    _activeTrajSig: 'CASCADE_RUN_STATUS_IDLE|2|2026-12-03T10:00:15.000Z'
  };

  const r1 = await hist.enrichMessages(snap, { localApiConnect: () => mockApi });
  assert.equal(rpcCount, 1);
  assert.equal(r1.runningPhase, 'background');
  assert.equal(r1.statusLabel, '后台等待中');
  assert.equal(r1.activeBgTaskTitle, 'Run archive job');
  assert.equal(r1.conversations[0].status, 'running');
  assert.equal(r1.conversations[0].runningPhase, 'background');
  assert.equal(r1.conversations[0].completedUnread, false);

  // 模拟 4 秒后（> 3.5s idle TTL）同 trajSig 再次拉取：不传 bypassCache，verifiedIdleMatch 也不应永久锁死含活跃后台任务的缓存
  const origDateNow = Date.now;
  try {
    stepRunning = false;
    Date.now = () => origDateNow() + 5000;
    const r2 = await hist.enrichMessages(snap, {
      localApiConnect: () => mockApi
    });
    assert.equal(rpcCount, 2, '含活跃后台任务时超过 TTL 必须重新拉取步骤，不可被 verifiedIdleMatch 锁死');
    assert.equal(r2.runningPhase, '');
    assert.equal(r2.conversations[0].status, 'idle');

    // 任务已完成后再过 5 秒，同 trajSig 命中 verifiedIdleMatch，不再发起额外 RPC
    Date.now = () => origDateNow() + 12000;
    const r3 = await hist.enrichMessages(snap, {
      localApiConnect: () => mockApi
    });
    assert.equal(rpcCount, 2, '后台任务全部结束后应恢复 verifiedIdleMatch 缓存命中');
    assert.equal(r3.runningPhase, '');
  } finally {
    Date.now = origDateNow;
  }
});

test('buildMobileAppHtml: 包含阶段胶囊与侧边栏阶段徽标且复用主题强调色变量', () => {
  const html = buildMobileAppHtml({ title: 'Demo Remote' });
  assert.ok(html.includes('id="conv-phase-pill"'), '应包含顶栏 #conv-phase-pill');
  assert.ok(html.includes('id="conv-phase-label"'), '应包含顶栏 #conv-phase-label');
  assert.ok(html.includes('.conv-phase-pill{'), '应包含 .conv-phase-pill 样式');
  assert.ok(html.includes('.c-badge.phase-run{'), '应包含侧边栏 .c-badge.phase-run 样式');
  assert.ok(html.includes('后台等待中') && html.includes('等待子代理') && html.includes('收尾检查中'), '应包含三类阶段文案');
});

test('Rework 1: 后台任务移出 16 步尾窗后仍保活，直到单步探得终态才清除', async () => {
  const tmpDir = makeTempDir('ag-bg-window-');
  try {
    const store = createSessionCatalogStore();
    const t0 = Date.parse('2026-12-03T11:00:00.000Z');
    let stepCount = 10;
    let lastModIso = '2026-12-03T10:59:50.000Z';
    let bgStepDone = false;
    const probedOffsets = [];

    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a'] };
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'conv-long-bg': {
                trajectoryId: 'traj-long-bg',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount,
                lastModifiedTime: lastModIso,
                annotations: { title: 'Long Running Background Task' },
                trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
              }
            }
          };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          probedOffsets.push(params.stepOffset);
          // 步号 3 是后台命令：首次在 16 步尾窗内（stepOffset=0）被发现；后续 stepCount=35 时尾窗为 [19..34]，步号 3 移出窗口
          if (params.stepOffset === 0) {
            const arr = [];
            for (let k = 0; k < 10; k++) {
              if (k === 3) {
                arr.push({
                  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                  status: bgStepDone ? 'CORTEX_STEP_STATUS_DONE' : 'CORTEX_STEP_STATUS_RUNNING',
                  metadata: { startedAt: '2026-12-03T10:58:00.000Z' },
                  taskDetails: {
                    id: 'conv-long-bg/task-3',
                    title: 'Compile long pipeline',
                    movedToBackgroundAt: '2026-12-03T10:58:10.000Z'
                  },
                  runCommand: { commandLine: 'node compile.mjs' }
                });
              } else {
                arr.push({
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  plannerResponse: { response: `step ${k}`, toolCalls: [] }
                });
              }
            }
            return { steps: arr };
          }
          if (params.stepOffset === 3) {
            return {
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                  status: bgStepDone ? 'CORTEX_STEP_STATUS_DONE' : 'CORTEX_STEP_STATUS_RUNNING',
                  metadata: { startedAt: '2026-12-03T10:58:00.000Z' },
                  taskDetails: {
                    id: 'conv-long-bg/task-3',
                    title: 'Compile long pipeline',
                    movedToBackgroundAt: '2026-12-03T10:58:10.000Z'
                  },
                  runCommand: { commandLine: 'node compile.mjs' }
                }
              ]
            };
          }
          // stepOffset >= 19：尾窗 16 步均为普通 DONE 步骤，已不包含步号 3
          return {
            steps: Array.from({ length: 16 }, (_, idx) => ({
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              status: 'CORTEX_STEP_STATUS_DONE',
              plannerResponse: { response: `tail step ${params.stepOffset + idx}`, toolCalls: [] }
            }))
          };
        }
        return {};
      }
    };

    const baseSnap = { ok: true, sessionId: 'other-conv', desktopSessionId: 'other-conv', busy: false, conversations: [] };

    // 1. 首次探测（stepCount=10）：在尾窗内发现步号 3 正在运行
    const s1 = await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0,
      bgActiveProbeTtlMs: 3000
    });
    const c1 = s1.conversations.find((c) => c.id === 'conv-long-bg');
    assert.equal(c1.status, 'running');
    assert.equal(c1.runningPhase, 'background');
    assert.equal(c1.activeBgTaskTitle, 'Compile long pipeline');

    // 2. 步数增至 35（步号 3 已移出 16 步尾窗），但步号 3 仍在 RUNNING -> 必须按绝对步号补查并保持 background 运行态
    stepCount = 35;
    lastModIso = '2026-12-03T11:00:05.000Z';
    const s2 = await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0 + 5000,
      bgActiveProbeTtlMs: 3000
    });
    const c2 = s2.conversations.find((c) => c.id === 'conv-long-bg');
    assert.ok(probedOffsets.includes(3), '后台任务移出 16 步尾窗后应按绝对步号 3 补查单步状态');
    assert.equal(c2.status, 'running');
    assert.equal(c2.runningPhase, 'background');
    assert.equal(c2.activeBgTaskTitle, 'Compile long pipeline');
    assert.equal(c2.completedUnread, false);

    // 3. 步号 3 变为 DONE 且超过 bgActiveProbeTtlMs -> 取得终态后清除，回落 idle
    bgStepDone = true;
    const s3 = await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0 + 10000,
      bgActiveProbeTtlMs: 3000
    });
    const c3 = s3.conversations.find((c) => c.id === 'conv-long-bg');
    assert.equal(c3.status, 'idle');
    assert.equal(c3.runningPhase || '', '');
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Rework 2: 后台缓存到期且候选数超过探测 batch 上限时，未入选会话保留运行态且不误发完成通知', async () => {
  const tmpDir = makeTempDir('ag-bg-batch-');
  try {
    const store = createSessionCatalogStore();
    const pushMgr = createWebPushManager({ stateDir: tmpDir, debounceMs: 0 });
    const t0 = Date.parse('2026-12-03T11:10:00.000Z');
    const cids = ['conv-b1', 'conv-b2', 'conv-b3', 'conv-b4'];

    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a'] };
        if (method === 'GetAllCascadeTrajectories') {
          const summaries = {};
          cids.forEach((cid, idx) => {
            summaries[cid] = {
              trajectoryId: `traj-${cid}`,
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 6,
              lastModifiedTime: new Date(t0 - (idx + 1) * 1000).toISOString(),
              annotations: { title: `Bg Task ${idx + 1}` },
              trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
            };
          });
          return { trajectorySummaries: summaries };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          return {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                status: 'CORTEX_STEP_STATUS_RUNNING',
                metadata: { startedAt: new Date(t0 - 15000).toISOString() },
                taskDetails: {
                  id: `${params.cascadeId}/task-1`,
                  title: `Job ${params.cascadeId}`,
                  movedToBackgroundAt: new Date(t0 - 10000).toISOString()
                },
                runCommand: { commandLine: 'node job.mjs' }
              }
            ]
          };
        }
        return {};
      }
    };

    const baseSnap = { ok: true, sessionId: 'other-conv', desktopSessionId: 'other-conv', busy: false, conversations: [] };
    const commonOpts = {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      bgActiveProbeTtlMs: 3000,
      maxProbeBatch: 2
    };

    // 前两轮（t0、t0+500ms）各探测 2 个，将全部 4 个后台任务写入缓存
    await store.enrichSnapshot(baseSnap, { ...commonOpts, nowMs: t0 });
    const warmed = await store.enrichSnapshot(baseSnap, { ...commonOpts, nowMs: t0 + 500 });
    for (const cid of cids) {
      const item = warmed.conversations.find((c) => c.id === cid);
      assert.equal(item.status, 'running', `${cid} 预热后应为 running`);
      assert.equal(item.runningPhase, 'background');
    }
    pushMgr.observeCatalogItems(warmed.conversations, t0 + 500);

    // 超过 bgActiveProbeTtlMs（t0+5000ms），4 个缓存同时到期，但 maxProbeBatch=2 本轮仅能重查 2 个
    const refreshed = await store.enrichSnapshot(baseSnap, { ...commonOpts, nowMs: t0 + 5000 });
    for (const cid of cids) {
      const item = refreshed.conversations.find((c) => c.id === cid);
      assert.equal(item.status, 'running', `缓存到期未入选 batch 时 ${cid} 严禁闪回 idle`);
      assert.equal(item.runningPhase, 'background');
      assert.equal(item.completedUnread, false);
    }
    const pushRes = pushMgr.observeCatalogItems(refreshed.conversations, t0 + 5000);
    assert.equal(pushRes.events.length, 0, '未入选 batch 的后台运行会话严禁误发 completed 通知');
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Rework 3: 一次性定时任务仅由关联 SYSTEM_MESSAGE 终结，不受无关系统消息或其他定时任务影响', () => {
  const nowMs = Date.parse('2026-12-03T11:20:30.000Z');
  const steps = [
    {
      type: 'CORTEX_STEP_TYPE_SCHEDULE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { startedAt: '2026-12-03T11:20:00.000Z' },
      taskDetails: { id: 'conv-1/timer-a', title: 'Check build status' },
      schedule: { taskId: 'conv-1/timer-a', durationSeconds: 180, prompt: 'Check build status' }
    },
    {
      type: 'CORTEX_STEP_TYPE_SCHEDULE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { startedAt: '2026-12-03T11:20:05.000Z' },
      taskDetails: { id: 'conv-1/timer-b', title: 'Quick ping' },
      schedule: { taskId: 'conv-1/timer-b', durationSeconds: 60, prompt: 'Quick ping' }
    },
    {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: { message: '[Message] sender=subagent-99 priority=MESSAGE_PRIORITY_HIGH content=Subagent finished' }
    },
    {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: { message: '[Message] sender=conv-1/timer-b priority=MESSAGE_PRIORITY_HIGH content=Quick ping' }
    }
  ];

  const r1 = extractSubagentsAndTasksFromSteps(steps, { nowMs });
  const ta = r1.backgroundTasks.find((t) => t.taskId === 'conv-1/timer-a');
  const tb = r1.backgroundTasks.find((t) => t.taskId === 'conv-1/timer-b');
  assert.ok(ta && tb);
  assert.equal(tb.status, 'done', 'timer-b 收到自身关联 SYSTEM_MESSAGE 后应终结');
  assert.equal(tb.blockingBackground, false);
  assert.equal(ta.status, 'running', 'timer-a 不应被无关子代理消息或 timer-b 触发消息误判完成');
  assert.equal(ta.blockingBackground, true);

  // 追加 timer-a 关联 SYSTEM_MESSAGE 后，timer-a 才终结
  const r2 = extractSubagentsAndTasksFromSteps([
    ...steps,
    {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: { message: '[Message] sender=conv-1/timer-a priority=MESSAGE_PRIORITY_HIGH content=Check build status' }
    }
  ], { nowMs });
  const taDone = r2.backgroundTasks.find((t) => t.taskId === 'conv-1/timer-a');
  assert.equal(taDone.status, 'done');
  assert.equal(taDone.blockingBackground, false);
});

test('Rework R2-1: isSystemMessageForTask 精确匹配任务 ID 边界，拒绝前缀误匹配与真实 ID 缺失时回退相同 prompt', () => {
  const nowMs = Date.parse('2026-12-03T11:30:30.000Z');
  const sharedPrompt = 'Poll release status';
  const steps = [
    {
      type: 'CORTEX_STEP_TYPE_SCHEDULE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { startedAt: '2026-12-03T11:30:00.000Z' },
      taskDetails: { id: 'conv-1/timer-a', title: sharedPrompt },
      schedule: { taskId: 'conv-1/timer-a', durationSeconds: 180, prompt: sharedPrompt }
    },
    {
      type: 'CORTEX_STEP_TYPE_SCHEDULE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { startedAt: '2026-12-03T11:30:02.000Z' },
      taskDetails: { id: 'conv-1/timer-ab', title: sharedPrompt },
      schedule: { taskId: 'conv-1/timer-ab', durationSeconds: 120, prompt: sharedPrompt }
    },
    // 前缀重叠 ID（timer-ab）触发消息，不得误匹配 timer-a
    {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: { message: `[Message] sender=conv-1/timer-ab priority=MESSAGE_PRIORITY_HIGH content=${sharedPrompt}` }
    },
    // 不携带任何 ID 但包含完全相同 prompt 的系统消息，不得在真实 ID 未匹配时回退误终结 timer-a
    {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: { message: `[Message] timer triggered: ${sharedPrompt}` }
    }
  ];

  const r1 = extractSubagentsAndTasksFromSteps(steps, { nowMs });
  const ta = r1.backgroundTasks.find((t) => t.taskId === 'conv-1/timer-a');
  const tab = r1.backgroundTasks.find((t) => t.taskId === 'conv-1/timer-ab');
  assert.ok(ta && tab);
  assert.equal(tab.status, 'done', '精确匹配的 timer-ab 应终结');
  assert.equal(tab.blockingBackground, false);
  assert.equal(ta.status, 'running', 'timer-a 不得被前缀重叠的 timer-ab 或无 ID 同 prompt 消息误终结');
  assert.equal(ta.blockingBackground, true);

  // 仅当缺失真实 ID（合成 ID）且消息未携带其他真实 ID 时，才允许按 prompt 兜底
  const synthRes = extractSubagentsAndTasksFromSteps([
    {
      type: 'CORTEX_STEP_TYPE_SCHEDULE',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { startedAt: '2026-12-03T11:30:00.000Z' },
      schedule: { durationSeconds: 180, prompt: sharedPrompt }
    },
    {
      type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
      status: 'CORTEX_STEP_STATUS_DONE',
      systemMessage: { message: `[Message] timer triggered: ${sharedPrompt}` }
    }
  ], { nowMs });
  assert.equal(synthRes.backgroundTasks[0].status, 'done', '缺失真实 ID 时允许 prompt 文本兜底终结');
  assert.equal(synthRes.backgroundTasks[0].blockingBackground, false);
});

test('Rework R2-2: 缺失状态、未知状态与不完整响应时（窗内与窗外）均保持后台运行且不发完成通知，直至明确终态才清除', async () => {
  const tmpDir = makeTempDir('ag-bg-terminal-');
  try {
    const store = createSessionCatalogStore();
    const pushMgr = createWebPushManager({ stateDir: tmpDir, debounceMs: 0 });
    const t0 = Date.parse('2026-12-03T11:40:00.000Z');

    let outStepCount = 10;
    let outLastMod = '2026-12-03T11:39:50.000Z';
    let outProbeMode = 'running'; // 'running' | 'missing_status' | 'unknown_status' | 'incomplete_empty' | 'done'

    let inProbeMode = 'running'; // 'running' | 'truncated_tail' | 'missing_status' | 'unknown_status' | 'done'

    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a'] };
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'conv-out': {
                trajectoryId: 'traj-out',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: outStepCount,
                lastModifiedTime: outLastMod,
                annotations: { title: 'Out-of-Window Bg Task' },
                trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
              },
              'conv-in': {
                trajectoryId: 'traj-in',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 6,
                lastModifiedTime: '2026-12-03T11:39:52.000Z',
                annotations: { title: 'In-Window Bg Task' },
                trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
              }
            }
          };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          if (params.cascadeId === 'conv-out') {
            if (params.stepOffset === 0) {
              return {
                steps: Array.from({ length: 10 }, (_, k) => (k === 2 ? {
                  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  metadata: { startedAt: '2026-12-03T11:38:00.000Z' },
                  taskDetails: { id: 'conv-out/task-2', title: 'Export archive', movedToBackgroundAt: '2026-12-03T11:38:10.000Z' },
                  runCommand: { commandLine: 'node export.mjs' }
                } : {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  plannerResponse: { response: `s${k}`, toolCalls: [] }
                }))
              };
            }
            if (params.stepOffset === 2) {
              if (outProbeMode === 'incomplete_empty') return { steps: [] };
              const stepObj = {
                type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                metadata: { startedAt: '2026-12-03T11:38:00.000Z' },
                taskDetails: { id: 'conv-out/task-2', title: 'Export archive' },
                runCommand: { commandLine: 'node export.mjs' }
              };
              if (outProbeMode === 'unknown_status') stepObj.status = 'CORTEX_STEP_STATUS_UNKNOWN';
              else if (outProbeMode === 'done') stepObj.status = 'CORTEX_STEP_STATUS_DONE';
              else if (outProbeMode === 'running') stepObj.status = 'CORTEX_STEP_STATUS_RUNNING';
              // missing_status: 不设置 status 字段
              return { steps: [stepObj] };
            }
            return {
              steps: Array.from({ length: 16 }, (_, idx) => ({
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_DONE',
                plannerResponse: { response: `tail ${params.stepOffset + idx}`, toolCalls: [] }
              }))
            };
          }
          if (params.cascadeId === 'conv-in') {
            if (inProbeMode === 'truncated_tail') {
              // 返回截断的不完整尾步（长度不足以覆盖步号 4）
              return {
                steps: [
                  { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 's0', toolCalls: [] } }
                ]
              };
            }
            return {
              steps: Array.from({ length: 6 }, (_, k) => {
                if (k !== 4) {
                  return { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: `i${k}`, toolCalls: [] } };
                }
                const st = {
                  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                  metadata: { startedAt: '2026-12-03T11:39:00.000Z' },
                  taskDetails: { id: 'conv-in/task-4', title: 'Pack bundle', movedToBackgroundAt: '2026-12-03T11:39:10.000Z' },
                  runCommand: { commandLine: 'node pack.mjs' }
                };
                if (inProbeMode === 'running') st.status = 'CORTEX_STEP_STATUS_RUNNING';
                else if (inProbeMode === 'unknown_status') st.status = 'CORTEX_STEP_STATUS_UNSPECIFIED';
                else if (inProbeMode === 'done') st.status = 'CORTEX_STEP_STATUS_DONE';
                // missing_status: 不设置 status
                return st;
              })
            };
          }
        }
        return {};
      }
    };

    const baseSnap = { ok: true, sessionId: 'other-conv', desktopSessionId: 'other-conv', busy: false, conversations: [] };
    const runAt = (ms) => store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: ms,
      bgActiveProbeTtlMs: 3000
    });

    // 1. 首次探测发现两个活跃后台任务
    const s1 = await runAt(t0);
    assert.equal(s1.conversations.find((c) => c.id === 'conv-out').runningPhase, 'background');
    assert.equal(s1.conversations.find((c) => c.id === 'conv-in').runningPhase, 'background');
    pushMgr.observeCatalogItems(s1.conversations, t0);

    // 2. conv-out 移出 16 步尾窗，分别遇到 missing_status / unknown_status / incomplete_empty；
    //    conv-in 窗内分别遇到 truncated_tail / missing_status / unknown_status -> 全部必须继续保活且不发完成通知
    outStepCount = 30;
    outLastMod = '2026-12-03T11:40:02.000Z';
    const phases = [
      ['missing_status', 'truncated_tail', t0 + 5000],
      ['unknown_status', 'missing_status', t0 + 10000],
      ['incomplete_empty', 'unknown_status', t0 + 15000]
    ];
    for (const [oMode, iMode, ts] of phases) {
      outProbeMode = oMode;
      inProbeMode = iMode;
      const snap = await runAt(ts);
      const co = snap.conversations.find((c) => c.id === 'conv-out');
      const ci = snap.conversations.find((c) => c.id === 'conv-in');
      assert.equal(co.status, 'running', `conv-out 在 ${oMode} 下不得误清为 idle`);
      assert.equal(co.runningPhase, 'background');
      assert.equal(co.completedUnread, false);
      assert.equal(ci.status, 'running', `conv-in 在 ${iMode} 下不得误清为 idle`);
      assert.equal(ci.runningPhase, 'background');
      assert.equal(ci.completedUnread, false);
      const pushOut = pushMgr.observeCatalogItems(snap.conversations, ts);
      assert.equal(pushOut.events.length, 0, `${oMode}/${iMode} 期间严禁发送完成通知`);
    }

    // 3. 明确终态 DONE 到达后，两者均干净清除回落 idle
    outProbeMode = 'done';
    inProbeMode = 'done';
    const sDone = await runAt(t0 + 20000);
    assert.equal(sDone.conversations.find((c) => c.id === 'conv-out').status, 'idle');
    assert.equal(sDone.conversations.find((c) => c.id === 'conv-in').status, 'idle');
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
