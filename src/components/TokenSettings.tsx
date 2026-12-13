import { useEffect, useState } from 'react';
import { Check, KeyRound, Loader2, Save, ShieldCheck, Trash2, X, Zap } from 'lucide-react';
import type { Platform, SyncTokensStatus } from '../../shared/types';
import { useI18n } from '../lib/i18n';
import { PLATFORM_LABEL } from './MonitorSection';
import './sync.css';

const PLATFORM_ORDER: Platform[] = ['github', 'gitee'];

interface VerifyResult { ok: boolean; text: string }

/**
 * GitHub / Gitee 访问令牌设置。
 * 令牌明文只在输入框里出现一次：保存进系统钥匙串之后，界面不再能把它读出来，只能看到「已保存」。
 * 「验证」按钮会用已保存的令牌请求平台 API，当场发现令牌无效，而不是等到推送失败。
 */
export default function TokenSettings({ onError }: { onError: (message: string) => void }) {
  const { t } = useI18n();
  const [status, setStatus] = useState<SyncTokensStatus>();
  const [secrets, setSecrets] = useState<Partial<Record<Platform, string>>>({});
  const [names, setNames] = useState<Partial<Record<Platform, string>>>({});
  const [working, setWorking] = useState<{ kind: 'save' | 'clear' | 'test'; platform: Platform }>();
  const [notice, setNotice] = useState('');
  const [verify, setVerify] = useState<Partial<Record<Platform, VerifyResult>>>({});
  const busyOf = (kind: 'save' | 'clear' | 'test', platform: Platform) => !!working && working.kind === kind && working.platform === platform;

  useEffect(() => {
    let alive = true;
    void window.gitvista.syncTokens().then(value => { if (alive) setStatus(value); }, (cause: unknown) => { if (alive) onError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { alive = false; };
  }, [onError]);

  const forget = (platform: Platform) => {
    setVerify(current => { const next = { ...current }; delete next[platform]; return next; });
    setSecrets(current => ({ ...current, [platform]: '' }));
  };
  const save = async (platform: Platform) => {
    const token = (secrets[platform] || '').trim();
    if (!token || working) return;
    setWorking({ kind: 'save', platform }); setNotice(''); forget(platform);
    try {
      setStatus(await window.gitvista.setSyncToken(platform, names[platform] ?? status?.tokens[platform].username ?? '', token));
      setNotice(t('{0} 的访问令牌已保存。', PLATFORM_LABEL[platform]));
    } catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(undefined); }
  };
  const clear = async (platform: Platform) => {
    if (working) return;
    setWorking({ kind: 'clear', platform }); setNotice(''); forget(platform);
    try { setStatus(await window.gitvista.clearSyncToken(platform)); setNotice(t('{0} 的访问令牌已删除。', PLATFORM_LABEL[platform])); }
    catch (cause) { onError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setWorking(undefined); }
  };
  const test = async (platform: Platform) => {
    if (working) return;
    setWorking({ kind: 'test', platform }); setVerify(current => ({ ...current, [platform]: { ok: true, text: t('正在验证…') } }));
    try {
      const result = await window.gitvista.testSyncToken(platform);
      setVerify(current => ({ ...current, [platform]: { ok: result.ok, text: result.ok && result.login ? t('令牌有效，账号：{0}', result.login) : t(result.message || '验证失败。') } }));
    } catch (cause) { setVerify(current => ({ ...current, [platform]: { ok: false, text: cause instanceof Error ? cause.message : String(cause) } })); }
    finally { setWorking(undefined); }
  };

  const backend = status?.backend === 'keychain' ? t('令牌保存在系统钥匙串（Windows 凭据管理器），不写入任何配置文件。')
    : status?.backend === 'file' ? t('系统钥匙串不可用：令牌已加密保存在本机，加密主密钥单独存放。')
    : t('系统钥匙串不可用：令牌只在本次运行期间保留，重启后需要重新填写。');

  return <section className="settings-section token-settings">
    <h3><KeyRound size={15} />{t('平台访问令牌')}</h3>
    <p className="settings-help">{t('推送到 GitHub / Gitee 的 HTTPS 远程时使用。保存后，工具里所有的获取、拉取、推送都会自动带上令牌；界面和日志里不会显示令牌明文。')}</p>
    <div className="token-list">
      {PLATFORM_ORDER.map(platform => {
        const token = status?.tokens[platform];
        return <div key={platform} className="token-row">
          <span className={`monitor-platform ${platform}`}>{PLATFORM_LABEL[platform]}</span>
          <span className={`token-state ${token?.hasToken ? 'saved' : ''}`}>{token ? token.hasToken ? t('已保存') : t('未配置') : t('读取中…')}</span>
          <label className="token-field"><span>{t('用户名')}</span><input spellCheck={false} autoComplete="off" disabled={!!working} value={names[platform] ?? token?.username ?? ''} onChange={event => setNames(current => ({ ...current, [platform]: event.target.value }))} /></label>
          <label className="token-field token-secret"><span>{t('访问令牌')}</span><input type="password" autoComplete="new-password" spellCheck={false} disabled={!!working} value={secrets[platform] || ''} onChange={event => setSecrets(current => ({ ...current, [platform]: event.target.value }))} placeholder={token?.hasToken ? t('已保存；输入新令牌可替换') : t('粘贴个人访问令牌')} /></label>
          <button type="button" className="secondary-button" disabled={!!working || !(secrets[platform] || '').trim()} onClick={() => void save(platform)}>{busyOf('save', platform) ? <Loader2 size={14} className="spin" /> : <Save size={14} />}{t('保存')}</button>
          <button type="button" className="secondary-button" disabled={!!working || !token?.hasToken} onClick={() => void test(platform)}>{busyOf('test', platform) ? <Loader2 size={14} className="spin" /> : <Zap size={14} />}{t('验证')}</button>
          <button type="button" className="icon-button" title={t('删除已保存的令牌')} aria-label={t('删除已保存的令牌')} disabled={!!working || !token?.hasToken} onClick={() => void clear(platform)}>{busyOf('clear', platform) ? <Loader2 size={14} className="spin" /> : <Trash2 size={14} />}</button>
          {verify[platform] && <span className={`token-verify ${verify[platform]!.ok ? 'ok' : 'fail'}`}>{verify[platform]!.ok ? <Check size={13} /> : <X size={13} />}{verify[platform]!.text}</span>}
        </div>;
      })}
    </div>
    <p className="settings-help">{t('GitHub 建议使用细粒度令牌：仓库内容的读写权限 + Workflow 权限（项目里含工作流文件时，推送必须有它）；Gitee 需勾选 projects（仓库读写）。用户名一般保持默认即可。')}</p>
    <p className="settings-help token-backend"><ShieldCheck size={13} />{backend}</p>
    {notice && <p className="settings-help token-backend" role="status"><Check size={13} />{notice}</p>}
  </section>;
}
