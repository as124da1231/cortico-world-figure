import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { panelTimers } from './panel-timers.mjs';
import { PNG } from 'pngjs';

import { createManagedFigureBody } from '../workbench/pack/backends/figure-body.js';
import * as clickMod from '../workbench/pack/backends/click-reaction.js';
import * as figBodyMod from '../workbench/pack/backends/figure-body.js';
import {
  bongoKeyOverlayLayout,
  calibrateBongoAxisSigns,
  computeBongoMouseParams,
  normalizeBongoSettings,
  stepCursorSmooth,
} from '../workbench/pack/backends/bongo-config.js';
import { PACK_RUNTIME_VERSION } from '../workbench/tools/pack-runtime.mjs';
import { buildPack, editPack, installPack, packDetail, refreshInstalledFigurePacks, scanInstalledFigurePacks } from '../src/pipeline.ts';
import * as bongoManagerMod from '../src/bongo-manager.ts';
import { bongoDetail, saveBongoPack } from '../src/bongo-manager.ts';
import { writeNativePack } from '../src/manual.ts';
import { inspectNative } from '../workbench/tools/native-catalog.mjs';
import { packId } from '../src/paths.ts';
import { readPackManifest } from '../src/pack-manifest.ts';
import { checkPackRuntime } from '../src/pack-runtime-check.ts';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'figure-441-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function solidPng(w, h, r, g, b, a = 255) {
  const data = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return PNG.sync.write({ width: w, height: h, data });
}

async function createFakeSdk(sdkDir) {
  await mkdir(sdkDir, { recursive: true });
  await writeFile(join(sdkDir, 'live2dcubismcore.min.js'), 'globalThis.Live2DCubismCore = {};\n');
  await writeFile(
    join(sdkDir, 'framework.js'),
    'export const CubismFramework = {}; export class CubismMatrix44 {} export class CubismModelSettingJson {} export class CubismShaderManager_WebGL {} export class CubismUserModel {}\n',
  );
  await writeFile(join(sdkDir, 'shaders.js'), 'export const SHADERS = {};\n');
}

function fakeMoc() {
  const moc = Buffer.alloc(256);
  moc.write('MOC3', 0, 'ascii');
  moc.writeUInt8(4, 4);
  moc.writeUInt8(1, 5);
  return moc;
}

test('v4.4.1 version sync, describe.json stability, unrequested feature purge & WebGL preserveDrawingBuffer', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const describe = JSON.parse(await readFile(new URL('../describe.json', import.meta.url), 'utf8'));
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.equal(PACK_RUNTIME_VERSION, pkg.version);
  assert.equal(describe.tools.length, 9, 'Bot tool count in describe.json must remain strictly 9');
  assert.equal(describe.events.length, 2, 'Event count in describe.json must remain strictly 2');

  assert.equal('setClickReaction' in clickMod, false);
  assert.equal('detectBandPart' in clickMod, false);
  assert.equal('createFigureBodyWithKit' in figBodyMod, false);
  assert.equal('exportPackZip' in bongoManagerMod, false, 'unrequested exportPackZip must be completely absent');
  assert.equal('listInstalledPacks' in bongoManagerMod, false, 'unrequested listInstalledPacks must be absent');
  assert.equal('copyInstalledPackToBuilds' in bongoManagerMod, false, 'unrequested copyInstalledPackToBuilds must be absent');
  assert.equal('replacePackCover' in bongoManagerMod, false, 'unrequested replacePackCover must be absent');
  assert.throws(() => packId('kitten'), /kitten/);

  const figureEntry = await readFile(new URL('../workbench/pack/figure.js', import.meta.url), 'utf8');
  assert.doesNotMatch(figureEntry, /opts\.kit/);
  const live2dSrc = await readFile(new URL('../workbench/pack/backends/live2d.js', import.meta.url), 'utf8');
  assert.doesNotMatch(live2dSrc, /\bkit\.FACES\b/);
  assert.match(live2dSrc, /import \{FACES, KIT_EXPRESSIONS\} from '\.\/pet-body\.js'/);
  assert.match(live2dSrc, /preserveDrawingBuffer:\s*true/, 'humanoid WebGL must preserve drawing buffer across screenshots & idle throttle');
  const easyCoreSrc = await readFile(new URL('../workbench/pack/vendor/easy-live2d/core.js', import.meta.url), 'utf8');
  assert.match(easyCoreSrc, /preserveDrawingBuffer:\s*true/, 'BongoCat WebGL must preserve drawing buffer across screenshots & idle throttle');
});

test('BongoCat native runtime math: screen-space same-direction tracking, mirror auto-compensation, X/Y flips, ignorePointer & mesh sign calibration', () => {
  const bounds = { W: 1000, H: 500 };
  const pBounds = new Map([
    ['ParamMouseX', { index: 0, min: -30, max: 30, def: 0 }],
    ['ParamMouseY', { index: 1, min: -30, max: 30, def: 0 }],
    ['ParamAngleX', { index: 2, min: -30, max: 30, def: 0 }],
    ['ParamAngleY', { index: 3, min: -30, max: 30, def: 0 }],
    ['ParamAngleZ', { index: 4, min: -30, max: 30, def: 0 }],
    ['ParamEyeBallX', { index: 5, min: -1, max: 1, def: 0 }],
    ['ParamEyeBallY', { index: 6, min: -1, max: 1, def: 0 }],
  ]);

  // 1) Default same-direction screen tracking: top-right (1000, 0) -> ParamMouseX=+30 (right), ParamMouseY=+30 (up), EyeBallX=+1
  const tr = computeBongoMouseParams({ x: 1000, y: 0 }, bounds, pBounds);
  assert.equal(tr.ParamMouseX, 30);
  assert.equal(tr.ParamMouseY, 30);
  assert.equal(tr.ParamEyeBallX, 1);
  assert.equal(tr.ParamEyeBallY, 1);
  assert.equal(tr.ParamAngleZ, -30);

  // 2) Visual scene mirror (`mirror: true`, scaleX(-1)) auto-compensates canvas X so screen-right still moves visually right
  const trSceneMirrored = computeBongoMouseParams({ x: 1000, y: 0 }, bounds, pBounds, { mirror: true });
  assert.equal(trSceneMirrored.ParamMouseX, -30, 'canvas X flips so CSS scaleX(-1) still moves paw right on screen');
  assert.equal(trSceneMirrored.ParamMouseY, 30);
  assert.equal(trSceneMirrored.ParamAngleZ, 30);

  // 3) Face-to-face mode (`mouseMirrorX: true`) + vertical flip (`mouseMirrorY: true`) + `ignorePointer: true`
  const trFaceToFace = computeBongoMouseParams({ x: 1000, y: 0 }, bounds, pBounds, { mouseMirrorX: true, mouseMirrorY: true });
  assert.equal(trFaceToFace.ParamMouseX, -30);
  assert.equal(trFaceToFace.ParamMouseY, -30);
  assert.equal(computeBongoMouseParams({ x: 500, y: 250 }, bounds, pBounds, { ignorePointer: true }), null);

  // Legacy mouseMirror migrates cleanly to mouseMirrorX
  assert.equal(normalizeBongoSettings({ mouseMirror: true }).mouseMirrorX, true);

  // 4) Load-time mesh vertex displacement sign calibration (`calibrateBongoAxisSigns`) on a reverse-rigged model
  const paramValues = new Float32Array(7);
  const reverseRigModel = {
    restoreBaseState() { paramValues.fill(0); },
    coreModel: {
      getDrawableCount: () => 2,
      getRenderOrders: () => new Int32Array([0, 10]),
      getDrawableOpacity: () => 1,
      getDrawableDynamicFlagIsVisible: () => true,
      getDrawableVertexCount: () => 4,
      setParameterValueByIndex(idx, val) { paramValues[idx] = val; },
      update() {},
      getDrawableVertices(dIdx) {
        if (dIdx === 0) return new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]);
        // Front paw/mouse mesh rigged with inverted X (+30 moves left) and inverted Y (+30 moves down, like #1020)
        const dx = -(paramValues[0] / 30) * 0.4 + (paramValues[5]) * 0.1;
        const dy = -(paramValues[1] / 30) * 0.3 + (paramValues[6]) * 0.1;
        return new Float32Array([-0.1 + dx, -0.1 + dy, 0.1 + dx, -0.1 + dy, 0.1 + dx, 0.1 + dy, -0.1 + dx, 0.1 + dy]);
      },
    },
  };
  const signs = calibrateBongoAxisSigns(reverseRigModel, pBounds);
  assert.equal(signs.ParamMouseX, -1, 'inverted ParamMouseX deformer must calibrate to -1');
  assert.equal(signs.ParamMouseY, -1, 'inverted ParamMouseY deformer must calibrate to -1');
  assert.equal(signs.ParamEyeBallX, 1, 'standard ParamEyeBallX in same model stays +1');
  assert.equal(signs.ParamEyeBallY, 1, 'standard ParamEyeBallY in same model stays +1');

  const calibratedRightTop = computeBongoMouseParams({ x: 1000, y: 0 }, bounds, pBounds, { axisSigns: signs });
  assert.equal(calibratedRightTop.ParamMouseX, -30, 'sets -30 on inverted ParamMouseX so paw moves right on screen');
  assert.equal(calibratedRightTop.ParamEyeBallX, 1, 'sets +1 on standard ParamEyeBallX so eyes also move right on screen');
  assert.equal(calibratedRightTop.ParamMouseY, -30, 'sets -30 on inverted ParamMouseY so paw moves up on screen');

  // 5) 0.75 smoothing & narrow legacy key overlay offset
  const s1 = stepCursorSmooth({ x: 0, y: 0 }, { x: 100, y: 0 }, 1 / 60);
  assert(Math.abs(s1.x - 25) < 1e-6);
  const sSnap = stepCursorSmooth({ x: 99.7, y: 0 }, { x: 100, y: 0 }, 1 / 60);
  assert.equal(sSnap.x, 100);
  const narrow = bongoKeyOverlayLayout({ w: 200, h: 400 });
  assert.equal(narrow.leftPct, 25);
  assert.equal(narrow.widthPct, 50);
});

test('BongoCat direct pipeline & Bongo-Cat-Mver auto-conversion: raw files, zero humanoid bloat, fast native cover & Bongo manager save', async (t) => {
  const scratch = await tempDir(t);
  const sdkDir = join(scratch, 'sdk');
  await createFakeSdk(sdkDir);

  const mverRoot = join(scratch, 'ClassicMverCat');
  const kbModeDir = join(mverRoot, 'keyboard');
  const catModelDir = join(kbModeDir, 'cat_model');
  await mkdir(join(catModelDir, 'textures'), { recursive: true });
  await mkdir(join(catModelDir, 'motions'), { recursive: true });
  await mkdir(join(catModelDir, 'expressions'), { recursive: true });
  await mkdir(join(kbModeDir, 'lefthand'), { recursive: true });
  await mkdir(join(kbModeDir, 'righthand'), { recursive: true });
  await mkdir(join(kbModeDir, 'keyboard'), { recursive: true });

  await writeFile(join(mverRoot, 'config.json'), `{
    // Mver config with comment and trailing comma
    "keyboard": {
      "lefthand": [[65], [18]],
      "righthand": [[13], [38]],
    },
  }`);
  await writeFile(join(kbModeDir, 'bg.png'), solidPng(612, 354, 240, 240, 245));
  await writeFile(join(kbModeDir, 'cat.png'), solidPng(300, 300, 255, 200, 150));
  await writeFile(join(kbModeDir, 'lefthand', '0.png'), solidPng(612, 354, 255, 0, 0, 128));
  await writeFile(join(kbModeDir, 'lefthand', '1.png'), solidPng(612, 354, 0, 255, 0, 128));
  await writeFile(join(kbModeDir, 'righthand', '0.png'), solidPng(612, 354, 0, 0, 255, 128));
  await writeFile(join(kbModeDir, 'righthand', '1.png'), solidPng(612, 354, 255, 255, 0, 128));
  for (let i = 0; i < 4; i++) {
    await writeFile(join(kbModeDir, 'keyboard', `${i}.png`), solidPng(612, 354, 80, 80, 80, 200));
  }

  await writeFile(join(catModelDir, 'cat.moc3'), fakeMoc());
  await writeFile(join(catModelDir, 'textures', 'tex0.png'), solidPng(64, 64, 255, 255, 255));
  await writeFile(join(catModelDir, 'motions', 'wave.motion3.json'), JSON.stringify({
    Version: 3,
    Meta: { Duration: 1.4, Loop: true },
    Curves: [{ Target: 'Parameter', Id: 'CatParamLeftHandDown', Segments: [0, 0, 0, 1.4, 1] }],
  }));
  await writeFile(join(catModelDir, 'expressions', 'star.exp3.json'), JSON.stringify({
    Type: 'Live2D Expression',
    Parameters: [{ Id: 'ParamEyeLSmile', Value: 1, Blend: 'Add' }],
  }));
  await writeFile(join(catModelDir, 'cat.model3.json'), JSON.stringify({
    Version: 3,
    FileReferences: {
      Moc: 'cat.moc3',
      Textures: ['textures/tex0.png'],
      Motions: { CAT_motion: [{ File: 'motions/wave.motion3.json' }] },
      Expressions: [{ Name: '星星眼', File: 'expressions/star.exp3.json' }],
    },
  }));

  const packOut = await buildPack(join(process.cwd(), 'workbench'), catModelDir, scratch, {
    corePath: join(sdkDir, 'live2dcubismcore.min.js'),
  });

  assert.equal(existsSync(join(packOut, 'bongo.json')), true);
  assert.equal(existsSync(join(packOut, 'model', 'model.model3.json')), true);
  assert.equal(existsSync(join(packOut, 'vendor', 'easy-live2d', 'core.js')), true);
  assert.equal(existsSync(join(packOut, 'vendor', 'easy-live2d', 'LICENSE')), true);
  assert.equal(existsSync(join(packOut, 'backends', 'bongo-runtime.js')), true);
  assert.equal(existsSync(join(packOut, 'thumb', 'cover.png')), true);
  assert.equal(existsSync(join(packOut, 'models')), false);
  assert.equal(existsSync(join(packOut, 'backends', 'pet-body.js')), false);
  assert.equal(existsSync(join(packOut, 'vendor', 'soullink')), false);

  assert.equal(existsSync(join(packOut, 'resources', 'left-keys', 'KeyA.png')), true);
  assert.equal(existsSync(join(packOut, 'resources', 'left-keys', 'AltLeft.png')), true);
  assert.equal(existsSync(join(packOut, 'resources', 'right-keys', 'Enter.png')), true);
  assert.equal(existsSync(join(packOut, 'resources', 'right-keys', 'ArrowUp.png')), true);

  const manifest = await readPackManifest(packOut);
  await checkPackRuntime(packOut, manifest.entry, manifest.export);
  assert.equal(manifest.can.walk, false);
  assert.equal(manifest.vocab.length, 2);

  const detail = await bongoDetail(packOut);
  assert.equal(detail.mode, 'keyboard');
  assert.equal(detail.isMver, true);
  assert.equal(detail.keyCounts.left, 2);
  assert.equal(detail.keyCounts.right, 2);

  const saved = await saveBongoPack(packOut, {
    nameZh: '像素键盘猫',
    settings: {
      mirror: true,
      mouseMirrorX: true,
      mouseMirrorY: false,
      ignorePointer: false,
      snapEdges: { windowTop: false, screenSides: true },
      snapPose: 'bongo-e-0',
      randomBehavior: { mode: 'expressions', intervalSec: 20 },
      clickPool: ['bongo-m-0'],
    },
    actions: {
      expressions: [{ id: 'bongo-e-0', labelZh: '闪亮眼', expose: true, wardrobe: true }],
      motions: [{ id: 'bongo-m-0', labelZh: '招小爪', expose: true }],
    },
  });
  assert.equal(saved.settings.mirror, true);
  assert.equal(saved.settings.mouseMirrorX, true);
  assert.equal(saved.settings.snapEdges.screenSides, true);
  assert.equal(saved.settings.snapEdges.windowTop, false);

  const updatedManifest = await readPackManifest(packOut);
  assert.equal(updatedManifest.needs, undefined);
  assert(updatedManifest.axes.some((a) => a.id === 'bongoexpr'));
  assert(updatedManifest.vocab.some((v) => v.names?.zh?.[0] === '闪亮眼'));
});

test('selectable snapEdges + optional snapPose + fullscreen screenshot overlay ledge stability', (t) => {
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  let ledges = [{ x0: 140, x1: 520, y: 340 }];
  let windows = [];
  const triggeredWords = [];

  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 560, S: 0.5, ledges, windows }),
    start: { x: 400, facing: 1 },
    emit() {},
    sound() {},
  }, {
    figure: { draw() {}, extent: [60, 40, 196, 256], hits: [[128, 150, 60]] },
    words: { wink: { expression: { seconds: 1 } } },
    css: '',
  }, {
    placement: 'floor',
    snapEdges: { windowTop: true, screenSides: true },
    snapPose: 'wink',
  });

  const origDo = body.do.bind(body);
  body.do = (w) => { triggeredWords.push(w); return origDo(w); };

  body.set({ roam: 'off' });
  body.step(1 / 60, true);

  // Dock onto window top ledge (y = 340)
  let hit = body.layout().hit[0];
  body.pointer('down', { x: hit.x, y: hit.y, t: 100 });
  body.pointer('move', { x: 320, y: 242, t: 140 });
  for (let i = 0; i < 25; i++) body.step(1 / 60, true);
  body.pointer('up', { x: 320, y: 242, t: 550 });
  for (let i = 0; i < 30; i++) body.step(1 / 60, true);
  assert.equal(body.layout().y, 340);
  assert(triggeredWords.includes('wink'));
  assert.equal(triggeredWords.includes('sit'), false);

  // Simulate Win+Shift+S / Snipaste fullscreen overlay: ledges vanish behind fullscreen capture window
  ledges = [];
  windows = [{ id: 'snip', x0: 0, y0: 0, x1: 800, y1: 600, active: true }];
  for (let i = 0; i < 20; i++) body.step(1 / 60, true);
  assert.equal(body.layout().y, 340, 'must hold docked ledge steady during fullscreen screenshot overlay');

  // When fullscreen overlay closes AND target window actually closed, drops to floor cleanly
  windows = [];
  for (let i = 0; i < 60; i++) body.step(1 / 60, true);
  assert.equal(body.layout().mode, 'idle');
  body.dispose();
});

test('humanoid wardrobe presets + lossless runtime refresh on outdated & pre-fix 4.4.1 packs', async (t) => {
  const scratch = await tempDir(t);
  const modelDir = join(scratch, 'NekoGirl');
  const sdkDir = join(scratch, 'sdk');
  const figuresDir = join(scratch, 'figures');
  await mkdir(join(modelDir, 'textures'), { recursive: true });
  await mkdir(join(modelDir, 'expressions'), { recursive: true });
  await createFakeSdk(sdkDir);

  await writeFile(join(modelDir, 'neko.moc3'), fakeMoc());
  await writeFile(join(modelDir, 'textures', '00.png'), solidPng(32, 32, 200, 180, 255));
  await writeFile(join(modelDir, 'expressions', 'glasses.exp3.json'), JSON.stringify({
    Type: 'Live2D Expression',
    Parameters: [{ Id: 'ParamGlasses', Value: 1, Blend: 'Overwrite' }],
  }));
  await writeFile(join(modelDir, 'expressions', 'coat.exp3.json'), JSON.stringify({
    Type: 'Live2D Expression',
    Parameters: [{ Id: 'ParamCoat', Value: 1, Blend: 'Overwrite' }],
  }));
  await writeFile(join(modelDir, 'neko.model3.json'), JSON.stringify({
    Version: 3,
    FileReferences: {
      Moc: 'neko.moc3',
      Textures: ['textures/00.png'],
      Expressions: [
        { Name: '眼镜', File: 'expressions/glasses.exp3.json' },
        { Name: '外套', File: 'expressions/coat.exp3.json' },
      ],
    },
    HitAreas: [{ Id: 'ArtMesh_EarR', Name: 'HitArea_01' }],
  }));

  const packOut = await buildPack(join(process.cwd(), 'workbench'), modelDir, scratch, {
    corePath: join(sdkDir, 'live2dcubismcore.min.js'),
    themePalettes: ['qwen'],
  });
  const catalog = await inspectNative({ id: 'model-neko', dir: modelDir, file: 'neko.model3.json', kind: 'live2d', title: 'NekoGirl' });
  const glassesRes = catalog.resources.find((r) => r.file.includes('glasses'));
  const coatRes = catalog.resources.find((r) => r.file.includes('coat'));

  const groups = [
    { id: 'outfit', slot: 'outfit', name: '服装', options: [{ id: 'optcoat', name: '冬日大衣', resource: coatRes.id }] },
    { id: 'accessories', slot: 'accessories', name: '配饰', options: [{ id: 'optglass', name: '金丝眼镜', resource: glassesRes.id }] },
  ];
  const userPresets = [
    { id: 'winter-look', nameZh: '冬日知性套装', nameEn: 'Winter Look', pick: { outfit: 'optcoat', accessories: 'optglass' } },
  ];

  await writeNativePack(packOut, catalog, [], false, groups, [], [], { mode: 'native', pool: [] }, [], userPresets);
  const manWithPresets = await readPackManifest(packOut);
  const savedWinter = manWithPresets.presets.find((p) => p.id === 'winter-look');
  assert(savedWinter);
  assert.equal(savedWinter.pick.outfit, 'optcoat');
  assert.equal(savedWinter.pick.accessories, 'optglass');
  assert(manWithPresets.presets.some((p) => p.id === 'figurethemeqwen'));

  await editPack(packOut, {
    placement: 'free',
    snapEdges: { windowTop: false, screenSides: true },
    snapPose: 'happy',
    idleThrottle: true,
    randomBehavior: { mode: 'expressions', intervalSec: 45 },
  });
  const dAfter = await packDetail(packOut);
  assert.deepEqual(dAfter.snapEdges, { windowTop: false, screenSides: true });
  assert.equal(dAfter.snapPose, 'happy');
  assert.equal(dAfter.idleThrottle, true);
  assert.equal(dAfter.randomBehavior.mode, 'expressions');

  await installPack(packOut, figuresDir);
  await writeFile(join(figuresDir, manWithPresets.id, 'build.json'), JSON.stringify({
    tool: 'cortico-live2d-pack', runtimeVersion:'4.4.5', sourceFormat:'live2d',
  }));
  assert.equal((await scanInstalledFigurePacks(figuresDir, join(process.cwd(), 'workbench', 'pack'))).outdated.length, 0);
  await writeFile(join(figuresDir, manWithPresets.id, 'build.json'), JSON.stringify({
    tool: 'cortico-live2d-pack',
    runtimeVersion: '4.4.0',
    sourceFormat: 'live2d',
  }));
  const scanRes = await scanInstalledFigurePacks(figuresDir, join(process.cwd(), 'workbench', 'pack'));
  assert.equal(scanRes.currentVersion, PACK_RUNTIME_VERSION);
  assert.equal(scanRes.outdated.length, 1);
  const refreshed = await refreshInstalledFigurePacks(figuresDir, join(process.cwd(), 'workbench', 'pack'));
  assert.deepEqual(refreshed.updated, [manWithPresets.id]);
});

test('Browser Studio UI: continuous multi-mesh toggle in Interaction tab + Outfit presets static delete button & save', async (t) => {
  const combination = (await readFile(new URL('../workbench/pack/backends/native-combination.js', import.meta.url), 'utf8')).replace(/^export /gm, '');
  const slots = (await readFile(new URL('../workbench/pack/backends/wardrobe-slots.js', import.meta.url), 'utf8')).replace(/^\uFEFF/, '').replace(/^export /gm, '');
  const clicks = (await readFile(new URL('../workbench/pack/backends/click-reaction.js', import.meta.url), 'utf8')).replace(/^export /gm, '');
  const manual = await readFile(new URL('../src/webui/manual.js', import.meta.url), 'utf8');

  const dom = new JSDOM('<main></main>', { runScripts: 'outside-only', url: 'http://localhost/' });
  t.after(() => dom.window.close());
  const w = dom.window, doc = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.structuredClone = structuredClone;
  w.eval(combination + '\n' + slots + '\n' + clicks + '\n' + manual + ';window.openEditor=openBindingEditor;');

  let activePickTool = null;
  const calls = [];
  const ctx = {
    ...panelTimers(w),
    root: doc.querySelector('main'),
    language: 'zh',
    studio: {
      mount() {},
      async play() {},
      setPickTool(tool) { activePickTool = tool; },
      highlightPart() {},
      dispose() {},
    },
    ui: { toast() {} },
    stageDraft() {},
    guardLeave: () => ({ dispose() {} }),
    invoke: async (method, args) => {
      calls.push({ method, args: structuredClone(args) });
      if (method === 'manualOpenBuild') {
        return {
          token: 'tok-441',
          buildId: 'card-441',
          title: 'Neko',
          previewSize: 1024,
          words: { expressions: ['happy', 'wink'], motions: ['nod'] },
          genericWords: ['happy', 'wink', 'nod'],
          bindings: [],
          wardrobe: [
            { id: 'outfit', slot: 'outfit', name: '服装', options: [{ id: 'v1', name: '水手服', resource: 'res-sailor' }] },
          ],
          presets: [],
          disabledWords: [],
          clickPool: [],
          grabReaction: { mode: 'native', pool: [] },
          hitAreas: [{ areaName: 'HitArea_01', areaId: 'ArtMesh_EarR' }],
          touchParts: [],
          resources: [
            { id: 'res-sailor', title: '水手服', kind: 'expression', classification: 'appearance', file: 'sailor.exp3.json', channels: ['ParamSailor'], wardrobeError: '' },
          ],
        };
      }
      return { buildId: 'card-441' };
    },
  };

  const handle = await w.openEditor(ctx, 'manualOpenBuild', ['card-441']);
  t.after(() => handle.dispose());
  await new Promise((r) => setTimeout(r, 15));

  const wardrobeTab = [...doc.querySelectorAll('[role="tab"]')].find((b) => b.textContent === '装扮');
  wardrobeTab.click();
  await new Promise((r) => setTimeout(r, 10));
  doc.querySelector('[data-wardrobe-focus="option-outfit-v1"]').click();
  const presetInput = doc.querySelector('.l2d-preset-add-row input');
  presetInput.value = '校园夏装';
  presetInput.dispatchEvent(new w.Event('input'));
  const presetSaveBtn = doc.querySelector('[data-preset-save="true"]');
  assert.equal(presetSaveBtn.disabled, false);
  presetSaveBtn.click();
  assert(doc.querySelector('[data-preset-id="preset-1"]'));
  assert(doc.querySelector('.l2d-preset-row .l2d-preset-del'), 'preset row must use static .l2d-preset-del instead of absolute .l2d-bind-groupdel');

  const interTab = [...doc.querySelectorAll('[role="tab"]')].find((b) => b.textContent === '互动');
  interTab.click();
  await new Promise((r) => setTimeout(r, 10));

  doc.querySelector('[data-part-add="mesh"]').click();
  assert.equal(activePickTool?.mode, 'mesh');
  activePickTool.onPicked({ drawableId: 'ArtMesh_EarL', box: [70, 20, 95, 55] });
  assert.equal(activePickTool?.mode, 'mesh');
  activePickTool.onPicked({ drawableId: 'ArtMesh_EarR', box: [155, 20, 180, 55] });
  doc.querySelector('[data-part-add="mesh"]').click();
  assert.equal(activePickTool, null);

  const zhInput = doc.querySelector('input[data-part-name-zh]');
  zhInput.value = '双耳';
  zhInput.dispatchEvent(new w.Event('input'));

  doc.querySelector('.l2d-bind-save').click();
  await new Promise((r) => setTimeout(r, 15));

  const saveCall = calls.find((c) => c.method === 'manualSave');
  assert(saveCall);
  assert.deepEqual(saveCall.args[6][0].drawables, ['ArtMesh_EarL', 'ArtMesh_EarR']);
  assert.equal(saveCall.args[6][0].nameZh, '双耳');
  assert.equal(saveCall.args[7][0].nameZh, '校园夏装');
});

test('WebUI cards & BongoCat manager modal: single-row card buttons, zero export/clutter, no <select> flash-close, clean save & close', async (t) => {
  const panel = (await import('../dist/webui.js')).default;
  const dom = new JSDOM('<main class="panelslot"></main>', { url: 'http://localhost/' });
  const prevWin = globalThis.window, prevDoc = globalThis.document;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };

  const calls = [];
  const root = dom.window.document.querySelector('main');
  const builds = [
    { id: 'bongo-1', nameZh: '银狼桌搭', kind: 'bongocat', bongoMode: 'standard', at: 2, bytes: 2097152 },
    { id: 'l2d-1', nameZh: '日和', kind: 'live2d', manualAvailable: true, at: 1, bytes: 4194304 },
  ];
  const handle = await panel.panels.workbench.mount({
    ...panelTimers(root.ownerDocument.defaultView),
    root,
    language: 'zh',
    guardLeave: () => ({ dispose() {} }),
    async setConfig() { return 'saved'; },
    ui: {
      sheet: ({ title }) => {
        const s = dom.window.document.createElement('section');
        const b = dom.window.document.createElement('div');
        s.append(b);
        return { el: s, body: b, title };
      },
      log: () => ({ el: dom.window.document.createElement('div'), append() {}, clear() {} }),
      toast() {},
      confirm: async () => true,
      drawer: () => ({ dispose() {} }),
    },
    async invoke(method, args) {
      calls.push({ method, args });
      if (method === 'state') return { notice: { acknowledged: true, revision: 1 }, version: '4.4.2' };
      if (method === 'core') return { ok: true, version: 'Cubism 5.3' };
      if (method === 'list') return { dir: '', figuresDir: 'E:/figures', builds, installed: { buildId: 'bongo-1' }, automation: { enabled: false, plans: [] } };
      if (method === 'settings') return { cover: true, clean: true, texture: 'original', quality: 'original', autoDelete: false, figuresDir: '' };
      if (method === 'installedRuntimeStatus') return { outdated: [], currentVersion: '4.4.2' };
      if (method === 'bongoDetail') {
        return {
          id: 'silver-wolf',
          nameZh: '银狼桌搭',
          nameEn: 'Silver Wolf',
          aboutZh: '骇客键鼠挂件',
          aboutEn: '',
          mode: 'standard',
          modeLabelZh: '标准键鼠',
          isMver: false,
          legacy: false,
          hasBackground: true,
          keyCounts: { left: 6, right: 4 },
          settings: normalizeBongoSettings({ placement: 'pin', snapEdges: { windowTop: true, screenSides: false } }),
          actions: {
            expressions: [{ id: 'bongo-e-0', name: 'cool', labelZh: '墨镜', file: 'exp/cool.exp3.json', seconds: 1.5, expose: true, wardrobe: false }],
            motions: [{ id: 'bongo-m-0', name: 'dj', labelZh: '打碟', file: 'mot/dj.motion3.json', seconds: 1.8, expose: true }],
          },
        };
      }
      if (method === 'bongoSave') {
        builds[0].nameZh = args[1].nameZh || builds[0].nameZh;
        return { ok: true, builds };
      }
      return {};
    },
  });
  t.after(() => {
    handle.dispose();
    dom.window.close();
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  });
  await new Promise((r) => setTimeout(r, 25));

  // 1) Verify zero unrequested buttons in toolbar & cards, and exact single-row button counts
  assert.equal(root.querySelector('.l2d-import-installed-btn'), null, 'toolbar must not have 已装回流 button');
  assert.equal(root.querySelector('.l2d-card-export'), null, 'cards must not have 导出 button');
  const bongoCard = root.querySelector('.l2d-card[data-id="bongo-1"]');
  const l2dCard = root.querySelector('.l2d-card[data-id="l2d-1"]');
  assert.deepEqual(
    [...bongoCard.querySelectorAll('.l2d-card-actions button')].map((b) => b.textContent),
    ['重新安装', '管理', '删除'],
  );
  assert.deepEqual(
    [...l2dCard.querySelectorAll('.l2d-card-actions button')].map((b) => b.textContent),
    ['安装', '动作', '编辑', '删除'],
  );

  // 2) Open BongoCat manager modal -> verify 3 clean tabs & zero cover-upload clutter
  bongoCard.querySelector('.l2d-card-edit').click();
  await new Promise((r) => setTimeout(r, 20));
  const dialog = root.querySelector('dialog.l2d-bongo-modal[open]');
  assert(dialog, 'BongoCat manager modal should open');
  assert.equal(dialog.querySelector('.l2d-cover-upload-row'), null);
  assert.deepEqual(
    [...dialog.querySelectorAll('[role="tab"]')].map((b) => b.textContent),
    ['资料与位置', '键鼠与运行', '原生动作 (2)'],
  );

  // 3) Regression test for <select> click flash-close (`闪退`):
  // Simulate Chromium's synthetic <select> click where e.target === dialog inside dialog bounds
  dialog.getBoundingClientRect = () => ({ left: 100, top: 80, right: 820, bottom: 680, width: 720, height: 600 });
  dialog.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, clientX: 260, clientY: 320 }));
  assert.equal(dialog.hasAttribute('open'), true, 'in-bounds click on <dialog> from native <select> must NOT close modal');

  // 4) Switch to Tab 2 (`键鼠与运行`), toggle face-to-face switch, click 保存 -> must save AND close modal cleanly!
  dialog.querySelector('#l2d-bongo-tab-1').click();
  const flipXSwitch = dialog.querySelector('#l2d-bongo-mouse-mirror-x');
  assert(flipXSwitch);
  flipXSwitch.click();
  const saveBtn = [...dialog.querySelectorAll('.l2d-modal-actions button')].find((b) => b.textContent === '保存');
  saveBtn.click();
  await new Promise((r) => setTimeout(r, 25));

  const saveInvoke = calls.find((c) => c.method === 'bongoSave');
  assert(saveInvoke, 'bongoSave must be invoked');
  assert.equal(saveInvoke.args[1].settings.mouseMirrorX, true);
  assert.equal(root.querySelector('dialog.l2d-bongo-modal[open]'), null, 'modal must close cleanly after saving');
});

test('BongoCat end-to-end runtime execution: CubismModel.getModel().canvasinfo, preserveDrawingBuffer, screenshot overlay hold & pre-fix 4.4.1 self-heal', async (t) => {
  const scratch = await tempDir(t);
  const sdkDir = join(scratch, 'sdk');
  await mkdir(sdkDir, { recursive: true });

  await writeFile(join(sdkDir, 'live2dcubismcore.min.js'), 'globalThis.Live2DCubismCore = { Version: {} };\n');
  await writeFile(join(sdkDir, 'shaders.js'), 'export const SHADERS = { "vert.vert": "void main(){}", "frag.frag": "void main(){}" };\n');

  await writeFile(join(sdkDir, 'framework.js'), `
    let started = false, initialized = false;
    export const CubismFramework = {
      isStarted: () => started,
      startUp: () => { started = true; },
      isInitialized: () => initialized,
      initialize: () => { initialized = true; },
    };
    export class CubismMatrix44 {
      constructor() { this._tr = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); }
      loadIdentity() { this._tr.set([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); }
      scale(x, y) { this._tr[0] = x; this._tr[5] = y; }
      translateX(x) { this._tr[12] = x; }
      translateY(y) { this._tr[13] = y; }
      getScaleX() { return this._tr[0]; }
      getScaleY() { return this._tr[5]; }
      getTranslateX() { return this._tr[12]; }
      getTranslateY() { return this._tr[13]; }
    }
    export class CubismModelSettingJson {
      constructor() {}
      getEyeBlinkParameterCount() { return 1; }
      getEyeBlinkParameterId() { return { getString: () => 'ParamEyeLOpen' }; }
      getLipSyncParameterCount() { return 1; }
      getLipSyncParameterId() { return { getString: () => 'ParamMouthOpenY' }; }
    }
    const shaderSingleton = { _isShaderLoaded: false, loadShader: async () => '' };
    export const CubismShaderManager_WebGL = {
      getInstance: () => ({ getShader: () => shaderSingleton }),
    };
    class StrictCubismModel {
      constructor() {
        this._rawCore = {
          canvasinfo: { CanvasWidth: 612, CanvasHeight: 354, CanvasOriginX: 306, CanvasOriginY: 177, PixelsPerUnit: 306 },
        };
        this._paramNames = ['ParamMouseX', 'ParamMouseY', 'ParamAngleX', 'ParamAngleY', 'ParamAngleZ', 'ParamEyeBallX', 'ParamEyeBallY', 'ParamMouseLeftDown', 'ParamMouseRightDown', 'CatParamLeftHandDown', 'CatParamRightHandDown', 'ParamEyeLOpen', 'ParamMouthOpenY', 'ParamEyeLSmile'];
        this._paramVals = new Float32Array(this._paramNames.length);
      }
      get canvasinfo() {
        throw new Error('CubismModel has no direct .canvasinfo property; caller must use getModel().canvasinfo');
      }
      getModel() { return this._rawCore; }
      getPixelsPerUnit() { return 306; }
      getCanvasWidth() { return 2; }
      getCanvasHeight() { return 354 / 306; }
      getParameterCount() { return this._paramNames.length; }
      getParameterId(i) { return { getString: () => this._paramNames[i] }; }
      getParameterValueByIndex(i) { return this._paramVals[i]; }
      setParameterValueByIndex(i, v) { this._paramVals[i] = v; }
      getParameterMinimumValue(i) { return this._paramNames[i].startsWith('ParamAngle') || this._paramNames[i].startsWith('ParamMouseX') || this._paramNames[i].startsWith('ParamMouseY') ? -30 : 0; }
      getParameterMaximumValue(i) { return this._paramNames[i].startsWith('ParamAngle') || this._paramNames[i].startsWith('ParamMouseX') || this._paramNames[i].startsWith('ParamMouseY') ? 30 : 1; }
      getParameterDefaultValue() { return 0; }
      getPartCount() { return 1; }
      getPartId() { return { getString: () => 'PartPaw' }; }
      getPartOpacityByIndex() { return 1; }
      setPartOpacityByIndex() {}
      getDrawableMasks() { return []; }
      isUsingMasking() { return false; }
      getDrawableCount() { return 1; }
      getRenderOrders() { return new Int32Array([0]); }
      getDrawableOpacity() { return 1; }
      getDrawableDynamicFlagIsVisible() { return true; }
      getDrawableVertexCount() { return 4; }
      getDrawableVertices() { return new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5]); }
      getDrawableVertexIndices() { return new Uint16Array([0, 1, 2, 0, 2, 3]); }
      getDrawableId() { return { getString: () => 'ArtMesh_CatBody' }; }
      update() {}
    }
    export class CubismUserModel {
      constructor() {
        this._model = null;
        this._renderer = null;
        this._finished = true;
        this._motionManager = {
          isFinished: () => this._finished,
          stopAllMotions: () => this._finished,
          startMotionPriority: () => { this._finished = false; },
          updateMotion: () => { this._finished = true; },
        };
      }
      loadModel() { this._model = new StrictCubismModel(); }
      loadPhysics() {}
      loadPose() {}
      loadMotion() {
        return { setEffectIds() {}, setLoop() {}, setFadeInTime() {}, setFadeOutTime() {} };
      }
      createRenderer() {
        this._renderer = {
          _drawableMasks: [],
          setClippingMaskBufferSize() {},
          useHighPrecisionMask() {},
          startUp() {},
          setIsPremultipliedAlpha() {},
          loadShaders() { Promise.resolve().then(() => { shaderSingleton._isShaderLoaded = true; }); },
          bindTexture() {},
          setRenderTargetSize() {},
          setMvpMatrix() {},
          setRenderState() {},
          drawModel() {},
        };
      }
      getRenderer() { return this._renderer; }
      deleteRenderer() { this._renderer = null; }
      setInitialized() {}
      release() {}
    }
  `);

  const bongoSrc = join(scratch, 'StdBongo');
  await mkdir(join(bongoSrc, 'textures'), { recursive: true });
  await mkdir(join(bongoSrc, 'resources', 'left-keys'), { recursive: true });
  await mkdir(join(bongoSrc, 'resources', 'right-keys'), { recursive: true });
  await mkdir(join(bongoSrc, 'expressions'), { recursive: true });
  await mkdir(join(bongoSrc, 'motions'), { recursive: true });
  await writeFile(join(bongoSrc, 'cat.moc3'), fakeMoc());
  await writeFile(join(bongoSrc, 'textures', '00.png'), solidPng(64, 64, 255, 255, 255));
  await writeFile(join(bongoSrc, 'resources', 'background.png'), solidPng(612, 354, 230, 235, 240));
  await writeFile(join(bongoSrc, 'resources', 'cover.png'), solidPng(256, 256, 250, 210, 170));
  await writeFile(join(bongoSrc, 'resources', 'left-keys', 'KeyA.png'), solidPng(612, 354, 255, 100, 100));
  await writeFile(join(bongoSrc, 'expressions', 'happy.exp3.json'), JSON.stringify({
    Type: 'Live2D Expression',
    Parameters: [{ Id: 'ParamEyeLSmile', Value: 1, Blend: 'Overwrite' }],
  }));
  await writeFile(join(bongoSrc, 'motions', 'tap.motion3.json'), JSON.stringify({
    Version: 3,
    Meta: { Duration: 0.6, Loop: true },
    Curves: [{ Target: 'Parameter', Id: 'CatParamLeftHandDown', Segments: [0, 0, 0, 0.6, 1] }],
  }));
  await writeFile(join(bongoSrc, 'cat.model3.json'), JSON.stringify({
    Version: 3,
    FileReferences: {
      Moc: 'cat.moc3',
      Textures: ['textures/00.png'],
      Expressions: [{ Name: '开心', File: 'expressions/happy.exp3.json' }],
      Motions: { Tap: [{ File: 'motions/tap.motion3.json' }] },
    },
  }));

  const packOut = await buildPack(join(process.cwd(), 'workbench'), bongoSrc, scratch, {
    corePath: join(sdkDir, 'live2dcubismcore.min.js'),
  });
  await writeFile(join(packOut, 'sdk', 'framework.js'), await readFile(join(sdkDir, 'framework.js')));
  await writeFile(join(packOut, 'sdk', 'shaders.js'), await readFile(join(sdkDir, 'shaders.js')));
  await saveBongoPack(packOut, {
    settings: {
      placement: 'floor',
      snapEdges: { windowTop: true, screenSides: true },
      snapPose: 'bongo-e-0',
      clickPool: ['bongo-m-0'],
    },
    actions: {
      expressions: [{ id: 'bongo-e-0', labelZh: '开心', expose: true, wardrobe: true }],
      motions: [{ id: 'bongo-m-0', labelZh: '拍桌', expose: true }],
    },
  });

  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  t.after(() => dom.window.close());
  const doc = dom.window.document;
  let capturedGlOpts = null;
  const origGetCtx = dom.window.HTMLCanvasElement.prototype.getContext;
  dom.window.HTMLCanvasElement.prototype.getContext = function (kind, opts) {
    if (kind === 'webgl' || kind === 'experimental-webgl' || kind === 'webgl2') {
      capturedGlOpts = opts;
      return {
        MAX_TEXTURE_SIZE: 0x0D33,
        FRAMEBUFFER_BINDING: 0x8CA6,
        TEXTURE_2D: 0x0DE1,
        UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
        RGBA: 0x1908,
        UNSIGNED_BYTE: 0x1401,
        LINEAR: 0x2601,
        LINEAR_MIPMAP_LINEAR: 0x2703,
        CLAMP_TO_EDGE: 0x812F,
        COLOR_BUFFER_BIT: 0x4000,
        getParameter: (p) => (p === 0x0D33 ? 4096 : null),
        bindFramebuffer() {},
        createTexture: () => ({}),
        bindTexture() {},
        pixelStorei() {},
        texImage2D() {},
        generateMipmap() {},
        texParameteri() {},
        deleteTexture() {},
        viewport() {},
        clearColor() {},
        clear() {},
      };
    }
    return origGetCtx ? origGetCtx.call(this, kind, opts) : null;
  };

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const u = input instanceof URL ? input : new URL(String(input));
    if (u.protocol === 'file:') {
      try {
        const bytes = await readFile(u);
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          json: async () => JSON.parse(bytes.toString('utf8')),
        };
      } catch {
        return { ok: false, status: 404 };
      }
    }
    return prevFetch(input);
  };
  t.after(() => { globalThis.fetch = prevFetch; });

  const emitted = [];
  let ledges = [{ x0: 180, x1: 540, y: 310 }];
  let windows = [];
  const baseUrl = new URL(`file://${packOut}/`);
  const { createBongoBody } = await import(new URL('./backends/bongo-runtime.js', baseUrl).href);
  const { bongoCanvas } = await import(new URL('./backends/bongo.js', baseUrl).href);

  const body = await createBongoBody(baseUrl, {
    preview: true,
    scheme: 'bongoexprbongo-e-0'.replace(/-/g, ''),
    loadImage: async () => ({ width: 64, height: 64, naturalWidth: 64, naturalHeight: 64 }),
    host: {
      root: doc.getElementById('root'),
      bounds: () => ({ W: 800, H: 600, floorY: 560, S: 1, ledges, windows }),
      start: { x: 400, y: 560 },
      emit: (kind, detail) => emitted.push({ kind, detail }),
    },
  });

  assert.equal(capturedGlOpts?.preserveDrawingBuffer, true, 'WebGL context must enable preserveDrawingBuffer');

  body.pointer('move', { x: 700, y: 80, t: 10 });
  body.step(1 / 60, true);
  assert.equal(body.move({ to: 'window-top' }, 'walk-bongo-1'), true);
  assert.equal(body.layout().y, 310);

  // Fullscreen screenshot overlay hides ledges momentarily -> BongoCat stays steady at y = 310 without flashing or jumping
  ledges = [];
  windows = [{ id: 'snip-overlay', x0: 0, y0: 0, x1: 800, y1: 600, active: true }];
  body.step(1 / 60, true);
  assert.equal(body.layout().y, 310, 'BongoCat holds docked window-top position during fullscreen screenshot');

  body.pointer('down', { x: body.layout().x, y: body.layout().y - 30, t: 200 });
  body.pointer('up', { x: body.layout().x, y: body.layout().y - 30, t: 260 });
  assert(emitted.some((e) => e.kind === 'touch' && e.detail?.kind === 'poke'));
  body.talk();
  body.step(1 / 60, true);
  assert.equal(typeof bongoCanvas, 'function');
  body.dispose();

  // Verify scanInstalledFigurePacks flags pre-fix 4.4.1 BongoCat pack (missing preserveDrawingBuffer / calibrateBongoAxisSigns) and heals it
  const figuresDir = join(scratch, 'figures');
  await installPack(packOut, figuresDir);
  const installedDir = join(figuresDir, (await readPackManifest(packOut)).id);
  const oldCore = (await readFile(join(installedDir, 'vendor', 'easy-live2d', 'core.js'), 'utf8'))
    .replace(/preserveDrawingBuffer/g, 'legacyNoPreserve');
  await writeFile(join(installedDir, 'vendor', 'easy-live2d', 'core.js'), oldCore);
  const scanBroken = await scanInstalledFigurePacks(figuresDir, join(process.cwd(), 'workbench', 'pack'));
  assert.equal(scanBroken.outdated.length, 1, 'pre-fix 4.4.1 BongoCat pack must trigger 1-click runtime refresh');
  const healed = await refreshInstalledFigurePacks(figuresDir, join(process.cwd(), 'workbench', 'pack'));
  assert.equal(healed.updated.length, 1);
  const scanClean = await scanInstalledFigurePacks(figuresDir, join(process.cwd(), 'workbench', 'pack'));
  assert.equal(scanClean.outdated.length, 0);
});
