/**
 * Figure 受管身体层：直接基于包内自带的 `./pet-body.js` 实例化，不依赖宿主传入的 `opts.kit`。
 * 支持独立开关控制正面朝向、呼吸缩放、拖拽反馈、默认粒子、脚底阴影，
 * 以及「默认底边 / 自由落点 / 定点挂件」与「可选贴靠边（窗口顶沿 / 屏幕左右侧边）+ 可选贴靠姿态」正交组合。
 */
import { createBody, DRAG_FEEDBACK_BASE, nextHandlingBlend } from './pet-body.js';

export { DRAG_FEEDBACK_BASE, nextHandlingBlend };

export const PLACEMENT_MODES = ['floor', 'free', 'pin'];
export const RANDOM_BEHAVIOR_MODES = ['off', 'expressions', 'motions', 'both'];

export function normalizePlacement(value) {
  if (value === 'free' || value === 'pin') return value;
  return 'floor';
}

export function normalizeWindowSnap(value, legacyPlacement) {
  if (typeof value === 'boolean') return value;
  return legacyPlacement === 'windows';
}

export function normalizeSnapEdges(snapEdges, windowSnap, legacyPlacement) {
  const raw = snapEdges && typeof snapEdges === 'object' ? snapEdges : {};
  const windowTop = typeof raw.windowTop === 'boolean'
    ? raw.windowTop
    : normalizeWindowSnap(windowSnap, legacyPlacement);
  const screenSides = Boolean(raw.screenSides);
  return { windowTop, screenSides };
}

export function normalizeSnapPose(value) {
  if (typeof value !== 'string') return '';
  const clean = value.trim().slice(0, 48);
  return /^[a-z0-9][a-z0-9_-]{0,47}$/i.test(clean) ? clean : '';
}

export function normalizeIdleThrottle(value, fallback = false) {
  return typeof value === 'boolean' ? value : Boolean(fallback);
}

export function normalizeRandomBehavior(value) {
  const raw = value && typeof value === 'object' ? value : {};
  const mode = RANDOM_BEHAVIOR_MODES.includes(raw.mode) ? raw.mode : 'off';
  const sec = Number(raw.intervalSec);
  const intervalSec = Number.isFinite(sec) ? Math.min(600, Math.max(5, Math.round(sec))) : 30;
  return { mode, intervalSec };
}

export function normalizeGroundShadow(value) {
  return value !== false;
}

export function normalizeDragFeedback(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1.5, Math.max(0, Math.round(n * 100) / 100)) : 1;
}

export function createManagedFigureBody(host, opts, {
  fixedFacing = false,
  breathingScale = true,
  dragFeedback,
  groundShadow = true,
  kitParticles = true,
  placement = 'floor',
  windowSnap,
  snapEdges,
  snapPose = '',
} = {}) {
  const rawPlacement = placement;
  const mode = normalizePlacement(rawPlacement);
  const edges = normalizeSnapEdges(snapEdges, windowSnap, rawPlacement);
  const effectiveWindowTop = mode !== 'pin' && edges.windowTop;
  const effectiveScreenSides = edges.screenSides;
  const poseWord = normalizeSnapPose(snapPose);
  const normalizedDrag = dragFeedback === undefined ? undefined : normalizeDragFeedback(dragFeedback);

  const body = createBody(host, {
    ...opts,
    fixedFacing: Boolean(fixedFacing),
    breathingScale: breathingScale !== false,
    dragFeedback: normalizedDrag,
    groundShadow: normalizeGroundShadow(groundShadow),
    kitParticles: kitParticles !== false,
    ground: mode === 'free' || mode === 'pin' ? 'free' : 'floor',
    pinPlacement: mode === 'pin',
    windowLedges: effectiveWindowTop,
    ...(mode === 'pin' ? { roam: 'off' } : {}),
  });

  let sideDocked = null;
  let poseApplied = false;
  let wasDragging = false;

  const checkScreenSideSnap = () => {
    if (!effectiveScreenSides) return false;
    const b = host.bounds?.() ?? { W: 800, S: 1 };
    const S = Number.isFinite(b.S) && b.S > 0 ? b.S : 1;
    const W = Number(b.W) || 800;
    const l = body.layout();
    if (!l || l.mode === 'drag') return false;
    const leftDist = l.box.x;
    const rightDist = W - (l.box.x + l.box.w);
    const thresh = 28 * S;
    if (leftDist <= thresh) {
      const targetX = l.x - leftDist + 4 * S;
      body.place(targetX, fixedFacing ? 1 : 1, l.y);
      body.set({ hold: 3600 });
      sideDocked = 'left';
      return true;
    }
    if (rightDist <= thresh) {
      const targetX = l.x + rightDist - 4 * S;
      body.place(targetX, fixedFacing ? 1 : -1, l.y);
      body.set({ hold: 3600 });
      sideDocked = 'right';
      return true;
    }
    return false;
  };

  const syncDockPose = () => {
    if (!poseWord) return;
    const l = body.layout();
    if (l.mode === 'drag') {
      if (poseApplied) {
        poseApplied = false;
      }
      sideDocked = null;
      return;
    }
    const b = host.bounds?.() ?? { floorY: 600 };
    const onWindowLedge = effectiveWindowTop && mode !== 'pin'
      && l.mode !== 'air' && Number.isFinite(l.y) && Math.abs(l.y - b.floorY) > 6
      && (b.ledges ?? []).some((lg) => Math.abs(lg.y - l.y) <= 4 && l.x >= lg.x0 - 8 && l.x <= lg.x1 + 8);
    const docked = Boolean(sideDocked || onWindowLedge);
    if (docked && !poseApplied && l.mode === 'idle') {
      poseApplied = true;
      body.do(poseWord);
    } else if (!docked && poseApplied) {
      poseApplied = false;
      if (poseWord === 'sit' || poseWord === 'sleep') body.do('stand');
      else body.do('neutral');
    }
  };

  const basePointer = body.pointer.bind(body);
  body.pointer = (type, p) => {
    if (type === 'down') wasDragging = false;
    const draggingBefore = body.layout().mode === 'drag';
    basePointer(type, p);
    if (type === 'move' && (draggingBefore || body.layout().mode === 'drag')) {
      wasDragging = true;
      sideDocked = null;
    }
    if (type === 'up' && (wasDragging || draggingBefore)) {
      wasDragging = false;
      checkScreenSideSnap();
    }
  };

  const baseDrop = body.drop.bind(body);
  body.drop = (p) => {
    sideDocked = null;
    baseDrop(p);
    checkScreenSideSnap();
  };

  const baseStep = body.step.bind(body);
  body.step = (dt, draw = true) => {
    baseStep(dt, draw);
    if (poseWord) syncDockPose();
  };

  if (mode === 'pin') {
    const baseSet = body.set.bind(body);
    body.set = (state) => baseSet(state && typeof state === 'object' ? { ...state, roam: 'off' } : state);
  }
  return body;
}
