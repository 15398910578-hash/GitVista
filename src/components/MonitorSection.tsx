import { useCallback, useEffect, useState } from 'react';
import { FolderGit2, FolderPlus, Loader2, RefreshCw, Search, Settings2, X } from 'lucide-react';
import type { MonitorSnapshot, MonitoredRepo, PlainFolder, RepoSummary, SyncConfig, SyncSettings } from '../../shared/types';
import { useI18n, type Translate } from '../lib/i18n';
import InitWizard from './InitWizard';
import DuplicateRemotePrompt, { type DedupQueueItem } from './DuplicateRemotePrompt';
import './monitor.css';

export const PLATFORM_LABEL = { github: 'GitHub', gitee: 'Gitee' } as const;

/** 被合并移除的名字若正好是推送面板记住的远程，清掉失效记忆（与 SyncDialog 同一规则）。 */
const clearRememberedPushRemote = (repo: string, drops: string[]) => {
  try {
    const key = `gitvista.pushRemote.${repo}`;
    if (drops.includes(localStorage.getItem(key) || '')) localStorage.removeItem(key);
  } catch { /* 忽略存储失败 */ }
};

interface RepoState { icon: string; label: string; detail: string; tone: 'ok' | 'warn' | 'danger' | 'error' }
const isDetached = (summary: RepoSummary) => /分离|detached/i.test(summary.branch);
const samePath = (left: string, right: string) => /^[a-z]:/i.test(left) ? left.replace(/\\/g, '/').toLowerCase() === right.replace(/\\/g, '/').toLowerCase() : left === right;
const folderName = (folder: string) => folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder;
/** 主进程给出的错误是中文原文，英文界面下按已登记的句式翻译。 */
export function translateError(text: string, t: Translate): string {
  const timeout = /^读取超时（(\d+) 秒）/.exec(text);
  if (timeout) return t('读取超时（{0} 秒），仓库可能过大、被占用或需要凭据交互', timeout[1]);
  const failure = /^读取失败：([\s\S]*)$/.exec(text);
  return failure ? t('读取失败：{0}', failure[1]) : t(text);
}

/**
 * 仓库列表的状态图标与文字说明。
 * 颜色不单独承载信息：每个图标都配有文字标签和完整提示，图例常驻在列表下方。
 */
export function repoState(repo: MonitoredRepo, scanUntracked: boolean, t: Translate): RepoState {
  const summary = repo.summary;
  if (repo.error || !summary) return { icon: '❌', label: t('异常'), detail: repo.error ? translateError(repo.error, t) : t('尚未读取状态'), tone: 'error' };
  if (summary.operation) return { icon: '🔴', label: t('{0} 进行中', summary.operation), detail: t('请先完成或中止当前操作，再提交或推送。'), tone: 'danger' };
  if (summary.conflicts) return { icon: '🔴', label: t('有未解决的冲突'), detail: t('{0} 个文件存在冲突，请在工作台中解决。', summary.conflicts), tone: 'danger' };
  if (isDetached(summary)) return { icon: '🔴', label: t('分离 HEAD'), detail: t('当前不在任何分支上，新提交不会被任何分支保留。'), tone: 'danger' };
  const changes = summary.staged + summary.unstaged + summary.untracked;
  if (changes) {
    const parts = [t('已暂存 {0}', summary.staged), t('未暂存 {0}', summary.unstaged)];
    if (summary.untracked) parts.push(t('未跟踪 {0}', summary.untracked));
    return { icon: '🟡', label: t('有未提交修改'), detail: parts.join(' · '), tone: 'warn' };
  }
  return {
    icon: '🟢', label: t('干净'), tone: 'ok',
    detail: summary.unborn ? t('尚无提交') : scanUntracked ? t('工作区与暂存区都没有改动') : t('工作区与暂存区都没有改动；按当前设置未检测未跟踪文件'),
  };
}

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10240 ? 1 : 0)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function repoTooltip(repo: MonitoredRepo, state: RepoState, t: Translate): string {
  const summary = repo.summary;
  if (!summary) return `${repo.path}\n${state.label}：${state.detail}`;
  const lines = [repo.path, `${state.label}：${state.detail}`];
  lines.push(summary.upstream ? `${t('分支')} ${summary.branch} → ${summary.upstream}` : `${t('分支')} ${summary.branch}`);
  if (summary.remotes.length) lines.push(...summary.remotes.map(remote => `${t('远程')} ${remote.name}：${remote.fetch || remote.push}`));
  else lines.push(t('未配置远程'));
  if (repo.ruleSource) lines.push(t('按规则 {0} 自动绑定', repo.ruleSource));
  if (repo.submodule) lines.push(t('子模块仓库：随父仓库管理，不参与一键同步。'));
  if (repo.pendingDedup) lines.push(t('存在指向同一地址的多个远程，待处理：打开一键同步或在设置里检查。'));
  if (repo.pendingPush.length) lines.push(t('{0} 上次推送失败，待重试', repo.pendingPush.map(platform => PLATFORM_LABEL[platform]).join('、')));
  return lines.join('\n');
}

interface Props {
  /** 侧栏里的紧凑模式；否则是欢迎页上的完整模式。 */
  compact?: boolean;
  /** 当前在工作台中打开的仓库路径。 */
  current?: string;
  onOpen: (path: string) => void;
}

export default function MonitorSection({ compact, current, onOpen }: Props) {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<MonitorSnapshot>();
  const [config, setConfig] = useState<SyncConfig>();
  const [initTarget, setInitTarget] = useState<PlainFolder>();
  const [plainOpen, setPlainOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drafts, setDrafts] = useState<Partial<Record<keyof SyncSettings, string>>>({});
  // 重复远程：「立即检查」产出的逐个弹窗队列（按仓库路径排序，跨仓库逐个处理）。
  const [dedupQueue, setDedupQueue] = useState<DedupQueueItem[]>([]);
  const [dedupResolved, setDedupResolved] = useState(0);
  const [dedupSummary, setDedupSummary] = useState('');

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const report = (cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); };
    (async () => {
      try {
        const [first, settings] = await Promise.all([window.gitvista.monitorSnapshot(), window.gitvista.syncConfig()]);
        if (!alive) return;
        setSnapshot(first); setConfig(settings);
        // 应用启动后的第一次刷新由界面触发：主进程不必在没人看的时候扫描。
        // 判断依据是配置里的目录，而不是快照——快照里的 folders 要等刷新完成才会有值，
        // 预先配置了监控目录启动时（配置存在、从未刷新过）必须也能触发这第一次刷新。
        if (!first.lastRefreshAt && settings.watchFolders.length) await window.gitvista.monitorRefresh();
      } catch (cause) { report(cause); }
    })();
    const stop = window.gitvista.onMonitorChange(() => {
      // 一次全量刷新会连发多条变更通知，合并成一次读取。
      clearTimeout(timer);
      timer = window.setTimeout(() => { void window.gitvista.monitorSnapshot().then(value => { if (alive) setSnapshot(value); }).catch(() => undefined); }, 80);
    });
    return () => { alive = false; stop(); clearTimeout(timer); };
  }, []);

  const run = useCallback(async (work: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); }
  }, []);
  const save = (patch: Partial<SyncSettings>) => void run(async () => { setConfig(await window.gitvista.updateSyncConfig({ settings: patch })); });
  const addFolder = () => void run(async () => {
    const picked = await window.gitvista.pickMonitorFolder();
    if (!picked) return;
    setConfig(await window.gitvista.updateSyncConfig({ addFolder: picked }));
    await window.gitvista.monitorRefresh();
  });
  const removeFolder = (folder: string) => void run(async () => {
    setConfig(await window.gitvista.updateSyncConfig({ removeFolder: folder }));
    await window.gitvista.monitorRefresh();
  });
  /** 数字输入在失焦或回车时才保存，避免每敲一位就写一次配置。 */
  const commitNumber = (key: 'autoRefreshMinutes' | 'repoTimeoutSeconds', minimum: number, maximum: number) => {
    const value = Number(drafts[key]);
    setDrafts(current => { const next = { ...current }; delete next[key]; return next; });
    if (!config || !Number.isInteger(value) || value < minimum || value > maximum || value === config.settings[key]) return;
    void save({ [key]: value } as Partial<SyncSettings>);
  };

  // ===== 重复远程：立即检查、逐个弹窗、管理已记住的决定 =====
  const dedupPatch = (patch: NonNullable<Parameters<typeof window.gitvista.updateSyncConfig>[0]['duplicateRemote']>) => void run(async () => {
    setConfig(await window.gitvista.updateSyncConfig({ duplicateRemote: patch }));
  });
  const checkDuplicates = () => void run(async () => {
    const results = await window.gitvista.dedupScan();
    // scanAll 按仓库路径排序：批量弹窗的顺序确定。
    const items = results.flatMap(entry => (entry.report?.prompt || []).map(group => ({ repo: entry.repo, group })));
    setDedupQueue(items);
    setDedupResolved(0);
    const counts = results.reduce((total, entry) => total + (entry.report ? entry.report.prompt.length + entry.report.auto.length : 0), 0);
    const failed = results.filter(entry => entry.error).length;
    setDedupSummary(counts
      ? t('{0} 个仓库存在待处理的重复远程', new Set(items.map(item => item.repo)).size)
      : t('检查完成：没有发现指向同一地址的多个远程') + (failed ? ` · ${t('{0} 个仓库读取失败', failed)}` : ''));
  });
  const dedupMerge = async (item: DedupQueueItem, keep: string, remember: boolean) => {
    const drops = item.group.members.map(member => member.name).filter(name => name !== keep);
    await window.gitvista.dedupMerge(item.repo, keep, drops, remember);
    clearRememberedPushRemote(item.repo, drops);
    setDedupQueue(current => current.filter(entry => entry !== item));
    setDedupResolved(value => value + 1);
    await window.gitvista.monitorRefresh();
  };
  const dedupDismiss = async (item: DedupQueueItem) => {
    await window.gitvista.dedupDismiss(item.repo, item.group.host, item.group.path);
    setDedupQueue(current => current.filter(entry => entry !== item));
    setDedupResolved(value => value + 1);
  };
  const dedupCancel = () => {
    setDedupQueue(current => current.slice(1));
    setDedupResolved(value => value + 1);
  };
  const dedupMergeAll = async () => {
    const targets = dedupQueue.filter(entry => !entry.group.suspect && entry.group.members.some(member => member.conventional));
    for (const item of targets) {
      const keep = item.group.members.find(member => member.conventional)!.name;
      const drops = item.group.members.map(member => member.name).filter(name => name !== keep);
      await window.gitvista.dedupMerge(item.repo, keep, drops, false);
      clearRememberedPushRemote(item.repo, drops);
    }
    setDedupQueue(current => current.filter(entry => !targets.includes(entry)));
    setDedupResolved(value => value + targets.length);
    await window.gitvista.monitorRefresh();
  };

  const repos = snapshot?.repos || [];
  const scanUntracked = config?.settings.scanUntracked === true;
  const groups = new Map<string, MonitoredRepo[]>();
  for (const repo of repos) groups.set(repo.folder, [...(groups.get(repo.folder) || []), repo]);
  const grouped = groups.size > 1;
  const issues = repos.filter(repo => ['danger', 'error'].includes(repoState(repo, scanUntracked, t).tone)).length;
  const lastRefresh = snapshot?.lastRefreshAt ? new Date(snapshot.lastRefreshAt) : undefined;
  const row = (repo: MonitoredRepo) => <RepoRow key={repo.path} repo={repo} scanUntracked={scanUntracked} active={!!current && samePath(current, repo.path)} busy={busy} compact={compact} onOpen={onOpen} />;

  return <section className={`monitor ${compact ? 'monitor-compact' : ''}`} aria-label={t('监控目录')}>
    <header className="monitor-head">
      <FolderGit2 size={13} />
      <strong>{t('监控目录')}</strong>
      <span className="small-badge" title={t('{0} 个仓库', repos.length)}>{repos.length}</span>
      {!!issues && <span className="monitor-issues" title={t('{0} 个仓库需要处理', issues)}>{t('{0} 个需要处理', issues)}</span>}
      <span className="monitor-head-spacer" />
      <button type="button" className="icon-button" title={t('刷新全部仓库')} aria-label={t('刷新全部仓库')} disabled={busy || !!snapshot?.refreshing} onClick={() => void run(() => window.gitvista.monitorRefresh())}>
        {snapshot?.refreshing ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />}
      </button>
      {!compact && <button type="button" className="icon-button" title={t('监控设置')} aria-label={t('监控设置')} aria-pressed={settingsOpen} disabled={busy || !config} onClick={() => setSettingsOpen(value => !value)}><Settings2 size={13} /></button>}
      <button type="button" className="icon-button" title={t('添加监控目录')} aria-label={t('添加监控目录')} disabled={busy} onClick={addFolder}><FolderPlus size={13} /></button>
    </header>

    {error && <div className="monitor-error" role="alert">{error}<button type="button" className="icon-button" title={t('关闭')} aria-label={t('关闭')} onClick={() => setError('')}><X size={12} /></button></div>}

    {!snapshot?.folders.length ? <div className="monitor-empty">
      <p>{t('添加一个存放项目的目录，自动识别其中的所有 Git 仓库并显示状态。')}</p>
      <button type="button" disabled={busy} onClick={addFolder}><FolderPlus size={14} />{t('添加监控目录')}</button>
    </div> : <>
      <div className="monitor-folders">
        {snapshot.folders.map(folder => <span key={folder.path} className={`monitor-folder ${folder.error ? 'failed' : ''}`} title={[folder.path, folder.error, ...(folder.warnings || [])].filter(Boolean).join('\n')}>
          <span className="monitor-folder-name">{folderName(folder.path)}</span>
          {folder.error ? <em>{t('无法访问')}</em> : folder.truncated ? <em>{t('已达扫描上限')}</em> : null}
          <button type="button" title={t('停止监控此目录（不删除任何文件）')} aria-label={t('停止监控 {0}', folder.path)} disabled={busy} onClick={() => removeFolder(folder.path)}><X size={11} /></button>
        </span>)}
      </div>
      {!repos.length && !snapshot.plain.length && !snapshot.refreshing && <p className="monitor-hint">{t('这些目录下还没有发现 Git 仓库。')}</p>}
    </>}

    {snapshot?.refreshing && <p className="monitor-hint" role="status"><Loader2 size={11} className="spin" />{t('正在扫描与读取状态…')}</p>}

    {!!repos.length && <div className="monitor-repos">
      {grouped ? [...groups].map(([folder, list]) => <div key={folder} className="monitor-group" title={folder}>
        <div className="monitor-group-title">{folderName(folder)}</div>
        {list.map(row)}
      </div>) : repos.map(row)}
    </div>}

    {!!snapshot?.plain.length && <div className="monitor-plain">
      <button type="button" className="monitor-plain-toggle" aria-expanded={plainOpen} onClick={() => setPlainOpen(value => !value)}>
        <FolderPlus size={12} />{t('未初始化的文件夹')}<span className="small-badge">{snapshot.plain.length}</span>
      </button>
      {plainOpen && snapshot.plain.map(folder => <div key={folder.path} className="monitor-plain-row" title={folder.path}>
        <span className="monitor-plain-name">{folder.name}</span>
        <button type="button" disabled={busy} onClick={() => setInitTarget(folder)}>{t('初始化为 Git 仓库')}</button>
      </div>)}
    </div>}

    <details className="monitor-legend">
      <summary>{t('状态图例')}{lastRefresh ? ` · ${t('更新于 {0}', lastRefresh.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}` : ''}</summary>
      <ul>
        <li><i>🟢</i>{t('干净')}</li>
        <li><i>🟡</i>{t('有未提交修改')}</li>
        <li><i>🔴</i>{t('冲突、merge / rebase 等操作进行中，或分离 HEAD')}</li>
        <li><i>❌</i>{t('异常：读取超时或仓库损坏')}</li>
        <li><i>⚫</i>{t('未配置远程')}</li>
        <li><i>⚠️</i>{t('某个平台上次推送失败，待重试')}</li>
      </ul>
    </details>

    {settingsOpen && config && <div className="monitor-settings">
      <label className="monitor-setting"><input type="checkbox" checked={config.settings.autoRefresh} disabled={busy} onChange={event => save({ autoRefresh: event.target.checked })} />{t('自动刷新')}</label>
      <label className="monitor-setting"><span>{t('间隔（分钟）')}</span><input type="number" min={1} max={120} value={drafts.autoRefreshMinutes ?? config.settings.autoRefreshMinutes} disabled={busy || !config.settings.autoRefresh} onChange={event => setDrafts(current => ({ ...current, autoRefreshMinutes: event.target.value }))} onBlur={() => commitNumber('autoRefreshMinutes', 1, 120)} onKeyDown={event => { if (event.key === 'Enter') commitNumber('autoRefreshMinutes', 1, 120); }} /></label>
      <label className="monitor-setting"><span>{t('单仓库超时（秒）')}</span><input type="number" min={3} max={120} value={drafts.repoTimeoutSeconds ?? config.settings.repoTimeoutSeconds} disabled={busy} onChange={event => setDrafts(current => ({ ...current, repoTimeoutSeconds: event.target.value }))} onBlur={() => commitNumber('repoTimeoutSeconds', 3, 120)} onKeyDown={event => { if (event.key === 'Enter') commitNumber('repoTimeoutSeconds', 3, 120); }} /></label>
      <label className="monitor-setting"><input type="checkbox" checked={config.settings.scanUntracked} disabled={busy} onChange={event => save({ scanUntracked: event.target.checked })} />{t('检测未跟踪文件（大仓库会更慢）')}</label>
      <label className="monitor-setting"><input type="checkbox" checked={config.settings.watchGitDir} disabled={busy} onChange={event => save({ watchGitDir: event.target.checked })} />{t('监听 .git 变化，自动刷新对应仓库')}</label>
      <p className="monitor-hint">{t('默认手动刷新，窗口重新获得焦点时也会刷新；自动刷新默认关闭，以免大仓库持续占用资源。')}</p>
      <div className="monitor-setting dedup-policy">
        <span>{t('重复远程')}</span>
        <select aria-label={t('重复远程策略')} value={config.settings.duplicateRemotePolicy} disabled={busy} onChange={event => save({ duplicateRemotePolicy: event.target.value as SyncSettings['duplicateRemotePolicy'] })}>
          <option value="ask">{t('发现时逐个询问（默认）')}</option>
          <option value="keep-conventional">{t('自动保留约定名 github / gitee')}</option>
          <option value="skip">{t('只标记，不处理，不弹窗')}</option>
        </select>
      </div>
      <p className="monitor-hint">{t('同一地址存在多个远程名时，合并成一个，避免推送目标不明确。协议不同的组永远不会自动合并。')}</p>
      <div className="monitor-setting">
        <button type="button" className="secondary-button" disabled={busy} onClick={checkDuplicates}>{busy ? <Loader2 size={13} className="spin" /> : <Search size={13} />}{t('立即检查重复远程')}</button>
        {dedupSummary && <span className="monitor-hint">{dedupSummary}</span>}
      </div>
      {(Object.keys(config.duplicateRemoteDecisions).length > 0 || config.dismissedSuspectGroups.length > 0 || config.duplicateRemoteDisabledRepos.length > 0) && <details className="monitor-legend">
        <summary>{t('已记住的重复远程处理')}</summary>
        <ul>
          {Object.entries(config.duplicateRemoteDecisions).map(([decisionKey, decision]) => <li key={decisionKey}>
            <span title={decisionKey}>{decisionKey.split('|').slice(1).join(' ')}</span> → {t('保留 {0}', decision.keep)}
            <button type="button" className="text-button" disabled={busy} onClick={() => dedupPatch({ removeDecision: decisionKey })}>{t('删除')}</button>
          </li>)}
          {config.dismissedSuspectGroups.map(entry => <li key={`${entry.repoPath}|${entry.host}|${entry.path}`}>
            {entry.repoPath.split(/[\\/]/).pop()} · {entry.host}{entry.path} · {t('暂不合并')}
            <button type="button" className="text-button" disabled={busy} onClick={() => dedupPatch({ recheckSuspect: { repoPath: entry.repoPath, host: entry.host, path: entry.path } })}>{t('重新检查')}</button>
          </li>)}
          {config.duplicateRemoteDisabledRepos.map(repoPath => <li key={repoPath}>
            {repoPath} · {t('已关闭检查')}
            <button type="button" className="text-button" disabled={busy} onClick={() => dedupPatch({ enableRepo: repoPath })}>{t('恢复检查')}</button>
          </li>)}
        </ul>
      </details>}
    </div>}

    {initTarget && <InitWizard folder={initTarget} onClose={() => setInitTarget(undefined)} onDone={entry => { setInitTarget(undefined); onOpen(entry.path); }} />}

    {dedupQueue.length > 0 && <DuplicateRemotePrompt queue={dedupQueue} resolved={dedupResolved} busy={busy} onMerge={dedupMerge} onDismiss={dedupDismiss} onCancel={dedupCancel} onMergeAllConventional={dedupMergeAll} />}
  </section>;
}

function RepoRow({ repo, scanUntracked, active, busy, compact, onOpen }: { repo: MonitoredRepo; scanUntracked: boolean; active: boolean; busy: boolean; compact?: boolean; onOpen: (path: string) => void }) {
  const { t } = useI18n();
  const state = repoState(repo, scanUntracked, t);
  const summary = repo.summary;
  return <button type="button" className={`monitor-repo ${state.tone} ${active ? 'active' : ''}`} title={repoTooltip(repo, state, t)} disabled={busy} onClick={() => onOpen(repo.path)}>
    <i className="monitor-repo-icon" aria-hidden="true">{state.icon}</i>
    <span className="monitor-repo-name">{repo.name}</span>
    {!compact && summary && <span className="monitor-repo-branch">{summary.branch}</span>}
    <span className="monitor-repo-markers">
      {repo.submodule && <em className="monitor-submodule">{t('子模块')}</em>}
      {repo.pendingDedup && <em className="monitor-submodule monitor-dedup" title={t('存在指向同一地址的多个远程，待处理')}>{t('重复远程')}</em>}
      {summary?.platforms.map(platform => <em key={platform} className={`monitor-platform ${platform}`}>{PLATFORM_LABEL[platform]}</em>)}
      {summary && (summary.ahead > 0 || summary.behind > 0) && <span className="monitor-sync-count" title={t('领先 / 落后远端')}>↑ {summary.ahead} <span>↓ {summary.behind}</span></span>}
      {summary && !summary.remotes.length && <i className="monitor-marker" title={t('未配置远程')}>⚫</i>}
      {!!repo.pendingPush.length && <i className="monitor-marker warn" title={t('{0} 推送失败，待重试', repo.pendingPush.map(platform => PLATFORM_LABEL[platform]).join('、'))}>⚠️</i>}
    </span>
    {!summary && !repo.error && <Loader2 size={12} className="spin" />}
  </button>;
}
