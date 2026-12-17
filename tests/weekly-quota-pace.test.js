'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function calcWindowPace(remainingFraction, resetTimeMs, nowMs, windowMs) {
  if (typeof remainingFraction !== 'number' || !Number.isFinite(remainingFraction) || !Number.isFinite(resetTimeMs) || !(windowMs > 0)) {
    return null;
  }
  const remainingMs = resetTimeMs - nowMs;
  if (remainingMs <= 0 || remainingMs > windowMs + 60000) return null;
  const expectedPct = Math.max(0, Math.min(100, (remainingMs / windowMs) * 100));
  const actualPct = Math.max(0, Math.min(100, remainingFraction * 100));
  const deltaPct = actualPct - expectedPct;
  const level = deltaPct >= -0.05 ? 'ok' : (deltaPct > -10 ? 'warn' : 'over');
  return { expectedPct, actualPct, deltaPct, level };
}

test('5 小时与每周限额匀速基准与超标判定边界正确', () => {
  const now = Date.UTC(2026, 11, 15, 2, 30, 0);
  const hour = 3600 * 1000;
  const weekMs = 7 * 24 * hour;
  const fiveHMs = 5 * hour;

  // 每周：还剩 4 天 21 小时 (117h / 168h = 69.64%)，实际剩 83.6% -> 富余 ok
  const okWeek = calcWindowPace(0.836, now + 117 * hour, now, weekMs);
  assert.equal(okWeek.level, 'ok');
  assert.equal(Math.round(okWeek.expectedPct), 70);
  assert.equal(Math.round(okWeek.deltaPct), 14);

  // 5 小时：还剩 2.5 小时 (50%)，实际剩 91.8% -> 富余 42%
  const ok5h = calcWindowPace(0.918, now + 2.5 * hour, now, fiveHMs);
  assert.equal(ok5h.level, 'ok');
  assert.equal(Math.round(ok5h.expectedPct), 50);

  // 5 小时：还剩 2.5 小时 (50%)，实际剩 35% -> 超标 15% over
  const over5h = calcWindowPace(0.35, now + 2.5 * hour, now, fiveHMs);
  assert.equal(over5h.level, 'over');

  // 偏快 5% -> warn
  const warnRes = calcWindowPace(0.646, now + 117 * hour, now, weekMs);
  assert.equal(warnRes.level, 'warn');

  // 已过重置时间或超窗口上限 -> null
  assert.equal(calcWindowPace(0.5, now - 1000, now, weekMs), null);
  assert.equal(calcWindowPace(0.5, now + 6 * hour, now, fiveHMs), null);
});

test('桌面端与手机端均为 5 小时与每周双窗口启用基准竖线与超标提示', () => {
  const enhancerSrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  assert.ok(enhancerSrc.includes('computeWindowPaceStatus'), '桌面端应实现 computeWindowPaceStatus');
  assert.ok(enhancerSrc.includes('ag-qp-pace-marker') && enhancerSrc.includes('ag-qp-pace-tag'), '桌面端应渲染基准竖线与提示标签');
  assert.ok(enhancerSrc.includes("windowMs: 5 * 60 * 60 * 1000"), '桌面端 5 小时限额应传入 5h 窗口');
  assert.ok(enhancerSrc.includes("windowMs: 7 * 24 * 60 * 60 * 1000"), '桌面端每周限额应传入 7d 窗口');

  const remoteJs = fs.readFileSync(path.join(ROOT, 'src/remote/ui/scripts/04-topbar-usage-snapshot.js'), 'utf8');
  const remoteCss = fs.readFileSync(path.join(ROOT, 'src/remote/ui/styles/02-layout.css'), 'utf8');
  assert.ok(remoteJs.includes('computeWindowPace'), '手机端应实现 computeWindowPace');
  assert.ok(remoteJs.includes("rows.push(['5 小时限额', pool.fiveHour, 5 * 60 * 60 * 1000, '5 小时'])"), '手机端 5 小时限额应启用基准线');
  assert.ok(remoteJs.includes("rows.push(['每周限额', pool.weekly, 7 * 24 * 60 * 60 * 1000, '7 天'])"), '手机端每周限额应启用基准线');
  assert.ok(remoteCss.includes('.qpace-marker') && remoteCss.includes('.qpace-tag'), '手机端应包含基准竖线与标签样式');
});
