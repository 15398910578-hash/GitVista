/**
 * 把 Git 的英文报错归类成用户能看懂的原因和处理建议。
 * Git 以 LC_ALL=C 运行，报错原文是英文，所以这里按英文关键字匹配。
 */
import type { SyncErrorKind, SyncFailure } from '../shared/types';

const MAX_DETAIL = 2000;

interface Rule { kind: SyncErrorKind; pattern: RegExp; message: string; hint: string }

/**
 * 顺序有意义：平台的批量拒绝信息里往往同时出现「大文件」「钩子拒绝」等字样，
 * 要先命中更具体的原因，再落到笼统的类别。
 */
const RULES: Rule[] = [
  { kind: 'large-file', pattern: /file size limit|exceeds [^\n]{0,80}(?:file size|limit of)|large files? (?:may not|detected|found)|is \d+(?:\.\d+)? [MG]B[^\n]{0,60}exceeds/i, message: '文件超过平台的单文件大小限制，推送被拒绝。', hint: '把大文件移出版本库或改用 Git LFS；也可以先撤销对该文件的跟踪再提交。' },
  { kind: 'auth', pattern: /Authentication failed|could not read Username|Invalid username or password|invalid credentials|HTTP Basic: Access denied|Access denied|\b401\b|\b403\b|Permission denied \(publickey|incorrect password|bad credentials|Cannot prompt because user interactivity has been disabled|unable to get (?:password|username) from user|terminal prompts disabled/i, message: '认证失败：没有可用的令牌，或令牌不正确、已过期、没有该仓库的读写权限。', hint: '到「设置 → 双平台同步」填写并保存访问令牌；私有仓库需要带 repo 权限的令牌。SSH 地址则检查本机密钥是否已添加到平台。' },
  { kind: 'not-found', pattern: /Repository not found|does not appear to be a git repository|Couldn't find remote ref|No such repository|\b404\b|project you were looking for could not be found/i, message: '找不到远程仓库。', hint: '确认远程地址填写正确；地址无误但仍报错时，通常是令牌没有访问这个私有仓库的权限。' },
  { kind: 'rejected', pattern: /\[rejected\]|non-fast-forward|fetch first|Updates were rejected because the remote contains work|stale info/i, message: '远程分支上有本地没有的提交，推送被拒绝。', hint: '先勾选「推送前先拉取」同步远端的提交；确认要用本地历史覆盖远端时，再使用带保护的强制推送。' },
  { kind: 'conflict', pattern: /CONFLICT \(|could not apply|Needs merge|Both modified|Automatic merge failed|unmerged files/i, message: '拉取时出现冲突，操作已暂停。', hint: '在左侧「本地变更」里解决冲突后继续变基，完成后再同步一次。' },
  { kind: 'identity', pattern: /Please tell me who you are|unable to auto-detect email address|empty ident name not allowed|no email was given/i, message: '尚未配置提交者姓名和邮箱，无法创建提交。', hint: '到「设置 → Git 与提交」填写提交身份后重试。' },
  { kind: 'hook', pattern: /hook declined|pre-receive|pre-push|post-receive|policy violation|protected branch|branch protection/i, message: '推送被远程或本地的钩子（hook）拒绝。', hint: '查看下方输出了解钩子的具体要求；如果是受保护的分支，需要先推送到其他分支或申请权限。' },
  { kind: 'network', pattern: /Failed to connect|Connection timed out|Operation timed out|Could not resolve host|getaddrinfo|Unable to handle connection|Connection was reset|recv failure|send failure|Early EOF|SSL_read|SSL_connect|TLS handshake|schannel:|network is unreachable|No route to host|The requested URL returned error: 5\d\d/i, message: '无法连接远程仓库：网络超时或连接被中断。', hint: '检查网络。国内访问 GitHub 通常需要代理；也可以稍后只重试失败的那个平台。' },
  // 本地的 pre-push 钩子失败时，Git 只会说「failed to push some refs」，不会出现 hook declined。
  { kind: 'hook', pattern: /failed to push some refs/i, message: '推送在本地被中止，通常是 pre-push 钩子（例如测试或代码检查）未通过。', hint: '查看下方输出了解钩子的具体要求。' },
];

/** 去掉工具加的前缀和 git 的「hint:」提示行，保留真正的报错原文。 */
function detailOf(text: string): string {
  return text
    .replace(/^Git 操作失败（[^）]*）：/, '')
    .split('\n')
    .filter(line => !/^\s*hint:/.test(line))
    .join('\n')
    .trim()
    .slice(0, MAX_DETAIL);
}

/** 任何 Git 操作的失败都可以归类；匹配不上时给出通用提示并保留原始输出。 */
export function classifyGitFailure(error: unknown): SyncFailure {
  const text = error instanceof Error ? error.message : String(error || '');
  const detail = detailOf(text);
  if (text.startsWith('Git 操作超时')) {
    return { kind: 'network', message: '连接远程仓库超时。', hint: '检查网络。国内访问 GitHub 通常需要代理；也可以稍后只重试失败的那个平台。', detail };
  }
  const rule = RULES.find(candidate => candidate.pattern.test(text));
  if (rule) return { kind: rule.kind, message: rule.message, hint: rule.hint, detail };
  return { kind: 'unknown', message: 'Git 操作失败。', hint: '查看下方输出定位原因；完整命令可以在工具栏的「操作日志」里找到。', detail };
}
