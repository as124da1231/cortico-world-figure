/**
 * BongoCat 纯数据配置归一化与原生鼠标/键位数学辅助（零 SDK 依赖，供打包器、服务端与运行期共用）。
 */
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export const BONGO_EXPR_AXIS = 'bongoexpr';
export const BONGO_EXPR_NONE = 'bongoexprdefault';

export function normalizeBongoSettings(raw = {}) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const placement = ['pin', 'floor', 'free'].includes(s.placement) ? s.placement : 'pin';
  const snap = s.snapEdges && typeof s.snapEdges === 'object' ? s.snapEdges : {};
  const windowTop = Boolean(snap.windowTop ?? s.windowSnap);
  const screenSides = Boolean(snap.screenSides);
  const scale = Number.isFinite(Number(s.scale)) ? clamp(Number(s.scale), 0.5, 2.5) : 1;
  const rb = s.randomBehavior && typeof s.randomBehavior === 'object' ? s.randomBehavior : {};
  const rbMode = ['off', 'expressions', 'motions', 'both'].includes(rb.mode) ? rb.mode : 'off';
  const intervalSec = Number.isFinite(Number(rb.intervalSec)) ? clamp(Math.round(Number(rb.intervalSec)), 5, 600) : 30;
  const snapPose = typeof s.snapPose === 'string' ? s.snapPose.trim().slice(0, 64) : '';
  const clickPool = Array.isArray(s.clickPool)
    ? [...new Set(s.clickPool.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()))]
    : [];
  const mouseMirrorX = Boolean(s.mouseMirrorX ?? s.mouseMirror);
  const mouseMirrorY = Boolean(s.mouseMirrorY);
  const ignorePointer = Boolean(s.ignorePointer);
  return {
    placement,
    snapEdges: { windowTop, screenSides },
    snapPose,
    mirror: Boolean(s.mirror),
    mouseMirrorX,
    mouseMirrorY,
    ignorePointer,
    scale,
    idleThrottle: s.idleThrottle !== false,
    workTyping: s.workTyping !== false,
    randomBehavior: { mode: rbMode, intervalSec },
    clickPool,
  };
}

/** Step smoothed cursor toward target retaining 0.75 distance per 60 FPS frame (snap < 0.5px). */
export function stepCursorSmooth(current, target, dt) {
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y)) return current;
  if (!current) return { x: target.x, y: target.y };
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  if (Math.hypot(dx, dy) < 0.5) return { x: target.x, y: target.y };
  const frames = clamp((Number.isFinite(dt) && dt > 0 ? dt : 1 / 60) * 60, 0.05, 6);
  const factor = 1 - Math.pow(0.75, frames);
  return { x: current.x + dx * factor, y: current.y + dy * factor };
}

/** Map normalized [-1, 1] value around parameter default (`def`), matching ayangweb/BongoCat set_normalized_parameter. */
export function mapNormalizedBongoParam(bounds, normalized) {
  if (!bounds) return 0;
  const v = clamp(normalized, -1, 1);
  const def = Number.isFinite(bounds.def) ? bounds.def : (bounds.min + bounds.max) / 2;
  return v >= 0 ? def + (bounds.max - def) * v : def + (def - bounds.min) * v;
}

/**
 * Compute BongoCat 7-parameter values from cursor & stage bounds.
 *
 * Screen-space tracking convention (with automatic horizontal scene-mirror & `.moc3` deformer sign compensation):
 * - Default (`mouseMirrorX: false`, `mouseMirrorY: false`): same-direction tracking on screen —
 *   moving the cursor right/up on screen moves the cat's paw, head, and gaze right/up on screen,
 *   regardless of whether `mirror` (`scaleX(-1)`) is enabled or how the `.moc3` parameter polarity was rigged.
 * - `mouseMirrorX: true`: flips horizontal tracking to classic BongoCat "face-to-face" opposite mode.
 * - `mouseMirrorY: true`: flips vertical tracking.
 */
export function computeBongoMouseParams(
  cursor,
  bounds,
  paramBounds,
  {
    mirror = false,
    mouseMirrorX,
    mouseMirror = false,
    mouseMirrorY = false,
    ignorePointer = false,
    axisSigns = null,
  } = {},
) {
  if (ignorePointer || !cursor || !bounds || !(bounds.W > 0) || !(bounds.H > 0)) return null;
  const xRatio = clamp(cursor.x / bounds.W, 0, 1);
  const yRatio = clamp(cursor.y / bounds.H, 0, 1);
  const flipX = Boolean(mouseMirrorX ?? mouseMirror);
  const flipY = Boolean(mouseMirrorY);

  let screenNx = 2 * xRatio - 1;
  let screenNy = 1 - 2 * yRatio;
  if (flipX) screenNx = -screenNx;
  if (flipY) screenNy = -screenNy;

  // Compensate CSS scaleX(-1) scene mirror so visual screen direction stays true to screenNx.
  const canvasNx = mirror ? -screenNx : screenNx;
  const canvasNy = screenNy;

  const signOf = (id) => {
    const v = axisSigns instanceof Map ? axisSigns.get(id) : axisSigns?.[id];
    return v === -1 ? -1 : 1;
  };
  const out = {};
  const writeAxis = (id, canvasNorm) => {
    const b = paramBounds.get(id);
    if (!b) return;
    out[id] = mapNormalizedBongoParam(b, canvasNorm * signOf(id));
  };

  writeAxis('ParamMouseX', canvasNx);
  writeAxis('ParamMouseY', canvasNy);
  writeAxis('ParamAngleX', canvasNx);
  writeAxis('ParamAngleY', canvasNy);
  writeAxis('ParamEyeBallX', canvasNx);
  writeAxis('ParamEyeBallY', canvasNy);

  const zBounds = paramBounds.get('ParamAngleZ');
  if (zBounds) {
    out.ParamAngleZ = mapNormalizedBongoParam(zBounds, clamp(-canvasNx * canvasNy * signOf('ParamAngleZ'), -1, 1));
  }
  return out;
}

/** Compute percentage rect for narrow legacy key overlays (`offset = width < height ? (height - width) / 2 : 0`). */
export function bongoKeyOverlayLayout(asset) {
  if (!asset || !(asset.w > 0) || !(asset.h > 0)) {
    return { leftPct: 0, topPct: 0, widthPct: 100, heightPct: 100 };
  }
  if (asset.w < asset.h) {
    const offsetPx = (asset.h - asset.w) / 2;
    const fullW = asset.w + offsetPx * 2;
    return {
      leftPct: (offsetPx / fullW) * 100,
      topPct: 0,
      widthPct: (asset.w / fullW) * 100,
      heightPct: 100,
    };
  }
  return { leftPct: 0, topPct: 0, widthPct: 100, heightPct: 100 };
}

/**
 * Probe .moc3 mesh vertex displacements (min -> max) at load time so both standard Live2D models
 * (+max = right/up) and reverse-rigged models (+max = left or +max = down) map accurately to screen directions.
 */
export function calibrateBongoAxisSigns(model, paramBounds) {
  const signs = {
    ParamMouseX: 1,
    ParamMouseY: 1,
    ParamAngleX: 1,
    ParamAngleY: 1,
    ParamEyeBallX: 1,
    ParamEyeBallY: 1,
    ParamAngleZ: 1,
  };
  const core = model?.coreModel;
  const count = core?.getDrawableCount?.() ?? 0;
  if (!core || count < 1 || typeof core.update !== 'function') return signs;

  const orders = core.getRenderOrders?.() ?? core.getDrawableRenderOrders?.();
  const orderPairs = Array.from({ length: count }, (_, idx) => ({ idx, order: orders ? orders[idx] : idx }))
    .sort((a, b) => a.order - b.order);
  const frontWeight = new Float32Array(count);
  for (let rank = 0; rank < orderPairs.length; rank++) {
    frontWeight[orderPairs[rank].idx] = 0.15 + 0.85 * Math.pow((rank + 1) / count, 2);
  }

  const sampleCentroids = (paramIndex, value) => {
    model.restoreBaseState();
    core.setParameterValueByIndex(paramIndex, value);
    core.update();
    const snap = new Map();
    for (let i = 0; i < count; i++) {
      const op = core.getDrawableOpacity?.(i) ?? 1;
      const vis = core.getDrawableDynamicFlagIsVisible ? core.getDrawableDynamicFlagIsVisible(i) : true;
      if (!vis || op <= 0.02) continue;
      const vCount = core.getDrawableVertexCount?.(i) ?? 0;
      const verts = core.getDrawableVertices?.(i);
      if (vCount < 1 || !verts || verts.length < vCount * 2) continue;
      let sx = 0, sy = 0;
      for (let v = 0; v < vCount; v++) {
        sx += verts[v * 2];
        sy += verts[v * 2 + 1];
      }
      snap.set(i, { mx: sx / vCount, my: sy / vCount, op });
    }
    return snap;
  };

  try {
    for (const [id, axis] of [
      ['ParamMouseX', 'x'],
      ['ParamMouseY', 'y'],
      ['ParamEyeBallX', 'x'],
      ['ParamEyeBallY', 'y'],
      ['ParamAngleX', 'x'],
      ['ParamAngleY', 'y'],
    ]) {
      const b = paramBounds.get(id);
      if (!b || !(b.max > b.min)) continue;
      const minSnap = sampleCentroids(b.index, b.min);
      const maxSnap = sampleCentroids(b.index, b.max);
      let weightedSum = 0;
      let totalWeight = 0;
      for (const [idx, pMin] of minSnap) {
        const pMax = maxSnap.get(idx);
        if (!pMax) continue;
        const dx = pMax.mx - pMin.mx;
        const dy = pMax.my - pMin.my;
        const mag = Math.hypot(dx, dy);
        if (mag < 1e-4) continue;
        const w = mag * frontWeight[idx] * pMax.op;
        weightedSum += (axis === 'x' ? dx : dy) * w;
        totalWeight += w;
      }
      if (totalWeight > 1e-5 && Math.abs(weightedSum / totalWeight) > 1e-4) {
        signs[id] = weightedSum >= 0 ? 1 : -1;
      }
    }
  } catch {
    // Keep standard +1 fallback if mock or custom core omits vertex queries.
  } finally {
    try {
      model.restoreBaseState();
      core.update();
    } catch { /* ignore */ }
  }
  return signs;
}

