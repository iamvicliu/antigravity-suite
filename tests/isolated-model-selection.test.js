const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const {
  createRemoteHttpHandler,
  buildIsolatedDraftSnapshot,
  clearRemoteClientSessionsForTests,
  buildMobileAppHtml
} = require('../mobile-remote');

function makeTempDir(prefix = 'ag-iso-model-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function requestJson(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const rawBody = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          ...(rawBody !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(rawBody) } : {}),
          ...headers
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, text, json });
        });
      }
    );
    req.on('error', reject);
    if (rawBody !== null) req.write(rawBody);
    req.end();
  });
}

function createSampleModelCtx({
  selectedModel = null,
  pickedOrchValue = 0,
  onSetSelectedModel = null,
  onSelectOrchPlanner = null
} = {}) {
  const options = [
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, modelAlias: 'MODEL_PLACEHOLDER_M532' },
    { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533, modelAlias: 'MODEL_PLACEHOLDER_M533' },
    { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522, modelAlias: 'MODEL_PLACEHOLDER_M522' },
    { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', value: 1537, modelAlias: 'MODEL_PLACEHOLDER_M537' },
    { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', value: 1401, modelAlias: 'MODEL_PLACEHOLDER_M401' },
    { label: 'Claude Sonnet 5.5 (High)', modelId: 'claude-sonnet-5-5-high', value: 1412, modelAlias: 'MODEL_PLACEHOLDER_M412' }
  ];
  const planners = [
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 },
    { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533 },
    { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522 }
  ];
  const ctxObj = {
    selectedModel: selectedModel || options[4],
    modelOptions: options,
    orchestratorPlanners: planners,
    orchestratorDefaultPlanner: planners[0],
    orchestratorPick: {
      model: pickedOrchValue,
      select(val) {
        ctxObj.orchestratorPick.model = val;
        if (typeof onSelectOrchPlanner === 'function') onSelectOrchPlanner(val);
      }
    },
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: options.map((o) => ({
          label: o.label,
          modelId: o.modelId,
          value: o.value,
          modelOrAlias: { model: o.modelAlias }
        }))
      }
    },
    setSelectedModel(opt) {
      ctxObj.selectedModel = opt;
      if (typeof onSetSelectedModel === 'function') onSetSelectedModel(opt);
    }
  };
  return { ctxObj, options, planners };
}

function loadEnhancerModelHelpers(envOverrides = {}) {
  const src = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  const poolStart = src.indexOf('function resolveSelectableModelPool(modelCtx)');
  const permStart = src.indexOf('function getPermissionPresetsMeta()', poolStart);
  const execStart = src.indexOf("if (action === 'select-model')", permStart);
  const execEnd = src.indexOf("if (action === 'select-permission')", execStart);
  assert.ok(poolStart > 0 && permStart > poolStart, '应定位到模型池与隔离解析辅助函数');
  assert.ok(execStart > 0 && execEnd > execStart, '应定位到 select-model 执行分支');

  const snippet = [
    src.slice(poolStart, permStart),
    'async function runSelectModelAction(payload) {',
    "  const action = 'select-model';",
    src.slice(execStart, execEnd),
    '  return { ok: false, error: "unhandled" };',
    '}',
    'globalThis.__exports = {',
    '  resolveSelectableModelPool,',
    '  getAntigravityReduxStore,',
    '  getModelSelectorConversationId,',
    '  touchIsolatedSelectedModel,',
    '  buildModelSelectionSnapshot,',
    '  resolveModelOptionFromPool,',
    '  resolveConversationModelSnapshot,',
    '  normalizeNewChatModelPolicy,',
    '  sanitizeNewChatDefaultModel,',
    '  extractDesktopCurrentModelSpec,',
    '  getModelSelectionMeta,',
    '  isModelCtxMatchingSpec,',
    '  applyModelSpecToDesktopContext,',
    '  tickNewChatModelPolicy,',
    '  fallbackNewChatAutoApplyState,',
    '  runSelectModelAction,',
    '  isolatedSelectedModelMap',
    '};'
  ].join('\n');

  const ctx = vm.createContext({
    Promise,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    Math,
    RegExp,
    setTimeout,
    document: envOverrides.document || { getElementById: () => null, querySelector: () => null, body: null },
    detectCurrentModelText: envOverrides.detectCurrentModelText || (() => ''),
    getModelSelectorContext: envOverrides.getModelSelectorContext || (() => null),
    getSessionIdFromLocation: envOverrides.getSessionIdFromLocation || (() => ''),
    getMobileSnapshot: envOverrides.getMobileSnapshot || (() => null)
  });
  vm.runInContext(snippet, ctx);
  return ctx.__exports;
}

test('ag-enhancer-overlay: 桌面停留在 Claude 会话 A 时，各隔离会话按 Redux / 内存 / 轨迹 / default 独立解析模型，不被桌面覆盖', () => {
  const { ctxObj } = createSampleModelCtx(); // Desktop on Claude Opus 5.5 (Medium)
  const reduxModelSelection = {
    default: { model: 1537 }, // Orchestrator (Neon)
    byConversation: {
      'conv-a': { model: 1401 }, // Claude Opus 5.5 (Medium)
      'conv-b': { model: 1537 }, // Orchestrator (Neon)
      'conv-c': { model: 1532 }  // Gemini 4 Neon (High)
    },
    orchestratorByConversation: {
      'conv-b': 1533 // Gemini 4 Neon (XHigh)
    }
  };
  const fakeRoot = {
    __reactContainer$test: {
      memoizedProps: {
        value: {
          store: {
            getState: () => ({ modelSelection: reduxModelSelection })
          }
        }
      },
      child: null,
      sibling: null
    }
  };

  const helpers = loadEnhancerModelHelpers({
    document: {
      getElementById: (id) => (id === 'root' ? fakeRoot : null),
      querySelector: () => null,
      body: { firstElementChild: fakeRoot }
    },
    getModelSelectorContext: () => ctxObj
  });

  // 1) conv-b: Redux byConversation + orchestratorByConversation -> Orchestrator · Neon (Extra High)
  const snapB = helpers.resolveConversationModelSnapshot('conv-b', ctxObj);
  assert.equal(snapB.source, 'redux-conversation');
  assert.equal(snapB.model, 'Orchestrator · Neon (Extra High)');
  assert.equal(snapB.orchestratorConfig.active, true);
  assert.equal(snapB.orchestratorConfig.pickedValue, 1533);
  assert.equal(snapB.orchestratorConfig.pickedModelId, 'gemini-4-neon-xhigh');
  assert.deepEqual(
    snapB.orchestratorConfig.planners.filter((p) => p.selected).map((p) => p.value),
    [1533]
  );
  assert.deepEqual(
    snapB.modelOptions.filter((m) => m.selected).map((m) => m.modelId),
    ['gemini-pro-orchestrator-neon']
  );

  // 2) conv-c: Redux byConversation -> Gemini 4 Neon (High), orchestrator inactive
  const snapC = helpers.resolveConversationModelSnapshot('conv-c', ctxObj);
  assert.equal(snapC.source, 'redux-conversation');
  assert.equal(snapC.model, 'Gemini 4 Neon (High)');
  assert.equal(snapC.orchestratorConfig.active, false);
  assert.deepEqual(
    snapC.orchestratorConfig.planners.filter((p) => p.selected),
    []
  );
  assert.deepEqual(
    snapC.modelOptions.filter((m) => m.selected).map((m) => m.modelId),
    ['gemini-4-neon-high']
  );

  // 3) conv-d: 不在 Redux byConversation 中，但轨迹包含历史模型别名 MODEL_PLACEHOLDER_M522 -> 解析为 Gemini 4 Carbon (High)
  const snapD = helpers.resolveConversationModelSnapshot('conv-d', ctxObj, {
    isolatedTrajectoryModelId: 'MODEL_PLACEHOLDER_M522'
  });
  assert.equal(snapD.source, 'trajectory');
  assert.equal(snapD.model, 'Gemini 4 Carbon (High)');
  assert.equal(snapD.orchestratorConfig.active, false);
  assert.deepEqual(
    snapD.modelOptions.filter((m) => m.selected).map((m) => m.modelId),
    ['gemini-4-carbon-high']
  );

  // 4) conv-e: 既不在 Redux 也没有历史轨迹 -> 回退到 Redux default（Orchestrator），绝不泄露桌面 conv-a 的 Claude
  const snapE = helpers.resolveConversationModelSnapshot('conv-e', ctxObj);
  assert.equal(snapE.source, 'redux-default');
  assert.equal(snapE.model, 'Orchestrator · Neon (High)');
  assert.equal(snapE.orchestratorConfig.active, true);

  // 5) Redux 不可用时，memory fallback（touchIsolatedSelectedModel）仍可保住刚切换的模型
  helpers.touchIsolatedSelectedModel('conv-f', {
    model: 'Claude Sonnet 5.5 (High)',
    selectedModelId: 'claude-sonnet-5-5-high',
    selectedValue: 1412,
    orchestrator: false,
    plannerModelId: '',
    plannerValue: 0
  });
  const snapF = helpers.resolveConversationModelSnapshot('conv-f', ctxObj, {
    reduxModelSelection: null
  });
  assert.equal(snapF.source, 'memory-selected');
  assert.equal(snapF.model, 'Claude Sonnet 5.5 (High)');
  assert.deepEqual(
    snapF.modelOptions.filter((m) => m.selected).map((m) => m.modelId),
    ['claude-sonnet-5-5-high']
  );
});

test('ag-enhancer-overlay: 后台切换模型校验目标会话绑定，未切到目标会话时拒绝误改桌面会话，切到后生效且切回桌面不回弹', async () => {
  let boundConvId = 'conv-a';
  const modelStateByConv = {
    'conv-a': { model: 1401 }, // Claude Opus 5.5 (Medium)
    'conv-b': { model: 1401 }
  };
  const orchStateByConv = {};
  const setCalls = [];

  const { ctxObj, options } = createSampleModelCtx({
    selectedModel: null,
    onSetSelectedModel(opt) {
      setCalls.push({ convId: boundConvId, label: opt.label, value: opt.value });
      modelStateByConv[boundConvId] = { model: opt.value };
    },
    onSelectOrchPlanner(val) {
      orchStateByConv[boundConvId] = val;
    }
  });
  // Sync ctxObj.selectedModel dynamically with boundConvId
  const syncCtxToBound = () => {
    const entry = modelStateByConv[boundConvId];
    ctxObj.selectedModel = options.find((o) => o.value === entry?.model) || options[4];
    ctxObj.orchestratorPick.model = orchStateByConv[boundConvId] || 0;
  };
  syncCtxToBound();

  const fakeBtn = {
    __reactFiber$test: {
      memoizedProps: {},
      return: {
        memoizedProps: {
          get conversationId() {
            return boundConvId;
          }
        },
        return: null
      }
    }
  };
  const fakeRoot = {
    __reactContainer$test: {
      memoizedProps: {
        value: {
          store: {
            getState: () => ({
              modelSelection: {
                default: { model: 1537 },
                byConversation: modelStateByConv,
                orchestratorByConversation: orchStateByConv
              }
            })
          }
        }
      },
      child: null,
      sibling: null
    }
  };

  let helpersRef = null;
  helpersRef = loadEnhancerModelHelpers({
    document: {
      getElementById: (id) => (id === 'root' ? fakeRoot : null),
      querySelector: (sel) => (sel === '[data-testid="model-selector-trigger"]' ? fakeBtn : null),
      body: { firstElementChild: fakeRoot }
    },
    getModelSelectorContext: () => {
      syncCtxToBound();
      return ctxObj;
    },
    getSessionIdFromLocation: () => boundConvId,
    getMobileSnapshot: () => {
      syncCtxToBound();
      return helpersRef.buildModelSelectionSnapshot(ctxObj);
    }
  });

  // 1) 模拟桌面仍停在 conv-a、未完成切到 conv-b：必须拒绝执行，严禁误改 conv-a
  const failRes = await helpersRef.runSelectModelAction({
    _isBackgroundSwitch: true,
    conversationId: 'conv-b',
    label: 'Gemini 4 Neon (High)',
    modelId: 'gemini-4-neon-high'
  });
  assert.equal(failRes.ok, false);
  assert.match(failRes.error, /尚未切换到目标会话/);
  assert.equal(setCalls.length, 0);
  assert.equal(modelStateByConv['conv-a'].model, 1401);

  // 2) 模拟异步 40ms 后桌面绑定到 conv-b：应切换 conv-b 成功，随后恢复桌面回 conv-a（Claude），再查 conv-b 仍保持 Gemini 不回弹
  setTimeout(() => {
    boundConvId = 'conv-b';
    syncCtxToBound();
  }, 40);
  const okRes = await helpersRef.runSelectModelAction({
    _isBackgroundSwitch: true,
    conversationId: 'conv-b',
    label: 'Gemini 4 Neon (High)',
    modelId: 'gemini-4-neon-high'
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.model, 'Gemini 4 Neon (High)');
  assert.equal(setCalls.length, 1);
  assert.equal(setCalls[0].convId, 'conv-b');
  assert.equal(modelStateByConv['conv-a'].model, 1401); // 桌面原会话不受影响

  // 模拟 finally 恢复桌面回 conv-a（Claude）
  boundConvId = 'conv-a';
  syncCtxToBound();
  const desktopSnapNow = helpersRef.buildModelSelectionSnapshot(ctxObj);
  assert.equal(desktopSnapNow.model, 'Claude Opus 5.5 (Medium)');

  // 再次查询隔离会话 conv-b 快照：保持 Gemini 4 Neon (High)，绝不跳回 Claude！
  const isoSnapB = helpersRef.resolveConversationModelSnapshot('conv-b', ctxObj);
  assert.equal(isoSnapB.model, 'Gemini 4 Neon (High)');
  assert.deepEqual(
    isoSnapB.modelOptions.filter((m) => m.selected).map((m) => m.modelId),
    ['gemini-4-neon-high']
  );

  // 3) 切换 conv-b 到 Orchestrator · Neon (Extra High) 后再切回 conv-a，同样不回弹
  boundConvId = 'conv-b';
  syncCtxToBound();
  const orchRes = await helpersRef.runSelectModelAction({
    _isBackgroundSwitch: true,
    conversationId: 'conv-b',
    orchestrator: true,
    modelId: 'gemini-pro-orchestrator-neon',
    plannerModelId: 'gemini-4-neon-xhigh',
    plannerValue: 1533,
    effortKey: 'xhigh'
  });
  assert.equal(orchRes.ok, true);
  assert.equal(orchRes.model, 'Orchestrator · Neon (Extra High)');

  boundConvId = 'conv-a';
  syncCtxToBound();
  const isoSnapBOrch = helpersRef.resolveConversationModelSnapshot('conv-b', ctxObj);
  assert.equal(isoSnapBOrch.model, 'Orchestrator · Neon (Extra High)');
  assert.equal(isoSnapBOrch.orchestratorConfig.active, true);
  assert.equal(isoSnapBOrch.orchestratorConfig.pickedValue, 1533);
});

test('remote http-server: 隔离新对话草稿切模型不污染桌面，持久保活并在首次发送时透传 draftModelSelection', async () => {
  clearRemoteClientSessionsForTests();
  const tmpDir = makeTempDir();
  const token = 'test-token-iso-model';
  const clientId = 'client-iso-model-1';
  const performCalls = [];

  const baseDesktopSnap = {
    ok: true,
    sessionId: 'conv-a',
    activeConversationId: 'conv-a',
    desktopSessionId: 'conv-a',
    currentTargetId: 'target-1',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    title: 'Desktop Claude Conv',
    model: 'Claude Opus 5.5 (Medium)',
    modelOptions: [
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: false },
      { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', selected: false },
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: true }
    ],
    orchestratorConfig: {
      enabled: true,
      canSelectPlanner: true,
      active: false,
      pickedValue: 0,
      pickedModelId: 'gemini-4-neon-high',
      pickedLabel: 'Gemini 4 Neon (High)',
      defaultModelId: 'gemini-4-neon-high',
      orchestratorModelId: 'gemini-pro-orchestrator-neon',
      orchestratorLabel: 'Orchestrator',
      planners: [
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: false },
        { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533, selected: false }
      ]
    },
    defaultModelSnapshot: {
      model: 'Orchestrator · Neon (High)',
      selectedModelId: 'gemini-pro-orchestrator-neon',
      orchestrator: true,
      plannerModelId: 'gemini-4-neon-high',
      plannerValue: 1532
    },
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [{ id: 'conv-a', title: 'Desktop Claude Conv', projectId: 'proj-a', active: true }],
    projectGroups: [{ id: 'proj-a', name: 'proj-a', conversations: [{ id: 'conv-a', title: 'Desktop Claude Conv', projectId: 'proj-a', active: true }] }],
    messages: []
  };

  let srv = null;
  try {
    const handler = createRemoteHttpHandler(
      { token, configDir: tmpDir },
      {
        configDir: tmpDir,
        fetchSnapshot: async () => structuredClone(baseDesktopSnap),
        performAction: async (payload) => {
          performCalls.push(payload);
          if (payload.action === 'send' && payload.draftNewIsolated) {
            return {
              ok: true,
              actionResult: { ok: true, createdConversationId: 'conv-new-1' },
              snapshot: {
                ...structuredClone(baseDesktopSnap),
                sessionId: 'conv-new-1',
                activeConversationId: 'conv-new-1',
                model: payload.draftModelSelection?.label || 'Gemini 4 Neon (High)'
              }
            };
          }
          return { ok: true, actionResult: { ok: true }, snapshot: structuredClone(baseDesktopSnap) };
        }
      }
    );

    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const headers = { 'X-AG-Remote-Token': token, Origin: `http://127.0.0.1:${port}`, 'X-AG-Client-Id': clientId };

    // 1) 打开隔离新对话草稿：应展示 defaultModelSnapshot（Orchestrator · Neon (High)），而非桌面 conv-a 的 Claude
    const newRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', projectName: 'proj-a' }
    });
    assert.equal(newRes.status, 200);
    assert.equal(newRes.json.ok, true);
    assert.equal(newRes.json.snapshot.isNewConversation, true);
    assert.equal(newRes.json.snapshot.model, 'Orchestrator · Neon (High)');
    assert.equal(newRes.json.snapshot.orchestratorConfig.active, true);
    assert.equal(performCalls.length, 0);

    // 2) 在隔离草稿中切换模型为 Gemini 4 Neon (High)：绝不调用桌面 performAction，且立即反映在返回快照中
    const selRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: {
        action: 'select-model',
        conversationId: '__new__',
        label: 'Gemini 4 Neon (High)',
        modelId: 'gemini-4-neon-high'
      }
    });
    assert.equal(selRes.status, 200);
    assert.equal(selRes.json.ok, true);
    assert.equal(selRes.json.deferredDraftModel, true);
    assert.equal(selRes.json.actionResult.model, 'Gemini 4 Neon (High)');
    assert.equal(selRes.json.snapshot.model, 'Gemini 4 Neon (High)');
    assert.equal(selRes.json.snapshot.orchestratorConfig.active, false);
    assert.deepEqual(
      selRes.json.snapshot.modelOptions.filter((m) => m.selected).map((m) => m.modelId),
      ['gemini-4-neon-high']
    );
    assert.equal(performCalls.length, 0, '草稿态切模型不得触发桌面端 performAction');

    // 3) 后续轮询 /api/snapshot?conversationId=__new__：保持 Gemini 4 Neon (High)，绝不跳回桌面 Claude
    const pollRes = await requestJson(port, '/api/snapshot?conversationId=__new__', { headers });
    assert.equal(pollRes.status, 200);
    assert.equal(pollRes.json.model, 'Gemini 4 Neon (High)');
    assert.deepEqual(
      pollRes.json.modelOptions.filter((m) => m.selected).map((m) => m.modelId),
      ['gemini-4-neon-high']
    );

    // 4) 草稿内切为 Orchestrator · Neon (Extra High) 同样持久化
    const selOrchRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: {
        action: 'select-model',
        conversationId: '__new__',
        orchestrator: true,
        label: 'Orchestrator · Neon (Extra High)',
        modelId: 'gemini-pro-orchestrator-neon',
        plannerModelId: 'gemini-4-neon-xhigh',
        plannerLabel: 'Gemini 4 Neon (XHigh)',
        plannerValue: 1533,
        effortKey: 'xhigh'
      }
    });
    assert.equal(selOrchRes.json.ok, true);
    assert.equal(selOrchRes.json.snapshot.model, 'Orchestrator · Neon (Extra High)');
    assert.equal(selOrchRes.json.snapshot.orchestratorConfig.active, true);
    assert.equal(selOrchRes.json.snapshot.orchestratorConfig.pickedValue, 1533);

    // 5) 首次发送消息：透传 draftModelSelection 到 performAction
    const sendRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: {
        action: 'send',
        conversationId: '__new__',
        text: 'sample message'
      }
    });
    assert.equal(sendRes.status, 200);
    assert.equal(sendRes.json.ok, true);
    assert.equal(performCalls.length, 1);
    assert.equal(performCalls[0].action, 'send');
    assert.equal(performCalls[0].draftNewIsolated, true);
    assert.equal(performCalls[0].draftModelSelection.orchestrator, true);
    assert.equal(performCalls[0].draftModelSelection.plannerValue, 1533);
  } finally {
    try { srv?.closeAllConnections?.(); } catch {}
    if (srv) {
      try { await new Promise((r) => srv.close(r)); } catch {}
    }
    try { clearRemoteClientSessionsForTests(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('config-security & remote UI: buildIsolatedDraftSnapshot 与前端 recentModelSwitchLock 按会话隔离', () => {
  const baseForDraft = {
    ok: true,
    model: 'Claude Opus 5.5 (Medium)',
    defaultModelSnapshot: { model: 'Gemini 4 Neon (High)', selectedModelId: 'gemini-4-neon-high', orchestrator: false },
    modelOptions: [
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: false },
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: true }
    ],
    orchestratorConfig: {
      active: false,
      pickedValue: 0,
      orchestratorModelId: 'gemini-pro-orchestrator-neon',
      planners: [
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: false },
        { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533, selected: false }
      ]
    },
    projects: [],
    conversations: []
  };
  const draftDefault = buildIsolatedDraftSnapshot(baseForDraft, '', '', false, null);
  assert.equal(draftDefault.model, 'Gemini 4 Neon (High)');
  assert.equal(draftDefault.modelOptions[0].selected, true);
  assert.equal(draftDefault.modelOptions[1].selected, false);

  const draftExplicitOrch = buildIsolatedDraftSnapshot(baseForDraft, '', '', false, {
    orchestrator: true,
    modelId: 'gemini-pro-orchestrator-neon',
    plannerModelId: 'gemini-4-neon-xhigh',
    plannerLabel: 'Gemini 4 Neon (XHigh)',
    plannerValue: 1533
  });
  assert.equal(draftExplicitOrch.model, 'Orchestrator · Neon (Extra High)');
  assert.equal(draftExplicitOrch.orchestratorConfig.active, true);
  assert.equal(draftExplicitOrch.orchestratorConfig.pickedValue, 1533);
  assert.deepEqual(
    draftExplicitOrch.orchestratorConfig.planners.filter((p) => p.selected).map((p) => p.value),
    [1533]
  );

  const html = buildMobileAppHtml({ token: 'tok-test' });
  assert.ok(html.includes('conversationId: activeModelLockConvId'), '前端 recentModelSwitchLock 应记录所属 conversationId');
  assert.ok(html.includes('const lockMatchesConv = !lockConvId || !snapConvId || snapConvId === lockConvId;'), '前端渲染快照时应仅对匹配会话应用模型切换锁');
  assert.ok(html.includes('if (oldId !== selectedConversationId) {\n        recentModelSwitchLock = null;'), '前端切换会话时应立即清除 recentModelSwitchLock');
});

test('settings & meter-collector: newChatModelPolicy 默认 preset 且支持 preset/inherit 与 null 清除持久化', () => {
  const {
    normalizeNewChatModelPolicy,
    sanitizeNewChatDefaultModel,
    sanitizeRemoteSettingsPatch
  } = require('../src/remote/server/settings');
  const { savePluginSettings, getPluginSettings } = require('../meter-collector');

  assert.equal(normalizeNewChatModelPolicy(undefined), 'preset');
  assert.equal(normalizeNewChatModelPolicy(''), 'preset');
  assert.equal(normalizeNewChatModelPolicy('unknown'), 'preset');
  assert.equal(normalizeNewChatModelPolicy('inherit'), 'inherit');
  assert.equal(normalizeNewChatModelPolicy('inherit_last'), 'inherit');

  assert.equal(sanitizeNewChatDefaultModel(null), null);
  assert.equal(sanitizeNewChatDefaultModel('__client_default__'), null);
  assert.deepEqual(
    sanitizeNewChatDefaultModel({ label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false }),
    { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false }
  );
  assert.deepEqual(
    sanitizeNewChatDefaultModel({
      label: 'Orchestrator · Neon (Extra High)',
      modelId: 'gemini-pro-orchestrator-neon',
      orchestrator: true,
      plannerModelId: 'gemini-4-neon-xhigh',
      plannerLabel: 'Gemini 4 Neon (XHigh)',
      plannerValue: 1533
    }),
    {
      label: 'Orchestrator · Neon (Extra High)',
      modelId: 'gemini-pro-orchestrator-neon',
      orchestrator: true,
      plannerModelId: 'gemini-4-neon-xhigh',
      plannerLabel: 'Gemini 4 Neon (XHigh)',
      plannerValue: 1533
    }
  );

  const clearPatch = sanitizeRemoteSettingsPatch({
    uiPreferences: { newChatModelPolicy: 'preset', newChatDefaultModel: null }
  });
  assert.equal(clearPatch.hasUiPrefsPatch, true);
  assert.equal(clearPatch.uiPreferences.newChatModelPolicy, 'preset');
  assert.equal(clearPatch.uiPreferences.newChatDefaultModel, null);

  const tmpDir = makeTempDir('ag-ncm-settings-');
  try {
    const save1 = savePluginSettings(
      {
        uiPreferences: {
          newChatModelPolicy: 'inherit',
          newChatDefaultModel: { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', orchestrator: false }
        }
      },
      tmpDir
    );
    assert.equal(save1.ok, true);
    const read1 = getPluginSettings(tmpDir);
    assert.equal(read1.uiPreferences.newChatModelPolicy, 'inherit');
    assert.equal(read1.uiPreferences.newChatDefaultModel.modelId, 'claude-opus-5-5-medium');

    const save2 = savePluginSettings(
      { uiPreferences: { newChatModelPolicy: 'preset', newChatDefaultModel: null } },
      tmpDir
    );
    assert.equal(save2.ok, true);
    const read2 = getPluginSettings(tmpDir);
    assert.equal(read2.uiPreferences.newChatModelPolicy, 'preset');
    assert.equal('newChatDefaultModel' in read2.uiPreferences, false);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('remote http-server: newChatModelPolicy 支持 preset（默认/普通/Orchestrator）与 inherit（继承上个对话）双模式闭环', async () => {
  clearRemoteClientSessionsForTests();
  const tmpDir = makeTempDir('ag-ncm-http-');
  const token = 'test-token-ncm-http';
  const clientId = 'client-ncm-http-1';
  const performCalls = [];

  let storedUiPrefs = {
    longFold: true,
    showApiReferenceCost: true,
    transcriptSearch: true,
    autoCompact: true,
    autoAccept: false,
    quickAutoSendBuiltin: true,
    quickPool: {}
  };

  let desktopConv = 'conv-a';
  const makeSnapForConv = (cid) => ({
    ok: true,
    sessionId: cid,
    activeConversationId: cid,
    desktopSessionId: desktopConv,
    currentTargetId: 'target-1',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    title: cid === 'conv-a' ? 'Conv A' : 'Conv B',
    model: cid === 'conv-a' ? 'Claude Opus 5.5 (Medium)' : 'Orchestrator · Neon (Extra High)',
    modelOptions: [
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: false },
      { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', selected: cid !== 'conv-a' },
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: cid === 'conv-a' }
    ],
    orchestratorConfig: {
      enabled: true,
      canSelectPlanner: true,
      active: cid !== 'conv-a',
      pickedValue: cid === 'conv-a' ? 0 : 1533,
      pickedModelId: cid === 'conv-a' ? 'gemini-4-neon-high' : 'gemini-4-neon-xhigh',
      pickedLabel: cid === 'conv-a' ? 'Gemini 4 Neon (High)' : 'Gemini 4 Neon (XHigh)',
      defaultModelId: 'gemini-4-neon-high',
      orchestratorModelId: 'gemini-pro-orchestrator-neon',
      orchestratorLabel: 'Orchestrator',
      planners: [
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: false },
        { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533, selected: cid !== 'conv-a' }
      ]
    },
    defaultModelSnapshot: {
      model: 'Orchestrator · Neon (High)',
      selectedModelId: 'gemini-pro-orchestrator-neon',
      orchestrator: true,
      plannerModelId: 'gemini-4-neon-high',
      plannerValue: 1532
    },
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [
      { id: 'conv-a', title: 'Conv A', projectId: 'proj-a', active: desktopConv === 'conv-a' },
      { id: 'conv-b', title: 'Conv B', projectId: 'proj-a', active: desktopConv === 'conv-b' }
    ],
    projectGroups: [
      {
        id: 'proj-a',
        name: 'proj-a',
        conversations: [
          { id: 'conv-a', title: 'Conv A', projectId: 'proj-a', active: desktopConv === 'conv-a' },
          { id: 'conv-b', title: 'Conv B', projectId: 'proj-a', active: desktopConv === 'conv-b' }
        ]
      }
    ],
    messages: []
  });

  let srv = null;
  try {
    const handler = createRemoteHttpHandler(
      { token, configDir: tmpDir },
      {
        configDir: tmpDir,
        getRemoteSettings: () => ({ uiPreferences: storedUiPrefs }),
        saveRemoteSettings: async (patch) => {
          const next = { ...storedUiPrefs, ...patch };
          if (next.newChatDefaultModel === null) delete next.newChatDefaultModel;
          storedUiPrefs = next;
        },
        fetchSnapshot: async (_targetId, opts = {}) => {
          const reqCid = String(opts?.conversationId || '').trim();
          return makeSnapForConv(reqCid && reqCid !== '__new__' ? reqCid : desktopConv);
        },
        performAction: async (payload) => {
          performCalls.push(payload);
          if (payload.action === 'send' && payload.draftNewIsolated) {
            return {
              ok: true,
              actionResult: { ok: true, createdConversationId: 'conv-created-' + performCalls.length },
              snapshot: makeSnapForConv('conv-a')
            };
          }
          return { ok: true, actionResult: { ok: true }, snapshot: makeSnapForConv(payload.conversationId || desktopConv) };
        }
      }
    );

    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const headers = { 'X-AG-Remote-Token': token, Origin: `http://127.0.0.1:${port}`, 'X-AG-Client-Id': clientId };

    // 1) 默认设置应为 preset 且 newChatDefaultModel 为 null
    const initSet = await requestJson(port, '/api/remote-settings', { headers });
    assert.equal(initSet.status, 200);
    assert.equal(initSet.json.uiPreferences.newChatModelPolicy, 'preset');
    assert.equal(initSet.json.uiPreferences.newChatDefaultModel, null);

    // 2) preset 模式设定普通模型 Gemini 4 Neon (High)：新对话直接展示该模型并透传 draftModelSelection
    const savePresetRes = await requestJson(port, '/api/remote-settings', {
      method: 'POST',
      headers,
      body: {
        uiPreferences: {
          newChatModelPolicy: 'preset',
          newChatDefaultModel: { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false }
        }
      }
    });
    assert.equal(savePresetRes.status, 200);
    assert.equal(savePresetRes.json.uiPreferences.newChatModelPolicy, 'preset');
    assert.equal(savePresetRes.json.uiPreferences.newChatDefaultModel.modelId, 'gemini-4-neon-high');

    const newPresetRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', projectName: 'proj-a' }
    });
    assert.equal(newPresetRes.json.snapshot.model, 'Gemini 4 Neon (High)');
    assert.equal(newPresetRes.json.snapshot.orchestratorConfig.active, false);

    // 发送时未在草稿手动切模型，应自动透传 preset 模型
    await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'send', conversationId: '__new__', text: 'sample message' }
    });
    assert.equal(performCalls[0].draftModelSelection.modelId, 'gemini-4-neon-high');
    assert.equal(performCalls[0].draftModelSelection.orchestrator, false);

    // 3) preset 模式设定 Orchestrator + Planner (XHigh)，再在草稿中手动覆盖模型，手动优先
    await requestJson(port, '/api/remote-settings', {
      method: 'POST',
      headers,
      body: {
        uiPreferences: {
          newChatModelPolicy: 'preset',
          newChatDefaultModel: {
            label: 'Orchestrator · Neon (Extra High)',
            modelId: 'gemini-pro-orchestrator-neon',
            orchestrator: true,
            plannerModelId: 'gemini-4-neon-xhigh',
            plannerLabel: 'Gemini 4 Neon (XHigh)',
            plannerValue: 1533
          }
        }
      }
    });
    const newOrchPresetRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', projectName: 'proj-a' }
    });
    assert.equal(newOrchPresetRes.json.snapshot.model, 'Orchestrator · Neon (Extra High)');
    assert.equal(newOrchPresetRes.json.snapshot.orchestratorConfig.active, true);
    assert.equal(newOrchPresetRes.json.snapshot.orchestratorConfig.pickedValue, 1533);

    const manualOverrideRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'select-model', conversationId: '__new__', label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium' }
    });
    assert.equal(manualOverrideRes.json.snapshot.model, 'Claude Opus 5.5 (Medium)');

    // 4) 清除预设回 null，恢复回退 defaultModelSnapshot（Orchestrator · Neon (High)）
    await requestJson(port, '/api/remote-settings', {
      method: 'POST',
      headers,
      body: { uiPreferences: { newChatDefaultModel: null } }
    });
    const newNullRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', projectName: 'proj-a' }
    });
    assert.equal(newNullRes.json.snapshot.model, 'Orchestrator · Neon (High)');

    // 5) 切换 inherit 模式：先打开 conv-a（Claude），再新建对话，应自动继承 Claude 并在发送时透传
    await requestJson(port, '/api/remote-settings', {
      method: 'POST',
      headers,
      body: { uiPreferences: { newChatModelPolicy: 'inherit' } }
    });
    const swConvARes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'switch-conversation', id: 'conv-a', isolated: true }
    });
    assert.equal(swConvARes.json.snapshot.model, 'Claude Opus 5.5 (Medium)');

    const newInheritARes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', projectName: 'proj-a' }
    });
    assert.equal(newInheritARes.json.snapshot.model, 'Claude Opus 5.5 (Medium)');
    assert.equal(newInheritARes.json.snapshot.orchestratorConfig.active, false);

    await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'send', conversationId: '__new__', text: 'sample inherit send' }
    });
    assert.equal(performCalls[1].draftModelSelection.modelId, 'claude-opus-5-5-medium');

    // 切到 conv-b（Orchestrator XHigh）后再新建，应继承 Orchestrator XHigh，而 conv-a 仍保持 Claude
    await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'switch-conversation', id: 'conv-b', isolated: true }
    });
    const newInheritBRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', projectName: 'proj-a' }
    });
    assert.equal(newInheritBRes.json.snapshot.model, 'Orchestrator · Neon (Extra High)');
    assert.equal(newInheritBRes.json.snapshot.orchestratorConfig.pickedValue, 1533);

    const checkConvARes = await requestJson(port, '/api/snapshot?conversationId=conv-a', { headers });
    assert.equal(checkConvARes.json.model, 'Claude Opus 5.5 (Medium)');
  } finally {
    try { srv?.closeAllConnections?.(); } catch {}
    if (srv) {
      try { await new Promise((r) => srv.close(r)); } catch {}
    }
    try { clearRemoteClientSessionsForTests(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('ag-enhancer-overlay: 桌面端新对话自动应用 preset / inherit 策略，且尊重用户手动切模型与后台发送互斥', async () => {
  let curCid = 'conv-a';
  const modelByConv = {
    'conv-a': 1401, // Claude Opus 5.5 (Medium)
    '__new__': 1532 // Client starts new chat on Gemini 4 Neon (High)
  };
  const orchByConv = {};
  const setCalls = [];
  const { ctxObj, options } = createSampleModelCtx({
    onSetSelectedModel(opt) {
      setCalls.push({ conv: curCid, modelId: opt.modelId, value: opt.value });
      modelByConv[curCid || '__new__'] = opt.value;
    },
    onSelectOrchPlanner(val) {
      orchByConv[curCid || '__new__'] = val;
    }
  });
  const syncCtx = () => {
    const k = curCid || '__new__';
    const val = modelByConv[k] || 1532;
    ctxObj.selectedModel = options.find((o) => o.value === val) || options[0];
    ctxObj.orchestratorPick.model = orchByConv[k] || 0;
  };
  syncCtx();

  const helpers = loadEnhancerModelHelpers({
    getModelSelectorContext: () => {
      syncCtx();
      return ctxObj;
    },
    getSessionIdFromLocation: () => curCid
  });

  let policy = 'preset';
  let defaultModel = {
    label: 'Orchestrator · Neon (Extra High)',
    modelId: 'gemini-pro-orchestrator-neon',
    orchestrator: true,
    plannerModelId: 'gemini-4-neon-xhigh',
    plannerValue: 1533
  };
  let lastConvModel = null;
  let bgDepth = 0;
  const runTick = () =>
    helpers.tickNewChatModelPolicy({
      skipHostSync: true,
      getSessionId: () => curCid,
      getLocationSearch: () => '',
      getPolicy: () => policy,
      getDefaultModel: () => defaultModel,
      getLastConvModel: () => lastConvModel,
      setLastConvModel: (spec) => { lastConvModel = spec; },
      getBgSwitchDepth: () => bgDepth
    });

  // 1) 在 conv-a 时记录上一个对话模型，且不改 conv-a
  const rExisting = await runTick();
  assert.equal(rExisting.mode, 'existing-conversation');
  assert.equal(lastConvModel.modelId, 'claude-opus-5-5-medium');
  assert.equal(setCalls.length, 0);

  // 2) preset 模式进入新对话 /：自动套用 Orchestrator · Neon (Extra High)，且 conv-a 不受影响
  curCid = '';
  const rPreset = await runTick();
  assert.equal(rPreset.applied, true);
  assert.equal(rPreset.orchestrator, true);
  assert.equal(rPreset.plannerValue, 1533);
  assert.equal(modelByConv['conv-a'], 1401);
  assert.equal(orchByConv['__new__'], 1533);

  // 再次 tick 应保持已处理态，不重复覆盖
  const callCountAfterPreset = setCalls.length;
  const rSettled = await runTick();
  assert.equal(rSettled.skipped, 'already-handled');
  assert.equal(setCalls.length, callCountAfterPreset);

  // 3) 模拟用户在新对话手点模型选择器让权：即使重置 settled，userManualPick=true 时不覆盖
  helpers.fallbackNewChatAutoApplyState.userManualPick = true;
  helpers.fallbackNewChatAutoApplyState.settled = false;
  const rManual = await runTick();
  assert.equal(rManual.skipped, 'already-handled');

  // 4) 切回 conv-a 再进入新对话（inherit 模式）：自动继承 Claude Opus 5.5 (Medium)
  curCid = 'conv-a';
  modelByConv['__new__'] = 1532;
  orchByConv['__new__'] = 0;
  await runTick();
  policy = 'inherit';
  curCid = '';
  const rInherit = await runTick();
  assert.equal(rInherit.applied, true);
  assert.equal(rInherit.modelId, 'claude-opus-5-5-medium');
  assert.equal(modelByConv['__new__'], 1401);

  // 5) mobileBgSwitchDepth > 0 时必须跳过，避免干扰远程后台切会话
  bgDepth = 1;
  const rBg = await runTick();
  assert.equal(rBg.skipped, 'busy-or-disposed');
});

test('desktop & remote UI: 新对话默认模型设置控件完整且语法有效', () => {
  const desktopHtml = fs.readFileSync(path.join(ROOT, 'src/renderer/suite-settings.html'), 'utf8');
  const builtRenderer = fs.readFileSync(path.join(ROOT, 'meter-renderer.js'), 'utf8');
  for (const id of [
    'settings-card-new-chat-model',
    'set-new-chat-policy-preset',
    'set-new-chat-policy-inherit',
    'set-new-chat-default-model',
    'btn-new-chat-model-use-current'
  ]) {
    assert.ok(desktopHtml.includes(id), `suite-settings.html 缺少控件 ${id}`);
    assert.ok(builtRenderer.includes(id), `meter-renderer.js 缺少控件 ${id}`);
  }

  const mobileHtml = buildMobileAppHtml({ token: 'tok-ui-check' });
  for (const id of [
    'rset-card-new-chat-model',
    'data-rset-new-chat-policy="preset"',
    'data-rset-new-chat-policy="inherit"',
    'rset-new-chat-default-model',
    'rset-new-chat-model-use-current'
  ]) {
    assert.ok(mobileHtml.includes(id), `buildMobileAppHtml 缺少远程设置控件 ${id}`);
  }
});

test('remote UI: 模型切换弹窗支持一键切到默认模型、已用默认置灰与未配置跳转设置', async () => {
  const mobileHtml = buildMobileAppHtml({ token: 'tok-default-switch' });
  assert.ok(mobileHtml.includes('.sheet-speed-btn.is-secondary'), '应注入次级操作按钮样式 .sheet-speed-btn.is-secondary');
  assert.ok(mobileHtml.includes('id="sheet-default-model-btn"'), '应渲染专用默认模型切换按钮 #sheet-default-model-btn');

  const bootSrc = fs.readFileSync(path.join(ROOT, 'src/remote/ui/scripts/01-bootstrap-push-prefs.js'), 'utf8');
  const drawerSrc = fs.readFileSync(path.join(ROOT, 'src/remote/ui/scripts/05-drawer-conversations.js'), 'utf8');

  const cfgStart = bootSrc.indexOf('function configureSheetChrome(cfg)');
  const cfgEnd = bootSrc.indexOf('function renderModeSwitcherSheet()', cfgStart);
  assert.ok(cfgStart > 0 && cfgEnd > cfgStart, '未找到 configureSheetChrome / closeSheet 片段');

  const mdlStart = drawerSrc.indexOf('const EFFORT_META = {');
  const mdlEnd = drawerSrc.indexOf('const PERM_ICONS = {', mdlStart);
  assert.ok(mdlStart > 0 && mdlEnd > mdlStart, '未找到模型选择器逻辑片段');
  const mdlSlice = drawerSrc.slice(mdlStart, mdlEnd);

  const makeEl = (id = '') => {
    const attrs = new Map();
    const cls = new Set();
    return {
      id,
      hidden: false,
      disabled: false,
      title: '',
      innerHTML: '',
      textContent: '',
      onclick: null,
      dataset: {},
      classList: {
        add(k) { cls.add(k); },
        remove(k) { cls.delete(k); },
        toggle(k, f) { if (f === undefined) { if (cls.has(k)) cls.delete(k); else cls.add(k); } else if (f) cls.add(k); else cls.delete(k); },
        contains(k) { return cls.has(k); }
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      contains() { return false; },
      querySelector() { return sheetCardEl; },
      querySelectorAll() { return []; },
      scrollIntoViewCalled: 0,
      scrollIntoView() { this.scrollIntoViewCalled += 1; }
    };
  };

  const sheetCardEl = makeEl('sheet-card');
  const els = new Map([
    ['sheet-backdrop', makeEl('sheet-backdrop')],
    ['sheet-back-btn', makeEl('sheet-back-btn')],
    ['sheet-title-text', makeEl('sheet-title-text')],
    ['sheet-sub-text', makeEl('sheet-sub-text')],
    ['sheet-action-btn', makeEl('sheet-action-btn')],
    ['sheet-default-model-btn', makeEl('sheet-default-model-btn')],
    ['sheet-list', makeEl('sheet-list')],
    ['model-inline-label', makeEl('model-inline-label')],
    ['rset-card-new-chat-model', makeEl('rset-card-new-chat-model')]
  ]);

  const apiCalls = [];
  const settingsCalls = [];
  const toasts = [];
  let serverUiPrefs = { newChatModelPolicy: 'preset', newChatDefaultModel: null };
  let remoteSettingsServerData = null;

  const baseSnap = {
    sessionId: 'conv-demo-1',
    activeConversationId: 'conv-demo-1',
    model: 'Claude Opus 5.5 (Medium)',
    selectedModelId: 'claude-opus-5-5-medium',
    modelOptions: [
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: true },
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: false },
      { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', selected: false }
    ],
    orchestratorConfig: {
      active: false,
      canSelectPlanner: true,
      orchestratorModelId: 'gemini-pro-orchestrator-neon',
      planners: [
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: false },
        { label: 'Gemini 4 Neon (Low)', modelId: 'gemini-4-neon-low', value: 1531, selected: false }
      ]
    }
  };

  const ctx = vm.createContext({
    Date,
    Number,
    String,
    Boolean,
    Array,
    Map,
    Set,
    Math,
    setTimeout,
    clearTimeout,
    document: { activeElement: null },
    location: { origin: 'http://127.0.0.1:18800' },
    apiBase: '',
    activeSheetKind: '',
    activeSheetState: null,
    selectedConversationId: 'conv-demo-1',
    recentModelSwitchLock: null,
    clientSyncEpoch: 1,
    minAcceptableReqStartEpoch: 1,
    latestSnap: JSON.parse(JSON.stringify(baseSnap)),
    remoteSettingsServerData: null,
    getCurrentServerUiPrefs: () => serverUiPrefs,
    $: (id) => els.get(id) || null,
    esc: (s) => String(s ?? ''),
    isDesktopLayout: () => false,
    handleSheetListClick: () => {},
    resetModalSheetShift: () => {},
    syncViewportHeight: () => {},
    invalidateInflightSnapshotPolls: () => {},
    renderSnapshot: (snap) => { ctx.latestSnap = snap; },
    showToast: (msg) => { toasts.push(String(msg)); },
    humanizeRemoteError: (_m, fb) => fb,
    openRemoteSettingsModal: (tab) => { settingsCalls.push(tab); },
    apiAction: async (body) => {
      apiCalls.push(body);
      return {
        ok: true,
        actionResult: {
          model: body.label,
          selectedModelId: body.modelId,
          plannerModelId: body.plannerModelId || '',
          plannerValue: body.plannerValue || 0
        }
      };
    }
  });

  vm.runInContext(
    bootSrc.slice(cfgStart, cfgEnd) + '\n' + mdlSlice +
    '\nglobalThis.__openModelPicker = openModelPicker;\nglobalThis.__closeSheet = closeSheet;\nglobalThis.__configureSheetChrome = configureSheetChrome;',
    ctx
  );

  // 1. 已配置普通默认模型且当前非默认 → 显示「切到默认」，点击关闭弹窗并调用 select-model
  serverUiPrefs = {
    newChatModelPolicy: 'preset',
    newChatDefaultModel: { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false }
  };
  ctx.__openModelPicker();
  const actBtn = els.get('sheet-default-model-btn');
  const speedBtn = els.get('sheet-action-btn');
  const subEl = els.get('sheet-sub-text');
  assert.equal(els.get('sheet-backdrop').hidden, false);
  assert.equal(speedBtn.hidden, true, '模型弹窗不得展示测速按钮 #sheet-action-btn');
  assert.equal(subEl.hidden, false);
  assert.equal(subEl.textContent, '默认：Gemini 4 Neon (High)');
  assert.equal(actBtn.hidden, false);
  assert.equal(actBtn.disabled, false);
  assert.equal(actBtn.innerHTML, '切到默认');
  assert.equal(actBtn.classList.contains('is-secondary'), false);
  await actBtn.onclick({ stopPropagation() {} });
  assert.equal(els.get('sheet-backdrop').hidden, true);
  assert.equal(apiCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(apiCalls[0])), {
    action: 'select-model',
    label: 'Gemini 4 Neon (High)',
    modelId: 'gemini-4-neon-high'
  });

  // 2. 已配置 3 级 Orchestrator 默认模型且当前为普通模型 → 显示「切到默认」，进入子页仍保留按钮，点击直达
  apiCalls.length = 0;
  ctx.latestSnap = JSON.parse(JSON.stringify(baseSnap));
  serverUiPrefs = {
    newChatModelPolicy: 'preset',
    newChatDefaultModel: {
      label: 'Orchestrator · Neon (High)',
      modelId: 'gemini-pro-orchestrator-neon',
      orchestrator: true,
      plannerModelId: 'gemini-4-neon-high',
      plannerLabel: 'Gemini 4 Neon (High)',
      plannerValue: 1532
    }
  };
  ctx.__openModelPicker();
  assert.equal(subEl.textContent, '默认：Orchestrator · Neon (High)');
  assert.equal(actBtn.innerHTML, '切到默认');
  assert.equal(actBtn.disabled, false);
  // 进入 Orchestrator 子模型页时仍保留「切到默认」按钮
  await els.get('sheet-list').onclick({
    target: {
      closest(sel) {
        if (sel === '[data-group-idx]') {
          return { getAttribute: (k) => (k === 'data-group-idx' ? '2' : null), dataset: { groupIdx: '2' }, classList: { add() {} } };
        }
        return null;
      }
    }
  });
  assert.equal(actBtn.hidden, false);
  assert.equal(actBtn.innerHTML, '切到默认');
  await actBtn.onclick({ stopPropagation() {} });
  assert.equal(els.get('sheet-backdrop').hidden, true);
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].action, 'select-model');
  assert.equal(apiCalls[0].orchestrator, true);
  assert.equal(apiCalls[0].plannerModelId, 'gemini-4-neon-high');
  assert.equal(apiCalls[0].plannerValue, 1532);

  // 3. 当前已是默认模型（Orchestrator 与普通两种情况）→ 置灰显示「已用默认」
  ctx.latestSnap = {
    ...JSON.parse(JSON.stringify(baseSnap)),
    model: 'Orchestrator · Neon (High)',
    selectedModelId: 'gemini-pro-orchestrator-neon',
    modelOptions: baseSnap.modelOptions.map((m) => ({ ...m, selected: false })),
    orchestratorConfig: {
      ...baseSnap.orchestratorConfig,
      active: true,
      pickedModelId: 'gemini-4-neon-high',
      pickedValue: 1532,
      planners: baseSnap.orchestratorConfig.planners.map((p) => ({
        ...p,
        selected: p.modelId === 'gemini-4-neon-high'
      }))
    }
  };
  ctx.__openModelPicker();
  assert.equal(actBtn.hidden, false);
  assert.equal(actBtn.disabled, true);
  assert.equal(actBtn.innerHTML, '已用默认');
  assert.equal(actBtn.onclick, null);

  ctx.latestSnap = {
    ...JSON.parse(JSON.stringify(baseSnap)),
    model: 'Gemini 4 Neon (High)',
    selectedModelId: 'gemini-4-neon-high',
    modelOptions: baseSnap.modelOptions.map((m) => ({ ...m, selected: m.modelId === 'gemini-4-neon-high' }))
  };
  serverUiPrefs = {
    newChatModelPolicy: 'preset',
    newChatDefaultModel: { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false }
  };
  ctx.__openModelPicker();
  assert.equal(actBtn.disabled, true);
  assert.equal(actBtn.innerHTML, '已用默认');

  // 4. 未配置默认模型（含服务端显式 null 覆盖 latestSnap 旧值）→ 次级按钮「设默认模型」，点击跳去设置桌面页
  ctx.latestSnap = {
    ...JSON.parse(JSON.stringify(baseSnap)),
    newChatDefaultModel: { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false }
  };
  serverUiPrefs = { newChatModelPolicy: 'preset', newChatDefaultModel: null };
  ctx.__openModelPicker();
  assert.equal(subEl.hidden, true);
  assert.equal(actBtn.hidden, false);
  assert.equal(actBtn.disabled, false);
  assert.equal(actBtn.innerHTML, '设默认模型');
  assert.equal(actBtn.classList.contains('is-secondary'), true);
  actBtn.onclick({ stopPropagation() {} });
  assert.equal(els.get('sheet-backdrop').hidden, true);
  assert.deepEqual(settingsCalls, ['desktop']);
  assert.equal(els.get('rset-card-new-chat-model').scrollIntoViewCalled, 1);

  // 5. closeSheet() 与测速旧配置兼容性清理校验
  ctx.__configureSheetChrome({ kind: 'mode', title: '连接模式', showSpeed: true, speedHtml: '⚡ 测速', onSpeedClick: () => {} });
  assert.equal(speedBtn.hidden, false);
  assert.equal(speedBtn.innerHTML, '⚡ 测速');
  assert.equal(actBtn.hidden, true);
  assert.equal(actBtn.classList.contains('is-secondary'), false);
  ctx.__closeSheet();
  assert.equal(speedBtn.hidden, true);
  assert.equal(actBtn.hidden, true);
  assert.equal(actBtn.disabled, false);
  assert.equal(actBtn.classList.contains('is-secondary'), false);
  assert.equal(actBtn.title, '');
  assert.equal(actBtn.getAttribute('aria-label'), null);
  assert.equal(actBtn.onclick, null);
});

test('ag-enhancer-overlay: 模型选择器 DOM 暂时卸载时只读缓存兜底模型列表与权限态，写入路径禁用缓存', async () => {
  const { ctxObj } = createSampleModelCtx();
  let mountedCtx = ctxObj;
  let currentModelText = 'Claude Opus 5.5 (Medium)';
  const helpers = loadEnhancerModelHelpers({
    getModelSelectorContext: () => mountedCtx,
    detectCurrentModelText: () => currentModelText
  });

  // 1) 初始桌面 DOM 在场：填充只读缓存
  const liveSnap = helpers.buildModelSelectionSnapshot(mountedCtx);
  assert.equal(liveSnap.modelOptions.length, 6);
  assert.equal(liveSnap.orchestratorConfig?.enabled, true);

  // 2) 模拟桌面端切到非对话页，model-selector-trigger 暂时不在 DOM
  mountedCtx = null;
  currentModelText = 'Gemini 4 Neon (High)';
  const cachedSnap = helpers.buildModelSelectionSnapshot(null);
  assert.equal(cachedSnap.modelOptions.length, 6, 'DOM 卸载瞬间仍应返回缓存的完整 modelOptions');
  assert.equal(cachedSnap.orchestratorConfig?.enabled, true, 'DOM 卸载瞬间仍应保留缓存的 orchestratorConfig');
  assert.equal(
    cachedSnap.modelOptions.find((o) => o.modelId === 'gemini-4-neon-high')?.selected,
    true,
    '缓存兜底时应按 detectCurrentModelText 高亮当前模型'
  );

  const meta = helpers.getModelSelectionMeta();
  assert.equal(meta.current, null);
  assert.equal(meta.modelOptions.length, 6, 'getModelSelectionMeta 在无 DOM 时仍应返回缓存选项');

  const isoSnap = helpers.resolveConversationModelSnapshot('conv-iso-cache', null, {
    isolatedTrajectoryModel: 'Claude Sonnet 5.5 (High)',
    isolatedTrajectoryModelId: 'claude-sonnet-5-5-high'
  });
  assert.equal(isoSnap.model, 'Claude Sonnet 5.5 (High)');
  assert.equal(isoSnap.modelOptions.length, 6);

  // 3) 写入路径必须禁用缓存：DOM 缺失或 modelOptions 为空时拒绝执行切换
  const writeWhenMissing = await helpers.runSelectModelAction({ label: 'Gemini 4 Neon (High)' });
  assert.equal(writeWhenMissing.ok, false);
  assert.match(writeWhenMissing.error, /未找到桌面端模型选择器/);

  mountedCtx = { ...ctxObj, modelOptions: [], userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } } };
  const writeWhenEmpty = await helpers.runSelectModelAction({ label: 'Gemini 4 Neon (High)' });
  assert.equal(writeWhenEmpty.ok, false);
  assert.match(writeWhenEmpty.error, /模型列表为空/);

  // 4) 权限按钮 DOM 缓存边界：仅当 permBtn 为 null 时回退缓存，DOM 恢复后即刷新
  const src = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  const permFnStart = src.indexOf('function resolvePermissionStateFromDom(permBtn)');
  const permFnEnd = src.indexOf('function readDesktopAppNavigationState()', permFnStart);
  const snapPermIdx = src.indexOf("const permBtn = document.querySelector('[data-testid=\"permissions-selector-trigger\"]');", permFnEnd);
  const snapPermEnd = src.indexOf('const pendingApprovals =', snapPermIdx);
  assert.ok(permFnStart > 0 && permFnEnd > permFnStart && snapPermIdx > permFnEnd && snapPermEnd > snapPermIdx);

  let fakePermBtn = { textContent: '自动', getAttribute: () => '', querySelector: () => null };
  const permCtx = vm.createContext({
    Date,
    String,
    document: { querySelector: (sel) => (sel === '[data-testid="permissions-selector-trigger"]' ? fakePermBtn : null) }
  });
  vm.runInContext([
    'const PERMISSION_DEFAULT_LABELS = { turbo: "无限", auto: "自动", default: "默认", request_review: "请求审核" };',
    'let lastKnownPermissionState = null;',
    src.slice(permFnStart, permFnEnd),
    'function samplePermSnapshot() {',
    src.slice(snapPermIdx, snapPermEnd),
    '  return { permissionKey, permissionLabel };',
    '}',
    'globalThis.__samplePermSnapshot = samplePermSnapshot;'
  ].join('\n'), permCtx);

  const readPerm = () => JSON.parse(JSON.stringify(permCtx.__samplePermSnapshot()));
  assert.deepEqual(readPerm(), { permissionKey: 'auto', permissionLabel: '自动' });
  fakePermBtn = null;
  assert.deepEqual(readPerm(), { permissionKey: 'auto', permissionLabel: '自动' });
  fakePermBtn = { textContent: '请求审核', getAttribute: () => '', querySelector: () => null };
  assert.deepEqual(readPerm(), { permissionKey: 'request_review', permissionLabel: '请求审核' });
});

test('remote UI: renderSnapshot 遇到瞬时空 modelOptions 或 unknown 权限时保留上一帧可用列表并同步选中态', () => {
  const html = buildMobileAppHtml({ version: 'test' });
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const byId = {};
  const toasts = [];
  const makeEl = (id = '') => {
    const attrs = {};
    const cls = new Set();
    return {
      id,
      hidden: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      value: '',
      title: '',
      dataset: {},
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      classList: {
        add(c) { cls.add(c); },
        remove(c) { cls.delete(c); },
        toggle(c, f) { if (f === undefined) { if (cls.has(c)) cls.delete(c); else cls.add(c); } else if (f) cls.add(c); else cls.delete(c); },
        contains(c) { return cls.has(c); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] ?? null; },
      removeAttribute(k) { delete attrs[k]; },
      contains() { return false; },
      closest() { return null; },
      appendChild() {},
      insertBefore() {},
      remove() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
      scrollIntoView() {}
    };
  };
  const timers = new Set();
  const lsStore = new Map();
  const ssStore = new Map();
  const sandbox = {
    console, URL, URLSearchParams, Math, Date, JSON, Promise, Set, Map, RegExp, Array, Object, Number, String, Boolean,
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5, serviceWorker: null },
    location: { origin: 'http://127.0.0.1:18765', href: 'http://127.0.0.1:18765/?t=tok', search: '?t=tok', pathname: '/', hash: '', protocol: 'http:', reload() {} },
    history: { replaceState() {} },
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => { lsStore.set(String(k), String(v)); },
      removeItem: (k) => { lsStore.delete(String(k)); }
    },
    sessionStorage: {
      getItem: (k) => (ssStore.has(k) ? ssStore.get(k) : null),
      setItem: (k, v) => { ssStore.set(String(k), String(v)); },
      removeItem: (k) => { ssStore.delete(String(k)); }
    },
    document: {
      documentElement: makeEl('html'),
      body: makeEl('body'),
      activeElement: null,
      getElementById: (id) => (byId[id] || (byId[id] = makeEl(id))),
      querySelector: () => makeEl('__q'),
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {}
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: null,
    setTimeout: (fn, ms) => { const t = setTimeout(fn, Math.min(Number(ms) || 0, 20)); if (t.unref) t.unref(); timers.add(t); return t; },
    clearTimeout: (t) => clearTimeout(t),
    setInterval: (fn, ms) => { const t = setInterval(fn, Math.max(Number(ms) || 50, 50)); if (t.unref) t.unref(); timers.add(t); return t; },
    clearInterval: (t) => clearInterval(t),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, entries: [], items: [] }) })
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};

  try {
    const tailIdx = mainScript.lastIndexOf('})();');
    const hookedScript = mainScript.slice(0, tailIdx) +
      '\nconst __origShowToast = showToast;\n' +
      'showToast = (m) => { globalThis.__capturedToasts.push(String(m)); return __origShowToast(m); };\n' +
      'globalThis.__testModelCache = { renderSnapshot, openModelPicker, getLatestSnap: () => latestSnap };\n' +
      mainScript.slice(tailIdx);
    sandbox.__capturedToasts = toasts;
    vm.runInNewContext(hookedScript, sandbox);

    const api = sandbox.__testModelCache;
    api.renderSnapshot({
      ok: true,
      sessionId: 'conv-1',
      activeConversationId: 'conv-1',
      title: 'sample-1',
      model: 'Claude Opus 5.5 (Medium)',
      selectedModelId: 'claude-opus-5-5-medium',
      modelOptions: [
        { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: true },
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: false },
        { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', selected: false }
      ],
      orchestratorConfig: {
        enabled: true,
        canSelectPlanner: true,
        active: false,
        pickedValue: 0,
        pickedModelId: 'gemini-4-neon-high',
        pickedLabel: 'Gemini 4 Neon (High)',
        planners: [{ label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532 }]
      },
      permissionKey: 'auto',
      permissionLabel: '自动',
      messages: [],
      projects: [],
      conversations: []
    });

    // 瞬时异常帧：modelOptions=[] 且 permissionKey='unknown'
    api.renderSnapshot({
      ok: true,
      sessionId: 'conv-1',
      activeConversationId: 'conv-1',
      title: 'sample-1',
      model: 'Gemini 4 Neon (High)',
      selectedModelId: 'gemini-4-neon-high',
      modelOptions: [],
      permissionKey: 'unknown',
      permissionLabel: '未知',
      messages: [],
      projects: [],
      conversations: []
    });

    const cur = api.getLatestSnap();
    assert.equal(cur.modelOptions.length, 3, '瞬时空列表不得冲掉已有 modelOptions');
    assert.equal(cur.modelOptions.find((m) => m.modelId === 'gemini-4-neon-high')?.selected, true, '保留列表时应按新快照同步 selected');
    assert.equal(cur.modelOptions.find((m) => m.modelId === 'claude-opus-5-5-medium')?.selected, false);
    assert.equal(cur.permissionKey, 'auto', '瞬时 unknown 权限不得冲掉上一帧有效权限');
    assert.equal(cur.permissionLabel, '自动');

    toasts.length = 0;
    api.openModelPicker();
    assert.equal(toasts.includes('未检测到可用模型列表'), false, '保留列表后点开模型选择器不应提示空列表');
    assert.equal(byId['sheet-backdrop'].hidden, false);
  } finally {
    for (const t of timers) clearTimeout(t);
    for (const t of timers) clearInterval(t);
  }
});

test('ag-enhancer-overlay: 桌面冷启动或热重载停留在归档对话（无 modelCtx 历史缓存）时，从 Redux userStatus 兜底模型列表且写路径仍拦截', async () => {
  const { options } = createSampleModelCtx();
  const reduxState = {
    modelSelection: {
      byConversation: {
        'conv-cold-iso': { model: 1412 }
      }
    },
    userStatus: {
      cascadeModelConfigData: {
        clientModelConfigs: options.map((o) => ({
          label: o.label,
          modelId: o.modelId,
          value: o.value,
          modelOrAlias: { model: o.modelAlias }
        })),
        groupedModels: {}
      }
    }
  };
  const fakeRoot = {
    __reactContainer$cold: {
      memoizedProps: {
        value: { store: { getState: () => reduxState } }
      },
      child: null,
      sibling: null
    }
  };
  const helpers = loadEnhancerModelHelpers({
    document: {
      getElementById: (id) => (id === 'root' ? fakeRoot : null),
      querySelector: () => null,
      body: { firstElementChild: fakeRoot }
    },
    getModelSelectorContext: () => null,
    detectCurrentModelText: () => 'Gemini 4 Neon (High)'
  });

  const snap = helpers.buildModelSelectionSnapshot(null);
  assert.equal(snap.modelOptions.length, 6, '无历史缓存时应直接从 Redux userStatus.cascadeModelConfigData 兜底模型列表');
  assert.equal(snap.modelOptions.find((o) => o.modelId === 'gemini-4-neon-high')?.selected, true);

  const isoSnap = helpers.resolveConversationModelSnapshot('conv-cold-iso', null);
  assert.equal(isoSnap.source, 'redux-conversation');
  assert.equal(isoSnap.model, 'Claude Sonnet 5.5 (High)');
  assert.equal(isoSnap.modelOptions.length, 6);

  const meta = helpers.getModelSelectionMeta();
  assert.equal(meta.modelOptions.length, 6);

  const writeRes = await helpers.runSelectModelAction({ label: 'Gemini 4 Neon (High)' });
  assert.equal(writeRes.ok, false);
  assert.match(writeRes.error, /未找到桌面端模型选择器/);
});

test('ag-enhancer-overlay: applyModelSpecToDesktopContext 在上下文存在、实时列表为空且历史缓存非空时禁止执行写入', async () => {
  const { ctxObj } = createSampleModelCtx();
  let setSelectedCalls = 0;
  let orchSelectCalls = 0;
  const liveCtx = {
    ...ctxObj,
    setSelectedModel() { setSelectedCalls += 1; },
    orchestratorPick: { model: 0, select() { orchSelectCalls += 1; } }
  };
  const helpers = loadEnhancerModelHelpers({
    getModelSelectorContext: () => liveCtx
  });

  // 先在实时列表存在时填充 lastKnownModelPoolCache
  const warmed = helpers.buildModelSelectionSnapshot(liveCtx);
  assert.equal(warmed.modelOptions.length, 6);

  // 上下文仍存在，但实时 modelOptions 与 clientModelConfigs 均为空
  const emptyLiveCtx = {
    ...liveCtx,
    modelOptions: [],
    orchestratorPlanners: [],
    userStatus: { cascadeModelConfigData: { clientModelConfigs: [] } }
  };
  const normalRes = await helpers.applyModelSpecToDesktopContext(emptyLiveCtx, {
    label: 'Gemini 4 Neon (High)',
    modelId: 'gemini-4-neon-high',
    orchestrator: false
  });
  assert.equal(normalRes.ok, false);
  assert.match(normalRes.error, /模型列表为空/);

  const orchRes = await helpers.applyModelSpecToDesktopContext(emptyLiveCtx, {
    label: 'Orchestrator · Neon (High)',
    modelId: 'gemini-pro-orchestrator-neon',
    orchestrator: true,
    plannerModelId: 'gemini-4-neon-high',
    plannerLabel: 'Gemini 4 Neon (High)',
    plannerValue: 1532
  });
  assert.equal(orchRes.ok, false);
  assert.match(orchRes.error, /模型列表为空/);

  assert.equal(setSelectedCalls, 0, '实时列表为空时不得调用 setSelectedModel 写入');
  assert.equal(orchSelectCalls, 0, '实时列表为空时不得调用 orchestratorPick.select 写入');
});

test('remote UI: renderSnapshot 跨会话切换且新帧列表为空、orchestratorConfig 缺失时仅复用目录并重建选中态（普通模型与 Orchestrator）', () => {
  const html = buildMobileAppHtml({ version: 'test' });
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const byId = {};
  const makeEl = (id = '') => {
    const attrs = {};
    const cls = new Set();
    return {
      id,
      hidden: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      value: '',
      title: '',
      dataset: {},
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      classList: {
        add(c) { cls.add(c); },
        remove(c) { cls.delete(c); },
        toggle(c, f) { if (f === undefined) { if (cls.has(c)) cls.delete(c); else cls.add(c); } else if (f) cls.add(c); else cls.delete(c); },
        contains(c) { return cls.has(c); }
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return attrs[k] ?? null; },
      removeAttribute(k) { delete attrs[k]; },
      contains() { return false; },
      closest() { return null; },
      appendChild() {},
      insertBefore() {},
      remove() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      addEventListener() {},
      removeEventListener() {},
      scrollIntoView() {}
    };
  };
  const timers = new Set();
  const lsStore = new Map();
  const ssStore = new Map();
  const sandbox = {
    console, URL, URLSearchParams, Math, Date, JSON, Promise, Set, Map, RegExp, Array, Object, Number, String, Boolean,
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5, serviceWorker: null },
    location: { origin: 'http://127.0.0.1:18765', href: 'http://127.0.0.1:18765/?t=tok', search: '?t=tok', pathname: '/', hash: '', protocol: 'http:', reload() {} },
    history: { replaceState() {} },
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => { lsStore.set(String(k), String(v)); },
      removeItem: (k) => { lsStore.delete(String(k)); }
    },
    sessionStorage: {
      getItem: (k) => (ssStore.has(k) ? ssStore.get(k) : null),
      setItem: (k, v) => { ssStore.set(String(k), String(v)); },
      removeItem: (k) => { ssStore.delete(String(k)); }
    },
    document: {
      documentElement: makeEl('html'),
      body: makeEl('body'),
      activeElement: null,
      getElementById: (id) => (byId[id] || (byId[id] = makeEl(id))),
      querySelector: () => makeEl('__q'),
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {}
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: null,
    setTimeout: (fn, ms) => { const t = setTimeout(fn, Math.min(Number(ms) || 0, 20)); if (t.unref) t.unref(); timers.add(t); return t; },
    clearTimeout: (t) => clearTimeout(t),
    setInterval: (fn, ms) => { const t = setInterval(fn, Math.max(Number(ms) || 50, 50)); if (t.unref) t.unref(); timers.add(t); return t; },
    clearInterval: (t) => clearInterval(t),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, entries: [], items: [] }) })
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};

  try {
    const tailIdx = mainScript.lastIndexOf('})();');
    const hookedScript = mainScript.slice(0, tailIdx) +
      '\nglobalThis.__testCrossOrch = { renderSnapshot, getLatestSnap: () => latestSnap };\n' +
      mainScript.slice(tailIdx);
    vm.runInNewContext(hookedScript, sandbox);

    const api = sandbox.__testCrossOrch;
    const baseOpts = [
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: false },
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: false },
      { label: 'Orchestrator (Neon)', modelId: 'gemini-pro-orchestrator-neon', selected: true }
    ];
    const basePlanners = [
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: false },
      { label: 'Gemini 4 Neon (Extra High)', modelId: 'gemini-4-neon-xhigh', value: 1533, selected: true },
      { label: 'Gemini 4 Carbon (High)', modelId: 'gemini-4-carbon-high', value: 1522, selected: false }
    ];

    // 会话 1：Orchestrator · Neon (Extra High)
    api.renderSnapshot({
      ok: true,
      sessionId: 'conv-1',
      activeConversationId: 'conv-1',
      title: 'sample-1',
      model: 'Orchestrator · Neon (Extra High)',
      selectedModelId: 'gemini-pro-orchestrator-neon',
      modelOptions: baseOpts,
      orchestratorConfig: {
        enabled: true,
        canSelectPlanner: true,
        active: true,
        pickedValue: 1533,
        pickedModelId: 'gemini-4-neon-xhigh',
        pickedLabel: 'Gemini 4 Neon (Extra High)',
        defaultModelId: 'gemini-4-neon-high',
        orchestratorModelId: 'gemini-pro-orchestrator-neon',
        orchestratorLabel: 'Orchestrator',
        planners: basePlanners
      },
      permissionKey: 'auto',
      permissionLabel: '自动',
      messages: [],
      projects: [],
      conversations: []
    });

    // 1) 切到会话 2（普通模型），新帧空 modelOptions 且缺失 orchestratorConfig：必须清空旧 Orchestrator picked* 与 planners[].selected
    api.renderSnapshot({
      ok: true,
      sessionId: 'conv-2',
      activeConversationId: 'conv-2',
      title: 'sample-2',
      model: 'Claude Opus 5.5 (Medium)',
      selectedModelId: 'claude-opus-5-5-medium',
      modelOptions: [],
      messages: [],
      projects: [],
      conversations: []
    });
    const snap2 = api.getLatestSnap();
    assert.equal(snap2.modelOptions.find((m) => m.modelId === 'claude-opus-5-5-medium')?.selected, true);
    assert.equal(snap2.orchestratorConfig.active, false);
    assert.equal(snap2.orchestratorConfig.pickedValue, 0);
    assert.equal(snap2.orchestratorConfig.pickedModelId, '');
    assert.equal(snap2.orchestratorConfig.pickedLabel, '');
    assert.equal(snap2.orchestratorConfig.planners.every((p) => p.selected === false), true, '切到普通模型会话时所有 planner.selected 必须清空');

    // 2) 切到会话 3（Orchestrator · Carbon (High)），新帧空 modelOptions 且缺失 orchestratorConfig：应仅依据新会话 model 重建 Carbon 选中态
    api.renderSnapshot({
      ok: true,
      sessionId: 'conv-3',
      activeConversationId: 'conv-3',
      title: 'sample-3',
      model: 'Orchestrator · Carbon (High)',
      selectedModelId: 'gemini-pro-orchestrator-carbon',
      modelOptions: [],
      messages: [],
      projects: [],
      conversations: []
    });
    const snap3 = api.getLatestSnap();
    assert.equal(snap3.orchestratorConfig.active, true);
    assert.equal(snap3.orchestratorConfig.pickedModelId, 'gemini-4-carbon-high');
    assert.equal(snap3.orchestratorConfig.pickedValue, 1522);
    assert.equal(snap3.orchestratorConfig.planners.find((p) => p.modelId === 'gemini-4-carbon-high')?.selected, true);
    assert.equal(snap3.orchestratorConfig.planners.find((p) => p.modelId === 'gemini-4-neon-xhigh')?.selected, false);

    // 3) 切到会话 4（仅通用名 "Orchestrator"，缺少 planner 依据）：不得继承旧选中 planner
    api.renderSnapshot({
      ok: true,
      sessionId: 'conv-4',
      activeConversationId: 'conv-4',
      title: 'sample-4',
      model: 'Orchestrator',
      selectedModelId: 'gemini-pro-orchestrator',
      modelOptions: [],
      messages: [],
      projects: [],
      conversations: []
    });
    const snap4 = api.getLatestSnap();
    assert.equal(snap4.orchestratorConfig.active, true);
    assert.equal(snap4.orchestratorConfig.pickedValue, 0);
    assert.equal(snap4.orchestratorConfig.pickedModelId, '');
    assert.equal(snap4.orchestratorConfig.planners.every((p) => p.selected === false), true, '缺少依据时不得复用旧会话 planner.selected');
  } finally {
    for (const t of timers) clearTimeout(t);
    for (const t of timers) clearInterval(t);
  }
});

test('remote http-server: 未发送草稿所选模型与暂存附件跨服务重启/新运行时完整保留，发送晋升/切会话/换 Token 立即失效', async () => {
  const { createRemoteServerRuntime } = require('../src/remote/server');
  const { createConfigSecurityDomain } = require('../src/remote/server/config-security');
  clearRemoteClientSessionsForTests();
  const tmpDir = makeTempDir('ag-draft-persist-');
  const token1 = 'tok-draft-persist-1-abcdef123456';
  const token2 = 'tok-draft-persist-2-zyxwvu654321';
  const clientId = 'cli-draft-persist-1';
  const performCalls = [];
  let srv1 = null;
  let srv2 = null;
  let srv3 = null;

  const makeDesktopSnap = () => ({
    ok: true,
    sessionId: 'conv-desktop-1',
    activeConversationId: 'conv-desktop-1',
    title: 'Desktop Chat 1',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    model: 'Claude Opus 5.5 (Medium)',
    selectedModelId: 'claude-opus-5-5-medium',
    modelOptions: [
      { label: 'Orchestrator', modelId: 'gemini-pro-orchestrator', selected: false },
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: false },
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: true }
    ],
    orchestratorConfig: {
      enabled: true,
      canSelectPlanner: true,
      active: false,
      orchestratorModelId: 'gemini-pro-orchestrator',
      orchestratorLabel: 'Orchestrator',
      pickedValue: 1532,
      pickedModelId: 'gemini-4-neon-high',
      pickedLabel: 'Gemini 4 Neon (High)',
      defaultModelId: 'gemini-4-neon-high',
      planners: [
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: true },
        { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533, selected: false }
      ]
    },
    defaultModelSnapshot: {
      model: 'Gemini 4 Neon (High)',
      selectedModelId: 'gemini-4-neon-high',
      orchestrator: false
    },
    projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a' }],
    conversations: [{ id: 'conv-desktop-1', title: 'Desktop Chat 1', projectId: 'proj-a', active: true, status: 'idle', updatedAt: Date.now() }],
    messages: []
  });

  const startServerWithFreshRuntime = async (activeToken, presetDefaultModel = null) => {
    const rt = createRemoteServerRuntime();
    const handler = rt.createRemoteHttpHandler(
      { token: activeToken, configDir: tmpDir },
      {
        configDir: tmpDir,
        stateDir: tmpDir,
        getRemoteSettings: () => ({
          uiPreferences: {
            newChatModelPolicy: 'preset',
            newChatDefaultModel: presetDefaultModel
          }
        }),
        fetchSnapshot: async () => makeDesktopSnap(),
        performAction: async (payload) => {
          performCalls.push(payload);
          if (payload.action === 'send' && payload.draftNewIsolated) {
            return {
              ok: true,
              actionResult: { ok: true, createdConversationId: 'conv-created-after-restart' },
              snapshot: {
                ...makeDesktopSnap(),
                sessionId: 'conv-created-after-restart',
                activeConversationId: 'conv-created-after-restart'
              }
            };
          }
          return { ok: true, actionResult: { ok: true }, snapshot: makeDesktopSnap() };
        }
      }
    );
    const srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    return { srv, port: srv.address().port };
  };

  try {
    // 1) 实例 1：新建 __new__ 草稿，切换 Orchestrator · Neon (XHigh) 并暂存 1 个附件
    const inst1 = await startServerWithFreshRuntime(token1, { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false });
    srv1 = inst1.srv;
    const h1 = { 'X-AG-Remote-Token': token1, Origin: `http://127.0.0.1:${inst1.port}`, 'X-AG-Client-Id': clientId };

    await requestJson(inst1.port, '/api/action', {
      method: 'POST',
      headers: h1,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', projectName: 'proj-a', clientNavSeq: 1 }
    });
    const selOrch = await requestJson(inst1.port, '/api/action', {
      method: 'POST',
      headers: h1,
      body: {
        action: 'select-model',
        conversationId: '__new__',
        label: 'Orchestrator · Neon (XHigh)',
        modelId: 'gemini-pro-orchestrator',
        orchestrator: true,
        plannerModelId: 'gemini-4-neon-xhigh',
        plannerLabel: 'Gemini 4 Neon (XHigh)',
        plannerValue: 1533,
        effortKey: 'xhigh'
      }
    });
    assert.equal(selOrch.status, 200);
    assert.equal(selOrch.json?.snapshot?.model, 'Orchestrator · Neon (XHigh)');

    const upRes = await requestJson(inst1.port, '/api/action', {
      method: 'POST',
      headers: h1,
      body: {
        action: 'upload-image',
        conversationId: '__new__',
        name: 'sample.png',
        mimeType: 'image/png',
        base64: Buffer.from('fake-png-data').toString('base64')
      }
    });
    assert.equal(upRes.status, 200);
    assert.equal(upRes.json?.actionResult?.pendingCount, 1);

    // 校验落盘文件：不含明文 Token，POSIX 下权限为 0600
    const draftFile = path.join(tmpDir, 'remote-draft-sessions.json');
    assert.equal(fs.existsSync(draftFile), true);
    const rawDisk = fs.readFileSync(draftFile, 'utf8');
    assert.equal(rawDisk.includes(token1), false, '持久化文件严禁写入明文远程 Token');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(draftFile).mode & 0o777, 0o600, '持久化文件应设置 0600 权限');
    }

    // 2) 关闭实例 1，启动全新运行时实例 2（模拟服务重启/热重载）
    srv1.closeAllConnections?.();
    await new Promise((r) => srv1.close(r));
    srv1 = null;

    const inst2 = await startServerWithFreshRuntime(token1, { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false });
    srv2 = inst2.srv;
    const h2 = { 'X-AG-Remote-Token': token1, Origin: `http://127.0.0.1:${inst2.port}`, 'X-AG-Client-Id': clientId };

    // 轮询 /api/snapshot?conversationId=__new__：必须恢复 Orchestrator · Neon (XHigh)，不得回退 preset 默认模型
    const snapAfterRestart = await requestJson(inst2.port, '/api/snapshot?conversationId=__new__&draftProjectId=proj-a', { headers: h2 });
    assert.equal(snapAfterRestart.status, 200);
    assert.equal(snapAfterRestart.json?.isNewConversation, true);
    assert.equal(snapAfterRestart.json?.model, 'Orchestrator · Neon (XHigh)', '重启后草稿模型不得回退到 preset/defaultModelSnapshot');
    assert.equal(snapAfterRestart.json?.orchestratorConfig?.active, true);
    assert.equal(snapAfterRestart.json?.orchestratorConfig?.pickedValue, 1533);

    // 3) 再次重启到实例 3，在未轮询 snapshot 的情况下直接发送首条消息：必须完整透传模型与暂存附件，晋升后立即清除磁盘记录
    srv2.closeAllConnections?.();
    await new Promise((r) => srv2.close(r));
    srv2 = null;

    const inst3 = await startServerWithFreshRuntime(token1, { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', orchestrator: false });
    srv3 = inst3.srv;
    const h3 = { 'X-AG-Remote-Token': token1, Origin: `http://127.0.0.1:${inst3.port}`, 'X-AG-Client-Id': clientId };

    const sendRes = await requestJson(inst3.port, '/api/action', {
      method: 'POST',
      headers: h3,
      body: { action: 'send', conversationId: '__new__', text: 'sample message after restart' }
    });
    assert.equal(sendRes.status, 200);
    assert.equal(sendRes.json?.ok, true);
    assert.equal(performCalls.length, 1);
    assert.equal(performCalls[0].draftModelSelection?.orchestrator, true);
    assert.equal(performCalls[0].draftModelSelection?.plannerValue, 1533);
    assert.equal(performCalls[0].draftPendingUploads?.length, 1);
    assert.equal(performCalls[0].draftPendingUploads?.[0]?.name, 'sample.png');

    const afterSendDisk = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
    assert.equal(afterSendDisk.entries[clientId], undefined, '首条消息晋升后必须清除持久化草稿记录');

    // 4) 新选普通模型后，验证：切换会话清除、重新点击新建清除、Token 轮换失效、TTL 过期与超限附件裁剪保护
    await requestJson(inst3.port, '/api/action', {
      method: 'POST',
      headers: h3,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', clientNavSeq: 2 }
    });
    await requestJson(inst3.port, '/api/action', {
      method: 'POST',
      headers: h3,
      body: { action: 'select-model', conversationId: '__new__', label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium' }
    });
    assert.ok(JSON.parse(fs.readFileSync(draftFile, 'utf8')).entries[clientId]?.draftModelSelection?.modelId === 'claude-opus-5-5-medium');

    // 切换至已有会话后立即清除磁盘记录
    await requestJson(inst3.port, '/api/action', {
      method: 'POST',
      headers: h3,
      body: { action: 'switch-conversation', id: 'conv-desktop-1', isolated: true, clientNavSeq: 3 }
    });
    assert.equal(JSON.parse(fs.readFileSync(draftFile, 'utf8')).entries[clientId], undefined, '切换到已有会话必须清除未发送草稿持久化');

    // 重新进入草稿选模型后，再次点击 new-conversation（preset 模式）亦必须清除旧草稿模型，防止串台
    await requestJson(inst3.port, '/api/action', {
      method: 'POST',
      headers: h3,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', clientNavSeq: 4 }
    });
    await requestJson(inst3.port, '/api/action', {
      method: 'POST',
      headers: h3,
      body: { action: 'select-model', conversationId: '__new__', label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium' }
    });
    assert.equal(JSON.parse(fs.readFileSync(draftFile, 'utf8')).entries[clientId]?.draftModelSelection?.modelId, 'claude-opus-5-5-medium');
    await requestJson(inst3.port, '/api/action', {
      method: 'POST',
      headers: h3,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', clientNavSeq: 5 }
    });
    assert.equal(JSON.parse(fs.readFileSync(draftFile, 'utf8')).entries[clientId], undefined, 'preset 模式下重新点击新建对话必须清除旧草稿模型');

    // 直接验证 Token 轮换隔离、24h TTL 过期与超限附件降级保护（仍保留模型选型）
    const sec = createConfigSecurityDomain();
    const bigB64 = 'A'.repeat(2048);
    const persistRes = sec.persistClientDraftSession({
      clientId: 'cli-unit-cap-1',
      draftNewIsolated: true,
      draftNewIsolatedAt: 1000,
      draftProjectId: 'proj-a',
      draftModelSelection: { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', orchestrator: false },
      draftModelExplicit: true,
      draftPendingUploads: [{ name: 'huge.bin', mimeType: 'application/octet-stream', base64: bigB64 }]
    }, token1, { stateDir: tmpDir, now: 2000, maxUploadBytesPerClient: 512 });
    assert.equal(persistRes.persisted, true);
    assert.equal(persistRes.uploadCount, 0, '超字节上限附件应被跳过裁剪');
    assert.equal(persistRes.uploadsTruncated, true);

    // 同 Token 且在 TTL 内：恢复模型选型
    const hydratedOk = sec.getOrCreateClientSession('cli-unit-cap-1', token1, 3000, { stateDir: tmpDir });
    assert.equal(hydratedOk.draftModelSelection?.modelId, 'claude-opus-5-5-medium');
    assert.deepEqual(hydratedOk.draftPendingUploads, []);

    // Token 轮换（token2）：旧 Token 持久化记录严禁恢复
    const sec2 = createConfigSecurityDomain();
    const hydratedWrongTok = sec2.getOrCreateClientSession('cli-unit-cap-1', token2, 3000, { stateDir: tmpDir });
    assert.equal(hydratedWrongTok.draftModelSelection, null, 'Token 轮换后不得恢复旧 Token 的草稿模型');
    assert.equal(hydratedWrongTok.draftNewIsolated, false);

    // 超过 24h TTL：自动过期不恢复
    const sec3 = createConfigSecurityDomain();
    const hydratedExpired = sec3.getOrCreateClientSession('cli-unit-cap-1', token1, 2000 + 25 * 3600 * 1000, { stateDir: tmpDir });
    assert.equal(hydratedExpired.draftModelSelection, null, '超过 24h TTL 的草稿记录不得恢复');
    assert.equal(hydratedExpired.draftNewIsolated, false);
  } finally {
    try { clearRemoteClientSessionsForTests(); } catch {}
    try { srv1?.closeAllConnections?.(); } catch {}
    try { if (srv1) await new Promise((r) => srv1.close(r)); } catch {}
    try { srv2?.closeAllConnections?.(); } catch {}
    try { if (srv2) await new Promise((r) => srv2.close(r)); } catch {}
    try { srv3?.closeAllConnections?.(); } catch {}
    try { if (srv3) await new Promise((r) => srv3.close(r)); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('remote config-security & http-server: 同一运行时同 clientId/Token 不同 stateDir 交替访问完全隔离且互不污染', async () => {
  const { createRemoteServerRuntime } = require('../src/remote/server');
  const dirA = makeTempDir('ag-draft-iso-a-');
  const dirB = makeTempDir('ag-draft-iso-b-');
  const sharedToken = 'tok-shared-multi-dir-1234567890ab';
  const sharedClientId = 'cli-shared-multi-dir-1';
  const performCallsA = [];
  const performCallsB = [];
  let srvA = null;
  let srvB = null;

  const makeSnap = () => ({
    ok: true,
    sessionId: 'conv-desk-shared',
    activeConversationId: 'conv-desk-shared',
    title: 'Desktop Shared',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    model: 'Gemini 4 Neon (High)',
    selectedModelId: 'gemini-4-neon-high',
    modelOptions: [
      { label: 'Orchestrator', modelId: 'gemini-pro-orchestrator', selected: false },
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: true },
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: false }
    ],
    orchestratorConfig: {
      enabled: true,
      canSelectPlanner: true,
      active: false,
      orchestratorModelId: 'gemini-pro-orchestrator',
      orchestratorLabel: 'Orchestrator',
      pickedValue: 1532,
      pickedModelId: 'gemini-4-neon-high',
      pickedLabel: 'Gemini 4 Neon (High)',
      defaultModelId: 'gemini-4-neon-high',
      planners: [
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: true },
        { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533, selected: false }
      ]
    },
    defaultModelSnapshot: {
      model: 'Gemini 4 Neon (High)',
      selectedModelId: 'gemini-4-neon-high',
      orchestrator: false
    },
    projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a' }],
    conversations: [{ id: 'conv-desk-shared', title: 'Desktop Shared', projectId: 'proj-a', active: true, status: 'idle', updatedAt: Date.now() }],
    messages: []
  });

  try {
    // 同一运行时实例挂载两个不同 stateDir 的 handler（共享完全相同的 clientId 与 token）
    const rt = createRemoteServerRuntime();
    const handlerA = rt.createRemoteHttpHandler(
      { token: sharedToken, configDir: dirA },
      {
        configDir: dirA,
        stateDir: dirA,
        getRemoteSettings: () => ({ uiPreferences: { newChatModelPolicy: 'preset', newChatDefaultModel: null } }),
        fetchSnapshot: async () => makeSnap(),
        performAction: async (payload) => {
          performCallsA.push(payload);
          return { ok: true, actionResult: { ok: true, createdConversationId: 'conv-created-a' }, snapshot: makeSnap() };
        }
      }
    );
    const handlerB = rt.createRemoteHttpHandler(
      { token: sharedToken, configDir: dirB },
      {
        configDir: dirB,
        stateDir: dirB,
        getRemoteSettings: () => ({ uiPreferences: { newChatModelPolicy: 'preset', newChatDefaultModel: null } }),
        fetchSnapshot: async () => makeSnap(),
        performAction: async (payload) => {
          performCallsB.push(payload);
          return { ok: true, actionResult: { ok: true, createdConversationId: 'conv-created-b' }, snapshot: makeSnap() };
        }
      }
    );
    srvA = http.createServer(handlerA);
    srvB = http.createServer(handlerB);
    await new Promise((r) => srvA.listen(0, '127.0.0.1', r));
    await new Promise((r) => srvB.listen(0, '127.0.0.1', r));
    const portA = srvA.address().port;
    const portB = srvB.address().port;
    const hA = { 'X-AG-Remote-Token': sharedToken, Origin: `http://127.0.0.1:${portA}`, 'X-AG-Client-Id': sharedClientId };
    const hB = { 'X-AG-Remote-Token': sharedToken, Origin: `http://127.0.0.1:${portB}`, 'X-AG-Client-Id': sharedClientId };

    // 1) 目录 A 选 Claude + 传 file-a.png；目录 B 选 Orchestrator · Neon (XHigh) + 传 file-b.png
    await requestJson(portA, '/api/action', {
      method: 'POST', headers: hA,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', clientNavSeq: 1 }
    });
    await requestJson(portA, '/api/action', {
      method: 'POST', headers: hA,
      body: { action: 'select-model', conversationId: '__new__', label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium' }
    });
    await requestJson(portA, '/api/action', {
      method: 'POST', headers: hA,
      body: { action: 'upload-image', conversationId: '__new__', name: 'file-a.png', mimeType: 'image/png', base64: Buffer.from('img-a').toString('base64') }
    });

    await requestJson(portB, '/api/action', {
      method: 'POST', headers: hB,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', clientNavSeq: 1 }
    });
    await requestJson(portB, '/api/action', {
      method: 'POST', headers: hB,
      body: {
        action: 'select-model',
        conversationId: '__new__',
        label: 'Orchestrator · Neon (XHigh)',
        modelId: 'gemini-pro-orchestrator',
        orchestrator: true,
        plannerModelId: 'gemini-4-neon-xhigh',
        plannerLabel: 'Gemini 4 Neon (XHigh)',
        plannerValue: 1533,
        effortKey: 'xhigh'
      }
    });
    await requestJson(portB, '/api/action', {
      method: 'POST', headers: hB,
      body: { action: 'upload-image', conversationId: '__new__', name: 'file-b.png', mimeType: 'image/png', base64: Buffer.from('img-b').toString('base64') }
    });

    // 2) 交替轮询与按目录查找内存会话：两端模型与附件严格隔离互不覆盖
    const snapA1 = await requestJson(portA, '/api/snapshot?conversationId=__new__', { headers: hA });
    const snapB1 = await requestJson(portB, '/api/snapshot?conversationId=__new__', { headers: hB });
    const snapA2 = await requestJson(portA, '/api/snapshot?conversationId=__new__', { headers: hA });
    assert.equal(snapA1.json?.model, 'Claude Opus 5.5 (Medium)');
    assert.equal(snapB1.json?.model, 'Orchestrator · Neon (XHigh)');
    assert.equal(snapA2.json?.model, 'Claude Opus 5.5 (Medium)');

    const sessA = rt.getRemoteClientSession(sharedClientId, { stateDir: dirA });
    const sessB = rt.getRemoteClientSession(sharedClientId, { stateDir: dirB });
    assert.equal(sessA?.draftModelSelection?.modelId, 'claude-opus-5-5-medium');
    assert.deepEqual(sessA?.draftPendingUploads?.map((x) => x.name), ['file-a.png']);
    assert.equal(sessB?.draftModelSelection?.plannerValue, 1533);
    assert.deepEqual(sessB?.draftPendingUploads?.map((x) => x.name), ['file-b.png']);

    // 3) 目录 A 切回已有会话清空 A 的草稿 + 按目录清理 A 内存会话：目录 B 的模型与附件必须纹丝不动
    await requestJson(portA, '/api/action', {
      method: 'POST', headers: hA,
      body: { action: 'switch-conversation', id: 'conv-desk-shared', isolated: true, clientNavSeq: 2 }
    });
    rt.clearRemoteClientSessionsForTests({ stateDir: dirA });
    assert.equal(rt.getRemoteClientSession(sharedClientId, { stateDir: dirA }), null);
    assert.equal(rt.getRemoteClientSession(sharedClientId, { stateDir: dirB })?.draftModelSelection?.plannerValue, 1533);

    // 目录 B 发出首条消息仍完整携带 file-b.png 与 Orchestrator · Neon (XHigh)
    const sendB = await requestJson(portB, '/api/action', {
      method: 'POST', headers: hB,
      body: { action: 'send', conversationId: '__new__', text: 'sample message for dirB' }
    });
    assert.equal(sendB.status, 200);
    assert.equal(performCallsB.length, 1);
    assert.equal(performCallsB[0].draftModelSelection?.plannerValue, 1533);
    assert.deepEqual(performCallsB[0].draftPendingUploads?.map((x) => x.name), ['file-b.png']);
    assert.equal(performCallsA.length, 0);
  } finally {
    try { srvA?.closeAllConnections?.(); } catch {}
    try { if (srvA) await new Promise((r) => srvA.close(r)); } catch {}
    try { srvB?.closeAllConnections?.(); } catch {}
    try { if (srvB) await new Promise((r) => srvB.close(r)); } catch {}
    try { fs.rmSync(dirA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(dirB, { recursive: true, force: true }); } catch {}
  }
});

test('remote config-security & http-server: 跨新运行时 Token A → B → A 轮换永久作废旧草稿与附件，绝不复活', async () => {
  const { createRemoteServerRuntime } = require('../src/remote/server');
  const { createConfigSecurityDomain } = require('../src/remote/server/config-security');
  const tmpDir = makeTempDir('ag-draft-tok-aba-');
  const unitDir = makeTempDir('ag-draft-tok-aba-unit-');
  const tokA = 'tok-rotate-A-1111222233334444';
  const tokB = 'tok-rotate-B-5555666677778888';
  const clientId = 'cli-rotate-aba-1';
  const performCalls = [];
  let srvA1 = null;
  let srvB = null;
  let srvA2 = null;

  const makeSnap = () => ({
    ok: true,
    sessionId: 'conv-desk-aba',
    activeConversationId: 'conv-desk-aba',
    title: 'Desktop ABA',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    model: 'Gemini 4 Neon (High)',
    selectedModelId: 'gemini-4-neon-high',
    modelOptions: [
      { label: 'Orchestrator', modelId: 'gemini-pro-orchestrator', selected: false },
      { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', selected: true },
      { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', selected: false }
    ],
    orchestratorConfig: {
      enabled: true,
      canSelectPlanner: true,
      active: false,
      orchestratorModelId: 'gemini-pro-orchestrator',
      orchestratorLabel: 'Orchestrator',
      pickedValue: 1532,
      pickedModelId: 'gemini-4-neon-high',
      pickedLabel: 'Gemini 4 Neon (High)',
      defaultModelId: 'gemini-4-neon-high',
      planners: [
        { label: 'Gemini 4 Neon (High)', modelId: 'gemini-4-neon-high', value: 1532, selected: true },
        { label: 'Gemini 4 Neon (XHigh)', modelId: 'gemini-4-neon-xhigh', value: 1533, selected: false }
      ]
    },
    defaultModelSnapshot: {
      model: 'Gemini 4 Neon (High)',
      selectedModelId: 'gemini-4-neon-high',
      orchestrator: false
    },
    projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a' }],
    conversations: [{ id: 'conv-desk-aba', title: 'Desktop ABA', projectId: 'proj-a', active: true, status: 'idle', updatedAt: Date.now() }],
    messages: []
  });

  const startFresh = async (activeToken) => {
    const rt = createRemoteServerRuntime();
    const handler = rt.createRemoteHttpHandler(
      { token: activeToken, configDir: tmpDir },
      {
        configDir: tmpDir,
        stateDir: tmpDir,
        getRemoteSettings: () => ({ uiPreferences: { newChatModelPolicy: 'preset', newChatDefaultModel: null } }),
        fetchSnapshot: async () => makeSnap(),
        performAction: async (payload) => {
          performCalls.push(payload);
          return { ok: true, actionResult: { ok: true, createdConversationId: 'conv-after-aba' }, snapshot: makeSnap() };
        }
      }
    );
    const srv = http.createServer(handler);
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    return { srv, port: srv.address().port };
  };

  try {
    // 1) 运行时 A1（Token A）：保存草稿模型 Orchestrator · Neon (XHigh) 与附件 secret-a.png
    const instA1 = await startFresh(tokA);
    srvA1 = instA1.srv;
    const hA1 = { 'X-AG-Remote-Token': tokA, Origin: `http://127.0.0.1:${instA1.port}`, 'X-AG-Client-Id': clientId };
    await requestJson(instA1.port, '/api/action', {
      method: 'POST', headers: hA1,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-a', clientNavSeq: 1 }
    });
    await requestJson(instA1.port, '/api/action', {
      method: 'POST', headers: hA1,
      body: {
        action: 'select-model',
        conversationId: '__new__',
        label: 'Orchestrator · Neon (XHigh)',
        modelId: 'gemini-pro-orchestrator',
        orchestrator: true,
        plannerModelId: 'gemini-4-neon-xhigh',
        plannerLabel: 'Gemini 4 Neon (XHigh)',
        plannerValue: 1533,
        effortKey: 'xhigh'
      }
    });
    await requestJson(instA1.port, '/api/action', {
      method: 'POST', headers: hA1,
      body: { action: 'upload-image', conversationId: '__new__', name: 'secret-a.png', mimeType: 'image/png', base64: Buffer.from('secret-a').toString('base64') }
    });
    const draftFile = path.join(tmpDir, 'remote-draft-sessions.json');
    assert.ok(JSON.parse(fs.readFileSync(draftFile, 'utf8')).entries[clientId], 'Token A 应已落盘草稿');

    srvA1.closeAllConnections?.();
    await new Promise((r) => srvA1.close(r));
    srvA1 = null;

    // 2) 运行时 B（轮换为 Token B）：启动即清除磁盘中旧 Token A 的持久化记录
    const instB = await startFresh(tokB);
    srvB = instB.srv;
    const diskUnderB = JSON.parse(fs.readFileSync(draftFile, 'utf8'));
    assert.deepEqual(diskUnderB.entries, {}, '轮换为 Token B 后磁盘中旧 Token A 草稿必须被立即清除');

    const hB = { 'X-AG-Remote-Token': tokB, Origin: `http://127.0.0.1:${instB.port}`, 'X-AG-Client-Id': clientId };
    const snapB = await requestJson(instB.port, '/api/snapshot?conversationId=__new__', { headers: hB });
    assert.equal(snapB.json?.model, 'Gemini 4 Neon (High)', 'Token B 下不得恢复 Token A 的草稿模型');

    srvB.closeAllConnections?.();
    await new Promise((r) => srvB.close(r));
    srvB = null;

    // 3) 运行时 A2（换回旧 Token A）：旧草稿模型与附件严禁复活
    const instA2 = await startFresh(tokA);
    srvA2 = instA2.srv;
    const hA2 = { 'X-AG-Remote-Token': tokA, Origin: `http://127.0.0.1:${instA2.port}`, 'X-AG-Client-Id': clientId };
    const snapA2 = await requestJson(instA2.port, '/api/snapshot?conversationId=__new__', { headers: hA2 });
    assert.equal(snapA2.json?.model, 'Gemini 4 Neon (High)', '换回 Token A 后旧草稿模型绝不能复活');
    assert.equal(snapA2.json?.orchestratorConfig?.active, false);

    const sendA2 = await requestJson(instA2.port, '/api/action', {
      method: 'POST', headers: hA2,
      body: { action: 'send', conversationId: '__new__', text: 'sample message after A-B-A' }
    });
    assert.equal(sendA2.status, 200);
    assert.equal(performCalls.length, 1);
    assert.equal(performCalls[0].draftModelSelection, undefined, '换回 Token A 后首条发送不得复活旧草稿模型');
    assert.equal(performCalls[0].draftPendingUploads, undefined, '换回 Token A 后首条发送不得复活旧暂存附件');

    // 4) 脱离 http-server 启动钩子，直接验证 config-security 域跨实例 Token A → B → A（即使 B 仅被另一客户端访问）
    const secA1 = createConfigSecurityDomain();
    secA1.persistClientDraftSession({
      clientId: 'cli-direct-a',
      draftNewIsolated: true,
      draftNewIsolatedAt: 1000,
      draftProjectId: 'proj-a',
      draftModelSelection: { label: 'Claude Opus 5.5 (Medium)', modelId: 'claude-opus-5-5-medium', orchestrator: false },
      draftModelExplicit: true,
      draftPendingUploads: [{ name: 'att-a.png', mimeType: 'image/png', base64: Buffer.from('a').toString('base64') }]
    }, tokA, { stateDir: unitDir, now: 2000 });
    assert.ok(JSON.parse(fs.readFileSync(path.join(unitDir, 'remote-draft-sessions.json'), 'utf8')).entries['cli-direct-a']);

    const secB = createConfigSecurityDomain();
    const sessB = secB.getOrCreateClientSession('cli-other-b', tokB, 3000, { stateDir: unitDir });
    assert.equal(sessB.draftModelSelection, null);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(unitDir, 'remote-draft-sessions.json'), 'utf8')).entries,
      {},
      'Token B 实例首次访问即应将磁盘中 Token A 记录彻底作废清除'
    );

    const secA2 = createConfigSecurityDomain();
    const sessA2 = secA2.getOrCreateClientSession('cli-direct-a', tokA, 4000, { stateDir: unitDir });
    assert.equal(sessA2.draftNewIsolated, false, '换回 Token A 后旧会话草稿态不得复活');
    assert.equal(sessA2.draftModelSelection, null, '换回 Token A 后旧模型不得复活');
    assert.deepEqual(sessA2.draftPendingUploads, [], '换回 Token A 后旧附件不得复活');
  } finally {
    try { srvA1?.closeAllConnections?.(); } catch {}
    try { if (srvA1) await new Promise((r) => srvA1.close(r)); } catch {}
    try { srvB?.closeAllConnections?.(); } catch {}
    try { if (srvB) await new Promise((r) => srvB.close(r)); } catch {}
    try { srvA2?.closeAllConnections?.(); } catch {}
    try { if (srvA2) await new Promise((r) => srvA2.close(r)); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(unitDir, { recursive: true, force: true }); } catch {}
  }
});
