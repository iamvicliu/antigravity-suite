'use strict';
/**
 * 移动端远程服务端统一装配入口（纯 Node.js 零外部依赖，无循环依赖）
 *
 * 分层依赖拓扑（严格有向无环）：
 *   Layer 0: qr-code.js, settings.js
 *   Layer 1: cdp-bridge.js, config-security.js
 *   Layer 2: tunnel.js
 *   Layer 3: catalog.js -> workspace-fs.js -> trajectory-history.js -> btw.js
 *   Layer 4: http-server.js (+ ../ui)
 */
const ui = require('../ui');
const { createSettingsDomain } = require('./settings');
const { createConfigSecurityDomain } = require('./config-security');
const { createQrCodeDomain } = require('./qr-code');
const { createCdpBridgeDomain } = require('./cdp-bridge');
const { createTunnelDomain } = require('./tunnel');
const { createCatalogDomain } = require('./catalog');
const { createWorkspaceFsDomain } = require('./workspace-fs');
const { createTrajectoryHistoryDomain } = require('./trajectory-history');
const { createBtwDomain } = require('./btw');
const { createHttpServerDomain } = require('./http-server');

const SERVER_MODULE_FILES = [
  'src/remote/server/index.js',
  'src/remote/server/qr-code.js',
  'src/remote/server/settings.js',
  'src/remote/server/cdp-bridge.js',
  'src/remote/server/config-security.js',
  'src/remote/server/tunnel.js',
  'src/remote/server/catalog.js',
  'src/remote/server/workspace-fs.js',
  'src/remote/server/trajectory-history.js',
  'src/remote/server/btw.js',
  'src/remote/server/http-server.js'
];

function createRemoteServerRuntime() {
  // 每个 runtime 实例独立持有全部可变状态（会话表、已配对设备表、设置缓存、二维码 LRU、CDP/Tunnel 缓存），
  // 确保仅删除入口 mobile-remote.js 的 require.cache 重载时：旧实例引用保持原状不被清空，新实例完全隔离。
  const settings = createSettingsDomain();
  const configSecurity = createConfigSecurityDomain();
  const qrCode = createQrCodeDomain();
  const cdpBridge = createCdpBridgeDomain();
  const tunnel = createTunnelDomain({ configSecurity });

  let trajectoryHistory = null;
  const catalog = createCatalogDomain({
    getHistoryDeps: () => {
      if (!trajectoryHistory) {
        throw new Error('trajectoryHistory accessed before runtime initialization completed');
      }
      return trajectoryHistory;
    }
  });
  const workspaceFs = createWorkspaceFsDomain(catalog);
  trajectoryHistory = createTrajectoryHistoryDomain({ catalog, configSecurity, cdpBridge });
  const btw = createBtwDomain({ catalog, workspaceFs, trajectoryHistory });

  function buildMobileAppHtml() {
    return ui.buildMobileAppHtml({
      mobileUiVersion: settings.MOBILE_UI_VERSION,
      defaultQuickPrompts: settings.DEFAULT_REMOTE_QUICK_PROMPTS,
      builtinPoolDefs: settings.REMOTE_BUILTIN_POOL_DEFS,
      builtinSlashCommands: trajectoryHistory.BUILTIN_SLASH_COMMANDS
    });
  }

  const httpServer = createHttpServerDomain({
    settings,
    configSecurity,
    qrCode,
    tunnel,
    catalog,
    workspaceFs,
    trajectoryHistory,
    btw,
    cdpBridge,
    buildMobileAppHtml
  });

  return {
    DEFAULT_REMOTE_PORT: settings.DEFAULT_REMOTE_PORT,
    loadOrCreateRemoteConfig: configSecurity.loadOrCreateRemoteConfig,
    saveRemoteTunnelConfig: configSecurity.saveRemoteTunnelConfig,
    saveRemoteLockWaitQueueConfig: configSecurity.saveRemoteLockWaitQueueConfig,
    resumeRemoteConversation: btw.resumeRemoteConversation,
    extractCloudflareTunnelToken: configSecurity.extractCloudflareTunnelToken,
    validateCloudflareTunnelToken: configSecurity.validateCloudflareTunnelToken,
    validateTunnelHostname: configSecurity.validateTunnelHostname,
    normalizeTunnelHostname: configSecurity.normalizeTunnelHostname,
    validateTailscaleCustomHost: configSecurity.validateTailscaleCustomHost,
    normalizeTailscaleCustomHost: configSecurity.normalizeTailscaleCustomHost,
    getCloudflaredInstallGuide: tunnel.getCloudflaredInstallGuide,
    resolveCloudflaredBinary: tunnel.resolveCloudflaredBinary,
    createCloudflareTunnelController: tunnel.createCloudflareTunnelController,
    isAllowedPrivateAddress: configSecurity.isAllowedPrivateAddress,
    isAllowedPrivateOrigin: configSecurity.isAllowedPrivateOrigin,
    detectRequestChannel: configSecurity.detectRequestChannel,
    parseTailscalePingOutput: httpServer.parseTailscalePingOutput,
    getLocalHostIpSet: configSecurity.getLocalHostIpSet,
    isIpInLocalPhysicalLanSubnet: configSecurity.isIpInLocalPhysicalLanSubnet,
    probeClientPrivateReachability: httpServer.probeClientPrivateReachability,
    clearPairedDevicesForTests: () => {
      configSecurity.pairedDevicesMap.clear();
      configSecurity.remoteClientSessions.clear();
      httpServer.probeHintCache.clear();
    },
    DEFAULT_REMOTE_DISPLAY_CONFIG: settings.DEFAULT_REMOTE_DISPLAY_CONFIG,
    sanitizeRemoteDisplayConfig: settings.sanitizeRemoteDisplayConfig,
    DEFAULT_REMOTE_QUICK_PROMPTS: settings.DEFAULT_REMOTE_QUICK_PROMPTS,
    REMOTE_BUILTIN_POOL_DEFS: settings.REMOTE_BUILTIN_POOL_DEFS,
    sanitizeRemoteQuickPool: settings.sanitizeRemoteQuickPool,
    sanitizeRemoteQuickPromptsList: settings.sanitizeRemoteQuickPromptsList,
    sanitizeRemoteSettingsPatch: settings.sanitizeRemoteSettingsPatch,
    buildRemoteQuickPrompts: settings.buildRemoteQuickPrompts,
    resolveCachedRemoteUiPrefs: settings.resolveCachedRemoteUiPrefs,
    invalidateRemoteSettingsCache: settings.invalidateRemoteSettingsCache,
    clearRemoteUiPrefsCacheForTests: () => {
      settings.invalidateRemoteSettingsCache();
    },
    getRemoteClientSession: configSecurity.getRemoteClientSession,
    clearRemoteClientSessionsForTests: configSecurity.clearRemoteClientSessionsForTests,
    buildIsolatedDraftSnapshot: configSecurity.buildIsolatedDraftSnapshot,
    enumerateLocalAddresses: configSecurity.enumerateLocalAddresses,
    encodeEndpointsParam: configSecurity.encodeEndpointsParam,
    decodeEndpointsParam: configSecurity.decodeEndpointsParam,
    buildFusedPairingUrl: configSecurity.buildFusedPairingUrl,
    encodeQrCodeMatrix: qrCode.encodeQrCodeMatrix,
    renderTerminalQr: qrCode.renderTerminalQr,
    renderQrSvg: qrCode.renderQrSvg,
    clearQrSvgCache: qrCode.clearQrSvgCache,
    buildMobileAppHtml,
    extractCompactUsageSummary: httpServer.extractCompactUsageSummary,
    REMOTE_HOST_THEME_TOKENS: ui.REMOTE_HOST_THEME_TOKENS,
    SANDBOX_TAILWIND_CDN_URL: ui.SANDBOX_TAILWIND_CDN_URL,
    resolveSafeAgentEmbedTarget: trajectoryHistory.resolveSafeAgentEmbedTarget,
    buildManifestJson: ui.buildManifestJson,
    buildServiceWorkerJs: ui.buildServiceWorkerJs,
    normalizeTrajectoryStatus: catalog.normalizeTrajectoryStatus,
    statusToLabel: catalog.statusToLabel,
    renderSafeMarkdownToHtml: trajectoryHistory.renderSafeMarkdownToHtml,
    isStepWaitingForUser: trajectoryHistory.isStepWaitingForUser,
    extractInteractionsFromTrajectorySteps: trajectoryHistory.extractInteractionsFromTrajectorySteps,
    buildCascadeUserInteractionRequest: trajectoryHistory.buildCascadeUserInteractionRequest,
    extractMessagesFromTrajectorySteps: trajectoryHistory.extractMessagesFromTrajectorySteps,
    extractSubagentsAndTasksFromSteps: trajectoryHistory.extractSubagentsAndTasksFromSteps,
    inspectTrajectoryTailActivity: trajectoryHistory.inspectTrajectoryTailActivity,
    mergeSubagentsWithHints: trajectoryHistory.mergeSubagentsWithHints,
    extractQueuedMessagesFromTrajectorySteps: trajectoryHistory.extractQueuedMessagesFromTrajectorySteps,
    extractPendingPromptsFromTrajectorySteps: trajectoryHistory.extractPendingPromptsFromTrajectorySteps,
    extractPendingAgentMessagesFromUpdate: trajectoryHistory.extractPendingAgentMessagesFromUpdate,
    extractTrajectoryUserAttachments: trajectoryHistory.extractTrajectoryUserAttachments,
    extractRawMediaEntriesFromUserInput: trajectoryHistory.extractRawMediaEntriesFromUserInput,
    buildQueuedStepMediaSig: trajectoryHistory.buildQueuedStepMediaSig,
    materializeQueuedAttachmentsForEdit: trajectoryHistory.materializeQueuedAttachmentsForEdit,
    stripDisplayMediaSuffixFromQueuedText: trajectoryHistory.stripDisplayMediaSuffixFromQueuedText,
    classifyLanguageServerRpcError: catalog.classifyLanguageServerRpcError,
    mergeUniqueQueuedLists: trajectoryHistory.mergeUniqueQueuedLists,
    collapseConsecutiveDomThinking: trajectoryHistory.collapseConsecutiveDomThinking,
    normPlainMatchText: trajectoryHistory.normPlainMatchText,
    mergeTrajectoryAndDomMessages: trajectoryHistory.mergeTrajectoryAndDomMessages,
    matchWorkspaceToProjectId: catalog.matchWorkspaceToProjectId,
    resolveProductionMediaAllowedRoots: trajectoryHistory.resolveProductionMediaAllowedRoots,
    resolveMediaAllowedRoots: trajectoryHistory.resolveMediaAllowedRoots,
    resolveSafeLocalMediaPath: trajectoryHistory.resolveSafeLocalMediaPath,
    listSafeProjectTree: trajectoryHistory.listSafeProjectTree,
    buildComposerCompletions: trajectoryHistory.buildComposerCompletions,
    readSafeTextFilePreview: trajectoryHistory.readSafeTextFilePreview,
    createSessionCatalogStore: catalog.createSessionCatalogStore,
    createConversationHistoryManager: trajectoryHistory.createConversationHistoryManager,
    enrichSnapshotWithCatalog: catalog.enrichSnapshotWithCatalog,
    listCatalogConversations: catalog.listCatalogConversations,
    setCatalogProjectOrder: catalog.setCatalogProjectOrder,
    getConversationMessagesPage: trajectoryHistory.getConversationMessagesPage,
    warmConversationSession: trajectoryHistory.warmConversationSession,
    isSensitiveHostPath: settings.isSensitiveHostPath,
    resolveAllowedHostRoots: workspaceFs.resolveAllowedHostRoots,
    assertSafeHostDirectoryPath: workspaceFs.assertSafeHostDirectoryPath,
    listHostDirectories: workspaceFs.listHostDirectories,
    createHostSubdirectory: workspaceFs.createHostSubdirectory,
    collectSafePreboundProjectFolders: workspaceFs.collectSafePreboundProjectFolders,
    createRemoteProject: workspaceFs.createRemoteProject,
    readRemoteProjectDetail: workspaceFs.readRemoteProjectDetail,
    updateRemoteProject: workspaceFs.updateRemoteProject,
    validateRemoteConversationId: workspaceFs.validateRemoteConversationId,
    isRpcMethodFallbackableError: workspaceFs.isRpcMethodFallbackableError,
    updateRemoteConversation: workspaceFs.updateRemoteConversation,
    deleteRemoteConversation: workspaceFs.deleteRemoteConversation,
    listArchivedRemoteConversations: workspaceFs.listArchivedRemoteConversations,
    isSideQuestionTrajectory: catalog.isSideQuestionTrajectory,
    sliceSideQuestionOwnSteps: btw.sliceSideQuestionOwnSteps,
    listSideQuestionsForParent: btw.listSideQuestionsForParent,
    fetchSideQuestionDetail: btw.fetchSideQuestionDetail,
    createSideQuestion: btw.createSideQuestion,
    sendSideQuestionMessage: btw.sendSideQuestionMessage,
    stopSideQuestion: btw.stopSideQuestion,
    deleteSideQuestion: btw.deleteSideQuestion,
    evalInCdpTarget: cdpBridge.evalInCdpTarget,
    evalInPickedTarget: cdpBridge.evalInPickedTarget,
    buildEnrichFallbackSnapshot: trajectoryHistory.buildEnrichFallbackSnapshot,
    fetchSnapshotFromTarget: trajectoryHistory.fetchSnapshotFromTarget,
    performActionInTarget: trajectoryHistory.performActionInTarget,
    acceptsGzipEncoding: httpServer.acceptsGzipEncoding,
    readJsonBody: configSecurity.readJsonBody,
    createRemoteHttpHandler: httpServer.createRemoteHttpHandler,
    recordPairedDeviceAccess: configSecurity.recordPairedDeviceAccess,
    getPairedDevicesSummary: configSecurity.getPairedDevicesSummary,
    startMobileRemoteServer: httpServer.startMobileRemoteServer,
    resolveEmptyCloudflaredConfigPath: tunnel.resolveEmptyCloudflaredConfigPath,
    buildRemoteInfo: httpServer.buildRemoteInfo,
    shouldSkipTailscaleCliProbe: configSecurity.shouldSkipTailscaleCliProbe,
    resolveTailscaleCliCandidates: configSecurity.resolveTailscaleCliCandidates,
    detectHostIdentityMeta: configSecurity.detectHostIdentityMeta,
    ensureTailscaleServeHttps: configSecurity.ensureTailscaleServeHttps,
    cleanupTailscaleServeHttps: configSecurity.cleanupTailscaleServeHttps,
    collectFusedEndpointDescriptor: httpServer.collectFusedEndpointDescriptor,
    printRemoteCli: httpServer.printRemoteCli
  };
}

module.exports = {
  SERVER_MODULE_FILES,
  createRemoteServerRuntime
};
