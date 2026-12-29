import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

import { createManagedFigureBody } from '../workbench/pack/backends/figure-body.js';
import { createPokeHandler, normalizePartId } from '../workbench/pack/backends/click-reaction.js';
import { readPackManifest } from '../src/pack-manifest.ts';
import { packId } from '../src/paths.ts';
import { checkPackRuntime } from '../src/pack-runtime-check.ts';
import { editPack, packDetail, refreshInstalledFigurePacks, scanInstalledFigurePacks } from '../src/pipeline.ts';
import { PACK_RUNTIME_VERSION } from '../workbench/tools/pack-runtime.mjs';
import { Live2dWorld } from '../src/world.ts';

const RUNTIME_DIR = fileURLToPath(new URL('../workbench/pack/', import.meta.url));

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'figure-440-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('bundled controllable body supports groundShadow toggle, kitParticles toggle, and pinned free placement', t => {
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const events = [];
  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 560, S: 0.5 }),
    start: { x: 400, facing: 1 },
    emit: (kind, detail) => events.push({ kind, detail }),
    sound() {},
  }, {
    figure: { draw() {}, extent: [60, 40, 196, 256], hits: [[128, 150, 60]] },
    words: {},
    css: '',
  }, {
    groundShadow: false,
    kitParticles: false,
    placement: 'pin',
  });

  body.step(1 / 60, true);
  const shadow = doc.querySelector('svg.kit > ellipse.shadow');
  assert.equal(shadow.style.display, 'none');
  assert.equal(shadow.getAttribute('opacity'), '0');

  // Love expression normally emits 4 heart particles; kitParticles: false suppresses them.
  body.do('love');
  body.step(1 / 60, true);
  assert.equal(doc.querySelector('svg.kit > ellipse.shadow + g + g').innerHTML, '');

  // Drag up to mid-screen (y = 180), step while dragging so smooth lerp reaches target, then release:
  // pin mode stays suspended at that altitude without falling back to floorY (560).
  const initialLayout = body.layout();
  const hit = initialLayout.hit[0];
  body.pointer('down', { x: hit.x, y: hit.y, t: 10 });
  body.pointer('move', { x: 260, y: 180, t: 40 });
  for (let i = 0; i < 25; i++) body.step(1 / 60, true);
  body.pointer('up', { x: 260, y: 180, t: 450 });

  const afterRelease = body.layout().y;
  for (let i = 0; i < 90; i++) body.step(1 / 60, true);
  const pinned = body.layout();
  assert.equal(typeof pinned.y, 'number');
  assert(pinned.y < 360, `expected pinned y < 360, got ${pinned.y}`);
  assert(Math.abs(pinned.y - afterRelease) < 2, `expected pinned y to hold steady (${afterRelease} vs ${pinned.y})`);
  assert(events.some(e => e.kind === 'touch' && e.detail?.kind === 'drop' && typeof e.detail?.y === 'number'));
  body.dispose();
});

test('window ledges mode lands on visible ledges, climbs via window-top move, and falls cleanly when window closes', t => {
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  let ledges = [{ x0: 120, x1: 480, y: 300 }];
  const events = [];
  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 560, S: 0.5, ledges }),
    start: { x: 300, facing: 1 },
    emit: (kind, detail) => events.push({ kind, detail }),
    sound() {},
  }, {
    figure: { draw() {}, extent: [60, 40, 196, 256], hits: [[128, 150, 60]] },
    words: {},
    css: '',
  }, {
    placement: 'windows',
  });

  body.set({ roam: 'off' });
  body.step(1 / 60, true);
  assert.equal(body.layout().y, undefined);

  // Command climb onto nearest window top via `window-top` move
  assert.equal(body.move({ to: 'window-top', run: true }, 'climb-1'), true);
  for (let i = 0; i < 60; i++) body.step(1 / 60, true);
  assert.equal(body.layout().y, 300);

  // When the window closes / minimizes (ledges becomes empty), the pet falls back to floorY = 560
  ledges = [];
  for (let i = 0; i < 120; i++) body.step(1 / 60, true);
  assert.equal(body.layout().y, undefined);
  assert.equal(body.move({ to: 'window-top', run: false }, 'climb-empty'), false);
  body.dispose();
});

test('poke handler dispatches per-part click pools and returns hit part id for desktop-pet.touch', t => {
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const played = [];
  const events = [];
  const parts = [{ id: 'head', name: { zh: '头部' } }, { id: 'body', name: { zh: '身体' } }];
  const poke = createPokeHandler({
    mode: 'expression',
    words: ['happy'],
    partPools: { head: ['wink'], body: ['angry'] },
    hitPart: pt => (pt.y < 110 ? 'head' : 'body'),
    play: w => played.push(w),
  });

  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 600, H: 500, floorY: 460, S: 0.5 }),
    start: { x: 300, facing: 1 },
    emit: (kind, detail) => events.push({ kind, detail }),
    sound() {},
  }, {
    figure: { draw() {}, extent: [40, 20, 216, 256], hits: [[128, 60, 50], [128, 160, 60]], poke },
    words: {},
    css: '',
  });

  body.set({ roam: 'off' });
  body.step(1 / 60, true);
  const [headHit, bodyHit] = body.layout().hit;

  body.pointer('down', { x: headHit.x, y: headHit.y, t: 100 });
  body.pointer('up', { x: headHit.x, y: headHit.y, t: 180 });
  assert.equal(played.at(-1), 'wink');
  assert.equal(events.at(-1)?.detail?.part, 'head');

  body.pointer('down', { x: bodyHit.x, y: bodyHit.y, t: 300 });
  body.pointer('up', { x: bodyHit.x, y: bodyHit.y, t: 360 });
  assert.equal(played.at(-1), 'angry');
  assert.equal(events.at(-1)?.detail?.part, 'body');
  assert.equal(normalizePartId('HitArea_Head_01'), 'hitArea_Head_01');
  body.dispose();
});

test('manifest validation covers little-gemini reserved id, sounds.repeat, parts, and bounds', async t => {
  assert.throws(() => packId('little-gemini'), /little-gemini/);
  const dir = await tempDir(t);
  await writeFile(join(dir, 'figure.js'), 'export function createFigureBody() {}\n');
  await writeFile(join(dir, 'tap.ogg'), 'ogg');
  const baseManifest = {
    manifest: 2,
    api: 2,
    id: 'test-pack',
    name: { zh: '测试' },
    about: { zh: '测试形象' },
    entry: 'figure.js',
    export: 'createFigureBody',
    vocab: [{ id: 'happy', kind: 'expression', names: { zh: ['开心'] }, about: { zh: '笑' }, seconds: 1 }],
    sounds: { tap: { file: 'tap.ogg', kind: 'touch', volume: 0.8, repeat: 'restart' } },
    parts: [{ id: 'head_top', name: { zh: '头顶', en: 'Head' } }],
    intrinsicScale: 1.5,
    effects: { reach: 1.2 },
  };
  await writeFile(join(dir, 'figure.json'), JSON.stringify(baseManifest));
  const parsed = await readPackManifest(dir);
  assert.equal(parsed.id, 'test-pack');

  await writeFile(join(dir, 'figure.json'), JSON.stringify({ ...baseManifest, sounds: { tap: { file: 'tap.ogg', repeat: 'invalid' } } }));
  await assert.rejects(readPackManifest(dir), /重复策略无效/);

  await writeFile(join(dir, 'figure.json'), JSON.stringify({ ...baseManifest, parts: [{ id: '1bad', name: { zh: '坏' } }] }));
  await assert.rejects(readPackManifest(dir), /部位声明无效/);
});

test('editPack syncs placement/groundShadow and world panel refreshInstalledRuntimes updates old packs losslessly without exposing bot tools', async t => {
  const dataDir = await tempDir(t);
  const figuresDir = join(dataDir, 'figures');
  const packDir = join(figuresDir, 'my-avatar');
  await mkdir(join(packDir, 'models', 'my-avatar', 'textures'), { recursive: true });
  await mkdir(join(packDir, 'backends'), { recursive: true });
  await mkdir(join(packDir, 'sdk'), { recursive: true });

  await writeFile(join(packDir, 'sdk', 'live2dcubismcore.min.js'), 'globalThis.Live2DCubismCore = {};\n');
  await writeFile(join(packDir, 'sdk', 'framework.js'), 'export const CubismFramework = {}; export class CubismMatrix44 {} export class CubismModelSettingJson {} export class CubismShaderManager_WebGL {} export class CubismUserModel {}\n');
  await writeFile(join(packDir, 'sdk', 'shaders.js'), 'export const shaders = {};\n');

  await writeFile(join(packDir, 'models', 'my-avatar', 'model.moc3'), 'moc3-bytes');
  await writeFile(join(packDir, 'models', 'my-avatar', 'model3.js'), 'export default {};\n');
  await writeFile(join(packDir, 'models', 'my-avatar', 'textures', '00.png'), 'png');
  const originalProfile = `export default {\n  motion: {"kind":"roam","speed":1},\n  roles: {},\n};\n`;
  await writeFile(join(packDir, 'models', 'my-avatar', 'profile.js'), originalProfile);
  await writeFile(join(packDir, 'models', 'index.js'), 'export const models = {"my-avatar":{"id":"my-avatar","model":"model3.js","moc":"model.moc3","textures":["textures/00.png"]}};\n');
  await writeFile(join(packDir, 'figure.js'), '// outdated v4.3.0 entry\nexport function createFigureBody() {}\n');
  await writeFile(join(packDir, 'backends', 'emotion-style.js'), 'export default "native";\nexport const emotionEffectSize = "medium";\n');
  await writeFile(join(packDir, 'build.json'), JSON.stringify({
    tool: 'cortico-live2d-pack',
    generatorVersion: 'rt-2026-11-07.bongo.3',
    sourceFormat: 'live2d',
  }, null, 2));

  const userSavedActions = [{ id: 'figure-act-wave', model: 'my-avatar', cues: [{ at: 0, duration: 1, face: 'happy' }] }];
  const manifest = {
    manifest: 2,
    api: 2,
    id: 'my-avatar',
    version: '1.0.0',
    name: { zh: '我的角色', en: 'My Avatar' },
    about: { zh: '保留测试', en: 'Keep test' },
    entry: 'figure.js',
    export: 'createFigureBody',
    axes: [{ id: 'model', name: { zh: '模型' }, options: [{ id: 'myavatar', name: { zh: '我的角色' } }] }],
    presets: [],
    vocab: [
      { id: 'happy', kind: 'expression', names: { zh: ['开心'] }, about: { zh: '开心' }, seconds: 0.9 },
      { id: 'figure-act-wave', kind: 'motion', names: { zh: ['挥手'] }, about: { zh: '保存的动作' }, seconds: 1.2 },
    ],
    figureActions: userSavedActions,
    sounds: {},
    can: { walk: true },
  };
  await writeFile(join(packDir, 'figure.json'), JSON.stringify(manifest, null, 2) + '\n');

  // Test editPack for groundShadow & placement = 'windows'
  await editPack(packDir, { groundShadow: false, placement: 'windows' });
  const detail = await packDetail(packDir);
  assert.equal(detail.groundShadow, false);
  assert.equal(detail.placement, 'floor');
  assert.equal(detail.windowSnap, true);
  const editedManifest = JSON.parse(await readFile(join(packDir, 'figure.json'), 'utf8'));
  assert.deepEqual(editedManifest.needs, ['windows']);
  assert.equal(editedManifest.moves?.[0]?.id, 'window-top');

  // Verify Live2dWorld exposes installedRuntimeStatus & refreshInstalledRuntimes on panel ONLY (never as Bot tools)
  let cfg = { figuresDir };
  const world = new Live2dWorld({
    getConfig: () => cfg,
    persist: patch => { cfg = { ...cfg, ...patch }; },
    dataDir,
  });
  t.after(() => world.stop());
  await world.start({ store: { latestCursor: () => 0, range: () => [] } });
  const toolNames = world.tools().map(tool => tool.name);
  assert(!toolNames.some(n => /refresh|runtime/i.test(n)), `unexpected bot tool exposed: ${toolNames.join(', ')}`);

  const ui = world.webUi('zh');
  const beforeScan = await ui.invoke('workbench', 'installedRuntimeStatus', []);
  assert.equal(beforeScan.outdated.length, 1);
  assert.equal(beforeScan.outdated[0].id, 'my-avatar');

  const empty = await ui.invoke('workbench', 'refreshInstalledRuntimes', [[]]);
  assert.deepEqual(empty.updated, []);
  assert.equal(empty.outdated.length, 1);
  await assert.rejects(ui.invoke('workbench', 'refreshInstalledRuntimes', [null]), /列表无效/);
  await assert.rejects(ui.invoke('workbench', 'clearAll', [['not-the-current-list']]), /列表已变化/);

  const profileBeforeRefresh = await readFile(join(packDir, 'models', 'my-avatar', 'profile.js'), 'utf8');
  const res = await ui.invoke('workbench', 'refreshInstalledRuntimes', []);
  assert.deepEqual(res.updated, ['my-avatar']);
  assert.equal(res.outdated.length, 0);

  // Verify runtime is now up-to-date, AST check passes, pet-body.js exists, and user data / profile.js are preserved byte-for-byte
  const afterBuild = JSON.parse(await readFile(join(packDir, 'build.json'), 'utf8'));
  assert.equal(afterBuild.runtimeVersion, PACK_RUNTIME_VERSION);
  assert.equal(await readFile(join(packDir, 'models', 'my-avatar', 'profile.js'), 'utf8'), profileBeforeRefresh);
  const afterManifest = JSON.parse(await readFile(join(packDir, 'figure.json'), 'utf8'));
  assert.deepEqual(afterManifest.figureActions, userSavedActions);
  const licensesTxt = await readFile(join(packDir, 'LICENSES.txt'), 'utf8');
  assert.match(licensesTxt, /pet-body\.js/);
  await checkPackRuntime(packDir, afterManifest.entry, afterManifest.export);
});
