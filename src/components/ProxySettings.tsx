import { useEffect, useState } from 'react';
import { Check, Globe, Loader2, Save, Wand2, X } from 'lucide-react';
import type { DetectedProxy, ProxySetting, ProxyTestResult } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import './sync.css';

/**
 * GitHub 代理设置：代理只作用于 github.com 的请求，Gitee 始终直连。
 * 「测试连通性」测试的是已保存的配置，所以先保存再测试。
 */
export default function ProxySettings({ onError }: { onError: (message: string) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<ProxySetting>({ type: 'http', host: '127.0.0.1', port: 7890, enabled: false });
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState<'' | 'save' | 'test' | 'detect'>('');
  const [notice, setNotice] = useState('');
  const [detectNote, setDetectNote] = useState('');
  const [testResult, setTestResult] = useState<ProxyTestResult>();

  useEffect(() => {
    let alive = true;
    void window.gitvista.syncConfig().then(config => { if (alive) { setDraft({ ...config.proxy.github }); setLoaded(true); } }, (cause: unknown) => { if (alive) onError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { alive = false; };
  }, [onError]);

  const save = async () => {
    if (working) return;
    setWorking('save'); setNotice('');
    try { await window.gitvista.updateSyncConfig({ proxy: { github: draft } }); setNotice(t('代理设置已保存。')); }
    catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(''); }
  };
  const test = async () => {
    if (working) return;
    setWorking('test'); setTestResult(undefined); setNotice('');
    try { setTestResult(await window.gitvista.testSyncProxy()); }
    catch (cause) { setTestResult({ ok: false, message: cause instanceof Error ? cause.message : String(cause) }); }
    finally { setWorking(''); }
  };
  const detect = async () => {
    if (working) return;
    setWorking('detect'); setDetectNote('');
    try {
      const found: DetectedProxy = await window.gitvista.detectSyncProxy();
      if (found.found) {
        setDraft(current => ({ ...current, type: found.type, host: found.host, port: found.port }));
        setDetectNote(t(found.source === 'git' ? '已从 Git 全局配置（http.proxy）填入。' : '已从系统代理设置填入。'));
      } else setDetectNote(t('没有检测到系统代理或 Git 代理配置。'));
    } catch (cause) { setDetectNote(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(''); }
  };

  return <section className="settings-section proxy-settings">
    <h3><Globe size={15} />{t('GitHub 代理')}</h3>
    <p className="settings-help">{t('代理只作用于 GitHub 的请求，Gitee 始终直连。仅当你推送 GitHub 超时或连不上时才需要。保存后，工具里所有访问 GitHub 的操作都会自动走代理。')}</p>
    <div className="proxy-fields">
      <label className="proxy-field"><input type="checkbox" aria-label={t('为 GitHub 启用代理')} checked={draft.enabled} disabled={working !== ''} onChange={event => setDraft(current => ({ ...current, enabled: event.target.checked }))} /><span>{t('启用')}</span></label>
      <label className="proxy-field"><span>{t('类型')}</span><select aria-label={t('代理类型')} value={draft.type} disabled={working !== ''} onChange={event => setDraft(current => ({ ...current, type: event.target.value as ProxySetting['type'] }))}><option value="http">HTTP</option><option value="socks5">SOCKS5</option></select></label>
      <label className="proxy-field"><span>{t('代理地址')}</span><input aria-label={t('代理地址')} spellCheck={false} value={draft.host} disabled={working !== ''} onChange={event => setDraft(current => ({ ...current, host: event.target.value }))} /></label>
      <label className="proxy-field"><span>{t('代理端口')}</span><input aria-label={t('代理端口')} type="number" min={1} max={65535} value={draft.port} disabled={working !== ''} onChange={event => setDraft(current => ({ ...current, port: Number(event.target.value) }))} /></label>
      <div className="proxy-actions">
        <button type="button" className="secondary-button" disabled={working !== ''} onClick={() => void save()}>{working === 'save' ? <Loader2 size={14} className="spin" /> : <Save size={14} />}{t('保存')}</button>
        <button type="button" className="secondary-button" disabled={working !== '' || !loaded} onClick={() => void test()} title={t('未启用代理时测试直连；已启用时测试代理。')}>{working === 'test' ? <Loader2 size={14} className="spin" /> : <Globe size={14} />}{t('测试连通性')}</button>
        <button type="button" className="secondary-button" disabled={working !== ''} onClick={() => void detect()}>{working === 'detect' ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />}{t('读取系统代理')}</button>
      </div>
    </div>
    {testResult && <p className={`proxy-test-result ${testResult.ok ? 'ok' : 'fail'}`}>{testResult.ok ? <Check size={13} /> : <X size={13} />}{testResult.ok ? t('代理可用，延迟 {0} 毫秒。', testResult.latencyMs ?? 0) : t(testResult.message)}</p>}
    {notice && <p className="settings-help token-backend" role="status"><Check size={13} />{notice}</p>}
    {detectNote && <p className="settings-help token-backend" role="status"><Wand2 size={13} />{detectNote}</p>}
  </section>;
}
