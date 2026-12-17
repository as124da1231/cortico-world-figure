#!/usr/bin/env node
/**
 * 模型 → 形象包（沙箱形态）转换器。
 *
 * 双流水线架构：
 *   - 人形 Live2D（sourceFormat === 'live2d'）：产出 models/index.js + models/<id>/profile.js + pet-body + SoulLink
 *   - BongoCat / Bongo-Cat-Mver（sourceFormat === 'bongocat'）：原文件直通产出 model/ + resources/ + bongo.json + easy-live2d 裸挂件
 */
import { inferRoles, ROLE_RULES } from './parameter-mapping.mjs';
import { appendNativeVocab } from './native-catalog.mjs';
import { BONGO_MODE_LABELS, buildBongoManifestCapabilities, readBongoPackage } from './bongo-package.mjs';
import { shrinkPng } from './shrink-textures.mjs';
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { resolveModelAsset } from './model-assets.mjs';
import { writePackEffects } from './pack-effects.mjs';
import { writePackThemes } from './pack-themes.mjs';
import { writePackControlAxes } from './pack-control-axes.mjs';
import {
  PACK_LICENSES_TEXT,
  PACK_RUNTIME_VERSION,
  copyPackBackend,
  packBackends,
  writePackEasyLive2d,
  writePackSoulLink,
} from './pack-runtime.mjs';
import {
  normalizeCartoonExtras,
  normalizeGroundShadow,
  normalizeIdleThrottle,
  normalizePlacement,
  normalizeRandomBehavior,
  normalizeShellPhysics,
  normalizeSnapEdges,
  normalizeSnapPose,
} from '../pack/backends/figure-body.js';
import { normalizeBongoSettings } from '../pack/backends/bongo-config.js';
import { normalizeTouchParts } from '../pack/backends/click-reaction.js';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ARGS = process.argv.slice(2);
const arg = (n, d) => { const i = ARGS.indexOf('--' + n); return i >= 0 && ARGS[i + 1] && !ARGS[i + 1].startsWith('--') ? ARGS[i + 1] : d; };
const flag = (n) => ARGS.includes('--' + n);

// ---------------------------------------------------------------- 参数
const MODEL_DIR = arg('model');
if (!MODEL_DIR || !existsSync(MODEL_DIR)) {
  console.error('用法: node tools/convert.mjs --model "<模型目录>" [--out build/<id>] [--id <id>] [--runtime pack] [--core <live2dcubismcore.min.js>] [--max-texture 2048] [--force] [--dry-run] [--json] [--overrides <json>]');
  process.exit(2);
}
const RUNTIME = resolve(arg('runtime', join(HERE, '..', 'pack')));
const CORE_PATH = arg('core');
const DRY = flag('dry-run');
const JSON_OUT = flag('json');
const FORCE = flag('force');
const OVERRIDES_PATH = arg('overrides');
const MAX_TEX = Math.max(0, Number(arg('max-texture', 2048)) || 0);
const CLEAN = flag('clean');
const DESKTOP_SOURCE = flag('desktop-source');
const GENERATOR_VERSION = 'rt-2026-12-05.bongo-direct.1';
const SIMPLE = true;

const readJson = async (p) => JSON.parse((await readFile(p, 'utf8')).replace(/^\uFEFF/, ''));

const pngSize = (file) => {
  let fd;
  try {
    fd = openSync(file, 'r');
    const head = Buffer.alloc(24);
    if (readSync(fd, head, 0, 24, 0) !== 24 || head[0] !== 0x89 || head[1] !== 0x50) return null;
    if (head.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
  } catch { return null; }
  finally { if (fd !== undefined) closeSync(fd); }
};
const fmtMB = (n) => `${(n / 1048576).toFixed(1)} MB`;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);

// ---------------------------------------------------------------- 找模型文件（含 Bongo-Cat-Mver 根目录优先级）
async function findModel3(dir) {
  const direct = (await readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.model3.json'))
    .map((e) => join(dir, e.name));
  if (direct.length) return direct[0];
  if (existsSync(join(dir, 'config.json'))) {
    for (const mverMode of ['standard', 'keyboard', 'gamepad']) {
      const catModelDir = join(dir, mverMode, 'cat_model');
      if (existsSync(catModelDir)) {
        const sub = await findModel3(catModelDir);
        if (sub) return sub;
      }
    }
  }
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const sub = await findModel3(join(dir, e.name));
    if (sub) return sub;
  }
  return null;
}

const explicitModel = arg('model-file');
if (explicitModel && (basename(explicitModel) !== explicitModel || !explicitModel.toLowerCase().endsWith('.model3.json'))) {
  throw new Error('模型入口必须是所选目录内的 .model3.json 文件');
}
const model3Path = explicitModel ? join(MODEL_DIR, explicitModel) : await findModel3(MODEL_DIR);
if (!model3Path) {
  console.error('没找到 *.model3.json：', MODEL_DIR);
  process.exit(1);
}
const modelDir = dirname(model3Path);
const model3 = await readJson(model3Path);
const ref = model3.FileReferences ?? {};
const files = ref.FileReferences ?? ref;

const resolveAsset = (p, allowBasename = true) => resolveModelAsset(modelDir, p, { allowBasename });

const mocName = files.Moc ?? files.MocFile;
const mocPath = mocName && resolveAsset(mocName);
if (!mocPath) {
  console.error(typeof mocName === 'string' && mocName.trim()
    ? `找不到模型清单声明的 moc3：${JSON.stringify(mocName)}。请核对名称并导入完整文件夹。`
    : '模型清单缺少 moc3 引用（FileReferences.Moc）。');
  process.exit(1);
}
const mocBytes = await readFile(mocPath);
if (mocBytes.length < 64 || mocBytes.toString('ascii', 0, 4) !== 'MOC3') throw new Error('模型的 moc3 文件无效或不完整，请重新获取完整素材');

const physicsPath = files.Physics ? resolveAsset(files.Physics) : null;
const posePath = files.Pose ? resolveAsset(files.Pose) : null;
const textureRefs = Array.isArray(files.Textures) ? files.Textures : [];
const textures = textureRefs.map((t) => resolveAsset(t));
if (!textures.length) throw new Error('模型清单未声明贴图，请导入包含全部配套资源的完整文件夹');
const missingTextures = textureRefs.filter((_name, index) => !textures[index]);
if (missingTextures.length) {
  const names = missingTextures.slice(0, 3).map((name) => JSON.stringify(name)).join('、');
  throw new Error(`模型缺少贴图文件：${names}${missingTextures.length > 3 ? ' 等' : ''}。请导入包含全部配套资源的完整文件夹。`);
}

const cdiPath = (() => {
  const declared = files.DisplayInfo ? resolveAsset(files.DisplayInfo) : null;
  if (declared) return declared;
  return resolveAsset(basename(mocPath).replace(/\.moc3$/i, '.cdi3.json'));
})();

const display = cdiPath ? await readJson(cdiPath) : { Parameters: [], ParameterGroups: [] };
const params = (display.Parameters ?? []).map((p) => p.Id);
const bongo = await readBongoPackage(modelDir, params, files.Motions, resolveAsset, pngSize);
const sourceFormat = bongo ? 'bongocat' : 'live2d';

const _rawName = bongo?.suggestedId || basename(modelDir).replace(/_vts$/i, '');
const _explicitId = arg('id');
const entryName = basename(model3Path);
const hasVariants = (await readdir(modelDir)).filter((name) => /\.model3\.json$/i.test(name)).length > 1;
const entryHash = createHash('sha256').update(entryName).digest('hex').slice(0, 8);
const requestedId = (_explicitId ? slug(_explicitId) : '')
  || (hasVariants ? `${(slug(_rawName) || 'model').slice(0, 23)}-${entryHash}` : slug(_rawName))
  || `model-${createHash('sha1').update(_rawName).digest('hex').slice(0, 6)}`;
const id = ['coo', 'whale', 'little-gemini', 'kitten'].includes(requestedId) ? `model-${entryHash}` : requestedId;
const optionId = id.replace(/-/g, '').slice(0, 24) || 'model0';
const OUT = resolve(arg('out', join(HERE, '..', 'build', id)));

const groups = new Map((display.ParameterGroups ?? []).map((g) => [g.Id, g.Name ?? g.Id]));
const paramMeta = new Map((display.Parameters ?? []).map((p) => [
  p.Id,
  { label: p.Name ?? p.Id, group: groups.get(p.GroupId) ?? '' },
]));

async function collectMotions() {
  const out = [];
  const seen = new Set();
  const push = (path, group, item = {}) => {
    const key = resolve(path);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ path, group, name: item.Name, loop: item.Loop ?? true, fadeIn: item.FadeInTime, fadeOut: item.FadeOutTime });
  };
  for (const [group, list] of Object.entries(files.Motions ?? {})) {
    for (const item of list ?? []) {
      const p = resolveAsset(item.File);
      if (p) push(p, group, item);
    }
  }
  for (const sub of ['animations', 'motions', 'motion']) {
    const dir = join(modelDir, sub);
    if (!existsSync(dir)) continue;
    for (const f of await readdir(dir)) {
      if (!f.toLowerCase().endsWith('.motion3.json')) continue;
      push(join(dir, f), sub);
    }
  }
  for (const f of await readdir(modelDir)) {
    if (!f.toLowerCase().endsWith('.motion3.json')) continue;
    push(join(modelDir, f), 'root');
  }
  return out;
}

async function collectExpressions() {
  const out = [];
  const seen = new Set();
  for (const item of files.Expressions ?? []) {
    const p = resolveAsset(item.File);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push({ path: p, name: item.Name ?? basename(p).replace(/\.exp3\.json$/i, '') });
  }
  for (const sub of ['expressions', 'expression']) {
    const dir = join(modelDir, sub);
    if (!existsSync(dir)) continue;
    for (const f of await readdir(dir)) {
      if (!f.toLowerCase().endsWith('.exp3.json')) continue;
      const p = join(dir, f);
      if (seen.has(p)) continue;
      seen.add(p);
      out.push({ path: p, name: basename(f).replace(/\.exp3\.json$/i, '') });
    }
  }
  for (const f of await readdir(modelDir)) {
    if (!f.toLowerCase().endsWith('.exp3.json')) continue;
    const p = join(modelDir, f);
    if (seen.has(p)) continue;
    seen.add(p);
    out.push({ path: p, name: basename(f).replace(/\.exp3\.json$/i, '') });
  }
  return out;
}

const CLEAN_KEYS = ['水印', 'watermark', '版权', '须知', '说明', 'readme', '署名', '公告', 'logo'];
const isCleanKey = (text) => {
  const t = String(text ?? '').toLowerCase();
  return CLEAN_KEYS.some((k) => t.includes(k));
};
const cleanParts = {};
const cleanParams = {};
if (CLEAN && !bongo) {
  for (const p of display.Parts ?? []) {
    if (p?.Id && isCleanKey(p.Name)) cleanParts[p.Id] = 0;
  }
  for (const e of await collectExpressions()) {
    if (!isCleanKey(e.name) && !isCleanKey(basename(e.path))) continue;
    const raw = await readJson(e.path).catch(() => null);
    for (const p of raw?.Parameters ?? []) {
      if (typeof p?.Id === 'string' && Number.isFinite(Number(p.Value))) cleanParams[p.Id] = Number(p.Value);
    }
  }
  for (const f of await readdir(modelDir).catch(() => [])) {
    if (!f.toLowerCase().endsWith('.vtube.json')) continue;
    const vd = await readJson(join(modelDir, f)).catch(() => null);
    for (const hk of vd?.Hotkeys ?? []) {
      if (!isCleanKey(hk?.Name)) continue;
      const file = hk.File ? resolveAsset(hk.File) : null;
      if (!file) continue;
      const raw = await readJson(file).catch(() => null);
      for (const p of raw?.Parameters ?? []) {
        if (typeof p?.Id === 'string' && Number.isFinite(Number(p.Value))) cleanParams[p.Id] = Number(p.Value);
      }
    }
  }
}

const ownsOf = (json) => [...new Set((json.Curves ?? [])
  .filter((c) => c.Target === 'Parameter' && c.Id)
  .map((c) => c.Id))];

function partTargetsOf(json) {
  const out = {};
  for (const c of json.Curves ?? []) {
    if (c.Target !== 'PartOpacity' || !c.Id) continue;
    const nums = (c.Segments ?? []).filter((x) => typeof x === 'number');
    if (nums.length) out[c.Id] = Math.round(nums[nums.length - 1] * 1000) / 1000;
  }
  return out;
}

const physics = physicsPath ? await readJson(physicsPath) : null;
const vtsNames = (await readdir(modelDir)).filter((n) => n.toLowerCase().endsWith('.vtube.json')).sort();
const expectedVts = basename(model3Path).replace(/\.model3\.json$/i, '.vtube.json');
const vtsName = vtsNames.find((n) => n.toLowerCase() === expectedVts.toLowerCase())
  ?? (vtsNames.length === 1 ? vtsNames[0] : null);
let vts = null;
const mappingWarnings = [];
if (vtsName && !bongo) {
  try { vts = await readJson(join(modelDir, vtsName)); }
  catch { mappingWarnings.push('VTS 配置无法解析，使用模型参数与物理关系识别'); }
}
const { roles, unmapped, diagnostics: mappingDiagnostics } = bongo
  ? { roles: {}, unmapped: [], diagnostics: [] }
  : inferRoles(display, physics, vts);

const RECIPES = {
  neutral: {},
  happy: { eyeSmile: 1, browY: 0.35, mouthForm: 0.8, cheek: 0.55 },
  wink: { eyeSmile: 0.7, browY: 0.2, mouthForm: 0.4, cheek: 0.25 },
  love: { eyeSmile: 1, browY: 0.3, mouthForm: 0.6, cheek: 0.95 },
  shy: { eyeSmile: 0.35, browY: 0.45, mouthForm: 0.1, cheek: 1 },
  surprised: { browY: 0.8, browAngle: 1, mouthOpen: 0.45, mouthForm: 0.25, cheek: 0.15 },
  angry: { browY: -0.75, browAngle: -1, mouthForm: -0.6, cheek: 0.3 },
  sad: { browY: 0.5, browAngle: -0.4, mouthForm: -0.7, cheek: 0.2 },
  sleepy: { eyeOpen: 0.45, eyeSmile: 0.15, browY: 0.1, mouthForm: 0.05, cheek: 0.2 },
  thinking: { eyeSmile: 0.1, browY: -0.2, mouthForm: -0.15, cheek: 0.1 },
  smug: { eyeSmile: 0.6, browY: -0.25, mouthForm: 0.35, cheek: 0.3 },
  pout: { browY: 0.3, mouthForm: -0.45, cheek: 0.8 },
  worried: { browY: 0.55, browAngle: -0.5, mouthForm: -0.35, cheek: 0.25 },
  determined: { browY: -0.5, browAngle: 0.6, mouthForm: -0.1, cheek: 0.15 },
  flustered: { eyeSmile: 0.2, browY: 0.7, mouthForm: 0.1, cheek: 1 },
  scared: { browY: 0.75, browAngle: 1, mouthOpen: 0.3, mouthForm: -0.5, cheek: 0.2 },
  excited: { eyeSmile: 1, browY: 0.5, mouthForm: 0.6, cheek: 0.6 },
  cry: { browY: 0.6, browAngle: -0.6, mouthForm: -0.75, cheek: 0.5 },
  confused: { eyeSmile: 0.1, browY: 0.25, browAngle: 0.3, mouthForm: -0.2, cheek: 0.15 },
};

const usable = (recipe) => {
  const keys = Object.keys(recipe).filter((k) => roles[k]);
  return keys.length ? Object.fromEntries(keys.map((k) => [k, recipe[k]])) : null;
};
const expressions = {};
if (!bongo) {
  for (const [name, recipe] of Object.entries(RECIPES)) {
    const r = usable(recipe);
    if (r) expressions[name] = r;
  }
}

const motions = [];
for (const m of await collectMotions()) {
  let json;
  try { json = await readJson(m.path); }
  catch (e) {
    console.warn(`跳过读不出的动作 ${basename(m.path)}：${e.message}`);
    continue;
  }
  const stem = basename(m.path).replace(/\.motion3\.json$/i, '');
  const mid = `m-${slug(stem)}`;
  motions.push({
    id: mid,
    stem,
    name: m.name || stem,
    group: m.group,
    file: `motions/${stem}.js`,
    source: m.path,
    seconds: Math.round(Number(json.Meta?.Duration ?? 0) * 1000) / 1000,
    loop: json.Meta?.Loop ?? m.loop ?? true,
    partOpacity: partTargetsOf(json),
    owns: ownsOf(json),
    raw: json,
  });
}

const rawCollectedExpressions = bongo ? await collectExpressions() : [];
const bongoExpressionEntries = [];
for (const [idx, e] of rawCollectedExpressions.entries()) {
  try {
    const raw = await readJson(e.path);
    const stem = basename(e.path).replace(/\.exp3\.json$/i, '');
    bongoExpressionEntries.push({
      id: `bongo-e-${idx}`,
      optionId: `bongoe${idx}`,
      stem,
      name: e.name || stem,
      source: e.path,
      raw,
    });
  } catch { /* ignore unreadable exp3 */ }
}

const idleMotions = motions.filter((m) => /idle/i.test(String(m.group ?? '')));
const overrides = OVERRIDES_PATH ? await readJson(OVERRIDES_PATH) : {};
const performance = {
  ...(overrides.performance ?? {}),
  tuning: {
    style: 'natural',
    bodyGain: 1.8,
    gain: 1.15,
    accentGain: 0.75,
    ...(overrides.performance?.tuning ?? {}),
  },
};

const rawMetaName = typeof model3.Meta?.Name === 'string' ? model3.Meta.Name.trim() : '';
const title = (bongo?.suggestedTitle && (!rawMetaName || /^cat$/i.test(rawMetaName)))
  ? bongo.suggestedTitle
  : (rawMetaName || bongo?.suggestedTitle || basename(modelDir) || id);
const pickText = (v, fallback) => (typeof v === 'string' && v.trim() ? v.trim() : fallback);
const expressionCount = Object.keys(expressions).length;
const bongoModeText = bongo ? (BONGO_MODE_LABELS[bongo.mode]?.zh ?? '键鼠') : '';
const identity = {
  nameZh: pickText(overrides.identity?.nameZh, title),
  nameEn: pickText(overrides.identity?.nameEn, pickText(overrides.identity?.nameZh, title)),
  aboutZh: pickText(overrides.identity?.aboutZh, bongo
    ? `原生轻量驱动的 BongoCat 桌搭挂件（${bongoModeText}模式）。`
    : `一个正面立绘的 Live2D 形象，支持 ${expressionCount} 种底脸表情。`),
  aboutEn: pickText(overrides.identity?.aboutEn, bongo
    ? `Native lightweight BongoCat desktop widget (${BONGO_MODE_LABELS[bongo.mode]?.en ?? 'Mouse & Keyboard'}).`
    : `A front-facing Live2D figure with ${expressionCount} base expressions.`),
  author: pickText(overrides.identity?.author, ''),
  version: pickText(overrides.identity?.version, '1.0.0'),
  credit: pickText(overrides.identity?.credit, ''),
};

const motionSpeed = Math.min(2, Math.max(0.5, Number(overrides.motion?.speed) || 1));
const rawPlacement = overrides.placement ?? overrides.fit?.placement;
const placement = normalizePlacement(bongo && rawPlacement === undefined ? 'pin' : rawPlacement);
const snapEdges = normalizeSnapEdges(overrides.snapEdges, overrides.windowSnap ?? overrides.fit?.windowSnap, rawPlacement);
const windowSnap = placement !== 'pin' && snapEdges.windowTop;
const snapPose = normalizeSnapPose(overrides.snapPose);
const idleThrottle = normalizeIdleThrottle(overrides.idleThrottle, Boolean(bongo));
const randomBehavior = normalizeRandomBehavior(overrides.randomBehavior);
const groundShadow = normalizeGroundShadow(overrides.groundShadow ?? overrides.fit?.groundShadow);
const shellPhysics = normalizeShellPhysics(overrides.shellPhysics);
const cartoonExtras = normalizeCartoonExtras(overrides.cartoonExtras, false);
const motion = { kind: bongo || overrides.motion?.kind === 'stand' || placement === 'pin' ? 'stand' : 'roam', speed: motionSpeed };
const fit = overrides.fit ?? { mode: 'contain', anchor: 'bottom', padding: [0.04, 0.02], offset: [0, 0], zoom: 1, ...(bongo ? { autoFit: false } : {}) };

const sha = (buf) => createHash('sha1').update(buf).digest('hex');
const hashParts = [`model3:${sha(JSON.stringify(model3))}`, `moc3:${sha(mocBytes)}`];
if (physicsPath) hashParts.push(`physics:${sha(JSON.stringify(physics))}`);
if (vts) hashParts.push(`vts:${sha(JSON.stringify(vts.ParameterSettings ?? []))}`);
if (cdiPath) hashParts.push(`cdi3:${sha(JSON.stringify(display))}`);
if (posePath) hashParts.push(`pose:${sha(JSON.stringify(await readJson(posePath)))}`);
for (const p of textures) hashParts.push(`tex:${basename(p)}:${sha(await readFile(p))}`);
for (const item of bongo?.resourcesFiles ?? []) {
  const payload = item.bytes ?? await readFile(item.source);
  hashParts.push(`bongo:${item.file}:${sha(payload)}`);
}
const sourceHash = sha(hashParts.join('\n'));

const plan = {
  id,
  optionId,
  title,
  identity,
  motion,
  modelDir,
  model3Path,
  mocPath,
  physicsPath,
  posePath,
  cdiPath,
  fit,
  ...(bongo ? { sourceFormat: 'bongocat', bongoMode: bongo.mode } : {}),
  textures: textures.map((p) => basename(p)),
  textureSizes: textures.map((p) => {
    const s = pngSize(p);
    if (!s) return null;
    const longest = Math.max(s.w, s.h);
    const k = MAX_TEX > 0 && longest > MAX_TEX ? MAX_TEX / longest : 1;
    return { w: s.w, h: s.h, outW: Math.max(1, Math.round(s.w * k)), outH: Math.max(1, Math.round(s.h * k)) };
  }).filter(Boolean),
  maxTexture: MAX_TEX,
  params: params.length,
  paramsList: params,
  roles: Object.keys(roles),
  roleTable: roles,
  mappingDiagnostics,
  mappingWarnings,
  unmapped,
  expressions: bongo ? bongoExpressionEntries.map((e) => e.id) : Object.keys(expressions),
  recipes: expressions,
  expressionFiles: [],
  nativeExpressions: {},
  resources: [],
  generatorVersion: GENERATOR_VERSION,
  runtimeVersion: PACK_RUNTIME_VERSION,
  sourceHash,
  idle: 0,
  idleIds: [],
  pose: false,
  motions: bongo ? motions.map((m, idx) => ({ id: `bongo-m-${idx}`, group: m.group, seconds: m.seconds })) : [],
  overrides,
  out: OUT,
};

if (DRY || JSON_OUT) {
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}

if (existsSync(OUT)) {
  const entries = await readdir(OUT);
  if (entries.length && !FORCE) {
    console.error(`输出目录已存在且非空：${OUT}\n换一个 --out，或加 --force 覆盖。`);
    process.exit(1);
  }
}

const sdkTarget = join(OUT, 'sdk');
const core = CORE_PATH && resolve(CORE_PATH);
if (!core) throw Error('缺少 Live2D 运行组件：用 --core 指定已校验的缓存');
const sdkSources = [
  ['live2dcubismcore.min.js', core],
  ['framework.js', join(dirname(core), 'framework.js')],
  ['shaders.js', join(dirname(core), 'shaders.js')],
  ...['LICENSE-live2d-core.txt', 'LICENSE-live2d-components.txt'].map((file) => [file, join(RUNTIME, 'sdk', file)]),
];

// ============================================================================
// 分支 A：BongoCat 原文件直通轻量打包（零 base64 拆分、零 profile.js、无 Pixi easy-live2d 驱动）
// ============================================================================
if (bongo) {
  const modelOutDir = join(OUT, 'model');
  await mkdir(join(modelOutDir, 'textures'), { recursive: true });
  await writeFile(join(modelOutDir, 'model.moc3'), mocBytes);
  if (physicsPath) await writeFile(join(modelOutDir, 'physics.json'), JSON.stringify(physics) + '\n', 'utf8');
  if (posePath) await copyFile(posePath, join(modelOutDir, 'pose.json'));
  if (cdiPath) await writeFile(join(modelOutDir, 'cdi3.json'), JSON.stringify(display) + '\n', 'utf8');

  const textureFiles = [];
  const textureShrink = MAX_TEX > 0 ? { ok: true, max: MAX_TEX, files: [], skipped: [], bytesBefore: 0, bytesAfter: 0 } : null;
  for (const [i, p] of textures.entries()) {
    const name = `texture_${String(i).padStart(2, '0')}${extname(p).toLowerCase() || '.png'}`;
    const target = join(modelOutDir, 'textures', name);
    const size = textureShrink && pngSize(p);
    const bytesFrom = textureShrink ? (await stat(p)).size : 0;
    let bytesAfter = bytesFrom;
    if (size && Math.max(size.w, size.h) > MAX_TEX) {
      const png = shrinkPng(await readFile(p), MAX_TEX);
      await writeFile(target, png);
      const scaled = pngSize(target);
      bytesAfter = png.length;
      textureShrink.files.push({ file: name, from: [size.w, size.h], to: [scaled.w, scaled.h], bytesFrom, bytesAfter });
    } else {
      await copyFile(p, target);
    }
    if (textureShrink) {
      textureShrink.bytesBefore += bytesFrom;
      textureShrink.bytesAfter += bytesAfter;
    }
    textureFiles.push(`textures/${name}`);
  }

  const bongoMotions = [];
  const rewrittenMotions = {};
  if (motions.length) {
    await mkdir(join(modelOutDir, 'motions'), { recursive: true });
    for (const [idx, m] of motions.entries()) {
      const safeStem = slug(m.stem) || `motion-${idx}`;
      const relMotion = `motions/${idx}_${safeStem}.motion3.json`;
      await writeFile(join(modelOutDir, relMotion), JSON.stringify(m.raw) + '\n', 'utf8');
      const g = m.group || 'CAT_motion';
      (rewrittenMotions[g] ??= []).push({ File: relMotion });
      const isIdle = /^idle$/i.test(String(m.group || ''));
      bongoMotions.push({
        id: `bongo-m-${idx}`,
        group: g,
        index: idx,
        name: m.name || m.stem,
        labelZh: m.name || m.stem,
        labelEn: m.stem,
        file: `model/${relMotion}`,
        seconds: Math.max(0.2, m.seconds || 1.2),
        loop: Boolean(m.loop),
        expose: !isIdle,
      });
    }
  }

  const bongoExpressions = [];
  const rewrittenExpressions = [];
  if (bongoExpressionEntries.length) {
    await mkdir(join(modelOutDir, 'expressions'), { recursive: true });
    for (const [idx, e] of bongoExpressionEntries.entries()) {
      const safeStem = slug(e.stem) || `exp-${idx}`;
      const relExp = `expressions/${idx}_${safeStem}.exp3.json`;
      await writeFile(join(modelOutDir, relExp), JSON.stringify(e.raw) + '\n', 'utf8');
      rewrittenExpressions.push({ Name: e.name, File: relExp });
      bongoExpressions.push({
        id: e.id,
        optionId: e.optionId,
        index: idx,
        name: e.name,
        labelZh: e.name,
        labelEn: e.stem,
        file: `model/${relExp}`,
        seconds: 1.5,
        expose: true,
        wardrobe: false,
      });
    }
  }

  const cleanModel3 = {
    Version: model3.Version ?? 3,
    FileReferences: {
      Moc: 'model.moc3',
      Textures: textureFiles,
      ...(physicsPath ? { Physics: 'physics.json' } : {}),
      ...(posePath ? { Pose: 'pose.json' } : {}),
      ...(cdiPath ? { DisplayInfo: 'cdi3.json' } : {}),
      ...(Object.keys(rewrittenMotions).length ? { Motions: rewrittenMotions } : {}),
      ...(rewrittenExpressions.length ? { Expressions: rewrittenExpressions } : {}),
    },
    ...(Array.isArray(model3.Groups) ? { Groups: model3.Groups } : {}),
    ...(Array.isArray(model3.HitAreas) ? { HitAreas: model3.HitAreas } : {}),
  };
  await writeFile(join(modelOutDir, 'model.model3.json'), JSON.stringify(cleanModel3, null, 2) + '\n', 'utf8');

  for (const item of bongo.resourcesFiles) {
    const dest = join(OUT, item.file);
    await mkdir(dirname(dest), { recursive: true });
    if (item.bytes) await writeFile(dest, item.bytes);
    else await copyFile(item.source, dest);
  }

  // Fast cover directly from resources/cover.png (no headless Chrome needed!)
  let hasNativeCover = false;
  let thumb = `model/${textureFiles[0]}`;
  let optThumb = thumb;
  const coverResPath = bongo.directResources.cover?.file ? join(OUT, bongo.directResources.cover.file) : '';
  if (coverResPath && existsSync(coverResPath)) {
    const rawCover = await readFile(coverResPath);
    if (pngSize(coverResPath)) {
      await mkdir(join(OUT, 'thumb'), { recursive: true });
      await writeFile(join(OUT, 'thumb', 'cover.png'), shrinkPng(rawCover, 512));
      await writeFile(join(OUT, 'thumb', 'opt-model.png'), shrinkPng(rawCover, 128));
      thumb = 'thumb/cover.png';
      optThumb = 'thumb/opt-model.png';
      hasNativeCover = true;
    }
  }

  const bongoSettings = normalizeBongoSettings({
    placement,
    snapEdges,
    snapPose,
    idleThrottle,
    randomBehavior,
    ...(overrides.bongoSettings ?? {}),
  });
  const bongoActions = {
    motions: bongoMotions,
    expressions: bongoExpressions,
  };
  const bongoJson = {
    version: 1,
    mode: bongo.mode,
    isMver: Boolean(bongo.isMver),
    modelPath: 'model/model.model3.json',
    resources: bongo.directResources,
    settings: bongoSettings,
    actions: bongoActions,
  };
  await writeFile(join(OUT, 'bongo.json'), JSON.stringify(bongoJson, null, 2) + '\n', 'utf8');

  await copyFile(join(RUNTIME, 'figure-bongo.js'), join(OUT, 'figure.js'));
  if (existsSync(join(RUNTIME, 'figure-voice.json'))) {
    await copyFile(join(RUNTIME, 'figure-voice.json'), join(OUT, 'figure-voice.json'));
  }
  for (const file of packBackends('bongocat')) {
    if (existsSync(join(RUNTIME, 'backends', file))) await copyPackBackend(RUNTIME, OUT, file);
  }
  await writePackEasyLive2d(RUNTIME, OUT);

  await mkdir(sdkTarget, { recursive: true });
  for (const [file, source] of sdkSources) {
    if (!existsSync(source)) throw Error(`缺少 Live2D 运行组件：${file}，请检查本机缓存或重新获取`);
    await copyFile(source, join(sdkTarget, file));
  }
  const licensePath = resolve(RUNTIME, '..', 'LICENSE');
  if (existsSync(licensePath)) await copyFile(licensePath, join(OUT, 'LICENSE'));
  await writeFile(join(OUT, 'LICENSES.txt'), PACK_LICENSES_TEXT, 'utf8');

  const initialAxes = [{
    id: 'model',
    name: { zh: '模型', en: 'Model' },
    options: [{ id: optionId, name: { zh: identity.nameZh, en: identity.nameEn }, thumb: optThumb }],
  }];
  const { vocab, axes } = buildBongoManifestCapabilities(bongoActions, initialAxes);
  const enableWinTop = bongoSettings.snapEdges.windowTop;
  const figureJson = {
    manifest: 2,
    api: 2,
    id,
    version: identity.version,
    name: { zh: identity.nameZh, en: identity.nameEn },
    about: { zh: identity.aboutZh, en: identity.aboutEn },
    ...(identity.author ? { author: identity.author } : {}),
    ...(identity.credit ? { credits: [{ role: '形象', name: identity.credit }] } : {}),
    license: '仅供个人测试，请遵守模型自身的授权',
    entry: 'figure.js',
    export: 'createFigureBody',
    thumb,
    axes,
    presets: [],
    vocab,
    sounds: {},
    can: { walk: false },
    ...(enableWinTop ? {
      needs: ['windows'],
      moves: [{
        id: 'window-top',
        name: { zh: '跳上窗口顶沿', en: 'Climb onto window top' },
        about: { zh: '停靠到当前屏幕上最近的可见窗口上边缘。', en: 'Dock onto the nearest visible window top edge.' },
      }],
    } : {}),
  };
  await writePackThemes(OUT, figureJson, overrides.themePalettes);
  await writeFile(join(OUT, 'figure.json'), JSON.stringify(figureJson, null, 2) + '\n', 'utf8');
  await writeFile(join(OUT, 'build.json'), JSON.stringify({
    tool: 'cortico-live2d-pack',
    generatorVersion: GENERATOR_VERSION,
    runtimeVersion: PACK_RUNTIME_VERSION,
    sourceHash,
    at: new Date().toISOString(),
    maxTexture: MAX_TEX,
    ...(textureShrink ? { textureShrink } : {}),
    model: {
      id,
      title,
      params: params.length,
      roles: 0,
      expressions: bongoExpressions.length,
      motions: bongoMotions.length,
      textures: textureFiles.length,
    },
    mappingDiagnostics: [],
    mappingWarnings: [],
    resourceRoles: {},
    unmapped: [],
    renderPolicy: 'native-bongo',
    sourceFormat: 'bongocat',
    bongoMode: bongo.mode,
    hasNativeCover,
  }, null, 2) + '\n', 'utf8');

  console.log(`BongoCat 模型 ${title} (${bongo.mode}) → ${OUT}`);
  console.log(`  参数 ${params.length}  贴图 ${textureFiles.length}  动作 ${bongoMotions.length}  表情 ${bongoExpressions.length}  自带封面 ${hasNativeCover ? '✓' : '—'}`);
  process.exit(0);
}

// ============================================================================
// 分支 B：人形 Live2D 打包流水线
// ============================================================================
const mapped = new Set(Object.values(roles).flatMap((r) => r.targets));
const interesting = params
  .filter((p) => !mapped.has(p) && !/^Param_Angle_Rotation_/.test(p) && /Eye|Brow|Mouth|Arm|Hand|Step|Leg|Cheek/i.test(p))
  .slice(0, 24);

if (!SIMPLE) await mkdir(join(OUT, 'models', id, 'motions'), { recursive: true });
await mkdir(join(OUT, 'models', id, 'textures'), { recursive: true });
const desktopAssets = {};
const modelRoot = DESKTOP_SOURCE ? realpathSync(modelDir) : modelDir;
const modelReference = (name, file) => { desktopAssets[`models/${id}/${name}`] = ['model', relative(modelRoot, realpathSync(file))]; };

if (DESKTOP_SOURCE) modelReference('model.moc3', mocPath);
else await writeFile(join(OUT, 'models', id, 'model.moc3'), mocBytes);

await writeFile(join(OUT, 'models', id, 'model3.js'), `export default ${JSON.stringify(model3)};\n`, 'utf8');
if (physicsPath) {
  await writeFile(join(OUT, 'models', id, 'physics.js'), `export default ${JSON.stringify(physics)};\n`, 'utf8');
}
if (cdiPath) {
  await writeFile(join(OUT, 'models', id, 'cdi3.js'), `export default ${JSON.stringify(display)};\n`, 'utf8');
}

const textureFiles = [];
const textureShrink = !DESKTOP_SOURCE && MAX_TEX > 0 ? { ok: true, max: MAX_TEX, files: [], skipped: [], bytesBefore: 0, bytesAfter: 0 } : null;
for (const [i, p] of textures.entries()) {
  const name = `texture_${String(i).padStart(2, '0')}${extname(p).toLowerCase() || '.png'}`;
  const target = join(OUT, 'models', id, 'textures', name);
  const size = textureShrink && pngSize(p);
  const bytesFrom = textureShrink ? (await stat(p)).size : 0;
  let bytesAfter = bytesFrom;
  if (size && Math.max(size.w, size.h) > MAX_TEX) {
    try {
      const png = shrinkPng(await readFile(p), MAX_TEX);
      await writeFile(target, png);
      const scaled = pngSize(target);
      bytesAfter = png.length;
      textureShrink.files.push({ file: name, from: [size.w, size.h], to: [scaled.w, scaled.h], bytesFrom, bytesAfter });
    } catch (error) {
      throw Error(`无法将贴图 ${basename(p)} 缩到 ${MAX_TEX}px：${error.message}`, { cause: error });
    }
  } else {
    if (DESKTOP_SOURCE) {
      if (!/^\.(png|jpe?g|webp)$/i.test(extname(p))) throw Error(`桌宠不支持贴图格式：${basename(p)}`);
      modelReference(`textures/${name}`, p);
    } else await copyFile(p, target);
    if (textureShrink && !size) textureShrink.skipped.push({ file: name, why: '不是 PNG，运行时缩放' });
  }
  if (textureShrink) {
    textureShrink.bytesBefore += bytesFrom;
    textureShrink.bytesAfter += bytesAfter;
  }
  textureFiles.push(`textures/${name}`);
}
if (textureShrink?.files.length) {
  console.log(`  贴图降采样：${textureShrink.files.length} 张 → 最长边 ${MAX_TEX}（${fmtMB(textureShrink.bytesBefore)} → ${fmtMB(textureShrink.bytesAfter)}）`);
}

function guessBaseParts(list) {
  const tally = {};
  for (const m of list) {
    for (const [part, v] of Object.entries(m.partOpacity ?? {})) {
      tally[part] ??= { 0: 0, 1: 0 };
      tally[part][v >= 0.5 ? 1 : 0] += 1;
    }
  }
  const out = {};
  for (const [part, t] of Object.entries(tally)) out[part] = t[1] >= t[0] ? 1 : 0;
  return out;
}

const todo = [...mappingWarnings];
for (const d of mappingDiagnostics) if (d.kind === 'physics-output') todo.push(`${d.role}: ${d.target} 由物理计算控制，保留原映射，未猜测独立入口`);
for (const d of mappingDiagnostics) if (d.kind === 'unverified-control') todo.push(`${d.role}: ${d.targets.join(', ')} 未确认连续语义，自动省略，保留其他通用表情通道`);
if (unmapped.length) todo.push(`没映射上的 role：${unmapped.join(', ')}`);
if (interesting.length) todo.push(`值得看一眼的参数：${interesting.join(', ')}`);
if (!physicsPath) todo.push('这个模型没有 physics（物理通道会自动跳过）');
todo.push('extent 由运行时自动测量（贴图就绪后读 alpha 包围盒）');

const hasAnySnapEdge = snapEdges.windowTop || snapEdges.screenSides;
const profileJs = `/**
 * ${id} 的模型数据（tools/convert.mjs 生成的草稿）。
 */
export default {
  fit: ${JSON.stringify(fit)},
  motion: ${JSON.stringify(motion)},
${placement !== 'floor' ? `  placement: ${JSON.stringify(placement)},\n` : ''}${windowSnap ? `  windowSnap: true,\n` : ''}${hasAnySnapEdge ? `  snapEdges: ${JSON.stringify(snapEdges)},\n` : ''}${snapPose ? `  snapPose: ${JSON.stringify(snapPose)},\n` : ''}${idleThrottle ? `  idleThrottle: true,\n` : ''}${randomBehavior.mode !== 'off' ? `  randomBehavior: ${JSON.stringify(randomBehavior)},\n` : ''}${!groundShadow ? `  groundShadow: false,\n` : ''}${!shellPhysics ? `  shellPhysics: false,\n` : ''}${cartoonExtras ? `  cartoonExtras: true,\n` : ''}  render: ${JSON.stringify(overrides.render ?? { mode: 'original', textureLimit: MAX_TEX, canvasLimit: 0, strict: true })},
${overrides.extent ? `  extent: ${JSON.stringify(overrides.extent)},\n` : ''}${overrides.anchors ? `  anchors: ${JSON.stringify(overrides.anchors)},\n` : ''}  parts: { base: ${JSON.stringify(guessBaseParts(motions))} },
${Object.keys(cleanParts).length || Object.keys(cleanParams).length
    ? `  clean: { parts: ${JSON.stringify(cleanParts)}, params: ${JSON.stringify(cleanParams)} },\n`
    : ''}  roles: {
${Object.entries(roles).map(([n, r]) => `    ${n}: ${JSON.stringify(r)},`).join('\n')}
  },
  expression: {
${Object.entries(expressions).map(([n, r]) => `    ${n}: ${JSON.stringify(r)},`).join('\n')}
  },
  performance: ${JSON.stringify(performance, null, 2)},
${[1, 2].includes(overrides.native?.version) ? `  native: ${JSON.stringify(overrides.native)},` : ''}
};
`;
await writeFile(join(OUT, 'models', id, 'profile.js'), profileJs, 'utf8');

const registry = {
  [optionId]: {
    id,
    model: 'model3.js',
    moc: 'model.moc3',
    ...(physicsPath ? { physics: 'physics.js' } : {}),
    textures: textureFiles,
    motions: [],
  },
};
await writeFile(join(OUT, 'models', 'index.js'),
  `// 由 tools/convert.mjs 生成；换模型只改这里和 models/<id>/profile.js\nexport const models = ${JSON.stringify(registry, null, 2)};\n`,
  'utf8');

for (const rel of ['figure.js', 'figure-voice.json']) {
  const src = join(RUNTIME, rel);
  if (!existsSync(src)) continue;
  await mkdir(dirname(join(OUT, rel)), { recursive: true });
  await copyFile(src, join(OUT, rel));
}
for (const file of packBackends('live2d')) {
  if (!existsSync(join(RUNTIME, 'backends', file))) continue;
  await copyPackBackend(RUNTIME, OUT, file);
}

await mkdir(sdkTarget, { recursive: true });
for (const [file, source] of sdkSources) {
  if (!existsSync(source)) throw Error(`缺少 Live2D 运行组件：${file}，请检查本机缓存或重新获取`);
  if (DESKTOP_SOURCE && file.endsWith('.js')) desktopAssets['sdk/' + file] = ['sdk', file];
  else await copyFile(source, join(sdkTarget, file));
}
if (DESKTOP_SOURCE) {
  await writeFile(join(OUT, '.desktop-source.json'), JSON.stringify({
    model: modelRoot, sdk: realpathSync(dirname(core)), assets: desktopAssets,
  }));
}
const vendorDir = join(RUNTIME, 'vendor', 'soullink');
if (existsSync(vendorDir)) {
  await writePackSoulLink(RUNTIME, OUT);
}

const licensePath = resolve(RUNTIME, '..', 'LICENSE');
if (existsSync(licensePath)) await copyFile(licensePath, join(OUT, 'LICENSE'));
await writeFile(join(OUT, 'LICENSES.txt'), PACK_LICENSES_TEXT, 'utf8');

const LABELS = {
  neutral: ['平静', 'Neutral'], happy: ['开心', 'Happy'], wink: ['眨眼', 'Wink'],
  love: ['喜欢', 'Love'], shy: ['害羞', 'Shy'], surprised: ['惊讶', 'Surprised'],
  angry: ['生气', 'Angry'], sad: ['难过', 'Sad'], sleepy: ['困倦', 'Sleepy'],
  thinking: ['思考', 'Thinking'], smug: ['得意', 'Smug'], pout: ['嘟嘴', 'Pout'],
  worried: ['担心', 'Worried'], determined: ['坚定', 'Determined'],
  flustered: ['慌张', 'Flustered'], scared: ['害怕', 'Scared'],
  excited: ['兴奋', 'Excited'], cry: ['哭', 'Cry'], confused: ['困惑', 'Confused'],
};
const vocabExpressions = Object.keys(expressions).map((n, i) => {
  const [zh, en] = LABELS[n] ?? [`表情${i + 1}`, `Expression${i + 1}`];
  return {
    id: n, kind: 'expression', names: { zh: [zh], en: [en] },
    about: { zh: `${zh}的表情`, en: `${en} expression` }, seconds: 0.9,
  };
});

const thumb = `models/${id}/${textureFiles[0]}`;
const figureJson = {
  manifest: 2,
  api: 2,
  id,
  version: identity.version,
  name: { zh: identity.nameZh, en: identity.nameEn },
  about: { zh: identity.aboutZh, en: identity.aboutEn },
  ...(identity.author ? { author: identity.author } : {}),
  ...(identity.credit ? { credits: [{ role: '形象', name: identity.credit }] } : {}),
  license: '仅供个人测试，请遵守模型自身的授权',
  entry: 'figure.js',
  export: 'createFigureBody',
  thumb,
  axes: [{ id: 'model', name: { zh: '模型', en: 'Model' }, options: [{ id: optionId, name: { zh: identity.nameZh, en: identity.nameEn }, thumb }] }],
  presets: [],
  vocab: [...vocabExpressions],
  sounds: {},
  can: { walk: motion.kind === 'roam' },
  ...(windowSnap ? {
    needs: ['windows'],
    moves: [{
      id: 'window-top',
      name: { zh: '跳上窗口顶沿', en: 'Climb onto window top' },
      about: { zh: '跳到当前屏幕上最近的可见窗口上边缘停靠。', en: 'Jump onto the nearest visible window top edge.' },
    }],
  } : {}),
};
const explicitTouchParts = normalizeTouchParts(overrides.touchParts ?? overrides.native?.touchParts);
const reportedParts = explicitTouchParts
  .filter((p) => p.reportToCoo && (p.nameZh || p.nameEn))
  .map((p) => ({ id: p.id, name: { zh: p.nameZh || p.nameEn, en: p.nameEn || p.nameZh } }));
if (reportedParts.length) figureJson.parts = reportedParts;
await writePackControlAxes(OUT, figureJson, overrides.controlAxes);
await writePackThemes(OUT, figureJson, overrides.themePalettes);
await writePackEffects(RUNTIME, OUT, figureJson, overrides.emotionEffects ?? overrides.emotionEffect, overrides.emotionEffectSize);
appendNativeVocab(figureJson.vocab, overrides.native?.bindings ?? [], overrides.native?.resources ?? []);
await writeFile(join(OUT, 'figure.json'), JSON.stringify(figureJson, null, 2) + '\n', 'utf8');
await writeFile(join(OUT, 'build.json'), JSON.stringify({
  tool: 'cortico-live2d-pack',
  generatorVersion: GENERATOR_VERSION,
  runtimeVersion: PACK_RUNTIME_VERSION,
  sourceHash,
  at: new Date().toISOString(),
  maxTexture: MAX_TEX,
  ...(textureShrink ? { textureShrink } : {}),
  model: { id, title, params: params.length, roles: Object.keys(roles).length, expressions: Object.keys(expressions).length, textures: textureFiles.length },
  mappingDiagnostics,
  mappingWarnings,
  resourceRoles: {},
  unmapped,
  renderPolicy: 'adaptive',
  sourceFormat: 'live2d',
}, null, 2) + '\n', 'utf8');

console.log(`模型 ${basename(modelDir)} → ${OUT}`);
console.log(`  参数 ${params.length}  role 命中 ${Object.keys(roles).length}/${ROLE_RULES.length}  贴图 ${textureFiles.length}  动作 ${motions.length}`);
if (todo.length) console.log('  适配说明:\n' + todo.map((t) => '    - ' + t).join('\n'));
console.log(`  vocab: 表情 ${vocabExpressions.length}`);
