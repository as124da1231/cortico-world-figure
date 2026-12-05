/**
 * Pixi-free lightweight Cubism WebGL runtime adapted from Panzer-Jack/easy-live2d v1.2.0 (MIT).
 * Source: https://github.com/Panzer-Jack/easy-live2d (packages/core)
 *
 * Binds modular easy-live2d controllers (EventBus, TimeManager, BeforePhysicsHook,
 * ParameterOverrideMap, MotionController, ExpressionController, EffectController,
 * HitTestHelper, ModelLoader, Live2DModel) directly onto Figure's verified
 * CubismWebFramework 5-r.5 bundle (sdk/framework.js + sdk/shaders.js) with zero PixiJS dependency.
 */
import {
  CubismFramework,
  CubismMatrix44,
  CubismModelSettingJson,
  CubismShaderManager_WebGL,
  CubismUserModel,
} from '../../sdk/framework.js';
import { SHADERS } from '../../sdk/shaders.js';

let frameworkStarted = false;
export function ensureCubismStarted() {
  if (frameworkStarted && CubismFramework.isInitialized()) return;
  if (!CubismFramework.isStarted()) CubismFramework.startUp();
  if (!CubismFramework.isInitialized()) CubismFramework.initialize();
  frameworkStarted = true;
}

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const isPOT = (n) => n > 0 && (n & (n - 1)) === 0;

/** Compute required clipping mask buffer count from drawable mask lists (easy-live2d PR #56 / Cubism 5). */
export function maskBufferCount(masks) {
  if (!masks) return 1;
  const seen = new Set();
  const count = masks.length ?? masks.getSize?.() ?? 0;
  for (let i = 0; i < count; i++) {
    const list = masks[i] ?? masks.at?.(i);
    const len = list?.length ?? list?.getSize?.() ?? 0;
    if (!len) continue;
    const ids = [];
    for (let j = 0; j < len; j++) ids.push(list[j] ?? list.at?.(j));
    ids.sort((a, b) => a - b);
    seen.add(ids.join(','));
  }
  return Math.max(1, Math.min(32, Math.ceil((seen.size + 1) / 9)));
}

export class EventBus {
  constructor() {
    this._listeners = new Map();
  }
  on(event, fn) {
    if (typeof fn !== 'function') return () => {};
    let set = this._listeners.get(event);
    if (!set) { set = new Set(); this._listeners.set(event, set); }
    set.add(fn);
    return () => this.off(event, fn);
  }
  once(event, fn) {
    const off = this.on(event, (...args) => { off(); fn(...args); });
    return off;
  }
  off(event, fn) {
    this._listeners.get(event)?.delete(fn);
  }
  emit(event, payload) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); } catch (e) { console.warn('[easy-live2d]', event, e); }
    }
  }
  clear() {
    this._listeners.clear();
  }
}

export class TimeManager {
  constructor() {
    this.elapsed = 0;
    this.deltaTime = 0;
  }
  update(dt) {
    const d = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    this.deltaTime = d;
    this.elapsed += d;
    return d;
  }
}

export class BeforePhysicsHook {
  constructor() {
    this._callbacks = new Set();
  }
  addCallback(fn) {
    if (typeof fn !== 'function') return () => {};
    this._callbacks.add(fn);
    return () => this._callbacks.delete(fn);
  }
  removeCallback(fn) {
    this._callbacks.delete(fn);
  }
  run(model, dt) {
    for (const fn of this._callbacks) fn(model, dt);
  }
  clear() {
    this._callbacks.clear();
  }
}

export class ParameterOverrideMap {
  constructor() {
    this._values = new Map();
  }
  setParameterValue(id, value, weight = 1, blend = 'Overwrite') {
    if (!id || !Number.isFinite(value)) return;
    this._values.set(id, { value: Number(value), weight: clamp(Number(weight) || 1, 0, 1), blend });
  }
  removeOverride(id) {
    this._values.delete(id);
  }
  clear() {
    this._values.clear();
  }
  apply(coreModel, paramIndex) {
    if (!this._values.size) return;
    for (const [id, entry] of this._values) {
      const idx = paramIndex.get(id);
      if (idx === undefined) continue;
      const cur = coreModel.getParameterValueByIndex(idx);
      const min = coreModel.getParameterMinimumValue(idx);
      const max = coreModel.getParameterMaximumValue(idx);
      let target = entry.value;
      if (entry.blend === 'Add') target = cur + entry.value;
      else if (entry.blend === 'Multiply') target = cur * entry.value;
      const blended = cur + (target - cur) * entry.weight;
      coreModel.setParameterValueByIndex(idx, clamp(blended, min, max));
    }
  }
}

const DEFAULT_BREATH_OSC = [
  { id: 'ParamAngleX', offset: 0, peak: 15, cycle: 6.5345, weight: 0.5 },
  { id: 'ParamAngleY', offset: 0, peak: 8, cycle: 3.5345, weight: 0.5 },
  { id: 'ParamAngleZ', offset: 0, peak: 10, cycle: 5.5345, weight: 0.5 },
  { id: 'ParamBodyAngleX', offset: 0, peak: 4, cycle: 15.5345, weight: 0.5 },
  { id: 'ParamBreath', offset: 0.5, peak: 0.5, cycle: 3.2345, weight: 0.5 },
];

export class EffectController {
  constructor({ blink = true, breath = true, breathOscillators = DEFAULT_BREATH_OSC } = {}) {
    this.blinkEnabled = blink !== false;
    this.breathEnabled = breath !== false;
    this.breathOscillators = breathOscillators;
    this._breathTime = 0;
    this._blinkState = 'interval';
    this._blinkTimer = 0;
    this._nextBlink = 2.4 + Math.random() * 3.2;
    this._eyeOpen = 1;
    this._lipSync = 0;
  }
  setBlinkEnabled(on) { this.blinkEnabled = Boolean(on); }
  setBreathEnabled(on) { this.breathEnabled = Boolean(on); }
  setLipSyncValue(value) { this._lipSync = clamp(Number(value) || 0, 0, 1); }

  _stepBlink(dt) {
    const closingDur = 0.085;
    const closedDur = 0.045;
    const openingDur = 0.12;
    this._blinkTimer += dt;
    if (this._blinkState === 'interval') {
      this._eyeOpen = 1;
      if (this._blinkTimer >= this._nextBlink) {
        this._blinkState = 'closing';
        this._blinkTimer = 0;
      }
    } else if (this._blinkState === 'closing') {
      const t = clamp(this._blinkTimer / closingDur, 0, 1);
      this._eyeOpen = 1 - t;
      if (t >= 1) { this._blinkState = 'closed'; this._blinkTimer = 0; }
    } else if (this._blinkState === 'closed') {
      this._eyeOpen = 0;
      if (this._blinkTimer >= closedDur) { this._blinkState = 'opening'; this._blinkTimer = 0; }
    } else {
      const t = clamp(this._blinkTimer / openingDur, 0, 1);
      this._eyeOpen = t;
      if (t >= 1) {
        this._blinkState = 'interval';
        this._blinkTimer = 0;
        this._nextBlink = 2.5 + Math.random() * 3.8;
      }
    }
    return this._eyeOpen;
  }

  update(coreModel, paramIndex, eyeBlinkNames, lipSyncNames, dt, lockedParams = null) {
    if (this.blinkEnabled && eyeBlinkNames.length) {
      const open = this._stepBlink(dt);
      for (const id of eyeBlinkNames) {
        if (lockedParams?.has(id)) continue;
        const idx = paramIndex.get(id);
        if (idx === undefined) continue;
        const min = coreModel.getParameterMinimumValue(idx);
        const max = coreModel.getParameterMaximumValue(idx);
        coreModel.setParameterValueByIndex(idx, clamp(min + (max - min) * open, min, max));
      }
    }
    if (this.breathEnabled) {
      this._breathTime += dt;
      const t = this._breathTime * 2 * Math.PI;
      for (const osc of this.breathOscillators) {
        if (lockedParams?.has(osc.id)) continue;
        const idx = paramIndex.get(osc.id);
        if (idx === undefined) continue;
        const cur = coreModel.getParameterValueByIndex(idx);
        const min = coreModel.getParameterMinimumValue(idx);
        const max = coreModel.getParameterMaximumValue(idx);
        const wave = osc.offset + osc.peak * Math.sin(t / osc.cycle);
        coreModel.setParameterValueByIndex(idx, clamp(cur + wave * osc.weight, min, max));
      }
    }
    if (this._lipSync > 0.005) {
      const targets = lipSyncNames.length ? lipSyncNames : (paramIndex.has('ParamMouthOpenY') ? ['ParamMouthOpenY'] : []);
      for (const id of targets) {
        const idx = paramIndex.get(id);
        if (idx === undefined) continue;
        const cur = coreModel.getParameterValueByIndex(idx);
        const max = coreModel.getParameterMaximumValue(idx);
        coreModel.setParameterValueByIndex(idx, clamp(Math.max(cur, this._lipSync * max), 0, max));
      }
    }
  }
}

function extractMotionMeta(json, fallbackLoop = false) {
  const owns = new Set();
  const partOpacity = new Map();
  for (const curve of json?.Curves ?? []) {
    if (curve?.Target === 'Parameter' && curve.Id) owns.add(curve.Id);
    if (curve?.Target === 'PartOpacity' && curve.Id && Array.isArray(curve.Segments)) {
      const nums = curve.Segments.filter((x) => typeof x === 'number');
      if (nums.length) partOpacity.set(curve.Id, clamp(nums[nums.length - 1], 0, 1));
    }
  }
  const duration = Math.max(0.05, Number(json?.Meta?.Duration) || 1);
  return { duration, loop: Boolean(fallbackLoop), owns, partOpacity };
}

export class MotionController {
  constructor(userModel, events) {
    this._userModel = userModel;
    this._events = events;
    this._clips = new Map();
    this._active = null;
  }

  registerMotion(id, arrayBuffer, json, { eyeBlinkIds = [], lipSyncIds = [], isIdle = false, fadeIn, fadeOut } = {}) {
    const clip = this._userModel.loadMotion(arrayBuffer, arrayBuffer.byteLength, id);
    if (!clip) return null;
    clip.setEffectIds(eyeBlinkIds, lipSyncIds);
    // Non-idle triggered clips never loop infinitely even if Meta.Loop is true in community BongoCat files.
    clip.setLoop(Boolean(isIdle));
    if (Number.isFinite(fadeIn) && fadeIn >= 0) clip.setFadeInTime(fadeIn);
    if (Number.isFinite(fadeOut) && fadeOut >= 0) clip.setFadeOutTime(fadeOut);
    const meta = extractMotionMeta(json, isIdle);
    const entry = { id, clip, ...meta, isIdle };
    this._clips.set(id, entry);
    return entry;
  }

  has(id) { return this._clips.has(id); }
  get(id) { return this._clips.get(id) ?? null; }
  listIds() { return [...this._clips.keys()]; }
  get isPlaying() { return Boolean(this._active && !this._userModel._motionManager.isFinished()); }
  get activeEntry() { return this.isPlaying ? this._active : null; }

  play(id, priority = 3) {
    const entry = this._clips.get(id);
    if (!entry) return false;
    this._userModel._motionManager.stopAllMotions();
    this._userModel._motionManager.startMotionPriority(entry.clip, false, priority);
    this._active = entry;
    this._events?.emit('motionStart', { id });
    return true;
  }

  stopAll() {
    this._userModel._motionManager.stopAllMotions();
    if (this._active) {
      const prev = this._active.id;
      this._active = null;
      this._events?.emit('motionFinish', { id: prev });
    }
  }

  update(coreModel, partIndex, dt) {
    if (!this._active) return null;
    this._userModel._motionManager.updateMotion(coreModel, dt);
    for (const [partId, opacity] of this._active.partOpacity) {
      const pIdx = partIndex.get(partId);
      if (pIdx !== undefined) coreModel.setPartOpacityByIndex(pIdx, opacity);
    }
    if (this._userModel._motionManager.isFinished()) {
      const finished = this._active;
      this._active = null;
      this._events?.emit('motionFinish', { id: finished.id });
      return null;
    }
    return this._active;
  }
}

export class ExpressionController {
  constructor(events) {
    this._events = events;
    this._expressions = new Map();
    this._current = null;
    this._weight = 0;
    this._fadeSpeed = 4.5;
  }

  registerExpression(id, json, name = id) {
    const params = [];
    for (const p of json?.Parameters ?? []) {
      if (typeof p?.Id === 'string' && Number.isFinite(Number(p.Value))) {
        params.push({
          id: p.Id,
          value: Number(p.Value),
          blend: p.Blend === 'Add' || p.Blend === 'Multiply' ? p.Blend : 'Overwrite',
        });
      }
    }
    const fadeIn = Number.isFinite(Number(json?.FadeInTime)) ? Math.max(0.05, Number(json.FadeInTime)) : 0.22;
    const entry = { id, name, params, fadeIn };
    this._expressions.set(id, entry);
    return entry;
  }

  has(id) { return this._expressions.has(id); }
  listIds() { return [...this._expressions.keys()]; }
  get currentId() { return this._current?.id ?? null; }

  setExpression(id) {
    if (!id) { this.clearExpression(); return false; }
    const entry = this._expressions.get(id);
    if (!entry) return false;
    if (this._current?.id !== id) {
      this._current = entry;
      this._weight = 0;
      this._fadeSpeed = 1 / Math.max(0.06, entry.fadeIn);
      this._events?.emit('expressionChange', { id });
    }
    return true;
  }

  clearExpression() {
    if (this._current) {
      this._current = null;
      this._weight = 0;
      this._events?.emit('expressionChange', { id: null });
    }
  }

  applyParameters(entry, coreModel, paramIndex, weight = 1) {
    if (!entry) return;
    const w = clamp(weight, 0, 1);
    for (const p of entry.params) {
      const idx = paramIndex.get(p.id);
      if (idx === undefined) continue;
      const cur = coreModel.getParameterValueByIndex(idx);
      const min = coreModel.getParameterMinimumValue(idx);
      const max = coreModel.getParameterMaximumValue(idx);
      let target = p.value;
      if (p.blend === 'Add') target = cur + p.value;
      else if (p.blend === 'Multiply') target = cur * p.value;
      coreModel.setParameterValueByIndex(idx, clamp(cur + (target - cur) * w, min, max));
    }
  }

  update(coreModel, paramIndex, dt) {
    if (!this._current) return;
    this._weight = clamp(this._weight + dt * this._fadeSpeed, 0, 1);
    this.applyParameters(this._current, coreModel, paramIndex, this._weight);
  }

  getEntry(id) {
    return this._expressions.get(id) ?? null;
  }
}

export class HitTestHelper {
  static pointInDrawable(coreModel, drawableIndex, mx, my) {
    const count = coreModel.getDrawableVertexCount?.(drawableIndex) ?? 0;
    if (count < 3) return false;
    const verts = coreModel.getDrawableVertices?.(drawableIndex);
    if (!verts) return false;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      const vx = verts[i * 2], vy = verts[i * 2 + 1];
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vy < minY) minY = vy;
      if (vy > maxY) maxY = vy;
    }
    if (mx < minX || mx > maxX || my < minY || my > maxY) return false;
    const indices = coreModel.getDrawableVertexIndices?.(drawableIndex);
    if (!indices || indices.length < 3) return true;
    for (let t = 0; t + 2 < indices.length; t += 3) {
      const i0 = indices[t] * 2, i1 = indices[t + 1] * 2, i2 = indices[t + 2] * 2;
      const ax = verts[i0], ay = verts[i0 + 1];
      const bx = verts[i1], by = verts[i1 + 1];
      const cx = verts[i2], cy = verts[i2 + 1];
      const d1 = (mx - bx) * (ay - by) - (ax - bx) * (my - by);
      const d2 = (mx - cx) * (by - cy) - (bx - cx) * (my - cy);
      const d3 = (mx - ax) * (cy - ay) - (cx - ax) * (my - ay);
      const hasNeg = (d1 < 0) || (d2 < 0) || (d3 < 0);
      const hasPos = (d1 > 0) || (d2 > 0) || (d3 > 0);
      if (!(hasNeg && hasPos)) return true;
    }
    return false;
  }

  static pickTopDrawable(coreModel, mx, my) {
    if (!coreModel) return null;
    const count = coreModel.getDrawableCount?.() ?? 0;
    const orders = coreModel.getRenderOrders?.() ?? coreModel.getDrawableRenderOrders?.();
    const visible = [];
    for (let i = 0; i < count; i++) {
      const op = coreModel.getDrawableOpacity?.(i) ?? 1;
      const vis = coreModel.getDrawableDynamicFlagIsVisible ? coreModel.getDrawableDynamicFlagIsVisible(i) : true;
      if (vis && op > 0.03) visible.push({ idx: i, order: orders ? orders[i] : i });
    }
    visible.sort((a, b) => b.order - a.order);
    for (const { idx } of visible) {
      if (HitTestHelper.pointInDrawable(coreModel, idx, mx, my)) {
        const id = String(coreModel.getDrawableId?.(idx)?.getString?.() ?? coreModel._drawableIds?.[idx] ?? `Mesh_${idx}`);
        return { index: idx, id };
      }
    }
    return null;
  }
}

function createGlRenderer(userModel, gl, width, height, maskSize = 512) {
  const count = maskBufferCount(userModel._model.getDrawableMasks());
  const attempts = [
    { count, size: maskSize, precise: false },
    { count: 1, size: maskSize, precise: true },
    { count: 1, size: Math.min(256, maskSize), precise: true },
  ];
  let lastError;
  for (const attempt of attempts) {
    try {
      userModel.createRenderer(width, height, attempt.count);
      const renderer = userModel.getRenderer();
      renderer.setClippingMaskBufferSize(attempt.size);
      if (attempt.precise) renderer.useHighPrecisionMask(true);
      renderer.startUp(gl);
      if (renderer._offscreenClippingManager) {
        renderer._offscreenClippingManager.setClippingMaskBufferSize(attempt.size);
        const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
        try {
          for (const buf of renderer._offscreenMasks || []) {
            if (!buf.createRenderTarget(gl, attempt.size, attempt.size, prev)) throw Error('Offscreen mask failed');
          }
        } finally {
          gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
        }
      }
      const masks = renderer._drawableMasks;
      if (userModel._model.isUsingMasking() && (!Array.isArray(masks)
          || masks.length !== attempt.count || masks.some((b) => !b?.isValid()))) {
        throw Error('Mask allocation failed');
      }
      renderer.setIsPremultipliedAlpha(true);
      return renderer;
    } catch (e) {
      lastError = e;
      try { userModel.deleteRenderer(); } catch { /* ignore */ }
    }
  }
  throw new Error(`无法初始化 Live2D WebGL 遮罩：${lastError?.message ?? lastError}`);
}

export class Live2DModel {
  constructor({ canvas, gl, userModel, setting, renderer, paramIndex, partIndex, baseParams, baseParts, eyeBlinkNames, lipSyncNames }) {
    this.canvas = canvas;
    this.gl = gl;
    this.userModel = userModel;
    this.coreModel = userModel._model;
    this.setting = setting;
    this.renderer = renderer;
    this.paramIndex = paramIndex;
    this.partIndex = partIndex;
    this.baseParams = baseParams;
    this.baseParts = baseParts;
    this.eyeBlinkNames = eyeBlinkNames;
    this.lipSyncNames = lipSyncNames;
    this.events = new EventBus();
    this.time = new TimeManager();
    this.beforePhysics = new BeforePhysicsHook();
    this.overrides = new ParameterOverrideMap();
    this.motions = new MotionController(userModel, this.events);
    this.expressions = new ExpressionController(this.events);
    this.effects = new EffectController();
    this.matrix = new CubismMatrix44();
    this.textures = [];
    this.texturesReady = false;
    this.disposed = false;

    // CubismUserModel._model is CubismModel; raw Live2DCubismCore.Model (which holds .canvasinfo) is coreModel.getModel().
    const rawCore = typeof this.coreModel?.getModel === 'function' ? this.coreModel.getModel() : this.coreModel;
    const ci = rawCore?.canvasinfo ?? null;
    const ppu = (Number(ci?.PixelsPerUnit) > 0 ? Number(ci.PixelsPerUnit) : Number(this.coreModel?.getPixelsPerUnit?.())) || 1;
    const cwUnits = Number(ci?.CanvasWidth) > 0 ? Number(ci.CanvasWidth) / ppu : (Number(this.coreModel?.getCanvasWidth?.()) || 2);
    const chUnits = Number(ci?.CanvasHeight) > 0 ? Number(ci.CanvasHeight) / ppu : (Number(this.coreModel?.getCanvasHeight?.()) || 2);
    const oxPx = Number.isFinite(Number(ci?.CanvasOriginX)) ? Number(ci.CanvasOriginX) : (cwUnits * ppu) / 2;
    const oyPx = Number.isFinite(Number(ci?.CanvasOriginY)) ? Number(ci.CanvasOriginY) : (chUnits * ppu) / 2;
    this.canvasInfo = {
      widthUnits: cwUnits,
      heightUnits: chUnits,
      originXUnits: oxPx / ppu,
      originYUnits: oyPx / ppu,
      pixelWidth: cwUnits * ppu,
      pixelHeight: chUnits * ppu,
      pixelsPerUnit: ppu,
    };
    this._syncProjection();
  }

  /** Expose underlying Live2DCubismCore.Model for compatibility with CubismModel callers. */
  getModel() {
    return typeof this.coreModel?.getModel === 'function' ? this.coreModel.getModel() : this.coreModel;
  }

  _syncProjection() {
    const w = this.canvasInfo.widthUnits || 2;
    const h = this.canvasInfo.heightUnits || 2;
    const ox = -this.canvasInfo.originXUnits;
    const oy = this.canvasInfo.originYUnits;
    const sx = 2 / w;
    const sy = 2 / h;
    const tx = -1 - ox * sx;
    const ty = 1 - oy * sy;
    this.matrix.loadIdentity();
    this.matrix.scale(sx, sy);
    this.matrix.translateX(tx);
    this.matrix.translateY(ty);
  }

  restoreBaseState() {
    for (let i = 0; i < this.baseParams.length; i++) {
      this.coreModel.setParameterValueByIndex(i, this.baseParams[i]);
    }
    for (let i = 0; i < this.baseParts.length; i++) {
      this.coreModel.setPartOpacityByIndex(i, this.baseParts[i]);
    }
  }

  getParameterBounds(id) {
    const idx = this.paramIndex.get(id);
    if (idx === undefined) return null;
    return {
      index: idx,
      min: this.coreModel.getParameterMinimumValue(idx),
      max: this.coreModel.getParameterMaximumValue(idx),
      def: this.coreModel.getParameterDefaultValue(idx),
    };
  }

  setParameter(id, value) {
    const idx = this.paramIndex.get(id);
    if (idx === undefined || !Number.isFinite(value)) return false;
    const min = this.coreModel.getParameterMinimumValue(idx);
    const max = this.coreModel.getParameterMaximumValue(idx);
    this.coreModel.setParameterValueByIndex(idx, clamp(value, min, max));
    return true;
  }

  resize(width, height) {
    if (this.disposed) return;
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    try { this.renderer.setRenderTargetSize?.(w, h); } catch { /* optional */ }
    if (this.texturesReady) this.draw();
  }

  update(dt, draw = true) {
    if (this.disposed || !this.texturesReady) return;
    const step = this.time.update(dt);
    this.restoreBaseState();
    const activeMotion = this.motions.update(this.coreModel, this.partIndex, step);
    this.expressions.update(this.coreModel, this.paramIndex, step);
    this.overrides.apply(this.coreModel, this.paramIndex);
    this.beforePhysics.run(this, step);
    this.effects.update(
      this.coreModel,
      this.paramIndex,
      this.eyeBlinkNames,
      this.lipSyncNames,
      step,
      activeMotion?.owns ?? null,
    );
    try { this.userModel._physics?.evaluate(this.coreModel, step); } catch { /* optional */ }
    try { this.userModel._pose?.updateParameters(this.coreModel, step); } catch { /* optional */ }
    this.coreModel.update();
    if (draw) this.draw();
  }

  draw() {
    if (this.disposed || !this.texturesReady) return;
    const { gl, canvas } = this;
    const w = canvas.width, h = canvas.height;
    if (w < 1 || h < 1) return;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this._syncProjection();
    this.renderer.setMvpMatrix(this.matrix);
    this.renderer.setRenderState(gl.getParameter(gl.FRAMEBUFFER_BINDING), [0, 0, w, h]);
    this.renderer.drawModel();
  }

  ndcToModel(nx, ny) {
    const sx = this.matrix.getScaleX() || 1;
    const sy = this.matrix.getScaleY() || 1;
    const tx = this.matrix.getTranslateX();
    const ty = this.matrix.getTranslateY();
    return [(nx - tx) / sx, (ny - ty) / sy];
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.events.clear();
    this.beforePhysics.clear();
    this.overrides.clear();
    const { gl } = this;
    for (const tex of this.textures) {
      try { gl.deleteTexture(tex); } catch { /* ignore */ }
    }
    this.textures.length = 0;
    try { this.userModel.release(); } catch { /* ignore */ }
  }
}

export class ModelLoader {
  static async load({
    canvas,
    modelJson,
    mocBuffer,
    physicsJson = null,
    poseJson = null,
    textureUrls = [],
    loadImage,
    maxTextureSize = 0,
  }) {
    ensureCubismStarted();
    const glOpts = { alpha: true, premultipliedAlpha: true, antialias: true, preserveDrawingBuffer: true };
    const gl = canvas.getContext('webgl2', glOpts)
      || canvas.getContext('webgl', glOpts)
      || canvas.getContext('experimental-webgl', glOpts);
    if (!gl) throw new Error('当前环境无法创建 WebGL 上下文');

    const jsonBytes = new TextEncoder().encode(JSON.stringify(modelJson));
    const setting = new CubismModelSettingJson(jsonBytes.buffer, jsonBytes.byteLength);
    const userModel = new CubismUserModel();
    userModel.loadModel(mocBuffer, true);
    if (!userModel._model) throw new Error('moc3 模型数据加载失败');

    if (physicsJson) {
      const pBytes = new TextEncoder().encode(JSON.stringify(physicsJson));
      userModel.loadPhysics(pBytes.buffer, pBytes.byteLength);
    }
    if (poseJson) {
      const poseBytes = new TextEncoder().encode(JSON.stringify(poseJson));
      userModel.loadPose(poseBytes.buffer, poseBytes.byteLength);
    }

    const coreModel = userModel._model;
    const paramIndex = new Map();
    const baseParams = new Float32Array(coreModel.getParameterCount());
    for (let i = 0; i < baseParams.length; i++) {
      const rawId = coreModel.getParameterId?.(i);
      const name = typeof rawId?.getString === 'function' ? rawId.getString() : String(coreModel._parameterIds?.[i] ?? '');
      if (name) paramIndex.set(name, i);
      baseParams[i] = coreModel.getParameterValueByIndex(i);
    }

    const partIndex = new Map();
    const baseParts = new Float32Array(coreModel.getPartCount());
    for (let i = 0; i < baseParts.length; i++) {
      const rawId = coreModel.getPartId?.(i);
      const name = typeof rawId?.getString === 'function' ? rawId.getString() : String(coreModel._partIds?.[i] ?? '');
      if (name) partIndex.set(name, i);
      baseParts[i] = coreModel.getPartOpacityByIndex(i);
    }

    const eyeBlinkIds = [];
    const eyeBlinkNames = [];
    for (let i = 0; i < setting.getEyeBlinkParameterCount(); i++) {
      const id = setting.getEyeBlinkParameterId(i);
      eyeBlinkIds.push(id);
      const name = typeof id?.getString === 'function' ? id.getString() : String(id || '');
      if (name) eyeBlinkNames.push(name);
    }
    const lipSyncIds = [];
    const lipSyncNames = [];
    for (let i = 0; i < setting.getLipSyncParameterCount(); i++) {
      const id = setting.getLipSyncParameterId(i);
      lipSyncIds.push(id);
      const name = typeof id?.getString === 'function' ? id.getString() : String(id || '');
      if (name) lipSyncNames.push(name);
    }

    const renderer = createGlRenderer(userModel, gl, canvas.width || 512, canvas.height || 512, 512);
    const shader = CubismShaderManager_WebGL.getInstance().getShader(gl);
    if (shader) {
      shader.loadShader = (url) => Promise.resolve(SHADERS[String(url).split('/').pop()] ?? '');
    }
    const shaderReady = renderer.loadShaders?.('https://figure.local/shaders/');
    if (shaderReady && typeof shaderReady.then === 'function') await shaderReady;
    if (shader && '_isShaderLoaded' in shader) {
      for (let spin = 0; spin < 8 && !shader._isShaderLoaded; spin++) {
        await Promise.resolve();
      }
    }

    const model = new Live2DModel({
      canvas,
      gl,
      userModel,
      setting,
      renderer,
      paramIndex,
      partIndex,
      baseParams,
      baseParts,
      eyeBlinkNames,
      lipSyncNames,
    });
    model._eyeBlinkIds = eyeBlinkIds;
    model._lipSyncIds = lipSyncIds;

    const gpuMax = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    const texCap = maxTextureSize > 0 ? Math.min(maxTextureSize, gpuMax) : gpuMax;
    const doc = canvas.ownerDocument;

    for (let i = 0; i < textureUrls.length; i++) {
      const img = await loadImage(textureUrls[i]);
      if (model.disposed) return model;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      let src = img;
      if (Math.max(w, h) > texCap) {
        const k = texCap / Math.max(w, h);
        w = Math.max(1, Math.round(w * k));
        h = Math.max(1, Math.round(h * k));
        const off = doc.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        src = off;
      }
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      const pot = isPOT(w) && isPOT(h);
      if (pot) gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, pot ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      renderer.bindTexture(i, tex);
      model.textures.push(tex);
    }

    userModel.setInitialized(true);
    model.texturesReady = true;
    return model;
  }
}
