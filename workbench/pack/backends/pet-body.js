/**
 * Clean-room MIT implementation of the controllable figure stage & kinematics container.
 * Copyright (c) 2026 as124da1231. Released under the MIT License.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const ANCHOR_X = 128;
const FOOT_Y = 256;
const EDGE_MARGIN = 8;
const DEFAULT_BOX = [20, 12, 236, 256];
const DEFAULT_HITS = [[128, 128, 108]];
const DEFAULT_ANCHORS = {
  gaze: [140, 117],
  tear: [166, 136],
  z: [196, 40],
  hearts: [90, 175, 34],
  bubble: [128, 0],
};

export const DRAG_FEEDBACK_BASE = 0.75;

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round1 = (n) => Math.round(n * 10) / 10;
const mix = (a, b, t) => a + (b - a) * t;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const randRange = (lo, hi) => lo + Math.random() * (hi - lo);
const smoothStep = (t) => t * t * (3 - 2 * t);
const pulseWindow = (t, rise, fall) =>
  smoothStep(clamp(t / rise, 0, 1)) * (1 - smoothStep(clamp((t - fall) / (1 - fall), 0, 1)));

export function nextHandlingBlend(mode, current = 0, dt = 1 / 60) {
  const prev = Number.isFinite(current) ? clamp(current, 0, 1) : 0;
  if (mode === 'drag' || mode === 'air' || mode === 'land' || (mode === 'dizzy' && prev > 0.01)) {
    return 1;
  }
  const step = Math.max(0, Number(dt) || 0);
  const next = prev * Math.exp(-14 * step);
  return next < 1e-4 ? 0 : next;
}

export const KIT_EXPRESSIONS = [
  'neutral', 'happy', 'wink', 'love', 'shy', 'surprised', 'angry', 'sad',
  'sleepy', 'thinking', 'smug', 'pout', 'worried', 'determined', 'flustered',
  'scared', 'excited', 'cry', 'confused',
];

export const KIT_MOTIONS = [
  'stand', 'jump', 'hop', 'look', 'turn', 'nod', 'shake', 'spin',
  'sit', 'sleep', 'dizzy', 'walk', 'run', 'wave', 'bow', 'shiver', 'flap', 'dance',
];

const SYNTH_FACE_TONES = {
  happy: 'happy', wink: 'wink', love: 'love', surprised: 'surprised',
  angry: 'angry', sad: 'sad', shy: 'shy', sleepy: 'yawn',
  smug: 'wink', worried: 'hmm', determined: 'pop', flustered: 'shy',
  scared: 'surprised', excited: 'sparkle', cry: 'sad', confused: 'hmm',
};

const STUNT_WORDS = new Set([
  'jump', 'hop', 'flap', 'shiver', 'nod', 'shake', 'wave', 'bow', 'spin', 'dance', 'dizzy',
]);

const ACTIVE_TRAVEL_MODES = new Set(['drag', 'air', 'crouch', 'land', 'walk', 'run', 'dance']);

function ringEye(overrides = {}) {
  return { shape: 'ring', rx: 16, ry: 16, ...overrides };
}

export const FACES = {
  neutral: { label: '平静', f: () => ({ gap: [50, 50], eyes: [ringEye(), ringEye()] }) },
  happy: { label: '开心', f: () => ({ gap: [58, 58], eyes: [{ shape: 'up' }, { shape: 'up' }], blush: 0.45 }) },
  wink: { label: '眨眼', f: () => ({ gap: [56, 52], eyes: [ringEye(), { shape: 'up' }] }) },
  love: {
    label: '喜欢',
    f: (t = 0) => {
      const s = 0.8 + 0.08 * Math.sin(t * 9);
      return { gap: [56, 56], eyes: [{ shape: 'heart', s }, { shape: 'heart', s }], blush: 0.7, emit: 'heart' };
    },
  },
  shy: {
    label: '害羞',
    f: () => ({
      gap: [40, 40],
      eyes: [ringEye({ rx: 13, ry: 12, dx: -3, dy: 5 }), ringEye({ rx: 13, ry: 12, dx: -3, dy: 5 })],
      blush: 1,
      lookLock: true,
    }),
  },
  surprised: { label: '惊讶', f: () => ({ gap: [62, 62], eyes: [ringEye({ rx: 20, ry: 21 }), ringEye({ rx: 20, ry: 21 })] }) },
  angry: { label: '生气', f: () => ({ gap: [36, 36], eyes: [ringEye({ ry: 11, dy: 4 }), ringEye({ ry: 11, dy: 4 })], shake: true }) },
  sad: { label: '难过', f: () => ({ gap: [34, 40], eyes: [ringEye({ ry: 14, dy: 4 }), ringEye({ ry: 14, dy: 4 })], emit: 'tear' }) },
  sleepy: {
    label: '犯困',
    f: (t = 0) => {
      const cycle = ((t % 4.2) / 1.6);
      const y = cycle < 1 ? Math.sin(Math.PI * cycle) ** 2 : 0;
      const ry = 10 - 5 * y;
      return { gap: [50 + 14 * y, 50 + 14 * y], eyes: [{ shape: 'lid', ry }, { shape: 'lid', ry }] };
    },
  },
  sleep: {
    label: '睡着',
    f: (t = 0) => {
      const g = 40 + 6 * Math.sin(t * 1.7);
      return { gap: [g, g], eyes: [{ shape: 'down' }, { shape: 'down' }], emit: 'z' };
    },
  },
  dizzy: {
    label: '晕乎',
    f: (t = 0) => ({
      gap: [54 + 5 * Math.sin(t * 5), 48],
      eyes: [{ shape: 'spiral', rot: t * 7 }, { shape: 'spiral', rot: t * 7 + 1.4 }],
    }),
  },
  dragged: {
    label: '被拎起',
    f: (t = 0) => {
      const g = 55 + 3 * Math.sin(t * 22);
      return { gap: [g, g], eyes: [{ shape: 'gt' }, { shape: 'lt' }] };
    },
  },
  content: {
    label: '惬意',
    f: (_t = 0, st) => {
      const d = st?.drowse ?? 0;
      const eye = d > 0.7 ? { shape: 'down' } : { shape: 'lid', ry: 13.5 - 10 * d };
      return { gap: [46, 46], eyes: [eye, { ...eye }] };
    },
  },
  waking: {
    label: '醒来',
    f: (_t = 0, st) => {
      const mt = st?.modeT ?? 1;
      const k = clamp(mt / 0.5, 0, 1);
      const y = mt > 0.5 ? Math.sin(clamp((mt - 0.5) / 0.9, 0, 1) * Math.PI) : 0;
      const ry = Math.max(0, 10 * k * (1 - 0.7 * y));
      return { gap: [50 + 12 * y, 50 + 12 * y], eyes: [{ shape: 'lid', ry }, { shape: 'lid', ry }] };
    },
  },
  squeeze: { label: '回神', f: () => ({ gap: [44, 44], eyes: [{ shape: 'lid', ry: 0 }, { shape: 'lid', ry: 0 }] }) },
  listening: { label: '倾听', f: () => ({ gap: [44, 44], eyes: [ringEye({ rx: 17, ry: 18, dy: -1 }), ringEye({ rx: 17, ry: 18, dy: -1 })] }) },
  thinking: { label: '思考', f: () => ({ gap: [46, 46], eyes: [ringEye({ rx: 14, ry: 15, dx: 3, dy: -4 }), ringEye({ rx: 14, ry: 15, dx: 3, dy: -4 })] }) },
  run: {
    label: '冲刺',
    f: (t = 0) => {
      const g = 55 + 4 * Math.sin(t * 16);
      return { gap: [g, g], eyes: [ringEye(), ringEye()] };
    },
  },
  smug: { label: '得意', f: () => ({ gap: [52, 46], eyes: [{ shape: 'lid', ry: 8, dx: 4 }, { shape: 'lid', ry: 8, dx: 4 }], blush: 0.25 }) },
  pout: { label: '嘟嘴', f: () => ({ gap: [28, 28], eyes: [ringEye({ rx: 14, ry: 13 }), ringEye({ rx: 14, ry: 13 })], blush: 0.6, lookAt: [-5, -1] }) },
  worried: { label: '担心', f: () => ({ gap: [40, 44], eyes: [ringEye({ ry: 17, dy: 2 }), ringEye({ ry: 17, dy: 2 })] }) },
  determined: { label: '认真', f: () => ({ gap: [42, 42], eyes: [ringEye({ ry: 13, dy: 1 }), ringEye({ ry: 13, dy: 1 })] }) },
  flustered: {
    label: '慌张',
    f: (t = 0) => ({ gap: [50 + 3 * Math.sin(t * 22), 48], eyes: [{ shape: 'gt' }, { shape: 'lt' }], blush: 1 }),
  },
  scared: { label: '害怕', f: () => ({ gap: [38, 38], eyes: [ringEye({ rx: 18, ry: 19 }), ringEye({ rx: 18, ry: 19 })], shake: true }) },
  excited: { label: '期待', f: () => ({ gap: [60, 60], eyes: [ringEye({ rx: 18, ry: 19, dy: -1 }), ringEye({ rx: 18, ry: 19, dy: -1 })], blush: 0.4 }) },
  cry: {
    label: '大哭',
    f: (t = 0) => {
      const g = 36 + 6 * Math.abs(Math.sin(t * 9));
      return { gap: [g, g], eyes: [{ shape: 'lid', ry: 0 }, { shape: 'lid', ry: 0 }], emit: 'tears' };
    },
  },
  bowing: { label: '鞠躬', f: () => ({ gap: [48, 48], eyes: [{ shape: 'lid', ry: 0 }, { shape: 'lid', ry: 0 }] }) },
  confused: { label: '疑惑', f: () => ({ gap: [44, 40], eyes: [ringEye(), ringEye({ rx: 14, ry: 11 })] }) },
};

const STAGE_STYLE_CSS = `
:root{--fig-shadow:rgba(24,20,34,.14);--fig-tear:#58acf0;--fig-heart:#f0567a;--fig-dust:#a39db0;--fig-mark:#00a870}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--fig-shadow:rgba(0,0,0,.32);--fig-tear:#6bbdf7;--fig-heart:#ff6f93;--fig-dust:#5b6472;--fig-mark:#2fd59b}}
:root[data-theme="dark"]{--fig-shadow:rgba(0,0,0,.32);--fig-tear:#6bbdf7;--fig-heart:#ff6f93;--fig-dust:#5b6472;--fig-mark:#2fd59b}
svg.kit{position:absolute;inset:0;width:100%;height:100%;display:block;overflow:visible;pointer-events:none;user-select:none}
svg.kit > .shadow{fill:var(--fig-shadow)}
svg.kit .p-heart{stroke:var(--fig-heart);fill:none;stroke-width:4.5;stroke-linejoin:round;stroke-linecap:round}
svg.kit .p-tear{fill:var(--fig-tear)}
svg.kit .p-dust{stroke:var(--fig-dust);fill:none;stroke-width:2}
svg.kit .p-mark{stroke:var(--fig-mark);fill:none;stroke-linecap:round;stroke-linejoin:round}
`;

const HEART_PATH = 'M0 13C-7 7 -18 1 -18 -6C-18 -14 -8 -17 0 -9C8 -17 18 -14 18 -6C18 1 7 7 0 13Z';
const TEAR_PATH = 'M0 -8C4 -2 5.5 0.5 5.5 3.5A5.5 5.5 0 0 1 -5.5 3.5C-5.5 0.5 -4 -2 0 -8Z';

export function createBody(host, opts = {}) {
  let figure = opts.figure ?? { draw() {} };
  const doc = host.root.ownerDocument;
  const customWords = opts.words && typeof opts.words === 'object' ? opts.words : {};

  const styleEl = doc.createElement('style');
  styleEl.textContent = STAGE_STYLE_CSS + (opts.css ?? '');
  (doc.head ?? host.root).appendChild(styleEl);

  const skinStyleEl = doc.createElement('style');
  (doc.head ?? host.root).appendChild(skinStyleEl);

  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'kit');
  svg.setAttribute('aria-hidden', 'true');

  const shadowEl = doc.createElementNS(SVG_NS, 'ellipse');
  shadowEl.setAttribute('class', 'shadow');
  shadowEl.setAttribute('cx', '0');
  shadowEl.setAttribute('cy', '0');
  shadowEl.setAttribute('rx', '0');
  shadowEl.setAttribute('ry', '0');

  const artG = doc.createElementNS(SVG_NS, 'g');
  const fxG = doc.createElementNS(SVG_NS, 'g');
  svg.append(shadowEl, artG, fxG);
  host.root.appendChild(svg);

  const startCfg = host.start ?? {};
  let skin = startCfg.skin ?? opts.skin ?? null;
  if (opts.skinCss && skin) skinStyleEl.textContent = opts.skinCss(skin);

  const fixedFacing = Boolean(opts.fixedFacing);
  let shellPhysics = opts.shellPhysics !== false;
  let breathingScale = opts.breathingScale !== false;
  let dragFeedback = typeof opts.dragFeedback === 'number' && Number.isFinite(opts.dragFeedback)
    ? clamp(opts.dragFeedback, 0, 1.5)
    : undefined;
  let cartoonExtras = opts.cartoonExtras !== false;
  let eyeSwapBlink = opts.eyeSwapBlink === undefined ? cartoonExtras : Boolean(opts.eyeSwapBlink);
  let mouthOscillation = opts.mouthOscillation === undefined ? cartoonExtras : Boolean(opts.mouthOscillation);
  let kitParticles = opts.kitParticles !== false;
  let groundShadow = opts.groundShadow !== false;

  const pinPlacement = Boolean(opts.pinPlacement);
  let standMode = Boolean(opts.standMode) || pinPlacement;
  let lockFrontFacing = Boolean(opts.lockFrontFacing);
  let windowLedges = Boolean(opts.windowLedges);
  let screenSides = Boolean(opts.screenSides);
  const freeGround = opts.ground === 'free' || pinPlacement;
  let gazeMode = opts.gazeMode === 'chat' || opts.gazeMode === 'fixed' ? opts.gazeMode : 'cursor';
  let quietIdle = Boolean(opts.quietIdle);

  let snapPose = typeof opts.snapPose === 'string' ? opts.snapPose : '';
  let nativeMotions = new Set(opts.nativeMotions || []);
  let nativeExpressions = new Set(opts.nativeExpressions || []);
  let disabledWords = new Set(opts.disabledWords || []);
  let idleDisabledWords = new Set(
    opts.idleDisabledWords !== undefined ? opts.idleDisabledWords : (opts.disabledWords || []),
  );
  let randomBehavior = opts.randomBehavior && opts.randomBehavior.mode
    ? { mode: opts.randomBehavior.mode, intervalSec: clamp(Number(opts.randomBehavior.intervalSec) || 30, 5, 600) }
    : { mode: 'off', intervalSec: 30 };
  let randomIdleTimer = randomBehavior.intervalSec * (0.85 + Math.random() * 0.3);
  const onWordTrigger = typeof opts.onWordTrigger === 'function' ? opts.onWordTrigger : null;

  let hostRoamMode = opts.roam ?? 'free';
  let roamMode = standMode ? 'off' : hostRoamMode;
  let dialogOpen = false;
  let heldStill = false;
  let listening = false;
  let thinking = false;
  let thoughtShown = false;
  let hostStatus = null;

  let stageW = 0;
  let stageH = 0;
  let floorY = 0;
  let stageS = 0.42;
  let simTime = 0;
  let holdUntil = 0;

  let placed = false;
  let posX = 260;
  let posY = 0;
  let groundLineY = 0;
  let vx = 0;
  let vy = 0;
  let gvy = 0;

  const initFacing = startCfg.facing === -1 ? -1 : 1;
  let facing = initFacing;
  let faceVis = initFacing;
  let mode = 'idle';
  let modeT = 0;
  let modeDur = 0;
  let willSleep = false;
  let airKind = 'jump';
  let startleWake = false;
  let cuePlayed = false;

  let handlingBlend = 0;
  let breathEnv = shellPhysics && breathingScale ? 1 : 0;
  let sq = 0;
  let sqVel = 0;
  let stretch = 0;
  let tiltDeg = 0;
  let tiltVel = 0;
  let leanDeg = 0;
  let sitK = 0;
  let drowse = 0;
  let bobOffset = 0;
  let stridePhase = 0;
  let lastStepHalf = 0;
  let travelSpeed = 0;
  let walkTargetX = 0;
  let walkTargetY = 0;
  let activeWalkId = 0;
  let activeWalkWord = null;
  let pendingJumpV = 700;
  let pendingJumpVx = 0;

  let exprWord = null;
  let exprUntil = 0;
  let activePulse = null;
  let lastIdlePick = '';
  let nextIdleAt = 1.4;

  let blinkCountdown = 1.6;
  let blinkAge = 9;
  let eyeShapeSig = '';
  let swapAge = 9;
  let mouthGap = [50, 50];
  let blushLevel = 0;
  let lookVec = [0, 0];
  let idleGlance = [0, 0];
  let nextGlanceAt = 0;
  let talkEnergy = 0;
  let swing = 0;
  let swingVel = 0;
  let prevDrawX = null;
  let smoothVelX = 0;

  let supportLedge = null;
  let sideDocked = null;
  let dockPoseActive = false;

  let transformState = null;
  const lastDom = { xf: '', shadow: '', fx: '' };

  const ptr = { x: -1e4, y: -1e4, inside: false, vx: 0, samples: [] };
  let activePress = null;
  let dragOffset = { x: 0, y: 0 };
  let dragGoal = { x: 0, y: 0 };
  let strokeAccum = 0;
  let strokeCooldown = 0;
  let cursorStyle = '';

  const particles = [];
  let nextEmitAt = 0;
  let nextNoteAt = 0;
  let tearIndex = 0;

  const safeEmit = (kind, detail) => {
    try { host.emit?.(kind, detail); } catch {}
  };
  const playSfx = (name, kind, ...extra) => {
    try { host.sound?.(name, kind, ...extra); } catch {}
  };

  const isIdleAllowed = (w) => !idleDisabledWords.has(w);
  const allKnownWords = () => [
    ...KIT_EXPRESSIONS,
    ...KIT_MOTIONS,
    ...Object.keys(customWords).filter((w) => customWords[w]?.expression || customWords[w]?.motion),
  ];

  const getAnchors = () => ({ ...DEFAULT_ANCHORS, ...figure?.anchors });
  const getBox = () => {
    const ext = figure?.extent;
    return Array.isArray(ext) && ext.length === 4 && ext.every(Number.isFinite) ? ext : DEFAULT_BOX;
  };
  const sideHalfExtents = (box = getBox(), dir = faceVis) => {
    const mirror = figure?.drawsPose || fixedFacing ? 1 : dir;
    const d0 = (box[0] - ANCHOR_X) * mirror;
    const d1 = (box[2] - ANCHOR_X) * mirror;
    return [-Math.min(d0, d1), Math.max(d0, d1)];
  };
  const minStageX = (dir = faceVis) => Math.min(stageW / 2, sideHalfExtents(undefined, dir)[0] * stageS + EDGE_MARGIN);
  const maxStageX = (dir = faceVis) => Math.max(stageW / 2, stageW - sideHalfExtents(undefined, dir)[1] * stageS - EDGE_MARGIN);
  const clampWalkX = (x) => {
    const dir = !freeGround || Math.abs(x - posX) > 2 ? (Math.sign(x - posX) || facing) : facing;
    return clamp(x, minStageX(dir), maxStageX(dir));
  };
  const boxAboveFoot = () => (FOOT_Y - getBox()[1]) * stageS;
  const boxBelowFoot = () => (getBox()[3] - FOOT_Y) * stageS;
  const maxGroundY = () => floorY - boxBelowFoot();
  const minGroundY = () => Math.min(maxGroundY(), boxAboveFoot() + EDGE_MARGIN);
  const clampGroundY = (y) => clamp(y, minGroundY(), maxGroundY());
  const activeSupportY = () => (supportLedge ? supportLedge.y : (freeGround ? groundLineY : floorY));
  const reportPoint = () => ({
    x: Math.round(posX),
    ...((freeGround || supportLedge) ? { y: Math.round(activeSupportY()) } : {}),
  });

  function readVisibleLedges() {
    if (!windowLedges || pinPlacement) return [];
    const list = host.bounds?.()?.ledges;
    if (!Array.isArray(list)) return [];
    return list.filter((l) => l && Number.isFinite(l.x0) && Number.isFinite(l.x1) && Number.isFinite(l.y) && l.x1 - l.x0 >= 32);
  }

  function findLedgeAt(x, y, tolerance = 18) {
    for (const l of readVisibleLedges()) {
      if (x >= l.x0 + 4 && x <= l.x1 - 4 && Math.abs(l.y - y) <= tolerance) return l;
    }
    return null;
  }

  function toStage(lx, ly) {
    const tf = transformState;
    if (!tf) return { x: posX, y: activeSupportY() };
    const dx = (lx - tf.ax) * tf.kx;
    const dy = (ly - tf.ay) * tf.ky;
    const rad = (tf.rot * Math.PI) / 180;
    return {
      x: tf.AX + dx * Math.cos(rad) - dy * Math.sin(rad),
      y: tf.AY + dx * Math.sin(rad) + dy * Math.cos(rad),
    };
  }

  function fromStage(pt) {
    const tf = transformState;
    if (!tf) return { x: ANCHOR_X, y: FOOT_Y };
    const dx = pt.x - tf.AX;
    const dy = pt.y - tf.AY;
    const rad = (-tf.rot * Math.PI) / 180;
    return {
      x: tf.ax + (dx * Math.cos(rad) - dy * Math.sin(rad)) / (tf.kx || 1),
      y: tf.ay + (dx * Math.sin(rad) + dy * Math.cos(rad)) / (tf.ky || 1),
    };
  }

  function boxToStageRect(box) {
    const pts = [
      toStage(box[0], box[1]),
      toStage(box[2], box[1]),
      toStage(box[0], box[3]),
      toStage(box[2], box[3]),
    ];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  function stageHits() {
    const raw = Array.isArray(figure?.hits) && figure.hits.length ? figure.hits : DEFAULT_HITS;
    return raw.map(([hx, hy, hr]) => ({ ...toStage(hx, hy), r: Math.max(2, hr * stageS) }));
  }

  function hitsContain(pt) {
    return stageHits().some((c) => Math.hypot(pt.x - c.x, pt.y - c.y) < c.r);
  }

  function syncBounds() {
    const b = host.bounds?.() ?? {};
    stageW = Number(b.W) > 0 ? Number(b.W) : 0;
    stageH = Number(b.H) > 0 ? Number(b.H) : 0;
    floorY = Number.isFinite(b.floorY) ? Number(b.floorY) : stageH;
    stageS = Number(b.S) > 0 ? Number(b.S) : 0.42;

    if (!placed && stageW > 0) {
      placed = true;
      posX = startCfg.x != null ? Number(startCfg.x) : stageW * 0.7;
      groundLineY = freeGround && startCfg.y != null ? Number(startCfg.y) : floorY;
      posY = groundLineY;
      if (startCfg.enter === 'drop') {
        posY = -8;
        vy = 0;
        vx = 0;
        airKind = 'drop';
        switchMode('air');
      }
    }
    if (stageW > 0) posX = clamp(posX, minStageX(), maxStageX());
    groundLineY = supportLedge ? supportLedge.y : (freeGround ? clampGroundY(groundLineY) : floorY);
    if (mode !== 'air' && mode !== 'drag') posY = groundLineY;
  }

  function switchMode(next, patch = {}) {
    const prev = mode;
    if ((prev === 'walk' || prev === 'run') && activeWalkId) {
      safeEmit('interrupted', { walkId: activeWalkId, ...reportPoint(), by: next });
      activeWalkId = 0;
    }
    if ((prev === 'walk' || prev === 'run') && activeWalkWord && next !== prev) {
      safeEmit('done', { word: activeWalkWord });
      activeWalkWord = null;
    }
    mode = next;
    modeT = 0;
    cuePlayed = false;
    startleWake = false;
    if (patch.dur !== undefined) modeDur = patch.dur;
    if (patch.willSleep !== undefined) willSleep = patch.willSleep;
    if (patch.startle !== undefined) startleWake = patch.startle;
    if (patch.targetX !== undefined) walkTargetX = patch.targetX;
    if (patch.targetY !== undefined) walkTargetY = patch.targetY;
    if (patch.walkId !== undefined) activeWalkId = patch.walkId;
    if (prev !== next) safeEmit('mode', { mode: next });
  }

  const isBusy = () => mode === 'drag' || mode === 'air' || mode === 'crouch';

  function emitParticle(kind, pt, extra = {}) {
    if (!kitParticles || figure?.particles === false) return;
    particles.push({ kind, x: pt.x, y: pt.y, vx: 0, vy: 0, age: 0, life: 1, ...extra });
  }

  function emitHeartParticle() {
    const A = getAnchors();
    const hx = randRange(A.hearts[0], A.hearts[1]);
    const hy = A.hearts[2] + bobOffset;
    emitParticle('heart', toStage(hx, hy), {
      vx: randRange(-20, 20),
      vy: randRange(-68, -44),
      life: 1.6,
    });
  }

  function emitDust(lx, count, spread) {
    for (let i = 0; i < count; i++) {
      emitParticle('dust', toStage(lx, 250), {
        vx: randRange(-spread, spread) - facing * randRange(10, 38),
        vy: randRange(-28, -8),
        life: randRange(0.4, 0.65),
      });
    }
  }

  function pickRoamX(minSpan) {
    const lo = supportLedge ? Math.max(minStageX(-1), supportLedge.x0 + 18) : minStageX(-1);
    const hi = supportLedge ? Math.min(maxStageX(1), supportLedge.x1 - 18) : maxStageX(1);
    if (hi <= lo) return clamp(posX, minStageX(-1), maxStageX(1));
    for (let i = 0; i < 10; i++) {
      const candidate = clampWalkX(randRange(lo, hi));
      if (Math.abs(candidate - posX) > Math.min(minSpan, (hi - lo) * 0.45)) return candidate;
    }
    return posX - lo > hi - posX ? lo : hi;
  }

  const pickRoamY = () => (!supportLedge && freeGround ? randRange(minGroundY(), maxGroundY()) : groundLineY);

  function startPulse(kind, dur, isNative = false) {
    activePulse = { kind, t0: simTime, dur: Math.max(0.05, Number(dur) || 1.2), native: isNative, step0: false, step1: false };
  }

  function holdExpression(name, seconds) {
    exprWord = name;
    exprUntil = simTime + seconds;
    nextIdleAt = Math.max(nextIdleAt, exprUntil + 0.6);
  }

  function triggerMotion(word) {
    if (isBusy()) return false;
    exprWord = null;
    lastIdlePick = word;
    const seated = mode === 'sleep' || mode === 'sit';

    // Iron Law #2: native motion bindings unconditionally bypass outer shell stunts & synth SFX
    if (nativeMotions.has(word) && word !== 'walk' && word !== 'run' && word !== 'stand') {
      if (!seated) switchMode('idle');
      const dur = customWords[word]?.motion?.seconds ?? 1.6;
      startPulse(word, dur, true);
      if (customWords[word]?.motion?.sound) playSfx(customWords[word].motion.sound, 'move');
      return true;
    }

    const allowStunts = shellPhysics && cartoonExtras;
    if (!allowStunts && STUNT_WORDS.has(word)) {
      if (!seated) switchMode('idle');
      startPulse(word, customWords[word]?.motion?.seconds ?? 1.4, true);
      return true;
    }

    switch (word) {
      case 'stand':
        switchMode(seated ? 'wake' : 'idle', { startle: false });
        nextIdleAt = simTime + 3;
        break;
      case 'walk':
        switchMode('walk', { targetX: pickRoamX(160), targetY: pickRoamY(), walkId: 0 });
        break;
      case 'run':
        switchMode('run', {
          targetX: supportLedge ? pickRoamX(80) : (posX < stageW / 2 ? maxStageX(1) - randRange(0, 28) : minStageX(-1) + randRange(0, 28)),
          targetY: pickRoamY(),
          walkId: 0,
        });
        break;
      case 'jump':
        pendingJumpV = 720;
        pendingJumpVx = facing * 40;
        switchMode('crouch');
        break;
      case 'hop':
        pendingJumpV = 480;
        pendingJumpVx = 0;
        switchMode('crouch');
        break;
      case 'look':
        switchMode('look');
        break;
      case 'turn':
        if (fixedFacing) return false;
        if (!seated) switchMode('idle');
        facing *= -1;
        if (cartoonExtras) playSfx('tick', 'move');
        break;
      case 'nod':
        startPulse('nod', 0.7);
        playSfx('nod', 'move');
        break;
      case 'shake':
        startPulse('shake', 0.7);
        playSfx('shake', 'move');
        break;
      case 'spin':
        if (fixedFacing) return false;
        if (!seated) switchMode('idle');
        startPulse('spin', 0.6);
        playSfx('spin', 'move');
        break;
      case 'sit':
        switchMode('sit', { dur: 1e9, willSleep: false });
        break;
      case 'sleep':
        switchMode('sleep', { dur: 1e9 });
        break;
      case 'dizzy':
        switchMode('dizzy');
        break;
      case 'wave':
        startPulse('wave', 1.6);
        holdExpression('happy', 1.8);
        break;
      case 'bow':
        if (!seated) switchMode('idle');
        startPulse('bow', 1.6);
        holdExpression('bowing', 1.5);
        playSfx('tick', 'move');
        break;
      case 'shiver':
        startPulse('shiver', 1.8);
        playSfx('shiver', 'move');
        break;
      case 'flap':
        pendingJumpV = 540;
        pendingJumpVx = 0;
        switchMode('crouch');
        startPulse('flap', 1.4);
        holdExpression('happy', 1.6);
        playSfx('chirps', 'move');
        break;
      case 'dance':
        switchMode('dance', { dur: 3.2 });
        holdExpression('happy', 3.4);
        playSfx('dance', 'move');
        break;
      default: {
        const spec = customWords[word]?.motion;
        if (!spec) return false;
        if (!seated) switchMode('idle');
        startPulse(word, spec.seconds ?? 1.5, true);
        if (spec.face) holdExpression(spec.face, spec.seconds ?? 1.5);
        if (spec.sound) playSfx(spec.sound, 'move');
      }
    }
    return true;
  }

  function triggerExpression(name, seconds) {
    if (name === 'sleep') {
      triggerMotion('sleep');
      return;
    }
    if (isBusy()) return;
    if (name === 'dragged') {
      if (!shellPhysics || !cartoonExtras) return;
      exprWord = null;
      vy = -1100;
      vx = randRange(-110, 110);
      airKind = 'throw';
      sqVel -= 3;
      playSfx('whoosh', 'move');
      playSfx('jump', 'move');
      switchMode('air');
      return;
    }
    if (name === 'dizzy') {
      if (!shellPhysics || !cartoonExtras || nativeExpressions.has('dizzy') || nativeMotions.has('dizzy')) {
        holdExpression('dizzy', seconds ?? 2.8);
        return;
      }
      exprWord = null;
      switchMode('dizzy');
      return;
    }
    if (mode === 'look' || mode === 'land') switchMode('idle');
    const custom = customWords[name]?.expression;
    const dur = seconds ?? custom?.seconds ?? (name === 'sleepy' ? 4.4 : 3.2);
    holdExpression(name, dur);

    if (shellPhysics && cartoonExtras && name !== 'neutral' && !nativeExpressions.has(name)) {
      sqVel += name === 'surprised' ? -2.2 : 0.8;
    }
    const tone = custom?.sound ?? (!nativeExpressions.has(name) && cartoonExtras ? SYNTH_FACE_TONES[name] : null);
    if (tone) playSfx(tone, 'face');
    if (name === 'love') {
      for (let i = 0; i < 4; i++) emitHeartParticle();
    }
  }

  function startWalkTo(x, run = false, walkId = 0, y) {
    if (pinPlacement || isBusy() || !Number.isFinite(x)) return false;
    if (mode === 'sleep' || mode === 'sit') switchMode('wake', { startle: true });
    const goalY = freeGround && typeof y === 'number' && Number.isFinite(y) ? y : groundLineY;
    exprWord = null;
    if (Math.hypot(clampWalkX(x) - posX, (freeGround ? clampGroundY(goalY) : groundLineY) - groundLineY) < 2) {
      safeEmit('arrived', { walkId, ...reportPoint() });
      return true;
    }
    switchMode(run ? 'run' : 'walk', { targetX: x, targetY: goalY, walkId });
    return true;
  }

  function runWord(word, notify = true) {
    if (typeof word !== 'string' || !word) return false;
    let ok = false;
    if (word === 'neutral') {
      triggerExpression('neutral', 0.1);
      ok = true;
    } else if (word === 'walk' || word === 'run') {
      const dstX = supportLedge
        ? pickRoamX(120)
        : (posX < stageW / 2 ? stageW * (0.55 + Math.random() * 0.35) : stageW * (0.1 + Math.random() * 0.35));
      if (!startWalkTo(dstX, word === 'run', 0, pickRoamY())) return false;
      if (mode === word) activeWalkWord = word;
      else safeEmit('done', { word });
      ok = true;
    } else if (KIT_MOTIONS.includes(word) || customWords[word]?.motion) {
      ok = triggerMotion(word);
    } else if (KIT_EXPRESSIONS.includes(word) || customWords[word]?.expression) {
      if (isBusy()) return false;
      triggerExpression(word);
      ok = true;
    }
    if (ok && notify) onWordTrigger?.(word);
    return ok;
  }

  function activeFaceName() {
    if (mode === 'drag') return quietIdle ? 'neutral' : 'dragged';
    if (mode === 'air' && airKind === 'throw') {
      return vy < 0
        ? (quietIdle ? 'neutral' : 'dragged')
        : (!quietIdle && isIdleAllowed('surprised') ? 'surprised' : 'neutral');
    }
    if (mode === 'air' && airKind === 'drop') {
      return !quietIdle && cartoonExtras && isIdleAllowed('surprised') ? 'surprised' : 'neutral';
    }
    if (mode === 'dizzy') return modeT < 2.4 ? 'dizzy' : 'squeeze';
    if (mode === 'wake') return startleWake ? 'surprised' : 'waking';
    if (listening && mode !== 'sleep') return 'listening';
    if (mode === 'sleep') return 'sleep';
    if (exprWord && simTime < exprUntil) return exprWord;
    if (thinking) return 'thinking';
    if (mode === 'sit') return 'content';
    if (mode === 'run') return 'run';
    return 'neutral';
  }

  function resolveFaceSpec(name) {
    return FACES[name] ?? FACES[customWords[name]?.expression?.like] ?? FACES.neutral;
  }

  function pickIdleAction() {
    if (quietIdle) return;
    const calm = roamMode === 'calm';
    const allowPassive = isIdleAllowed('idle');
    const allowedFaces = allowPassive
      ? ['happy', 'wink', 'love', 'sleepy', 'surprised', 'shy'].filter(isIdleAllowed)
      : [];
    const jumpOk = allowPassive && isIdleAllowed('jump') && (nativeMotions.has('jump') || (shellPhysics && cartoonExtras));
    const table = [
      ['walk', isIdleAllowed('walk') ? (calm ? 10 : 28) : 0],
      ['run', isIdleAllowed('run') ? (calm ? 0 : 12) : 0],
      ['look', allowPassive && isIdleAllowed('look') ? 14 : 0],
      ['jump', jumpOk ? (calm ? 2 : 8) : 0],
      ['sit', allowPassive && isIdleAllowed('sit') ? 16 : 0],
      ['expr', allowedFaces.length ? 12 : 0],
      ['wait', calm ? 30 : 10],
    ].filter(([id, weight]) => weight > 0 && (id !== lastIdlePick || id === 'wait'));

    let roll = Math.random() * table.reduce((sum, [, w]) => sum + w, 0);
    let picked = 'wait';
    for (const [id, weight] of table) {
      roll -= weight;
      if (roll < 0) {
        picked = id;
        break;
      }
    }

    if (picked === 'look') {
      switchMode('look');
      lastIdlePick = 'look';
      onWordTrigger?.('look');
    } else if (picked === 'expr' && allowedFaces.length) {
      const chosen = allowedFaces[Math.floor(Math.random() * allowedFaces.length)];
      runWord(chosen, true);
      lastIdlePick = 'expr';
    } else if (picked === 'sit') {
      const canDoze = isIdleAllowed('sleep') && isIdleAllowed('sleepy') && Math.random() < 0.6;
      switchMode('sit', { dur: randRange(6, 9), willSleep: canDoze });
      lastIdlePick = 'sit';
      onWordTrigger?.('sit');
    } else if (picked !== 'wait') {
      runWord(picked, true);
    }

    if (mode === 'idle' && simTime >= nextIdleAt) nextIdleAt = simTime + randRange(2, 4);
  }

  function tryScreenSideSnap() {
    if (!screenSides || mode === 'drag' || stageW <= 0) return false;
    const rect = boxToStageRect(getBox());
    const leftGap = rect.x;
    const rightGap = stageW - (rect.x + rect.w);
    const snapDist = 28 * stageS;
    if (leftGap <= snapDist) {
      posX = walkTargetX = clamp(posX - leftGap + 4 * stageS, minStageX(1), maxStageX(1));
      facing = 1;
      faceVis = 1;
      holdUntil = Math.max(holdUntil, simTime + 3600);
      sideDocked = 'left';
      return true;
    }
    if (rightGap <= snapDist) {
      const dir = fixedFacing ? 1 : -1;
      posX = walkTargetX = clamp(posX + rightGap - 4 * stageS, minStageX(dir), maxStageX(dir));
      facing = dir;
      faceVis = fixedFacing ? 1 : dir;
      holdUntil = Math.max(holdUntil, simTime + 3600);
      sideDocked = 'right';
      return true;
    }
    return false;
  }

  let runDockWord = (w) => runWord(w, true);

  function updateDockPose() {
    if (!snapPose) return;
    if (mode === 'drag') {
      dockPoseActive = false;
      sideDocked = null;
      return;
    }
    const onLedge = windowLedges && !pinPlacement && mode !== 'air' && Boolean(supportLedge) && Math.abs(supportLedge.y - floorY) > 6;
    const docked = Boolean(sideDocked || onLedge);
    if (docked && !dockPoseActive && (mode === 'idle' || mode === 'land')) {
      dockPoseActive = true;
      runDockWord(snapPose);
    } else if (!docked && dockPoseActive) {
      dockPoseActive = false;
      runDockWord(snapPose === 'sit' || snapPose === 'sleep' ? 'stand' : 'neutral');
    }
  }

  function handleTouchdown() {
    const impact = vy;
    const kind = airKind;
    posY = groundLineY;
    vy = 0;
    vx = 0;
    gvy = 0;
    if (shellPhysics && (dragFeedback === undefined || dragFeedback > 0)) {
      sqVel += clamp(impact * 0.0024, 0.8, 4.5);
    }
    if (cartoonExtras) playSfx('land', 'move', kind !== 'jump' && impact > 1000);
    emitDust(ANCHOR_X, impact > 900 ? 6 : 3, 65);
    if (kind === 'throw' && impact > 1000 && shellPhysics && cartoonExtras) {
      switchMode('dizzy');
      safeEmit('touch', { kind: 'crash' });
      return;
    }
    switchMode('land');
    if (!quietIdle && kind === 'throw' && isIdleAllowed('surprised')) {
      holdExpression('surprised', 0.9);
      onWordTrigger?.('surprised');
    } else if (!quietIdle && kind === 'drop' && isIdleAllowed('happy')) {
      holdExpression('happy', 1.4);
      onWordTrigger?.('happy');
    } else {
      nextIdleAt = simTime + randRange(0.8, 2);
    }
  }

  function simulateStep(dt) {
    if (!(dt > 0 && dt < Infinity)) return;
    simTime += dt;
    modeT += dt;

    if (dragFeedback !== undefined) {
      handlingBlend = nextHandlingBlend(mode, handlingBlend, dt);
    }
    const wantBreath = shellPhysics && breathingScale && !figure?.suppressShellBreath ? 1 : 0;
    breathEnv = mix(breathEnv, wantBreath, damp(10, dt));

    if (standMode && lockFrontFacing && mode === 'idle' && !activePress && !isBusy() && !sideDocked && facing !== 1) {
      facing = 1;
      faceVis = 1;
    }

    if (windowLedges && supportLedge && mode !== 'drag') {
      let retained = findLedgeAt(posX, supportLedge.y, 28);
      if (!retained) {
        for (const l of readVisibleLedges()) {
          if (Math.abs(l.y - supportLedge.y) <= 22 && posX >= l.x0 - 36 && posX <= l.x1 + 36) {
            retained = l;
            posX = clamp(posX, l.x0 + 14, l.x1 - 14);
            break;
          }
        }
      }
      const rawWindows = host.bounds?.()?.windows;
      const hasFullscreenCapture = Array.isArray(rawWindows) && stageW > 0 && stageH > 0
        && rawWindows.some((w) => w && w.x0 <= 2 && w.y0 <= 2 && w.x1 >= stageW - 2 && w.y1 >= stageH - 2);

      if (retained) {
        supportLedge = retained;
        groundLineY = retained.y;
        if (mode !== 'air') posY = retained.y;
      } else if (hasFullscreenCapture) {
        groundLineY = supportLedge.y;
        if (mode !== 'air') posY = supportLedge.y;
      } else {
        const oldY = supportLedge.y;
        supportLedge = null;
        if (freeGround) {
          let lower = null;
          for (const l of readVisibleLedges()) {
            if (posX >= l.x0 + 8 && posX <= l.x1 - 8 && l.y > oldY && l.y - oldY <= 96 && l.y < floorY - 4) {
              if (!lower || l.y < lower.y) lower = l;
            }
          }
          if (lower) {
            supportLedge = lower;
            groundLineY = lower.y;
            airKind = 'drop';
            vy = Math.max(0, vy);
            switchMode('air');
          } else {
            groundLineY = clampGroundY(posY);
            posY = groundLineY;
            if (mode === 'walk' || mode === 'run') {
              travelSpeed = 0;
              switchMode('idle');
            }
          }
        } else {
          groundLineY = floorY;
          if (posY < groundLineY - 1 && mode !== 'air') {
            airKind = 'drop';
            vy = Math.max(0, vy);
            switchMode('air');
          }
        }
      }
    }

    const prevY = posY;
    const A = getAnchors();
    if (mode !== 'drag' && mode !== 'air' && stageW > 0) {
      posX = clamp(posX, minStageX(), maxStageX());
    }

    let sqTarget = 0;
    let leanTarget = 0;
    let tiltTarget = 0;
    let sitTarget = 0;
    let bobTarget = 0;
    let drowseTarget = 0;
    let lookTarget = [0, 0];
    let tiltStiff = 160;
    let tiltDamp = 12;

    const canRoam = roamMode !== 'off' && !standMode && simTime > holdUntil && !dialogOpen && !heldStill;

    blinkCountdown -= dt;
    blinkAge += dt;
    if (blinkCountdown <= 0) {
      blinkAge = 0;
      blinkCountdown = Math.random() < 0.2 ? 0.28 : randRange(2.2, 5.2);
    }

    const gazeOrigin = toStage(A.gaze[0], A.gaze[1]);
    const gdx = ptr.x - gazeOrigin.x;
    const gdy = ptr.y - gazeOrigin.y;
    const gDist = Math.hypot(gdx, gdy) || 1;
    const computeGazeTarget = () => {
      if (gazeMode === 'fixed' || gazeMode === 'chat') return [0, 0];
      if (!ptr.inside) {
        if (simTime > nextGlanceAt) {
          idleGlance = Math.random() < 0.45 ? [0, 0] : [randRange(-3, 5), randRange(-3, 3)];
          nextGlanceAt = simTime + randRange(1.2, 3);
        }
        return idleGlance;
      }
      const gain = Math.min(1, gDist / 120);
      return [((gdx * facing) / gDist) * 5 * gain, (gdy / gDist) * 4 * gain];
    };

    switch (mode) {
      case 'idle': {
        lookTarget = computeGazeTarget();
        if (listening && gazeMode !== 'fixed') {
          lookTarget = [3, -4];
          tiltTarget = -7;
          leanTarget = -2;
        }
        if (randomBehavior.mode !== 'off' && !isBusy() && !activePress && !listening && !dialogOpen && !heldStill) {
          randomIdleTimer -= dt;
          if (randomIdleTimer <= 0) {
            randomIdleTimer = randomBehavior.intervalSec * (0.85 + Math.random() * 0.3);
            const excluded = new Set(['neutral', 'stand', 'walk', 'run', 'sleep', 'sit', 'dizzy']);
            const pool = allKnownWords().filter((w) => {
              if (excluded.has(w) || !isIdleAllowed(w)) return false;
              const isFace = KIT_EXPRESSIONS.includes(w) || Boolean(customWords[w]?.expression);
              if (randomBehavior.mode === 'expressions') return isFace;
              if (randomBehavior.mode === 'motions') return !isFace;
              return true;
            });
            if (pool.length) {
              runWord(pool[Math.floor(Math.random() * pool.length)], true);
              nextIdleAt = Math.max(nextIdleAt, simTime + 2.5);
            }
          }
        }
        if (!quietIdle && canRoam && !listening && simTime > nextIdleAt && !(exprWord && simTime < exprUntil)) {
          pickIdleAction();
        }
        break;
      }
      case 'walk':
      case 'run': {
        if (heldStill) {
          travelSpeed = 0;
          lookTarget = computeGazeTarget();
          break;
        }
        const isRun = mode === 'run';
        const dx = clampWalkX(walkTargetX) - posX;
        const dy = (freeGround ? clampGroundY(walkTargetY) : groundLineY) - groundLineY;
        const dist = Math.hypot(dx, dy);
        const dir = Math.sign(dx) || facing;
        if (!freeGround || Math.abs(dx) > 2) facing = dir;

        const maxV = isRun ? 250 : 95;
        const cruise = Math.min(maxV, isRun ? dist * 4 + 20 : dist * 3 + 18);
        bobTarget = isRun ? 7 : 3;
        leanTarget = isRun ? (dist < 50 && travelSpeed > 120 ? -6 : 11) : 4;
        const accelRamp = smoothStep(Math.min(1, modeT / (isRun ? 0.35 : 0.25)));
        const targetV = opts.travelSpeed?.({ run: isRun, elapsed: modeT, remaining: dist }) ?? cruise * accelRamp;
        travelSpeed = mix(travelSpeed, targetV, damp(isRun ? 6 : 9, dt));

        const stepDist = Math.min(dist, travelSpeed * dt);
        if (dist > 0) {
          posX += (dx / dist) * stepDist;
          groundLineY += (dy / dist) * stepDist;
          posY = groundLineY;
        }
        const ratio = clamp(travelSpeed / maxV, 0, 1);
        stridePhase += Math.PI * 2 * (isRun ? 4.4 : 2.1) * dt * Math.max(0.35, ratio);
        lookTarget = [isRun ? 4 : 3, isRun ? 1 : 0];

        const halfStep = Math.floor(stridePhase / Math.PI);
        if (halfStep !== lastStepHalf) {
          if (cartoonExtras) playSfx('step', 'move', isRun, halfStep & 1);
          if (isRun && travelSpeed > 120) emitDust(ANCHOR_X, dist < 50 ? 3 : 1, 20);
          lastStepHalf = halfStep;
        }
        if (dist < 1.5) {
          travelSpeed = 0;
          const finishedId = activeWalkId;
          activeWalkId = 0;
          switchMode('idle');
          nextIdleAt = simTime + randRange(1.2, 3.2);
          if (finishedId) safeEmit('arrived', { walkId: finishedId, ...reportPoint() });
        }
        break;
      }
      case 'look': {
        if (!cuePlayed) {
          cuePlayed = true;
          if (cartoonExtras) playSfx('look', 'move');
        }
        if (modeT < 0.9) lookTarget = [4, -4];
        else if (modeT < 1.8) {
          if (cuePlayed !== 'turned' && !fixedFacing) {
            cuePlayed = 'turned';
            facing *= -1;
          }
          lookTarget = [5, 0];
        } else if (modeT < 2.6) lookTarget = [1, 4];
        else {
          switchMode('idle');
          nextIdleAt = simTime + randRange(1, 2.5);
        }
        break;
      }
      case 'sit': {
        sitTarget = 1;
        lookTarget = computeGazeTarget().map((v) => v * (1 - drowse));
        if (listening) {
          lookTarget = [3, -4];
          tiltTarget = -7;
        }
        drowseTarget = willSleep && canRoam ? clamp((modeT - (modeDur - 1.6)) / 1.2, 0, 1) : 0.15;
        if (drowse > 0.5) leanTarget = 7 * drowse * Math.pow(Math.max(0, Math.sin(simTime * 1.3)), 6);
        if (canRoam && modeT > modeDur) {
          if (willSleep) switchMode('sleep', { dur: randRange(8, 12) });
          else {
            switchMode('idle');
            if (shellPhysics && cartoonExtras) sqVel -= 1.2;
            nextIdleAt = simTime + randRange(1.5, 3);
          }
        }
        break;
      }
      case 'sleep': {
        sitTarget = 1;
        drowseTarget = 1;
        leanTarget = 5;
        if (canRoam && modeT > modeDur) switchMode('wake');
        break;
      }
      case 'wake': {
        if (startleWake) {
          sitTarget = 0;
          lookTarget = [3, -2];
          if (modeT > 0.9) {
            switchMode('idle');
            nextIdleAt = simTime + randRange(1.5, 3);
          }
        } else {
          sitTarget = modeT < 1.1 ? 1 : 0;
          if (modeT > 0.5 && !cuePlayed) {
            cuePlayed = true;
            if (cartoonExtras) playSfx('yawn', 'face');
          }
          sqTarget = modeT > 0.5 && modeT < 1.3 ? -0.1 : 0;
          leanTarget = modeT < 0.5 ? 5 : modeT < 1.2 ? -5 : 0;
          lookTarget = modeT > 1.2 ? computeGazeTarget() : [0, 0];
          if (modeT > 1.8) {
            switchMode('idle');
            nextIdleAt = simTime + randRange(1, 2);
          }
        }
        break;
      }
      case 'crouch': {
        sqTarget = 0.24;
        sitTarget = 0.3;
        if (modeT > 0.16) {
          vy = -pendingJumpV;
          vx = pendingJumpVx;
          airKind = 'jump';
          if (shellPhysics && (dragFeedback === undefined || dragFeedback > 0)) sqVel -= 2.6;
          if (cartoonExtras) playSfx('jump', 'move');
          switchMode('air');
        }
        break;
      }
      case 'air': {
        vy += 2300 * dt;
        vx *= Math.exp(-dt * 0.4);
        posX += vx * dt;
        posY += vy * dt;
        if (freeGround && gvy) {
          gvy *= Math.exp(-dt * 1.2);
          groundLineY += gvy * dt;
          posY += gvy * dt;
          if (groundLineY < minGroundY()) {
            posY += minGroundY() - groundLineY;
            groundLineY = minGroundY();
            gvy = Math.abs(gvy) * 0.55;
          }
          if (groundLineY > maxGroundY()) {
            posY -= groundLineY - maxGroundY();
            groundLineY = maxGroundY();
            gvy = -Math.abs(gvy) * 0.55;
          }
        }
        if (stageW > 0) {
          if (posX < minStageX()) { posX = minStageX(); vx = Math.abs(vx) * 0.55; }
          if (posX > maxStageX()) { posX = maxStageX(); vx = -Math.abs(vx) * 0.55; }
        }
        if (posY - boxAboveFoot() < 0 && vy < 0) {
          posY = boxAboveFoot();
          vy = Math.abs(vy) * 0.3;
        }
        sqTarget = -Math.min(0.12, Math.abs(vy) / 6000);
        tiltTarget = clamp(vx * 0.025, -30, 30);
        tiltStiff = 70;
        tiltDamp = 8;

        if (windowLedges && !supportLedge && vy > 0) {
          for (const l of readVisibleLedges()) {
            if (posX >= l.x0 + 8 && posX <= l.x1 - 8 && prevY <= l.y + 8 && posY >= l.y - 4 && l.y < floorY - 4) {
              supportLedge = l;
              groundLineY = l.y;
              break;
            }
          }
        }
        if (posY >= groundLineY && vy > 0) handleTouchdown();
        break;
      }
      case 'land': {
        sitTarget = 0.35 * (1 - smoothStep(clamp(modeT / 0.35, 0, 1)));
        lookTarget = [2, 2];
        if (modeT > 0.4) switchMode('idle');
        break;
      }
      case 'dizzy': {
        sitTarget = modeT < 2.6 ? 1 : 0;
        if (modeT < 2.4) tiltTarget = 8 * Math.sin(simTime * 4.5) * Math.min(1, modeT * 2);
        else if (modeT < 3) tiltTarget = 12 * Math.sin(modeT * 34) * (1 - (modeT - 2.4) / 0.6);
        else {
          switchMode('idle');
          nextIdleAt = simTime + randRange(1.5, 3);
        }
        break;
      }
      case 'dance': {
        bobTarget = 3;
        stridePhase += Math.PI * 2 * 1.1 * dt;
        tiltTarget = 7 * Math.sin(stridePhase);
        lookTarget = [3, -2];
        if (simTime > nextNoteAt) {
          emitParticle('note', toStage(A.z[0], A.z[1] + bobOffset), {
            vx: facing * randRange(10, 28),
            vy: -34,
            life: 1.8,
          });
          nextNoteAt = simTime + 0.6;
        }
        if (modeT > modeDur) {
          switchMode('idle');
          nextIdleAt = simTime + randRange(1.5, 3);
        }
        break;
      }
      case 'drag': {
        posX = mix(posX, dragGoal.x, damp(28, dt));
        posY = mix(posY, dragGoal.y, damp(28, dt));
        if (stageW > 0) posX = clamp(posX, minStageX(), maxStageX());
        if (!freeGround && !windowLedges) posY = Math.min(floorY, posY);
        tiltTarget = clamp(ptr.vx * 0.035, -38, 38);
        tiltStiff = 90;
        tiltDamp = 5;
        break;
      }
    }

    if (activePulse) {
      const k = (simTime - activePulse.t0) / activePulse.dur;
      if (k >= 1) {
        const doneWord = activePulse.kind;
        const wasNative = activePulse.native;
        activePulse = null;
        if (wasNative) safeEmit('done', { word: doneWord });
      } else if (activePulse.native || !shellPhysics || !cartoonExtras || figure?.gestures?.includes(activePulse.kind)) {
        // Pure timer channel: figure / native motion owns the pose
      } else if (activePulse.kind === 'nod') {
        leanTarget += 9 * Math.abs(Math.sin(k * Math.PI * 2));
      } else if (activePulse.kind === 'shake') {
        tiltTarget += 10 * Math.sin(k * Math.PI * 6) * (1 - k);
      } else if (activePulse.kind === 'wave') {
        tiltTarget += 6 * Math.sin(k * Math.PI * 6) * Math.sin(k * Math.PI);
      } else if (activePulse.kind === 'bow') {
        leanTarget += 16 * pulseWindow(k, 0.25, 0.7);
      } else if (activePulse.kind === 'flap') {
        tiltTarget += 7 * Math.sin(k * Math.PI * 8) * (1 - k);
        sqTarget -= 0.06 * Math.abs(Math.sin(k * Math.PI * 8)) * (1 - k);
      } else if (activePulse.kind === 'spin' && !fixedFacing) {
        if (k < 0.5 && !activePulse.step0) { activePulse.step0 = true; facing *= -1; sqVel -= 1; }
        else if (k >= 0.5 && !activePulse.step1) { activePulse.step1 = true; facing *= -1; }
      }
    }

    const fname = activeFaceName();
    const fc = resolveFaceSpec(fname).f(simTime, { drowse, modeT });
    if (fc.lookLock || mode === 'sleep' || mode === 'drag') lookTarget = [0, 0];
    else if (fc.lookAt) lookTarget = fc.lookAt;

    const sig = (fc.eyes || []).map((e) => e.shape).join(',');
    if (sig !== eyeShapeSig) {
      swapAge = eyeShapeSig && eyeSwapBlink ? 0 : 9;
      eyeShapeSig = sig;
    }
    swapAge = eyeSwapBlink ? swapAge + dt : 9;

    blushLevel = mix(blushLevel, fc.blush || 0, damp(6, dt));
    sqVel += ((sqTarget - sq) * 280 - sqVel * 14) * dt;
    sq = clamp(sq + sqVel * dt, -0.35, 0.45);
    tiltVel += ((tiltTarget - tiltDeg) * tiltStiff - tiltVel * tiltDamp) * dt;
    tiltDeg += tiltVel * dt;
    leanDeg = mix(leanDeg, leanTarget, damp(7, dt));
    sitK = mix(sitK, sitTarget, damp(mode === 'land' ? 18 : 6, dt));
    drowse = mix(drowse, drowseTarget, damp(mode === 'sleep' ? 1.5 : mode === 'sit' ? 4 : 6, dt));
    stretch = mix(stretch, mode === 'drag' ? 1 : 0, damp(8, dt));
    const bobVal = mix(bobOffset - sitK * 29, bobTarget, damp(10, dt));
    lookVec[0] = mix(lookVec[0], lookTarget[0], damp(9, dt));
    lookVec[1] = mix(lookVec[1], lookTarget[1], damp(9, dt));
    mouthGap[0] = mix(mouthGap[0], mouthOscillation ? (fc.gap?.[0] ?? 50) : 50, damp(8, dt));
    mouthGap[1] = mix(mouthGap[1], mouthOscillation ? (fc.gap?.[1] ?? 50) : 50, damp(8, dt));
    faceVis = mix(faceVis, facing, damp(15, dt));
    ptr.vx *= Math.exp(-dt * 6);

    if (prevDrawX != null) {
      const v = (posX - prevDrawX) / dt;
      smoothVelX = Number.isFinite(v) ? mix(smoothVelX, v, 0.25) : 0;
    }
    prevDrawX = posX;
    const swingTarget = clamp(-(smoothVelX * 0.06 + (mode === 'dance' ? tiltVel * 0.22 : 0)) * Math.sign(faceVis || 1), -28, 28);
    swingVel += ((swingTarget - swing) * 110 - swingVel * 7) * dt;
    swing = clamp(swing + swingVel * dt, -40, 40);
    bobOffset = sitK * 29 + Math.max(0, bobVal) * Math.abs(Math.sin(stridePhase));

    if (fc.emit && simTime > nextEmitAt) {
      if (fc.emit === 'heart') {
        emitHeartParticle();
        nextEmitAt = simTime + 0.45;
      } else if (fc.emit === 'z') {
        emitParticle('z', toStage(A.z[0], A.z[1] + bobOffset), { vx: facing * 16, vy: -26, life: 2.4 });
        nextEmitAt = simTime + 1.3;
        if (cartoonExtras) playSfx('snore', 'snore', modeT);
      } else if (fc.emit === 'tear') {
        emitParticle('drop', toStage(A.tear[0] + lookVec[0], A.tear[1] + bobOffset), {
          vx: facing * randRange(10, 28),
          vy: -20,
          life: 3,
        });
        nextEmitAt = simTime + 0.8;
      } else if (fc.emit === 'tears') {
        const spots = A.tears ?? [A.tear];
        const [tx, ty] = spots[tearIndex++ % spots.length];
        emitParticle('drop', toStage(tx + lookVec[0] + randRange(-5, 5), ty + bobOffset), {
          vx: facing * randRange(-18, 46),
          vy: randRange(-56, -20),
          life: 3,
        });
        nextEmitAt = simTime + 0.22;
      }
    }

    strokeAccum *= Math.exp(-dt * 1.5);
    strokeCooldown -= dt;

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'drop') {
        p.vy += 900 * dt;
        if (p.y > activeSupportY()) p.age = p.life;
      } else if (p.kind === 'dust') {
        p.vx *= Math.exp(-dt * 4);
      }
      if (p.age >= p.life) particles.splice(i, 1);
    }

    talkEnergy *= Math.exp(-dt * 12);
    if (snapPose) updateDockPose();
  }

  function renderFrame(shouldDraw = true) {
    const fname = activeFaceName();
    const fc = resolveFaceSpec(fname).f(simTime, { drowse, modeT });
    if (fixedFacing && figure) figure.kitFacing = facing;

    const breathWave = Math.sin(simTime * (mode === 'sleep' ? 1.7 : 2.4));
    const figureDrawsPose = Boolean(figure?.drawsPose);
    const allowShell = shellPhysics && !figureDrawsPose;
    const dfScale = !allowShell
      ? 0
      : (dragFeedback !== undefined
        ? DRAG_FEEDBACK_BASE * (dragFeedback * handlingBlend + (cartoonExtras ? (1 - handlingBlend) : 0))
        : 1);

    const sqEff = sq * dfScale;
    const stEff = stretch * dfScale;
    const brK = allowShell && breathingScale ? breathEnv : 0;
    const scaleXFactor = allowShell ? (1 + sqEff * 0.7) * (1 - 0.05 * stEff) * (1 - 0.009 * breathWave * brK) : 1;
    const scaleYFactor = allowShell ? (1 - sqEff) * (1 + 0.09 * stEff) * (1 + 0.016 * breathWave * brK) : 1;

    let drawX = posX;
    let drawY = posY;
    if (allowShell && cartoonExtras && fc.shake && !nativeExpressions.has(fname)) {
      drawX += Math.sin(simTime * 60) * 1.4;
    } else if (allowShell && cartoonExtras && activePulse?.kind === 'shiver' && !nativeMotions.has('shiver')) {
      const progress = (simTime - activePulse.t0) / activePulse.dur;
      drawX += Math.sin(simTime * 75) * 1.1 * pulseWindow(progress, 0.08, 0.85);
    }

    const visFacing = fixedFacing ? 1 : faceVis;
    const kx = stageS * (figureDrawsPose ? 1 : visFacing) * scaleXFactor;
    const ky = stageS * scaleYFactor;
    const lean = leanDeg * visFacing;
    let rotDeg = 0;
    if (allowShell) {
      if (typeof figure?.groupTilt === 'function') {
        rotDeg = figure.groupTilt(mode, tiltDeg, lean);
      } else if (dragFeedback !== undefined) {
        const hRot = 0.72 * dragFeedback * handlingBlend;
        const cRot = cartoonExtras ? (1 - handlingBlend) : 0;
        rotDeg = (tiltDeg + lean) * (hRot + cRot);
      } else {
        rotDeg = tiltDeg + lean;
      }
    }

    transformState = { AX: drawX, AY: drawY, ax: ANCHOR_X, ay: FOOT_Y, kx, ky, rot: rotDeg };
    if (mode !== 'drag' && stageW > 0) {
      const box = getBox();
      if (Math.min(...sideHalfExtents(box)) < 104) {
        const rect = boxToStageRect(box);
        const pad = Math.min(EDGE_MARGIN, (stageW - rect.w) / 2);
        drawX += clamp(0, pad - rect.x, stageW - pad - rect.x - rect.w);
        transformState.AX = drawX;
      }
    }

    if (!shouldDraw) return fname;

    const commitTransform = () => {
      const xf = `translate(${round1(drawX)} ${round1(drawY)}) rotate(${round1(rotDeg)}) scale(${kx.toFixed(4)} ${ky.toFixed(4)}) translate(${-ANCHOR_X} ${-FOOT_Y})`;
      if (xf !== lastDom.xf) {
        artG.setAttribute('transform', xf);
        lastDom.xf = xf;
      }
    };
    commitTransform();

    const blinkDur = 0.16 + 0.3 * drowse;
    const blink = blinkAge < blinkDur ? Math.sin((Math.PI * blinkAge) / blinkDur) : 0;
    let eyeClose = 0;
    if (swapAge < 0.07) eyeClose = swapAge / 0.07;
    else if (swapAge < 0.16) eyeClose = 1 - (swapAge - 0.07) / 0.09;

    const facePayload = {
      ...fc,
      gap: mouthGap.map((g) => Math.min(64, g + talkEnergy * 12)),
      blush: blushLevel,
    };
    const gesture = activePulse
      ? { kind: activePulse.kind, k: clamp((simTime - activePulse.t0) / activePulse.dur, 0, 1) }
      : null;

    figure.draw?.(artG, facePayload, {
      look: lookVec,
      low: bobOffset,
      t: simTime,
      blink,
      eyeClose,
      acc: skin,
      swing,
      face: fname,
      mode,
      modeT,
      talk: talkEnergy,
      status: hostStatus,
      drowse,
      sit: sitK,
      facing: visFacing,
      tilt: tiltDeg,
      lean,
      groupRot: rotDeg,
      handlingBlend,
      gesture,
    });

    if (figure?.outline && stageW > 0) {
      const rect = boxToStageRect(figure.outline);
      const padX = Math.min(EDGE_MARGIN, (stageW - rect.w) / 2);
      const padY = Math.min(EDGE_MARGIN, floorY - rect.h);
      drawX += clamp(0, padX - rect.x, stageW - padX - rect.x - rect.w);
      drawY += clamp(0, padY - rect.y, floorY - rect.y - rect.h);
      transformState.AX = drawX;
      transformState.AY = drawY;
      commitTransform();
    }

    const support = figure?.shadowSupport?.();
    if (!groundShadow || support?.hide) {
      if (lastDom.shadow !== 'off') {
        shadowEl.setAttribute('opacity', '0');
        shadowEl.setAttribute('rx', '0');
        shadowEl.setAttribute('ry', '0');
        shadowEl.style.display = 'none';
        lastDom.shadow = 'off';
      }
    } else {
      if (lastDom.shadow === 'off') shadowEl.style.display = '';
      const shadowBaseY = freeGround && mode === 'drag' ? posY + 40 * stageS : activeSupportY();
      const fallAtten = clamp(1 - (shadowBaseY - posY) / 420, 0.3, 1);
      let cx = drawX;
      let rx = 72 * stageS * fallAtten * (1 + sqEff * 0.5);
      let ry = 10 * stageS * fallAtten + 1;
      if (support && Number.isFinite(support.width)) {
        const wRatio = clamp(support.width / 164, 0.16, 1.4);
        rx *= wRatio;
        ry = 1 + (ry - 1) * wRatio;
        if (mode !== 'drag' && mode !== 'air' && Number.isFinite(support.footX)) {
          cx = toStage(support.footX, Number.isFinite(support.bottomY) ? support.bottomY : FOOT_Y).x;
        }
      }
      const attrs = [round1(cx), round1(shadowBaseY - 2), round1(rx), round1(ry), round1(fallAtten)];
      const sig = attrs.join(',');
      if (sig !== lastDom.shadow) {
        ['cx', 'cy', 'rx', 'ry', 'opacity'].forEach((attr, idx) => shadowEl.setAttribute(attr, String(attrs[idx])));
        lastDom.shadow = sig;
      }
    }

    if (!kitParticles || figure?.particles === false) {
      if (particles.length) particles.length = 0;
      if (lastDom.fx !== '') {
        fxG.innerHTML = '';
        lastDom.fx = '';
      }
      return fname;
    }

    let fxMarkup = '';
    const pScale = stageS / 0.48;
    const markStroke = figure?.colors?.z ? `stroke="${figure.colors.z}"` : 'class="p-mark"';
    for (const p of particles) {
      const k = clamp(p.age / p.life, 0, 1);
      if (p.kind === 'heart') {
        const op = round1(1 - k * k);
        const sc = round1((0.45 + 0.35 * k) * pScale);
        fxMarkup += `<path class="p-heart" opacity="${op}" transform="translate(${round1(p.x + Math.sin(p.age * 4) * 5)} ${round1(p.y)}) scale(${sc})" d="${HEART_PATH}"/>`;
      } else if (p.kind === 'z') {
        const op = round1(k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
        const sc = round1((0.7 + 0.9 * k) * pScale);
        fxMarkup += `<path ${markStroke} fill="none" stroke-width="${round1(3 / Math.max(0.2, sc))}" opacity="${op}" transform="translate(${round1(p.x + Math.sin(p.age * 2.5) * 6)} ${round1(p.y)}) scale(${sc})" d="M-6 -7H6L-6 7H6"/>`;
      } else if (p.kind === 'note') {
        const op = round1(k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
        const sc = round1((0.8 + 0.4 * k) * pScale);
        fxMarkup += `<g opacity="${op}" transform="translate(${round1(p.x + Math.sin(p.age * 3) * 8)} ${round1(p.y)}) scale(${sc})"><path ${markStroke} fill="none" stroke-width="2.4" d="M3 4V-9L9 -6"/><circle ${markStroke} fill="none" stroke-width="3.4" cx="0" cy="4.5" r="1.8"/></g>`;
      } else if (p.kind === 'drop') {
        fxMarkup += `<path class="p-tear" transform="translate(${round1(p.x)} ${round1(p.y)}) scale(${round1(0.9 * pScale)})" d="${TEAR_PATH}"/>`;
      } else if (p.kind === 'dust') {
        fxMarkup += `<circle class="p-dust" cx="${round1(p.x)}" cy="${round1(p.y)}" r="${round1((3 + 8 * k) * pScale)}" opacity="${round1(0.7 * (1 - k))}"/>`;
      }
    }
    if (fxMarkup !== lastDom.fx) {
      fxG.innerHTML = fxMarkup;
      lastDom.fx = fxMarkup;
    }
    return fname;
  }

  const pointerTime = (p) => (Number.isFinite(p?.t) ? Number(p.t) : performance.now());
  function pointerVelocity(atTime) {
    const s = ptr.samples;
    if (s.length < 2) return { x: 0, y: 0 };
    const first = s[0];
    const last = s[s.length - 1];
    if (Number.isFinite(atTime) && atTime - last.t > 120) return { x: 0, y: 0 };
    const dt = Math.max(0.016, (last.t - first.t) / 1000);
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  }

  function beginDrag(p) {
    supportLedge = null;
    sideDocked = null;
    exprWord = null;
    dragOffset = { x: posX - p.x, y: posY - p.y };
    dragGoal = { x: posX, y: posY };
    switchMode('drag');
    if (cartoonExtras) playSfx('grab', 'touch');
    if (shellPhysics && (dragFeedback === undefined || dragFeedback > 0)) sqVel -= 1.2;
    tiltVel = 0;
    safeEmit('touch', { kind: 'grab' });
  }

  function handlePointerDown(p) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    ptr.x = p.x;
    ptr.y = p.y;
    ptr.inside = true;
    if (!hitsContain(p)) return false;
    const t = pointerTime(p);
    activePress = { x: p.x, y: p.y, t };
    ptr.samples = [{ t, x: p.x, y: p.y }];
    if (mode === 'air') beginDrag(p);
    return true;
  }

  function handlePointerMove(p) {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return cursorStyle;
    const t = pointerTime(p);
    const dx = p.x - ptr.x;
    const dy = p.y - ptr.y;
    ptr.x = p.x;
    ptr.y = p.y;
    ptr.inside = true;
    ptr.samples.push({ t, x: p.x, y: p.y });
    while (ptr.samples.length > 2 && t - ptr.samples[0].t > 110) ptr.samples.shift();
    ptr.vx = mix(ptr.vx, pointerVelocity().x, 0.35);

    if (activePress && mode !== 'drag' && Math.hypot(p.x - activePress.x, p.y - activePress.y) > 6) {
      beginDrag(activePress);
    }
    if (activePress) {
      if (mode === 'drag') {
        dragGoal = { x: p.x + dragOffset.x, y: p.y + dragOffset.y };
      }
      cursorStyle = 'grabbing';
      return cursorStyle;
    }

    const over = hitsContain(p);
    if (over && (mode === 'idle' || mode === 'look' || mode === 'sit' || mode === 'sleep')) {
      strokeAccum += Math.hypot(dx, dy);
      if (strokeAccum > 320 && strokeCooldown <= 0) {
        strokeAccum = 0;
        strokeCooldown = 2.5;
        if (cartoonExtras) playSfx('purr', 'touch');
        if (mode === 'sleep') {
          if (isIdleAllowed('love')) emitHeartParticle();
        } else {
          const strokeFaces = ['love', 'shy'].filter(isIdleAllowed);
          if (strokeFaces.length) runWord(strokeFaces[Math.floor(Math.random() * strokeFaces.length)], true);
        }
        safeEmit('touch', { kind: 'pet', asleep: mode === 'sleep' });
      }
    }
    cursorStyle = over ? 'grab' : '';
    return cursorStyle;
  }

  function handlePointerUp(p, cancelled = false) {
    cursorStyle = '';
    if (!activePress) return;
    if (mode === 'drag') {
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        posX = stageW > 0 ? clamp(p.x + dragOffset.x, minStageX(), maxStageX()) : p.x + dragOffset.x;
        posY = p.y + dragOffset.y;
      }
      const vel = pointerVelocity(pointerTime(p));
      const speed = Math.hypot(vel.x, vel.y);
      if (pinPlacement) {
        groundLineY = clampGroundY(posY);
        posY = groundLineY;
        vx = 0;
        vy = 0;
        gvy = 0;
        switchMode('idle');
        tryScreenSideSnap();
        safeEmit('touch', { kind: 'drop', ...reportPoint() });
        activePress = null;
        return;
      }
      if (windowLedges) {
        const near = findLedgeAt(posX, posY, Math.max(26, 42 * stageS));
        if (near && speed <= 520 && near.y < floorY - 4) {
          supportLedge = near;
          groundLineY = near.y;
          posY = near.y;
          vx = 0;
          vy = 0;
          gvy = 0;
          switchMode('land');
          tryScreenSideSnap();
          safeEmit('touch', { kind: 'drop', ...reportPoint() });
          activePress = null;
          return;
        }
        supportLedge = null;
      }
      if (freeGround) {
        groundLineY = clampGroundY(posY);
        posY = Math.min(groundLineY, posY);
        vx = clamp(vel.x, -1800, 1800);
        gvy = clamp(vel.y, -1800, 1800) * 0.6;
        vy = -Math.min(1400, speed * 0.6);
      } else {
        groundLineY = floorY;
        posY = Math.min(floorY, posY);
        vx = clamp(vel.x, -1800, 1800);
        vy = clamp(vel.y, -1800, 1400);
      }
      airKind = speed > 700 ? 'throw' : 'drop';
      if (speed > 700 && cartoonExtras) playSfx('whoosh', 'move');
      switchMode('air');
      tryScreenSideSnap();
      safeEmit('touch', speed > 700 ? { kind: 'throw', x: Math.round(posX) } : { kind: 'drop', ...reportPoint() });
    } else if (!cancelled && pointerTime(p) - activePress.t < 400) {
      const tapPt = p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : activePress;
      if (typeof figure?.poke === 'function') {
        const wasAsleep = mode === 'sleep';
        if (wasAsleep || mode === 'sit') switchMode('wake', { startle: false });
        const res = figure.poke(fromStage(tapPt));
        const part = typeof res === 'string' ? res : (typeof res?.part === 'string' ? res.part : undefined);
        safeEmit('touch', { kind: 'poke', ...(part ? { part } : {}), ...(wasAsleep ? { woke: true } : {}) });
        activePress = null;
        return;
      }
      if (mode === 'sleep' || mode === 'sit') {
        const wasAsleep = mode === 'sleep';
        switchMode('wake', { startle: true });
        if (shellPhysics && cartoonExtras) sqVel -= 2.2;
        nextIdleAt = simTime + 2.4;
        if (cartoonExtras) playSfx('surprised', 'face');
        safeEmit('touch', { kind: 'poke', woke: wasAsleep });
      } else if (mode !== 'dizzy') {
        if (cartoonExtras) playSfx('poke', 'touch');
        const faces = ['happy', 'wink', 'surprised', 'love', 'angry'].filter(isIdleAllowed);
        if (faces.length) triggerExpression(faces[Math.floor(Math.random() * faces.length)]);
        if (shellPhysics && cartoonExtras && Math.random() < 0.5 && mode === 'idle') {
          pendingJumpV = 480;
          pendingJumpVx = 0;
          switchMode('crouch');
        }
        safeEmit('touch', { kind: 'poke' });
      }
    }
    activePress = null;
  }

  const moving = () => Boolean(activePress) || ACTIVE_TRAVEL_MODES.has(mode) || Boolean(activePulse) || Math.abs(faceVis - facing) > 0.05;

  function computeLayout() {
    const box = getBox();
    let rect = boxToStageRect(box);
    if (figure?.outline) {
      const oRect = boxToStageRect(figure.outline);
      const x = Math.min(rect.x, oRect.x);
      const y = Math.min(rect.y, oRect.y);
      rect = { x, y, w: Math.max(rect.x + rect.w, oRect.x + oRect.w) - x, h: Math.max(rect.y + rect.h, oRect.y + oRect.h) - y };
    }
    const sideCenter = toStage(ANCHOR_X, 128 + bobOffset);
    const [leftExt, rightExt] = sideHalfExtents(box);
    const halfMax = Math.max(...sideHalfExtents(box, 1));
    const reachLeft = leftExt * stageS;
    const reachRight = rightExt * stageS;
    const reach = Math.max(halfMax * stageS, reachLeft, reachRight);
    const A = getAnchors();

    return {
      x: posX,
      ...((freeGround || supportLedge) ? { y: activeSupportY() } : {}),
      facing,
      mode,
      busy: isBusy(),
      pressing: Boolean(activePress),
      cursor: cursorStyle,
      moving: moving(),
      box: rect,
      hit: stageHits(),
      bubble: toStage(A.bubble[0], A.bubble[1] + bobOffset),
      ...(figure?.anchors?.head ? { head: toStage(...figure.anchors.head) } : {}),
      side: { x: sideCenter.x, y: sideCenter.y, reach, reachLeft, reachRight },
    };
  }

  syncBounds();
  figure?.setSkin?.(skin);

  const bodyApi = {
    step(dt, draw = true) {
      simulateStep(dt);
      renderFrame(draw);
    },
    layout: computeLayout,
    isActive: () => moving() || isBusy(),
    toStage,
    travelTarget: () => ({
      x: clampWalkX(walkTargetX),
      y: freeGround ? clampGroundY(walkTargetY) : groundLineY,
    }),
    resize: syncBounds,
    do: (w) => !disabledWords.has(w) && runWord(w, true),
    doManual: (w) => runWord(w, true),
    words: allKnownWords().filter((w) => !disabledWords.has(w)),
    configure(patch = {}) {
      if (typeof patch.shellPhysics === 'boolean') {
        shellPhysics = patch.shellPhysics;
        if (!shellPhysics) {
          sq = 0;
          sqVel = 0;
          stretch = 0;
          tiltDeg = 0;
          tiltVel = 0;
          breathEnv = 0;
        }
      }
      if (typeof patch.breathingScale === 'boolean') breathingScale = patch.breathingScale;
      if (patch.dragFeedback !== undefined) {
        dragFeedback = typeof patch.dragFeedback === 'number' && Number.isFinite(patch.dragFeedback)
          ? clamp(patch.dragFeedback, 0, 1.5)
          : undefined;
      }
      if (typeof patch.cartoonExtras === 'boolean') cartoonExtras = patch.cartoonExtras;
      if (typeof patch.eyeSwapBlink === 'boolean') eyeSwapBlink = patch.eyeSwapBlink;
      if (typeof patch.mouthOscillation === 'boolean') mouthOscillation = patch.mouthOscillation;
      if (typeof patch.groundShadow === 'boolean') groundShadow = patch.groundShadow;
      if (typeof patch.kitParticles === 'boolean') kitParticles = patch.kitParticles;
      if (typeof patch.quietIdle === 'boolean') {
        quietIdle = patch.quietIdle;
        if (quietIdle && (mode === 'look' || ((mode === 'walk' || mode === 'run') && !activeWalkId))) {
          travelSpeed = 0;
          switchMode('idle');
        }
      }
      if (typeof patch.snapPose === 'string') snapPose = patch.snapPose;
      if (typeof patch.gazeMode === 'string' && ['cursor', 'chat', 'fixed'].includes(patch.gazeMode)) {
        gazeMode = patch.gazeMode;
      }
      if (typeof patch.lockFrontFacing === 'boolean') lockFrontFacing = patch.lockFrontFacing;
      if (typeof patch.standMode === 'boolean') {
        standMode = Boolean(patch.standMode) || pinPlacement;
        roamMode = standMode ? 'off' : (hostRoamMode === 'off' ? 'calm' : hostRoamMode);
        if (standMode && (mode === 'walk' || mode === 'run')) {
          travelSpeed = 0;
          switchMode('idle');
        } else if (!standMode) {
          nextIdleAt = Math.min(nextIdleAt, simTime + 1.5);
        }
      }
      if (typeof patch.windowLedges === 'boolean') {
        windowLedges = !pinPlacement && patch.windowLedges;
        if (!windowLedges && supportLedge) {
          supportLedge = null;
          if (!freeGround && posY < floorY - 1 && mode !== 'drag' && mode !== 'air') {
            airKind = 'drop';
            vy = 0;
            switchMode('air');
          }
        }
      }
      if (typeof patch.screenSides === 'boolean') {
        screenSides = patch.screenSides;
        if (!screenSides && sideDocked) sideDocked = null;
      }
      if (patch.nativeMotions) nativeMotions = new Set(patch.nativeMotions);
      if (patch.nativeExpressions) nativeExpressions = new Set(patch.nativeExpressions);
      if (patch.disabledWords) {
        disabledWords = new Set(patch.disabledWords);
        if (!patch.idleDisabledWords) idleDisabledWords = new Set(patch.disabledWords);
      }
      if (patch.idleDisabledWords) idleDisabledWords = new Set(patch.idleDisabledWords);
      if (patch.randomBehavior && patch.randomBehavior.mode) {
        randomBehavior = {
          mode: patch.randomBehavior.mode,
          intervalSec: clamp(Number(patch.randomBehavior.intervalSec) || 30, 5, 600),
        };
        randomIdleTimer = randomBehavior.intervalSec * (0.85 + Math.random() * 0.3);
      }
      bodyApi.words = allKnownWords().filter((w) => !disabledWords.has(w));
    },
    get talkLevel() {
      return talkEnergy;
    },
    walk: (x, run, id) => startWalkTo(x, run, id),
    stopWalk: (id) => {
      if ((mode === 'walk' || mode === 'run') && (id === undefined || activeWalkId === id)) {
        switchMode('idle');
      }
    },
    move(args, id) {
      if (args?.to === 'window-top') {
        const candidates = readVisibleLedges().filter((l) => l.y < floorY - 8 && l.x1 - l.x0 >= 48);
        if (!candidates.length) return false;
        let best = null;
        for (const l of candidates) {
          const cx = clamp(posX, l.x0 + 20, l.x1 - 20);
          const dist = Math.hypot(cx - posX, l.y - posY);
          if (!best || dist < best.dist) best = { ledge: l, x: cx, dist };
        }
        if (!best) return false;
        supportLedge = best.ledge;
        groundLineY = best.ledge.y;
        posY = best.ledge.y;
        return startWalkTo(best.x, Boolean(args.run), id);
      }
      const resolver = opts.moves?.[args?.to];
      if (typeof resolver === 'function') {
        const boundsInfo = {
          ...host.bounds?.(),
          W: stageW, H: stageH, floorY, S: stageS,
          minX: minStageX(-1), maxX: maxStageX(1),
          minY: minGroundY(), maxY: maxGroundY(),
        };
        const target = resolver(args.params ?? {}, boundsInfo);
        return Boolean(target) && startWalkTo(target.x, Boolean(args.run), id, target.y);
      }
      return false;
    },
    pointer(type, p) {
      if (type === 'down') handlePointerDown(p);
      else if (type === 'move') handlePointerMove(p);
      else if (type === 'up' || type === 'cancel') handlePointerUp(p, type === 'cancel');
      else if (type === 'leave') {
        if (!activePress) ptr.inside = false;
      }
    },
    drop(p) {
      activePress = null;
      if (mode !== 'drag' || !p) return;
      ptr.x = p.x;
      ptr.y = p.y;
      ptr.vx = 0;
      ptr.samples = [];
      posX = stageW > 0 ? clamp(p.x, minStageX(), maxStageX()) : p.x;
      posY = Math.min(freeGround ? maxGroundY() : floorY, p.y + dragOffset.y);
      if (freeGround) groundLineY = clampGroundY(posY);
      vx = 0;
      vy = 0;
      gvy = 0;
      sideDocked = null;
      if (pinPlacement || (freeGround && figure?.holdsAltitude)) {
        posY = groundLineY;
        switchMode('idle');
      } else {
        airKind = 'drop';
        switchMode('air');
      }
      tryScreenSideSnap();
      safeEmit('touch', { kind: 'drop', ...reportPoint() });
    },
    shift(dx, dy) {
      if (mode !== 'drag') return;
      posX += dx;
      posY += dy;
      dragGoal.x += dx;
      dragGoal.y += dy;
      ptr.x += dx;
      ptr.y += dy;
      for (const s of ptr.samples) { s.x += dx; s.y += dy; }
      if (activePress) { activePress.x += dx; activePress.y += dy; }
    },
    place(x, nextFacing, y) {
      supportLedge = null;
      sideDocked = null;
      if (Number.isFinite(x)) posX = stageW > 0 ? clamp(x, minStageX(), maxStageX()) : x;
      if (freeGround && typeof y === 'number' && Number.isFinite(y)) {
        groundLineY = clampGroundY(y);
      } else if (!freeGround) {
        groundLineY = floorY;
      }
      posY = groundLineY;
      vx = 0;
      vy = 0;
      gvy = 0;
      if (nextFacing === 1 || nextFacing === -1) {
        facing = nextFacing;
        faceVis = nextFacing;
      }
      exprWord = null;
      activePulse = null;
      if (mode !== 'idle') switchMode('idle');
    },
    set(patch = {}) {
      if (patch.roam != null) {
        hostRoamMode = patch.roam;
        roamMode = standMode ? 'off' : hostRoamMode;
        if (roamMode !== 'off') nextIdleAt = simTime + 1;
      }
      if (patch.hold != null) holdUntil = Math.max(holdUntil, simTime + Number(patch.hold));
      if (patch.dialogOpen != null) dialogOpen = Boolean(patch.dialogOpen);
      if (patch.still != null) heldStill = Boolean(patch.still);
      if (patch.listening != null) {
        listening = Boolean(patch.listening);
        if (listening && (mode === 'walk' || mode === 'run')) switchMode('idle');
      }
      if (patch.thinking != null) thinking = Boolean(patch.thinking);
      if (patch.thoughtShown != null) thoughtShown = Boolean(patch.thoughtShown);
      if ('status' in patch) hostStatus = typeof patch.status === 'string' ? patch.status : null;
      if ('skin' in patch && patch.skin !== skin) {
        skin = patch.skin;
        figure?.setSkin?.(skin);
        if (opts.skinCss) skinStyleEl.textContent = skin ? opts.skinCss(skin) : '';
      }
      if (patch.theme != null && doc?.documentElement) {
        doc.documentElement.dataset.theme = patch.theme;
      }
    },
    cue(kind) {
      if (kind === 'heart') emitHeartParticle();
      else if (kind === 'bounce') {
        if (shellPhysics && (dragFeedback === undefined || dragFeedback > 0)) sqVel -= 2.5;
      } else if (kind === 'cheer') {
        if (shellPhysics && cartoonExtras && !nativeExpressions.has('happy')) sqVel -= 2;
        if (mode !== 'sleep') holdExpression('happy', 1.5);
      }
    },
    talk() {
      talkEnergy = 1;
    },
    dispose() {
      particles.length = 0;
      figure?.dispose?.();
      svg.remove();
      styleEl.remove();
      skinStyleEl.remove();
    },
  };

  runDockWord = (w) => bodyApi.do(w);
  return bodyApi;
}
