'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..');

test('桌面端 ag-enhancer-overlay: 历史长回复不随 busy 自动展开且贴底受保护', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  assert.ok(src.includes('const foldAutoInitStateMap = new WeakMap();'), '应记录历史节点首次自动折叠态');
  assert.ok(!src.includes("const defaultState = (isLatest || busy) ? 'expanded' : 'collapsed';"), '历史长回复不得随 busy 全部自动展开');
  assert.ok(src.includes("const defaultState = isLatest ? 'expanded' : 'collapsed';"), '仅最新一轮长回复默认展开');
  assert.ok(src.includes('wasNearBottom && (viewport.scrollHeight || 0) !== prevScrollHeight'), '高度变更后应维持贴底');
});

test('桌面端 ag-enhancer-overlay: guardExpandedThinkingBlocks 不再自动锁死原生展开思考块且跳过滚出视口的块', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  assert.match(src, /if \(keepExpandedThinkingKeys\.has\(key\) && !userCollapsedThinkingKeys\.has\(key\)\) \{\s*disarmThinkingAutoCollapse\(trigger\);/);
  assert.ok(src.includes('if (trRect && trRect.bottom < vpRect.top) continue;'), '滚出视口上方的思考块不得自动点击重展');
});

test('手机远程端: 历史长回复不随 isBusy 自动展开，且具备程序滚动抑制窗口与用户意图门禁', () => {
  const s01 = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/01-bootstrap-push-prefs.js'), 'utf8');
  const s02 = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/02-viewport-dock-api.js'), 'utf8');
  const s04 = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/04-topbar-usage-snapshot.js'), 'utf8');
  const s06 = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/06-messages-settings.js'), 'utf8');
  const css = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/styles/02-layout.css'), 'utf8');

  assert.ok(s01.includes('let isMutatingMessagesDom = false;'));
  assert.ok(s01.includes('let smoothScrollUntil = 0;'));
  assert.ok(s01.includes('let userScrollIntentUntil = 0;'));
  assert.ok(s01.includes('activeEl.focus({ preventScroll: true })'));

  assert.ok(s02.includes('const markUserScrollIntent = () =>'));
  assert.ok(s02.includes('if (isMutatingMessagesDom)'));
  assert.ok(s02.includes('if (!hasUserIntent && now < smoothScrollUntil)'));
  assert.ok(s02.includes('if (hasUserIntent && msgEl.scrollTop <= 50 && !stickBottom'));

  assert.ok(s04.includes('setMsgScrollTop(msgEl.scrollHeight)'), 'inline prompt 滚底应统一走 setMsgScrollTop');
  assert.ok(!s04.includes('programmaticScrollTop = msgEl.scrollHeight;'), '不得直接用未 clamp 的 scrollHeight 覆盖守卫');

  assert.ok(!s06.includes("((isLastA || isBusy) ? 'expanded' : 'collapsed')"), '手机端历史长回复不得随 isBusy 全部自动展开');
  assert.ok(s06.includes("(isLastA ? 'expanded' : 'collapsed')"), '手机端仅最后一条 assistant 回复默认展开');
  assert.ok(s06.includes('Date.now() + 650'), 'smooth 跳底应配置足够长的抑制窗口');

  assert.ok(css.includes('overflow-anchor:none'), '.messages 应关闭浏览器原生 scroll anchoring');
});
