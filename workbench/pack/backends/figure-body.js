/**
 * Figure 受管身体层：直接基于包内自带的 `./pet-body.js` 源码级启停能力实例化，不依赖宿主传入的 `opts.kit`，
 * 也不在外层套 `step / place / pointer / set` 猴子补丁。
 *
 * 支持源码级「1 总 + 3 子」外框物理门控（`shellPhysics` 总开关 + `breathingScale` / `dragFeedback` / `cartoonExtras`）、
 * 原生动作/表情自动让权（`nativeMotions` / `nativeExpressions`）、词条双通道门禁（`disabledWords` / `idleDisabledWords`）、
 * 统一待机随机调度（`randomBehavior`）、桌面落点与边缘贴靠（`windowLedges` / `screenSides` / `snapPose`）及原生阴影贴合。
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

export function normalizeShellPhysics(value) {
  return value !== false;
}

export function normalizeCartoonExtras(value, fallback = false) {
  return typeof value === 'boolean' ? value : Boolean(fallback);
}

export function normalizeDragFeedback(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(1.5, Math.max(0, Math.round(n * 100) / 100)) : 1;
}

export function createManagedFigureBody(host, opts, {
  fixedFacing = false,
  shellPhysics = true,
  breathingScale = true,
  dragFeedback,
  cartoonExtras,
  eyeSwapBlink,
  mouthOscillation,
  groundShadow = true,
  kitParticles = true,
  placement = 'floor',
  windowSnap,
  snapEdges,
  snapPose = '',
  standMode = false,
  lockFrontFacing = false,
  gazeMode = 'cursor',
  nativeMotions,
  nativeExpressions,
  disabledWords,
  idleDisabledWords,
  randomBehavior,
  onWordTrigger,
} = {}) {
  const rawPlacement = placement;
  const mode = normalizePlacement(rawPlacement);
  const edges = normalizeSnapEdges(snapEdges, windowSnap, rawPlacement);
  const effectiveWindowTop = mode !== 'pin' && edges.windowTop;
  const effectiveScreenSides = edges.screenSides;
  const poseWord = normalizeSnapPose(snapPose);
  const normalizedDrag = dragFeedback === undefined ? undefined : normalizeDragFeedback(dragFeedback);
  const resolvedCartoonExtras = cartoonExtras === undefined ? true : Boolean(cartoonExtras);

  return createBody(host, {
    ...opts,
    fixedFacing: Boolean(fixedFacing),
    shellPhysics: normalizeShellPhysics(shellPhysics),
    breathingScale: breathingScale !== false,
    dragFeedback: normalizedDrag,
    cartoonExtras: resolvedCartoonExtras,
    eyeSwapBlink: eyeSwapBlink === undefined ? resolvedCartoonExtras : Boolean(eyeSwapBlink),
    mouthOscillation: mouthOscillation === undefined ? resolvedCartoonExtras : Boolean(mouthOscillation),
    groundShadow: normalizeGroundShadow(groundShadow),
    kitParticles: kitParticles !== false,
    ground: mode === 'free' || mode === 'pin' ? 'free' : 'floor',
    pinPlacement: mode === 'pin',
    windowLedges: effectiveWindowTop,
    screenSides: effectiveScreenSides,
    snapPose: poseWord,
    standMode: Boolean(standMode) || mode === 'pin',
    lockFrontFacing: Boolean(lockFrontFacing),
    gazeMode,
    nativeMotions,
    nativeExpressions,
    disabledWords,
    idleDisabledWords,
    randomBehavior: randomBehavior ? normalizeRandomBehavior(randomBehavior) : undefined,
    onWordTrigger,
    ...(mode === 'pin' || standMode ? { roam: 'off' } : {}),
  });
}
