import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Globe, KeyRound, Link2, Loader2, Minus, RefreshCw, Save, Unlink, X, Zap } from 'lucide-react';
import type { GitFile, Platform, ProxySetting, PushStateEntry, RemoteBinding, SyncOverview, SyncPlan, SyncStep, SyncTarget } from '../../shared/types';
import { useI18n, type Translate } from '../lib/i18n';
import { fileStatusClass } from '../lib/file-presentation';
import { PROTOCOL_LABEL, protocolChipClass } from '../lib/protocol';
import { PLATFORM_LABEL } from './MonitorSection';
import DuplicateRemotePrompt, { type DedupQueueItem } from './DuplicateRemotePrompt';
import './sync.css';

const ORDER: Platform[] = ['github', 'gitee'];
const text = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const basename = (value: string) => value.split(/[\\/]/).pop() || value;
const shortUrl = (url: string) => url.replace(/^[a-z+]+:\/\//i, '').replace(/^(?:[^@/]+@)/, '');
const statusLetter = (file: GitFile) => (file.conflict ? 'U' : file.index === '?' ? 'A' : (file.index !== ' ' ? file.index : file.worktree).trim() || 'M');
const dedupGroupKey = (group: { host: string; path: string }) => `${group.host}|${group.path}`;
/** 被合并移除的名字若正好是推送面板记住的远程，清掉失效记忆，避免推送预览报「远端不存在」。 */
const clearRememberedPushRemote = (repo: string, drops: string[]) => {
  try {
    const key = `gitvista.pushRemote.${repo}`;
    if (drops.includes(localStorage.getItem(key) || '')) localStorage.removeItem(key);
  } catch { /* 忽略存储失败 */ }
};

/** 某个平台这次推送的处境，用来决定提示文字与颜色。 */
function targetState(target: SyncTarget, t: Translate): { label: string; tone: string } {
  if (target.firstPush) return { label: t('首次推送：将在远端创建分支 {0}', target.branch), tone: '' };
  if (target.ahead === null || target.behind === null) return { label: t('尚未获取远端状态'), tone: '' };
  if (target.behind > 0) return { label: target.ahead > 0 ? t('远端有 {0} 个新提交，本地领先 {1} 个', target.behind, target.ahead) : t('远端有 {0} 个新提交', target.behind), tone: 'warn' };
  if (target.ahead > 0) return { label: t('将推送 {0} 个提交', target.ahead), tone: 'ok' };
  return { label: t('已是最新'), tone: 'ok' };
}

interface Props { repo: string; onClose: () => void; onBusy: (text: string) => void; onSynced: () => void; onOpenSettings: () => void }

/**
 * 一键同步窗口：先展示将要发生的全部动作（平台、目标分支、要提交的文件、提交说明），
 * 确认后执行，并逐步显示结果。某个平台失败不影响其余平台，可以单独重试。
 */
export default function SyncDialog({ repo, onClose, onBusy, onSynced, onOpenSettings }: Props) {
  const { t } = useI18n();
  const [overview, setOverview] = useState<SyncOverview>();
  const [selected, setSelected] = useState<Partial<Record<Platform, boolean>>>({});
  const [branches, setBranches] = useState<Partial<Record<Platform, string>>>({});
  const [urls, setUrls] = useState<Partial<Record<Platform, string>>>({});
  const [message, setMessage] = useState('');
  const [pull, setPull] = useState(true);
  // busy 是稳定的状态键，不拿翻译后的文字做比较。
  const [busy, setBusy] = useState<'' | 'bind' | 'create' | 'dedup' | 'fetch' | 'proxy' | 'run' | 'retry' | 'unbind'>('');
  const [binding, setBinding] = useState<Platform>();
  // 重复远程：询问队列逐个弹窗；用户取消过的组在本窗口生命周期内不再弹（仓库保持「待处理」）。
  const [dedupQueue, setDedupQueue] = useState<DedupQueueItem[]>([]);
  const [dedupResolved, setDedupResolved] = useState(0);
  const [showSuspects, setShowSuspects] = useState(false);
  const cancelledDedup = useRef(new Set<string>());
  // 自动创建远程仓库：表单针对哪个平台，以及名称/私有/描述
  const [createForm, setCreateForm] = useState<Platform>();
  const [createName, setCreateName] = useState('');
  const [createPrivate, setCreatePrivate] = useState(true);
  const [createDesc, setCreateDesc] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [steps, setSteps] = useState<SyncStep[]>([]);
  const [confirmForce, setConfirmForce] = useState<Platform>();
  // 此仓库单独的代理覆盖：null = 跟随全局。
  const [proxyEditing, setProxyEditing] = useState(false);
  const [proxyDraft, setProxyDraft] = useState<ProxySetting>();
  const mounted = useRef(true);
  const planId = useRef('');

  const load = useCallback(async () => {
    const value = await window.gitvista.syncOverview(repo);
    if (!mounted.current) return value;
    setOverview(value);
    // 重复远程的询问队列：取消过的组不再弹；合并 / 暂不合并过的组由主进程的检测结果自然排除。
    setDedupQueue((value.duplicates?.prompt || []).filter(group => !cancelledDedup.current.has(dedupGroupKey(group))).map(group => ({ repo, group })));
    // 没有历史选择时默认全选已绑定的平台；有历史选择则按上次的勾选来。
    let saved: string[] = [];
    try { const list = JSON.parse(localStorage.getItem(`gitvista.syncTargets.${repo}`) || '[]'); if (Array.isArray(list)) saved = list.filter(item => typeof item === 'string'); } catch { /* 忽略损坏的历史记录 */ }
    setSelected(current => Object.fromEntries(value.preview.targets.map(target => [target.platform, current[target.platform] ?? (saved.length ? saved.includes(target.platform) : target.bound || !!target.ruleSuggested)])));
    setBranches(current => Object.fromEntries(value.preview.targets.map(target => [target.platform, current[target.platform] ?? target.branch])));
    return value;
  }, [repo]);

  useEffect(() => {
    mounted.current = true;
    void load().catch((cause: unknown) => { if (mounted.current) setError(text(cause)); });
    const stop = window.gitvista.onSyncProgress((id, step) => {
      if (!mounted.current || id !== planId.current) return;
      setSteps(current => { const index = current.findIndex(item => item.id === step.id); if (index < 0) return [...current, step]; const next = current.slice(); next[index] = step; return next; });
    });
    return () => { mounted.current = false; stop(); onBusy(''); };
  }, [load, onBusy]);

  const begin = (key: typeof busy, label: string) => { setError(''); setNotice(''); setConfirmForce(undefined); setBusy(key); onBusy(label); };
  const end = () => { if (mounted.current) setBusy(''); onBusy(''); };

  /** options.pull 用于「先拉取再同步一次」这类入口，避免读到尚未刷新的选项状态。 */
  const run = async (options: { pull?: boolean } = {}) => {
    if (!overview || busy) return;
    const targets = overview.preview.targets.filter(target => target.bound && selected[target.platform]);
    setError(''); setNotice('');
    if (!targets.length) { setError(t('请至少选择一个已绑定的平台。')); return; }
    if (overview.preview.files.length && !message.trim()) { setError(t('请填写本次提交的说明。')); return; }
    const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    planId.current = id; setSteps([]);
    // 记住这次勾选的平台，下次打开同一个仓库时按它来。
    try { localStorage.setItem(`gitvista.syncTargets.${repo}`, JSON.stringify(targets.map(target => target.platform))); } catch { /* 忽略存储失败 */ }
    begin('run', t('一键同步中…'));
    try {
      const plan: SyncPlan = {
        id, repo, expectedHead: overview.preview.head, expectedIndexTree: overview.preview.indexTree, expectedFingerprint: overview.preview.fingerprint,
        pull: options.pull ?? pull, message: message.trim(), targets: targets.map(target => ({ platform: target.platform, remote: target.remote, branch: branches[target.platform]?.trim() || target.branch, force: false })),
      };
      const result = await window.gitvista.runSync(plan);
      if (!mounted.current) return;
      setSteps(result.steps);
      if (result.steps.some(step => step.kind === 'commit' && step.status === 'success')) setMessage('');
      await load();
      onSynced();
    } catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { end(); }
  };

  /** 只重试一个平台；force 为真时使用带保护的强制推送（主进程还会再确认一次）。 */
  const retry = async (platform: Platform, force: boolean) => {
    if (busy) return;
    const label = force ? t('强制推送到 {0}', PLATFORM_LABEL[platform]) : t('仅重试 {0}', PLATFORM_LABEL[platform]);
    const id = `retry:${platform}:${Date.now()}`;
    begin('retry', t('推送中…'));
    setSteps(current => [...current, { id, kind: 'push', platform, status: 'running', title: label, output: '' }]);
    try {
      const outcome = await window.gitvista.retrySyncPush(repo, platform, force);
      if (!mounted.current) return;
      setSteps(current => current.map(item => item.id === id ? { ...item, status: outcome.ok ? 'success' : 'failed', output: outcome.output, ...(outcome.failure ? { failure: outcome.failure } : {}) } : item));
      await load();
      onSynced();
    } catch (cause) {
      if (!mounted.current) return;
      setError(text(cause));
      setSteps(current => current.filter(item => item.id !== id));
    } finally { end(); }
  };

  const bind = async (platform: Platform) => {
    const url = (urls[platform] || '').trim();
    if (!url || busy) return;
    begin('bind', t('绑定平台…')); setBinding(platform);
    try {
      const value = await window.gitvista.bindSyncRemotes(repo, { [platform]: { url, branch: branches[platform]?.trim() || undefined } } as Partial<Record<Platform, RemoteBinding>>);
      if (!mounted.current) return;
      setOverview(value);
      setSelected(current => ({ ...current, [platform]: true }));
      setUrls(current => ({ ...current, [platform]: '' }));
    } catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { setBinding(undefined); end(); }
  };
  const unbind = async (platform: Platform) => {
    if (busy) return;
    begin('unbind', t('解除绑定…'));
    try {
      const value = await window.gitvista.unbindSyncRemote(repo, platform);
      if (!mounted.current) return;
      setOverview(value); setSelected(current => ({ ...current, [platform]: false }));
      setNotice(t('已解除 {0} 的绑定；仓库里的远程配置保留不变。', PLATFORM_LABEL[platform]));
    } catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { end(); }
  };
  const createRemote = async (platform: Platform) => {
    if (busy || !createName.trim()) return;
    begin('create', t('自动创建远程…'));
    try {
      const value = await window.gitvista.createSyncRemote(repo, platform, { name: createName.trim(), isPrivate: createPrivate, description: createDesc.trim() });
      if (!mounted.current) return;
      setOverview(value);
      setSelected(current => ({ ...current, [platform]: true }));
      setCreateForm(undefined); setCreateName(''); setCreateDesc('');
      setNotice(t('远程仓库已创建并绑定。'));
    } catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { end(); }
  };
  const saveProxy = async () => {
    if (busy || !proxyDraft || !proxyDraft.host.trim()) { setNotice(t('代理地址为空：请填写后再保存。')); return; }
    begin('proxy', t('保存代理设置…'));
    try {
      const value = await window.gitvista.setSyncRepoProxy(repo, { ...proxyDraft, host: proxyDraft.host.trim(), enabled: proxyDraft.enabled });
      if (!mounted.current) return;
      setOverview(value);
      setNotice(t('此仓库的代理设置已保存。'));
      onSynced();
    } catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { end(); }
  };
  const clearProxy = async () => {
    if (busy) return;
    begin('proxy', t('恢复跟随全局…'));
    try {
      const value = await window.gitvista.setSyncRepoProxy(repo, null);
      if (!mounted.current) return;
      setOverview(value);
      setProxyEditing(false);
      setProxyDraft(undefined);
    } catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { end(); }
  };
  const fetchLatest = async () => {
    if (busy) return;
    begin('fetch', t('获取远端最新状态…'));
    try { await window.gitvista.action(repo, { type: 'fetch' }); if (mounted.current) { await load(); setNotice(t('已获取远端最新状态。')); } }
    catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { end(); }
  };

  // ===== 重复远程合并 =====
  const dedupMerge = async (queueItem: DedupQueueItem, keep: string, remember: boolean) => {
    begin('dedup', t('正在合并重复远程…'));
    try {
      const drops = queueItem.group.members.map(member => member.name).filter(name => name !== keep);
      await window.gitvista.dedupMerge(repo, keep, drops, remember);
      clearRememberedPushRemote(repo, drops);
      setDedupResolved(current => current + 1);
      if (mounted.current) { await load(); onSynced(); setNotice(t('已保留 {0}，移除 {1}。', keep, drops.join('、'))); }
    } catch (cause) { if (mounted.current) { setError(text(cause)); await load().catch(() => undefined); } }
    finally { end(); }
  };
  const dedupDismiss = async (queueItem: DedupQueueItem) => {
    begin('dedup', t('记录暂不合并…'));
    try {
      await window.gitvista.dedupDismiss(repo, queueItem.group.host, queueItem.group.path);
      setDedupResolved(current => current + 1);
      if (mounted.current) await load();
    } catch (cause) { if (mounted.current) setError(text(cause)); }
    finally { end(); }
  };
  /** 取消只影响当前这一个：不做任何改动，仓库保持「待处理」，队列里的其余组照常弹。 */
  const dedupCancel = () => {
    const current = dedupQueue[0];
    if (current) cancelledDedup.current.add(dedupGroupKey(current.group));
    setDedupQueue(currentQueue => currentQueue.slice(1));
    setDedupResolved(value => value + 1);
  };
  /** 本次全部保留约定名：一次性处理后续所有可自动处理的组（疑似相同组绝不自动合并）。 */
  const dedupMergeAll = async () => {
    begin('dedup', t('批量保留约定名…'));
    let merged = 0;
    try {
      const targets = dedupQueue.filter(entry => !entry.group.suspect && entry.group.members.some(member => member.conventional));
      for (const entry of targets) {
        const keep = entry.group.members.find(member => member.conventional)!.name;
        const drops = entry.group.members.map(member => member.name).filter(name => name !== keep);
        await window.gitvista.dedupMerge(repo, keep, drops, false);
        merged++;
      }
      setDedupResolved(value => value + merged);
      if (mounted.current) { await load(); onSynced(); if (merged) setNotice(t('已按约定名合并 {0} 组重复远程。', merged)); }
    } catch (cause) { if (mounted.current) { setError(text(cause)); await load().catch(() => undefined); } }
    finally { end(); }
  };

  const preview = overview?.preview;
  const targets = preview ? ORDER.map(platform => preview.targets.find(target => target.platform === platform)).filter((target): target is SyncTarget => !!target) : [];
  const files = preview?.files || [];
  const staged = files.filter(file => file.staged && !file.conflict).length;
  const unstaged = files.filter(file => file.unstaged && !file.conflict).length;
  const untracked = files.filter(file => file.index === '?').length;
  const conflicts = files.filter(file => file.conflict).length;
  const proxyStatus = overview ? (overview.repoProxy ? (overview.repoProxy.enabled ? t('单独代理已启用') : t('单独配置：强制直连')) : (overview.proxyEnabled ? t('跟随全局（全局代理已启用）') : t('跟随全局（未启用代理）'))) : '';
  const blocked = !preview || !!preview.operation || !preview.branch || conflicts > 0;
  const canRun = !busy && !blocked && targets.some(target => target.bound && selected[target.platform]);
  // 每个平台最近一次推送步骤：失败时在它下面给出重试入口。
  const latestPush = (platform: Platform) => [...steps].reverse().find(step => step.kind === 'push' && step.platform === platform);
  const allDone = steps.length > 0 && !busy && steps.every(step => step.status === 'success' || step.status === 'skipped');
  const needsToken = (target: SyncTarget) => target.bound && /^https:\/\//i.test(target.url) && !overview?.tokens.tokens[target.platform].hasToken;

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="sync-dialog" role="dialog" aria-modal="true" aria-label={t('一键同步')}>
      <header className="sync-header"><Zap size={17} /><h2>{t('一键同步')}</h2><span className="sync-repo" title={repo}>{basename(repo)}</span><button type="button" className="icon-button" title={t('关闭')} aria-label={t('关闭')} disabled={!!busy} onClick={onClose}><X size={17} /></button></header>
      {!preview ? <p className="sync-empty" role="status">{error ? error : <><Loader2 size={15} className="spin" /> {t('正在读取仓库状态…')}</>}</p> : <>
        <div className="sync-body">
          {preview.operation && <div className="sync-banner danger" role="alert"><AlertTriangle size={14} />{t('{0} 进行中：请先在工作台里完成或中止当前操作，再同步。', preview.operation)}</div>}
          {!preview.branch && <div className="sync-banner danger" role="alert"><AlertTriangle size={14} />{t('当前处于分离 HEAD 状态：请先切换到本地分支，再同步。')}</div>}
          {conflicts > 0 && <div className="sync-banner danger" role="alert"><AlertTriangle size={14} />{t('{0} 个文件存在冲突：请先在工作台里解决冲突，再同步。', conflicts)}</div>}

          <section className="sync-section">
            <h3>{t('推送到哪些平台')}</h3>
            {!!overview?.duplicates?.suspects.length && <div className="sync-banner warn">
              <AlertTriangle size={14} />
              <span>{t('存在指向同一仓库但协议不同的远程')}</span>
              <button type="button" className="text-button" disabled={!!busy} onClick={() => setShowSuspects(value => !value)}>{showSuspects ? t('收起') : t('点击查看')}</button>
            </div>}
            {showSuspects && overview?.duplicates?.suspects.map(group => <div key={`${group.host}|${group.path}`} className="dedup-suspect-list">
              {group.members.map(member => <div key={member.name} className="dedup-suspect-row">
                <code>{member.name}</code>
                <span className="sync-url" title={member.url}>{shortUrl(member.url)}</span>
                <span className={protocolChipClass(member.protocol)}>{PROTOCOL_LABEL[member.protocol]}</span>
                {group.dismissed && <em className="dedup-mark">{t('暂不合并')}</em>}
              </div>)}
            </div>)}
            {targets.map(target => {
              const failure: PushStateEntry | undefined = overview?.failures[target.platform];
              const state = target.bound ? targetState(target, t) : { label: t('未绑定'), tone: '' };
              return <div key={target.platform} className={`sync-platform ${target.bound ? '' : 'unbound'}`}>
                {target.bound
                  ? <label className="sync-check"><input type="checkbox" checked={!!selected[target.platform]} disabled={!!busy} onChange={event => setSelected(current => ({ ...current, [target.platform]: event.target.checked }))} /><i className={`monitor-platform ${target.platform}`}>{PLATFORM_LABEL[target.platform]}</i></label>
                  : <i className={`monitor-platform ${target.platform}`}>{PLATFORM_LABEL[target.platform]}</i>}
                <div className="sync-platform-main">
                  {target.bound ? <>
                    <span className="sync-url" title={target.url}>{shortUrl(target.url)}</span>
                    {target.protocol && <span className={protocolChipClass(target.protocol)} title={t('红 = SSH，绿 = HTTPS / HTTP；这是传输协议标注，不代表异常。')}>{PROTOCOL_LABEL[target.protocol]}</span>}
                    <label className="sync-branch"><span>{t('目标分支')}</span><input value={branches[target.platform] ?? target.branch} spellCheck={false} disabled={!!busy} onChange={event => setBranches(current => ({ ...current, [target.platform]: event.target.value }))} /></label>
                    <span className={`sync-state ${state.tone}`}>{state.label}</span>
                    {failure && <span className="sync-note warn" title={failure.error}><AlertTriangle size={13} />{t('上次推送失败：{0}', failure.error)}</span>}
                    {needsToken(target) && <span className="sync-note warn" title={t('到「设置 → 双平台同步」填写访问令牌')}><KeyRound size={13} />{t('未配置访问令牌')}</span>}
                    <button type="button" className="text-button sync-unbind" title={t('解除绑定：仓库里的远程配置会保留，可在工具箱里移除')} disabled={!!busy} onClick={() => void unbind(target.platform)}><Unlink size={12} />{t('解除绑定')}</button>
                  </> : <div className="sync-bind">
                    <input className="sync-bind-url" value={urls[target.platform] || ''} spellCheck={false} disabled={!!busy} placeholder={`https://${target.platform === 'github' ? 'github.com' : 'gitee.com'}/${t('用户名/仓库')}.git`} aria-label={t('{0} 远程地址', PLATFORM_LABEL[target.platform])} onChange={event => setUrls(current => ({ ...current, [target.platform]: event.target.value }))} />
                    <label className="sync-branch"><span>{t('目标分支')}</span><input value={branches[target.platform] ?? target.branch} spellCheck={false} disabled={!!busy} onChange={event => setBranches(current => ({ ...current, [target.platform]: event.target.value }))} /></label>
                    <button type="button" className="secondary-button" disabled={!!busy || !(urls[target.platform] || '').trim()} onClick={() => void bind(target.platform)}>{busy === 'bind' && binding === target.platform ? <Loader2 size={14} className="spin" /> : <Link2 size={14} />}{t('绑定')}</button>
                    <button type="button" className="text-button" disabled={!!busy} onClick={() => { setCreateForm(createForm === target.platform ? undefined : target.platform); setCreateName(basename(repo)); setCreatePrivate(true); setCreateDesc(''); }}>{t('自动创建远程…')}</button>
                    {createForm === target.platform && <div className="sync-create">
                      <label className="form-field"><span>{t('仓库名称')}<small>{t('仅支持字母、数字、点、横线和下划线')}</small></span><input aria-label={t('仓库名称')} spellCheck={false} maxLength={100} value={createName} disabled={!!busy} onChange={event => setCreateName(event.target.value)} /></label>
                      <label className="sync-create-private"><input type="checkbox" checked={createPrivate} disabled={!!busy} onChange={event => setCreatePrivate(event.target.checked)} />{t('私有仓库')}</label>
                      <label className="form-field"><span>{t('描述（可选）')}</span><input aria-label={t('描述（可选）')} maxLength={190} value={createDesc} disabled={!!busy} onChange={event => setCreateDesc(event.target.value)} /></label>
                      <button type="button" className="secondary-button" disabled={!!busy || !createName.trim()} onClick={() => void createRemote(target.platform)}>{busy === 'create' && binding === target.platform ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}{t('创建并绑定')}</button>
                    </div>}
                    {target.ruleSuggested && target.rule && <span className="sync-note warn" title={t('按路径规则自动绑定平台，手动绑定过的仓库不受影响。')}><Zap size={13} />{t('路径规则 {0} 建议绑定此平台', target.rule)}</span>}
                  </div>}
                </div>
              </div>;
            })}
            <p className="sync-help">{t('远端情况取自上次获取的结果。')}<button type="button" className="text-button" disabled={!!busy} onClick={() => void fetchLatest()}>{busy === 'fetch' ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}{t('获取最新')}</button></p>
            <p className="sync-help">{t('远程地址旁的红绿标注是传输协议（红 = SSH，绿 = HTTPS / HTTP），不是异常状态；git:// 与本地路径显示为灰色。')}</p>
          </section>

          <section className="sync-section">
            <h3>{t('此仓库的 GitHub 代理')}<span>{proxyStatus}</span></h3>
            {!proxyEditing || !proxyDraft ? <div className="sync-proxy-row">
              <button type="button" className="text-button" disabled={!!busy} onClick={() => { setProxyDraft(overview?.repoProxy || { type: 'http', host: '127.0.0.1', port: 7890, enabled: false }); setProxyEditing(true); }}>{t('修改')}</button>
              <span className="sync-help">{t('仅作用于这个仓库的 GitHub 请求；Gitee 始终直连。')}</span>
            </div> : <div className="sync-proxy-form">
              <label className="sync-option"><input type="checkbox" checked={!proxyDraft.enabled} disabled={!!busy} onChange={event => setProxyDraft(current => ({ ...current!, enabled: !event.target.checked }))} /><span>{t('此仓库强制直连（不走代理）')}</span></label>
              <div className="proxy-fields">
                <label className="proxy-field"><span>{t('类型')}</span><select aria-label={t('代理类型')} value={proxyDraft.type} disabled={!!busy} onChange={event => setProxyDraft(current => ({ ...current!, type: event.target.value as ProxySetting['type'] }))}><option value="http">HTTP</option><option value="socks5">SOCKS5</option></select></label>
                <label className="proxy-field"><span>{t('代理地址')}</span><input aria-label={t('代理地址')} spellCheck={false} value={proxyDraft.host} disabled={!!busy} onChange={event => setProxyDraft(current => ({ ...current!, host: event.target.value }))} /></label>
                <label className="proxy-field"><span>{t('代理端口')}</span><input aria-label={t('代理端口')} type="number" min={1} max={65535} value={proxyDraft.port} disabled={!!busy} onChange={event => setProxyDraft(current => ({ ...current!, port: Number(event.target.value) }))} /></label>
              </div>
              <div className="sync-step-actions">
                <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void saveProxy()}>{busy === 'proxy' ? <Loader2 size={14} className="spin" /> : <Save size={14} />}{t('保存')}</button>
                <button type="button" className="text-button" disabled={!!busy || !overview?.repoProxy} onClick={() => void clearProxy()}>{t('恢复跟随全局')}</button>
                <button type="button" className="text-button" disabled={!!busy} onClick={() => { setProxyEditing(false); setProxyDraft(undefined); }}>{t('收起')}</button>
              </div>
              <p className="sync-help">{t('enabled=false 表示此仓库强制直连。留空地址会保存失败。')}</p>
            </div>}
          </section>

          <section className="sync-section">
            <h3>{t('本地改动')}<span>{files.length ? t('{0} 个文件：已暂存 {1} · 未暂存 {2} · 未跟踪 {3}', files.length, staged, unstaged, untracked) : t('没有未提交的改动')}</span></h3>
            {!!files.length && <details className="sync-files">
              <summary>{t('查看文件')}</summary>
              <ul>{files.slice(0, 80).map(file => <li key={file.path}><i className={`file-status ${fileStatusClass(statusLetter(file))}`}>{statusLetter(file)}</i><span title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>{file.path}</span></li>)}{files.length > 80 && <li className="sync-more">{t('另有 {0} 个文件未列出', files.length - 80)}</li>}</ul>
            </details>}
            <label className="sync-message"><span>{t('提交说明')}</span><textarea rows={2} maxLength={50000} value={message} disabled={!!busy || !files.length} placeholder={files.length ? t('描述这次改动') : t('没有改动，不需要提交说明')} onChange={event => setMessage(event.target.value)} /></label>
            <label className="sync-option"><input type="checkbox" checked={pull} disabled={!!busy} onChange={event => setPull(event.target.checked)} /><span>{t('推送前先拉取远端的更新')}</span><small>{t('本地已有提交发布在其他平台时自动改用合并，不改写已发布的历史。')}</small></label>
          </section>

          {error && <div className="sync-banner danger" role="alert">{error}</div>}
          {notice && <div className="sync-banner ok" role="status"><Check size={14} />{notice}</div>}

          {!!steps.length && <section className="sync-section">
            <h3>{t('执行结果')}<span>{allDone ? t('同步完成') : t('{0} 步，{1} 步失败', steps.length, steps.filter(step => step.status === 'failed').length)}</span></h3>
            <ol className="sync-steps">
              {steps.map(step => {
                const platform = step.platform;
                const failed = step.status === 'failed' && step.kind === 'push' && !!platform && latestPush(platform)?.id === step.id;
                const target = platform ? targets.find(item => item.platform === platform) : undefined;
                return <li key={step.id} className={`sync-step ${step.status}`}>
                  <span className="sync-step-icon" aria-hidden="true">{step.status === 'running' ? <Loader2 size={14} className="spin" /> : step.status === 'success' ? <Check size={14} /> : step.status === 'skipped' ? <Minus size={14} /> : <X size={14} />}</span>
                  <div className="sync-step-main">
                    <div className="sync-step-title"><strong>{t(step.title)}</strong>{step.commit && <code>{step.commit.slice(0, 8)}</code>}{step.platform && target && <span>{t('推送到 {0}/{1}', target.remote, branches[target.platform]?.trim() || target.branch)}</span>}</div>
                    {step.failure && <div className="sync-step-failure"><p>{step.failure.message}</p><p className="sync-hint">{step.failure.hint}</p></div>}
                    {(step.failure?.detail || step.output) && <details className="sync-step-output"><summary>{t('查看输出')}</summary><pre>{[step.failure?.detail, t(step.output)].filter(Boolean).join('\n')}</pre></details>}
                    {failed && <div className="sync-step-actions">
                      {step.failure?.kind === 'network' && !overview?.proxyEnabled && <button type="button" className="secondary-button" disabled={!!busy} onClick={onOpenSettings} title={t('推送超时？配置 GitHub 代理通常可以解决。')}>{t('去配置代理…')}</button>}
                      {step.failure?.kind === 'rejected' && <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void run({ pull: true })}>{t('先拉取再同步一次')}</button>}
                      <button type="button" className="secondary-button" disabled={!!busy} onClick={() => void retry(platform, false)}>{t('仅重试 {0}', PLATFORM_LABEL[platform])}</button>
                      {confirmForce === platform
                        ? <span className="sync-confirm">{t('远端上本地没有的提交会丢失。')}<button type="button" className="primary-button" disabled={!!busy} onClick={() => void retry(platform, true)}>{t('确认强制推送')}</button><button type="button" className="text-button" disabled={!!busy} onClick={() => setConfirmForce(undefined)}>{t('取消')}</button></span>
                        : <button type="button" className="text-button" disabled={!!busy} onClick={() => setConfirmForce(platform)}>{t('用本地历史覆盖远端…')}</button>}
                    </div>}
                  </div>
                </li>;
              })}
            </ol>
          </section>}
        </div>
        <footer className="sync-footer">
          <button type="button" className="secondary-button" disabled={!!busy} onClick={onClose}>{steps.length ? t('完成') : t('取消')}</button>
          <button type="button" className="primary-button" disabled={!canRun} onClick={() => void run()}>{busy === 'run' ? <Loader2 size={15} className="spin" /> : <Zap size={15} />}{steps.length ? t('再同步一次') : t('开始同步')}</button>
        </footer>
      </>}
      {dedupQueue.length > 0 && <DuplicateRemotePrompt queue={dedupQueue} resolved={dedupResolved} busy={!!busy} onMerge={dedupMerge} onDismiss={dedupDismiss} onCancel={dedupCancel} onMergeAllConventional={dedupMergeAll} />}
    </section>
  </div>;
}
