#!/usr/bin/env node
// 校验已下载的 Electron 安装包是否与官方发布一致。
//
// Electron npm 包自带官方 checksums.json，下载器在解压前已据此校验过；
// 本脚本用于人工复核，不依赖下载器内部状态：
//   node scripts/verify-electron.mjs            对照包内 checksums.json
//   node scripts/verify-electron.mjs --remote   再额外对照 GitHub 上发布的 SHASUMS256.txt
//   node scripts/verify-electron.mjs <zip路径>   校验指定的 zip 文件
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(import.meta.dirname, '..');
const electronDir = path.join(projectRoot, 'node_modules', 'electron');

async function sha256OfFile(file) {
  const hasher = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    fs.createReadStream(file)
      .on('data', (chunk) => hasher.update(chunk))
      .on('end', resolve)
      .on('error', reject);
  });
  return hasher.digest('hex');
}

// 与下载器（env-paths）一致的缓存目录
function cacheRoot() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'electron', 'Cache');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'electron');
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'electron');
}

function findCachedZip(root, fileName) {
  if (!fs.existsSync(root)) return null;
  const queue = [root];
  while (queue.length) {
    const dir = queue.shift();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.name === fileName) return full;
    }
  }
  return null;
}

async function remoteChecksum(version, fileName) {
  const url = `https://github.com/electron/electron/releases/download/v${version}/SHASUMS256.txt`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`GET ${url} 返回 ${response.status}`);
  const text = await response.text();
  const line = text.split('\n').find((l) => l.trim().endsWith(`*${fileName}`));
  return line ? line.trim().split(/\s+/)[0] : null;
}

async function main() {
  const args = process.argv.slice(2);
  const useRemote = args.includes('--remote');
  const explicitZip = args.find((a) => !a.startsWith('--'));

  const { version } = require(path.join(electronDir, 'package.json'));
  const checksums = require(path.join(electronDir, 'checksums.json'));
  const fileName = `electron-v${version}-${process.platform}-${process.arch}.zip`;
  const expected = checksums[fileName];
  if (!expected) {
    console.error(`checksums.json 中没有 ${fileName} 的记录`);
    process.exit(1);
  }

  const zip = explicitZip || findCachedZip(cacheRoot(), fileName);
  if (!zip) {
    console.error(`未找到 ${fileName}。请先执行：npm run install:electron`);
    process.exit(1);
  }

  const actual = await sha256OfFile(zip);
  console.log(`文件：${zip}`);
  console.log(`SHA-256：${actual}`);

  let ok = actual === expected;
  console.log(ok ? `✓ 与 Electron 包内官方 checksums.json 一致` : `✗ 与官方 checksums.json 不一致（期望 ${expected}）`);

  if (useRemote) {
    try {
      const remote = await remoteChecksum(version, fileName);
      const same = remote === actual;
      ok = ok && same;
      console.log(remote === null ? `✗ GitHub 的 SHASUMS256.txt 中没有该文件` : same ? `✓ 与 GitHub 发布的 SHASUMS256.txt 一致` : `✗ 与 GitHub 发布的 SHASUMS256.txt 不一致（期望 ${remote}）`);
    } catch (error) {
      ok = false;
      console.error(`✗ 无法获取 GitHub 的 SHASUMS256.txt：${error.message}`);
    }
  }

  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
