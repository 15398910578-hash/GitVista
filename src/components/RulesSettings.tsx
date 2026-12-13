import { useEffect, useState } from 'react';
import { GitBranch, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import type { Platform } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import './sync.css';

interface Row { pattern: string; github: boolean; gitee: boolean }

/** 模式非法时返回提示文案；合法返回空字符串（与主进程 path-rules 的语义一致）。 */
function patternError(pattern: string): string {
  const value = pattern.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  if (!value) return '';
  const absolute = /^[a-z]:\//i.test(value) || value.startsWith('/');
  if (!absolute) return 'invalid';
  if (value.endsWith('/**')) return value.slice(0, -3).includes('*') ? 'invalid' : '';
  return value.includes('*') ? 'invalid' : '';
}

/** 路径映射规则：不同文件夹的仓库自动套用对应平台（手动绑定过的仓库不受影响）。 */
export default function RulesSettings({ onError }: { onError: (message: string) => void }) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Row[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [matches, setMatches] = useState<{ rule: string; repos: string[] }[]>([]);

  const refreshMatches = () => void window.gitvista.rulesMatches().then(list => setMatches(list.map(item => ({ rule: item.rule, repos: item.repos }))), () => setMatches([]));

  useEffect(() => {
    void window.gitvista.syncConfig().then(config => {
      setRows(config.rules.map(rule => ({ pattern: rule.pathPattern, github: rule.platforms.includes('github'), gitee: rule.platforms.includes('gitee') })));
      setLoaded(true);
      refreshMatches();
    }, cause => onError(cause instanceof Error ? cause.message : String(cause)));
  }, [onError]);

  const update = (index: number, patch: Partial<Row>) => setRows(current => current.map((row, i) => i === index ? { ...row, ...patch } : row));
  const add = () => setRows(current => [...current, { pattern: '', github: true, gitee: true }]);
  const remove = (index: number) => setRows(current => current.filter((_, i) => i !== index));

  const save = async () => {
    if (working) return;
    setWorking(true); setNotice('');
    try {
      const config = await window.gitvista.updateSyncConfig({
        rules: rows.filter(row => row.pattern.trim() && !patternError(row.pattern.trim()))
          .map(row => ({ pathPattern: row.pattern.trim(), platforms: ([row.github && 'github', row.gitee && 'gitee'].filter(Boolean) as Platform[]) })),
      });
      setRows(config.rules.map(rule => ({ pattern: rule.pathPattern, github: rule.platforms.includes('github'), gitee: rule.platforms.includes('gitee') })));
      setNotice(t('路径映射规则已保存。'));
      await window.gitvista.monitorRefresh();
      refreshMatches();
    } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(false); }
  };

  const matchCount = (pattern: string) => matches.find(item => item.rule === pattern.replace(/\\/g, '/').replace(/\/+$/, ''));

  return <section className="settings-section rules-settings">
    <h3><GitBranch size={15} />{t('路径映射规则')}</h3>
    <p className="settings-help">{t('不同文件夹的仓库自动套用对应平台：新仓库按命中的规则显示平台与同步建议，手动绑定过的仓库不受影响。模式形如 D:/Projects/OpenSource/**（匹配整个目录树），或填写精确目录。')}</p>
    <div className="rules-list">
      {rows.map((row, index) => {
        const error = row.pattern.trim() ? patternError(row.pattern) : '';
        const count = matchCount(row.pattern.trim())?.repos.length;
        return <div key={index} className="rule-row">
          <input className="rule-pattern" aria-label={t('规则模式')} spellCheck={false} value={row.pattern} disabled={working} placeholder="D:/Projects/OpenSource/**" onChange={event => update(index, { pattern: event.target.value })} />
          <label className="rule-platform"><input type="checkbox" checked={row.github} disabled={working} onChange={event => update(index, { github: event.target.checked })} />GitHub</label>
          <label className="rule-platform"><input type="checkbox" checked={row.gitee} disabled={working} onChange={event => update(index, { gitee: event.target.checked })} />Gitee</label>
          <button type="button" className="icon-button" title={t('删除此规则')} aria-label={t('删除此规则')} disabled={working} onClick={() => remove(index)}><Trash2 size={14} /></button>
          {error ? <span className="rule-error">{t('规则模式不正确：请使用绝对路径，通配符只能是结尾的 /**（如 D:/Projects/OpenSource/**）。')}</span>
            : count !== undefined ? <span className="rule-error">{t('命中 {0} 个仓库', count)}</span> : null}
        </div>;
      })}
    </div>
    <div className="rules-actions">
      <button type="button" className="secondary-button" disabled={working || !loaded} onClick={add}><Plus size={14} />{t('添加规则')}</button>
      <button type="button" className="secondary-button" disabled={working || !loaded} onClick={() => void save()}>{working ? <Loader2 size={14} className="spin" /> : <Save size={14} />}{t('保存')}</button>
    </div>
    {notice && <p className="settings-help token-backend" role="status">{notice}</p>}
  </section>;
}
