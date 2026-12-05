import { childPath, containsPath, isInsideRoot } from './paths.ts';
import { findInstalledTargets, installPack, scanModel } from './pipeline.ts';
import { checkPackRuntime } from './pack-runtime-check.ts';
import { readPackManifest } from './pack-manifest.ts';
/**
 * 导入现成的形象包：一个 zip，或者一个（拖入 / 选中的）文件夹。
 *
 * 做法照 Coopanion 的桌宠：文件先在临时目录里摊开，找出 figure.json 所在的目录（最多 3 层），
 * 列出来让人挑，再整份拷进 figures/。zip 用 fflate 解，不落中间文件。
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { FIGURE_IMPORT } from './import-limits.mjs';

/** 一次 zip 导入最多这么多（未解压）。 */
export const IMPORT_MAX = FIGURE_IMPORT.zip;
/** 文件夹是分块传的，上限放宽得多。 */
export const UPLOAD_MAX = FIGURE_IMPORT.folder;
/** figure.json 最多在选中目录下面几层。 */
export const PACK_DEPTH = 3;
/** 面板自己拼的文件夹包（与桌宠同一套格式）：路径长度 + 路径 + 内容长度 + 内容。 */
export const BUNDLE_TYPE = 'application/x-figure-files';
const THUMB_MAX = 1024 * 1024;
const FILES_MAX = FIGURE_IMPORT.files;
const pathKey = (path: string) => process.platform === 'win32' ? path.replace(/\\/g, '/').toLowerCase() : path.replace(/\\/g, '/');
const IMAGE: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

export interface ImportFile {
  path: string;
  bytes: Uint8Array;
}

export interface StagedPack {
  dir: string;
  id: string;
  nameZh: string;
  nameEn: string;
  version: string;
  author: string | null;
  /** 解包后的大小。 */
  bytes: number;
  axes: number;
  words: number;
  thumb: string | null;
  /** 已经装在 figures/ 里的版本，没有就是 null。 */
  installed: string | null;
}

export interface StagedModel {
  dir: string;
  file: string;
  title: string;
  files: number;
  bytes: number;
  installed: string | null;
}

export interface StageResult {
  token: string;
  packs: StagedPack[];
  models: StagedModel[];
  problems: Array<{ dir: string; reason: string }>;
}

/** 路径拆成段；空、绝对路径、越界的一律不要。 */
function segments(path: string): string[] | null {
  try { childPath('.', path); return path.split(/[\\/]/); } catch { return null; }
}

/** fflate exposes names but not the UTF-8 flag. Read just the central directory names. */
function zipNames(bytes: Uint8Array): Array<{ raw: string; path: string }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const short = (at: number) => view.getUint16(at, true);
  const long = (at: number) => view.getUint32(at, true);
  const wide = (at: number) => Number(view.getBigUint64(at, true));
  const invalid = () => new Error('ZIP 目录无效');
  const start = Math.max(0, bytes.length - 65557);
  let end = bytes.length - 22;
  while (end >= start && (long(end) !== 0x06054b50 || end + 22 + short(end + 20) !== bytes.length)) end--;
  if (end < start) throw invalid();

  let count = short(end + 10), offset = long(end + 16), size = long(end + 12), limit = end;
  if (end >= 20 && long(end - 20) === 0x07064b50) {
    const header = wide(end - 12);
    if (header + 56 > end - 20 || long(header) !== 0x06064b50) throw invalid();
    count = wide(header + 32);
    size = wide(header + 40);
    offset = wide(header + 48);
    limit = header;
  }
  if (count > FILES_MAX) throw new Error('压缩包中的文件过多');
  const last = offset + size;
  if (last > limit) throw invalid();
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let gb18030: TextDecoder | undefined;
  try { gb18030 = new TextDecoder('gb18030', { fatal: true }); }
  catch { /* ASCII and UTF-8 imports still work in reduced ICU builds. */ }
  const decode = (decoder: TextDecoder | undefined, data: Uint8Array) => {
    try { return decoder?.decode(data); }
    catch { return undefined; }
  };
  const names = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > last || long(offset) !== 0x02014b50) throw invalid();
    const length = short(offset + 28);
    const from = offset + 46, to = from + length;
    const utf8Flag = Boolean(short(offset + 8) & 0x0800);
    offset = to + short(offset + 30) + short(offset + 32);
    if (!length || offset > last) throw invalid();
    const data = bytes.subarray(from, to);
    const raw = strFromU8(data, !utf8Flag);
    const uncertain = !utf8Flag && data.some(byte => byte >= 0x80);
    const unflaggedUtf8 = uncertain && decode(utf8, data);
    const legacy = uncertain && !unflaggedUtf8 && decode(gb18030, data);
    const legacyChinese = legacy && /\p{Script=Han}/u.test(legacy) ? legacy : undefined;
    // Adjacent high bytes distinguish common GBK names from Western names like caféa.
    const gbkEvidence = Boolean(legacyChinese && data.some((byte, j) => byte >= 0x81 && data[j + 1] >= 0x80));
    names.push({ raw, unflaggedUtf8, legacyChinese, gbkEvidence });
  }
  const gbk = names.some(name => name.gbkEvidence);
  return names.map(name => ({ raw: name.raw, path: name.unflaggedUtf8 || (gbk && name.legacyChinese) || name.raw }));
}

/** zip 里的文件（目录跳过）；返回字符串表示读不了。 */
export function filesFromZip(bytes: Uint8Array): ImportFile[] | string {
  if (bytes.byteLength > IMPORT_MAX) return 'ZIP 超过 32 MB，请选择解压后的文件夹';
  let total = 0;
  try {
    const names = zipNames(bytes);
    const paths = new Map<string, string>();
    const used = new Set<string>();
    let index = 0;
    const entries = unzipSync(bytes, {
      filter: (f) => {
        const item = names[index++];
        if (!item || item.raw !== f.name) throw new Error('ZIP 目录不一致');
        const { path } = item;
        const isDir = /[\\/]$/.test(path);
        if (!segments(isDir ? path.slice(0, -1) : path)) throw new Error('路径不合法：' + path);
        if (isDir) return false;
        const key = pathKey(path);
        if (paths.has(f.name) || used.has(key)) throw new Error('ZIP 文件路径重复：' + path);
        paths.set(f.name, path);
        used.add(key);
        total += f.originalSize;
        if (total > IMPORT_MAX) throw new Error(`压缩包太大：解压后超过 ${IMPORT_MAX / 1048576} MB`);
        return true;
      },
    });
    if (index !== names.length || Object.keys(entries).length !== paths.size) throw new Error('ZIP 目录不一致');
    const files = Array.from(paths, ([raw, path]) => ({ path, bytes: entries[raw] }));
    if (files.reduce((n, f) => n + f.bytes.length, 0) > IMPORT_MAX) return `压缩包太大：解压后超过 ${IMPORT_MAX / 1048576} MB`;
    return files;
  } catch (err) {
    return `解压失败：${(err as Error).message}`;
  }
}

/** 面板拼的文件夹包。 */
export function filesFromBundle(bytes: Uint8Array): ImportFile[] | string {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder();
  const files: ImportFile[] = [];
  let at = 0;
  while (at < bytes.length) {
    if (at + 4 > bytes.length) return '文件夹数据不完整';
    const pathLen = view.getUint32(at, true); at += 4;
    if (at + pathLen + 4 > bytes.length) return '文件夹数据不完整';
    const path = text.decode(bytes.subarray(at, at + pathLen)); at += pathLen;
    const size = view.getUint32(at, true); at += 4;
    if (at + size > bytes.length) return '文件夹数据不完整';
    files.push({ path, bytes: bytes.subarray(at, at + size) });
    at += size;
  }
  return files;
}

/** root 下最多 depth 层里，含 figure.json 的目录（不往包里钻）。 */
async function findPacks(root: string, depth: number, rel = ''): Promise<string[]> {
  const here = join(root, ...rel.split('/').filter(Boolean));
  const entries = await readdir(here, { withFileTypes: true });
  if (entries.some((e) => e.isFile() && e.name === 'figure.json')) return [rel];
  if (depth === 0) return [];
  const found: string[] = [];
  for (const e of entries) {
    if (e.isDirectory()) found.push(...await findPacks(root, depth - 1, rel ? `${rel}/${e.name}` : e.name));
  }
  return found;
}

/** 完整的现成包优先，缺少运行文件的包可继续查找原始模型。 */
async function findModels(root: string, depth: number, rejected: ReadonlyMap<string, unknown>, rel = ''): Promise<string[]> {
  const here = join(root, ...rel.split('/').filter(Boolean));
  const entries = await readdir(here, { withFileTypes: true });
  const files = entries.filter((e) => e.isFile()).map((e) => e.name.toLowerCase());
  if (files.includes('figure.json') && !rejected.has(pathKey(here))) return [];
  if (files.some(n => n.endsWith('.model3.json'))) return [rel];
  const nextDepth = files.includes('config.json') ? Math.max(depth, 2) : depth - 1;
  if (depth <= 0 && !files.includes('config.json')) return [];
  const found: string[] = [];
  for (const e of entries) {
    if (e.isDirectory()) found.push(...await findModels(root, nextDepth, rejected, rel ? `${rel}/${e.name}` : e.name));
  }
  return found;
}

/** 目录体积，列卡片时给一句。 */
async function dirInfo(dir: string): Promise<{bytes:number;files:number}> {
  let total = 0,files=0;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {const child=await dirInfo(full);total+=child.bytes;files+=child.files;}
    else if (e.isFile()) {total += (await stat(full)).size;files++;}
  }
  return {bytes:total,files};
}
const dirBytes=async(dir:string):Promise<number>=>(await dirInfo(dir)).bytes;

export async function thumbOf(dir: string, file: unknown): Promise<string | null> {
  if (typeof file !== 'string' || !file) return null;
  const type = IMAGE[extname(file).toLowerCase()];
  if (!type) return null;
  try {
    const full = childPath(dir, file);
    const info = await lstat(full);
    if (!info.isFile() || info.isSymbolicLink() || info.size > THUMB_MAX
        || !isInsideRoot(await realpath(dir), await realpath(full))) return null;
    return `data:${type};base64,${(await readFile(full)).toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * 一次只留一个待装清单：新的导入会把上一个丢掉。安装时只往 figures/ 里写，
 * 同名先备份（与打包产物安装走同一套 backups 目录）。
 */
const workbenchDir = join(import.meta.dirname, '..', 'workbench');

const MVER_MODE_TITLES: Record<string, string> = {
  standard: '标准键鼠',
  keyboard: '纯键盘',
  gamepad: '手柄',
};

export class PackImporter {
  private currentToken: string | undefined;
  private staged: { token: string; root: string; packs: Set<string>; models: Set<string>; entries: Map<string, string>; paths: Map<string, string> } | null = null;
  private uploads = new Map<string, { root: string; bytes: number; paths: Set<string>; chunks: Map<string,{written:number;total:number}> }>();

  /** AI jobs outlive the panel's import token. Keep only owned upload data in a separate cache. */
  async preserveForAutomation(token: string, cacheRoot: string, activePaths:string[]=[]): Promise<Map<string,string>> {
    const staged = this.staged;
    if (!staged || staged.token !== token) throw new Error('这次导入已经过期，重新选一次');
    await this.pruneAutomationInputs(cacheRoot,activePaths);
    const base = resolve(cacheRoot), destination = join(base, token), paths = new Map<string,string>();
    const owned = [...new Set([...staged.models,...staged.packs])].map(dir=>({dir,source:this.resolve(token,dir)!}));
    if (owned.some(item=>containsPath(staged.root,item.source))) {
      if (containsPath(staged.root,destination) || containsPath(destination,staged.root)) throw new Error('自动化缓存与导入目录不能重叠');
      if (!existsSync(join(destination,'.figure-import-cache'))) {
        if(existsSync(destination))throw new Error('自动化缓存路径已占用');
        await mkdir(base,{recursive:true});
        try { await cp(staged.root,destination,{recursive:true,force:false,errorOnExist:true});await writeFile(join(destination,'.figure-import-cache'),'1'); }
        catch (error) {
          if (isInsideRoot(base, destination)) await rm(destination, {recursive:true, force:true}).catch(() => {});
          throw error;
        }
      }
    }
    for(const {dir,source} of owned) paths.set(dir,containsPath(staged.root,source)?join(destination,relative(staged.root,source)):source);
    return paths;
  }

  /** Only our marked, expired UUID caches can be removed; user model folders are never targets. */
  async pruneAutomationInputs(cacheRoot:string,activePaths:string[]=[]):Promise<void> {
    const base=resolve(cacheRoot);
    for(const entry of await readdir(base,{withFileTypes:true}).catch(()=>[])) {
      if(!entry.isDirectory()||entry.isSymbolicLink()||! /^[a-f0-9-]{36}$/i.test(entry.name))continue;
      const target=resolve(base,entry.name),marker=join(target,'.figure-import-cache');
      if (!isInsideRoot(base, target) || activePaths.some(path => containsPath(target, path))) continue;
      const info=await lstat(marker).catch(()=>null);
      if(info?.isFile()&&!info.isSymbolicLink()&&Date.now()-info.mtimeMs>60*60000)await rm(target,{recursive:true,force:true}).catch(()=>{});
    }
  }

  private async start(token: string) {
    const cleanup = this.cancel();
    this.currentToken = token;
    await cleanup;
  }

  /** Local clipboard/picker input stays read-only; only the owned temp root is removed. */
  async stageLocal(paths:string[],installed:Map<string,string>):Promise<StageResult|{error:string}> {
    if(!paths.length||paths.length>16)return {error:'请选择 1–16 个模型文件夹或 ZIP'};
    const token = randomUUID();
    await this.start(token);
    const root=await mkdtemp(join(tmpdir(),'figure-local-'));
    const sources:Array<{dir:string;full:string;entryFile?:string}>=[];
    try {
      let bytes=0;
      for(const [i,input] of [...new Set(paths)].entries()) {
        if(!isAbsolute(input))throw new Error('需要本机绝对路径');
        const info=await stat(input);let full=input,entryFile:string|undefined;
        if(info.isFile()) {
          if(/\.zip$/i.test(input)) {
            if(info.size>IMPORT_MAX)throw new Error('ZIP 超过 32 MB，请选择解压后的文件夹');
            const files=filesFromZip(await readFile(input));if(typeof files==='string')throw new Error(files);
            bytes+=files.reduce((sum,f)=>sum+f.bytes.length,0);if(bytes>UPLOAD_MAX)throw new Error('导入内容超过 512 MB');
            full=join(root,`zip-${i}`);await mkdir(full);
            const error=await this.materialize(full,files);if(error)throw new Error(error);
          } else if (/(?:\.model3\.json|[\\/]figure\.json)$/i.test(input)) {
            full = dirname(input); entryFile = basename(input);
          } else throw new Error('请选择模型目录、model3.json、figure.json 或 ZIP');
        }
        sources.push({dir:`source-${i}`,full,entryFile});
      }
      return this.finish(token,root,false,installed,sources);
    } catch(e){await rm(root,{recursive:true,force:true});return {error:String((e as Error).message??e)};}
  }

  /** 摊开文件、读包；`installed` 用来标出哪些已经装过（只用于显示）。 */
  async stage(files: ImportFile[], fromFolders: boolean, installed: Map<string, string>): Promise<StageResult | { error: string }> {
    const token = randomUUID();
    await this.start(token);
    if (files.reduce((n, f) => n + f.bytes.length, 0) > IMPORT_MAX) {
      return { error: `内容太大：超过 ${IMPORT_MAX / 1048576} MB` };
    }
    const root = await mkdtemp(join(tmpdir(), 'figure-import-'));
    try {
      const written = await this.materialize(root, files);
      if (typeof written === 'string') throw new Error(written);
      return this.finish(token, root, fromFolders, installed);
    } catch (error) {
      await rm(root, { recursive: true, force: true });
      return { error: (error as Error).message };
    }
  }

  /** 文件夹分批上传：先要一个临时目录，再一块块写，最后扫描。 */
  async beginUpload(): Promise<string> {
    const token = randomUUID();
    await this.start(token);
    const root = await mkdtemp(join(tmpdir(), 'figure-upload-'));
    if (this.currentToken !== token) {
      await rm(root, { recursive: true, force: true });
      throw Error('这次上传已经取消，重新选一次');
    }
    this.uploads.set(token, { root, bytes: 0, paths: new Set(), chunks: new Map() });
    return token;
  }

  /** 往临时目录里追加一批文件；超过上限就拒绝。 */
  async appendUpload(token: string, files: ImportFile[]): Promise<{ files: number } | { error: string }> {
    const up = this.uploads.get(token);
    if (!up) return { error: '这次上传已经过期，重新选一次' };
    const paths = new Set<string>();
    for (const f of files) {
      const key = pathKey(f.path);
      if (!segments(f.path) || up.paths.has(key) || up.chunks.has(key) || paths.has(key) || up.paths.size + paths.size >= FILES_MAX) {
        await this.cancel(token); return { error: '文件路径无效、重复或数量过多' };
      }
      paths.add(key);
      up.bytes += f.bytes.length;
      if (up.bytes > UPLOAD_MAX) { await this.cancel(token); return { error: `内容太大：超过 ${UPLOAD_MAX / 1048576} MB` }; }
    }
    try {
      const written = await this.materialize(up.root, files);
      if (typeof written === 'string') throw new Error(written);
      if (this.currentToken !== token) throw Error('这次上传已经取消，重新选一次');
    } catch (error) {
      await this.cancel(token);
      await rm(up.root, { recursive: true, force: true }).catch(() => {});
      return { error: (error as Error).message };
    }
    for (const path of paths) up.paths.add(path);
    return { files: files.length };
  }

  /** Large textures are transferred in bounded requests instead of one oversized JSON body. */
  async appendChunk(token: string, file: ImportFile, offset: number, total: number): Promise<{written:number}|{error:string}> {
    const up = this.uploads.get(token);
    if (!up) return { error: '这次上传已经过期，重新选一次' };
    try {
      const parts = segments(file.path), key = pathKey(file.path);
      if (!parts || !Number.isSafeInteger(offset) || !Number.isSafeInteger(total) || offset < 0 || total < 0 || total > UPLOAD_MAX
        || offset + file.bytes.length > total || up.paths.has(key)) throw new Error('文件分块或路径无效');
      const pending = up.chunks.get(key);
      if ((pending && (pending.written !== offset || pending.total !== total)) || (!pending && offset !== 0)) throw new Error('文件分块顺序不完整');
      if (up.bytes + file.bytes.length > UPLOAD_MAX || (!pending && up.paths.size + up.chunks.size >= FILES_MAX)) throw new Error('导入内容超过限制');
      const full = childPath(up.root, file.path);
      await mkdir(join(up.root, ...parts.slice(0, -1)), {recursive:true});
      if (offset && (await stat(full)).size !== offset) throw new Error('文件分块校验失败，请重新导入');
      await writeFile(full, file.bytes, {flag:offset ? 'a' : 'w'});
      if (this.currentToken !== token) throw Error('这次上传已经取消，重新选一次');
      up.bytes += file.bytes.length;
      const written = offset + file.bytes.length;
      if (written === total) { up.chunks.delete(key); up.paths.add(key); }
      else up.chunks.set(key, {written,total});
      return {written};
    } catch (error) {
      await this.cancel(token);
      await rm(up.root, { recursive: true, force: true }).catch(() => {});
      return {error:(error as Error).message};
    }
  }

  /** 上传完，扫描临时目录。 */
  async finishUpload(token: string, fromFolders: boolean, installed: Map<string, string>): Promise<StageResult | { error: string }> {
    const up = this.uploads.get(token);
    if (!up) return { error: '这次上传已经过期，重新选一次' };
    if (up.chunks.size) return {error:'文件尚未传输完整，请重新导入'};
    this.uploads.delete(token);
    return this.finish(token, up.root, fromFolders, installed);
  }

  private async materialize(root: string, files: ImportFile[]): Promise<string | null> {
    for (const f of files) {
      const parts = segments(f.path);
      if (!parts) return `路径不合法：${f.path}`;
      await mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
      await writeFile(join(root, ...parts), f.bytes);
    }
    return null;
  }

  /** 扫描临时目录，登记成待装清单。 */
  private async finish(token: string, root: string, fromFolders: boolean, installed: Map<string, string>,sources?:Array<{dir:string;full:string;entryFile?:string}>): Promise<StageResult | { error: string }> {
    try {
      const packs: StagedPack[] = [];
      const models: StagedModel[] = [];
      const problems: StageResult['problems'] = [];
      const paths = new Map<string, string>();
      const rejected = new Map<string, { full: string; dir: string; reason: string; fallback: boolean }>();
      const candidates=async(kind:'pack'|'model')=>{
        const out:Array<{dir:string;full:string;entryFile?:string}>=[];
        for(const source of sources??[{dir:'',full:root}]) {
          const selectedPack = source.entryFile?.toLowerCase() === 'figure.json';
          const entryFile = kind === 'model' && selectedPack && rejected.has(pathKey(source.full)) ? undefined : source.entryFile;
          if (entryFile && (kind === 'pack') !== selectedPack) continue;
          const depth = PACK_DEPTH + (fromFolders ? 1 : 0);
          const dirs = entryFile ? [''] : kind === 'pack' ? await findPacks(source.full, depth) : await findModels(source.full, depth, rejected);
          for(const rel of dirs) {
          const dir=[source.dir,rel].filter(Boolean).join('/'),full=join(source.full,...rel.split('/').filter(Boolean));
              out.push({ dir, full, entryFile });
          }
        }
        return out;
      };

      for (const {dir,full} of await candidates('pack')) {
        let manifest;
        try {
          manifest = await readPackManifest(full);
        } catch (err) {
          problems.push({ dir, reason: `figure.json 读不了：${(err as Error).message}` });
          continue;
        }
        try {
          await checkPackRuntime(full, manifest.entry, manifest.export);
        } catch (error) {
          rejected.set(pathKey(full), {full, dir, reason:(error as Error).message, fallback:false});
          continue;
        }
        const { id } = manifest;
        if (packs.some((p) => p.id.toLowerCase() === id.toLowerCase())) { problems.push({ dir, reason: `同一个包里有两个 ${id}` }); continue; }
        paths.set(dir, full);
        const name = (manifest.name ?? {}) as { zh?: unknown; en?: unknown };
        packs.push({
          dir,
          id,
          nameZh: typeof name.zh === 'string' ? name.zh : id,
          nameEn: typeof name.en === 'string' ? name.en : id,
          version: typeof manifest.version === 'string' ? manifest.version : '',
          author: typeof manifest.author === 'string' ? manifest.author : null,
          bytes: await dirBytes(full).catch(() => 0),
          axes: Array.isArray(manifest.axes) ? manifest.axes.length : 0,
          words: Array.isArray(manifest.vocab) ? manifest.vocab.length : 0,
          thumb: await thumbOf(full, manifest.thumb),
          installed: installed.get(id) ?? null,
        });
      }

      for (const {dir,full,entryFile} of await candidates('model')) {
        const entries = await readdir(full, { withFileTypes: true });
        const variants = entries.filter(entry => entry.isFile() && /\.model3\.json$/i.test(entry.name)
          && (!entryFile || entry.name === entryFile));
        if (!variants.length) continue;
        const recovery = [...rejected.values()].find(pack => containsPath(pack.full, full));
        const modeFolder = basename(dirname(full)).toLowerCase();
        const isMverSub = basename(full).toLowerCase() === 'cat_model'
          && Object.hasOwn(MVER_MODE_TITLES, modeFolder)
          && existsSync(join(dirname(dirname(full)), 'config.json'));
        const info = await dirInfo(isMverSub ? dirname(full) : full).catch(() => ({ bytes: 0, files: 0 }));
        for (const [index, entry] of variants.entries()) {
          if (recovery) {
            try { await scanModel(workbenchDir, full, entry.name); }
            catch (error) {
              problems.push({dir, reason: entry.name + '：' + (error as Error).message});
              continue;
            }
            recovery.fallback = true;
          }
          const key = index === 0 ? dir : `${dir}:${entry.name}`;
          paths.set(key, full);
          const baseTitle = isMverSub
            ? `${basename(dirname(dirname(full)))} · ${MVER_MODE_TITLES[modeFolder]}`
            : entry.name.replace(/\.model3\.json$/i, '');
          models.push({ dir: key, file: entry.name, title: baseTitle, ...info, installed: null });
        }
      }

      for (const {dir, reason, fallback} of rejected.values()) {
        const recovery = '。已识别原始模型，安装时将重新打包。原包的自定义效果可能有差异。';
        problems.push({dir, reason: fallback ? reason + recovery : reason});
      }

      if (!sources && !packs.length && models[0]?.dir === '') {
        // A new wrapper keeps the original asset layout, even if an asset shares the model's name.
        const entries = await readdir(root);
        const wrapper = await mkdtemp(join(root, 'model-source-'));
        const title = models[0].title.trim();
        let sub;
        try { sub = childPath(wrapper, title); }
        catch { sub = join(wrapper, 'model-' + createHash('sha256').update(title).digest('hex').slice(0, 8)); }
        await mkdir(sub);
        for (const name of entries) {
          await rename(childPath(root, name), childPath(sub, name));
        }
        for (const model of models) paths.set(model.dir, sub);
      }

      if (this.currentToken !== token) throw Error('这次导入已经取消，重新选一次');
      if (!packs.length && !models.length) {
        await rm(root, { recursive: true, force: true });
        return { token: '', packs: [], models: [], problems };
      }
      this.staged = { token, root, packs: new Set(packs.map((p) => p.dir)), models: new Set(models.map(m => m.dir)), entries: new Map(models.map(m => [m.dir, m.file])), paths };
      return { token, packs, models, problems };
    } catch (err) {
      await rm(root, { recursive: true, force: true });
      return { error: `解包失败：${(err as Error).message}` };
    }
  }

  /** 把挑中的目录整份拷进 `figuresDir/<id>`；同名目录要先进 `replace`。 */
  async install(
    token: string,
    dirs: readonly string[],
    replace: readonly string[],
    opts: { figuresDir: string; backupRoot?: string; keep?: number; install?: (source: string, beforeSwap: (replaces: boolean) => void) => Promise<string> },
  ): Promise<{ installed: Array<{ id: string; target: string }> } | { conflicts: string[] } | { error: string }> {
    const staged = this.staged;
    if (!staged || staged.token !== token) return { error: '这次导入已经过期，重新选一次' };
    if (!dirs.length) return { error: '没有选中要装的包' };

    const chosen: Array<{ dir: string; id: string }> = [];
    for (const dir of new Set(dirs)) {
      if (!staged.packs.has(dir)) return { error: '挑中的目录不在待装清单中' };
      const full = this.resolve(token,dir);
      if(!full)return {error:'挑中的目录已失效'};
      try {
        const { id } = await readPackManifest(full);
        chosen.push({ dir, id });
      } catch (error) { return { error: (error as Error).message }; }
    }
    if (!chosen.length) return { error: '挑中的包已经不在临时目录里了' };

    const conflicts: string[] = [];
    for (const { id } of chosen) if ((await findInstalledTargets(opts.figuresDir, id)).length) conflicts.push(id);
    if (conflicts.some((id) => !replace.includes(id))) return { conflicts };

    const out: Array<{ id: string; target: string }> = [];
    for (const c of chosen) {
      const source = this.resolve(token,c.dir);
      if(!source)return {error:'挑中的目录已失效'};
      const beforeSwap = (replaces: boolean) => { if (replaces && !replace.includes(c.id)) throw Error('同 ID 形象需要确认替换'); };
      const target = opts.install ? await opts.install(source, beforeSwap) : await installPack(source, opts.figuresDir, { ...opts, beforeSwap });
      out.push({ id: c.id, target });
    }
    // Keep the staged files on failure so users can retry.
    for(const chosen of dirs)staged.packs.delete(chosen);
    if(!staged.packs.size&&!staged.models.size)await this.cancel(token);
    return { installed: out };
  }

  async cancel(token?: string): Promise<void> {
    if (!token || this.currentToken === token) this.currentToken = undefined;
    const roots: string[] = [];
    const staged = this.staged;
    if (staged && (!token || staged.token === token)) {
      this.staged = null;
      roots.push(staged.root);
    }
    for (const [id, up] of this.uploads) if (!token || token === id) {
      this.uploads.delete(id);
      roots.push(up.root);
    }
    await Promise.all(roots.map(root => rm(root, { recursive: true, force: true }).catch(() => {})));
  }

  resolvePack(token: string, dir: string): string | null {
    if (!this.staged || this.staged.token !== token || !this.staged.packs.has(dir)) return null;
    return this.resolve(token, dir);
  }

  modelFile(token: string, dir: string): string | undefined {
    return this.staged?.token === token ? this.staged.entries.get(dir) : undefined;
  }

  /** 待装清单里某个目录的绝对路径；token 不对就说没有。 */
  resolve(token: string, dir: string): string | null {
    const staged = this.staged;
    if (!staged || staged.token !== token) return null;
    if (!staged.packs.has(dir) && !staged.models.has(dir)) return null;
    return staged.paths.get(dir) ?? null;
  }
}
