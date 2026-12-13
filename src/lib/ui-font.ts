import type { AppPreferences } from '../../shared/types';

export const UI_FONT_SCALES: Record<AppPreferences['uiFontSize'], number> = { small: 0.9, normal: 1, large: 1.1, extraLarge: 1.2 };
export const UI_FONT_OPTIONS: { value: AppPreferences['uiFontSize']; label: string }[] = [
  { value: 'small', label: '小' }, { value: 'normal', label: '标准' }, { value: 'large', label: '大' }, { value: 'extraLarge', label: '特大' },
];
export function applyUiFontSize(size: AppPreferences['uiFontSize']): void {
  document.documentElement.style.setProperty('--ui-font-scale', String(UI_FONT_SCALES[size] || 1));
}

const UI_FONT_FAMILY_PRESETS = new Set(['system', 'Microsoft YaHei', 'Segoe UI', 'Inter']);
const CODE_FONT_FAMILY_PRESETS = new Set(['', 'Cascadia Code', 'Consolas', 'JetBrains Mono']);

/** 字体名会写进 CSS font-family：剔除引号、分号等可注入字符，限制长度。 */
function sanitizeFontFamily(value: string): string {
  return value.replace(/["'`\\;{}<>[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

const WINDOWS_UI_STACK = '"Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
const BUILTIN_UI_STACK = '"Inter", "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
const BUILTIN_MONO_STACK = '"Cascadia Code", "JetBrains Mono", Consolas, monospace';

/** 应用界面与代码的字体族偏好：跟随系统 / 内置默认 / 自定义字体名。 */
export function applyUiFont(preferences: Pick<AppPreferences, 'uiFontSize' | 'uiFontFamily' | 'uiFontFamilyCustom' | 'codeFontFamily' | 'codeFontFamilyCustom'>): void {
  applyUiFontSize(preferences.uiFontSize);
  const root = document.documentElement.style;
  const uiFamily = UI_FONT_FAMILY_PRESETS.has(preferences.uiFontFamily) && preferences.uiFontFamily !== 'custom'
    ? preferences.uiFontFamily
    : sanitizeFontFamily(preferences.uiFontFamilyCustom);
  if (uiFamily === 'system') root.setProperty('--app-font', WINDOWS_UI_STACK);
  else if (uiFamily) root.setProperty('--app-font', `'${uiFamily}', ${WINDOWS_UI_STACK}`);
  else root.setProperty('--app-font', BUILTIN_UI_STACK);
  const codeFamily = CODE_FONT_FAMILY_PRESETS.has(preferences.codeFontFamily) && preferences.codeFontFamily !== 'custom'
    ? preferences.codeFontFamily
    : sanitizeFontFamily(preferences.codeFontFamilyCustom);
  if (codeFamily) root.setProperty('--mono', `'${codeFamily}', Consolas, monospace`);
  else root.removeProperty('--mono');
}
