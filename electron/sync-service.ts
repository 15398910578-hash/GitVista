/**
 * 双平台同步的业务层：平台绑定、令牌状态、推送结果的持久化。
 *
 * Git 操作本身在 git-service 里完成；这里负责把配置、令牌与执行结果串起来。
 * 推送结果在每一步结束的那一刻就写入配置文件，应用重启后仍能看到「某平台待重试」。
 */
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as git from './git-service';
import { matchPathRules } from './path-rules';
import type { DuplicateRemoteService } from './remote-dedup-service';
import { CredentialStore, DEFAULT_TOKEN_USERNAME, validToken, validTokenUsername } from './credential-store';
import { pathKey, SyncConfigStore } from './sync-config';
import { PLATFORMS } from '../shared/types';
import type { DetectedProxy, Platform, ProxySetting, ProxyTestResult, PushOutcome, RemoteBinding, RemoteCreateOptions, SyncConfig, SyncFailure, SyncOverview, SyncPlan, SyncResult, SyncStep, SyncTokensStatus } from '../shared/types';

const LABEL: Record<Platform, string> = { github: 'GitHub', gitee: 'Gitee' };

function platformOf(value: unknown): Platform {
  const platform = PLATFORMS.find(item => item === value);
  if (!platform) throw new Error('不支持的平台。');
  return platform;
}

export interface RemoteCreateResult { ok: boolean; created: boolean; url?: string; message: string }

/** 用平台 API 创建个人仓库：GitHub 走 /user/repos，Gitee 走 /api/v5/user/repos。令牌通过临时文件传递。 */
export async function createRemoteViaApi(platform: Platform, token: string, options: { name: string; isPrivate: boolean; description: string }): Promise<RemoteCreateResult> {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gitvista-create-'));
  const bodyFile = path.join(temporary, 'body.json');
  const outputFile = path.join(temporary, 'out.json');
  try {
    const body = platform === 'github'
      ? JSON.stringify({ name: options.name, private: options.isPrivate, description: options.description || undefined })
      : JSON.stringify({ name: options.name, private: options.isPrivate, description: options.description || undefined, access_token: token });
    await fs.writeFile(bodyFile, body, { mode: 0o600 });
    const args = platform === 'github'
      ? ['-s', '-o', outputFile, '-w', '%{http_code}', '--max-time', '30', '-X', 'POST', '-H', 'Accept: application/vnd.github+json', '-H', 'Authorization: Bearer ' + token, '-H', 'Content-Type: application/json', '--data', '@' + bodyFile, 'https://api.github.com/user/repos']
      : ['-s', '-o', outputFile, '-w', '%{http_code}', '--max-time', '30', '-X', 'POST', '-H', 'Content-Type: application/json', '--data', '@' + bodyFile, 'https://gitee.com/api/v5/user/repos'];
    const code = await new Promise<string>((resolve, reject) => {
      execFile('curl', args, { windowsHide: true, timeout: 35_000, encoding: 'utf8' }, (error, stdout) => {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') reject(Object.assign(new Error('NO_CURL')));
        else if (error) reject(Object.assign(new Error('UNREACHABLE')));
        else resolve(stdout.trim());
      });
    });
    let parsed: { html_url?: unknown; clone_url?: unknown; message?: unknown } = {};
    try { parsed = JSON.parse(await fs.readFile(outputFile, 'utf8')); } catch { /* 响应非 JSON：按失败处理 */ }
    const url = typeof parsed.html_url === 'string' ? parsed.html_url : typeof parsed.clone_url === 'string' ? parsed.clone_url : undefined;
    if (code === '201' && url) return { ok: true, created: true, url, message: '' };
    const messageText = typeof parsed.message === 'string' ? parsed.message.slice(0, 300) : '';
    if (/already exist/i.test(messageText)) return { ok: false, created: false, message: '同名远程仓库已存在：直接填入地址绑定即可。' };
    if (code === '401' || code === '403') return { ok: false, created: false, message: '令牌无效或缺少创建仓库的权限（GitHub 细粒度令牌需要勾选仓库管理权限）。' };
    if (code === '000') return { ok: false, created: false, message: '无法连接平台网站：请检查网络；国内访问 GitHub 通常需要代理。' };
    return { ok: false, created: false, message: '创建失败：平台返回了非预期的响应，请稍后再试。' };
  } catch (error) {
    const kind = (error as Error).message;
    if (kind === 'NO_CURL') return { ok: false, created: false, message: '本机没有可用的 curl，无法自动创建远程仓库。' };
    return { ok: false, created: false, message: '无法连接平台网站：请检查网络；国内访问 GitHub 通常需要代理。' };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export interface TokenVerification { ok: boolean; login?: string; message?: string }

/** 从一段代理地址文本（如 socks5://127.0.0.1:7890 或 127.0.0.1:7890）解析类型、主机与端口。 */
export function parseProxyUrlText(value: string): { type: 'http' | 'socks5'; host: string; port: number } | undefined {
  const match = /^(?:(socks5h?):\/\/)?(?:([^/:@]+)@)?([\w.:\-\[\]]+):(\d+)\/?$/.exec(value.trim());
  if (!match) return undefined;
  const numberPort = Number(match[4]);
  if (!Number.isInteger(numberPort) || numberPort < 1 || numberPort > 65535) return undefined;
  return { type: match[1] ? 'socks5' : 'http', host: match[3], port: numberPort };
}

/** 解析 Windows 注册表的系统代理：ProxyEnable + ProxyServer（支持 http=…;https=…;socks=… 复合格式）。 */
export function parseSystemProxySetting(enabled: string, server: string): { type: 'http' | 'socks5'; host: string; port: number } | undefined {
  if (!/0x1/i.test(enabled || '')) return undefined;
  const value = (server || '').trim();
  if (!value) return undefined;
  if (value.includes('=')) {
    for (const scheme of ['https', 'http', 'socks']) {
      const entry = value.split(';').find(part => part.trim().toLowerCase().startsWith(scheme + '='));
      if (!entry) continue;
      const parsed = parseProxyUrlText(entry.slice(entry.indexOf('=') + 1));
      if (parsed) return parsed.type === 'socks5' ? parsed : { ...parsed, type: scheme === 'socks' ? 'socks5' : 'http' };
    }
    return undefined;
  }
  return parseProxyUrlText(value);
}

/** 不走代理，直接访问 GitHub API：hosts 类加速（如 Watt Toolkit）对直连同样生效。 */
export async function verifyGitHubDirect(): Promise<ProxyTestResult> {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gitvista-directtest-'));
  const outputFile = path.join(temporary, 'out.json');
  const started = Date.now();
  try {
    const code = await new Promise<string>((resolve, reject) => {
      execFile('curl', ['-s', '-o', outputFile, '-w', '%{http_code}', '--max-time', '15', 'https://api.github.com'], { windowsHide: true, timeout: 20_000, encoding: 'utf8' }, (error, stdout) => {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') reject(Object.assign(new Error('NO_CURL')));
        else if (error) reject(Object.assign(new Error('UNREACHABLE')));
        else resolve(stdout.trim());
      });
    });
    if (code === '000') return { ok: false, message: '当前网络无法直连 GitHub：如已开启 Watt Toolkit 等加速工具，请确认加速已生效；否则可配置代理后重试。' };
    return { ok: true, latencyMs: Date.now() - started, message: '可以直连 GitHub（当前无需代理）。' };
  } catch {
    return { ok: false, message: '本机没有可用的 curl，无法测试连通性。' };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

/** 用 curl 经代理访问 GitHub：收到任何 HTTP 响应（含 401/403）都算代理可用。 */
export async function verifyProxyConnectivity(proxy: { type: 'http' | 'socks5'; host: string; port: number }): Promise<ProxyTestResult> {
  const scheme = proxy.type === 'socks5' ? 'socks5h' : 'http';
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gitvista-proxytest-'));
  const outputFile = path.join(temporary, 'out.json');
  const started = Date.now();
  try {
    const code = await new Promise<string>((resolve, reject) => {
      execFile('curl', ['-s', '-o', outputFile, '-w', '%{http_code}', '--max-time', '15', '-x', `${scheme}://${proxy.host}:${proxy.port}`, 'https://api.github.com'], { windowsHide: true, timeout: 20_000, encoding: 'utf8' }, (error, stdout) => {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') reject(Object.assign(new Error('NO_CURL'), { code: 'NO_CURL' }));
        else if (error) reject(Object.assign(new Error('UNREACHABLE'), { code: 'UNREACHABLE' }));
        else resolve(stdout.trim());
      });
    });
    const latencyMs = Date.now() - started;
    if (code === '000') return { ok: false, message: '无法通过代理连接 GitHub：请检查代理地址与端口，或确认代理正在运行。' };
    return { ok: true, latencyMs, message: `HTTP ${code}` };
  } catch (error) {
    const kind = (error as Error).message;
    if (kind === 'NO_CURL') return { ok: false, message: '本机没有可用的 curl，无法测试连通性。' };
    return { ok: false, message: '无法通过代理连接 GitHub：请检查代理地址与端口，或确认代理正在运行。' };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

/** 用平台自己的 API 验证令牌：能连上并返回账号名才算有效。永远不在结果里包含令牌本身。 */
export async function verifyPlatformToken(platform: Platform, token: string): Promise<TokenVerification> {
  // 用 curl 而不是 Node 的 fetch：部分机器的 Node 无法校验平台的 TLS 证书链，而 curl 走系统证书。
  // 令牌通过临时配置文件传给 curl（权限 0600），不出现在命令行里，用完即删。
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gitvista-verify-'));
  const configFile = path.join(temporary, 'curl-config.txt');
  const outputFile = path.join(temporary, 'out.json');
  try {
    const target = platform === 'github' ? 'https://api.github.com/user' : 'https://gitee.com/api/v5/user';
    const lines = platform === 'github'
      ? [`header = "Authorization: Bearer ${token}"`, `url = "${target}"`]
      : [`url = "${target}?access_token=${encodeURIComponent(token)}"`];
    await fs.writeFile(configFile, lines.join('\n') + '\n', { mode: 0o600 });
    const code = await new Promise<string>((resolve, reject) => {
      execFile('curl', ['-s', '-o', outputFile, '-w', '%{http_code}', '--max-time', '20', '-K', configFile], { windowsHide: true, timeout: 25_000, encoding: 'utf8' }, (error, stdout) => {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') reject(new Error('NO_CURL'));
        else if (error) reject(new Error('NETWORK'));
        else resolve(stdout.trim());
      });
    });
    let body: { login?: unknown; message?: unknown } = {};
    try { body = JSON.parse(await fs.readFile(outputFile, 'utf8')); } catch { /* 响应不是 JSON：按失败处理 */ }
    if (code === '200' && typeof body.login === 'string' && body.login) return { ok: true, login: body.login };
    if (code === '401') return { ok: false, message: '令牌无效或已过期，请重新生成并保存。' };
    if (code === '403') return { ok: false, message: '平台拒绝了请求：令牌可能缺少权限，或触发了接口限流，稍后再试。' };
    return { ok: false, message: '验证失败：平台返回了非预期的响应，请稍后再试。' };
  } catch (error) {
    // 不透出底层错误：某些错误信息里可能带有带令牌的请求地址。
    const kind = error instanceof Error ? error.message : '';
    return {
      ok: false,
      message: kind === 'NO_CURL'
        ? '本机没有可用的 curl，无法验证令牌；保存后直接推送也可以。'
        : '无法连接平台网站：请检查网络；国内访问 GitHub 通常需要代理。',
    };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export class SyncService {
  private readonly credentials: CredentialStore;
  private readonly running = new Set<string>();
  private progress: ((planId: string, step: SyncStep) => void) | undefined;
  /** 重复远程检测与自动套用；由 main 注入（remote-dedup-service 不反向依赖本模块，避免循环引用）。 */
  private dedup: DuplicateRemoteService | undefined;

  /** userData 目录用来存放钥匙串不可用时的加密令牌文件。 */
  constructor(private readonly config: SyncConfigStore, userData: string) {
    this.credentials = new CredentialStore(userData);
    // 注册之后，所有网络命令在执行前都会自动带上已保存的平台令牌与 GitHub 代理。
    git.setPlatformCredentialProvider(platform => this.credential(platform));
    // 代理按仓库解析：仓库单独覆盖优先（enabled=false 表示此仓库强制直连），否则跟随全局。
    git.setGitHubProxyProvider(cwd => this.repoProxyFor(cwd));
  }

  setDuplicateRemoteService(dedup: DuplicateRemoteService): void { this.dedup = dedup; }

  /** 该仓库是否有一键同步正在进行；重复远程合并会据此拒绝（正在同步的仓库不提示、不合并）。 */
  isRunning(repoPath: string): boolean { return this.running.has(pathKey(repoPath)); }

  private repoProxyFor(cwd: string): ProxySetting | undefined {
    const override = this.config.current.repos[pathKey(cwd)]?.proxy;
    return override || this.config.current.proxy.github;
  }

  async load(): Promise<void> { await this.credentials.load(); }
  onProgress(listener: (planId: string, step: SyncStep) => void): void { this.progress = listener; }

  private async credential(platform: Platform): Promise<{ username: string; secret: string } | undefined> {
    const secret = await this.credentials.get(platform);
    return secret ? { username: this.username(platform), secret } : undefined;
  }

  private username(platform: Platform): string {
    return this.config.current.usernames[platform] || DEFAULT_TOKEN_USERNAME[platform];
  }

  /** 令牌只回报「是否已保存」，明文永远不出主进程。 */
  async tokens(): Promise<SyncTokensStatus> {
    const tokens = Object.fromEntries(await Promise.all(PLATFORMS.map(async platform => [platform, { platform, username: this.username(platform), hasToken: !!(await this.credentials.get(platform)) }]))) as SyncTokensStatus['tokens'];
    return { backend: this.credentials.backend, tokens };
  }

  async setToken(platformValue: unknown, usernameValue: unknown, tokenValue: unknown): Promise<SyncTokensStatus> {
    const platform = platformOf(platformValue);
    const username = validTokenUsername(usernameValue, platform);
    const token = validToken(tokenValue);
    await this.credentials.set(platform, token);
    await this.config.update(draft => { draft.usernames[platform] = username; });
    return this.tokens();
  }

  async clearToken(platformValue: unknown): Promise<SyncTokensStatus> {
    await this.credentials.clear(platformOf(platformValue));
    return this.tokens();
  }

  /** 用已保存的令牌请求平台 API，当场确认令牌有效。 */
  async testToken(platformValue: unknown): Promise<TokenVerification> {
    const platform = platformOf(platformValue);
    const token = await this.credentials.get(platform);
    if (!token) return { ok: false, message: '尚未保存该平台的访问令牌。' };
    return verifyPlatformToken(platform, token);
  }

  /** 测试 GitHub 连通性：未启用代理时测试直连（hosts 类加速同样生效），已启用时测试代理。 */
  async testProxy(): Promise<ProxyTestResult> {
    const proxy = this.config.current.proxy.github;
    if (proxy.enabled) return verifyProxyConnectivity(proxy);
    return verifyGitHubDirect();
  }

  /** 读取代理配置：优先 Git 全局配置（更明确），其次 Windows 系统代理。 */
  async detectSystemProxy(): Promise<DetectedProxy> {
    const exec = (file: string, args: string[]) => new Promise<string>(resolve => execFile(file, args, { windowsHide: true, timeout: 8000, encoding: 'utf8' }, (error, stdout) => resolve(error ? '' : String(stdout))));
    const gitValue = (await exec('git', ['config', '--global', '--get', 'http.proxy'])).trim();
    const fromGit = gitValue ? parseProxyUrlText(gitValue) : undefined;
    if (fromGit) return { found: true, source: 'git', ...fromGit };
    const queryOutput = await exec('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyEnable']);
    if (queryOutput) {
      const enabled = /0x1/i.test(queryOutput) ? '0x1' : '0x0';
      const serverOutput = await exec('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings', '/v', 'ProxyServer']);
      const server = /REG_SZ\s+(\S+)/.exec(serverOutput)?.[1] || '';
      const fromSystem = parseSystemProxySetting(enabled, server);
      if (fromSystem) return { found: true, source: 'system', ...fromSystem };
    }
    return { found: false, type: 'http', host: '', port: 0 };
  }

  /** 同步窗口的完整信息：预览、各平台上次推送失败的原因、令牌状态、代理是否启用、重复远程检测。 */
  async overview(repoPath: string): Promise<SyncOverview> {
    const key = pathKey(repoPath);
    const preview = await git.syncPreview(repoPath, PLATFORMS.map(platform => ({ platform, branch: this.config.current.repos[key]?.branches?.[platform] })));
    const ruleMatch = this.config.current.repos[key]?.manual === true ? undefined : matchPathRules(this.config.current.rules, repoPath);
    if (ruleMatch) for (const target of preview.targets) {
      if (!target.bound && ruleMatch.platforms.includes(target.platform)) { target.ruleSuggested = true; target.rule = ruleMatch.rule; }
    }
    // 推送列表的协议标注（红绿 + 文字）：协议解析独立于 detectPlatform。
    for (const target of preview.targets) if (target.url) target.protocol = git.remoteProtocol(target.url);
    // 重复远程检测：bare / 子模块 / 操作进行中 / 正在同步 / 已关闭检查时返回 undefined，不提示。
    const duplicates = this.dedup ? await this.dedup.detect(repoPath) : undefined;
    return { preview, failures: this.config.current.pushState[key] || {}, tokens: await this.tokens(), proxyEnabled: this.config.current.proxy.github.enabled, repoProxy: this.config.current.repos[key]?.proxy || null, ...(duplicates ? { duplicates } : {}) };
  }

  /** 用已保存的平台令牌自动创建远程仓库（默认私有），并绑定为该平台的远程。 */
  async createRemoteAndBind(repoPath: string, platformValue: unknown, options: RemoteCreateOptions): Promise<SyncOverview> {
    const platform = platformOf(platformValue);
    const token = await this.credentials.get(platform);
    if (!token) throw new Error('尚未保存该平台的访问令牌，无法自动创建远程仓库。');
    const name = typeof options?.name === 'string' && options.name.trim() ? options.name.trim() : path.basename(repoPath);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)) throw new Error('仓库名称仅支持字母、数字、点、横线和下划线，且需以字母或数字开头。');
    const result = await createRemoteViaApi(platform, token, { name, isPrivate: options?.isPrivate === true, description: typeof options?.description === 'string' ? options.description.slice(0, 190) : '' });
    if (!result.ok) throw new Error(result.message);
    return await this.bind(repoPath, { [platform]: { url: result.url! } });
  }

  /** 设置此仓库单独的 GitHub 代理；proxy 为 null 表示恢复跟随全局。 */
  async setRepoProxy(repoPath: string, proxy: ProxySetting | null): Promise<void> {
    if (typeof repoPath !== 'string' || !path.isAbsolute(repoPath)) throw new Error('请选择有效的仓库目录。');
    await this.config.update(draft => {
      const key = pathKey(repoPath);
      if (proxy === null) { const current = draft.repos[key]; if (current) delete current.proxy; }
      else draft.repos[key] = { ...(draft.repos[key] || { platforms: [] }), proxy: { type: proxy.type === 'socks5' ? 'socks5' : 'http', host: proxy.host, port: proxy.port, enabled: proxy.enabled === true } };
    });
  }

  /** 每条路径映射规则命中的仓库列表（设置页展示「命中 N 个仓库」用）。 */
  ruleMatches(): { rule: string; platforms: Platform[]; repos: string[] }[] {
    const repos = this.snapshotRepos?.() || [];
    return this.config.current.rules.map(rule => ({
      rule: rule.pathPattern,
      platforms: [...rule.platforms],
      repos: repos.filter(repo => {
        const match = matchPathRules(this.config.current.rules, repo);
        return !!match && match.rule === rule.pathPattern;
      }),
    }));
  }

  /** 由 main 注入：当前监控列表里的全部仓库路径。 */
  setSnapshotRepos(provider: () => string[]): void { this.snapshotRepos = provider; }
  private snapshotRepos: (() => string[]) | undefined;

  /** 绑定平台：远程名固定为平台名；用户已有的 origin 等远程保持不动。 */
  async bind(repoPath: string, binding: Partial<Record<Platform, RemoteBinding>>): Promise<SyncOverview> {
    if (!binding || typeof binding !== 'object' || !PLATFORMS.some(platform => binding[platform])) throw new Error('请填写要绑定的平台。');
    for (const platform of PLATFORMS) {
      const item = binding[platform];
      if (!item) continue;
      const url = typeof item?.url === 'string' ? item.url.trim() : '';
      if (!url) throw new Error(`请填写 ${LABEL[platform]} 远程地址。`);
      if (git.detectPlatform(url) !== platform) throw new Error(platform === 'github' ? 'GitHub 远程地址应指向 github.com。' : 'Gitee 远程地址应指向 gitee.com。');
      if (/^https?:\/\//i.test(url)) {
        const parsed = new URL(url);
        if (parsed.username || parsed.password) throw new Error('远程地址里不要包含账号或令牌，请到「设置 → 双平台同步」填写访问令牌。');
      }
      if (item.branch !== undefined && item.branch !== '' && (typeof item.branch !== 'string' || !item.branch.trim())) throw new Error('目标分支格式不正确。');
      const existing = (await git.repositoryRemotes(repoPath)).find(remote => remote.name === platform);
      await git.action(repoPath, existing ? { type: 'remoteSetUrl', name: platform, url } : { type: 'remoteAdd', name: platform, url });
    }
    await this.saveBinding(repoPath, (previous: SyncConfig['repos'][string] | undefined) => {
      const platforms = new Set([...(previous?.platforms || []), ...PLATFORMS.filter(platform => binding[platform])]);
      const branches: Partial<Record<Platform, string>> = { ...previous?.branches };
      for (const platform of PLATFORMS) {
        const branch = binding[platform]?.branch?.trim();
        if (branch) branches[platform] = branch;
        else if (binding[platform]) delete branches[platform];
      }
      return { platforms: [...platforms], manual: true, ...(Object.keys(branches).length ? { branches } : {}), disabled: (previous?.disabled || []).filter(platform => !binding[platform]) };
    });
    return this.overview(repoPath);
  }

  /** 解除绑定只影响工具的行为：仓库里的远程配置原样保留，可在工具箱中手动移除。 */
  async unbind(repoPath: string, platformValue: unknown): Promise<SyncOverview> {
    const platform = platformOf(platformValue);
    await this.saveBinding(repoPath, previous => {
      const branches: Partial<Record<Platform, string>> = { ...previous?.branches };
      delete branches[platform];
      return { platforms: (previous?.platforms || []).filter(item => item !== platform), manual: true, ...(Object.keys(branches).length ? { branches } : {}), disabled: [...new Set([...(previous?.disabled || []), platform])] };
    });
    return this.overview(repoPath);
  }

  private saveBinding(repoPath: string, build: (previous: SyncConfig['repos'][string] | undefined) => SyncConfig['repos'][string]): Promise<unknown> {
    return this.config.update(draft => { draft.repos[pathKey(repoPath)] = build(draft.repos[pathKey(repoPath)]); });
  }

  async run(plan: SyncPlan): Promise<SyncResult> {
    if (!plan || typeof plan !== 'object' || typeof plan.repo !== 'string' || !plan.repo) throw new Error('同步计划不正确。');
    const key = pathKey(plan.repo);
    if (this.running.has(key)) throw new Error('这个仓库已有同步正在进行。');
    // 重复远程的自动套用（已记住的决定 / keep-conventional 策略）必须发生在加入 running 之前：
    // 合并内部也会做 running 校验。疑似相同组不会在这里被自动合并，失败则以明确原因中止本次同步。
    if (this.dedup) await this.dedup.autoApply(plan.repo);
    this.running.add(key);
    // 推送结果在每一步结束时就落盘；这里收集写入任务，确保返回前全部完成。
    const writes: Promise<unknown>[] = [];
    try {
      return await git.executeSync(plan.repo, plan, (step, pushedHead) => {
        if (step.kind === 'push' && step.platform && (step.status === 'success' || step.status === 'failed')) writes.push(this.recordPush(key, step.platform, step.status === 'failed' ? step.failure || null : null, pushedHead));
        this.progress?.(plan.id, step);
      });
    } finally {
      await Promise.all(writes);
      this.running.delete(key);
    }
  }

  /** 只重试一个平台。 */
  async retry(repoPath: string, platformValue: unknown, force: unknown): Promise<PushOutcome> {
    const platform = platformOf(platformValue);
    const key = pathKey(repoPath);
    if (this.running.has(key)) throw new Error('这个仓库已有同步正在进行。');
    const outcome = await git.pushPlatform(repoPath, platform, this.config.current.repos[key]?.branches?.[platform] || '', force === true);
    await this.recordPush(key, platform, outcome.failure || null, outcome.head);
    return outcome;
  }

  /** 推送成功即清除该平台的待重试标记；失败则记下提交与原因，重启后仍能在列表里看到。 */
  private recordPush(key: string, platform: Platform, failure: SyncFailure | null, commit: string): Promise<unknown> {
    return this.config.update(draft => {
      const states = { ...(draft.pushState[key] || {}) };
      if (failure) states[platform] = { status: 'failed', commit, error: failure.message, updatedAt: new Date().toISOString() };
      else delete states[platform];
      if (Object.keys(states).length) draft.pushState[key] = states;
      else delete draft.pushState[key];
    }).then(() => undefined);
  }
}
