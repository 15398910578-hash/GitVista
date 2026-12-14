/**
 * 重复远程合并（Duplicate Remote Merge）的编排层：归一化分组、策略、检测与合并编排。
 *
 * 分组、默认保留名等纯函数在这里导出，便于单测；
 * 合并的事务本体在 git-service.mergeDuplicateRemotes（serialized 写入队列内），这里不直接改仓库，
 * 只负责「检测 → 询问 → 记忆 → 执行 → 更新配置」的串接。
 */
import * as git from './git-service';
import { normalizePath, pathKey, SyncConfigStore } from './sync-config';
import type { DuplicateRemoteGroup, DuplicateRemoteMember, DuplicateRemotePolicy, RepoDuplicateReport, RemoteProtocol, SyncConfigPatch } from '../shared/types';

export interface RemoteNameUrl { name: string; url: string }

/**
 * 归一化分组：比较键只含「主机 + 路径」（协议、端口、用户名、凭据都不参与），
 * 任一组内远程名数量 ≥ 2 即为重复组；组内协议多于一种时标记为「疑似相同」，
 * 疑似相同的组任何策略下都不会自动合并，必须用户逐次确认。
 * 名字相近但地址不同（如 gitee / gitee-a / gitee-b 指向不同仓库）不会被前缀匹配误分组。
 */
export function groupDuplicateRemotes(repoPath: string, remotes: RemoteNameUrl[]): DuplicateRemoteGroup[] {
  const buckets = new Map<string, { host: string; path: string; members: DuplicateRemoteMember[]; protocols: Set<RemoteProtocol> }>();
  for (const remote of remotes) {
    const url = (remote.url || '').trim();
    if (!url) continue;
    const normalized = git.normalizeRemoteUrlKey(url);
    const bucket = buckets.get(normalized.key) || { host: normalized.host, path: normalized.path, members: [], protocols: new Set<RemoteProtocol>() };
    bucket.members.push({ name: remote.name, url: git.cleanError(url), protocol: normalized.protocol, platform: git.detectPlatform(url), conventional: remote.name === 'github' || remote.name === 'gitee' });
    bucket.protocols.add(normalized.protocol);
    buckets.set(normalized.key, bucket);
  }
  const groups: DuplicateRemoteGroup[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.members.length < 2) continue;
    // 组内成员按名字排序，弹窗里「保留 A / 保留 B」的顺序保持稳定。
    bucket.members.sort((left, right) => left.name.localeCompare(right.name));
    groups.push({ repoPath, host: bucket.host, path: bucket.path, members: bucket.members, suspect: bucket.protocols.size > 1, upstreamRemote: '', currentBranch: '' });
  }
  return groups;
}

/** 弹窗默认保留名（4.3）：约定名优先，其次当前上游指向的远程名；两者都不满足时取字典序第一个且不设主按钮。 */
export function keepChoice(group: DuplicateRemoteGroup): { name: string; primary: boolean } {
  const conventional = group.members.find(member => member.conventional);
  if (conventional) return { name: conventional.name, primary: true };
  const upstream = group.members.find(member => member.name === group.upstreamRemote);
  if (upstream) return { name: upstream.name, primary: true };
  return { name: [...group.members].map(member => member.name).sort()[0], primary: false };
}

/** 记住的合并决定 / 已知悉疑似组的键：`${仓库路径键}|${主机}|${路径}`。 */
export function decisionKeyOf(repoKey: string, group: { host: string; path: string }): string {
  return `${repoKey}|${group.host}|${group.path}`;
}

/** 设置面板对重复远程配置的局部修改类型从 patch 上取，保持单一来源。 */
export type DuplicateRemoteChange = NonNullable<SyncConfigPatch['duplicateRemote']>;

/** 由 main 注入：仓库是否正在一键同步（正在同步的不提示）、当前监控列表的全部仓库路径。 */
export interface DuplicateRemoteDeps {
  isRunning: (repoPath: string) => boolean;
  repos: () => string[];
}

export class DuplicateRemoteService {
  private deps: DuplicateRemoteDeps = { isRunning: () => false, repos: () => [] };

  constructor(private readonly config: SyncConfigStore) {}

  setDeps(deps: DuplicateRemoteDeps): void { this.deps = deps; }

  private get policy(): DuplicateRemotePolicy {
    return this.config.current.settings.duplicateRemotePolicy;
  }

  /**
   * 检测一个仓库的重复远程。
   * 排除条件（返回 undefined，一律不提示）：关闭检查、正在同步、bare、子模块、
   * 存在进行中的 merge / rebase 等操作、远程列表读不出来（权限、损坏；命令本身已进操作日志）。
   */
  async detect(repoPath: string): Promise<RepoDuplicateReport | undefined> {
    const current = this.config.current;
    const key = pathKey(repoPath);
    if (current.duplicateRemoteDisabledRepos.some(item => pathKey(item) === key)) return undefined;
    if (this.deps.isRunning(repoPath)) return undefined;
    let summary;
    try {
      summary = await git.repositorySummary(repoPath);
    } catch {
      return undefined; // bare / 损坏 / 权限不足：不提示，读远程的命令已进操作日志。
    }
    if (summary.operation || summary.submodule) return undefined;
    const groups = groupDuplicateRemotes(repoPath, summary.remotes.map(remote => ({ name: remote.name, url: remote.fetch || remote.push })));
    for (const group of groups) {
      group.currentBranch = summary.branch;
      // 上游形如 `远程名/分支名`；分离 HEAD 时为空。
      group.upstreamRemote = (summary.upstream || '').split('/')[0] || '';
      if (group.suspect && current.dismissedSuspectGroups.some(item => pathKey(item.repoPath) === key && item.host === group.host && item.path === group.path)) group.dismissed = true;
      const remembered = current.duplicateRemoteDecisions[decisionKeyOf(key, group)];
      // 疑似相同组永不自动套用记住的决定：协议不同必须每次确认。
      if (remembered && !group.suspect) group.remembered = remembered;
    }
    // 分类：prompt 逐个询问；auto 自动套用（已记住的决定或 keep-conventional 策略）；suspects 供推送列表标注。
    // ask 询问全部未解决的组；keep-conventional 只询问疑似相同组（常规组自动保留约定名）；skip 只标记。
    // 疑似相同组在任何策略下都不自动合并，keep-conventional 下也要弹窗。
    const prompt = this.policy === 'skip' ? [] : groups.filter(group => !group.dismissed && !group.remembered && (this.policy === 'ask' || group.suspect));
    const auto = groups.filter(group => !group.suspect && !group.dismissed && !!group.remembered);
    if (this.policy === 'keep-conventional') {
      for (const group of groups) {
        if (group.suspect || group.dismissed || group.remembered) continue;
        if (group.members.some(member => member.conventional)) auto.push(group);
      }
    }
    const report: RepoDuplicateReport = { prompt, auto, suspects: groups.filter(group => group.suspect) };
    // 待处理标记：还有未已知悉的重复组就标记——skip 策略「只标记，不处理」也依赖这个标记。
    await this.updatePending(repoPath, groups.some(group => !group.dismissed));
    return report;
  }

  /** 待处理标记只在实际发生变化时写盘；监控列表据此显示「待处理」，重启后仍可继续处理。 */
  private async updatePending(repoPath: string, pending: boolean): Promise<void> {
    const key = pathKey(repoPath);
    const has = this.config.current.duplicateRemotePendingRepos.some(item => pathKey(item) === key);
    if (has === pending) return;
    await this.config.update(draft => {
      const exists = draft.duplicateRemotePendingRepos.some(item => pathKey(item) === key);
      if (pending && !exists) draft.duplicateRemotePendingRepos.push(normalizePath(repoPath));
      if (!pending) draft.duplicateRemotePendingRepos = draft.duplicateRemotePendingRepos.filter(item => pathKey(item) !== key);
    });
  }

  /** 把远程按名字展平为「名字 + 地址」，分组用。 */
  private static flatten(remotes: { name: string; fetch: string; push: string }[]): RemoteNameUrl[] {
    return remotes.map(remote => ({ name: remote.name, url: remote.fetch || remote.push }));
  }

  /**
   * 合并一组重复远程：保留 keep，移除 drops 里的全部名字。
   * 这是用户主动确认的入口（弹窗 / 设置页），疑似相同组也允许执行——必须用户逐次确认正是弹窗的职责。
   * @param remember 记住这次决定：之后同一仓库同一地址不再询问（疑似相同组不允许记住）。
   */
  async merge(repoPath: string, keep: string, drops: string[], options: { remember?: boolean } = {}): Promise<RepoDuplicateReport | undefined> {
    if (this.deps.isRunning(repoPath)) throw new Error('这个仓库已有同步正在进行，请等同步结束后再处理重复远程。');
    const uniqueDrops = [...new Set((Array.isArray(drops) ? drops : []).map(drop => (typeof drop === 'string' ? drop.trim() : '')))].filter(name => name && name !== keep);
    if (!uniqueDrops.length) throw new Error('请选择要移除的远程名。');
    const key = pathKey(repoPath);
    // 记住决定要在合并之前确定键：合并完成后重复组已经消失，无法再分组。
    let rememberedKey: string | undefined;
    if (options.remember) {
      const groups = groupDuplicateRemotes(repoPath, DuplicateRemoteService.flatten(await git.repositoryRemotes(repoPath)));
      const group = groups.find(item => item.members.some(member => member.name === keep) && uniqueDrops.every(drop => item.members.some(member => member.name === drop)));
      // 疑似相同组不允许记住（协议不同必须每次确认），此处静默跳过记录。
      if (group && !group.suspect) rememberedKey = decisionKeyOf(key, group);
    }
    for (const drop of uniqueDrops) await git.mergeDuplicateRemotes(repoPath, { keep, drop });
    const remaining = new Set((await git.repositoryRemotes(repoPath)).map(remote => remote.name));
    await this.config.update(draft => {
      if (rememberedKey) draft.duplicateRemoteDecisions[rememberedKey] = { keep, remove: uniqueDrops };
      // 平台绑定存在应用配置里，不在 git 配置里：合并后某平台没有同名远程时把它移出绑定，
      // 否则推送会指向一个不存在的远程。
      const binding = draft.repos[key];
      if (binding) binding.platforms = binding.platforms.filter(platform => remaining.has(platform));
    });
    return this.detect(repoPath);
  }

  /**
   * 一键同步前自动套用：已记住的决定与 keep-conventional 策略（疑似相同组绝不自动合并）。
   * 必须在 SyncService 把仓库加入 running 集合之前调用，否则合并自身的 running 校验会拒绝。
   * 合并失败（如 fetch 网络不通）时向上抛出，同步以明确的原因中止。
   */
  async autoApply(repoPath: string): Promise<void> {
    const report = await this.detect(repoPath);
    if (!report) return;
    for (const group of report.auto) {
      const keep = group.remembered?.keep || group.members.find(member => member.conventional)?.name;
      if (!keep) continue;
      const drops = group.remembered
        ? group.remembered.remove.filter(name => name !== keep && group.members.some(member => member.name === name))
        : group.members.map(member => member.name).filter(name => name !== keep);
      if (!drops.length) continue;
      await this.merge(repoPath, keep, drops);
    }
  }

  /** 「暂不合并」：疑似相同组写入已知悉列表，后续不再询问；推送列表的协议标注持续显示。 */
  async dismissSuspect(repoPath: string, host: string, suspectPath: string): Promise<void> {
    if (typeof host !== 'string' || !host || typeof suspectPath !== 'string') throw new Error('请选择有效的仓库目录。');
    await this.config.update(draft => {
      const entryRepo = normalizePath(repoPath);
      if (!draft.dismissedSuspectGroups.some(item => pathKey(item.repoPath) === pathKey(entryRepo) && item.host === host && item.path === suspectPath)) {
        draft.dismissedSuspectGroups.push({ repoPath: entryRepo, host, path: suspectPath, dismissedAt: Date.now() });
      }
    });
  }

  /** 设置页「立即检查」：扫描全部监控仓库，按仓库路径排序（批量弹窗顺序确定），读不出的仓库带 error。 */
  async scanAll(): Promise<{ repo: string; error?: string; report?: RepoDuplicateReport }[]> {
    const repos = [...new Set(this.deps.repos())].sort((left, right) => left.localeCompare(right));
    const results: { repo: string; error?: string; report?: RepoDuplicateReport }[] = [];
    for (const repo of repos) {
      try {
        results.push({ repo, report: await this.detect(repo) });
      } catch (error) {
        results.push({ repo, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return results;
  }
}
