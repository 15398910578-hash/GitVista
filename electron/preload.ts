import { contextBridge, ipcRenderer } from 'electron';
import type { GitVistaApi, OpLogEvent, SyncStep } from '../shared/types';
const api: GitVistaApi = {
  resourceUsage: () => ipcRenderer.invoke('gv:resources'),
  clearRuntimeCache: () => ipcRenderer.invoke('gv:resources:clear'),
  settings: () => ipcRenderer.invoke('gv:settings'),
  setTheme: theme => ipcRenderer.invoke('gv:theme', theme),
  updatePreferences: preferences => ipcRenderer.invoke('gv:preferences', preferences),
  windowClosePrompt: () => ipcRenderer.invoke('gv:window:close-prompt'),
  respondToWindowClose: response => ipcRenderer.invoke('gv:window:close-response', response),
  onWindowClosePrompt: listener => {
    const handler = (_event: Electron.IpcRendererEvent, prompt: Parameters<typeof listener>[0]) => listener(prompt);
    ipcRenderer.on('gv:window:close-prompt', handler);
    return () => ipcRenderer.removeListener('gv:window:close-prompt', handler);
  },
  onPreferencesChanged: listener => {
    const handler = (_event: Electron.IpcRendererEvent, preferences: Parameters<typeof listener>[0]) => listener(preferences);
    ipcRenderer.on('gv:preferences:changed', handler);
    return () => ipcRenderer.removeListener('gv:preferences:changed', handler);
  },
  browseGitPath: () => ipcRenderer.invoke('gv:git:browse'),
  testGitPath: gitPath => ipcRenderer.invoke('gv:git:test', gitPath),
  getGitIdentity: repo => ipcRenderer.invoke('gv:identity:get', repo),
  setGitIdentity: (repo, identity) => ipcRenderer.invoke('gv:identity:set', repo, identity),
  openRepository: (path, singleRepository) => ipcRenderer.invoke('gv:open', path, singleRepository),
  openWorkspace: path => ipcRenderer.invoke('gv:workspace:open', path),
  workspaceOverview: root => ipcRenderer.invoke('gv:workspace:overview', root),
  workspaceDirectory: (root, relative) => ipcRenderer.invoke('gv:workspace:directory', root, relative),
  workspaceFile: (root, relative) => ipcRenderer.invoke('gv:workspace:file', root, relative),
  workspacePushPreview: (root, repos, includeChanges) => ipcRenderer.invoke('gv:workspace:preview', root, repos, includeChanges),
  workspaceBatch: (root, request) => ipcRenderer.invoke('gv:workspace:batch', root, request),
  onWorkspaceProgress: listener => { const handler = (_event: Electron.IpcRendererEvent, progress: Parameters<typeof listener>[0]) => listener(progress); ipcRenderer.on('gv:workspace:progress', handler); return () => ipcRenderer.removeListener('gv:workspace:progress', handler); },
  forgetRepository: path => ipcRenderer.invoke('gv:forget', path),
  cloneRepository: (url, parent, name, credentials) => ipcRenderer.invoke('gv:clone', url, parent, name, credentials),
  chooseDirectory: () => ipcRenderer.invoke('gv:directory'),
  setRepositoryCredentials: (repo, remote, credentials) => ipcRenderer.invoke('gv:credentials', repo, remote, credentials),
  desktopState: () => ipcRenderer.invoke('gv:desktop:state'),
  desktopCommand: command => ipcRenderer.invoke('gv:desktop:command', command),
  onDesktopState: listener => { const handler = (_event: Electron.IpcRendererEvent, state: Parameters<typeof listener>[0]) => listener(state); ipcRenderer.on('gv:desktop:state', handler); return () => ipcRenderer.removeListener('gv:desktop:state', handler); },
  onRepositoryRefresh: listener => { const handler = () => listener(); ipcRenderer.on('gv:repository:refresh', handler); return () => ipcRenderer.removeListener('gv:repository:refresh', handler); },
  initRepository: path => ipcRenderer.invoke('gv:init', path),
  query: (repo, query, requestKey) => ipcRenderer.invoke('gv:query', repo, query, requestKey),
  cancelQuery: requestKey => ipcRenderer.send('gv:query:cancel', requestKey),
  action: (repo, action) => ipcRenderer.invoke('gv:action', repo, action),
  exportPatch: (repo, ref) => ipcRenderer.invoke('gv:export', repo, ref),
  revealPath: (repo, relative) => ipcRenderer.invoke('gv:reveal', repo, relative),
  windowControl: action => ipcRenderer.send('gv:window', action),
  // 多平台同步工具
  monitorSnapshot: () => ipcRenderer.invoke('gv:monitor:snapshot'),
  monitorRefresh: () => ipcRenderer.invoke('gv:monitor:refresh'),
  onMonitorChange: listener => { const handler = () => listener(); ipcRenderer.on('gv:monitor:change', handler); return () => ipcRenderer.removeListener('gv:monitor:change', handler); },
  syncConfig: () => ipcRenderer.invoke('gv:sync:config'),
  updateSyncConfig: patch => ipcRenderer.invoke('gv:sync:config:update', patch),
  pickMonitorFolder: () => ipcRenderer.invoke('gv:sync:pick-folder'),
  opLogEntries: () => ipcRenderer.invoke('gv:oplog:list'),
  clearOpLog: () => ipcRenderer.invoke('gv:oplog:clear'),
  onOpLogEntry: listener => { const handler = (_event: Electron.IpcRendererEvent, event: OpLogEvent) => listener(event); ipcRenderer.on('gv:oplog:event', handler); return () => ipcRenderer.removeListener('gv:oplog:event', handler); },
  ignoreTemplates: () => ipcRenderer.invoke('gv:init:templates'),
  previewInit: (path, templateId) => ipcRenderer.invoke('gv:init:preview', path, templateId),
  initializeRepo: (path, request) => ipcRenderer.invoke('gv:init:run', path, request),
  // 令牌与双平台同步
  syncTokens: () => ipcRenderer.invoke('gv:sync:tokens'),
  setSyncToken: (platform, username, token) => ipcRenderer.invoke('gv:sync:token:set', platform, username, token),
  clearSyncToken: platform => ipcRenderer.invoke('gv:sync:token:clear', platform),
  testSyncToken: platform => ipcRenderer.invoke('gv:sync:token:test', platform),
  testSyncProxy: () => ipcRenderer.invoke('gv:sync:proxy:test'),
  detectSyncProxy: () => ipcRenderer.invoke('gv:sync:proxy:detect'),
  setSyncRepoProxy: (repo, proxy) => ipcRenderer.invoke('gv:sync:repo:proxy', repo, proxy),
  createSyncRemote: (repo, platform, options) => ipcRenderer.invoke('gv:sync:remote:create', repo, platform, options),
  rulesMatches: () => ipcRenderer.invoke('gv:sync:rules:matches'),
  syncOverview: repo => ipcRenderer.invoke('gv:sync:overview', repo),
  bindSyncRemotes: (repo, binding) => ipcRenderer.invoke('gv:sync:bind', repo, binding),
  unbindSyncRemote: (repo, platform) => ipcRenderer.invoke('gv:sync:unbind', repo, platform),
  runSync: plan => ipcRenderer.invoke('gv:sync:run', plan),
  retrySyncPush: (repo, platform, force) => ipcRenderer.invoke('gv:sync:retry', repo, platform, force),
  // 重复远程合并
  dedupScan: () => ipcRenderer.invoke('gv:sync:dedup:scan'),
  dedupMerge: (repo, keep, drops, remember) => ipcRenderer.invoke('gv:sync:dedup:merge', repo, keep, drops, remember),
  dedupDismiss: (repo, host, path) => ipcRenderer.invoke('gv:sync:dedup:dismiss', repo, host, path),
  onSyncProgress: listener => { const handler = (_event: Electron.IpcRendererEvent, planId: string, step: SyncStep) => listener(planId, step); ipcRenderer.on('gv:sync:progress', handler); return () => ipcRenderer.removeListener('gv:sync:progress', handler); },
};
contextBridge.exposeInMainWorld('gitvista', api);
