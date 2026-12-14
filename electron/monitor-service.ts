/**
 * 监控目录：持续关注若干根目录下的所有 Git 仓库。
 *
 * 扫描与状态读取全部异步、分批执行，不占用界面；单个仓库的状态读取有独立超时，
 * 超时或损坏的仓库标为「异常」，不会卡住其余仓库。结果缓存在内存里，
 * 并通过监听各仓库 .git 目录的变化触发单仓库刷新，代替全量轮询。
 */
import { EventEmitter } from 'node:events';
import { watch, promises as fs, type FSWatcher } from 'node:fs';
import path from 'node:path';
import * as git from './git-service';
import { discoverRepositories, hasGitMarker, isSkippedFolder, workspaceDirectory } from './workspace-service';
import { matchPathRules } from './path-rules';
import { pathKey } from './sync-config';
import { PLATFORMS } from '../shared/types';
import type { MonitorRefreshReason, MonitorSnapshot, MonitoredRepo, PlainFolder, Platform, RepoEntry, SyncConfig } from '../shared/types';

/** 每批同时扫描的监控目录数。 */
const SCAN_BATCH = 3;
/** 每批同时读取状态的仓库数：每个仓库约 5 个 Git 进程，而全局进程上限是 6。 */
const STATUS_BATCH = 3;
/** .git 目录变化后的去抖时间：短时间内的连续事件合并成一次刷新，但任何事件都不会被丢弃。 */
const WATCH_DEBOUNCE = 600;
/** 单个仓库读取出错后，隔多久重新扫描一次目录（仓库可能已被移动或删除）。 */
const RESCAN_DELAY = 2000;
const BROKEN_REPOSITORY = '不是有效的 Git 仓库，或 .git 已损坏';

interface Discovered { entry: RepoEntry; folder: string; root: string }
interface Watcher { watcher: FSWatcher; gitDir: string; timer?: NodeJS.Timeout }

/** 把 Git 层的错误整理成适合放在仓库列表里的一句话。 */
function friendlyError(error: unknown, timeoutSeconds: number): string {
  const message = (error as Error).message || String(error);
  if (message.startsWith('Git 操作超时')) return `读取超时（${timeoutSeconds} 秒），仓库可能过大、被占用或需要凭据交互`;
  if (/not a git repository|gitdir|unable to access|无法确认/i.test(message)) return '不是有效的 Git 仓库，或 .git 已损坏';
  const detail = message.replace(/^Git 操作失败（[^）]*）：/, '').trim();
  return `读取失败：${detail.slice(0, 300)}`;
}

async function looksBare(directory: string): Promise<boolean> {
  const names = await fs.readdir(directory).catch(() => [] as string[]);
  return ['HEAD', 'objects', 'refs'].every(name => names.includes(name));
}

export class MonitorService extends EventEmitter {
  private repos = new Map<string, MonitoredRepo>();
  private plain: PlainFolder[] = [];
  private folders: MonitorSnapshot['folders'] = [];
  private refreshing = false;
  private running: Promise<MonitorSnapshot> | undefined;
  private queued = false;
  private lastRefreshAt = '';
  private watchers = new Map<string, Watcher>();
  private rescans = new Map<string, NodeJS.Timeout>();

  /** config 始终返回当前配置，刷新时再读取，避免配置变更后用到旧值。 */
  constructor(private readonly config: () => SyncConfig) { super(); }

  snapshot(): MonitorSnapshot {
    const config = this.config();
    const order = new Map(config.watchFolders.map((folder, index) => [pathKey(folder), index] as const));
    const repos = [...this.repos.values()].map(repo => ({ ...repo, pendingPush: pendingPlatforms(config, repo.path), pendingDedup: config.duplicateRemotePendingRepos.some(item => pathKey(item) === pathKey(repo.path)) || undefined }));
    repos.sort((left, right) => (order.get(pathKey(left.folder)) ?? 0) - (order.get(pathKey(right.folder)) ?? 0) || left.relative.localeCompare(right.relative, 'zh-Hans-CN', { numeric: true }));
    return {
      folders: this.folders.map(folder => ({ ...folder })), repos, plain: this.plain.map(folder => ({ ...folder })),
      refreshing: this.refreshing, lastRefreshAt: this.lastRefreshAt,
    };
  }

  /** 全量刷新。刷新进行中再次调用会合并为「结束后再刷一次」，并返回同一个 Promise。 */
  refresh(reason: MonitorRefreshReason): Promise<MonitorSnapshot> {
    if (this.running) { this.queued = true; return this.running; }
    this.refreshing = true;
    this.emit('change');
    this.running = (async () => {
      try {
        do { this.queued = false; await this.refreshOnce(); } while (this.queued);
      } finally {
        this.running = undefined;
        this.refreshing = false;
        this.lastRefreshAt = new Date().toISOString();
        this.emit('change');
      }
      return this.snapshot();
    })();
    return this.running;
  }

  /** 只刷新一个仓库的状态；它已不在监控范围内时返回 undefined。 */
  async refreshRepo(target: string, reason: MonitorRefreshReason = 'manual'): Promise<MonitoredRepo | undefined> {
    const key = pathKey(target);
    const repo = this.repos.get(key);
    if (!repo) return undefined;
    if (this.refreshing) return repo;
    await this.summarize(repo);
    if (repo.error && reason !== 'config') this.scheduleRescan();
    this.emit('change');
    return repo;
  }

  dispose(): void {
    for (const watcher of this.watchers.values()) { clearTimeout(watcher.timer); void watcher.watcher.close(); }
    this.watchers.clear();
    for (const timer of this.rescans.values()) clearTimeout(timer);
    this.rescans.clear();
  }

  /** 配置（绑定、推送结果）变化后通知界面重新读取列表。 */
  notify(): void { this.emit('change'); }

  private emitChange(): void { this.emit('change'); }

  private scheduleRescan(): void {
    if (this.rescans.size || this.running) return;
    const timer = setTimeout(() => { this.rescans.delete('rescan'); void this.refresh('watch').catch(() => undefined); }, RESCAN_DELAY);
    this.rescans.set('rescan', timer);
  }

  private async refreshOnce(): Promise<void> {
    const folders = this.config().watchFolders;
    const discovered = new Map<string, Discovered>();
    // 带 .git 标记却打不开的目录：保留在列表里并标为异常，而不是让用户以为仓库不见了。
    const broken = new Set<string>();
    const nextFolders: MonitorSnapshot['folders'] = [];
    const plain: PlainFolder[] = [];
    // 1) 分批扫描监控目录，识别其中的仓库与尚未初始化的文件夹。
    for (let index = 0; index < folders.length; index += SCAN_BATCH) {
      await Promise.all(folders.slice(index, index + SCAN_BATCH).map(async folder => {
        try {
          const root = await workspaceDirectory(folder);
          const scan = await discoverRepositories(root);
          for (const entry of scan.repositories) discovered.set(pathKey(entry.path), { entry, folder, root: scan.root });
          const unreadable = await this.recoverBroken(scan, folder, discovered, broken);
          nextFolders.push({ path: folder, ...(scan.truncated ? { truncated: true } : {}), ...(unreadable.length ? { warnings: unreadable } : {}) });
          plain.push(...await this.plainFolders(folder, scan.root, scan.repositories.map(entry => pathKey(entry.path))));
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          nextFolders.push({ path: folder, error: code === 'ENOENT' ? '目录不存在或已被移走' : (error as Error).message });
        }
      }));
    }
    // 2) 与上一次的结果对账：保留已有状态，新增的稍后读取，消失的直接移除。
    const previous = this.repos;
    const next = new Map<string, MonitoredRepo>();
    for (const [key, found] of discovered) {
      const relative = found.entry.path.slice(found.root.replace(/[\\/]+$/, '').length + 1).replace(/\\/g, '/') || '.';
      const old = previous.get(key);
      const repo: MonitoredRepo = old ? { ...old, folder: found.folder, relative, submodule: found.entry.submodule } : { path: found.entry.path, name: found.entry.name, folder: found.folder, relative, pendingPush: [], updatedAt: '', submodule: found.entry.submodule };
      if (broken.has(key)) { repo.summary = undefined; repo.error = BROKEN_REPOSITORY; }
      else delete repo.error; // 仓库恢复后清掉旧异常，下面重新读取状态。
      next.set(key, repo);
    }
    this.repos = next;
    this.folders = nextFolders.sort(this.byConfigOrder(folders, folder => folder.path));
    this.plain = plain.sort(this.byConfigOrder(folders, item => item.folder));
    this.emitChange();
    // 3) 分批读取状态，每批结束就通知界面，仓库很多时可以渐进显示。
    const repos = [...this.repos.values()].filter(repo => !repo.error);
    for (let index = 0; index < repos.length; index += STATUS_BATCH) {
      await Promise.all(repos.slice(index, index + STATUS_BATCH).map(repo => this.summarize(repo)));
      this.emitChange();
    }
    this.reconcileWatchers();
  }

  /** 扫描是并发进行的，展示顺序按配置里的顺序排，而不是按谁先扫完。 */
  private byConfigOrder<T>(order: string[], key: (item: T) => string): (left: T, right: T) => number {
    const rank = (value: string) => { const index = order.findIndex(item => pathKey(item) === pathKey(value)); return index < 0 ? order.length : index; };
    return (left, right) => rank(key(left)) - rank(key(right));
  }

  /** 扫描器遇到打不开的仓库只记一条警告；这里把其中带 .git 标记的目录找回来，作为「异常」仓库显示。 */
  private async recoverBroken(scan: { root: string; warnings: string[] }, folder: string, discovered: Map<string, Discovered>, broken: Set<string>): Promise<string[]> {
    const unreadable: string[] = [];
    for (const warning of scan.warnings) {
      const separator = warning.indexOf(': ');
      const candidate = path.resolve(scan.root, separator < 0 ? '.' : warning.slice(0, separator));
      const key = pathKey(candidate);
      if (discovered.has(key) || !(await hasGitMarker(candidate).catch(() => false))) { unreadable.push(warning); continue; }
      discovered.set(key, { entry: { path: candidate, name: path.basename(candidate), lastOpened: '' }, folder, root: scan.root });
      broken.add(key);
    }
    return unreadable;
  }

  /** 监控目录下的一级文件夹：不是仓库、内部也没有任何仓库的，才作为可初始化的对象列出。 */
  private async plainFolders(folder: string, root: string, repositories: string[]): Promise<PlainFolder[]> {
    const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
    const result: PlainFolder[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || isSkippedFolder(entry.name)) continue;
      const full = path.join(root, entry.name);
      const key = pathKey(full);
      // 内部含有仓库的文件夹只是「容器」，不是待初始化的项目。
      if (repositories.some(repository => repository === key || repository.startsWith(key + '/'))) continue;
      if (await hasGitMarker(full).catch(() => false)) continue;
      // 裸仓库没有 .git 标记，只能靠目录结构识别；识别后跳过，不提供初始化。
      if (await looksBare(full)) continue;
      result.push({ path: full, name: entry.name, folder });
    }
    return result;
  }

  private async summarize(repo: MonitoredRepo): Promise<void> {
    const settings = this.config().settings;
    const key = pathKey(repo.path);
    const started = Date.now();
    try {
      const summary = await git.repositorySummary(repo.path, { timeout: settings.repoTimeoutSeconds * 1000, untracked: settings.scanUntracked });
      const binding = this.config().repos[key];
      // 路径映射规则：未手动绑定的仓库自动套用规则命中的平台（意图平台，不创建远程）。
      const ruleMatch = matchPathRules(this.config().rules, repo.path);
      // 用户明确解除绑定的平台不再显示，即使仓库里还留着同名远程。
      const bound = new Set(binding ? [...summary.platforms.filter(platform => !binding.disabled?.includes(platform)), ...binding.platforms] : summary.platforms);
      const manual = binding?.manual === true;
      if (ruleMatch && !manual) { ruleMatch.platforms.forEach(platform => bound.add(platform)); repo.ruleSource = ruleMatch.rule; }
      else delete repo.ruleSource;
      // 平台顺序固定为 GitHub、Gitee，不受远端字母序影响。
      const platforms = PLATFORMS.filter(platform => bound.has(platform) && !binding?.disabled?.includes(platform));
      repo.summary = { ...summary, platforms };
      delete repo.error;
    } catch (error) {
      repo.summary = undefined;
      repo.error = friendlyError(error, settings.repoTimeoutSeconds);
    }
    repo.updatedAt = new Date(started).toISOString();
    this.emit('repo', repo);
  }

  private reconcileWatchers(): void {
    const wanted = new Map<string, string>();
    if (this.config().settings.watchGitDir) {
      for (const [key, repo] of this.repos) if (repo.summary?.gitDir) wanted.set(key, repo.summary.gitDir);
    }
    for (const [key, existing] of this.watchers) {
      if (wanted.get(key) === existing.gitDir) continue;
      clearTimeout(existing.timer);
      void existing.watcher.close();
      this.watchers.delete(key);
    }
    for (const [key, gitDir] of wanted) {
      if (this.watchers.has(key)) continue;
      try {
        const watcher = watch(gitDir, { recursive: true }, () => this.onGitChange(key));
        watcher.on('error', () => {
          const current = this.watchers.get(key);
          if (current?.watcher === watcher) { clearTimeout(current.timer); this.watchers.delete(key); }
          void watcher.close();
        });
        this.watchers.set(key, { watcher, gitDir });
      } catch { /* 目录无法监听时退回到手动与聚焦刷新。 */ }
    }
  }

  private onGitChange(key: string): void {
    const existing = this.watchers.get(key);
    if (!existing) return;
    clearTimeout(existing.timer);
    existing.timer = setTimeout(() => {
      const repo = this.repos.get(key);
      // 状态读取本身不写 .git（GIT_OPTIONAL_LOCKS=0），所以这里不需要担心自我触发；
      // 全量刷新进行中时由它负责读取最新状态。
      if (!repo || this.refreshing) return;
      void this.refreshRepo(repo.path, 'watch').catch(() => undefined);
    }, WATCH_DEBOUNCE);
  }
}

/** 配置里记录为「推送失败」的平台，仓库列表上持续显示待重试标识。 */
function pendingPlatforms(config: SyncConfig, repoPath: string): Platform[] {
  const states = config.pushState[pathKey(repoPath)];
  if (!states) return [];
  return PLATFORMS.filter(platform => states[platform]?.status === 'failed');
}
