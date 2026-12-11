#!/usr/bin/env node
'use strict';
/**
 * 移动端远程控制服务统一入口与兼容聚合层（纯 Node.js 零外部依赖）
 *
 * 模块结构：
 * - 前端 PWA 资源与按域拆分模块：src/remote/ui/
 * - 后端按域拆分服务模块：src/remote/server/
 *
 * 本文件保持 100% 向后兼容的 CLI 入口与 module.exports 导出契约。
 */
const { createRemoteServerRuntime } = require('./src/remote/server');

const runtime = createRemoteServerRuntime();

if (require.main === module) {
  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const tIdx = rawArgs.indexOf('--tunnel');
  const tunnelAction = (tIdx >= 0 && rawArgs[tIdx + 1]) ? String(rawArgs[tIdx + 1]).trim().toLowerCase() : '';
  if (args.has('--print-info')) {
    runtime.printRemoteCli({
      resetToken: args.has('--reset-token'),
      jsonMode: args.has('--json'),
      tunnelAction
    });
  } else {
    runtime.startMobileRemoteServer();
  }
}

module.exports = runtime;
