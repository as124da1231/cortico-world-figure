import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { realpath } from 'node:fs/promises';

/** Keep imported paths portable, including on Windows (devices, ADS and aliases). */
export function childPath(root: string, path: string): string {
  const parts = path.split(/[\\/]/);
  if (!path || isAbsolute(path) || parts.some((p) => !p || p === '.' || p === '..'
    || /[<>:"|?*\u0000-\u001f]/.test(p) || /[. ]$/.test(p)
    || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) {
    throw new Error(`路径不合法：${path}`);
  }
  const full = resolve(root, ...parts);
  if (!isInsideRoot(root, full)) {
    throw new Error(`路径超出目录：${path}`);
  }
  return full;
}

export const RESERVED_PACK_IDS = new Set(['coo', 'whale', 'little-gemini', 'kitten']);

export function packId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(value) || RESERVED_PACK_IDS.has(value)) {
    throw new Error('figure.json 的 id 必须是 1–32 位小写字母、数字或连字符，不能使用内置 id coo、whale、little-gemini 或 kitten');
  }
  childPath('.', value);
  return value;
}

export function containsPath(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || isRelativeChild(rel);
}

/** A strict descendant. Callers operating on disk can canonicalize separately. */
export function isInsideRoot(root: string, path: string): boolean {
  return isRelativeChild(relative(root, path));
}

function isRelativeChild(rel: string): boolean {
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

/** Resolve existing ancestors too when the destination has yet to be created. */
export async function canonicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try { return await realpath(absolute); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || absolute === dirname(absolute)) throw error;
    return join(await canonicalPath(dirname(absolute)), basename(absolute));
  }
}
