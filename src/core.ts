/**
 * Live2D Cubism Core 的获取。
 *
 * 扩展**不随包分发** Core（专有许可）。用户明确同意后，从 Live2D Inc. 官方托管地址
 * 取同一份文件，校验长度与 SHA-256，再落到本地缓存；打包时从缓存拷进形象包。
 *
 * 官方下载页把「Cubism Core for Web — for hosting use」的地址直接列出来供复制，
 * 同一版本路径可能更换构建，只信任逐项验证过的长度和摘要组合。
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, lstat, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { join } from 'node:path';

export const CORE_FILE = 'live2dcubismcore.min.js';

/** 官方托管地址：主用固定到 Cubism 5.3 的路径，备用 latest。 */
export const CORE_URLS = [
  'https://cubism.live2d.com/sdk-web/core/06/live2dcubismcore.min.js',
  'https://cubism.live2d.com/sdk-web/core/live2dcubismcore.min.js',
];

/** 下载页上的版本标签。 */
export const CORE_VERSION = 'Cubism 5.3';
/** 官方下载页（许可与手动获取入口）。 */
export const CORE_HOME = 'https://www.live2d.com/en/sdk/download/web/';
// Both official 5.3 builds work with the pinned Framework. Keep existing installations offline.
const CORE_BUILDS = [
  { bytes: 233651, sha256: '425e88dbf502ae3a91c00ea8543c953effe82549490cee34af769bb0389f7d6b' },
  { bytes: 228042, sha256: '8741f739779b5d5210872bd3d7d99f0f1e56e6c87409e7d26d6bb4b80aa1ef47' },
];
export const CORE_LIMIT = 256 * 1024;

/** 许可原文在扩展里的位置（随包分发，不含 Core 本体）。 */
export const LICENSE_FILES = {
  core: 'LICENSE-live2d-core.txt',
  sdk: 'LICENSE-live2d-components.txt',
};

export interface CoreState {
  /** 缓存里有、且校验通过。 */
  ok: boolean;
  /** 缓存里有文件。 */
  present: boolean;
  bytes: number;
  sha256: string;
  /** 期望的版本标签。 */
  version: string;
  /** 文件里的实际摘要与期望不一致时的说明。 */
  note: string;
  file: string;
}

export const coreFile = (dir: string): string => join(dir, CORE_FILE);

const sha256 = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex');

function knownCore(bytes: number, digest: string): boolean {
  return CORE_BUILDS.some(build => build.bytes === bytes && build.sha256 === digest);
}

export function verifiedCore(buf: Buffer): boolean {
  return knownCore(buf.length, sha256(buf));
}

async function readCore(dir: string) {
  const path = coreFile(dir);
  const info = await lstat(path);
  if (!info.isFile() || info.size > CORE_LIMIT) throw new Error('Core 文件类型或大小不符');
  return readFile(path);
}

export async function coreState(dir: string): Promise<CoreState> {
  const base = { file:coreFile(dir), version:CORE_VERSION, bytes:0, sha256:'', ok:false };
  try {
    const buf = await readCore(dir);
    const digest = sha256(buf);
    const ok = knownCore(buf.length, digest);
    return { ...base, present:true, bytes:buf.length, sha256:digest, ok, note:ok ? '' : 'Core 与已验证版本不符' };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return { ...base, present:!missing, note:missing ? '' : 'Core 缓存无法读取或大小不符' };
  }
}

/** Check the selected bytes again before the atomic replacement, even after reading a local pack. */
export async function storeCore(dir: string, data: Buffer) {
  if (!verifiedCore(data)) throw new Error('Core 文件与已验证版本不符，请使用兼容的官方 SDK。');
  await mkdir(dir, { recursive:true });
  const target = coreFile(dir);
  const tmp = target + '.' + randomUUID() + '.part';
  try {
    await writeFile(tmp, data, {flag:'wx'});
    await rename(tmp, target);
    const state = await coreState(dir);
    if (!state.ok) throw new Error('Core 写入后校验失败');
    return state;
  } finally {
    await rm(tmp, { force:true });
  }
}

export async function restoreCore(dir: string, previous: readonly string[]): Promise<boolean> {
  if ((await coreState(dir)).ok) return true;
  for (const candidate of new Set(previous)) {
    const bytes = await readCore(candidate).catch(() => null);
    if (!bytes || !verifiedCore(bytes)) continue;
    await storeCore(dir, bytes);
    return true;
  }
  return false;
}

class DownloadError extends Error {
  retryable: boolean;
  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

/** Each attempt has a deadline covering DNS, redirects and body transfer. */
export function fetchRuntimeFile(url: string, maxBytes: number, redirects = 4,
  signal = AbortSignal.timeout(30_000)): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const req = get(url, {signal, headers:{'user-agent':'cortico-world-figure'}}, res => {
      const code = res.statusCode ?? 0;
      const location = res.headers.location;
      if (code >= 300 && code < 400 && location) {
        res.resume();
        if (!redirects) return reject(new DownloadError('重定向次数过多'));
        let next: URL;
        try { next = new URL(location, url); }
        catch { return reject(new DownloadError('下载地址无效')); }
        if (next.origin !== new URL(url).origin) return reject(new DownloadError('下载重定向超出官方来源'));
        fetchRuntimeFile(next.href, maxBytes, redirects - 1, signal).then(resolve, reject);
        return;
      }
      if (code !== 200) {
        res.resume();
        reject(new DownloadError('HTTP ' + code, code === 408 || code === 429 || code >= 500));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      res.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          reject(new DownloadError('下载文件超过大小限制，官方版本可能已变化'));
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

export async function downloadRuntime(url: string, limit: number, say: (line: string) => void,
  fetchFile = fetchRuntimeFile) {
  for (let attempt = 0; ; attempt++) {
    try { return await fetchFile(url, limit); }
    catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      const error = err instanceof DownloadError ? err : new DownloadError(
        code === 'ABORT_ERR' || code === 'ETIMEDOUT' ? '连接超时' : '网络连接失败' + (code ? ' (' + code + ')' : ''), true);
      if (attempt || !error.retryable) throw error;
      say(new URL(url).hostname + ' · ' + error.message + '，正在重试…');
      await new Promise(resolve => setTimeout(resolve, 600));
    }
  }
}

export async function ensureCore(dir: string, say: (line: string) => void = () => {}): Promise<CoreState> {
  const existing = await coreState(dir);
  if (existing.ok) return existing;
  const reasons = new Set<string>();
  for (const url of CORE_URLS) {
    say('下载 Live2D Core · ' + new URL(url).host);
    let data: Buffer;
    try {
      data = await downloadRuntime(url, CORE_LIMIT, say);
    } catch (err) {
      reasons.add((err as Error).message);
      continue;
    }
    if (!verifiedCore(data)) {
      reasons.add('文件与已验证版本不符，请检查扩展更新');
      continue;
    }
    const state = await storeCore(dir, data);
    say('Core 已校验 · ' + state.version);
    return state;
  }
  throw new Error('获取 Live2D Core 失败：' + [...reasons].join(' / ') + '。可重试或导入官方 SDK。');
}
