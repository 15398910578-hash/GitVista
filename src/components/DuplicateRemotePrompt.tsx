import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, GitMerge } from 'lucide-react';
import type { DuplicateRemoteGroup } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import { PROTOCOL_LABEL, protocolChipClass } from '../lib/protocol';
import './dedup.css';

export interface DedupQueueItem { repo: string; group: DuplicateRemoteGroup }

interface Props {
  /** 待处理队列：逐个弹窗，顺序由调用方保证（按仓库路径，同一批内固定）。 */
  queue: DedupQueueItem[];
  /** 本批已处理（合并 / 暂不合并 / 取消）的数量，用于标题里的「第 N / M 个」。 */
  resolved: number;
  busy: boolean;
  /** 保留 keep 并移除该组其余远程名；remember 为真时记住这次决定。 */
  onMerge: (item: DedupQueueItem, keep: string, remember: boolean) => Promise<void>;
  /** 「暂不合并」：仅疑似相同组会显示这个按钮。 */
  onDismiss: (item: DedupQueueItem) => Promise<void>;
  /** 取消当前这一个：不做任何改动，仓库保持「待处理」，队列里的其余仓库照常弹出。 */
  onCancel: () => void;
  /** 「本次全部保留约定名」：一次性处理后续所有可自动处理的组。 */
  onMergeAllConventional?: () => Promise<void>;
}

/** 弹窗默认保留名：约定名（github / gitee）优先，其次当前上游指向的远程名；都不满足时取字典序第一个且不设主按钮。 */
function keepChoice(group: DuplicateRemoteGroup): { name: string; primary: boolean } {
  const conventional = group.members.find(member => member.conventional);
  if (conventional) return { name: conventional.name, primary: true };
  const upstream = group.members.find(member => member.name === group.upstreamRemote);
  if (upstream) return { name: upstream.name, primary: true };
  return { name: [...group.members].map(member => member.name).sort()[0], primary: false };
}

const PLATFORM_NAME_LABEL: Record<string, string> = { github: 'GitHub', gitee: 'Gitee' };

/**
 * 重复远程合并弹窗：同一地址存在多个远程名时询问保留哪个。
 * 取消 / Esc / 点击遮罩只影响当前这一个，不做任何改动；同批次其他仓库照常弹出。
 * 远程配置由所有 worktree 共享，合并的影响范围在弹窗内说明。
 */
export default function DuplicateRemotePrompt({ queue, resolved, busy, onMerge, onDismiss, onCancel, onMergeAllConventional }: Props) {
  const { t } = useI18n();
  const item = queue[0];
  const [pendingKeep, setPendingKeep] = useState<string>();
  const [remember, setRemember] = useState(false);
  const group = item?.group;
  const choice = group ? keepChoice(group) : undefined;
  const other = group && choice ? group.members.find(member => member.name !== choice.name) : undefined;
  const suspect = group?.suspect === true;
  const keepIsConventional = (name?: string) => !!group?.members.find(member => member.name === name)?.conventional;

  // Esc 等价于取消当前这一个（不等于取消全部）。用 ref 保存最新回调，监听器只在挂载时注册一次。
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelRef.current();
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);

  // 换下一个弹窗时重置局部状态。
  useEffect(() => { setPendingKeep(undefined); setRemember(false); }, [item?.repo, item?.group.host, item?.group.path]);

  if (!item || !group || !choice) return null;
  const rememberable = !suspect && keepIsConventional(choice.name);
  const droppedConventional = group.members.filter(member => member.conventional && member.name !== pendingKeep);
  const droppedPlatforms = [...new Set(droppedConventional.map(member => PLATFORM_NAME_LABEL[member.name] || member.name))].join('、');
  const droppedNames = droppedConventional.map(member => member.name).join('、');
  const canMergeAll = queue.length > 1 && queue.some(entry => !entry.group.suspect && entry.group.members.some(member => member.conventional));

  const merge = async (keep: string, withRemember: boolean) => {
    if (busy) return;
    // 记住的决定只允许「保留约定名」的场景：记住一个会让推送失效的决定没有意义。
    await onMerge(item, keep, withRemember && keepIsConventional(keep));
    setPendingKeep(undefined);
  };
  const choose = (keep: string) => {
    if (busy) return;
    if (keepIsConventional(keep)) void merge(keep, remember);
    else setPendingKeep(keep);
  };

  return <div className="modal-backdrop dedup-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onCancel(); }}>
    <section className="dedup-dialog" role="dialog" aria-modal="true" aria-label={t('发现重复的远程')}>
      <header className="dedup-header"><GitMerge size={16} /><h2>{t('发现重复的远程')}</h2><span className="dedup-progress">{t('第 {0} / {1} 个', resolved + 1, resolved + queue.length)}</span></header>
      <div className="dedup-body">
        <p className="dedup-repo" title={item.repo}>{item.repo.split(/[\\/]/).pop()}</p>
        <p>{t('以下远程指向同一个地址：')}</p>
        <ul className="dedup-members">
          {group.members.map(member => <li key={member.name}>
            <code>{member.name}</code>
            <span className="dedup-url" title={member.url}>{member.url.replace(/^[a-z+]+:\/\//i, '').replace(/^(?:[^@/]+@)/, '')}</span>
            <span className={protocolChipClass(member.protocol)}>{PROTOCOL_LABEL[member.protocol]}</span>
            {member.conventional && <em className="dedup-mark">{t('约定名')}</em>}
            {member.name === group.upstreamRemote && <em className="dedup-mark">{t('当前上游')} ✓</em>}
          </li>)}
        </ul>
        <p>{t('同一地址存在多个名字，可能导致推送目标不明确。合并后将只保留一个名字，其余会被移除。')}</p>
        <p className="dedup-note">{t('⚠️ 远程配置由所有 worktree 共享，合并会影响该仓库的全部 worktree。')}</p>
        {suspect && <div className="dedup-warning" role="alert">
          <p><AlertTriangle size={13} />{t('这些远程使用不同的传输协议，合并意味着选择其中一种连接方式。请确认你选择的那种在当前网络环境下可用。')}</p>
          <p>{t('协议不同时代理与令牌的生效方式也不同：代理按 HTTPS 地址匹配，令牌只注入 HTTPS 远程；合并成 SSH 会让两者同时失效。')}</p>
        </div>}
        {pendingKeep && <div className="dedup-confirm" role="alertdialog" aria-label={t('确认保留非约定名')}>
          <p><strong>{t('保留 {0} 并移除 {1} 会带来两个问题：', pendingKeep, droppedNames || other?.name || '')}</strong></p>
          <ol>
            <li>{t('该仓库将失去 {0} 推送能力——工具按远程名查找推送目标，名字不存在时一键同步会失败。', droppedPlatforms || (other ? PLATFORM_NAME_LABEL[other.name] || other.name : ''))}</li>
            <li>{t('下次绑定平台时会重新创建 {0}（指向同一地址），重复的远程会再次出现。', droppedNames || other?.name || '')}</li>
          </ol>
          <div className="dedup-confirm-actions">
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setPendingKeep(undefined)}>{t('返回')}</button>
            <button type="button" className="primary-button" disabled={busy} onClick={() => void merge(pendingKeep, false)}>{t('仍要保留 {0}', pendingKeep)}</button>
          </div>
        </div>}
      </div>
      <footer className="dedup-footer">
        {rememberable
          ? <label className="dedup-remember"><input type="checkbox" checked={remember} disabled={busy} onChange={event => setRemember(event.target.checked)} /><span>{t('记住我的选择，以后不再询问')}</span></label>
          : <span className="dedup-remember-hint">{suspect ? t('疑似相同组不能记住决定：协议不同必须每次确认。') : t('保留非约定名不能记住：记住一个会让推送失效的决定没有意义。')}</span>}
        <div className="dedup-actions">
          {suspect && <button type="button" className="secondary-button" disabled={busy} onClick={() => void onDismiss(item)}>{t('暂不合并')}</button>}
          {canMergeAll && onMergeAllConventional && <button type="button" className="secondary-button" disabled={busy} onClick={() => void onMergeAllConventional()}>{t('本次全部保留约定名')}</button>}
          <button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>{t('取消')}</button>
          {other && <button type="button" className="secondary-button" disabled={busy} onClick={() => choose(other.name)}>{t('保留 {0}', other.name)}</button>}
          <button type="button" className={`primary-button ${choice.primary ? '' : 'dedup-no-primary'}`} disabled={busy} onClick={() => choose(choice.name)}>{t('保留 {0}', choice.name)}</button>
        </div>
      </footer>
    </section>
  </div>;
}
