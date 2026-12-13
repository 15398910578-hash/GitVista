/**
 * 平台令牌的安全存储。
 *
 * 优先存进系统钥匙串（Windows 凭据管理器 / macOS 钥匙串 / Linux Secret Service），
 * 条目名形如「github.gitvista-sync」，可以在系统自带的凭据管理界面里查看和删除。
 * 钥匙串不可用时退回到 AES-256-GCM 加密文件：主密钥首次使用时随机生成并单独存放，
 * 只允许当前用户读取，不进入代码，也不写进任何配置文件。
 */
import { createRequire } from 'node:module';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PLATFORMS } from '../shared/types';
import type { Platform, SecretBackend } from '../shared/types';

export const TOKEN_SERVICE = 'gitvista-sync';
/** 各平台公认的 Token 用户名；用户也可以按服务商要求填写自己的用户名。 */
export const DEFAULT_TOKEN_USERNAME: Record<Platform, string> = { github: 'x-access-token', gitee: 'oauth2' };

interface KeyringEntry { setPassword(value: string): void; getPassword(): string | null; deletePassword(): boolean }
interface Keyring { Entry: new (service: string, username: string) => KeyringEntry }

export function validToken(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 512 || /[\s\0]/.test(value.trim())) throw new Error('访问令牌格式不正确：应为不含空格的单行文本。');
  return value.trim();
}

export function validTokenUsername(value: unknown, platform: Platform): string {
  if (value === undefined || value === null || value === '') return DEFAULT_TOKEN_USERNAME[platform];
  if (typeof value !== 'string' || value.length > 128 || /[\s\0:@/]/.test(value)) throw new Error('令牌用户名格式不正确：不能包含空格、@、冒号或斜杠。');
  return value;
}

/** 读取磁盘上的加密令牌文件；结构不对时视为空，不让一个坏文件挡住启动。 */
function sealedTokens(value: unknown): Partial<Record<Platform, string>> {
  const source = value && typeof value === 'object' ? (value as { tokens?: unknown }).tokens : undefined;
  const result: Partial<Record<Platform, string>> = {};
  if (!source || typeof source !== 'object') return result;
  for (const platform of PLATFORMS) {
    const token = (source as Record<string, unknown>)[platform];
    if (typeof token === 'string' && token.length < 4096) result[platform] = token;
  }
  return result;
}

export class CredentialStore {
  private keyring: Keyring | undefined;
  private masterKey = '';
  private sealed: Partial<Record<Platform, string>> = {};
  private memory = new Map<Platform, string>();

  constructor(private readonly directory: string, private readonly options: { keychain?: boolean } = {}) { }

  get backend(): SecretBackend { return this.keyring ? 'keychain' : this.masterKey ? 'file' : 'memory'; }

  private get secretsFile(): string { return path.join(this.directory, 'secrets.json'); }
  private get keyFile(): string { return path.join(this.directory, 'master.key'); }

  async load(): Promise<void> {
    // keychain: false 用于验证加密文件这条兜底路径；正常启动时始终优先系统钥匙串。
    if (this.options.keychain !== false) {
      try {
        const keyring = createRequire(__filename)('@napi-rs/keyring') as Keyring;
        // 真正读一次，确认钥匙串可访问，而不只是模块能加载。
        new keyring.Entry(TOKEN_SERVICE, PLATFORMS[0]).getPassword();
        this.keyring = keyring;
        return;
      } catch { /* 钥匙串不可用：改用加密文件。 */ }
    }
    await this.loadFileBackend();
  }

  async get(platform: Platform): Promise<string | undefined> {
    try {
      if (this.keyring) return new this.keyring.Entry(TOKEN_SERVICE, platform).getPassword() || undefined;
      if (this.backend === 'file') { const sealed = this.sealed[platform]; return sealed ? this.decrypt(sealed) : undefined; }
      return this.memory.get(platform);
    } catch { return undefined; }
  }

  async set(platform: Platform, token: string): Promise<void> {
    if (this.keyring) { new this.keyring.Entry(TOKEN_SERVICE, platform).setPassword(validToken(token)); return; }
    if (this.backend === 'file') { this.sealed[platform] = this.encrypt(validToken(token)); await this.persistFile(); return; }
    this.memory.set(platform, validToken(token));
  }

  async clear(platform: Platform): Promise<void> {
    try {
      if (this.keyring) { new this.keyring.Entry(TOKEN_SERVICE, platform).deletePassword(); return; }
      if (this.backend === 'file') { delete this.sealed[platform]; await this.persistFile(); return; }
      this.memory.delete(platform);
    } catch { /* 本来就没有保存过令牌时，清除同样算成功。 */ }
  }

  private async loadFileBackend(): Promise<void> {
    try {
      const key = await fs.readFile(this.keyFile);
      if (key.length !== 32) throw new Error('主密钥长度不对。');
      const file = await fs.readFile(this.secretsFile, 'utf8').catch(() => '');
      this.masterKey = key.toString('hex');
      this.sealed = sealedTokens(file ? JSON.parse(file) : {});
    } catch {
      // 主密钥缺失或损坏：重新生成。旧的加密令牌无法再解密，需要用户重新填写。
      this.masterKey = randomBytes(32).toString('hex');
      this.sealed = {};
      await this.persistFile();
    }
  }

  private async persistFile(): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true });
    // 主密钥只在不存在时写入，权限限定为当前用户可读写（Windows 上由用户目录的 ACL 限制）。
    try { await fs.writeFile(this.keyFile, Buffer.from(this.masterKey, 'hex'), { mode: 0o600, flag: 'wx' }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const temporary = `${this.secretsFile}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify({ configVersion: 1, tokens: this.sealed }, null, 2), 'utf8');
    await fs.rename(temporary, this.secretsFile);
  }

  private encrypt(token: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', Buffer.from(this.masterKey, 'hex'), iv);
    const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return [iv, data, cipher.getAuthTag()].map(part => part.toString('base64')).join('.');
  }

  private decrypt(value: string): string | undefined {
    try {
      const [iv, data, tag] = value.split('.').map(part => Buffer.from(part, 'base64'));
      const decipher = createDecipheriv('aes-256-gcm', Buffer.from(this.masterKey, 'hex'), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8') || undefined;
    } catch { return undefined; }
  }
}
