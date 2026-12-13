import { useEffect, useState } from 'react';
import { AlertTriangle, Check, FolderGit2, Loader2, X } from 'lucide-react';
import type { IgnoreTemplate, InitPreview, Platform, PlainFolder, RepoEntry } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import { PLATFORM_LABEL, formatBytes } from './MonitorSection';

interface Props { folder: PlainFolder; onClose: () => void; onDone: (entry: RepoEntry) => void }

const NONE = 'none';

/**
 * 初始化向导：选模板 → 核对将要提交的文件 → 填写提交说明与远程 → 执行。
 * 文件清单来自主进程的只读推演，确认之前目标目录不会被改动。
 */
export default function InitWizard({ folder, onClose, onDone }: Props) {
  const { t } = useI18n();
  const [templates, setTemplates] = useState<IgnoreTemplate[]>([]);
  const [choice, setChoice] = useState<string>(NONE);
  const [preview, setPreview] = useState<InitPreview>();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState(t('初始化提交'));
  const [urls, setUrls] = useState<Partial<Record<Platform, string>>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<RepoEntry>();

  useEffect(() => { void window.gitvista.ignoreTemplates().then(setTemplates, () => setTemplates([])); }, []);
  // 目录里已有 .gitignore 时不叠加模板，保持原样。
  const locked = preview?.existingIgnore === true;
  const templateId: string | null = choice === NONE || locked ? null : choice;

  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    void window.gitvista.previewInit(folder.path, templateId).then(value => {
      if (!alive) return;
      setPreview(value);
      // 切换模板后清单会变，只保留仍然存在的取消勾选。
      setExcluded(current => new Set([...current].filter(name => value.entries.some(entry => entry.name === name))));
    }, (cause: unknown) => { if (alive) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [folder.path, templateId]);

  const entries = preview?.entries || [];
  const included = entries.filter(entry => !excluded.has(entry.name));
  const totalFiles = included.reduce((total, entry) => total + entry.files, 0);
  const totalBytes = included.reduce((total, entry) => total + entry.bytes, 0);
  const toggle = (name: string) => setExcluded(current => { const next = new Set(current); if (next.has(name)) next.delete(name); else next.add(name); return next; });

  const submit = async () => {
    if (!preview || busy || loading) return;
    setBusy(true); setError('');
    try {
      const remotes = Object.fromEntries((Object.entries(urls) as [Platform, string | undefined][]).map(([platform, url]) => [platform, (url || '').trim()]).filter(([, url]) => url));
      const entry = await window.gitvista.initializeRepo(folder.path, { templateId, include: included.map(entry => entry.name), message: message.trim(), remotes });
      setDone(entry);
    } catch (cause) {
      setError(`${cause instanceof Error ? cause.message : String(cause)}\n${t('已完成的步骤不会回滚：目录如果已成为仓库，会出现在监控列表中，可在工作台继续提交。')}`);
    } finally { setBusy(false); }
  };

  return <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="init-wizard" role="dialog" aria-modal="true" aria-label={t('初始化 Git 仓库')}>
      <header><FolderGit2 size={16} /><h2>{t('初始化 Git 仓库')}</h2><span className="init-folder" title={folder.path}>{folder.path}</span><button type="button" className="icon-button" title={t('关闭')} aria-label={t('关闭')} disabled={busy} onClick={onClose}><X size={16} /></button></header>
      {done ? <div className="init-result">
        <span className="init-ok"><Check size={18} />{t('仓库已初始化')}</span>
        <p>{t('{0} 已成为 Git 仓库，首次提交包含 {1} 个文件。', done.name, totalFiles)}<br />{t('可以打开工作台查看变更与历史；双平台一键同步将在后续阶段提供。')}</p>
        <footer><button type="button" onClick={onClose}>{t('关闭')}</button><button type="button" className="primary-button" onClick={() => onDone(done)}>{t('在工作台中打开')}</button></footer>
      </div> : <>
        <div className="init-body">
          <section>
            <h3>{t('1 · 选择 .gitignore 模板')}</h3>
            {locked ? <p className="init-note">{t('目录中已有 .gitignore，将原样保留，不写入模板。')}</p> : <div className="init-templates">
              <button type="button" className="init-template" aria-pressed={choice === NONE} disabled={busy} onClick={() => setChoice(NONE)}><strong>{t('不创建 .gitignore')}</strong><small>{t('目录里所有文件都会进入提交清单')}</small></button>
              {templates.map(template => <button type="button" key={template.id} className="init-template" aria-pressed={choice === template.id} disabled={busy} onClick={() => setChoice(template.id)}><strong>{template.name}</strong><small>{t(template.description)}</small></button>)}
            </div>}
          </section>

          <section className="init-files">
            <h3>{t('2 · 确认要提交的内容')}<span>{t('{0} 个文件 · {1}', totalFiles, formatBytes(totalBytes))}{excluded.size ? ` · ${t('已排除 {0} 项', excluded.size)}` : ''}</span></h3>
            {!!preview?.warnings.length && <p className="init-warning">{preview.warnings.map(warning => t(warning.text, ...(warning.values || []))).join(' ')}</p>}
            <div className="init-file-list">
              {loading && <p className="init-note init-pad" role="status"><Loader2 size={13} className="spin" /> {t('正在统计文件…')}</p>}
              {!loading && !entries.length && <p className="init-note init-pad">{t('按当前选择没有可提交的文件。仓库会初始化，但不会创建提交。')}</p>}
              {!loading && entries.map(entry => <div key={entry.name} className="init-entry">
                <label className={`init-entry-row ${entry.warning ? 'warn' : ''}`}>
                  <input type="checkbox" checked={!excluded.has(entry.name)} disabled={busy} onChange={() => toggle(entry.name)} />
                  <span className="init-entry-name" title={entry.name}>{entry.name}</span>
                  <span className="init-entry-meta">{t('{0} 个文件', entry.files)} · {formatBytes(entry.bytes)}</span>
                  {entry.warning && <span className="init-entry-meta" title={t(entry.warning)}><AlertTriangle size={13} /></span>}
                </label>
                {(entry.warning || entry.sample.length > 1) && <details className="init-entry-detail">
                  <summary>{entry.warning ? t(entry.warning) : t('查看文件')}</summary>
                  {entry.sample.length > 0 && <pre>{entry.sample.join('\n')}{entry.files > entry.sample.length ? `\n… ${t('另有 {0} 个文件未列出', entry.files - entry.sample.length)}` : ''}</pre>}
                </details>}
              </div>)}
            </div>
          </section>

          <section className="init-options">
            <h3>{t('3 · 提交说明与远程仓库')}</h3>
            <label><span>{t('提交说明')}</span><textarea value={message} maxLength={50000} rows={2} disabled={busy} onChange={event => setMessage(event.target.value)} /></label>
            <div className="init-remotes">
              {(['github', 'gitee'] as Platform[]).map(platform => <label key={platform}><span>{t('{0} 远程地址（可选）', PLATFORM_LABEL[platform])}</span>
                <input value={urls[platform] || ''} placeholder={`https://${platform === 'github' ? 'github.com' : 'gitee.com'}/${t('用户名/仓库')}.git`} spellCheck={false} disabled={busy} onChange={event => setUrls(current => ({ ...current, [platform]: event.target.value }))} />
              </label>)}
            </div>
            <p className="init-hint">{t('远程按约定命名为 github / gitee，只登记地址，不会连接网络。自动创建远程仓库将在后续版本提供。')}</p>
          </section>
        </div>
        {error && <p className="init-error" role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>{t('取消')}</button>
          <button type="button" className="primary-button" disabled={busy || loading} onClick={() => void submit()}>{busy ? <Loader2 size={14} className="spin" /> : null}{busy ? t('正在初始化…') : totalFiles || templateId ? t('初始化并提交') : t('仅初始化仓库')}</button>
        </footer>
      </>}
    </section>
  </div>;
}
