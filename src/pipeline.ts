/**
 * 构建流水线：调工作台自带的 convert.mjs，不做任何渲染相关的增强。
 * 只依赖 Node + 文件系统，不需要浏览器、不需要 Coo 的 figure-frame。
 */
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalPath, childPath, containsPath } from './paths.ts';
import { parseFigureJson, readPackManifest } from './pack-manifest.ts';
import { checkPackRuntime } from './pack-runtime-check.ts';
import { packFingerprint } from './pack-fingerprint.ts';
import { writePackEffects } from '../workbench/tools/pack-effects.mjs';
import { EMOTION_EFFECT_AXIS, EMOTION_EFFECTS } from '../workbench/tools/emotion-effect.mjs';
import { writePackThemes } from '../workbench/tools/pack-themes.mjs';
import { writePackControlAxes } from '../workbench/tools/pack-control-axes.mjs';
import {
  PACK_LICENSES_TEXT,
  PACK_RUNTIME_VERSION,
  copyPackBackend,
  packBackends,
  writePackEasyLive2d,
  writePackSoulLink,
} from '../workbench/tools/pack-runtime.mjs';
import { BODY_CROP_AXIS, BODY_CROP_OPTIONS, normalizeBodyCrop } from '../workbench/pack/backends/crop-config.js';
import { normalizeGazeConfig } from '../workbench/pack/backends/gaze-config.js';
import { normalizeClickReaction } from '../workbench/pack/backends/click-reaction.js';
import {
  PLACEMENT_MODES,
  RANDOM_BEHAVIOR_MODES,
  normalizeDragFeedback,
  normalizeGroundShadow,
  normalizeIdleThrottle,
  normalizePlacement,
  normalizeRandomBehavior,
  normalizeSnapEdges,
  normalizeSnapPose,
  normalizeCartoonExtras,
  normalizeShellPhysics,
} from '../workbench/pack/backends/figure-body.js';

/** Imported packages may not redirect copying or editing outside their own directory. */
export async function assertRegularTree(root: string): Promise<void> {
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('形象包目录不能是链接或特殊文件');
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error('形象包中不能包含符号链接');
    if (entry.isDirectory()) await assertRegularTree(path);
    else if (!entry.isFile()) throw new Error('形象包中包含不支持的特殊文件');
  }
}

/** Update the runtime of a private, validated pack copy without changing its model or user configuration. */
export async function refreshPackRuntime(runtime: string, pack: string): Promise<void> {
  const buildFile = join(pack, 'build.json');
  const build = await readFile(buildFile, 'utf8').then(parseFigureJson).catch(() => null);
  const isBongo = build?.sourceFormat === 'bongocat' || existsSync(join(pack, 'bongo.json'));

  if (isBongo) {
    await cp(join(runtime, 'figure-bongo.js'), join(pack, 'figure.js'));
    for (const file of packBackends('bongocat')) await copyPackBackend(runtime, pack, file);
    await writePackEasyLive2d(runtime, pack);
  } else {
    await cp(join(runtime, 'figure.js'), join(pack, 'figure.js'));
    for (const file of packBackends('live2d')) await copyPackBackend(runtime, pack, file);
    await cp(join(runtime, 'backends', 'emotion-effects'), join(pack, 'backends', 'emotion-effects'), { recursive: true });
    await writePackSoulLink(runtime, pack);
    const effectStyle = join(pack, 'backends', 'emotion-style.js');
    if (!existsSync(effectStyle)) await cp(join(runtime, 'backends', 'emotion-style.js'), effectStyle);
  }

  if (!existsSync(join(pack, 'figure-voice.json'))) await cp(join(runtime, 'figure-voice.json'), join(pack, 'figure-voice.json'));
  else {
    const curVoice = await readFile(join(pack, 'figure-voice.json'), 'utf8').then(parseFigureJson).catch(() => null);
    if (!curVoice || curVoice.version !== 3) await cp(join(runtime, 'figure-voice.json'), join(pack, 'figure-voice.json'));
  }
  const licenseFile = join(runtime, '..', 'LICENSE');
  if (existsSync(licenseFile)) await cp(licenseFile, join(pack, 'LICENSE'));
  await writeFile(join(pack, 'LICENSES.txt'), PACK_LICENSES_TEXT, 'utf8');
  if (build && typeof build === 'object') {
    await writeFile(buildFile, JSON.stringify({ ...build, runtimeVersion: PACK_RUNTIME_VERSION }, null, 2) + '\n', 'utf8');
  }
}

/** Apply appearance choices to a private copy of a Figure-generated pack. */
export async function setPackAppearance(pack: string, value?: unknown, size?: unknown, themePalettes?: unknown, controlAxes?: unknown): Promise<void> {
  const manifestFile = join(pack, 'figure.json');
  const manifest = parseFigureJson(await readFile(manifestFile, 'utf8'));
  const build = await readFile(join(pack, 'build.json'), 'utf8').then(parseFigureJson).catch(() => null);
  const isBongo = build?.sourceFormat === 'bongocat' || existsSync(join(pack, 'bongo.json'));

  if (isBongo) {
    await writePackThemes(pack, manifest, themePalettes);
    await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    return;
  }

  if (value === undefined) {
    const axis = manifest.axes?.find((item: {id:string}) => item.id === EMOTION_EFFECT_AXIS);
    const options: Array<{id:string}> = Array.isArray(axis?.options) ? axis.options : [];
    const styleFile = await readFile(join(pack, 'backends', 'emotion-style.js'), 'utf8').catch(() => '');
    const legacyEffect = /^export default ["']([a-z]+)["'];\s*$/m.exec(styleFile)?.[1];
    value = options.length && options.every(option => EMOTION_EFFECTS.some(effect => option.id === 'figurefx' + effect))
      ? options.map(option => option.id.slice('figurefx'.length))
      : legacyEffect;
    size = /^export const emotionEffectSize = ["']([a-z]+)["'];\s*$/m.exec(styleFile)?.[1];
  }
  await writePackControlAxes(pack, manifest, controlAxes);
  await writePackThemes(pack, manifest, themePalettes);
  await writePackEffects(fileURLToPath(new URL('../workbench/pack/',import.meta.url)),pack,manifest,value,size);
  await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

async function profileFiles(root: string): Promise<Array<{file:string;text:string}>> {
  const models = join(root, 'models');
  const info = await lstat(models).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (!info) return [];
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('模型目录不能是链接或特殊文件');
  const profiles = [];
  for (const entry of await readdir(models, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('模型目录不能包含符号链接');
    if (!entry.isDirectory()) continue;
    const file = join(models, entry.name, 'profile.js');
    const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (!stat) continue;
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('表演配置不能是链接或特殊文件');
    profiles.push({file,text:await readFile(file,'utf8')});
  }
  return profiles;
}

async function editableLive2dProfile(root: string, profiles: Awaited<ReturnType<typeof profileFiles>>) {
  const profile = profiles.length === 1 ? profiles[0] : null;
  if (!profile || !/^\s*(?:\/\*[\s\S]*?\*\/\s*)?export default \{/.test(profile.text)
      || !/\r?\n};\s*$/.test(profile.text) || /^  bongo:/m.test(profile.text)) return null;
  const buildFile = join(root, 'build.json');
  const info = await lstat(buildFile).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink() || info.size > 4 * 1048576) return null;
  const build = await readFile(buildFile, 'utf8').then(parseFigureJson).catch(() => null);
  return build?.tool === 'cortico-live2d-pack' && build.sourceFormat !== 'bongocat' ? profile : null;
}

function setCropAxis(manifest: any, mode: string) {
  const full = {id: BODY_CROP_OPTIONS.full, name:{zh:'全身',en:'Full body'}};
  const upper = {id: BODY_CROP_OPTIONS.upper, name:{zh:'上半身',en:'Upper body'}};
  const options = mode === 'upper' ? [upper, full] : [full, upper];
  const axis = {id: BODY_CROP_AXIS, name:{zh:'取景',en:'Framing'}, options};
  const axes = Array.isArray(manifest.axes) ? manifest.axes : [];
  const index = axes.findIndex((item: {id?:string}) => item?.id === BODY_CROP_AXIS);
  if (index >= 0 && (axes[index].options?.length !== 2
      || !options.every(option => axes[index].options.some((old: {id:string}) => old.id === option.id)))) {
    throw Error('取景栏位与已有装扮分组重复');
  }
  if (index >= 0) axes[index] = axis;
  else axes.push(axis);
  manifest.axes = axes;
  for (const preset of Array.isArray(manifest.presets) ? manifest.presets : []) {
    if (!options.some(option => option.id === preset.pick?.[BODY_CROP_AXIS])) {
      preset.pick = {...preset.pick, [BODY_CROP_AXIS]: options[0].id};
    }
  }
}

type ProfileSetting =
  | 'crop'
  | 'gaze'
  | 'idleBreath'
  | 'clickReaction'
  | 'allowFlip'
  | 'shellPhysics'
  | 'breathingScale'
  | 'dragFeedback'
  | 'cartoonExtras'
  | 'groundShadow'
  | 'kitParticles'
  | 'placement'
  | 'windowSnap'
  | 'snapEdges'
  | 'snapPose'
  | 'idleThrottle'
  | 'randomBehavior';

function readProfileSetting(profile: string, key: ProfileSetting) {
  const line = new RegExp(`^  ${key}: (\\{[^\\r\\n]*\\}|true|false|"[^"\\r\\n]*"|[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?),\\r?$`, 'm').exec(profile);
  try { return line ? parseFigureJson(line[1]) : undefined; }
  catch { return undefined; }
}

function writeProfileSetting(profile: string, key: ProfileSetting, value: object | boolean | string | number) {
  return profile.replace(new RegExp(`^  ${key}: [^\\r\\n]*\\r?\\n`, 'gm'), '')
    .replace(/\r?\n};\s*$/, () => `\n  ${key}: ${JSON.stringify(value)},\n};\n`);
}

export async function packDetail(root: string) {
  const file = join(root, 'figure.json');
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('形象清单不能是链接或特殊文件');
  const manifest = parseFigureJson(await readFile(file,'utf8'));
  let bodyGain = 1.8, style = 'natural', tunable = false;
  const profiles = await profileFiles(root);
  for (const profile of profiles) {
    const gain = /"bodyGain":\s*([-\d.]+)/.exec(profile.text);
    const kind = /"style":\s*"([^"]+)"/.exec(profile.text);
    if (gain && kind) { bodyGain = Number(gain[1]); style = kind[1]; tunable = true; break; }
  }
  const string = (value: unknown) => typeof value === 'string' ? value : '';
  const about = (value: unknown) => value === '—' ? '' : string(value);
  const profile = await editableLive2dProfile(root, profiles);
  const rawPlacement = profile ? readProfileSetting(profile.text, 'placement') : undefined;
  const rawWinSnap = profile ? readProfileSetting(profile.text, 'windowSnap') : undefined;
  const snapEdges = profile ? normalizeSnapEdges(readProfileSetting(profile.text, 'snapEdges'), rawWinSnap, rawPlacement) : undefined;
  const availablePoses = Array.isArray(manifest.vocab)
    ? manifest.vocab
        .filter((v: any) => v && typeof v.id === 'string' && (v.kind === 'expression' || v.kind === 'motion'))
        .map((v: any) => ({
          id: v.id,
          kind: v.kind,
          labelZh: Array.isArray(v.names?.zh) && v.names.zh[0] ? String(v.names.zh[0]) : v.id,
        }))
    : [];
  if (!availablePoses.some((p: any) => p.id === 'sit')) {
    availablePoses.unshift({ id: 'sit', kind: 'motion', labelZh: '坐下（通用）' });
  }
  const presentation = profile ? {
    crop: normalizeBodyCrop(readProfileSetting(profile.text, 'crop')),
    gaze: normalizeGazeConfig(readProfileSetting(profile.text, 'gaze')),
    idleBreath: readProfileSetting(profile.text, 'idleBreath') !== false,
    shellPhysics: normalizeShellPhysics(readProfileSetting(profile.text, 'shellPhysics')),
    breathingScale: readProfileSetting(profile.text, 'breathingScale') !== false,
    cartoonExtras: normalizeCartoonExtras(readProfileSetting(profile.text, 'cartoonExtras'), false),
    clickReaction: normalizeClickReaction(readProfileSetting(profile.text, 'clickReaction')),
    allowFlip: readProfileSetting(profile.text, 'allowFlip') !== false,
    dragFeedback: normalizeDragFeedback(readProfileSetting(profile.text, 'dragFeedback')),
    groundShadow: normalizeGroundShadow(readProfileSetting(profile.text, 'groundShadow')),
    kitParticles: readProfileSetting(profile.text, 'kitParticles') !== false,
    placement: normalizePlacement(rawPlacement),
    windowSnap: Boolean(snapEdges?.windowTop),
    snapEdges,
    snapPose: normalizeSnapPose(readProfileSetting(profile.text, 'snapPose')),
    idleThrottle: normalizeIdleThrottle(readProfileSetting(profile.text, 'idleThrottle'), false),
    randomBehavior: normalizeRandomBehavior(readProfileSetting(profile.text, 'randomBehavior')),
    availablePoses,
  } : {};
  return {nameZh:string(manifest.name?.zh),nameEn:string(manifest.name?.en),aboutZh:about(manifest.about?.zh),aboutEn:about(manifest.about?.en),bodyGain,style,tunable,...presentation};
}

export interface RunResult {
  code: number;
  out: string;
  err: string;
}

export function runNode(args: string[], cwd: string, signal?: AbortSignal): Promise<RunResult> {
  signal?.throwIfAborted();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    });
    let out = '';
    let err = '';
    const abort = () => { child.kill(); };
    signal?.addEventListener('abort', abort, {once:true});
    child.stdout?.setEncoding('utf8').on('data', (text: string) => { out += text; });
    child.stderr?.setEncoding('utf8').on('data', (text: string) => { err += text; });
    child.once('error', (e) => resolve({ code: -1, out, err: String(e?.message ?? e) }));
    child.once('close', (code) => { signal?.removeEventListener('abort',abort); resolve({ code: code ?? -1, out, err }); });
  });
}

export interface ScanSummary {
  id: string;
  title: string;
  params: number;
  roles: number;
  unmapped: string[];
  expressions: number;
  textures: number;
  adaptation?: AdaptationSummary;
}

export interface AdaptationSummary {
  corrected: string[];
  limited: string[];
  warnings: string[];
}

export function adaptationSummary(plan: { mappingDiagnostics?: unknown; mappingWarnings?: unknown; unmapped?: unknown }): AdaptationSummary {
  const corrected = new Set<string>(); const limited = new Set<string>();
  for (const d of Array.isArray(plan.mappingDiagnostics) ? plan.mappingDiagnostics : []) {
    if (!d || typeof d.role !== 'string') continue;
    if (d.kind === 'physics-input' || d.kind === 'semantic-alias') corrected.add(d.role);
    if (d.kind === 'physics-output' || d.kind === 'unverified-control') limited.add(d.role);
  }
  for (const role of Array.isArray(plan.unmapped) ? plan.unmapped : []) if (typeof role === 'string') limited.add(role);
  return { corrected: [...corrected], limited: [...limited],
    warnings: (Array.isArray(plan.mappingWarnings) ? plan.mappingWarnings : []).filter((v): v is string => typeof v === 'string') };
}

export async function scanModel(workbenchDir: string, modelDir: string, modelFile?: string): Promise<ScanSummary> {
  const args = [join(workbenchDir, 'tools', 'convert.mjs'), '--model', modelDir, '--json'];
  if (modelFile) args.push('--model-file', modelFile);
  const r = await runNode(args, workbenchDir);
  if (r.code !== 0) throw new Error((r.err || r.out || '扫描失败').trim().slice(0, 400));
  const start = r.out.indexOf('{');
  if (start < 0) throw new Error('扫描没有返回 JSON');
  const plan = JSON.parse(r.out.slice(start));
  return {
    id: String(plan.id ?? ''),
    title: String(plan.title ?? plan.id ?? ''),
    params: Number(plan.params ?? 0),
    roles: Array.isArray(plan.roles) ? plan.roles.length : 0,
    unmapped: Array.isArray(plan.unmapped) ? plan.unmapped : [],
    expressions: Array.isArray(plan.expressions) ? plan.expressions.length : 0,
    textures: Array.isArray(plan.textures) ? plan.textures.length : 0,
    adaptation: adaptationSummary(plan),
  };
}

export async function buildPack(
  workbenchDir: string,
  modelDir: string,
  workDir: string,
  opts: { fit?: unknown; native?: unknown; render?: unknown; placement?: string; windowSnap?: boolean; snapEdges?: { windowTop?: boolean; screenSides?: boolean }; snapPose?: string; idleThrottle?: boolean; randomBehavior?: { mode?: string; intervalSec?: number }; groundShadow?: boolean; touchParts?: unknown[]; emotionEffects?: string[]; emotionEffectSize?: string; themePalettes?: string[]; controlAxes?: string[]; modelFile?: string; maxTexture?: number; clean?: boolean; corePath?: string; desktopSourceId?: string; signal?: AbortSignal } = {},
): Promise<string> {
  const builds = join(workDir, 'builds');
  await mkdir(builds, { recursive: true });
  const out = join(builds, `${basename(modelDir).replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}-${Date.now()}-${randomUUID().slice(0, 8)}`);
  const args = [
    join(workbenchDir, 'tools', 'convert.mjs'),
    '--model', modelDir,
    '--out', out,
    '--force',
    '--max-texture', String(Math.max(0, Math.trunc(opts.maxTexture ?? 2048))),
  ];
  if (opts.corePath) args.push('--core', opts.corePath);
  if (opts.modelFile) args.push('--model-file', opts.modelFile);
  if (opts.desktopSourceId) args.push('--desktop-source', '--id', opts.desktopSourceId);
  if (opts.clean) args.push('--clean');
  let overrideFile = '';
  if (opts.fit || opts.native || opts.render || opts.placement !== undefined || opts.windowSnap !== undefined || opts.snapEdges !== undefined || opts.snapPose !== undefined || opts.idleThrottle !== undefined || opts.randomBehavior !== undefined || opts.groundShadow !== undefined || opts.touchParts !== undefined || opts.emotionEffects || opts.emotionEffectSize || opts.themePalettes?.length || opts.controlAxes?.length) {
    overrideFile = join(workDir, `overrides-${randomUUID()}.json`);
    await writeFile(overrideFile, JSON.stringify({
      fit: opts.fit, native: opts.native, render: opts.render, placement: opts.placement,
      windowSnap: opts.windowSnap, snapEdges: opts.snapEdges, snapPose: opts.snapPose,
      idleThrottle: opts.idleThrottle, randomBehavior: opts.randomBehavior,
      groundShadow: opts.groundShadow, touchParts: opts.touchParts,
      emotionEffects: opts.emotionEffects, emotionEffectSize: opts.emotionEffectSize, themePalettes: opts.themePalettes, controlAxes: opts.controlAxes,
    }, null, 2), 'utf8');
    args.push('--overrides', overrideFile);
  }
  try {
    const r = await runNode(args, workbenchDir, opts.signal);
    opts.signal?.throwIfAborted();
    if (r.code !== 0) throw new Error((r.err || r.out || '构建失败').trim().slice(0, 400));
    if (!existsSync(join(out, 'figure.json'))) throw new Error('构建没有产出 figure.json');
  } catch (e) {
    await rm(out, { recursive: true, force: true });
    throw e;
  } finally {
    if (overrideFile) await rm(overrideFile, { force: true }).catch(() => {});
  }
  return out;
}

/** Limit concurrent filesystem requests even when the library contains many packs. */
async function visitEntries<T>(entries: T[], visit: (entry: T) => Promise<void>): Promise<void> {
  let next = 0;
  async function worker() {
    while (next < entries.length) await visit(entries[next++]);
  }
  await Promise.all(Array.from({ length: Math.min(6, entries.length) }, worker));
}

export async function findInstalledTargets(figuresDir: string, id: string, ignore?: string): Promise<string[]> {
  const target = childPath(figuresDir, id);
  const entries = await readdir(figuresDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const occupied: string[] = [];
  await visitEntries(entries, async entry => {
    const path = join(figuresDir, entry.name);
    if (path === ignore) return;
    if (process.platform === 'win32' ? path.toLowerCase() === target.toLowerCase() : path === target) {
      occupied.push(path);
      return;
    }
    if (!entry.isDirectory()) return;
    const file = join(path, 'figure.json');
    const info = await lstat(file).catch(() => null);
    if (!info?.isFile() || info.size > 4 * 1048576) return;
    const existingId = await readFile(file, 'utf8').then(text => parseFigureJson(text)?.id).catch(() => null);
    if (existingId === id) occupied.push(path);
  });
  return occupied.sort();
}

export async function installPack(
  packDir: string,
  figuresDir: string,
  opts: { backupRoot?: string; keep?: number; onWarning?: (message: string) => void; signal?: AbortSignal; expectedFingerprint?: string; beforeSwap?: (replacesOtherPack: boolean, alreadyInstalled: boolean) => void; prepare?: (pending: string) => Promise<void> } = {},
): Promise<string> {
  opts.signal?.throwIfAborted();
  await assertRegularTree(packDir);
  const { id } = await readPackManifest(packDir);
  figuresDir = await canonicalPath(figuresDir);
  const target = childPath(figuresDir, id);
  const source = await canonicalPath(packDir);
  if (containsPath(source, target) || containsPath(target, source)) throw new Error('安装目录不能与打包目录重叠');
  await mkdir(figuresDir, { recursive: true });
  const nonce = randomUUID();
  const pending = childPath(figuresDir, `.${id}-install-${nonce}`);
  const moved: Array<{ path: string; previous: string }> = [];
  try {
    await cp(source, pending, { recursive: true, dereference: false });
    await assertRegularTree(pending);
    const pendingHash = opts.expectedFingerprint ? await packFingerprint(pending, opts.signal) : undefined;
    if (opts.expectedFingerprint && pendingHash !== opts.expectedFingerprint) {
      throw new Error('形象包内容已改变，请重新分析确认');
    }
    await opts.prepare?.(pending);
    const copied = await readPackManifest(pending);
    if (copied.id !== id) throw new Error('复制后的形象包校验失败');
    await checkPackRuntime(pending, copied.entry, copied.export);
    opts.signal?.throwIfAborted();
    const occupied = await findInstalledTargets(figuresDir, id, pending);
    for (const path of occupied) {
      if ((await lstat(path)).isSymbolicLink()) throw new Error('安装目标不能是符号链接');
      if (containsPath(path, source) || containsPath(source, path)) throw new Error('安装目录不能与打包目录重叠');
    }
    let replacesOtherPack = occupied.length > 0;
    let approvedHash: string | undefined;
    if (opts.beforeSwap && occupied.length === 1) {
      const installedHash = await packFingerprint(occupied[0], opts.signal).catch(() => undefined);
      opts.signal?.throwIfAborted();
      if (installedHash && installedHash === (!opts.prepare && pendingHash ? pendingHash : await packFingerprint(pending, opts.signal))) {
        replacesOtherPack = false;
        approvedHash = installedHash;
      }
    }
    opts.beforeSwap?.(replacesOtherPack, occupied.length > 0);
    if (opts.backupRoot && occupied.length) {
      const backupRoot = await canonicalPath(opts.backupRoot);
      if (occupied.some(path => containsPath(path, backupRoot))) throw new Error('备份目录不能位于安装目标内部');
      await mkdir(backupRoot, { recursive: true });
      for (const [index, path] of occupied.entries()) {
        const backup = childPath(backupRoot, `${id}.bak-${Date.now()}-${nonce}-${index}`);
        await cp(path, backup, { recursive: true });
      }
    }
    const current = await findInstalledTargets(figuresDir, id, pending);
    if (JSON.stringify(current) !== JSON.stringify(occupied)) throw new Error('安装目标已改变，请重新确认');
    if (approvedHash && await packFingerprint(occupied[0], opts.signal).catch(() => undefined) !== approvedHash) replacesOtherPack = true;
    opts.signal?.throwIfAborted();
    opts.beforeSwap?.(replacesOtherPack, occupied.length > 0);
    for (const [index, path] of occupied.entries()) {
      const previous = childPath(figuresDir, `.${id}-previous-${nonce}-${index}`);
      await rename(path, previous);
      moved.push({ path, previous });
    }
    await rename(pending, target);
  } catch (error) {
    const recovery: string[] = [];
    for (const { path, previous } of moved.reverse()) {
      try { await rename(previous, path); }
      catch { recovery.push(`旧形象恢复失败，已保留在 ${previous}`); }
    }
    if (recovery.length) {
      const failure = error instanceof Error ? error.message : String(error);
      throw new Error([failure, ...recovery].join('。'), {cause:error});
    }
    throw error;
  } finally {
    await rm(pending, { recursive: true, force: true }).catch(() => {});
  }
  for (const { previous } of moved) {
    await rm(previous, { recursive: true, force: true }).catch(() => opts.onWarning?.('安装已完成，旧副本暂未移除'));
  }
  if (opts.backupRoot) {
    const keep = Math.max(1, opts.keep ?? 2, moved.length);
    const olds = (await readdir(opts.backupRoot).catch(() => []))
      .filter((n) => n.startsWith(`${id}.bak-`)).sort();
    for (const n of olds.slice(0, Math.max(0, olds.length - keep))) {
      await rm(childPath(opts.backupRoot, n), { recursive: true, force: true }).catch(() => {});
    }
  }
  return target;
}

type BodyCrop = ReturnType<typeof normalizeBodyCrop>;

export interface PackEdit {
  nameZh?: string;
  nameEn?: string;
  aboutZh?: string;
  aboutEn?: string;
  bodyGain?: number;
  idleBreath?: boolean;
  shellPhysics?: boolean;
  breathingScale?: boolean;
  cartoonExtras?: boolean;
  clickReaction?: 'native' | 'expression' | 'none';
  allowFlip?: boolean;
  dragFeedback?: number;
  groundShadow?: boolean;
  kitParticles?: boolean;
  placement?: 'floor' | 'free' | 'pin' | 'windows';
  windowSnap?: boolean;
  snapEdges?: { windowTop?: boolean; screenSides?: boolean };
  snapPose?: string;
  idleThrottle?: boolean;
  randomBehavior?: { mode?: string; intervalSec?: number };
  style?: string;
  crop?: Omit<BodyCrop, 'curve'> & { curve?: number };
  gaze?: ReturnType<typeof normalizeGazeConfig>;
}

export async function editPack(packDir: string, patch: PackEdit): Promise<void> {
  for (const key of ['nameZh', 'nameEn', 'aboutZh', 'aboutEn'] as const) {
    const value = patch[key];
    if (value !== undefined && (typeof value !== 'string' || (key.startsWith('name') ? /[\u0000-\u001f]/ : /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/).test(value) || value.length > (key.startsWith('name') ? 120 : 1000))) {
      throw new Error('名字或一句话包含无效字符，或内容过长');
    }
    if (key.startsWith('name') && value !== undefined && !value.trim()) throw new Error('名字不能为空');
  }
  if (patch.bodyGain !== undefined && (!Number.isFinite(patch.bodyGain) || patch.bodyGain < 0.5 || patch.bodyGain > 3)) throw new Error('身体幅度应为 0.5–3');
  if (patch.style !== undefined && !['natural', 'lively', 'calm', 'shy'].includes(patch.style)) throw new Error('动作风格无效');
  const idleBreath = patch.idleBreath;
  if (idleBreath !== undefined && typeof idleBreath !== 'boolean') throw Error('待机呼吸设置无效');
  const shellPhysics = patch.shellPhysics;
  if (shellPhysics !== undefined && typeof shellPhysics !== 'boolean') throw Error('外框物理总开关设置无效');
  const breathingScale = patch.breathingScale;
  if (breathingScale !== undefined && typeof breathingScale !== 'boolean') throw Error('呼吸缩放设置无效');
  const cartoonExtras = patch.cartoonExtras;
  if (cartoonExtras !== undefined && typeof cartoonExtras !== 'boolean') throw Error('卡通附加反应设置无效');
  const clickReaction = patch.clickReaction;
  if (clickReaction !== undefined && normalizeClickReaction(clickReaction) !== clickReaction) throw Error('单击反应选项无效');
  const allowFlip = patch.allowFlip;
  if (allowFlip !== undefined && typeof allowFlip !== 'boolean') throw Error('左右翻面设置无效');
  const dragFeedback = patch.dragFeedback;
  if (dragFeedback !== undefined && normalizeDragFeedback(dragFeedback) !== dragFeedback) throw Error('拖动反馈应为 0%–150%');
  const groundShadow = patch.groundShadow;
  if (groundShadow !== undefined && typeof groundShadow !== 'boolean') throw Error('脚底阴影设置无效');
  const kitParticles = patch.kitParticles;
  if (kitParticles !== undefined && typeof kitParticles !== 'boolean') throw Error('原生情绪符号设置无效');
  const rawPlacement = patch.placement;
  if (rawPlacement !== undefined && rawPlacement !== 'windows' && !PLACEMENT_MODES.includes(rawPlacement)) throw Error('桌面落点设置无效');
  const placement = rawPlacement === 'windows' ? 'floor' : rawPlacement;
  const windowSnap = patch.windowSnap !== undefined ? patch.windowSnap : (rawPlacement === 'windows' ? true : undefined);
  if (windowSnap !== undefined && typeof windowSnap !== 'boolean') throw Error('窗口磁吸设置无效');
  const snapEdgesPatch = patch.snapEdges;
  if (snapEdgesPatch !== undefined && (!snapEdgesPatch || typeof snapEdgesPatch !== 'object' || Array.isArray(snapEdgesPatch))) {
    throw Error('贴靠边缘设置无效');
  }
  const snapPose = patch.snapPose === undefined ? undefined : normalizeSnapPose(patch.snapPose);
  if (patch.snapPose !== undefined && typeof patch.snapPose !== 'string') throw Error('贴靠姿态设置无效');
  const idleThrottle = patch.idleThrottle;
  if (idleThrottle !== undefined && typeof idleThrottle !== 'boolean') throw Error('空闲降帧设置无效');
  const randomBehavior = patch.randomBehavior === undefined ? undefined : normalizeRandomBehavior(patch.randomBehavior);
  if (patch.randomBehavior !== undefined && (!patch.randomBehavior || typeof patch.randomBehavior !== 'object' || (patch.randomBehavior.mode !== undefined && !RANDOM_BEHAVIOR_MODES.includes(patch.randomBehavior.mode)))) {
    throw Error('随机闲置行为设置无效');
  }
  const cropPatch = patch.crop;
  const crop = cropPatch === undefined ? undefined : normalizeBodyCrop(cropPatch);
  if (crop && (!cropPatch || Object.entries(crop).some(([key,value]) =>
    (key !== 'curve' || cropPatch.curve !== undefined) && cropPatch[key as keyof BodyCrop] !== value))) throw Error('取景选项无效');
  const gazePatch = patch.gaze;
  const gaze = gazePatch === undefined ? undefined : normalizeGazeConfig(gazePatch);
  if (gaze && (gazePatch?.enabled !== gaze.enabled || gazePatch?.speed !== gaze.speed)) throw Error('视线跟随选项无效');
  const file = join(packDir, 'figure.json');
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('形象清单不能是链接或特殊文件');
  const original = await readFile(file, 'utf8');
  const manifest = parseFigureJson(original);
  const writes: Array<{ file: string; before: string; after: string }> = [];

  if (patch.nameZh || patch.nameEn) {
    manifest.name = { ...(manifest.name ?? {}) };
    if (patch.nameZh) manifest.name.zh = patch.nameZh;
    if (patch.nameEn) manifest.name.en = patch.nameEn;
  }
  if (patch.aboutZh !== undefined || patch.aboutEn !== undefined) {
    manifest.about = { ...(manifest.about ?? {}) };
    if (patch.aboutZh !== undefined) manifest.about.zh = patch.aboutZh;
    if (patch.aboutEn !== undefined) manifest.about.en = patch.aboutEn;
    if (!Object.values(manifest.about).some(v => typeof v === 'string' && v.trim())) {
      manifest.about[patch.aboutZh !== undefined ? 'zh' : 'en'] = '—';
    }
  }
  const modelAxis = Array.isArray(manifest.axes) ? manifest.axes.find((axis: any) => axis?.id === 'model') : null;
  const opt = modelAxis?.options?.length === 1 ? modelAxis.options[0] : null;
  if (opt && (patch.nameZh || patch.nameEn)) {
    opt.name = { ...(opt.name ?? {}) };
    if (patch.nameZh) opt.name.zh = patch.nameZh;
    if (patch.nameEn) opt.name.en = patch.nameEn;
  }
  const editPresentation = crop || gaze || idleBreath !== undefined || shellPhysics !== undefined || breathingScale !== undefined || cartoonExtras !== undefined
    || clickReaction !== undefined || allowFlip !== undefined || dragFeedback !== undefined
    || groundShadow !== undefined || kitParticles !== undefined || placement !== undefined || windowSnap !== undefined
    || snapEdgesPatch !== undefined || snapPose !== undefined || idleThrottle !== undefined || randomBehavior !== undefined;
  if (Number.isFinite(patch.bodyGain) || patch.style || editPresentation) {
    const profiles = await profileFiles(packDir);
    const live2dProfile = editPresentation && await editableLive2dProfile(packDir, profiles);
    if (crop && !live2dProfile) throw Error('这份形象包不支持上半身取景');
    if (gaze && !live2dProfile) throw Error('这份形象包不支持视线跟随设置');
    if (idleBreath !== undefined && !live2dProfile) throw Error('这份形象包不支持待机呼吸设置');
    if ((shellPhysics !== undefined || cartoonExtras !== undefined) && !live2dProfile) throw Error('这份形象包不支持外框物理设置');
    if (breathingScale !== undefined && !live2dProfile) throw Error('这份形象包不支持呼吸缩放设置');
    if (clickReaction !== undefined && !live2dProfile) throw Error('这份形象包不支持单击反应设置');
    if (allowFlip !== undefined && !live2dProfile) throw Error('这份形象包不支持左右翻面设置');
    if (dragFeedback !== undefined && !live2dProfile) throw Error('这份形象包不支持拖动反馈设置');
    if (groundShadow !== undefined && !live2dProfile) throw Error('这份形象包不支持脚底阴影设置');
    if (kitParticles !== undefined && !live2dProfile) throw Error('这份形象包不支持原生情绪符号设置');
    if ((placement !== undefined || windowSnap !== undefined || snapEdgesPatch !== undefined || snapPose !== undefined || idleThrottle !== undefined || randomBehavior !== undefined) && !live2dProfile) {
      throw Error('这份形象包不支持桌面落点或停靠设置');
    }
    if ((patch.bodyGain !== undefined && !profiles.some(p => /"bodyGain":\s*[-\d.]+/.test(p.text)))
      || (patch.style !== undefined && !profiles.some(p => /"style":\s*"[^"]*"/.test(p.text)))) throw new Error('这个形象包不支持通用表演配置');

    let computedSnapEdges: { windowTop: boolean; screenSides: boolean } | undefined;
    if (live2dProfile && (windowSnap !== undefined || snapEdgesPatch !== undefined || placement !== undefined)) {
      const prevEdges = normalizeSnapEdges(
        readProfileSetting(live2dProfile.text, 'snapEdges'),
        readProfileSetting(live2dProfile.text, 'windowSnap'),
        readProfileSetting(live2dProfile.text, 'placement'),
      );
      computedSnapEdges = {
        windowTop: typeof snapEdgesPatch?.windowTop === 'boolean'
          ? snapEdgesPatch.windowTop
          : (windowSnap !== undefined ? windowSnap : prevEdges.windowTop),
        screenSides: typeof snapEdgesPatch?.screenSides === 'boolean'
          ? snapEdgesPatch.screenSides
          : prevEdges.screenSides,
      };
    }

    for (const {file:prof,text:before} of profiles) {
      let s = before;
      if (Number.isFinite(patch.bodyGain)) {
        s = s.replace(/"bodyGain":\s*[-\d.]+/g, `"bodyGain": ${patch.bodyGain}`);
      }
      if (patch.style) {
        s = s.replace(/"style":\s*"[^"]*"/g, `"style": "${patch.style}"`);
      }
      if (live2dProfile && prof === live2dProfile.file) {
        if (crop) {
          const nextCrop = cropPatch?.curve === undefined
            ? { ...crop, curve: normalizeBodyCrop(readProfileSetting(before, 'crop')).curve } : crop;
          s = writeProfileSetting(s, 'crop', nextCrop);
        }
        if (gaze) s = writeProfileSetting(s, 'gaze', gaze);
        if (idleBreath !== undefined) s = writeProfileSetting(s, 'idleBreath', idleBreath);
        if (shellPhysics !== undefined) s = writeProfileSetting(s, 'shellPhysics', shellPhysics);
        if (breathingScale !== undefined) s = writeProfileSetting(s, 'breathingScale', breathingScale);
        if (cartoonExtras !== undefined) s = writeProfileSetting(s, 'cartoonExtras', cartoonExtras);
        if (clickReaction !== undefined) s = writeProfileSetting(s, 'clickReaction', clickReaction);
        if (allowFlip !== undefined) s = writeProfileSetting(s, 'allowFlip', allowFlip);
        if (dragFeedback !== undefined) s = writeProfileSetting(s, 'dragFeedback', dragFeedback);
        if (groundShadow !== undefined) s = writeProfileSetting(s, 'groundShadow', groundShadow);
        if (kitParticles !== undefined) s = writeProfileSetting(s, 'kitParticles', kitParticles);
        if (placement !== undefined) s = writeProfileSetting(s, 'placement', placement);
        if (computedSnapEdges) {
          s = writeProfileSetting(s, 'windowSnap', computedSnapEdges.windowTop);
          s = writeProfileSetting(s, 'snapEdges', computedSnapEdges);
        }
        if (snapPose !== undefined) s = writeProfileSetting(s, 'snapPose', snapPose);
        if (idleThrottle !== undefined) s = writeProfileSetting(s, 'idleThrottle', idleThrottle);
        if (randomBehavior !== undefined) s = writeProfileSetting(s, 'randomBehavior', randomBehavior);
      }
      if (s !== before) writes.push({ file: prof, before, after: s });
    }
    if (crop) setCropAxis(manifest, crop.mode);
    if ((placement !== undefined || computedSnapEdges !== undefined) && live2dProfile) {
      const prevRawPlacement = readProfileSetting(live2dProfile.text, 'placement');
      const effPlacement = placement ?? normalizePlacement(prevRawPlacement);
      const effWinTop = effPlacement !== 'pin' && Boolean(computedSnapEdges?.windowTop);
      const baseStand = /motion:\s*\{[^}]*"kind":\s*"stand"/.test(live2dProfile.text);
      manifest.can = { ...(manifest.can ?? {}), walk: !baseStand && effPlacement !== 'pin' };
      const existingNeeds = Array.isArray(manifest.needs) ? manifest.needs.filter((n: unknown) => n !== 'windows') : [];
      if (effWinTop) manifest.needs = [...existingNeeds, 'windows'];
      else if (existingNeeds.length) manifest.needs = existingNeeds;
      else delete manifest.needs;
      const existingMoves = Array.isArray(manifest.moves) ? manifest.moves.filter((m: any) => m?.id !== 'window-top') : [];
      if (effWinTop && existingMoves.length < 8) {
        manifest.moves = [...existingMoves, {
          id: 'window-top',
          name: { zh: '跳上窗口顶沿', en: 'Climb onto window top' },
          about: { zh: '跳到当前屏幕上最近的可见窗口上边缘停靠。', en: 'Jump onto the nearest visible window top edge.' },
        }];
      } else if (existingMoves.length) manifest.moves = existingMoves;
      else delete manifest.moves;
    }
    if (live2dProfile) {
      const updatedProfileText = writes.find(w => w.file === live2dProfile.file)?.after ?? live2dProfile.text;
      await writePackControlAxes(packDir, manifest, undefined, { profileText: updatedProfileText });
    }
  }
  const nextManifest = JSON.stringify(manifest, null, 2) + '\n';
  if (nextManifest !== original) writes.unshift({ file, before: original, after: nextManifest });
  const applied: typeof writes = [];
  const atomicWrite = async (file: string, data: string) => {
    const tmp = `${file}.edit-${randomUUID()}`;
    try { await writeFile(tmp, data, 'utf8'); await rename(tmp, file); }
    finally { await rm(tmp, { force: true }).catch(() => {}); }
  };
  try {
    for (const edit of writes) { await atomicWrite(edit.file, edit.after); applied.push(edit); }
  } catch (e) {
    for (const edit of applied.reverse()) await atomicWrite(edit.file, edit.before);
    throw e;
  }
}

export async function dirSize(dir: string): Promise<number> {
  let total = 0;
  const walk = async (p: string): Promise<void> => {
    for (const e of await readdir(p, { withFileTypes: true })) {
      const full = join(p, e.name);
      if (e.isDirectory()) await walk(full);
      else total += (await stat(full)).size;
    }
  };
  await walk(dir);
  return total;
}

export interface OutdatedInstalledPack {
  id: string;
  dir: string;
  nameZh: string;
  nameEn: string;
  runtimeVersion: string | null;
}

/** Scan Coo's figures directory for Figure-generated packs whose bundled runtime lags behind PACK_RUNTIME_VERSION. */
export async function scanInstalledFigurePacks(figuresDir: string, _runtimeDir: string): Promise<{ outdated: OutdatedInstalledPack[]; currentVersion: string }> {
  const entries = await readdir(figuresDir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  const outdated: OutdatedInstalledPack[] = [];
  await visitEntries(entries, async entry => {
    if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.')) return;
    const dir = join(figuresDir, entry.name);
    const buildFile = join(dir, 'build.json');
    const manifestFile = join(dir, 'figure.json');
    const regular = async (file: string) => {
      const info = await lstat(file).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      return info?.isFile() && !info.isSymbolicLink();
    };
    if (!await regular(buildFile) || !await regular(manifestFile)) return;
    const [build, manifest] = await Promise.all([buildFile, manifestFile].map(async file => {
      const data = await readFile(file, 'utf8');
      try { return parseFigureJson(data); } catch { return null; }
    }));
    if (build?.tool !== 'cortico-live2d-pack' || !manifest?.id) return;
    // 4.4.6 changes SDK preparation only. Existing 4.4.5 packs run the same backend.
    const current = build.runtimeVersion === PACK_RUNTIME_VERSION
      || (PACK_RUNTIME_VERSION === '4.4.6' && build.runtimeVersion === '4.4.5');
    if (current && await hasCurrentBackend(dir, build.sourceFormat)) return;
    outdated.push({
      id: String(manifest.id),
      dir,
      nameZh: typeof manifest.name?.zh === 'string' ? manifest.name.zh : String(manifest.id),
      nameEn: typeof manifest.name?.en === 'string' ? manifest.name.en : String(manifest.id),
      runtimeVersion: typeof build.runtimeVersion === 'string' ? build.runtimeVersion : null,
    });
  });
  outdated.sort((a, b) => a.id.localeCompare(b.id));
  return { outdated, currentVersion: PACK_RUNTIME_VERSION };
}

async function hasCurrentBackend(dir: string, format?: string): Promise<boolean> {
  const read = async (file: string) => readFile(join(dir, file), 'utf8').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return '';
    throw e;
  });
  if (format === 'bongocat' || existsSync(join(dir, 'bongo.json'))) {
    const [core, runtime] = await Promise.all([read('vendor/easy-live2d/core.js'), read('backends/bongo-runtime.js')]);
    return core.includes('preserveDrawingBuffer') && runtime.includes('calibrateBongoAxisSigns')
      && existsSync(join(dir, 'backends', 'bongo-config.js'));
  }
  const [body, renderer] = await Promise.all([read('backends/live2d.js'), read('backends/render-config.js')]);
  return existsSync(join(dir, 'backends', 'pet-body.js')) && existsSync(join(dir, 'backends', 'control-axes.js'))
    && body.includes('preserveDrawingBuffer') && body.includes('unshiftedY')
    && body.includes('createDrawBudget') && renderer.includes('createDrawBudget');
}

export async function refreshInstalledFigurePacks(
  figuresDir: string,
  runtimeDir: string,
  opts: { ids?: string[]; backupRoot?: string; keep?: number; signal?: AbortSignal; prepareExtra?: (pendingDir: string) => Promise<void> } = {},
): Promise<{ updated: string[]; skipped: string[] }> {
  opts.signal?.throwIfAborted();
  figuresDir = await canonicalPath(figuresDir);
  const { outdated } = await scanInstalledFigurePacks(figuresDir, runtimeDir);
  const wanted = opts.ids === undefined ? null : new Set(opts.ids);
  const targets = wanted ? outdated.filter(item => wanted.has(item.id)) : outdated;
  const updated: string[] = [];
  const skipped: string[] = [];

  for (const item of targets) {
    opts.signal?.throwIfAborted();
    await assertRegularTree(item.dir);
    const beforeManifest = await readPackManifest(item.dir);
    const nonce = randomUUID();
    const pending = childPath(figuresDir, `.${beforeManifest.id}-rtrefresh-${nonce}`);
    const previous = childPath(figuresDir, `.${beforeManifest.id}-rtprev-${nonce}`);
    let swapped = false;
    try {
      await cp(item.dir, pending, { recursive: true, dereference: false });
      await refreshPackRuntime(runtimeDir, pending);
      await setPackAppearance(pending);
      await opts.prepareExtra?.(pending);
      const afterManifest = await readPackManifest(pending);
      if (afterManifest.id !== beforeManifest.id) throw new Error('运行时更新不能改变形象 ID');
      await checkPackRuntime(pending, afterManifest.entry, afterManifest.export);

      if (opts.backupRoot) {
        const backupRoot = await canonicalPath(opts.backupRoot);
        await mkdir(backupRoot, { recursive: true });
        await cp(item.dir, childPath(backupRoot, `${beforeManifest.id}.bak-${Date.now()}-${nonce}-rt`), { recursive: true });
        const keep = Math.max(1, opts.keep ?? 2);
        const olds = (await readdir(backupRoot).catch(() => [])).filter(n => n.startsWith(`${beforeManifest.id}.bak-`)).sort();
        for (const n of olds.slice(0, Math.max(0, olds.length - keep))) {
          await rm(childPath(backupRoot, n), { recursive: true, force: true }).catch(() => {});
        }
      }

      opts.signal?.throwIfAborted();
      await rename(item.dir, previous);
      swapped = true;
      await rename(pending, item.dir);
      await rm(previous, { recursive: true, force: true }).catch(() => {});
      updated.push(beforeManifest.id);
    } catch (error) {
      if (swapped && !existsSync(item.dir) && existsSync(previous)) {
        await rename(previous, item.dir).catch(() => {});
      }
      await rm(pending, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }
  return { updated, skipped };
}

export async function syncInstalledPackAppearance(
  figuresDir: string,
  runtimeDir: string,
  opts: {
    emotionEffects?: unknown;
    emotionEffectSize?: unknown;
    themePalettes?: unknown;
    controlAxes?: unknown;
    signal?: AbortSignal;
    prepareExtra?: (pendingDir: string) => Promise<void>;
  } = {},
): Promise<{ updated: string[] }> {
  opts.signal?.throwIfAborted();
  if (!existsSync(figuresDir)) return { updated: [] };
  figuresDir = await canonicalPath(figuresDir);
  const entries = await readdir(figuresDir, { withFileTypes: true });
  const updated: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = join(figuresDir, entry.name);
    const build = await readFile(join(dir, 'build.json'), 'utf8').then(parseFigureJson).catch(() => null);
    const manifest = await readFile(join(dir, 'figure.json'), 'utf8').then(parseFigureJson).catch(() => null);
    if (build?.tool !== 'cortico-live2d-pack' || !manifest?.id) continue;
    opts.signal?.throwIfAborted();
    await assertRegularTree(dir);
    const beforeManifest = await readPackManifest(dir);
    const nonce = randomUUID();
    const pending = childPath(figuresDir, `.${beforeManifest.id}-appsync-${nonce}`);
    const previous = childPath(figuresDir, `.${beforeManifest.id}-appprev-${nonce}`);
    let swapped = false;
    try {
      await cp(dir, pending, { recursive: true, dereference: false });
      await refreshPackRuntime(runtimeDir, pending);
      await setPackAppearance(pending, opts.emotionEffects, opts.emotionEffectSize, opts.themePalettes, opts.controlAxes);
      await opts.prepareExtra?.(pending);
      const afterManifest = await readPackManifest(pending);
      if (afterManifest.id !== beforeManifest.id) throw new Error('同步个性化设置不能改变形象 ID');
      await checkPackRuntime(pending, afterManifest.entry, afterManifest.export);
      opts.signal?.throwIfAborted();
      await rename(dir, previous);
      swapped = true;
      await rename(pending, dir);
      await rm(previous, { recursive: true, force: true }).catch(() => {});
      updated.push(beforeManifest.id);
    } catch (error) {
      if (swapped && !existsSync(dir) && existsSync(previous)) {
        await rename(previous, dir).catch(() => {});
      }
      await rm(pending, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }
  updated.sort();
  return { updated };
}
