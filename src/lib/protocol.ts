import type { RemoteProtocol } from '../../shared/types';

/**
 * 远程协议标注：红 = SSH，绿 = HTTPS / HTTP，灰 = git:// 与本地路径。
 * 颜色不作为唯一信息通道，必须同时显示文字（红绿是最常见的色盲障碍组合）；
 * 红绿表示「传输协议类型」，不代表异常 / 正常。
 */
export const PROTOCOL_LABEL: Record<RemoteProtocol, string> = { https: 'HTTPS', http: 'HTTP', ssh: 'SSH', git: 'GIT', local: '本地' };

/** 协议徽标的 CSS 类（.protocol-chip 协同使用），深浅主题下的对比度由样式表保证。 */
export function protocolChipClass(protocol: RemoteProtocol): string {
  return `protocol-chip protocol-${protocol}`;
}
