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

test('云端会话 Steps 分页回退与乐观消息独立保活契约', () => {
  const thSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/server/trajectory-history.js'), 'utf8');
  const catSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/server/catalog.js'), 'utf8');
  const enhSrc = fs.readFileSync(path.join(REPO_ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  const s01 = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/01-bootstrap-push-prefs.js'), 'utf8');
  const s04 = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/04-topbar-usage-snapshot.js'), 'utf8');
  const s09 = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/09-composer-btw-agents-waitq.js'), 'utf8');

  assert.ok(thSrc.includes('let usedStepsFallback = false;'), 'fetchTrajectoryMessages 应在 GetCascadeTrajectory 501 时回退 GetCascadeTrajectorySteps');
  assert.ok(catSrc.includes('cloudproxy 云端会话 GetCascadeTrajectory 返回 501'), 'catalog 尾步探测应支持 Steps 回退');
  assert.ok(enhSrc.includes('const inferredStatus = /RUNNING|PENDING|WAITING|STREAMING|GENERATING/.test(lastSt)'), '桌面隔离抓取应支持 Steps 回退并推导 busy 状态');

  assert.ok(s01.includes('const pendingOptimisticMsgsByConv = new Map();'), '应维护独立乐观消息保活队列');
  assert.ok(s04.includes('reconcilePendingOptimisticMsgs(snapSid, realOrdered, snap.queuedMessages)'), 'renderSnapshot 应按真实消息消解并保活未落步乐观消息');
  assert.ok(s04.includes('if (realOrdered.some((m) => m && m.id === opt.id)) continue;'), '防止同帧重复渲染乐观消息');
  assert.ok(s09.includes('pushPendingOptimisticMsg(optTargetConvId'), 'sendInput 应写入独立乐观保活队列');
});

test('双端项目名与新建按钮优化: 独立对话中文显示+新建按钮、定时自动化 UUID 友好命名且隐藏误导按钮', () => {
  const catSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/server/catalog.js'), 'utf8');
  const drawerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/remote/ui/scripts/05-drawer-conversations.js'), 'utf8');
  const enhSrc = fs.readFileSync(path.join(REPO_ROOT, 'ag-enhancer-overlay.js'), 'utf8');

  assert.ok(catSrc.includes('bucket.name = `定时任务 · ${shortLabel}`;'));
  assert.ok(catSrc.includes('bucket.isAutomation = true;'));
  assert.ok(catSrc.includes("if (pid === 'outside-of-project' || pid === 'standalone') {\n        bucket.name = '独立对话';"));

  assert.ok(drawerSrc.includes('const isAutomationProj = Boolean(p.isAutomation);'));
  assert.ok(drawerSrc.includes('const canNewChatInBucket = !isAutomationProj && (!isUngroupedProj || isStandaloneProj);'));
  assert.ok(drawerSrc.includes("const displayProjName = isStandaloneProj ? '独立对话' : p.name;"));

  assert.ok(enhSrc.includes('const isRawUuidProj ='));
  assert.ok(enhSrc.includes('!isRawUuidProj ? `<button type="button" class="ag-pg-pnew"'));
});

test('长回复与代码块折叠：自然高度缓存单调不回退、hover 冻结且带滞回防抖，防止鼠标悬停反复展开收起', () => {
  const enhSrc = fs.readFileSync(path.join(REPO_ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  assert.ok(enhSrc.includes('if (liveH > cachedH)'), '自然高度缓存只增不减，避免内层代码块折叠或 hover 抖动覆写成矮值');
  assert.ok(enhSrc.includes('function isHoveringFoldTarget(el)'), '应实现 hover 冻结检测');
  assert.ok(enhSrc.includes('if (alreadyFolded && !isHoveringFoldTarget(md)) clearSingleLongFold(md);'), '长回复 hover 时禁止自动拆除折叠');
  assert.ok(enhSrc.includes('if (alreadyFolded && !isHoveringFoldTarget(pre)) clearSingleLongFold(pre);'), '长代码块 hover 时禁止自动拆除折叠');
});
