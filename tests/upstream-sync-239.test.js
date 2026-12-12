'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');
const meterCore = require(path.join(REPO_ROOT, 'meter-core.js'));

test('meter-core: Argon 与 Carbon 统一归入 shared_gemini_main 共享池并补齐 m529 映射', () => {
  assert.equal(meterCore.getSharedQuotaGroupKey('MODEL_PLACEHOLDER_M417'), 'shared_gemini_main');
  assert.equal(meterCore.getSharedQuotaGroupKey('MODEL_PLACEHOLDER_M427'), 'shared_gemini_main');
  assert.equal(meterCore.getSharedQuotaGroupKey('MODEL_PLACEHOLDER_M532'), 'shared_gemini_main');
  assert.equal(meterCore.getSharedQuotaGroupKey('MODEL_PLACEHOLDER_M400'), 'shared_3p_pool');
  assert.equal(meterCore.getModelPoolKey('MODEL_PLACEHOLDER_M529'), 'gemini-4-hydrogen');
  assert.equal(meterCore.getSharedQuotaGroupKey('MODEL_PLACEHOLDER_M529'), 'shared_gemini_main');
});

test('meter-core: 5H 额度桶 disabled:true 时自动回退周额度且不误显 100%', () => {
  const nowMs = Date.parse('2026-12-12T00:00:00Z');
  const snapshot = meterCore.buildModelQuotaSnapshot({
    nowMs,
    cascadeModelConfigs: [
      {
        modelId: 'MODEL_PLACEHOLDER_M532',
        label: 'Gemini 4 Neon (High)',
        quotaInfo: { remainingFraction: 1, resetTime: '2026-12-15T00:00:00Z' }
      }
    ],
    quotaSummaryRes: {
      groups: [
        {
          groupId: 'gemini-main',
          displayName: 'Gemini 4 / 3.8',
          modelIds: ['Gemini 4 Neon (High)'],
          buckets: [
            {
              bucketId: 'gemini-5h',
              window: '5h',
              disabled: true,
              remainingFraction: 1,
              resetTime: '2026-12-12T05:00:00Z'
            },
            {
              bucketId: 'gemini-weekly',
              window: 'weekly',
              disabled: false,
              remainingFraction: 0,
              resetTime: '2026-12-15T00:00:00Z'
            }
          ]
        }
      ]
    }
  });

  const pool = snapshot.pools.find((p) => p.poolKey === 'shared_gemini_main');
  assert.ok(pool, '应解析出 shared_gemini_main 配额池');
  assert.equal(pool.fiveHourDisabled, true);
  assert.equal(pool.primaryBucket?.windowKey, 'weekly');
  assert.equal(pool.remainingFraction, 0);
  assert.equal(pool.isExhausted, true);
  const b5h = pool.buckets.find((b) => b.windowKey === '5h');
  assert.equal(b5h?.disabled, true);
  assert.equal(b5h?.remainingFraction, null);
  assert.equal(b5h?.percentText, '已暂停');
  // 池内模型行同步回退为 0% 耗尽
  assert.equal(pool.models[0]?.remainingFraction, 0);
  assert.equal(pool.models[0]?.isExhausted, true);

  // selectPrimaryQuotaBucket 在用户偏好 5h 模式时也能自动回退周额度
  const sel = meterCore.selectPrimaryQuotaBucket(pool.buckets, '5h');
  assert.equal(sel.primaryBucket?.windowKey, 'weekly');
  assert.equal(sel.selectionReason, 'five_hour_disabled_weekly_fallback');
});

test('meter-core: 2.39.0 5H 滚动限额错误分类与装饰标签扩展', () => {
  const err = meterCore.classifyRequestError('You have hit the rolling 5-hour usage limit for this model.');
  assert.equal(err.kind, 'quota_exhausted');
  assert.equal(err.badgeText, '5H 限额');

  assert.equal(meterCore.isDecorativeBadgeTagTitle('Hot'), true);
  assert.equal(meterCore.isDecorativeBadgeTagTitle('Updated'), true);
  assert.equal(meterCore.isDecorativeBadgeTagTitle('热门'), true);
});

test('ag-enhancer-overlay: 5H 桶 disabled 透传与弹窗置灰保护契约', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  assert.match(src, /if \(obj\.disabled === true\) return null;/);
  assert.match(src, /const fiveHourDisabled = Boolean\(fiveHour\?\.disabled\);/);
  assert.match(src, /已由周限额接管/);
});

test('antigravity-hans-overlay: 2.39.0 词条、防误译边界与本地强约定守卫', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'antigravity-hans-overlay.js'), 'utf8');
  assert.match(src, /PATCH_FINGERPRINT = 'app-2\.39\.0-/);
  assert.ok(src.includes('desktop236To239V3371ExactPhrases'), '应包含 2.36-2.39 增量词条块');
  assert.ok(src.includes('Create fork in current workspace'), '应包含 2.39.0 会话分叉词条');
  assert.ok(src.includes('Export graph replay as an animated GIF'), '应包含 Swarm GIF 导出词条');
  assert.ok(src.includes('function isSearchResultContent('), '应包含 FastPick 搜索结果防误译保护');
  assert.ok(src.includes('function isNewTabResultContent('), '应包含新建标签页结果防误译保护');
  assert.ok(src.includes('function isEnvironmentSettingsContent('), '应包含环境/凭据设置防误译保护');
  assert.ok(src.includes('foregroundSelector'), '应包含前台浮层首帧优先调度与去重');
  // 守住本地强约定
  assert.ok(src.includes('["Turbo", "无限"]'));
  assert.ok(src.includes('["Turbo mode", "无限模式"]'));
  assert.ok(src.includes('["New", "新增"]'));
  assert.ok(!src.includes('["Turbo", "极速"]'));
  assert.ok(src.includes('[data-uri]'));
});

test('remote catalog & enhancer: 自定义英文 annotations.title 优先于侧栏快照且跳过 DOM 机翻', () => {
  const catalogSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/server/catalog.js'), 'utf8');
  assert.match(catalogSrc, /const annotationTitle = String\(t\?\.annotations\?\.title \|\| ''\)\.trim\(\);/);
  assert.match(catalogSrc, /const title = annotationTitle \|\| \(isUsefulSnapTitle \? snapTitle : ''\)/);

  const enhancerSrc = fs.readFileSync(path.join(REPO_ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  assert.match(enhancerSrc, /const hasCustomAnnotationTitle = Boolean\(cascadeSummaryMap\.get\(id\)\?\.hasAnnotationTitle\);/);
  assert.match(enhancerSrc, /if \(sidebarUserRenamedIds\.has\(id\) \|\| hasCustomAnnotationTitle \|\| !shouldAutoTranslateSidebarTitle\(reactTitle\)\)/);
});
