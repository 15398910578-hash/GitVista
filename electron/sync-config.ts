/**
 * 同步工具的配置：监控目录、平台绑定、代理、推送状态等。
 *
 * 独立于 GitVista 的 settings.json，同样采用「写临时文件 + 原子替换」。
 * 路径统一存成正斜杠；Windows 下作为键的路径不区分大小写。
 */
import { EventEmitter } from 'node:events';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isValidRulePattern } from './path-rules';
import { PLATFORMS } from '../shared/types';
import type { DismissedSuspectGroup, DuplicateRemoteDecision, DuplicateRemotePolicy, Platform, ProxySetting, PushStateEntry, SyncConfig, SyncConfigPatch, SyncSettings } from '../shared/types';

export const MAX_WATCH_FOLDERS = 50;
export const DEFAULT_PROXY: ProxySetting = { type: 'http', host: '127.0.0.1', port: 7890, enabled: false };
export const DEFAULT_SYNC_SETTINGS: SyncSettings = { autoRefresh: false, autoRefreshMinutes: 5, repoTimeoutSeconds: 10, scanUntracked: false, watchGitDir: true, duplicateRemotePolicy: 'ask' };
const DUPLICATE_REMOTE_POLICIES: DuplicateRemotePolicy[] = ['ask', 'keep-conventional', 'skip'];

/** 统一成正斜杠；Windows 下盘符大写。 */
export function normalizePath(value: string): string {
  const resolved = path.resolve(value).replace(/\\/g, '/');
  return process.platform === 'win32' ? resolved.replace(/^[a-z]:/, match => match.toUpperCase()) : resolved;
}
/** 用作 Map / 配置键的路径：Windows 下不区分大小写。 */
export function pathKey(value: string): string {
  const normalized = normalizePath(value);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function isRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function validPlatforms(value: unknown): Platform[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const platforms = PLATFORMS.filter(platform => value.includes(platform));
  return platforms.length ? platforms : undefined;
}
function integer(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}
function port(value: unknown): number { return integer(value, DEFAULT_PROXY.port, 1, 65535); }

/** 代理设置的逐字段校验：类型、主机名、端口都有合法范围。 */
export function normalizeProxySetting(value: unknown): ProxySetting {
  if (!isRecord(value)) return { ...DEFAULT_PROXY };
  return {
    type: value.type === 'socks5' ? 'socks5' : 'http',
    host: typeof value.host === 'string' && /^[\w.:\-\[\]]{1,255}$/.test(value.host) ? value.host : DEFAULT_PROXY.host,
    port: port(value.port),
    enabled: value.enabled === true,
  };
}

export function emptySyncConfig(): SyncConfig {
  return { configVersion: 1, watchFolders: [], rules: [], proxy: { github: { ...DEFAULT_PROXY } }, pushState: {}, repos: {}, usernames: {}, settings: { ...DEFAULT_SYNC_SETTINGS }, duplicateRemoteDecisions: {}, dismissedSuspectGroups: [], duplicateRemoteDisabledRepos: [], duplicateRemotePendingRepos: [] };
}

/** 从磁盘读回的或渲染进程提交的内容一律视为不可信，逐字段校验后再使用。 */
export function normalizeSyncConfig(value: unknown): SyncConfig {
  const source = isRecord(value) ? value : {};
  const config = emptySyncConfig();
  const seen = new Set<string>();
  if (Array.isArray(source.watchFolders)) {
    for (const item of source.watchFolders) {
      if (typeof item !== 'string' || !path.isAbsolute(item) || /[\0\r\n]/.test(item)) continue;
      const folder = normalizePath(item);
      if (seen.has(pathKey(folder))) continue;
      seen.add(pathKey(folder));
      config.watchFolders.push(folder);
      if (config.watchFolders.length >= MAX_WATCH_FOLDERS) break;
    }
  }
  if (Array.isArray(source.rules)) {
    for (const item of source.rules) {
      if (!isRecord(item) || typeof item.pathPattern !== 'string' || !isValidRulePattern(item.pathPattern)) continue;
      const platforms = validPlatforms(item.platforms);
      if (platforms) config.rules.push({ pathPattern: normalizePath(item.pathPattern), platforms });
      if (config.rules.length >= 200) break;
    }
  }
  if (isRecord(source.proxy) && isRecord(source.proxy.github)) {
    config.proxy.github = normalizeProxySetting(source.proxy.github);
  }
  if (isRecord(source.pushState)) {
    for (const [repository, states] of Object.entries(source.pushState)) {
      if (typeof repository !== 'string' || !path.isAbsolute(repository) || !isRecord(states) || Object.keys(config.pushState).length >= 500) continue;
      const entry: Partial<Record<Platform, PushStateEntry>> = {};
      for (const platform of PLATFORMS) {
        const state = states[platform];
        if (!isRecord(state) || (state.status !== 'success' && state.status !== 'failed') || typeof state.commit !== 'string' || typeof state.updatedAt !== 'string') continue;
        entry[platform] = { status: state.status, commit: state.commit.slice(0, 64), updatedAt: state.updatedAt, ...(typeof state.error === 'string' ? { error: state.error.slice(0, 1000) } : {}) };
      }
      if (Object.keys(entry).length) config.pushState[pathKey(repository)] = entry;
    }
  }
  if (isRecord(source.repos)) {
    for (const [repository, binding] of Object.entries(source.repos)) {
      if (typeof repository !== 'string' || !path.isAbsolute(repository) || !isRecord(binding) || Object.keys(config.repos).length >= 2000) continue;
      const platforms = validPlatforms(binding.platforms) || [];
      const disabled = Array.isArray(binding.disabled) ? PLATFORMS.filter(platform => (binding.disabled as unknown[]).includes(platform)) : [];
      const branches: Partial<Record<Platform, string>> = {};
      if (isRecord(binding.branches)) for (const platform of PLATFORMS) {
        const value = binding.branches[platform];
        // 目标分支只接受普通的分支名；真正的格式校验交给 git check-ref-format。
        if (typeof value === 'string' && value.trim() && value.length <= 200 && !/[\s\0~^:?*[\\\]]/.test(value) && !value.startsWith('-') && !value.startsWith('/') && !value.includes('@{') && !value.includes('//') && !value.endsWith('/') && !value.endsWith('.lock')) branches[platform] = value.trim();
      }
      if (platforms.length || disabled.length || isRecord(binding.proxy)) {
        config.repos[pathKey(repository)] = { platforms, ...(binding.manual === true ? { manual: true } : {}), ...(Object.keys(branches).length ? { branches } : {}), ...(disabled.length ? { disabled } : {}), ...(isRecord(binding.proxy) ? { proxy: normalizeProxySetting(binding.proxy) } : {}) };
      }
    }
  }
  if (isRecord(source.usernames)) {
    for (const platform of PLATFORMS) {
      const value = source.usernames[platform];
      if (typeof value === 'string' && value && value.length <= 128) config.usernames[platform] = value;
    }
  }
  // ===== 重复远程合并：记住的决定、已知悉的疑似相同组、关闭检查与待处理仓库 =====
  if (isRecord(source.duplicateRemoteDecisions)) {
    for (const [decisionKey, decision] of Object.entries(source.duplicateRemoteDecisions)) {
      if (!isRecord(decision) || Object.keys(config.duplicateRemoteDecisions).length >= 2000) continue;
      // 键形如 `${仓库路径}|${归一化地址}`，两段都必须存在；仓库段必须是绝对路径。
      const separator = decisionKey.indexOf('|');
      if (separator <= 0) continue;
      if (!path.isAbsolute(decisionKey.slice(0, separator))) continue;
      const keep = typeof decision.keep === 'string' && decision.keep ? decision.keep : '';
      const remove = Array.isArray(decision.remove) ? decision.remove.filter((name): name is string => typeof name === 'string' && !!name && name.length <= 128).slice(0, 10) : [];
      if (keep && remove.length && remove.every(name => name !== keep)) config.duplicateRemoteDecisions[decisionKey] = { keep, remove };
    }
  }
  if (Array.isArray(source.dismissedSuspectGroups)) {
    for (const item of source.dismissedSuspectGroups) {
      if (!isRecord(item) || typeof item.repoPath !== 'string' || !path.isAbsolute(item.repoPath) || typeof item.host !== 'string' || !item.host || typeof item.path !== 'string') continue;
      if (config.dismissedSuspectGroups.length >= 1000) break;
      const entry: DismissedSuspectGroup = { repoPath: normalizePath(item.repoPath), host: item.host.slice(0, 255), path: item.path.slice(0, 2048), dismissedAt: typeof item.dismissedAt === 'number' && Number.isFinite(item.dismissedAt) && item.dismissedAt > 0 ? item.dismissedAt : Date.now() };
      if (!config.dismissedSuspectGroups.some(existing => pathKey(existing.repoPath) === pathKey(entry.repoPath) && existing.host === entry.host && existing.path === entry.path)) config.dismissedSuspectGroups.push(entry);
    }
  }
  for (const field of ['duplicateRemoteDisabledRepos', 'duplicateRemotePendingRepos'] as const) {
    if (!Array.isArray(source[field])) continue;
    const seen = new Set<string>();
    for (const item of source[field]) {
      if (typeof item !== 'string' || !path.isAbsolute(item) || seen.size >= 2000) continue;
      const key = pathKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      config[field].push(normalizePath(item));
    }
  }
  if (isRecord(source.settings)) {
    const settings = source.settings;
    config.settings = {
      autoRefresh: settings.autoRefresh === true,
      autoRefreshMinutes: integer(settings.autoRefreshMinutes, DEFAULT_SYNC_SETTINGS.autoRefreshMinutes, 1, 120),
      repoTimeoutSeconds: integer(settings.repoTimeoutSeconds, DEFAULT_SYNC_SETTINGS.repoTimeoutSeconds, 3, 120),
      scanUntracked: settings.scanUntracked === true,
      watchGitDir: settings.watchGitDir !== false,
      duplicateRemotePolicy: DUPLICATE_REMOTE_POLICIES.includes(settings.duplicateRemotePolicy as DuplicateRemotePolicy) ? settings.duplicateRemotePolicy as DuplicateRemotePolicy : DEFAULT_SYNC_SETTINGS.duplicateRemotePolicy,
    };
  }
  return config;
}

/** 只接受同步设置里的已知字段，且逐项校验取值范围。 */
export function normalizeSyncSettings(value: unknown): Partial<SyncSettings> {
  if (!isRecord(value)) return {};
  const merged = normalizeSyncConfig({ settings: { ...DEFAULT_SYNC_SETTINGS, ...value } }).settings;
  const patch: Partial<SyncSettings> = {};
  if (typeof value.autoRefresh === 'boolean') patch.autoRefresh = merged.autoRefresh;
  if (value.autoRefreshMinutes !== undefined) patch.autoRefreshMinutes = merged.autoRefreshMinutes;
  if (value.repoTimeoutSeconds !== undefined) patch.repoTimeoutSeconds = merged.repoTimeoutSeconds;
  if (typeof value.scanUntracked === 'boolean') patch.scanUntracked = merged.scanUntracked;
  if (typeof value.watchGitDir === 'boolean') patch.watchGitDir = merged.watchGitDir;
  if (value.duplicateRemotePolicy !== undefined) patch.duplicateRemotePolicy = merged.duplicateRemotePolicy;
  return patch;
}

export class SyncConfigStore extends EventEmitter {
  private config: SyncConfig = emptySyncConfig();
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string) { super(); }

  get current(): SyncConfig { return this.config; }

  async load(): Promise<SyncConfig> {
    try {
      this.config = normalizeSyncConfig(JSON.parse(await fs.readFile(this.file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        // 配置损坏时先把原文件挪开再重建，不能让一个坏文件挡住应用启动。
        await fs.copyFile(this.file, `${this.file}.corrupt-${Date.now()}`).catch(() => undefined);
        this.config = emptySyncConfig();
      }
    }
    return this.config;
  }

  /** 所有修改排队执行，每次修改都会整体写盘一次，避免并发写坏文件。 */
  update<T>(mutate: (draft: SyncConfig) => T): Promise<{ result: T; config: SyncConfig }> {
    const task = this.queue.catch(() => undefined).then(async () => {
      const draft = structuredClone(this.config);
      const result = mutate(draft);
      const config = normalizeSyncConfig(draft);
      await this.write(config);
      this.config = config;
      this.emit('change', config);
      return { result, config };
    });
    this.queue = task.then(() => undefined, () => undefined);
    return task;
  }

  apply(patch: SyncConfigPatch): Promise<SyncConfig> {
    return this.update(draft => {
      if (patch.addFolder !== undefined) {
        const folder = normalizePath(patch.addFolder);
        if (!draft.watchFolders.some(item => pathKey(item) === pathKey(folder))) draft.watchFolders.push(folder);
      }
      if (patch.removeFolder !== undefined) draft.watchFolders = draft.watchFolders.filter(item => pathKey(item) !== pathKey(patch.removeFolder!));
      if (patch.settings) Object.assign(draft.settings, normalizeSyncSettings(patch.settings));
      if (patch.proxy) draft.proxy.github = normalizeProxySetting(patch.proxy.github);
      if (patch.rules) draft.rules = patch.rules;
      if (patch.repoProxy) {
        const repoKeyValue = pathKey(patch.repoProxy.repo);
        if (!path.isAbsolute(patch.repoProxy.repo)) throw new Error('请选择有效的仓库目录。');
        if (patch.repoProxy.proxy === null) { const current = draft.repos[repoKeyValue]; if (current) delete current.proxy; }
        else draft.repos[repoKeyValue] = { ...(draft.repos[repoKeyValue] || { platforms: [] }), proxy: normalizeProxySetting(patch.repoProxy.proxy) };
      }
      if (patch.duplicateRemote) {
        const change = patch.duplicateRemote;
        if (change.policy !== undefined) {
          if (!DUPLICATE_REMOTE_POLICIES.includes(change.policy)) throw new Error('重复远程策略不正确。');
          draft.settings.duplicateRemotePolicy = change.policy;
        }
        if (change.removeDecision !== undefined) delete draft.duplicateRemoteDecisions[change.removeDecision];
        if (change.recheckSuspect) {
          const { repoPath, host, path: suspectPath } = change.recheckSuspect;
          if (typeof repoPath !== 'string' || !path.isAbsolute(repoPath) || typeof host !== 'string' || !host || typeof suspectPath !== 'string') throw new Error('请选择有效的仓库目录。');
          draft.dismissedSuspectGroups = draft.dismissedSuspectGroups.filter(item => !(pathKey(item.repoPath) === pathKey(repoPath) && item.host === host && item.path === suspectPath));
        }
        if (change.disableRepo !== undefined) {
          if (typeof change.disableRepo !== 'string' || !path.isAbsolute(change.disableRepo)) throw new Error('请选择有效的仓库目录。');
          const repoKeyValue = pathKey(change.disableRepo);
          if (!draft.duplicateRemoteDisabledRepos.some(item => pathKey(item) === repoKeyValue)) draft.duplicateRemoteDisabledRepos.push(normalizePath(change.disableRepo));
        }
        if (change.enableRepo !== undefined) {
          if (typeof change.enableRepo !== 'string' || !path.isAbsolute(change.enableRepo)) throw new Error('请选择有效的仓库目录。');
          draft.duplicateRemoteDisabledRepos = draft.duplicateRemoteDisabledRepos.filter(item => pathKey(item) !== pathKey(change.enableRepo!));
        }
      }
    }).then(value => value.config);
  }

  private async write(config: SyncConfig): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(config, null, 2), 'utf8');
    // Windows 上 rename 可能被杀毒软件或同步盘短暂占用，重试几次再放弃。
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(temporary, this.file); return; }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code || '';
        if (attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(code)) {
          await fs.rm(temporary, { force: true }).catch(() => undefined);
          throw new Error(`无法保存同步配置：${(error as Error).message}`);
        }
        await new Promise(resolve => setTimeout(resolve, 60 * (attempt + 1)));
      }
    }
  }
}
