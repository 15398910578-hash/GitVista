#!/usr/bin/env node
// 预先下载 Electron 二进制包。
//
// 新版 Electron 的 npm 包不再带 postinstall，而是在首次 require('electron') 时才懒下载。
// 那样首次启动会莫名卡住，且失败信息不直观，所以这里在 `npm ci` 之后显式下载。
//
// 下载走国内镜像（GitHub Releases 直连在国内网络下可能只有几十 KB/s）。
// 镜像是第三方来源，但 Electron npm 包自带官方 checksums.json，下载器在解压前会先校验，
// 校验不过就不会落地；需要人工复核时可运行 scripts/verify-electron.mjs。
// 想改用其他来源：设置环境变量 ELECTRON_MIRROR。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.ELECTRON_MIRROR = process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/';

const electronDirectory = path.join(import.meta.dirname, '..', 'node_modules', 'electron');
const { version } = JSON.parse(readFileSync(path.join(electronDirectory, 'package.json'), 'utf8'));

console.log(`正在准备 Electron ${version}（来源：${process.env.ELECTRON_MIRROR}）`);
const result = spawnSync(process.execPath, [path.join(electronDirectory, 'install.js')], { stdio: 'inherit' });

if (result.status === 0) {
  console.log(`Electron ${version} 已就绪（已按包内官方校验值验证）。`);
} else {
  console.error('');
  console.error('Electron 二进制包下载失败。请检查网络后重新执行：');
  console.error('  npm run install:electron');
  console.error('  （网络需要走代理时，可先设置 HTTPS_PROXY 环境变量）');
  process.exit(result.status || 1);
}
