import { useEffect, useState } from 'react';
import { ScrollText, Trash2, X } from 'lucide-react';
import type { OpLogEntry } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import './oplog.css';

type Filter = 'all' | 'write' | 'network' | 'fail';
const FILTER_LABEL: Record<Filter, string> = { all: '全部', write: '写操作', network: '网络', fail: '失败' };
const KIND_LABEL: Record<OpLogEntry['kind'], string> = { read: '读', write: '写', network: '网络' };
const OUTCOME_LABEL: Partial<Record<OpLogEntry['outcome'], string>> = { timeout: '超时', aborted: '已取消', 'spawn-error': '无法启动' };
const PLAIN_ARGUMENT = /^[A-Za-z0-9_@%+=:,./^~-]+$/;

/** 展示用的命令行：含空格或特殊字符的参数加引号。只用于显示，永远不用于执行。 */
export function formatCommand(args: string[]): string {
  return ['git', ...args].map(argument => PLAIN_ARGUMENT.test(argument) ? argument : `'${argument.replace(/'/g, `'\\''`)}'`).join(' ');
}

/**
 * 操作日志：主进程执行的每一条 Git 命令（参数、耗时、退出码、输出）。
 * 日志只存在于本次运行的内存里，凭证在写入前已脱敏。
 */
export default function OpLogPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [entries, setEntries] = useState<OpLogEntry[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [hideAborted, setHideAborted] = useState(true);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (!open) return;
    let alive = true;
    let timer: number | undefined;
    const pending: OpLogEntry[] = [];
    void window.gitvista.opLogEntries().then(list => { if (alive) setEntries(list); });
    const stop = window.gitvista.onOpLogEntry(event => {
      if (!alive) return;
      if (event.type === 'cleared') { pending.length = 0; setEntries([]); return; }
      // 一次全量刷新会连续产生几十条记录，攒一小批再渲染。
      pending.push(event.entry);
      clearTimeout(timer);
      timer = window.setTimeout(() => { const batch = pending.splice(0); setEntries(current => [...current, ...batch].slice(-500)); }, 120);
    });
    return () => { alive = false; stop(); clearTimeout(timer); };
  }, [open]);

  if (!open) return null;
  const matched = (entry: OpLogEntry) => filter === 'all' || (filter === 'fail' ? entry.outcome !== 'ok' && entry.outcome !== 'aborted' : entry.kind === filter);
  const visible = entries.filter(entry => matched(entry) && !(hideAborted && entry.outcome === 'aborted')).reverse();
  const toggle = (id: number) => setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return <aside className="oplog" role="dialog" aria-label={t('操作日志')}>
    <header className="oplog-head">
      <ScrollText size={15} />
      <strong>{t('操作日志')}</strong>
      <span className="small-badge">{t('{0} 条', visible.length)}</span>
      <div className="oplog-filters" role="group" aria-label={t('筛选')}>
        {(Object.keys(FILTER_LABEL) as Filter[]).map(value => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{t(FILTER_LABEL[value])}</button>)}
      </div>
      <label className="oplog-aborted" title={t('工作台切换仓库或重新查询时会主动取消过期的读取，这类记录通常没有排查价值。')}>
        <input type="checkbox" checked={hideAborted} onChange={event => setHideAborted(event.target.checked)} />{t('隐藏已取消')}
      </label>
      <span className="oplog-spacer" />
      <button type="button" className="icon-button" title={t('清空日志')} aria-label={t('清空日志')} disabled={!entries.length} onClick={() => void window.gitvista.clearOpLog().catch(() => undefined)}><Trash2 size={14} /></button>
      <button type="button" className="icon-button" title={t('关闭')} aria-label={t('关闭')} onClick={onClose}><X size={16} /></button>
    </header>
    <p className="oplog-tip">{t('记录每一条实际执行的 Git 命令：参数、耗时、退出码与输出。凭证已脱敏；日志只保存在本次运行的内存中。')}</p>
    <div className="oplog-list">
      {!visible.length && <p className="oplog-empty">{entries.length ? t('没有符合筛选条件的记录。') : t('还没有执行过 Git 命令。刷新监控目录或进行操作后，这里会显示每条命令及其结果。')}</p>}
      {visible.slice(0, 300).map(entry => {
        const openRow = expanded.has(entry.id);
        const special = OUTCOME_LABEL[entry.outcome];
        return <div key={entry.id} className={`oplog-entry ${entry.outcome}`}>
          <button type="button" className="oplog-row" aria-expanded={openRow} onClick={() => toggle(entry.id)}>
            <span className="oplog-time">{new Date(entry.time).toLocaleTimeString([], { hour12: false })}</span>
            <span className="oplog-outcome">{special ? t(special) : `${t('退出码')} ${entry.code}`}</span>
            <span className="oplog-kind">{t(KIND_LABEL[entry.kind])}</span>
            <span className="oplog-duration">{t('{0} 毫秒', entry.durationMs)}</span>
            <code className="oplog-command" title={formatCommand(entry.args)}>{formatCommand(entry.args)}</code>
          </button>
          {openRow && <div className="oplog-output">
            <p className="oplog-cwd">{t('目录')}：{entry.cwd}</p>
            {entry.stdout && <pre>{entry.stdout}</pre>}
            {entry.stderr && <pre className="oplog-stderr">{entry.stderr}</pre>}
            {!entry.stdout && !entry.stderr && <p className="oplog-none">{t('没有输出。')}</p>}
          </div>}
        </div>;
      })}
      {visible.length > 300 && <p className="oplog-empty">{t('仅显示最近 300 条，可缩小筛选范围。')}</p>}
    </div>
  </aside>;
}
