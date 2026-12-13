/**
 * 操作日志：记录主进程执行的每一条 Git 命令（参数、耗时、退出码、输出）。
 *
 * 只保存在内存里，应用退出即清空。写入前统一脱敏：地址里内嵌的账号密码、
 * GitHub 令牌等都会被替换掉，凭证模块的专用脱敏由 Git 执行层先行处理。
 * 日志逻辑永远不能影响 Git 操作本身，因此这里不向外抛错。
 */
import { EventEmitter } from 'node:events';
import type { OpLogEntry, OpLogEvent } from '../shared/types';

const MAX_ENTRIES = 500;
const MAX_OUTPUT = 8 * 1024;
const NETWORK = new Set(['clone', 'fetch', 'pull', 'push', 'ls-remote']);
const WRITE = new Set(['init', 'add', 'commit', 'merge', 'rebase', 'cherry-pick', 'revert', 'reset', 'restore', 'checkout', 'switch', 'rm', 'mv', 'clean', 'apply', 'am', 'update-index', 'write-tree', 'read-tree', 'update-ref', 'gc', 'prune', 'commit-graph', 'bundle']);
const WRITE_FLAGS = new Set(['-d', '-D', '-m', '-M', '-c', '-C', '-f', '-a', '-s', '-e', '--delete', '--force', '--move', '--copy', '--edit', '--unset', '--unset-all', '--replace-all', '--add', '--rename-section', '--remove-section', '--set-upstream-to', '--unset-upstream', '--edit-description']);

export interface GitRunRecord {
  cwd: string;
  /** 实际执行的完整参数（含全局参数与 -c 配置），仅用于展示。 */
  args: string[];
  /** 去掉全局参数后的命令参数，用于判断读 / 写 / 网络。 */
  commandArgs: string[];
  durationMs: number;
  code: number | null;
  outcome: OpLogEntry['outcome'];
  stdout: string;
  stderr: string;
}

/** 去掉终端颜色序列，并把地址中的凭证与常见令牌替换掉。 */
export function redactLogText(value: string): string {
  return value
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/gi, match => match.slice(0, match.indexOf('://') + 3) + '***@')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{16,})\b/g, '[已脱敏]');
}

function classify(args: string[]): OpLogEntry['kind'] {
  const command = args[0] || '';
  if (NETWORK.has(command)) return 'network';
  if (WRITE.has(command)) return 'write';
  const flags = args.slice(1).filter(value => value.startsWith('-'));
  const words = args.slice(1).filter(value => !value.startsWith('-'));
  const writing = flags.some(flag => WRITE_FLAGS.has(flag));
  if (command === 'branch' || command === 'tag') return writing ? 'write' : 'read';
  if (command === 'config') return writing || words.length >= 2 ? 'write' : 'read';
  if (command === 'stash') return !words.length || ['list', 'show'].includes(words[0]) ? 'read' : 'write';
  if (command === 'remote') return words.length && !['show', 'get-url'].includes(words[0]) ? 'write' : 'read';
  if (command === 'worktree') return words[0] === 'list' ? 'read' : 'write';
  if (command === 'submodule') return words[0] === 'status' ? 'read' : 'write';
  return 'read';
}

function clip(value: string): string {
  const text = redactLogText(value).replace(/\s+$/, '');
  return text.length > MAX_OUTPUT ? text.slice(0, MAX_OUTPUT) + '\n…（输出过长，已截断）' : text;
}

let sequence = 0;
const entries: OpLogEntry[] = [];
const bus = new EventEmitter();

export function recordGitRun(run: GitRunRecord): void {
  try {
    const entry: OpLogEntry = {
      id: ++sequence, time: new Date().toISOString(), durationMs: Math.max(0, Math.round(run.durationMs)), cwd: run.cwd,
      args: run.args.map(redactLogText), outcome: run.outcome, code: run.code, kind: classify(run.commandArgs),
      stdout: clip(run.stdout), stderr: clip(run.stderr),
    };
    entries.push(entry);
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
    bus.emit('event', { type: 'entry', entry } satisfies OpLogEvent);
  } catch { /* 日志失败不应影响 Git 操作。 */ }
}

export function opLogEntries(): OpLogEntry[] { return entries.slice(); }
export function clearOpLog(): void { entries.length = 0; bus.emit('event', { type: 'cleared' } satisfies OpLogEvent); }
export function onOpLogEvent(listener: (event: OpLogEvent) => void): () => void {
  bus.on('event', listener);
  return () => { bus.off('event', listener); };
}
