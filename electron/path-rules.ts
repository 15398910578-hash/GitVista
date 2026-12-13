/**
 * 路径映射规则的匹配引擎（纯函数，供主进程与测试直接调用）。
 *
 * 模式只有两种合法形式（文档 3.6）：
 *   1. `某目录/**` —— 匹配该目录及其任意深度子目录下的仓库
 *   2. `某目录`    —— 精确匹配该目录本身（仓库根恰为该目录）
 * 比较前统一归一化：反斜杠 → 正斜杠、去尾部斜杠；Windows 下不区分大小写。
 * 优先级：最长前缀（目录层级最深）优先；深度相同则规则列表中靠后者优先。
 */
import type { PathRule, Platform } from '../shared/types';
import { PLATFORMS } from '../shared/types';

export interface RuleMatch { platforms: Platform[]; rule: string }

/** 归一化一条路径或模式用于比较（Windows 下忽略大小写）。 */
function normalize(value: string): string {
  const normalized = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

/** 模式是否合法：必须是绝对路径，通配符只能是结尾的 `/**`。 */
export function isValidRulePattern(pattern: string): boolean {
  const value = normalize(pattern);
  if (!value || value === '/' || /^[a-z]:$/i.test(value)) return false;
  const absolute = /^[a-z]:\//i.test(value) || value.startsWith('/');
  if (!absolute) return false;
  if (value.endsWith('/**')) {
    const directory = value.slice(0, -3);
    return directory.includes('/') && !directory.includes('*');
  }
  return !value.includes('*');
}

/** 单条模式是否命中一个仓库路径。 */
export function ruleMatchesPath(pattern: string, repoPath: string): boolean {
  const patternNormalized = normalize(pattern);
  const repoNormalized = normalize(repoPath);
  if (patternNormalized.endsWith('/**')) {
    const directory = patternNormalized.slice(0, -3);
    return repoNormalized === directory || repoNormalized.startsWith(directory + '/');
  }
  return repoNormalized === patternNormalized;
}

/**
 * 在规则列表中匹配一个仓库路径：取目录层级最深的命中；深度相同取靠后的规则。
 * 未命中返回 undefined（界面据此显示「未配置远程」提醒）。
 */
export function matchPathRules(rules: PathRule[], repoPath: string): RuleMatch | undefined {
  let best: { depth: number; match: RuleMatch } | undefined;
  rules.forEach((rule, order) => {
    if (!isValidRulePattern(rule.pathPattern)) return;
    const platforms = PLATFORMS.filter(platform => rule.platforms.includes(platform));
    if (!platforms.length) return;
    if (!ruleMatchesPath(rule.pathPattern, repoPath)) return;
    const depth = normalize(rule.pathPattern).replace(/\/\*\*$/, '').split('/').length;
    if (!best || depth >= best.depth) best = { depth, match: { platforms, rule: rule.pathPattern } };
  });
  return best?.match;
}

/** 供设置页校验单个规则：返回错误提示（中文原文），合法时返回空字符串。 */
export function rulePatternError(pattern: string): string {
  if (isValidRulePattern(pattern)) return '';
  return '规则模式不正确：请使用绝对路径，通配符只能是结尾的 /**（如 D:/Projects/OpenSource/**）。';
}
