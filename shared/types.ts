export interface GitFile { path: string; oldPath?: string; index: string; worktree: string; staged: boolean; unstaged: boolean; conflict: boolean }
export interface GitCommitFile { path: string; oldPath?: string; status: string }
export interface GitCommit { hash: string; short: string; parents: string[]; author: string; email: string; date: string; subject: string; refs: string; committedDate?: string; committer?: string; committerEmail?: string }
export interface GitFileHistoryCommit extends GitCommit { path: string; oldPath?: string }
export interface GitBranch { name: string; current: boolean; remote: boolean; upstream: string; hash: string; subject: string }
export interface GitStash { ref: string; hash: string; subject: string; date: string }
export interface GitTag { name: string; hash: string; subject: string }
export interface GitRemote { name: string; fetch: string; push: string }
export interface GitWorktree { path: string; head: string; branch: string; bare: boolean }
export interface GitTreeEntry { path: string; type: 'blob' | 'tree' | 'commit'; size: number | null }
export interface GitWorkingState { files: GitFile[]; operation: string }
export interface GitSnapshot { root: string; name: string; branch: string; upstream: string; ahead: number; behind: number; files: GitFile[]; commits: GitCommit[]; commitsHasMore?: boolean; commitsOrder?: 'date' | 'topo'; branches: GitBranch[]; stashes: GitStash[]; tags: GitTag[]; remotes: GitRemote[]; worktrees: GitWorktree[]; operation: string; gitVersion: string }
export interface DiffResult { text: string; binary: boolean; truncated: boolean }
export interface CommitDetail { commit: GitCommit; body: string; files: { path: string; oldPath?: string; status: string; additions: string; deletions: string }[]; root: string; branches: string[]; inCurrentBranch: boolean }
export interface GitLogOptions { text?: string; regex?: boolean; matchCase?: boolean; branch?: string; author?: string; since?: string; until?: string; paths?: string[]; order?: 'date' | 'topo'; firstParent?: boolean; noMerges?: boolean; skip?: number; limit?: number }
export interface GitLogResult { commits: GitCommit[]; hasMore: boolean; nextSkip: number; warning?: string }
export interface GitQuery { type: 'snapshot' | 'status' | 'log' | 'resolveRef' | 'logAuthors' | 'diff' | 'commit' | 'commitFiles' | 'blame' | 'fileHistory' | 'reflog' | 'compare' | 'submodules' | 'fileContent' | 'tree' | 'pushPreview'; remote?: string; base?: string; indexTree?: string; path?: string; oldPath?: string; staged?: boolean; workingTree?: boolean; ref?: string; to?: string; search?: string; author?: string; limit?: number; log?: GitLogOptions }
export type GitActionType = 'stage' | 'unstage' | 'commit' | 'fetch' | 'pull' | 'push' | 'switch' | 'branchCreate' | 'branchRename' | 'branchDelete' | 'merge' | 'rebase' | 'cherryPick' | 'revert' | 'revertFile' | 'writeCommitGraph' | 'reset' | 'stashSave' | 'stashApply' | 'stashPop' | 'stashDrop' | 'tagCreate' | 'tagDelete' | 'remoteAdd' | 'remoteRemove' | 'remoteSetUrl' | 'discard' | 'resolve' | 'continue' | 'abort' | 'skip' | 'applyPatch' | 'ignore' | 'worktreeAdd' | 'worktreeRemove' | 'submoduleUpdate' | 'saveFile';
export interface CommitFileSelection { path: string; source: 'index' | 'workingTree' }
export interface GitAction { type: GitActionType; paths?: string[]; commitFiles?: CommitFileSelection[]; path?: string; ref?: string; name?: string; message?: string; remote?: string; url?: string; mode?: string; content?: string; amend?: boolean; signoff?: boolean; force?: boolean; rebase?: boolean; includeUntracked?: boolean; staged?: boolean; expectedHead?: string; expectedIndexTree?: string; commitStaged?: boolean; }
export interface ActionResult { output: string }
export interface RepoEntry { path: string; name: string; lastOpened: string; kind?: 'workspace'; /** 子模块仓库：随父仓库管理，不参与一键同步。 */ submodule?: boolean }
export interface WorkspaceScan { root: string; repositories: RepoEntry[]; warnings: string[]; truncated: boolean }
export interface WorkspaceRepository { entry: RepoEntry; snapshot?: GitSnapshot; error?: string }
export interface WorkspaceOverview { scan: WorkspaceScan; repositories: WorkspaceRepository[] }
export interface WorkspaceFileEntry { path: string; name: string; type: 'directory' | 'file' | 'link' }
export interface WorkspaceDirectory { entries: WorkspaceFileEntry[]; truncated: boolean }
export interface WorkspacePushItem { repo: string; preview?: PushPreview; files: GitFile[]; error?: string }
export interface WorkspacePushPlan { id: string; includeChanges: boolean; items: WorkspacePushItem[] }
export interface WorkspaceProgress { root: string; repo: string; operation: 'fetch' | 'pull' | 'push'; status: 'running' | 'success' | 'failed' | 'skipped'; output: string; commitHash?: string }
export interface WorkspaceBatch { operation: 'fetch' | 'pull' | 'push'; repos: string[]; planId?: string; message?: string }
export type AppTheme = 'dark' | 'light' | 'sand' | 'sky' | 'mint' | 'lavender' | 'midnight' | 'nord' | 'forest' | 'rose' | 'darcula' | 'deep';
export type AppLanguage = 'en' | 'zh';
export type CloseBehavior = 'ask' | 'tray' | 'quit';
export interface WindowClosePrompt { id: string; kind: 'choice' | 'busy' }
export interface WindowCloseResponse { id: string; action: 'tray' | 'quit' | 'cancel'; remember: boolean }
export type UiFontSize = 'small' | 'normal' | 'large' | 'extraLarge';
export interface AppPreferences { language: AppLanguage; theme: AppTheme; gitPath: string; pullStrategy: 'ff-only' | 'merge' | 'rebase'; diffView: 'split' | 'unified'; codeFontSize: number; wordWrap: boolean; closeBehavior: CloseBehavior; uiFontSize: UiFontSize; uiFontFamily: string; uiFontFamilyCustom: string; codeFontFamily: string; codeFontFamilyCustom: string; commitTemplates: string[] }
export const DEFAULT_PREFERENCES: AppPreferences = { language: 'en', theme: 'darcula', gitPath: 'git', pullStrategy: 'ff-only', diffView: 'split', codeFontSize: 12, wordWrap: false, closeBehavior: 'ask', uiFontSize: 'normal', uiFontFamily: 'system', uiFontFamilyCustom: '', codeFontFamily: '', codeFontFamilyCustom: '', commitTemplates: ['feat: ', 'fix: ', 'docs: ', 'style: ', 'refactor: ', 'perf: ', 'test: ', 'chore: '] };
export interface AppSettings extends AppPreferences { repos: RepoEntry[]; lastRepo?: string; }
export interface IdentityFields { name: string; email: string }
export interface GitIdentity { local: IdentityFields; global: IdentityFields; effective: IdentityFields }
export interface GitIdentityUpdate extends IdentityFields { scope: 'local' | 'global' }
export interface RepositoryCredentials { username: string; secret: string }
export interface DesktopState { mode: 'main' | 'mini'; panel: 'changes' | 'push' | null; collapsed: boolean; expanded: boolean; direction: 'left' | 'right'; edge: 'left' | 'right' | 'top' | 'bottom' | null; frame: MiniFrame; repo: string; commits: GitCommit[]; busy: boolean; error: string; language: AppLanguage; theme: AppTheme; uiFontSize: UiFontSize }
export type DesktopCommand = 'mini' | 'tray' | 'restore' | 'refresh' | 'pull' | 'latest' | 'quit' | 'expand' | 'changes' | 'pushPreview' | 'closePanel';
export interface MiniFrame { x: number; y: number; width: number; height: number }
export type MiniQuery = GitQuery & { type: 'status' | 'pushPreview' | 'diff' | 'commitFiles' };
export type MiniAction = { type: 'commit'; commitFiles: CommitFileSelection[]; message: string } | { type: 'push'; expectedHead: string; expectedIndexTree: string; remote: string; ref: string; name: string; commitStaged: boolean; message: string };
export interface MiniBarApi {
  repositories(context: string): Promise<RepoEntry[]>;
  query<T = unknown>(repo: string, query: MiniQuery, requestKey?: string): Promise<T>;
  cancelQuery(requestKey: string): void;
  action(repo: string, action: MiniAction): Promise<ActionResult>;
  desktopState(): Promise<DesktopState>;
  desktopCommand(command: DesktopCommand): Promise<void>;
  onDesktopState(listener: (state: DesktopState) => void): () => void;
  onFrame(listener: (frame: MiniFrame) => void): () => void;
}
export interface GitVistaApi {
  resourceUsage(): Promise<ResourceUsage>;
  clearRuntimeCache(): Promise<ResourceUsage>;
  settings(): Promise<AppSettings>;
  setTheme(theme: AppTheme): Promise<void>;
  updatePreferences(preferences: AppPreferences): Promise<AppSettings>;
  onPreferencesChanged(listener: (preferences: AppPreferences) => void): () => void;
  windowClosePrompt(): Promise<WindowClosePrompt | null>;
  onWindowClosePrompt(listener: (prompt: WindowClosePrompt | null) => void): () => void;
  respondToWindowClose(response: WindowCloseResponse): Promise<void>;
  browseGitPath(): Promise<string | null>;
  testGitPath(gitPath: string): Promise<{ version: string }>;
  getGitIdentity(repo: string): Promise<GitIdentity>;
  setGitIdentity(repo: string, identity: GitIdentityUpdate): Promise<GitIdentity>;
  openRepository(path?: string, singleRepository?: boolean): Promise<RepoEntry | null>;
  openWorkspace(path?: string): Promise<RepoEntry | null>;
  workspaceOverview(root: string): Promise<WorkspaceOverview>;
  workspaceDirectory(root: string, relative?: string): Promise<WorkspaceDirectory>;
  workspaceFile(root: string, relative: string): Promise<string>;
  workspacePushPreview(root: string, repos: string[], includeChanges: boolean): Promise<WorkspacePushPlan>;
  workspaceBatch(root: string, request: WorkspaceBatch): Promise<WorkspaceProgress[]>;
  onWorkspaceProgress(listener: (progress: WorkspaceProgress) => void): () => void;
  forgetRepository(path: string): Promise<void>;
  cloneRepository(url: string, parent?: string, name?: string, credentials?: RepositoryCredentials): Promise<RepoEntry | null>;
  chooseDirectory(): Promise<string | null>;
  setRepositoryCredentials(repo: string, remote: string, credentials: RepositoryCredentials | null): Promise<void>;
  desktopState(): Promise<DesktopState>;
  desktopCommand(command: DesktopCommand): Promise<void>;
  onDesktopState(listener: (state: DesktopState) => void): () => void;
  onRepositoryRefresh(listener: () => void): () => void;
  initRepository(path?: string): Promise<RepoEntry | null>;
  query<T = unknown>(repo: string, query: GitQuery, requestKey?: string): Promise<T>;
  cancelQuery(requestKey: string): void;
  action(repo: string, action: GitAction): Promise<ActionResult>;
  exportPatch(repo: string, ref?: string): Promise<string | null>;
  revealPath(repo: string, relative?: string): Promise<void>;
  windowControl(action: 'minimize' | 'maximize' | 'close'): void;
  // 多平台同步工具
  monitorSnapshot(): Promise<MonitorSnapshot>;
  monitorRefresh(): Promise<MonitorSnapshot>;
  onMonitorChange(listener: () => void): () => void;
  syncConfig(): Promise<SyncConfig>;
  updateSyncConfig(patch: SyncConfigPatch): Promise<SyncConfig>;
  /** 弹出目录选择框；用户取消时返回 null。 */
  pickMonitorFolder(): Promise<string | null>;
  opLogEntries(): Promise<OpLogEntry[]>;
  clearOpLog(): Promise<void>;
  onOpLogEntry(listener: (event: OpLogEvent) => void): () => void;
  ignoreTemplates(): Promise<IgnoreTemplate[]>;
  previewInit(path: string, templateId: string | null): Promise<InitPreview>;
  initializeRepo(path: string, request: InitRequest): Promise<RepoEntry>;
  // 令牌与双平台同步
  syncTokens(): Promise<SyncTokensStatus>;
  setSyncToken(platform: Platform, username: string, token: string): Promise<SyncTokensStatus>;
  clearSyncToken(platform: Platform): Promise<SyncTokensStatus>;
  /** 用已保存的令牌请求平台 API，验证令牌是否有效；结果里不包含令牌本身。 */
  testSyncToken(platform: Platform): Promise<{ ok: boolean; login?: string; message?: string }>;
  /** 测试已保存的代理能否连通 GitHub。 */
  testSyncProxy(): Promise<ProxyTestResult>;
  /** 读取 Windows 系统代理与 Git 全局配置里的代理，供表单自动填入。 */
  detectSyncProxy(): Promise<DetectedProxy>;
  /** 设置此仓库单独的 GitHub 代理；proxy 为 null 表示恢复跟随全局。 */
  setSyncRepoProxy(repo: string, proxy: ProxySetting | null): Promise<SyncOverview>;
  /** 用已保存的平台令牌自动创建远程仓库，并绑定为该平台的远程。 */
  createSyncRemote(repo: string, platform: Platform, options: RemoteCreateOptions): Promise<SyncOverview>;
  /** 每条路径映射规则命中的仓库列表（设置页展示用）。 */
  rulesMatches(): Promise<{ rule: string; platforms: Platform[]; repos: string[] }[]>;
  syncOverview(repo: string): Promise<SyncOverview>;
  bindSyncRemotes(repo: string, binding: Partial<Record<Platform, RemoteBinding>>): Promise<SyncOverview>;
  unbindSyncRemote(repo: string, platform: Platform): Promise<SyncOverview>;
  runSync(plan: SyncPlan): Promise<SyncResult>;
  retrySyncPush(repo: string, platform: Platform, force: boolean): Promise<PushOutcome>;
  onSyncProgress(listener: (planId: string, step: SyncStep) => void): () => void;
  // 重复远程合并
  /** 扫描全部监控仓库（按路径排序），返回每个仓库的检测报告；读不出的仓库带 error。 */
  dedupScan(): Promise<{ repo: string; error?: string; report?: RepoDuplicateReport }[]>;
  /** 合并重复远程：保留 keep，移除 drops；remember 为真时记住决定。返回合并后的最新检测报告。 */
  dedupMerge(repo: string, keep: string, drops: string[], remember?: boolean): Promise<RepoDuplicateReport | undefined>;
  /** 「暂不合并」：把疑似相同组写入已知悉列表，后续不再询问（推送列表标注持续显示）。 */
  dedupDismiss(repo: string, host: string, path: string): Promise<void>;
}
declare global { interface Window { gitvista: GitVistaApi; gitvistaMini: MiniBarApi } }

export interface PushPreview { branch: string; remote: string; target: string; head: string; base: string; commits: GitCommit[]; files: { path: string; status: string }[]; total: number; indexTree?: string; stagedFiles?: GitFile[]; /** 仓库当前的全部远程，供推送预览里切换目标用。 */ remotes?: GitRemote[] }

export interface ResourceUsage {
  cacheBytes: number;
  httpCacheBytes: number;
  cacheBudgetBytes: number;
  settingsBytes: number;
  pendingCacheCleanup: boolean;
  processes: number;
  workingSetBytes: number;
  privateBytes: number;
  sampledAt: string;
}

// ===== 多平台同步工具：监控目录、平台绑定、操作日志、初始化向导 =====
export type Platform = 'github' | 'gitee';
export const PLATFORMS: Platform[] = ['github', 'gitee'];
export interface PushStateEntry { status: 'success' | 'failed'; commit: string; error?: string; updatedAt: string }
export interface PathRule { pathPattern: string; platforms: Platform[] }
export interface ProxySetting { type: 'http' | 'socks5'; host: string; port: number; enabled: boolean }
/** 单个仓库的平台绑定；manual 表示手动指定，优先于路径规则。 */
export interface RepoBinding { platforms: Platform[]; manual?: boolean; branches?: Partial<Record<Platform, string>>; /** 用户明确解除绑定的平台，即使存在同名远程也不再自动识别。 */ disabled?: Platform[]; /** 此仓库单独的 GitHub 代理；存在即覆盖全局（enabled=false 表示此仓库强制直连）。 */ proxy?: ProxySetting }
export interface SyncSettings { autoRefresh: boolean; autoRefreshMinutes: number; repoTimeoutSeconds: number; scanUntracked: boolean; watchGitDir: boolean; /** 发现重复远程时的处理策略：每次询问 / 自动保留约定名 / 只标记不处理。 */ duplicateRemotePolicy: DuplicateRemotePolicy }
/** 保存在 sync-config.json 中的工具配置；路径统一使用正斜杠。令牌本身不在这里，见凭证存储。 */
export interface SyncConfig {
  configVersion: 1;
  watchFolders: string[];
  rules: PathRule[];
  proxy: { github: ProxySetting };
  /** 键为仓库路径（Windows 下不区分大小写）。 */
  pushState: Record<string, Partial<Record<Platform, PushStateEntry>>>;
  repos: Record<string, RepoBinding>;
  /** 各平台令牌对应的用户名；令牌本身保存在系统钥匙串或加密文件中。 */
  usernames: Partial<Record<Platform, string>>;
  settings: SyncSettings;
  /** 键为 `${仓库路径键}|${归一化地址}`；记住的合并决定自动套用，不再询问。 */
  duplicateRemoteDecisions: Record<string, DuplicateRemoteDecision>;
  /** 已知悉（暂不合并）的疑似相同组；推送列表标注持续显示，可在设置中重新检查。 */
  dismissedSuspectGroups: DismissedSuspectGroup[];
  /** 关闭了重复远程检查的仓库路径。 */
  duplicateRemoteDisabledRepos: string[];
  /** 检测到未处理重复远程的仓库路径；合并完成后移除，监控列表据此显示「待处理」。 */
  duplicateRemotePendingRepos: string[];
}

// ===== 重复远程合并（Duplicate Remote Merge） =====
export type RemoteProtocol = 'https' | 'http' | 'ssh' | 'git' | 'local';
export type DuplicateRemotePolicy = 'ask' | 'keep-conventional' | 'skip';
/** 一次记住的合并决定：保留 keep，移除 remove 里的全部远程名。 */
export interface DuplicateRemoteDecision { keep: string; remove: string[] }
/** 已知悉、不再提示的疑似相同组（协议不同但主机与路径相同）。 */
export interface DismissedSuspectGroup { repoPath: string; host: string; path: string; dismissedAt: number }
export interface DuplicateRemoteMember { name: string; url: string; protocol: RemoteProtocol; platform?: Platform; /** 是否为约定名（github / gitee）。 */ conventional: boolean }
/** 归一化后地址相同的一组远程名。协议不同（suspect）时任何策略下都不会自动合并。 */
export interface DuplicateRemoteGroup {
  repoPath: string; host: string; path: string;
  members: DuplicateRemoteMember[];
  suspect: boolean;
  /** 该疑似相同组已被用户「暂不合并」。 */
  dismissed?: boolean;
  /** 用户记住的合并决定；存在时自动套用，不再询问。 */
  remembered?: DuplicateRemoteDecision;
  /** 当前分支上游指向的远程名；无上游时为空。 */
  upstreamRemote: string;
  currentBranch: string;
}
/** 一个仓库的重复远程检测报告：prompt 需要逐个询问，auto 可自动套用，suspects 用于推送列表标注。 */
export interface RepoDuplicateReport { prompt: DuplicateRemoteGroup[]; auto: DuplicateRemoteGroup[]; suspects: DuplicateRemoteGroup[] }
/** 设置面板对重复远程配置的局部修改；字段见 normalizeSyncConfig。 */
export interface DuplicateRemotePatch {
  policy?: DuplicateRemotePolicy;
  /** 删除一条记住的合并决定（键为 `${仓库路径键}|${归一化地址}`）。 */
  removeDecision?: string;
  /** 重新检查一条已知悉的疑似相同组（从已知悉列表移除）。 */
  recheckSuspect?: { repoPath: string; host: string; path: string };
  /** 关闭某仓库的重复远程检查。 */
  disableRepo?: string;
  /** 恢复某仓库的重复远程检查。 */
  enableRepo?: string;
}

// ===== 令牌与双平台同步 =====
export type SecretBackend = 'keychain' | 'file' | 'memory';
export interface TokenStatus { platform: Platform; username: string; hasToken: boolean }
export interface SyncTokensStatus { backend: SecretBackend; tokens: Record<Platform, TokenStatus> }
export type SyncErrorKind = 'auth' | 'network' | 'rejected' | 'large-file' | 'hook' | 'not-found' | 'conflict' | 'identity' | 'unknown';
export interface SyncFailure { kind: SyncErrorKind; message: string; hint: string; detail: string }
export interface SyncTargetRequest { platform: Platform; branch?: string }
/** 某个平台上将要推送的目标：远程名按约定就是平台名。 */
export interface SyncTarget { platform: Platform; remote: string; bound: boolean; url: string; branch: string; ahead: number | null; behind: number | null; firstPush: boolean; /** 尚未绑定远程，但路径映射规则建议绑定该平台。 */ ruleSuggested?: boolean; rule?: string; /** 远程地址的传输协议，推送列表中用于红绿标注（颜色不单独承载信息）。 */ protocol?: RemoteProtocol }
export interface SyncPreview {
  repo: string; branch: string; head: string; hasHead: boolean;
  /** 进行中的 Git 操作；非空时不允许同步。 */
  operation: string;
  /** 全部未提交改动，含未跟踪文件。 */
  files: GitFile[];
  indexTree: string; fingerprint: string;
  targets: SyncTarget[]; remotes: GitRemote[];
}
export interface SyncOverview { preview: SyncPreview; failures: Partial<Record<Platform, PushStateEntry>>; tokens: SyncTokensStatus; proxyEnabled: boolean; /** 此仓库单独的代理覆盖；null 表示跟随全局。 */ repoProxy: ProxySetting | null; /** 重复远程检测报告；仓库被排除（bare / 子模块 / 操作进行中 / 正在同步 / 已关闭检查 / 读取失败）时为空。 */ duplicates?: RepoDuplicateReport }
export interface SyncPlanTarget { platform: Platform; remote: string; branch: string; force: boolean }
export interface SyncPlan {
  id: string; repo: string; expectedHead: string; expectedIndexTree: string; expectedFingerprint: string;
  /** 推送前先拉取并变基。 */
  pull: boolean; message: string;
  targets: SyncPlanTarget[];
}
export type SyncStepKind = 'pull' | 'commit' | 'push';
export interface SyncStep { id: string; kind: SyncStepKind; platform?: Platform; status: 'pending' | 'running' | 'success' | 'failed' | 'skipped'; title: string; output: string; failure?: SyncFailure; commit?: string }
export interface SyncResult { steps: SyncStep[]; head: string }
export interface PushOutcome { ok: boolean; head: string; output: string; failure?: SyncFailure }
export interface RemoteBinding { url: string; branch?: string }

export interface RepoSummary {
  branch: string; upstream: string; ahead: number; behind: number;
  /** 尚无任何提交（刚 init 的仓库）。 */
  unborn: boolean;
  staged: number; unstaged: number; untracked: number; conflicts: number;
  /** 进行中的 Git 操作：merge / rebase / cherry-pick / revert / bisect / am。 */
  operation: string;
  remotes: GitRemote[]; platforms: Platform[]; gitDir: string;
  /** 子模块仓库：随父仓库管理，不参与一键同步。 */
  submodule: boolean;
}
export interface MonitoredRepo { path: string; name: string; folder: string; relative: string; summary?: RepoSummary; error?: string; updatedAt: string; pendingPush: Platform[]; /** 命中的路径映射规则（仅未手动绑定的仓库）。 */ ruleSource?: string; submodule?: boolean; /** 存在未处理的重复远程，待处理（关闭应用后仍保留，可继续处理）。 */ pendingDedup?: boolean }
export interface PlainFolder { path: string; name: string; folder: string }
export type MonitorRefreshReason = 'manual' | 'focus' | 'auto' | 'watch' | 'config';
export interface MonitorSnapshot {
  folders: { path: string; error?: string; truncated?: boolean; warnings?: string[] }[];
  repos: MonitoredRepo[];
  /** 监控目录下尚未初始化为仓库、且内部不含任何仓库的一级文件夹。 */
  plain: PlainFolder[];
  refreshing: boolean;
  lastRefreshAt: string;
}
export interface OpLogEntry {
  id: number; time: string; durationMs: number; cwd: string; args: string[];
  outcome: 'ok' | 'fail' | 'timeout' | 'aborted' | 'spawn-error'; code: number | null;
  kind: 'read' | 'write' | 'network'; stdout: string; stderr: string;
}
export type OpLogEvent = { type: 'entry'; entry: OpLogEntry } | { type: 'cleared' };
export interface IgnoreTemplate { id: string; name: string; description: string }
export interface InitPreviewEntry { name: string; files: number; bytes: number; warning?: string; sample: string[] }
/** 提示以中文句式为键，数字等参数单独给出，界面按当前语言填充。 */
export interface InitWarning { text: string; values?: number[] }
export interface InitPreview { entries: InitPreviewEntry[]; totalFiles: number; totalBytes: number; existingIgnore: boolean; truncated: boolean; warnings: InitWarning[] }
export interface InitRequest { templateId: string | null; include: string[]; message: string; remotes: Partial<Record<Platform, string>> }
export type SyncConfigPatch = { addFolder?: string; removeFolder?: string; settings?: Partial<SyncSettings>; proxy?: { github: ProxySetting }; rules?: PathRule[]; repoProxy?: { repo: string; proxy: ProxySetting | null }; duplicateRemote?: DuplicateRemotePatch };
export interface RemoteCreateOptions { name: string; isPrivate: boolean; description: string }
export interface RemoteCreateResult { ok: boolean; created: boolean; url?: string; message: string }
export interface DetectedProxy { found: boolean; source?: 'system' | 'git'; type: 'http' | 'socks5'; host: string; port: number }
export interface ProxyTestResult { ok: boolean; latencyMs?: number; message: string }
