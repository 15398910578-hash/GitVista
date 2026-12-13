/**
 * 初始化向导：把普通文件夹一键变成 Git 仓库。
 *
 * 预览阶段完全不碰目标目录：用临时的 git 目录配合 --work-tree 做只读推演，
 * 用户确认文件清单后才真正执行 init → 写入 .gitignore → 首次提交 → 绑定远端。
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as git from './git-service';
import { IGNORE_TEMPLATES, isIgnoreTemplate, templateContent } from './gitignore-templates';
import { PLATFORMS } from '../shared/types';
import type { IgnoreTemplate, InitPreview, InitPreviewEntry, InitRequest, Platform, RepoEntry } from '../shared/types';

const MAX_PREVIEW_FILES = 20_000;
const SAMPLE_SIZE = 40;
const LARGE_FILE = 50 * 1024 * 1024;
const MANY_FILES = 1000;
const DEFAULT_MESSAGE = '初始化提交';
/** 一眼就能认定是依赖或构建产物的目录名，用来提醒用户别误提交。 */
const BUILD_OUTPUTS = new Set(['node_modules', '__pycache__', 'dist', 'build', 'out', 'target', '.gradle', '.next', '.nuxt', 'coverage']);
const SECRET_FILES = /^\.env(?:\..*)?$|^\.(?:npmrc|pypirc|netrc)$|^_netrc$|^\.git-credentials$|^id_(?:rsa|dsa|ecdsa|ed25519)$|\.(?:pem|key|p12|pfx)$|^(?:credentials|secrets)\.(?:json|ya?ml)$|^\.htpasswd$/i;

async function exists(candidate: string): Promise<boolean> {
  try { await fs.access(candidate); return true; } catch { return false; }
}

function templateId(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (!isIgnoreTemplate(value)) throw new Error('不支持的 .gitignore 模板。');
  return value;
}

/** 顶层条目名称：只接受普通目录名 / 文件名，不能带路径分隔符或指向 .git。 */
function includeEntries(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 500) throw new Error('待提交内容不正确。');
  const names = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || !item || item.length > 255 || /[\\/]/.test(item) || /[\0\r\n]/.test(item) || item === '.' || item === '..' || item.toLowerCase() === '.git' || /[. ]$/.test(item)) throw new Error('待提交内容不正确。');
    names.add(item);
  }
  return [...names];
}

function remoteList(value: unknown): { name: string; url: string }[] {
  if (value === undefined || value === null) return [];
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('远程仓库地址不正确。');
  const remotes: { name: string; url: string }[] = [];
  for (const platform of PLATFORMS) {
    const url = (value as Partial<Record<Platform, unknown>>)[platform];
    if (url === undefined || url === null || url === '') continue;
    if (typeof url !== 'string') throw new Error('远程仓库地址不正确。');
    const trimmed = url.trim();
    // 工具按平台命名远程，地址也应指向对应平台，避免把 Gitee 地址登记到 github 远程名下。
    if (git.detectPlatform(trimmed) !== platform) throw new Error(platform === 'github' ? 'GitHub 远程地址应指向 github.com。' : 'Gitee 远程地址应指向 gitee.com。');
    remotes.push({ name: platform, url: trimmed });
  }
  return remotes;
}

export function ignoreTemplates(): IgnoreTemplate[] { return IGNORE_TEMPLATES.map(template => ({ ...template })); }

/** 只读推演：如果现在初始化并应用所选模板，哪些顶层条目会被提交。目标目录不会被写入任何内容。 */
export async function previewInit(directory: unknown, requestedTemplate: unknown): Promise<InitPreview> {
  const target = await git.plainDirectory(directory);
  if (await exists(path.join(target, '.git'))) throw new Error('该目录已经是 Git 仓库，无需初始化。');
  const template = templateId(requestedTemplate);
  const existingIgnore = await exists(path.join(target, '.gitignore'));
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gitvista-init-'));
  try {
    let excludes: string | undefined;
    // 目录里已有 .gitignore 时保留原样，预览与实际执行都以它为准。
    if (template && !existingIgnore) {
      excludes = path.join(temporary, 'template.gitignore');
      await fs.writeFile(excludes, templateContent(template), 'utf8');
    }
    const gitDirectory = path.join(temporary, 'git');
    await git.runGit(temporary, ['init', '--bare', '--quiet', gitDirectory], { timeout: 10_000 });
    const result = await git.runGit(target, ['--git-dir=' + gitDirectory, '--work-tree=' + target, ...(excludes ? ['-c', 'core.excludesFile=' + excludes] : []), 'ls-files', '--others', '--exclude-standard', '-z'], { timeout: 30_000, maxOutput: 8 * 1024 * 1024, truncate: true });
    const files = result.stdout.split('\0').filter(Boolean);
    const truncated = result.truncated || files.length > MAX_PREVIEW_FILES;
    type Draft = InitPreviewEntry & { paths: string[] };
    const entries = new Map<string, Draft>();
    for (const file of files.slice(0, MAX_PREVIEW_FILES)) {
      const name = file.split('/')[0];
      const entry = entries.get(name) || { name, files: 0, bytes: 0, sample: [], paths: [] };
      entry.files++;
      entry.paths.push(file);
      entries.set(name, entry);
    }
    const drafts = [...entries.values()];
    let cursor = 0;
    const sizes = new Map<string, number>();
    await Promise.all(Array.from({ length: 16 }, async () => {
      while (cursor < drafts.length) {
        const entry = drafts[cursor++];
        for (const file of entry.paths) {
          try {
            const stat = await fs.lstat(path.join(target, file));
            if (stat.isFile()) { entry.bytes += stat.size; sizes.set(file, stat.size); }
          } catch { /* 文件在统计期间被移走或无法访问：不计入体积。 */ }
        }
      }
    }));
    const preview: InitPreview = { entries: [], totalFiles: files.length, totalBytes: drafts.reduce((total, entry) => total + entry.bytes, 0), existingIgnore, truncated, warnings: [] };
    for (const { paths, ...entry } of drafts.sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'))) {
      const nested = paths.some(file => file.endsWith('/'));
      const warning = nested ? '是嵌套的 Git 仓库，其中的文件不会被作为普通文件提交'
        : paths.some(file => (sizes.get(file) || 0) > LARGE_FILE) ? '包含超过 50 MB 的文件，多数托管平台会拒绝，建议使用 Git LFS'
        : paths.some(file => SECRET_FILES.test(path.posix.basename(file))) ? '可能包含密码或密钥，请确认是否要提交'
        : BUILD_OUTPUTS.has(entry.name) ? '通常是依赖或构建产物，建议取消勾选或加入 .gitignore'
        : undefined;
      preview.entries.push({ ...entry, sample: paths.slice(0, SAMPLE_SIZE), ...(warning ? { warning } : {}) });
    }
    // 提示里不直接拼数字：界面按当前语言查表，再填入参数。
    if (truncated) preview.warnings.push({ text: '文件过多，仅统计前 {0} 个；建议先整理目录。', values: [MAX_PREVIEW_FILES] });
    if (files.length > MANY_FILES) preview.warnings.push({ text: '共 {0} 个文件，数量较多，请确认没有误包含依赖或构建产物。', values: [files.length] });
    if (template && existingIgnore) preview.warnings.push({ text: '目录中已有 .gitignore，将原样保留，所选模板不会写入。' });
    return preview;
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export async function initialize(directory: unknown, request: InitRequest): Promise<RepoEntry> {
  const target = await git.plainDirectory(directory);
  const template = templateId(request?.templateId);
  if (template && await exists(path.join(target, '.gitignore'))) throw new Error('目录中已存在 .gitignore，请选择保留现有文件。');
  const message = typeof request?.message === 'string' && request.message.trim() ? request.message.trim() : DEFAULT_MESSAGE;
  return git.initializeRepository(target, {
    ignoreContent: template ? templateContent(template) : null,
    include: includeEntries(request?.include),
    message,
    remotes: remoteList(request?.remotes),
  });
}
