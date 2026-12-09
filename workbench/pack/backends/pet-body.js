/**
 * Clean-room MIT implementation of the humanoid figure stage & kinematics container.
 * Copyright (c) 2026 as124da1231. Released under the MIT License.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const BOX_SIZE = 256;
const FOOT_ANCHOR_X = 128;
const FOOT_ANCHOR_Y = 256;

export const DRAG_FEEDBACK_BASE = 1.6;

export function nextHandlingBlend(mode, current = 0, dt = 1 / 60) {
  const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.25, dt) : 1 / 60;
  const prev = Number.isFinite(current) ? Math.max(0, Math.min(1, current)) : 0;
  if (mode === 'drag') {
    return prev + (1 - prev) * (1 - Math.exp(-14 * step));
  }
  const decayed = prev * Math.exp(-10 * step);
  return decayed < 1e-4 ? 0 : decayed;
}

export const KIT_EXPRESSIONS = [
  'neutral', 'happy', 'wink', 'love', 'shy', 'surprised', 'angry', 'sad',
  'sleepy', 'thinking', 'smug', 'pout', 'worried', 'determined', 'flustered',
  'scared', 'excited', 'cry', 'confused',
];

export const KIT_MOTIONS = [
  'stand', 'walk', 'run', 'jump', 'sit', 'sleep', 'wake',
  'turn', 'spin', 'dizzy', 'crouch',
];

function makeFaceSpec(eyeShape = 'open', ry = 16, baseGap = 50, extra = {}) {
  return {
    f(_age = 0) {
      return {
        eyes: [{ shape: eyeShape, ry }],
        gap: [baseGap],
        ...extra,
      };
    },
  };
}

export const FACES = {
  neutral: makeFaceSpec('open', 16, 50),
  happy: makeFaceSpec('open', 15, 54),
  wink: makeFaceSpec('open', 14, 52),
  love: makeFaceSpec('open', 15, 53),
  shy: makeFaceSpec('lid', 13, 50),
  surprised: makeFaceSpec('open', 16, 62),
  angry: makeFaceSpec('lid', 13, 53),
  sad: makeFaceSpec('lid', 12, 50),
  sleepy: makeFaceSpec('lid', 7, 50),
  thinking: makeFaceSpec('open', 14, 50, { lookAt: [0.25, 0.2] }),
  smug: makeFaceSpec('lid', 12, 52),
  pout: makeFaceSpec('lid', 14, 50),
  worried: makeFaceSpec('lid', 13, 51),
  determined: makeFaceSpec('open', 15, 52),
  flustered: makeFaceSpec('open', 15, 55),
  scared: makeFaceSpec('open', 16, 58),
  excited: makeFaceSpec('open', 16, 60),
  cry: makeFaceSpec('lid', 10, 56),
  confused: makeFaceSpec('open', 14, 51),
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function createBody(host, opts = {}) {
  const figure = opts.figure ?? { draw() {} };
  const doc = host.root.ownerDocument;
  const customWords = opts.words && typeof opts.words === 'object' ? opts.words : {};

  const readBounds = () => {
    const raw = host.bounds?.() ?? {};
    const W = Number(raw.W) > 0 ? Number(raw.W) : 800;
    const H = Number(raw.H) > 0 ? Number(raw.H) : 600;
    const S = Number(raw.S) > 0 ? Number(raw.S) : 1;
    const floorY = Number.isFinite(raw.floorY) ? Number(raw.floorY) : H - 40 * S;
    const ledges = Array.isArray(raw.ledges) ? raw.ledges : [];
    const windows = Array.isArray(raw.windows) ? raw.windows : [];
    return { W, H, S, floorY, ledges, windows };
  };

  const hasFullscreenOverlay = (b) => b.windows.some((w) => {
    if (!w || typeof w !== 'object') return false;
    const width = Number(w.x1) - Number(w.x0);
    const height = Number(w.y1) - Number(w.y0);
    return width >= b.W * 0.95 && height >= b.H * 0.95;
  });

  const initBounds = readBounds();
  let posX = Number.isFinite(host.start?.x) ? Number(host.start.x) : initBounds.W / 2;
  let posY = Number.isFinite(host.start?.y) ? Number(host.start.y) : initBounds.floorY;
  let facing = host.start?.facing === -1 ? -1 : 1;

  const fixedFacing = Boolean(opts.fixedFacing || figure.directionalFrames);
  const breathingScale = opts.breathingScale !== false;
  const dragFeedback = opts.dragFeedback === undefined ? 1 : clamp(Number(opts.dragFeedback) || 0, 0, 1.5);
  const groundShadow = opts.groundShadow !== false;
  const kitParticles = opts.kitParticles !== false;
  const freeGround = opts.ground === 'free';
  const pinPlacement = Boolean(opts.pinPlacement);
  const windowLedges = Boolean(opts.windowLedges);

  let roamMode = opts.roam === 'off' ? 'off' : 'auto';
  let holdTimer = 0;
  let roamTimer = 2.5 + Math.random() * 3.5;

  // DOM Hierarchy: <svg class="kit"> -> [<style>] -> <ellipse class="shadow"> -> <g> (art) -> <g> (particles)
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'kit');
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;user-select:none;';
  svg.setAttribute('viewBox', `0 0 ${initBounds.W} ${initBounds.H}`);

  if (typeof opts.css === 'string' && opts.css.trim()) {
    const styleEl = doc.createElementNS(SVG_NS, 'style');
    styleEl.textContent = opts.css;
    svg.appendChild(styleEl);
  }

  const shadowEl = doc.createElementNS(SVG_NS, 'ellipse');
  shadowEl.setAttribute('class', 'shadow');
  shadowEl.setAttribute('fill', 'rgba(20, 24, 36, 0.22)');
  if (!groundShadow) {
    shadowEl.style.display = 'none';
    shadowEl.setAttribute('opacity', '0');
  }
  svg.appendChild(shadowEl);

  const artG = doc.createElementNS(SVG_NS, 'g');
  svg.appendChild(artG);

  const particleG = doc.createElementNS(SVG_NS, 'g');
  svg.appendChild(particleG);

  host.root.appendChild(svg);

  // State machine variables
  let simTime = 0;
  let mode = 'idle';
  let modeTime = 0;
  let currentFace = 'neutral';
  let faceTimer = 0;
  let activeGesture = null;
  let gestureTimer = 0;

  let pressing = false;
  let pointerInside = false;
  let downInfo = null;
  let grabOffset = { x: 0, y: 0 };
  let dragTarget = { x: posX, y: posY };
  let lastVelX = 0;
  let tiltDeg = 0;
  let leanDeg = 0;

  let vy = 0;
  let restingOnLedge = false;
  let pendingJump = false;
  let stateDuration = 0;
  let climbState = null; // { id, targetX, targetY, startX, startY, elapsed, duration }
  let walkState = null;  // { id, targetX, run, speed }

  let talkEnergy = 0;
  let hostStatus = '';
  let blinkTimer = 2.6 + Math.random() * 2.2;
  let blinkPhase = -1;
  let lookCurrent = [0, 0];
  let cursorPoint = null;

  const particles = [];

  const safeEmit = (kind, detail) => {
    try { host.emit?.(kind, detail); } catch {}
  };

  const setMode = (nextMode) => {
    if (mode !== nextMode) {
      mode = nextMode;
      modeTime = 0;
      safeEmit('mode', { mode: nextMode });
    }
  };

  const visualFacingSign = () => (fixedFacing ? 1 : facing);

  const getExtent = () => {
    const ext = figure.extent;
    if (Array.isArray(ext) && ext.length === 4 && ext.every(Number.isFinite)) return ext;
    return [44, 28, 212, 256];
  };

  const getRawHits = () => {
    const h = figure.hits;
    if (Array.isArray(h) && h.length > 0) return h;
    return [[128, 148, 56]];
  };

  const clampX = (x, b) => {
    const margin = 20 * b.S;
    return clamp(x, margin, Math.max(margin, b.W - margin));
  };

  const clampY = (y, b) => {
    const minY = 24 * b.S;
    const maxY = Math.max(b.floorY, b.H - 4 * b.S);
    return clamp(y, minY, maxY);
  };

  const findSupportingLedge = (x, y, b, tolerance = 6) => {
    if (!windowLedges || pinPlacement) return null;
    for (const lg of b.ledges) {
      if (!lg || !Number.isFinite(lg.y) || !Number.isFinite(lg.x0) || !Number.isFinite(lg.x1)) continue;
      if (x >= lg.x0 - 8 && x <= lg.x1 + 8 && Math.abs(y - lg.y) <= tolerance) {
        return lg;
      }
    }
    return null;
  };

  const spawnHeartParticles = (b) => {
    if (!kitParticles) return;
    const [x0, y0, x1] = getExtent();
    const headY = posY + (y0 - FOOT_ANCHOR_Y) * b.S;
    const span = (x1 - x0) * 0.35 * b.S;
    for (let i = 0; i < 3; i++) {
      const path = doc.createElementNS(SVG_NS, 'circle');
      const px = posX + (i - 1) * span * 0.6;
      const py = headY + 12 * b.S;
      path.setAttribute('cx', px.toFixed(1));
      path.setAttribute('cy', py.toFixed(1));
      path.setAttribute('r', (3.5 * b.S).toFixed(1));
      path.setAttribute('fill', '#ff6b9d');
      path.setAttribute('opacity', '0.85');
      particleG.appendChild(path);
      particles.push({ el: path, x: px, y: py, vy: -24 * b.S, age: 0, life: 0.9 + i * 0.15 });
    }
  };

  const updateParticles = (dt) => {
    if (!particles.length) return;
    if (!kitParticles) {
      while (particles.length) particles.pop().el.remove();
      particleG.replaceChildren();
      return;
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        p.el.remove();
        particles.splice(i, 1);
        continue;
      }
      p.y += p.vy * dt;
      p.el.setAttribute('cy', p.y.toFixed(1));
      p.el.setAttribute('opacity', Math.max(0, 0.85 * (1 - p.age / p.life)).toFixed(2));
    }
  };

  const stageToLogoPoint = (sx, sy, b) => {
    const vf = visualFacingSign();
    return {
      x: FOOT_ANCHOR_X + vf * ((sx - posX) / b.S),
      y: FOOT_ANCHOR_Y + (sy - posY) / b.S,
    };
  };

  const computeLayout = (b = readBounds()) => {
    const [x0, y0, x1, y1] = getExtent();
    const vf = visualFacingSign();
    const w = Math.max(1, (x1 - x0) * b.S);
    const h = Math.max(1, (y1 - y0) * b.S);
    const left = vf >= 0
      ? posX + (x0 - FOOT_ANCHOR_X) * b.S
      : posX + (FOOT_ANCHOR_X - x1) * b.S;
    const top = posY + (y0 - FOOT_ANCHOR_Y) * b.S;

    const hit = getRawHits().map(([hx, hy, hr]) => ({
      x: posX + vf * (hx - FOOT_ANCHOR_X) * b.S,
      y: posY + (hy - FOOT_ANCHOR_Y) * b.S,
      r: Math.max(4, hr * b.S),
    }));

    const anchors = figure.anchors;
    const bubbleX = anchors?.bubble ? posX + vf * (anchors.bubble[0] - FOOT_ANCHOR_X) * b.S : posX;
    const bubbleY = anchors?.bubble ? posY + (anchors.bubble[1] - FOOT_ANCHOR_Y) * b.S : Math.max(12 * b.S, top - 6 * b.S);

    const offFloor = pinPlacement
      || (freeGround && Math.abs(posY - b.floorY) > 1.5)
      || restingOnLedge
      || (mode === 'air' && Math.abs(posY - b.floorY) > 1.5);

    const cx = left + w / 2;
    const cy = top + h / 2;
    const reach = w / 2;

    return {
      x: posX,
      ...(offFloor ? { y: posY } : {}),
      facing,
      mode,
      busy: Boolean(activeGesture || climbState || walkState),
      moving: mode === 'walk' || mode === 'run' || mode === 'drag' || mode === 'air' || Boolean(climbState),
      pressing,
      cursor: mode === 'drag' ? 'grabbing' : 'grab',
      box: { x: left, y: top, w, h },
      hit,
      bubble: { x: bubbleX, y: bubbleY },
      side: { x: cx, y: cy, reach, reachLeft: reach, reachRight: reach },
    };
  };

  const renderDomAndFigure = (b, dt) => {
    svg.setAttribute('viewBox', `0 0 ${b.W} ${b.H}`);

    const vf = visualFacingSign();
    const breathAmp = breathingScale && mode !== 'drag' ? 0.015 * Math.sin(simTime * 2.25) : 0;
    const sy = b.S * (1 + breathAmp);
    const sx = vf * b.S * (1 - breathAmp * 0.35);

    let rotDeg = tiltDeg + leanDeg;
    if (typeof figure.groupTilt === 'function') {
      const customTilt = figure.groupTilt(mode, tiltDeg, leanDeg);
      if (Number.isFinite(customTilt)) rotDeg = customTilt;
    }

    artG.setAttribute(
      'transform',
      `translate(${posX.toFixed(3)} ${posY.toFixed(3)}) rotate(${rotDeg.toFixed(3)}) scale(${sx.toFixed(4)} ${sy.toFixed(4)}) translate(-${FOOT_ANCHOR_X} -${FOOT_ANCHOR_Y})`,
    );

    if (!groundShadow) {
      shadowEl.style.display = 'none';
      shadowEl.setAttribute('opacity', '0');
    } else {
      shadowEl.style.display = '';
      const supportY = restingOnLedge ? posY : b.floorY;
      const altitude = Math.max(0, supportY - posY);
      const airFactor = clamp(1 - altitude / (220 * b.S), 0.2, 1);
      shadowEl.setAttribute('cx', posX.toFixed(2));
      shadowEl.setAttribute('cy', supportY.toFixed(2));
      shadowEl.setAttribute('rx', (42 * b.S * airFactor).toFixed(2));
      shadowEl.setAttribute('ry', (8.5 * b.S * airFactor).toFixed(2));
      shadowEl.setAttribute('opacity', (0.24 * airFactor).toFixed(3));
    }

    let blinkVal = 0;
    if (blinkPhase >= 0) {
      const half = 0.075;
      blinkVal = blinkPhase < half ? blinkPhase / half : Math.max(0, 1 - (blinkPhase - half) / half);
    }

    const faceSpec = (FACES[currentFace] ?? FACES.neutral).f(faceTimer);
    const talkPulse = talkEnergy > 0.01
      ? talkEnergy * (0.55 + 0.45 * Math.abs(Math.sin(simTime * 15)))
      : 0;
    const baseGap = faceSpec.gap?.[0] ?? 50;
    const facePayload = {
      ...faceSpec,
      gap: [baseGap + 12 * talkPulse],
    };

    const framePayload = {
      t: simTime,
      dt,
      mode,
      modeT: modeTime,
      facing: vf,
      face: currentFace,
      gesture: activeGesture,
      blink: blinkVal,
      eyeClose: mode === 'sleep' ? 1 : 0,
      drowse: currentFace === 'sleepy' ? 0.6 : 0,
      talk: talkPulse,
      look: [lookCurrent[0], lookCurrent[1]],
      tilt: tiltDeg,
      lean: leanDeg,
      status: hostStatus,
    };

    if (fixedFacing) figure.kitFacing = facing;
    figure.draw?.(artG, facePayload, framePayload);
  };

  const allWordSet = new Set([...KIT_EXPRESSIONS, ...KIT_MOTIONS, ...Object.keys(customWords)]);

  const triggerWord = (word) => {
    if (typeof word !== 'string' || !word) return false;
    const custom = Object.hasOwn(customWords, word) ? customWords[word] : null;
    if (!allWordSet.has(word) && !custom) return false;

    if (word === 'turn' || word === 'spin') {
      if (fixedFacing) return false;
      facing = facing === 1 ? -1 : 1;
      return true;
    }
    if (word === 'stand') {
      if (mode === 'sit' || mode === 'sleep') setMode('idle');
      currentFace = 'neutral';
      activeGesture = null;
      return true;
    }
    if (word === 'sit') {
      walkState = null;
      setMode('sit');
      if (custom?.motion) {
        activeGesture = word;
        gestureTimer = Math.max(0.25, Number(custom.motion.seconds) || 2);
      }
      return true;
    }
    if (word === 'sleep') {
      walkState = null;
      setMode('sleep');
      currentFace = 'sleepy';
      return true;
    }

    if (custom?.motion) {
      activeGesture = word;
      gestureTimer = Math.max(0.2, Number(custom.motion.seconds) || 1.5);
      return true;
    }

    if (custom?.expression || KIT_EXPRESSIONS.includes(word)) {
      currentFace = word;
      faceTimer = 0;
      if (word === 'love') spawnHeartParticles(readBounds());
      return true;
    }

    if (KIT_MOTIONS.includes(word)) {
      activeGesture = word;
      gestureTimer = 1.4;
      if (word === 'jump' && mode !== 'drag' && !pinPlacement) {
        pendingJump = true;
        stateDuration = 0.12;
        setMode('crouch');
      } else if (word === 'crouch') {
        pendingJump = false;
        stateDuration = 0.24;
        setMode('crouch');
      } else if (word === 'wake') {
        currentFace = 'neutral';
        stateDuration = 1.2;
        setMode('wake');
      }
      return true;
    }

    return false;
  };

  const settleAfterRelease = (b) => {
    if (pinPlacement) {
      posX = clampX(posX, b);
      posY = clampY(posY, b);
      vy = 0;
      restingOnLedge = false;
      return;
    }
    if (windowLedges) {
      const ledge = findSupportingLedge(posX, posY, b, 28 * b.S);
      if (ledge) {
        posY = ledge.y;
        vy = 0;
        restingOnLedge = true;
        return;
      }
    }
    if (freeGround) {
      posX = clampX(posX, b);
      posY = clampY(posY, b);
      vy = 0;
      return;
    }
    restingOnLedge = false;
    setMode('air');
  };

  const body = {
    words: [...allWordSet],

    step(dt, draw = true) {
      const stepDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 1 / 60;
      const b = readBounds();
      simTime += stepDt;
      modeTime += stepDt;
      faceTimer += stepDt;
      if (holdTimer > 0) holdTimer = Math.max(0, holdTimer - stepDt);

      // Blink update
      if (blinkPhase >= 0) {
        blinkPhase += stepDt;
        if (blinkPhase >= 0.15) {
          blinkPhase = -1;
          blinkTimer = 2.4 + Math.random() * 2.8;
        }
      } else {
        blinkTimer -= stepDt;
        if (blinkTimer <= 0) blinkPhase = 0;
      }

      // Gesture decay
      if (activeGesture) {
        gestureTimer -= stepDt;
        if (gestureTimer <= 0) {
          activeGesture = null;
          gestureTimer = 0;
        }
      }

      // Talk decay
      if (talkEnergy > 0) {
        talkEnergy = Math.max(0, talkEnergy - stepDt * 1.8);
      }

      // Transient crouch / wake state transitions
      if (mode === 'crouch' || mode === 'wake') {
        if (stateDuration > 0) {
          stateDuration -= stepDt;
          if (stateDuration <= 0) {
            if (mode === 'crouch' && pendingJump && !pinPlacement) {
              pendingJump = false;
              vy = -360 * b.S;
              restingOnLedge = false;
              setMode('air');
            } else {
              pendingJump = false;
              setMode('idle');
            }
          }
        }
      }

      const prevX = posX;

      // Kinematics
      if (mode === 'drag') {
        const alpha = 1 - Math.exp(-24 * stepDt);
        posX += (dragTarget.x - posX) * alpha;
        posY += (dragTarget.y - posY) * alpha;
        posX = clampX(posX, b);
        posY = clampY(posY, b);
      } else if (climbState) {
        climbState.elapsed += stepDt;
        const p = clamp(climbState.elapsed / climbState.duration, 0, 1);
        const ease = 1 - Math.pow(1 - p, 3);
        posX = climbState.startX + (climbState.targetX - climbState.startX) * ease;
        const arc = Math.sin(p * Math.PI) * 28 * b.S;
        posY = climbState.startY + (climbState.targetY - climbState.startY) * ease - arc;
        if (p >= 1) {
          posX = climbState.targetX;
          posY = climbState.targetY;
          climbState = null;
          vy = 0;
          restingOnLedge = Boolean(findSupportingLedge(posX, posY, b, 8));
          setMode('idle');
        }
      } else {
        // Support & gravity verification
        if (!pinPlacement && !freeGround) {
          if (restingOnLedge) {
            const stillThere = findSupportingLedge(posX, posY, b, 6);
            if (stillThere) {
              posY = stillThere.y;
            } else if (!hasFullscreenOverlay(b)) {
              restingOnLedge = false;
              setMode('air');
            }
          }
          if (mode === 'air' || (!restingOnLedge && Math.abs(posY - b.floorY) > 1.5)) {
            const prevY = posY;
            vy += 2600 * b.S * stepDt;
            posY += vy * stepDt;
            let landed = false;
            if (windowLedges && vy >= 0) {
              for (const lg of b.ledges) {
                if (posX >= lg.x0 - 8 && posX <= lg.x1 + 8 && prevY <= lg.y + 4 && posY >= lg.y) {
                  posY = lg.y;
                  vy = 0;
                  restingOnLedge = true;
                  landed = true;
                  break;
                }
              }
            }
            if (!landed && posY >= b.floorY) {
              posY = b.floorY;
              vy = 0;
              restingOnLedge = false;
              landed = true;
            }
            if (landed && mode === 'air') {
              setMode('idle');
            }
          }
        }

        // Walking
        if (walkState) {
          const dx = walkState.targetX - posX;
          const speedPx = (walkState.run ? 210 : 120) * b.S * walkState.speed;
          const stepMove = speedPx * stepDt;
          if (Math.abs(dx) <= stepMove) {
            posX = walkState.targetX;
            walkState = null;
            if (mode === 'walk' || mode === 'run') setMode('idle');
          } else {
            facing = dx >= 0 ? 1 : -1;
            posX += Math.sign(dx) * stepMove;
          }
          posX = clampX(posX, b);
        } else if (roamMode !== 'off' && !pinPlacement && holdTimer <= 0 && mode === 'idle' && !pressing) {
          roamTimer -= stepDt;
          if (roamTimer <= 0) {
            roamTimer = 4 + Math.random() * 5;
            const span = Math.min(160 * b.S, b.W * 0.25);
            const nextX = clampX(posX + (Math.random() * 2 - 1) * span, b);
            if (Math.abs(nextX - posX) > 16 * b.S) {
              this.walk(nextX, false, 0.85);
            }
          }
        }
      }

      // Tilt & lean smoothing from horizontal velocity
      const instVelX = stepDt > 0 ? (posX - prevX) / stepDt : 0;
      lastVelX += (instVelX - lastVelX) * (1 - Math.exp(-12 * stepDt));
      const targetTilt = mode === 'drag'
        ? clamp((lastVelX / Math.max(40, 320 * b.S)) * 14 * dragFeedback, -18, 18)
        : 0;
      const targetLean = (mode === 'walk' || mode === 'run')
        ? clamp((lastVelX / Math.max(40, 220 * b.S)) * 4, -6, 6)
        : 0;
      tiltDeg += (targetTilt - tiltDeg) * (1 - Math.exp(-14 * stepDt));
      leanDeg += (targetLean - leanDeg) * (1 - Math.exp(-12 * stepDt));

      // Cursor gaze smoothing (rate = 9, matches live2d.js KIT_LOOK_RATE)
      let targetLookX = 0;
      let targetLookY = 0;
      if (pointerInside && cursorPoint && mode !== 'drag' && mode !== 'sleep') {
        const vf = visualFacingSign();
        const headY = posY - 140 * b.S;
        const normX = clamp((cursorPoint.x - posX) / Math.max(80, 260 * b.S), -1, 1) * vf;
        const normY = clamp((headY - cursorPoint.y) / Math.max(80, 220 * b.S), -1, 1);
        targetLookX = normX;
        targetLookY = normY;
      }
      const lookAlpha = -Math.expm1(-9 * stepDt);
      lookCurrent[0] += (targetLookX - lookCurrent[0]) * lookAlpha;
      lookCurrent[1] += (targetLookY - lookCurrent[1]) * lookAlpha;

      updateParticles(stepDt);

      if (draw) {
        renderDomAndFigure(b, stepDt);
      }
    },

    layout() {
      return computeLayout();
    },

    do(word) {
      return triggerWord(word);
    },

    walk(targetX, run = false, speed = 1) {
      if (pinPlacement || !Number.isFinite(targetX)) return false;
      const b = readBounds();
      const goalX = clampX(Number(targetX), b);
      if (Math.abs(goalX - posX) < 1.5) return false;
      facing = goalX >= posX ? 1 : -1;
      walkState = {
        targetX: goalX,
        run: Boolean(run),
        speed: Math.max(0.2, Number(speed) || 1),
      };
      setMode(run ? 'run' : 'walk');
      return true;
    },

    stopWalk() {
      if (walkState) {
        walkState = null;
        if (mode === 'walk' || mode === 'run') setMode('idle');
      }
    },

    move(args, id) {
      if (args?.to === 'window-top') {
        if (!windowLedges || pinPlacement) return false;
        const b = readBounds();
        const valid = b.ledges.filter(lg => lg && Number.isFinite(lg.y) && Number.isFinite(lg.x0) && Number.isFinite(lg.x1) && lg.x1 - lg.x0 >= 24);
        if (!valid.length) return false;
        let best = null;
        let bestDist = Infinity;
        for (const lg of valid) {
          const cx = clamp(posX, lg.x0 + 16, lg.x1 - 16);
          const dist = Math.hypot(cx - posX, lg.y - posY);
          if (dist < bestDist) {
            bestDist = dist;
            best = { x: cx, y: lg.y };
          }
        }
        if (!best) return false;
        walkState = null;
        climbState = {
          id,
          startX: posX,
          startY: posY,
          targetX: clampX(best.x, b),
          targetY: best.y,
          elapsed: 0,
          duration: args.run ? 0.35 : 0.55,
        };
        setMode('air');
        return true;
      }
      if (Number.isFinite(args?.x)) {
        return this.walk(Number(args.x), Boolean(args?.run), Number(args?.speed) || 1);
      }
      return false;
    },

    pointer(type, p) {
      const b = readBounds();
      if (type === 'leave') {
        pointerInside = false;
        return;
      }
      if (type === 'cancel') {
        pointerInside = false;
        pressing = false;
        downInfo = null;
        if (mode === 'drag') {
          settleAfterRelease(b);
          if (mode === 'drag') setMode('idle');
        }
        return;
      }

      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        cursorPoint = { x: p.x, y: p.y };
        pointerInside = true;
      }

      const nowT = Number.isFinite(p?.t) ? Number(p.t) : simTime * 1000;

      if (type === 'down' && p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        pressing = true;
        downInfo = { x: p.x, y: p.y, t: nowT };
        grabOffset = { x: posX - p.x, y: posY - p.y };
        dragTarget = { x: posX, y: posY };
        return;
      }

      if (type === 'move' && pressing && downInfo && p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        const dist = Math.hypot(p.x - downInfo.x, p.y - downInfo.y);
        if (mode !== 'drag' && dist >= 5) {
          walkState = null;
          climbState = null;
          restingOnLedge = false;
          setMode('drag');
          safeEmit('touch', { kind: 'grab', x: posX, y: posY });
        }
        if (mode === 'drag') {
          dragTarget = {
            x: clampX(p.x + grabOffset.x, b),
            y: clampY(p.y + grabOffset.y, b),
          };
        }
        return;
      }

      if (type === 'up') {
        if (mode === 'drag') {
          if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
            posX = clampX(p.x + grabOffset.x, b);
            posY = clampY(p.y + grabOffset.y, b);
          }
          pressing = false;
          downInfo = null;
          settleAfterRelease(b);
          safeEmit('touch', { kind: 'drop', x: posX, y: posY });
          if (mode === 'drag') setMode('idle');
          return;
        }

        if (pressing && downInfo) {
          const tapX = Number.isFinite(p?.x) ? p.x : downInfo.x;
          const tapY = Number.isFinite(p?.y) ? p.y : downInfo.y;
          const moved = Math.hypot(tapX - downInfo.x, tapY - downInfo.y);
          if (moved < 8 && nowT - downInfo.t < 350) {
            if (mode === 'sleep') {
              currentFace = 'neutral';
              stateDuration = 1.2;
              setMode('wake');
            } else {
              const logoPt = stageToLogoPoint(tapX, tapY, b);
              let pokeRes;
              if (typeof figure.poke === 'function') {
                pokeRes = figure.poke(logoPt);
              } else {
                currentFace = 'happy';
                faceTimer = 0;
                pendingJump = false;
                stateDuration = 0.24;
                setMode('crouch');
              }
              const part = typeof pokeRes === 'string' ? pokeRes : pokeRes?.part;
              safeEmit('touch', {
                kind: 'tap',
                x: tapX,
                y: tapY,
                ...(part ? { part } : {}),
              });
            }
          }
        }
        pressing = false;
        downInfo = null;
      }
    },

    shift(dxOrPoint, dy) {
      const b = readBounds();
      if (typeof dxOrPoint === 'number' && Number.isFinite(dxOrPoint)) {
        posX = clampX(posX + dxOrPoint, b);
        if (typeof dy === 'number' && Number.isFinite(dy)) {
          posY = clampY(posY + dy, b);
          restingOnLedge = false;
        }
      } else if (dxOrPoint && typeof dxOrPoint === 'object' && Number.isFinite(dxOrPoint.x) && Number.isFinite(dxOrPoint.y)) {
        if (mode !== 'drag') setMode('drag');
        dragTarget = {
          x: clampX(dxOrPoint.x + grabOffset.x, b),
          y: clampY(dxOrPoint.y + grabOffset.y, b),
        };
        posX = dragTarget.x;
        posY = dragTarget.y;
      }
    },

    drop(p) {
      const b = readBounds();
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        posX = clampX(mode === 'drag' ? p.x + grabOffset.x : p.x, b);
        posY = clampY(mode === 'drag' ? p.y + grabOffset.y : p.y, b);
      }
      const wasDrag = mode === 'drag';
      pressing = false;
      downInfo = null;
      settleAfterRelease(b);
      if (wasDrag) {
        safeEmit('touch', { kind: 'drop', x: posX, y: posY });
        if (mode === 'drag') setMode('idle');
      }
    },

    place(x, nextFacing, y) {
      const b = readBounds();
      if (Number.isFinite(x)) posX = clampX(Number(x), b);
      if (nextFacing === 1 || nextFacing === -1) facing = nextFacing;
      if (Number.isFinite(y)) {
        posY = clampY(Number(y), b);
        restingOnLedge = Boolean(findSupportingLedge(posX, posY, b, 6));
      }
    },

    set(state = {}) {
      if (!state || typeof state !== 'object') return;
      if (state.roam === 'off') {
        roamMode = 'off';
        this.stopWalk();
      } else if (typeof state.roam === 'string') {
        roamMode = state.roam;
      }
      if (Number.isFinite(state.hold) && state.hold > 0) {
        holdTimer = Number(state.hold);
      }
      if (typeof state.status === 'string') {
        hostStatus = state.status;
      }
      if (typeof state.theme === 'string' && doc?.documentElement) {
        doc.documentElement.dataset.theme = state.theme;
      }
    },

    cue(kind) {
      if (kind === 'cheer' || kind === 'happy') {
        currentFace = 'happy';
        faceTimer = 0;
      } else if (typeof kind === 'string' && allWordSet.has(kind)) {
        triggerWord(kind);
      }
    },

    talk(level = 1) {
      talkEnergy = typeof level === 'number' ? clamp(level, 0, 1) : (level ? 1 : 0);
    },

    resize() {
      const b = readBounds();
      posX = clampX(posX, b);
      if (!pinPlacement && !freeGround && !restingOnLedge && mode !== 'air') {
        posY = b.floorY;
      }
      svg.setAttribute('viewBox', `0 0 ${b.W} ${b.H}`);
    },

    dispose() {
      while (particles.length) particles.pop().el.remove();
      try { figure.dispose?.(); } catch {}
      svg.remove();
    },
  };

  return body;
}
