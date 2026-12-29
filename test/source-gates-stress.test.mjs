import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { panelTimers } from './panel-timers.mjs';
import { PNG } from 'pngjs';

import { KIT_EXPRESSIONS, KIT_MOTIONS } from '../workbench/pack/backends/pet-body.js';
import { createManagedFigureBody } from '../workbench/pack/backends/figure-body.js';
import { createPetEmotionEffects } from '../workbench/pack/backends/emotion-effects/index.js';
import { buildPack, editPack, packDetail } from '../src/pipeline.ts';
import { writeNativePack } from '../src/manual.ts';

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'figure-stress-'));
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

test('Stress 1: Shell physics 1-master + 3-sub orthogonality, non-destructive memory & dragFeedback=0% zero deformation across 4,000+ frames', (t) => {
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const frames = [];
  const sounds = [];

  // A. Master OFF (`shellPhysics: false`) keeps container 100% rigid even when all sub-switches are ON
  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 520, S: 0.75 }),
    start: { x: 400, facing: 1 },
    emit() {},
    sound(name, kind) { sounds.push(`${kind}:${name}`); },
  }, {
    figure: {
      extent: [60, 30, 196, 256],
      hits: [[128, 150, 60]],
      draw(_g, face, frame) { frames.push({ face: frame.face, eyeClose: frame.eyeClose, gap0: face.gap[0], rot: frame.groupRot }); },
    },
    words: {},
    css: '',
  }, {
    shellPhysics: false,
    breathingScale: true,
    dragFeedback: 1.5,
    cartoonExtras: true,
  });

  body.set({ roam: 'off' });
  const petG = doc.querySelector('svg.kit > g');
  body.step(1 / 60, true);
  body.cue('cheer');
  body.do('angry');
  body.do('shiver');
  for (let i = 0; i < 600; i++) {
    body.step(1 / 60, true);
    const xf = petG.getAttribute('transform');
    assert.equal(xf, 'translate(400 520) rotate(0) scale(0.7500 0.7500) translate(-128 -256)', `Master OFF leaked transform at frame ${i}: ${xf}`);
  }

  // Re-enabling Master via runtime `configure({ shellPhysics: true })` restores remembered sub-switches immediately
  body.configure({ shellPhysics: true });
  const scalesAfterEnable = new Set();
  for (let i = 0; i < 120; i++) {
    body.step(1 / 60, true);
    scalesAfterEnable.add(petG.getAttribute('transform'));
  }
  assert(scalesAfterEnable.size > 10, 'Re-enabling shellPhysics master must restore memorized breathingScale sub-switch');

  // B. Live2D clean default (`shellPhysics: true, breathingScale: false, dragFeedback: 1.0, cartoonExtras: false`):
  //    clickReaction='expression' (`cue('cheer')`), `angry`, `scared`, `flustered` cause ZERO bounce, ZERO shake, ZERO fake blink, ZERO mouth jitter!
  body.configure({
    shellPhysics: true,
    breathingScale: false,
    dragFeedback: 1.0,
    cartoonExtras: false,
    eyeSwapBlink: false,
    mouthOscillation: false,
  });
  for (let i = 0; i < 180; i++) body.step(1 / 60, true);
  frames.length = 0;
  for (const word of ['happy', 'surprised', 'angry', 'scared', 'flustered', 'cry', 'sleepy']) {
    if (word === 'happy') body.cue('cheer');
    else body.do(word);
    for (let i = 0; i < 120; i++) {
      body.step(1 / 60, true);
      const xf = petG.getAttribute('transform');
      assert.equal(xf, 'translate(400 520) rotate(0) scale(0.7500 0.7500) translate(-128 -256)', `Expression ${word} leaked shell deformation: ${xf}`);
    }
  }
  assert(frames.every(f => f.eyeClose === 0), 'eyeSwapBlink=false must never inject fake 0.16s eyeClose blink on face switch');
  assert(frames.slice(-60).every(f => Math.abs(f.gap0 - 50) < 0.05), 'mouthOscillation=false must keep silent mouth gap steady at 50');

  // C. `dragFeedback: 0` (0%) produces ZERO squash/stretch/tilt even during active drag, throw & landing!
  body.configure({ dragFeedback: 0 });
  const hit = body.layout().hit[0];
  body.pointer('down', { x: hit.x, y: hit.y, t: 100 });
  body.pointer('move', { x: hit.x + 120, y: hit.y - 90, t: 130 });
  for (let i = 0; i < 30; i++) {
    body.step(1 / 60, true);
    const xf = petG.getAttribute('transform');
    assert.match(xf, /rotate\(0\) scale\(0\.7500 0\.7500\)/, `dragFeedback=0% leaked drag tilt/stretch: ${xf}`);
  }
  body.pointer('up', { x: hit.x + 120, y: hit.y - 90, t: 160 });
  for (let i = 0; i < 120; i++) {
    body.step(1 / 60, true);
    const xf = petG.getAttribute('transform');
    assert.match(xf, /rotate\(0\) scale\(0\.7500 0\.7500\)/, `dragFeedback=0% leaked air/land squash: ${xf}`);
  }
  body.dispose();
});

test('Stress 2: Iron Law #2 — Native motion & expression bindings unconditionally override outer shell shakes, tilts, jumps & synth SFX', (t) => {
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const sounds = [];
  const events = [];
  const drawnFaces = [];

  const nativeMotionWords = ['shiver', 'jump', 'hop', 'flap', 'wave', 'nod', 'shake', 'bow', 'spin', 'dance', 'dizzy'];
  const nativeExprWords = ['angry', 'scared'];
  const words = Object.fromEntries(nativeMotionWords.map(w => [w, { motion: { seconds: 0.5 } }]));

  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 500, S: 1 }),
    start: { x: 400, facing: 1 },
    emit(kind, detail) { events.push({ kind, detail }); },
    sound(name, kind) { sounds.push(`${kind}:${name}`); },
  }, {
    figure: {
      extent: [60, 30, 196, 256],
      draw(_g, _face, frame) { drawnFaces.push(frame.face); },
    },
    words,
    css: '',
  }, {
    shellPhysics: true,
    breathingScale: false,
    dragFeedback: 1,
    cartoonExtras: true,
    nativeMotions: nativeMotionWords,
    nativeExpressions: nativeExprWords,
  });

  body.set({ roam: 'off' });
  body.step(1 / 60, true);
  const petG = doc.querySelector('svg.kit > g');

  for (const mWord of nativeMotionWords) {
    sounds.length = 0;
    events.length = 0;
    drawnFaces.length = 0;
    assert.equal(body.do(mWord), true);
    for (let i = 0; i < 45; i++) {
      body.step(1 / 60, true);
      const xf = petG.getAttribute('transform');
      assert.equal(xf, 'translate(400 500) rotate(0) scale(1.0000 1.0000) translate(-128 -256)', `Native motion "${mWord}" polluted outer transform: ${xf}`);
      assert.equal(body.layout().facing, 1, `Native motion "${mWord}" flipped facing`);
    }
    assert.deepEqual(sounds, [], `Native motion "${mWord}" leaked stick-figure synth sound: ${sounds.join(',')}`);
    assert(!drawnFaces.includes('happy') && !drawnFaces.includes('bowing'), `Native motion "${mWord}" hijacked face: ${drawnFaces.join(',')}`);
    assert(events.some(e => e.kind === 'done' && e.detail?.word === mWord), `Native motion "${mWord}" must emit done event`);
  }

  for (const eWord of nativeExprWords) {
    sounds.length = 0;
    assert.equal(body.do(eWord), true);
    for (let i = 0; i < 60; i++) {
      body.step(1 / 60, true);
      const xf = petG.getAttribute('transform');
      assert.equal(xf, 'translate(400 500) rotate(0) scale(1.0000 1.0000) translate(-128 -256)', `Native expression "${eWord}" polluted outer transform: ${xf}`);
    }
    assert.deepEqual(sounds, [], `Native expression "${eWord}" leaked synth face tone`);
  }
  body.dispose();
});

test('Stress 3: Word Access 1-master + 2-sub gates across 12,000 idle frames (zero passive leaks) + right-edge stand docking without flip fight', (t) => {
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const triggered = [];

  // Block ALL 36 vocabulary words from idle EXCEPT 'wink', and block 'wink' + 'love' from Coo!
  const allVocab = [...KIT_EXPRESSIONS, ...KIT_MOTIONS];
  const blockedIdle = allVocab.filter(w => w !== 'wink');

  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 500, S: 0.8 }),
    start: { x: 400, facing: 1 },
    emit() {},
    sound() {},
  }, {
    figure: {
      extent: [60, 30, 196, 256],
      hits: [[128, 150, 60]],
      draw() {},
    },
    words: { shiver: { motion: { seconds: 1 } }, wink: { expression: { seconds: 1 } } },
    css: '',
  }, {
    breathingScale: false,
    cartoonExtras: false,
    disabledWords: ['wink', 'love'],
    idleDisabledWords: blockedIdle,
    randomBehavior: { mode: 'both', intervalSec: 5 },
    onWordTrigger: (w) => triggered.push(w),
  });

  body.set({ roam: 'free' });
  const hit = body.layout().hit[0];
  for (let i = 0; i < 12000; i++) {
    if (i % 60 === 0) {
      body.pointer('move', { x: hit.x - 30 + (i % 120), y: hit.y, t: i * 16 });
    }
    body.step(1 / 60, i % 4 === 0);
  }

  assert(triggered.length > 0, 'Expected allowed idle word "wink" to fire during 200s idle run');
  assert(triggered.every(w => w === 'wink'), `Unauthorized word leaked during idle/roam/stroke: ${[...new Set(triggered)].join(',')}`);

  // External Coo channel (`body.do`): 'shiver' allowed, 'wink' & 'love' blocked!
  assert.equal(body.do('shiver'), true);
  assert.equal(body.do('wink'), false);
  assert.equal(body.do('love'), false);

  // Manual channel (`body.doManual` for clickPool / touchParts): 'love' works directly!
  assert.equal(body.doManual('love'), true);
  body.dispose();

  // F4 Check: Stand mode (`standMode: true, lockFrontFacing: true`) + right screen-side snap (`allowFlip: true` -> `fixedFacing: false`)
  const doc2 = new JSDOM('<main></main>').window.document;
  t.after(() => doc2.defaultView.close());
  const standBody = createManagedFigureBody({
    root: doc2.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 500, S: 0.5 }),
    start: { x: 400, facing: 1 },
    emit() {},
    sound() {},
  }, {
    figure: { extent: [60, 30, 196, 256], hits: [[128, 150, 60]], draw() {} },
    words: {},
    css: '',
  }, {
    fixedFacing: false,
    standMode: true,
    lockFrontFacing: true,
    snapEdges: { windowTop: false, screenSides: true },
  });

  standBody.step(1 / 60, true);
  const h2 = standBody.layout().hit[0];
  standBody.pointer('down', { x: h2.x, y: h2.y, t: 10 });
  standBody.pointer('move', { x: 785, y: h2.y, t: 40 });
  for (let i = 0; i < 25; i++) standBody.step(1 / 60, true);
  standBody.pointer('up', { x: 785, y: h2.y, t: 100 });
  for (let i = 0; i < 300; i++) standBody.step(1 / 60, true);
  assert.equal(standBody.layout().facing, -1, 'Right-edge docked stand figure must keep facing -1 without flicker');
  standBody.dispose();
});

test('Stress 4: Pipeline + Studio UI 1-master + 2-sub persistence + End-to-End Live2D 116-scale WebGL anti-flicker stress test (F1-F5)', async (t) => {
  const scratch = await tempDir(t);
  const modelDir = join(scratch, 'ModelA');
  const sdkDir = join(scratch, 'sdk');
  await mkdir(join(modelDir, 'textures'), { recursive: true });
  await mkdir(join(modelDir, 'motions'), { recursive: true });
  await mkdir(sdkDir, { recursive: true });

  await writeFile(join(sdkDir, 'live2dcubismcore.min.js'), 'globalThis.Live2DCubismCore = {};\n');
  const mockFrameworkJs = `
export const CubismFramework = {
  isStarted: () => true,
  isInitialized: () => true,
  startUp() {},
  initialize() {},
  getIdManager: () => ({ getId: (name) => ({ getString: () => name }) }),
};
export class CubismShaderManager_WebGL { static getInstance(){ return { getShader: () => ({}) }; } }
export class CubismMatrix44 {
  constructor(){ this.tr = new Float32Array(16); this.tr[0]=1; this.tr[5]=1; this.tr[10]=1; this.tr[15]=1; }
  scale(x,y){ this.tr[0]*=x; this.tr[5]*=y; }
  multiplyByMatrix(){}
}
export class CubismModelSettingJson {
  getEyeBlinkParameterCount(){ return 0; }
  getLipSyncParameterCount(){ return 0; }
  getLayoutMap(){ return false; }
  getHitAreasCount(){ return 0; }
}
export class CubismUserModel {
  constructor(){
    this._params = new Map([['ParamAngleX',0],['ParamAngleY',0],['ParamAngleZ',0],['ParamEyeLOpen',1],['ParamMouthOpenY',0],['ParamBreath',0]]);
    this._saved = new Map(this._params);
    const keys = [...this._params.keys()];
    this._model = {
      getCanvasWidth: () => 2, getCanvasHeight: () => 2,
      getParameterCount: () => keys.length,
      getParameterId: (i) => ({ getString: () => keys[i] }),
      getParameterIndex: (h) => keys.indexOf(typeof h === 'string' ? h : h.getString()),
      getParameterMinimumValue: (i) => keys[i].includes('Open') || keys[i].includes('Breath') ? 0 : -30,
      getParameterMaximumValue: (i) => keys[i].includes('Open') || keys[i].includes('Breath') ? 1 : 30,
      getParameterDefaultValue: (i) => keys[i].includes('Open') ? 1 : 0,
      getParameterValueByIndex: (i) => this._params.get(keys[i]) ?? 0,
      setParameterValueByIndex: (i, v) => { this._params.set(keys[i], v); },
      setParameterValueById: (h, v, w = 1) => {
        const k = typeof h === 'string' ? h : h.getString();
        const cur = this._params.get(k) ?? 0;
        this._params.set(k, cur + (v - cur) * w);
      },
      addParameterValueByIndex: (i, v) => { this._params.set(keys[i], (this._params.get(keys[i]) ?? 0) + v); },
      loadParameters: () => { for (const [k,v] of this._saved) this._params.set(k, v); },
      saveParameters: () => { for (const [k,v] of this._params) this._saved.set(k, v); },
      getPartCount: () => 0,
      getDrawableCount: () => 1,
      getDrawableMasks: () => [new Int32Array(0)],
      getDrawableMaskCounts: () => new Int32Array([0]),
      isUsingMasking: () => false,
      update: () => { globalThis.__lastUpdatedAngleZ = this._params.get('ParamAngleX'); },
    };
    this._modelMatrix = {
      setHeight(){}, setY(){}, setX(){}, getScaleX:()=>1, getScaleY:()=>1,
      transformX:x=>x, transformY:y=>y, invertTransformX:x=>x, invertTransformY:y=>y,
    };
    this._motionManager = { isFinished:()=>true, stopAllMotions(){}, updateMotion:()=>false, startMotionPriority:()=>0 };
  }
  loadModel(){}
  setInitialized(){}
  createRenderer(){}
  getRenderer(){
    return {
      _clippingManager: null,
      _modelRenderTargets: [], _drawableMasks: [], _offscreenMasks: [],
      initialize(){}, startUp(){}, setClippingMaskBufferSize(){}, useHighPrecisionMask(){}, setIsPremultipliedAlpha(){}, bindTexture(){},
      setRenderTargetSize(){}, setMvpMatrix(){}, setRenderState(){},
      drawModel(){ globalThis.__drawAngles?.push(globalThis.__l2dLast?.face ?? ''); },
    };
  }
  release(){}
}
`;
  await writeFile(join(sdkDir, 'framework.js'), mockFrameworkJs);
  await writeFile(join(sdkDir, 'shaders.js'), 'export const SHADERS={};\n');

  const moc = Buffer.alloc(256);
  moc.write('MOC3', 0, 'ascii'); moc.writeUInt8(4, 4); moc.writeUInt8(1, 5);
  await writeFile(join(modelDir, 'a.moc3'), moc);
  await writeFile(join(modelDir, 'textures', '00.png'), solidPng(32, 32, 255, 200, 200));
  await writeFile(join(modelDir, 'motions', 'shiver.motion3.json'), JSON.stringify({
    Version: 3, Meta: { Duration: 0.6, Fps: 30 },
    Curves: [{ Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, 12, 0, 0.6, 12] }],
  }));
  await writeFile(join(modelDir, 'a.model3.json'), JSON.stringify({
    Version: 3,
    FileReferences: { Moc: 'a.moc3', Textures: ['textures/00.png'], Motions: { Tap: [{ File: 'motions/shiver.motion3.json' }] } },
  }));

  const workbenchDir = join(process.cwd(), 'workbench');
  const outPack = await buildPack(workbenchDir, modelDir, scratch, { corePath: join(sdkDir, 'live2dcubismcore.min.js') });
  await writeFile(join(outPack, 'sdk', 'framework.js'), mockFrameworkJs);
  await writeFile(join(outPack, 'sdk', 'shaders.js'), 'export const SHADERS={};\n');

  const initialDetail = await packDetail(outPack);
  assert.equal(initialDetail.shellPhysics, true);
  assert.equal(initialDetail.cartoonExtras, false);

  await editPack(outPack, { shellPhysics: true, breathingScale: true, cartoonExtras: true, idleThrottle: true });
  const editedDetail = await packDetail(outPack);
  assert.equal(editedDetail.shellPhysics, true);
  assert.equal(editedDetail.cartoonExtras, true);
  assert.equal(editedDetail.idleThrottle, true);

  const catalog = {
    version: 1,
    fingerprint: 'fp1',
    model: { title: 'ModelA' },
    resources: [{
      id: 'mot_shiver', title: 'Shiver', kind: 'motion', classification: 'gesture', seconds: 0.6,
      channels: ['Parameter:ParamAngleZ'],
      raw: { Version: 3, Meta: { Duration: 0.6 }, Curves: [{ Target: 'Parameter', Id: 'ParamAngleZ', Segments: [0, 12, 0, 0.6, 12] }] },
    }],
  };
  await writeNativePack(outPack, catalog, [{ word: 'shiver', resource: 'mot_shiver', nativeOnly: true }], false, [], ['wink'], ['shiver'], undefined, [], [], ['shiver']);

  const manifest = JSON.parse(await readFile(join(outPack, 'figure.json'), 'utf8'));
  assert(manifest.vocab.some(v => v.id === 'shiver'), 'shiver (Coo ON, Idle OFF) must remain in figure.json vocab');
  assert(!manifest.vocab.some(v => v.id === 'wink'), 'wink (Coo OFF, Idle ON) must be omitted from figure.json vocab');

  // Spin up REAL createLive2DBody on outPack and run 116-scale WebGL resolution + F1/F2/F3/F5 stress test!
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  t.after(() => dom.window.close());
  let fakeNow = 1000;
  dom.window.performance.now = () => fakeNow;
  dom.window.devicePixelRatio = 1.25;

  let canvasReallocs = 0;
  let lastCanvasRef = null;
  globalThis.__drawAngles = [];

  const origGetCtx = dom.window.HTMLCanvasElement.prototype.getContext;
  dom.window.HTMLCanvasElement.prototype.getContext = function (kind, opts) {
    if (kind === 'webgl' || kind === 'experimental-webgl' || kind === 'webgl2') {
      lastCanvasRef = this;
      let trackedW = this.width;
      Object.defineProperty(this, 'width', {
        get: () => trackedW,
        set: (v) => { if (v !== trackedW) canvasReallocs++; trackedW = v; },
      });
      const self = this;
      return {
        MAX_TEXTURE_SIZE: 0x0D33, MAX_RENDERBUFFER_SIZE: 0x84E8, MAX_VIEWPORT_DIMS: 0x0D3A,
        FRAMEBUFFER_BINDING: 0x8CA6, TEXTURE_2D: 0x0DE1, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
        RGBA: 0x1908, UNSIGNED_BYTE: 0x1401, LINEAR: 0x2601, LINEAR_MIPMAP_LINEAR: 0x2703,
        CLAMP_TO_EDGE: 0x812F, COLOR_BUFFER_BIT: 0x4000, NO_ERROR: 0,
        get drawingBufferWidth() { return self.width; },
        get drawingBufferHeight() { return self.height; },
        isContextLost: () => false,
        getError: () => 0,
        getExtension: () => null,
        getParameter: (p) => (p === 0x0D3A ? [4096, 4096] : 4096),
        createTexture: () => ({}), bindTexture() {}, pixelStorei() {}, texImage2D() {}, generateMipmap() {},
        texParameteri() {}, deleteTexture() {}, viewport() {}, clearColor() {}, clear() {},
        readPixels(_x, _y, w, h, _fmt, _type, buf) {
          // Opaque character silhouette in center [80..176, 40..248]
          const x0 = Math.floor(w * 0.31), x1 = Math.floor(w * 0.69);
          const y0 = Math.floor(h * 0.04), y1 = Math.floor(h * 0.84);
          for (let y = y0; y < y1; y++) {
            for (let x = x0; x < x1; x++) buf[(y * w + x) * 4 + 3] = 255;
          }
        },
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
          ok: true, status: 200,
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
          json: async () => JSON.parse(bytes.toString('utf8')),
        };
      } catch { return { ok: false, status: 404 }; }
    }
    return prevFetch(input);
  };
  t.after(() => { globalThis.fetch = prevFetch; delete globalThis.__drawAngles; delete globalThis.__lastUpdatedAngleZ; });

  let stageS = 0.5;
  const baseUrl = new URL(`file://${outPack}/`);
  const { createLive2DBody } = await import(new URL('./backends/live2d.js', baseUrl).href);
  const { models } = await import(new URL('./models/index.js', baseUrl).href);
  const entry = Object.values(models)[0];

  const body = await createLive2DBody(baseUrl, {
    scheme: '',
    loadImage: async () => ({ width: 64, height: 64, naturalWidth: 64, naturalHeight: 64 }),
    asset: (p) => new URL(p, baseUrl),
    host: {
      root: dom.window.document.getElementById('root'),
      bounds: () => ({ W: 900, H: 700, floorY: 620, S: stageS }),
      start: { x: 450, facing: 1 },
      emit() {},
      sound() {},
    },
  }, entry);

  body.set({ roam: 'off' });

  // F2 Check: Frame 3 measures neutral baseline BEFORE live render — final draw of frame 3 reflects live look tilt, NOT neutral 0!
  body.do('happy');
  for (let f = 1; f <= 5; f++) {
    globalThis.__drawAngles.length = 0;
    fakeNow += 300;
    body.step(1 / 60, true);
    if (f === 3) {
      assert(globalThis.__drawAngles.includes('neutral*'), 'Frame 3 should measure neutral* pose first');
      assert.equal(globalThis.__drawAngles.at(-1), 'happy', `Frame 3 final draw must be live pose 'happy', got ${globalThis.__drawAngles.at(-1)}`);
    }
  }

  // Verify single native shadow element (zero cloned fittedShadow DOM nodes!)
  assert.equal(dom.window.document.querySelectorAll('svg.kit > ellipse.shadow').length, 1, 'Must use single native shadowEl without cloning fittedShadow');

  // F1 Check: Sweep all 116 scale steps (S = 0.25 .. 3.125) with active breathingScale + poke squash!
  // At any fixed stageS, 30 frames of breathing + squash across 9 seconds (30 * 300ms) must cause ZERO mid-animation reallocs!
  let midAnimationReallocs = 0;
  for (let stepIdx = 0; stepIdx < 116; stepIdx++) {
    stageS = +(0.25 + stepIdx * 0.025).toFixed(4);
    body.resize();
    fakeNow += 1500;
    body.step(1 / 60, true);
    fakeNow += 1500;
    body.step(1 / 60, true); // settle 1.2s shrink debounce before animation check
    const baselineReallocs = canvasReallocs;
    body.cue('bounce'); // inject squash impulse on top of breathingScale!
    for (let k = 0; k < 12; k++) {
      fakeNow += 300; // > 250ms resolution check interval!
      body.step(1 / 60, true);
    }
    midAnimationReallocs += (canvasReallocs - baselineReallocs);
  }
  assert.equal(midAnimationReallocs, 0, `Expected 0 mid-breathing/squash WebGL canvas reallocations across 116 scales, got ${midAnimationReallocs}`);

  // F5 Check: Idle throttle after 45s wakes on frame 1 when talk() or native motion triggers!
  stageS = 1;
  body.resize();
  // Let any active cue/motion settle completely first
  for (let i = 0; i < 180; i++) { fakeNow += 16; body.step(1 / 60, false); }
  // Advance 50s of complete quietness
  for (let i = 0; i < 3000; i++) { fakeNow += 16; body.step(1 / 60, false); }
  globalThis.__drawAngles.length = 0;
  // Next 2 frames at 60Hz should be throttled (only 1 draw in 4 frames at 15Hz)
  body.step(1 / 60, true);
  body.step(1 / 60, true);
  assert.equal(globalThis.__drawAngles.length, 0, 'Should throttle draws at 15 FPS after 45s quiet');
  // Now trigger `body.talk()` -> MUST wake immediately on the VERY NEXT frame!
  body.talk();
  body.step(1 / 60, true);
  assert.equal(globalThis.__drawAngles.length, 1, 'body.talk() must wake idleThrottle on frame 1');

  body.dispose();
});

test('Stress 5: Studio UI 1-master + 2-sub word gates & Card Edit UI 1-master + 3-sub shell physics preserve sub-switch memory non-destructively', async (t) => {
  // A. Studio UI (`manual.js`): toggle idle sub-switch OFF (`仅 Coo`), then Master OFF -> Master ON restores `{ coo: true, idle: false }`!
  const combo = (await readFile(new URL('../workbench/pack/backends/native-combination.js', import.meta.url), 'utf8')).replace(/^export /gm, '');
  const slots = (await readFile(new URL('../workbench/pack/backends/wardrobe-slots.js', import.meta.url), 'utf8')).replace(/^\uFEFF/, '').replace(/^export /gm, '');
  const manualSrc = combo + '\n' + slots + '\n' + await readFile(new URL('../src/webui/manual.js', import.meta.url), 'utf8');

  const dom = new JSDOM('<main></main>', { runScripts: 'outside-only', url: 'http://localhost/' });
  t.after(() => dom.window.close());
  const w = dom.window, doc = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.structuredClone = structuredClone;
  w.eval(manualSrc + ';window.openEditor=openBindingEditor;');

  const calls = [];
  const ac = new w.AbortController();
  const data = {
    token: 'tok-gate',
    buildId: 'pack-1',
    title: 'ShiverTest',
    words: { expressions: ['happy'], motions: ['shiver'] },
    bindings: [{ word: 'shiver', resource: 'mot_shiver' }],
    resources: [{ id: 'mot_shiver', kind: 'motion', classification: 'gesture', title: '发抖动画', seconds: 1.2 }],
  };
  const handle = await w.openEditor({
    ...panelTimers(w),
    root: doc.querySelector('main'),
    language: 'zh',
    signal: ac.signal,
    notifyOnUnmount() {},
    guardLeave: () => ({ dispose() {} }),
    frame: () => ({ dispose() {} }),
    ui: { toast() {}, confirm: async () => true },
    invoke: async (method, args) => {
      calls.push({ method, args: structuredClone(args) });
      if (method === 'manualOpenBuild') return data;
      if (method === 'manualPreview') return { frames: [{ kind: 'native', png: 'data:image/png;base64,aGVsbG8=' }] };
      return { buildId: 'pack-1' };
    },
  }, 'manualOpenBuild', ['pack-1'], async () => {});
  t.after(() => handle.dispose());
  await new Promise(r => setTimeout(r, 20));

  doc.querySelector('[data-target-word="shiver"]').click();
  const masterSwitch = doc.querySelector('.figure-word-switch[role="switch"]');
  const subCoo = doc.querySelector('[data-word-sub="coo"]');
  const subIdle = doc.querySelector('[data-word-sub="idle"]');

  assert.equal(masterSwitch.getAttribute('aria-checked'), 'true');
  assert.equal(subCoo.getAttribute('aria-checked'), 'true');
  assert.equal(subIdle.getAttribute('aria-checked'), 'true');

  // Uncheck `待机自发` (`subIdle`) -> target shows `仅 Coo`
  subIdle.click();
  assert.equal(masterSwitch.getAttribute('aria-checked'), 'true');
  assert.equal(subCoo.getAttribute('aria-checked'), 'true');
  assert.equal(subIdle.getAttribute('aria-checked'), 'false');
  assert.match(doc.querySelector('[data-target-word="shiver"]').textContent, /仅 Coo/);

  // Turn Master OFF -> sub-buttons disable while keeping `{ coo: 'true', idle: 'false' }` memorized!
  masterSwitch.click();
  assert.equal(masterSwitch.getAttribute('aria-checked'), 'false');
  assert.equal(subCoo.disabled, true);
  assert.equal(subIdle.disabled, true);
  assert.equal(subCoo.getAttribute('aria-checked'), 'true');
  assert.equal(subIdle.getAttribute('aria-checked'), 'false');
  assert.match(doc.querySelector('[data-target-word="shiver"]').textContent, /已停用/);

  // Turn Master back ON -> restores `{ coo: true, idle: false }` (`仅 Coo`)!
  masterSwitch.click();
  assert.equal(masterSwitch.getAttribute('aria-checked'), 'true');
  assert.equal(subCoo.disabled, false);
  assert.equal(subIdle.disabled, false);
  assert.equal(subCoo.getAttribute('aria-checked'), 'true');
  assert.equal(subIdle.getAttribute('aria-checked'), 'false');
  assert.match(doc.querySelector('[data-target-word="shiver"]').textContent, /仅 Coo/);

  // Verify .figure-word-gate has .is-off synchronization & segmented .figure-word-subs container
  const gateBar = doc.querySelector('.figure-word-gate');
  assert(gateBar.querySelector('.figure-word-subs[role="group"]'), 'Sub-switches must sit inside segmented .figure-word-subs group');
  assert.equal(gateBar.classList.contains('is-off'), false);
  masterSwitch.click();
  assert.equal(gateBar.classList.contains('is-off'), true);
  masterSwitch.click();
  assert.equal(gateBar.classList.contains('is-off'), false);

  // Save and verify `disabledWords === []` and `idleDisabledWords === ['shiver']`!
  const saveBtn = [...doc.querySelectorAll('button')].find(b => b.textContent === '保存绑定');
  assert.equal(saveBtn.disabled, false);
  saveBtn.click();
  await new Promise(r => setTimeout(r, 20));
  const saveCall = calls.find(c => c.method === 'manualSave');
  assert.deepEqual(saveCall.args[3], [], 'Coo must remain enabled (disabledWords empty)');
  assert.deepEqual(saveCall.args[8], ['shiver'], 'Idle must be disabled for shiver (idleDisabledWords=["shiver"])');

  // Part B: Verify Studio header (.figure-resource-head) stays clean & separate from .figure-word-gate
  const domStudio = new JSDOM('<main></main>', { runScripts: 'outside-only', url: 'http://localhost/' });
  t.after(() => domStudio.window.close());
  const ws = domStudio.window, ds = ws.document;
  ws.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  ws.HTMLDialogElement.prototype.close = function () { this.open = false; };
  ws.structuredClone = structuredClone;
  const clicks = (await readFile(new URL('../workbench/pack/backends/click-reaction.js', import.meta.url), 'utf8')).replace(/^export /gm, '');
  ws.eval(clicks + '\n' + manualSrc + ';window.openEditor=openBindingEditor;');
  const studioHandle = await ws.openEditor({
    ...panelTimers(ws),
    root: ds.querySelector('main'),
    language: 'zh',
    signal: ac.signal,
    studio: {
      mount() {},
      async play() {},
      setPickTool() {},
      highlightPart() {},
      dispose() {},
    },
    stageDraft() {},
    notifyOnUnmount() {},
    guardLeave: () => ({ dispose() {} }),
    frame: () => ({ dispose() {} }),
    ui: { toast() {}, confirm: async () => true },
    invoke: async (method) => method === 'manualOpenBuild' ? data : {},
  }, 'manualOpenBuild', ['pack-1'], async () => {});
  t.after(() => studioHandle.dispose());
  await new Promise(r => setTimeout(r, 20));
  const resHead = ds.querySelector('.figure-resource-head');
  assert(resHead, 'Studio must render .figure-resource-head');
  assert.equal(resHead.querySelector('.figure-word-gate'), null, '.figure-resource-head must NOT cram .figure-word-gate inside title row');
  assert.equal(resHead.nextElementSibling?.classList.contains('figure-word-gate'), true, '.figure-word-gate must sit cleanly right below .figure-resource-head');

  // Part C: Verify Card Edit Modal unites shellPhysics + dragFeedback + breathingScale + cartoonExtras in one .l2d-shell-card in `动作与交互`
  const webuiJs = await readFile(new URL('../dist/webui.js', import.meta.url), 'utf8');
  const domCard = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  t.after(() => domCard.window.close());
  const wc = domCard.window, dc = wc.document;
  wc.HTMLDialogElement.prototype.showModal = function () { this.open = true; this.setAttribute('open', ''); };
  wc.HTMLDialogElement.prototype.close = function () { this.open = false; this.removeAttribute('open'); };
  wc.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const modUrl = 'data:text/javascript;base64,' + Buffer.from(webuiJs).toString('base64');
  const panelMod = await import(modUrl);
  const editCalls = [];
  const prevGlobals = { document: globalThis.document, window: globalThis.window, Event: globalThis.Event };
  globalThis.document = dc; globalThis.window = wc; globalThis.Event = wc.Event;
  t.after(() => { globalThis.document = prevGlobals.document; globalThis.window = prevGlobals.window; globalThis.Event = prevGlobals.Event; });

  const mounted = await panelMod.default.panels.workbench.mount({
    root: dc.querySelector('#root'),
    ...panelTimers(dc.defaultView),
    language: 'zh',
    guardLeave: () => ({ dispose() {} }),
    async setConfig() { return 'saved'; },
    ui: {
      sheet: ({ title }) => {
        const s = dc.createElement('section');
        const b = dc.createElement('div');
        s.append(b);
        return { el: s, body: b, title };
      },
      log: () => ({ el: dc.createElement('div'), append() {}, clear() {} }),
      toast() {},
      confirm: async () => true,
      drawer: () => ({ dispose() {} }),
    },
    invoke: async (method, args) => {
      editCalls.push({ method, args });
      if (method === 'state') return { notice: { acknowledged: true, revision: 1 }, version: '4.4.2' };
      if (method === 'core') return { ok: true, version: 'Cubism 5.3' };
      if (method === 'list') return { dir: '', figuresDir: 'E:/figures', builds: [{ id: 'm1', nameZh: '测试模型', at: 1, bytes: 100 }], installed: {}, automation: { enabled: false, plans: [] } };
      if (method === 'settings') return { cover: true, clean: true, texture: 'original', quality: 'original', autoDelete: false, figuresDir: '' };
      if (method === 'installedRuntimeStatus') return { outdated: [], currentVersion: '4.4.2' };
      if (method === 'detail') return {
        nameZh: '测试模型', tunable: true,
        shellPhysics: true, dragFeedback: 1, breathingScale: true, cartoonExtras: false,
        idleBreath: true, allowFlip: true, groundShadow: true, clickReaction: 'expression',
        placement: 'floor', gaze: { enabled: true, speed: 1 },
      };
      return {};
    },
  });
  t.after(() => mounted?.dispose?.());
  await new Promise(r => setTimeout(r, 30));

  const editBtn = [...dc.querySelectorAll('button')].find(b => b.textContent === '编辑');
  editBtn.click();
  await new Promise(r => setTimeout(r, 30));

  const motionTab = [...dc.querySelectorAll('[role="tab"]')].find(b => b.textContent === '动作与交互');
  motionTab.click();
  const activePane = dc.querySelector('[role="tabpanel"]:not([hidden])');
  const shellCard = activePane.querySelector('.l2d-shell-card');
  assert(shellCard, 'Motion & interaction tab must render unified .l2d-shell-card');
  const swMaster = shellCard.querySelector('#l2d-edit-shell-physics');
  const rngDrag = shellCard.querySelector('#l2d-edit-drag-feedback');
  const swScale = shellCard.querySelector('#l2d-edit-breathing-scale');
  const swCartoon = shellCard.querySelector('#l2d-edit-cartoon-extras');
  assert(swMaster && rngDrag && swScale && swCartoon, 'All 1-master + 3-sub controls must co-locate inside .l2d-shell-card');

  rngDrag.value = '65';
  rngDrag.dispatchEvent(new wc.Event('input', { bubbles: true }));
  swCartoon.click();
  assert.equal(swCartoon.checked, true);

  // Turn master OFF -> .is-off set, all 3 sub-controls disabled in-place while preserving values!
  swMaster.click();
  swMaster.dispatchEvent(new wc.Event('change', { bubbles: true }));
  assert.equal(shellCard.classList.contains('is-off'), true);
  assert.equal(rngDrag.disabled, true);
  assert.equal(swScale.disabled, true);
  assert.equal(swCartoon.disabled, true);
  assert.equal(rngDrag.value, '65');
  assert.equal(swCartoon.checked, true);
});

test('Stress 6 (v4.4.3): Disabling Coo native effects (emotionEffects="none" & per-card kitParticles=false), sleeping stroke gate & batch idle mute', async (t) => {
  // A. Sleeping stroke gate: when 'love' is in idleDisabledWords, stroking a sleeping pet emits ZERO hearts
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 800, H: 600, floorY: 500, S: 0.8 }),
    start: { x: 400, facing: 1 },
    emit() {},
    sound() {},
  }, {
    figure: { extent: [60, 30, 196, 256], hits: [[128, 150, 80]], draw() {} },
    words: {},
    css: '',
  }, {
    kitParticles: true,
    idleDisabledWords: ['love'],
  });
  body.set({ roam: 'off' });
  body.do('sleep');
  body.step(1 / 60, true);
  const fxG = doc.querySelector('svg.kit > ellipse.shadow + g + g');
  fxG.innerHTML = '';
  const hit = body.layout().hit[0];
  for (let i = 0; i < 12; i++) {
    body.pointer('move', { x: hit.x - 40 + (i % 2) * 80, y: hit.y, t: 100 + i * 20 });
    body.step(1 / 60, true);
  }
  assert.equal(fxG.querySelector('.p-heart'), null, 'Sleeping stroke must NOT emit heart when love is idle-disabled');

  // Re-enable love in idle -> sleeping stroke emits heart when kitParticles=true
  body.configure({ idleDisabledWords: [] });
  for (let i = 0; i < 200; i++) body.step(1 / 60, false); // clear strokeCooldown
  for (let i = 0; i < 12; i++) {
    body.pointer('move', { x: hit.x - 40 + (i % 2) * 80, y: hit.y, t: 5000 + i * 20 });
    body.step(1 / 60, true);
  }
  assert(fxG.querySelector('.p-heart'), 'Sleeping stroke emits heart when love is idle-enabled and kitParticles=true');
  body.dispose();

  // B. Build Live2D pack with emotionEffects=['none'] AND editPack({ kitParticles: false }) -> zero native particles
  const scratch = await tempDir(t);
  const modelDir = join(scratch, 'ModelNoFx');
  const sdkDir = join(scratch, 'sdk');
  await mkdir(join(modelDir, 'textures'), { recursive: true });
  await mkdir(sdkDir, { recursive: true });
  await writeFile(join(sdkDir, 'live2dcubismcore.min.js'), 'globalThis.Live2DCubismCore = {};\n');
  await writeFile(join(sdkDir, 'framework.js'), 'export const CubismFramework={isStarted:()=>true,isInitialized:()=>true,startUp(){},initialize(){},getIdManager:()=>({getId:n=>({getString:()=>n})})};export class CubismShaderManager_WebGL{static getInstance(){return{getShader:()=>({})}}}export class CubismMatrix44{constructor(){this.tr=new Float32Array(16)}scale(){}multiplyByMatrix(){}}export class CubismModelSettingJson{getEyeBlinkParameterCount(){return 0}getLipSyncParameterCount(){return 0}getLayoutMap(){return false}getHitAreasCount(){return 0}}export class CubismUserModel{constructor(){this._model={getCanvasWidth:()=>2,getCanvasHeight:()=>2,getParameterCount:()=>0,loadParameters(){},saveParameters(){},getPartCount:()=>0,getDrawableCount:()=>0,isUsingMasking:()=>false,update(){}};this._modelMatrix={setHeight(){},setY(){},setX(){},getScaleX:()=>1,getScaleY:()=>1,transformX:x=>x,transformY:y=>y,invertTransformX:x=>x,invertTransformY:y=>y};this._motionManager={isFinished:()=>true,stopAllMotions(){},updateMotion:()=>false,startMotionPriority:()=>0}}loadModel(){}setInitialized(){}createRenderer(){}getRenderer(){return{initialize(){},startUp(){},setClippingMaskBufferSize(){},useHighPrecisionMask(){},setIsPremultipliedAlpha(){},bindTexture(){},setRenderTargetSize(){},setMvpMatrix(){},setRenderState(){},drawModel(){}}}release(){}}\n');
  await writeFile(join(sdkDir, 'shaders.js'), 'export const SHADERS={};\n');
  const moc = Buffer.alloc(256); moc.write('MOC3', 0, 'ascii'); moc.writeUInt8(4, 4); moc.writeUInt8(1, 5);
  await writeFile(join(modelDir, 'a.moc3'), moc);
  await writeFile(join(modelDir, 'textures', '00.png'), solidPng(16, 16, 255, 255, 255));
  await writeFile(join(modelDir, 'a.model3.json'), JSON.stringify({ Version: 3, FileReferences: { Moc: 'a.moc3', Textures: ['textures/00.png'] } }));

  const outPack = await buildPack(join(process.cwd(), 'workbench'), modelDir, scratch, {
    corePath: join(sdkDir, 'live2dcubismcore.min.js'),
    emotionEffects: ['none'],
  });
  const styleText = await readFile(join(outPack, 'backends', 'emotion-style.js'), 'utf8');
  assert.match(styleText, /export default "none"/);
  const manNoFx = JSON.parse(await readFile(join(outPack, 'figure.json'), 'utf8'));
  assert.equal(manNoFx.axes.some(a => a.id === 'figureeffects'), false);
  await editPack(outPack, { kitParticles: false });
  assert.equal((await packDetail(outPack)).kitParticles, false);

  // C. Studio UI one-click batch idle toggle (`[data-word-batch="idle"]`)
  const combo = (await readFile(new URL('../workbench/pack/backends/native-combination.js', import.meta.url), 'utf8')).replace(/^export /gm, '');
  const slots = (await readFile(new URL('../workbench/pack/backends/wardrobe-slots.js', import.meta.url), 'utf8')).replace(/^\uFEFF/, '').replace(/^export /gm, '');
  const manualSrc = combo + '\n' + slots + '\n' + await readFile(new URL('../src/webui/manual.js', import.meta.url), 'utf8');
  const domUi = new JSDOM('<main></main>', { runScripts: 'outside-only', url: 'http://localhost/' });
  t.after(() => domUi.window.close());
  const w = domUi.window, dUi = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.structuredClone = structuredClone;
  w.eval(manualSrc + ';window.openEditor=openBindingEditor;');
  const savedCalls = [];
  const handle = await w.openEditor({
    ...panelTimers(w),
    root: dUi.querySelector('main'),
    language: 'zh',
    signal: new w.AbortController().signal,
    notifyOnUnmount() {},
    guardLeave: () => ({ dispose() {} }),
    frame: () => ({ dispose() {} }),
    ui: { toast() {}, confirm: async () => true },
    invoke: async (method, args) => {
      savedCalls.push({ method, args: structuredClone(args) });
      if (method === 'manualOpenBuild') {
        return {
          token: 'tok-batch', buildId: 'p1', title: 'BatchTest',
          words: { expressions: ['happy', 'love'], motions: ['shiver'] },
          bindings: [], resources: [],
        };
      }
      if (method === 'manualPreview') return { frames: [{ kind: 'native', png: 'data:image/png;base64,aGVsbG8=' }] };
      return { buildId: 'p1' };
    },
  }, 'manualOpenBuild', ['p1'], async () => {});
  t.after(() => handle.dispose());
  await new Promise(r => setTimeout(r, 20));

  const batchBtn = dUi.querySelector('[data-word-batch="idle"]');
  assert.equal(batchBtn.textContent, '全关待机');
  batchBtn.click();
  assert.equal(batchBtn.textContent, '恢复待机');
  assert.match(dUi.querySelector('[data-target-word="love"]').textContent, /仅 Coo/);
  assert.match(dUi.querySelector('[data-target-word="shiver"]').textContent, /仅 Coo/);

  const saveBtn = [...dUi.querySelectorAll('button')].find(b => b.textContent === '保存绑定');
  saveBtn.click();
  await new Promise(r => setTimeout(r, 20));
  const saveCall = savedCalls.find(c => c.method === 'manualSave');
  assert.deepEqual(saveCall.args[3], [], 'Batch idle mute must keep Coo permissions enabled');
  assert.deepEqual(saveCall.args[8], ['happy', 'love', 'shiver'], 'Batch idle mute must disable idle for all action targets');
});

test('Stress 7: All 5 shortcut control axes + figurefxoff build valid host manifests and zero-reload hot-switch at runtime', async (t) => {
  const { setPackAppearance } = await import('../src/pipeline.ts');
  const { controlPicksForScheme, FIGURE_CONTROL_AXIS_KEYS } = await import('../workbench/pack/backends/control-axes.js');
  const { bodyCropForScheme } = await import('../workbench/pack/backends/crop-config.js');

  // A. Verify crop scheme switching works even when profile.crop is undefined
  assert.equal(bodyCropForScheme(undefined, 'akari-figureupperframe').mode, 'upper');
  assert.equal(bodyCropForScheme(undefined, 'akari-figurefullframe').mode, 'full');

  // B. Build a Live2D pack with all 5 control axes + ['native', 'off'] effects + theme palettes
  const scratch = await tempDir(t);
  const modelDir = join(scratch, 'ModelAxes');
  const sdkDir = join(scratch, 'sdk');
  await mkdir(join(modelDir, 'textures'), { recursive: true });
  await mkdir(sdkDir, { recursive: true });
  await writeFile(join(sdkDir, 'live2dcubismcore.min.js'), 'globalThis.Live2DCubismCore = {};\n');
  await writeFile(join(sdkDir, 'framework.js'), 'export const CubismFramework={};\n');
  await writeFile(join(sdkDir, 'shaders.js'), 'export const SHADERS={};\n');
  const moc = Buffer.alloc(256); moc.write('MOC3', 0, 'ascii'); moc.writeUInt8(4, 4); moc.writeUInt8(1, 5);
  await writeFile(join(modelDir, 'a.moc3'), moc);
  await writeFile(join(modelDir, 'textures', '00.png'), solidPng(16, 16, 255, 255, 255));
  await writeFile(join(modelDir, 'a.model3.json'), JSON.stringify({ Version: 3, FileReferences: { Moc: 'a.moc3', Textures: ['textures/00.png'] } }));

  const outPack = await buildPack(join(process.cwd(), 'workbench'), modelDir, scratch, {
    corePath: join(sdkDir, 'live2dcubismcore.min.js'),
    emotionEffects: ['native', 'off'],
    themePalettes: ['deepseek', 'minimax'],
    controlAxes: [...FIGURE_CONTROL_AXIS_KEYS],
  });

  const manifest = JSON.parse(await readFile(join(outPack, 'figure.json'), 'utf8'));
  const axisIds = manifest.axes.map((a) => a.id);
  assert.deepEqual(axisIds, [
    'model', 'figureframing', 'figureidle', 'figureshell', 'figuregaze', 'figurestance', 'figuretheme', 'figureeffects',
  ]);
  // Host packs.ts regex & preset completeness checks
  const AXIS_ID_RX = /^[a-z0-9][a-z0-9-]{0,31}$/;
  const OPTION_ID_RX = /^[a-z0-9]{1,24}$/;
  for (const axis of manifest.axes) {
    assert.match(axis.id, AXIS_ID_RX);
    for (const opt of axis.options) assert.match(opt.id, OPTION_ID_RX);
  }
  for (const preset of manifest.presets) {
    for (const axis of manifest.axes) {
      assert(axis.options.some((o) => o.id === preset.pick[axis.id]), `Preset ${preset.id} missing valid pick for ${axis.id}`);
    }
  }
  const fxAxis = manifest.axes.find((a) => a.id === 'figureeffects');
  assert.deepEqual(fxAxis.options.map((o) => o.id), ['figurefxnative', 'figurefxoff']);
  assert.equal((await readFile(join(outPack, 'thumb', 'effects', 'off.png'))).subarray(1, 4).toString(), 'PNG');
  assert.equal(manifest.can?.walk, true);
  assert(manifest.needs?.includes('windows'));
  assert(manifest.moves?.some((m) => m.id === 'window-top'));

  // Scheme decoder check
  const decoded = controlPicksForScheme('modelaxes-figureupperframe-figureidlequiet-figureshelloff-figuregazefixed-figurestancestand-figurethemedeepseek-figurefxoff');
  assert.deepEqual(decoded, {
    framing: 'upper',
    idle: 'quiet',
    shell: 'off',
    gaze: 'fixed',
    stance: 'stand',
  });

  // Removing control axes via setPackAppearance cleans up axes & windows needs cleanly
  await setPackAppearance(outPack, ['native'], 'medium', [], []);
  const cleaned = JSON.parse(await readFile(join(outPack, 'figure.json'), 'utf8'));
  assert.deepEqual(cleaned.axes.map((a) => a.id), ['model']);
  assert.equal(cleaned.needs, undefined);

  // C. Runtime pet-body configure() hot-switches standMode, gazeMode, windowLedges & drops off ledge when switched to floor
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const root = doc.querySelector('main');
  let ledges = [{ x0: 80, x1: 420, y: 200 }];
  const host = {
    root,
    bounds: () => ({ W: 640, H: 480, floorY: 420, S: 0.5, ledges, windows: [] }),
    start: { x: 240, facing: 1 },
    emit() {},
    sound() {},
  };
  let lastLook = [0, 0];
  const body = createManagedFigureBody(host, {
    figure: { draw(_g, _face, frame) { lastLook = frame.look; } },
    words: {},
    roam: 'free',
  }, {
    windowSnap: true,
    gazeMode: 'cursor',
  });

  // Climb onto window top ledge at y=200
  assert.equal(body.move({ to: 'window-top', run: true }, 77), true);
  for (let i = 0; i < 40; i++) body.step(1 / 60, true);
  assert.equal(body.layout().y, 200);

  // Hot-switch windowLedges -> false via configure(): pet immediately releases ledge and falls back to floorY=420
  body.configure({ windowLedges: false, standMode: true, lockFrontFacing: true, gazeMode: 'fixed' });
  for (let i = 0; i < 60; i++) body.step(1 / 60, true);
  assert.equal(body.layout().y, undefined);

  // With gazeMode='fixed', pointer movement inside stage keeps look at [0, 0]
  body.pointer('move', { x: 500, y: 120, t: 9000 });
  for (let i = 0; i < 20; i++) body.step(1 / 60, true);
  assert(Math.abs(lastLook[0]) < 0.05 && Math.abs(lastLook[1]) < 0.05, `Expected fixed gaze near [0,0], got ${JSON.stringify(lastLook)}`);

  // Hot-switch gazeMode -> 'cursor': look tracks pointer again
  body.configure({ gazeMode: 'cursor' });
  for (let i = 0; i < 20; i++) body.step(1 / 60, true);
  assert(Math.abs(lastLook[0]) > 0.2, `Expected cursor gaze tracking > 0.2, got ${JSON.stringify(lastLook)}`);
  body.dispose();
});

test('Stress 8: Pre-release functional bugfixes — gentle drop vs throw, quietIdle & idle-word look mute, stale wardrobe scheme guard', async (t) => {
  const { createWardrobe } = await import('../workbench/pack/backends/wardrobe.js');

  // 1. Wardrobe stale scheme token must fall back to "default" and resolve by manifest axis id
  const fakeModel = {
    getPartOpacityByIndex: () => 1,
    setPartOpacityByIndex() {},
    getParameterDefaultValue: () => 0,
    getParameterMinimumValue: () => -1,
    getParameterMaximumValue: () => 1,
    setParameterValueByIndex() {},
  };
  const wd = createWardrobe(fakeModel, new Map([['ParamA', 0]]), new Map(), {});
  wd.configure(
    {
      axisOffset: 1,
      groups: [{ id: 'lookoutfit', name: '服装', options: [{ id: 'coat', name: '外套', resource: 'r1' }] }],
      resources: [{ id: 'r1', tracks: [{ id: 'ParamA', target: 'Parameter', value: 1, blend: 'Overwrite' }] }],
    },
    [{ id: 'model' }, { id: 'figureframing' }, { id: 'lookoutfit' }],
  );
  // Stale scheme token 'figureupperframe' at index 1 must NOT be treated as a valid lookoutfit option
  wd.scheme('m1-figureupperframe');
  assert.equal(wd.state().lookoutfit, 'default');
  // Manifest axis-id lookup finds 'coat' at index 2 even though axisOffset was 1
  wd.scheme('m1-figureupperframe-coat');
  assert.equal(wd.state().lookoutfit, 'coat');

  // 2. Gentle drag-and-drop with cartoonExtras=false must not flash 'surprised', and quietIdle prevents random 'look' flips
  const doc = new JSDOM('<main></main>').window.document;
  t.after(() => doc.defaultView.close());
  const facesSeen = [];
  const modesSeen = new Set();
  const body = createManagedFigureBody({
    root: doc.querySelector('main'),
    bounds: () => ({ W: 640, H: 480, floorY: 420, S: 0.6 }),
    start: { x: 320, facing: 1 },
    emit() {},
    sound() {},
  }, {
    figure: { extent: [60, 30, 196, 256], hits: [[128, 150, 80]], draw(_g, _fc, frame) { facesSeen.push(frame.face); } },
    words: {},
    roam: 'free',
  }, {
    cartoonExtras: false,
    idleDisabledWords: ['idle', 'sit', 'jump', 'happy', 'wink', 'love', 'sleepy', 'surprised', 'shy'],
  });

  // Step 400 frames with 'idle' in idleDisabledWords: passive 'look' must NEVER fire
  for (let i = 0; i < 400; i++) {
    body.step(1 / 60, true);
    modesSeen.add(body.layout().mode);
  }
  assert.equal(modesSeen.has('look'), false, 'Disabling "idle" in idleDisabledWords must also mute passive "look" head-turns');

  // Enable quietIdle and perform gentle drag-and-drop: must not flash surprised or happy
  body.configure({ quietIdle: true });
  facesSeen.length = 0;
  const hit = body.layout().hit[0];
  body.pointer('down', { x: hit.x, y: hit.y, t: 1000 });
  body.pointer('move', { x: hit.x + 25, y: hit.y - 18, t: 1040 });
  body.step(1 / 60, true);
  body.pointer('up', { x: hit.x + 25, y: hit.y - 18, t: 1220 });
  for (let i = 0; i < 45; i++) body.step(1 / 60, true);
  assert.equal(facesSeen.includes('surprised'), false, `Gentle drop in quietIdle must not flash surprised: ${facesSeen.join(',')}`);
  assert.equal(facesSeen.includes('happy'), false, `Gentle drop in quietIdle must not force happy: ${facesSeen.join(',')}`);
  body.dispose();
});
