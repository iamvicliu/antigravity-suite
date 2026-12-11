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
