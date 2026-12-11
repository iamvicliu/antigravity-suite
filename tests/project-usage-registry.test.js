const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SPECIAL_STANDALONE_ID,
  SPECIAL_UNASSIGNED_ID,
  getProjectUsageRegistryPath,
  loadAllProjectsMetaFromDisk,
  loadProjectUsageRegistry,
  resolveProjectRegistryContextAsync,
  buildAndPersistProjectUsage
} = require('../project-usage-registry');
const { collectTokenHistoryAsync } = require('../meter-collector');

function makeTempDir(prefix = 'ag-proj-usage-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function writeTranscript(baseDir, convId, records) {
  const p = path.join(baseDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const lines = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(p, lines, 'utf8');
  return p;
}

test('loadAllProjectsMetaFromDisk preserves archived projects while filtering sidecar/swarm_board', () => {
  const tmp = makeTempDir();
  const configDir = path.join(tmp, 'config');
  try {
    writeJson(path.join(configDir, 'projects', 'proj-alpha.json'), {
      id: 'proj-alpha',
      name: 'proj-alpha',
      archived: false,
      projectResources: { resources: [{ folderUri: 'file:///Users/demo/proj-alpha' }] }
    });
    writeJson(path.join(configDir, 'projects', 'proj-beta.json'), {
      id: 'proj-beta',
      name: 'proj-beta',
      archived: true,
      projectResources: { resources: [{ folderUri: 'file:///Users/demo/proj-beta' }] }
    });
    writeJson(path.join(configDir, 'projects', 'sidecar-1.json'), {
      id: 'sidecar-1',
      name: 'sidecar-1',
      sidecar: true
    });
    writeJson(path.join(configDir, 'projects', 'swarm-1.json'), {
      id: 'swarm-1',
      name: 'swarm/swarm_board'
    });

    const map = loadAllProjectsMetaFromDisk({ configDir });
    assert.equal(map.size, 2);
    assert.equal(map.get('proj-alpha').archived, false);
    assert.equal(map.get('proj-beta').archived, true);
    assert.deepEqual(map.get('proj-beta').workspacePaths, ['/Users/demo/proj-beta']);
    assert.equal(map.has('sidecar-1'), false);
    assert.equal(map.has('swarm-1'), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('resolveProjectRegistryContextAsync + buildAndPersistProjectUsage resolves active, archived, historical, subagent, standalone, and deleted conversations', async () => {
  const tmp = makeTempDir();
  const agDir = path.join(tmp, 'ag');
  const agCliDir = path.join(tmp, 'ag-cli');
  const configDir = path.join(tmp, 'config');

  try {
    writeJson(path.join(configDir, 'projects', 'proj-alpha.json'), {
      id: 'proj-alpha',
      name: 'proj-alpha',
      archived: false,
      projectResources: { resources: [{ folderUri: 'file:///Users/demo/proj-alpha' }] }
    });
    writeJson(path.join(configDir, 'projects', 'proj-beta.json'), {
      id: 'proj-beta',
      name: 'proj-beta',
      archived: true,
      projectResources: { resources: [{ folderUri: 'file:///Users/demo/proj-beta' }] }
    });

    // Historical conversation missing from GetAllCascadeTrajectories, recovered via GetCascadeTrajectory
    writeTranscript(agDir, 'conv-hist', [
      {
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Sample historical request</USER_REQUEST>',
        created_at: '2026-12-01T10:00:00.000Z'
      }
    ]);
    // Offline/CLI conversation recovered via workspace path in transcript head
    writeTranscript(agCliDir, 'conv-cli-path', [
      {
        type: 'USER_INPUT',
        content: '<USER_REQUEST>Inspect /Users/demo/proj-alpha/src/index.js</USER_REQUEST>',
        created_at: '2026-12-08T10:00:00.000Z'
      }
    ]);

    const mockRpc = async (method, body) => {
      if (method === 'GetAllCascadeTrajectories') {
        return {
          trajectorySummaries: {
            'conv-active': {
              annotations: { title: 'Active task', archived: false },
              trajectoryMetadata: { projectId: 'proj-alpha' },
              lastModifiedTime: '2026-12-10T09:00:00.000Z'
            },
            'conv-archived': {
              annotations: { title: 'Archived beta task', archived: true },
              trajectoryMetadata: { projectId: 'proj-beta' },
              lastModifiedTime: '2026-12-09T09:00:00.000Z'
            },
            'conv-sub': {
              annotations: { title: 'Subagent worker', archived: true },
              trajectoryMetadata: { projectId: '', rootConversationId: 'conv-active' },
              lastModifiedTime: '2026-12-10T08:00:00.000Z'
            },
            'conv-standalone': {
              annotations: { title: 'Quick chat', archived: false },
              trajectoryMetadata: { projectId: 'outside-of-project' },
              lastModifiedTime: '2026-12-10T07:00:00.000Z'
            }
          }
        };
      }
      if (method === 'GetCascadeTrajectory' && body?.cascadeId === 'conv-hist') {
        return {
          trajectory: {
            cascadeId: 'conv-hist',
            metadata: {
              projectId: 'proj-alpha',
              workspaces: [{ folderUri: 'file:///Users/demo/proj-alpha' }]
            }
          }
        };
      }
      return null;
    };

    const ctx = await resolveProjectRegistryContextAsync({
      agDir,
      agCliDir,
      configDir,
      callLanguageServer: mockRpc
    });

    const calls = [
      { cascadeId: 'conv-active', source: 'desktop', date: '2026-12-10', inputTokens: 100, cacheTokens: 200, outputTokens: 50, totalTokens: 350, costUSD: 0.01 },
      { cascadeId: 'conv-sub', source: 'desktop', date: '2026-12-10', inputTokens: 40, cacheTokens: 60, outputTokens: 20, totalTokens: 120, costUSD: 0.005 },
      { cascadeId: 'conv-hist', source: 'desktop', date: '2026-12-01', inputTokens: 500, cacheTokens: 0, outputTokens: 100, totalTokens: 600, costUSD: 0.02 },
      { cascadeId: 'conv-cli-path', source: 'cli', date: '2026-12-08', inputTokens: 80, cacheTokens: 20, outputTokens: 10, totalTokens: 110, costUSD: 0.003 },
      { cascadeId: 'conv-archived', source: 'desktop', date: '2026-12-09', inputTokens: 300, cacheTokens: 100, outputTokens: 50, totalTokens: 450, costUSD: 0.015 },
      { cascadeId: 'conv-standalone', source: 'desktop', date: '2026-12-10', inputTokens: 20, cacheTokens: 0, outputTokens: 10, totalTokens: 30, costUSD: 0.001 },
      { cascadeId: 'conv-unknown', source: 'desktop', date: '2026-12-10', inputTokens: 10, cacheTokens: 0, outputTokens: 5, totalTokens: 15, costUSD: 0 }
    ];

    const pu1 = buildAndPersistProjectUsage({
      agDir,
      calls,
      projectRegistryContext: ctx,
      todayKey: '2026-12-10',
      persist: true
    });

    assert.ok(fs.existsSync(getProjectUsageRegistryPath(agDir)));

    const projA = pu1.projects.find((p) => p.id === 'proj-alpha');
    assert.ok(projA);
    assert.equal(projA.archived, false);
    // conv-active merged with conv-sub, plus conv-hist and conv-cli-path
    assert.equal(projA.conversations.length, 3);
    const activeConv = projA.conversations.find((c) => c.id === 'conv-active');
    assert.equal(activeConv.subagentCount, 1);
    assert.equal(activeConv.archived, false, 'archived subagent must not mark parent conversation archived');
    assert.equal(activeConv.ranges.all.total, 470);
    assert.equal(activeConv.ranges.today.total, 470);

    const histConv = projA.conversations.find((c) => c.id === 'conv-hist');
    assert.equal(histConv.archived, true);
    assert.equal(histConv.title, 'Sample historical request');
    assert.equal(histConv.ranges.all.total, 600);
    assert.equal(histConv.ranges.month.total, 600);
    assert.equal(histConv.ranges.week7, undefined);

    const cliConv = projA.conversations.find((c) => c.id === 'conv-cli-path');
    assert.equal(cliConv.source, 'cli');
    assert.equal(cliConv.ranges.week7.total, 110);

    const projB = pu1.projects.find((p) => p.id === 'proj-beta');
    assert.ok(projB);
    assert.equal(projB.archived, true);
    assert.equal(projB.conversations[0].archived, true);
    assert.equal(projB.conversations[0].ranges.all.total, 450);

    const standalone = pu1.projects.find((p) => p.id === SPECIAL_STANDALONE_ID);
    assert.ok(standalone);
    assert.equal(standalone.name, '独立对话');
    assert.equal(standalone.conversations[0].ranges.all.total, 30);

    const unassigned = pu1.projects.find((p) => p.id === SPECIAL_UNASSIGNED_ID);
    assert.ok(unassigned);
    assert.equal(unassigned.name, '未归属项目');
    assert.equal(unassigned.conversations[0].ranges.all.total, 15);

    // Subsequent run where conv-hist was removed from scan calls: persisted registry keeps its tokens
    const pu2 = buildAndPersistProjectUsage({
      agDir,
      calls: calls.filter((c) => c.cascadeId !== 'conv-hist'),
      projectRegistryContext: { projectsMetaObj: ctx.projectsMetaObj, trajectoriesById: {} },
      todayKey: '2026-12-10',
      persist: true
    });
    const projA2 = pu2.projects.find((p) => p.id === 'proj-alpha');
    assert.equal(projA2.conversations.find((c) => c.id === 'conv-hist')?.ranges.all.total, 600);

    const savedReg = loadProjectUsageRegistry(agDir);
    assert.equal(savedReg.conversations['conv-hist'].daily['2026-12-01'].total, 600);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('collectTokenHistoryAsync integrates projectUsage matching total tokens across desktop and cli', async () => {
  const tmp = makeTempDir();
  const agDir = path.join(tmp, 'ag');
  const agCliDir = path.join(tmp, 'ag-cli');
  const configDir = path.join(tmp, 'config');

  try {
    writeJson(path.join(configDir, 'projects', 'proj-1.json'), {
      id: 'proj-1',
      name: 'proj-1',
      archived: false,
      projectResources: { resources: [{ folderUri: 'file:///Users/demo/proj-1' }] }
    });

    const todayIso = new Date().toISOString();
    writeTranscript(agDir, 'cid-1', [
      {
        step_index: 0,
        callId: 'call-1',
        created_at: todayIso,
        model: 'gemini-3.8-flash',
        input_tokens: 1000,
        cache_read_tokens: 2000,
        output_tokens: 500
      }
    ]);
    writeTranscript(agCliDir, 'cid-2', [
      {
        step_index: 0,
        callId: 'call-2',
        created_at: todayIso,
        model: 'gemini-3.8-flash',
        input_tokens: 400,
        cache_read_tokens: 0,
        output_tokens: 100
      }
    ]);

    const res = await collectTokenHistoryAsync({
      agDir,
      agCliDir,
      configDir,
      force: true,
      useWorker: false,
      callLanguageServer: async (method) => {
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'cid-1': { annotations: { title: 'Desktop Session', archived: false }, trajectoryMetadata: { projectId: 'proj-1' } },
              'cid-2': { annotations: { title: 'CLI Session', archived: true }, trajectoryMetadata: { projectId: 'proj-1' } }
            }
          };
        }
        return null;
      }
    });

    assert.equal(res.summary.grandTotalTokens, 4000);
    assert.ok(res.projectUsage);
    assert.equal(res.projectUsage.projects.length, 1);
    assert.equal(res.projectUsage.projects[0].name, 'proj-1');
    const convSum = res.projectUsage.projects[0].conversations.reduce((s, c) => s + c.ranges.all.total, 0);
    assert.equal(convSum, 4000);
    const cliEntry = res.projectUsage.projects[0].conversations.find((c) => c.id === 'cid-2');
    assert.equal(cliEntry.source, 'cli');
    assert.equal(cliEntry.archived, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildAndPersistProjectUsage preserves mtimeMs so unchanged scans skip redundant disk writes', async () => {
  const tmp = makeTempDir();
  try {
    const agDir = path.join(tmp, 'ag');
    const regPath = getProjectUsageRegistryPath(agDir);
    const fixedMtime = 1765000000000;
    const ctx = {
      projectsMetaObj: {
        'proj-stable': {
          id: 'proj-stable',
          name: 'Stable Project',
          archived: false,
          workspacePaths: ['/tmp/stable-proj'],
          mtimeMs: fixedMtime
        }
      },
      trajectoriesById: {
        'cid-stable': {
          title: 'Stable Session',
          archived: false,
          projectId: 'proj-stable',
          workspacePaths: ['/tmp/stable-proj']
        }
      }
    };
    const calls = [
      {
        cascadeId: 'cid-stable',
        source: 'desktop',
        date: '2026-12-10',
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 0,
        totalTokens: 150
      }
    ];

    buildAndPersistProjectUsage({ agDir, calls, context: ctx, persist: true });
    assert.ok(fs.existsSync(regPath), '首次扫描应写入 registry 文件');
    const oldTime = new Date(Date.now() - 60000);
    fs.utimesSync(regPath, oldTime, oldTime);
    const mtimeBefore = fs.statSync(regPath).mtimeMs;

    await new Promise((r) => setTimeout(r, 20));
    buildAndPersistProjectUsage({ agDir, calls, context: ctx, persist: true });
    const mtimeAfter = fs.statSync(regPath).mtimeMs;
    assert.equal(mtimeAfter, mtimeBefore, '项目与用量均无变更时，二次扫描不得重复写盘');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
