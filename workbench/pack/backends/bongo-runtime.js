/**
 * BongoCat 原生轻量运行组件（无 Pixi、无果冻物理、直接由 easy-live2d 驱动）。
 *
 * 对齐 ayangweb/BongoCat 技术设计契约与 Coopanion figure-frame (api 2) 宿主契约：
 * - 加载期自动校准 .moc3 网格顶点极性（calibrateBongoAxisSigns），默认屏幕空间同向跟手，自动补偿水平画面镜像
 * - 支持独立反转鼠标左右（面对面模式）、反转鼠标上下、暂停鼠标跟随与 0.75 平滑系数
 * - 窄键位贴图横向居中补偿 + 键帽贴图预解码防闪烁 + 无键帽时左右爪交替拍桌回退
 * - 裸桌面挂件身体契约（零 pet-body 挤压/呼吸缩放/脚底阴影），支持拖拽、可选贴靠边、截图遮罩稳态保护与低功耗降帧
 */
import { HitTestHelper, ModelLoader } from '../vendor/easy-live2d/core.js';
import { createFigureVoicePlayback, createVoiceMouthEnvelope } from './voice-playback.js';
import { keyArtwork } from './bongo.js';
import {
  BONGO_EXPR_AXIS,
  BONGO_EXPR_NONE,
  bongoKeyOverlayLayout,
  calibrateBongoAxisSigns,
  computeBongoMouseParams,
  mapNormalizedBongoParam,
  normalizeBongoSettings,
  stepCursorSmooth,
} from './bongo-config.js';

export {
  BONGO_EXPR_AXIS,
  BONGO_EXPR_NONE,
  bongoKeyOverlayLayout,
  calibrateBongoAxisSigns,
  computeBongoMouseParams,
  mapNormalizedBongoParam,
  normalizeBongoSettings,
  stepCursorSmooth,
};

const XHTML = 'http://www.w3.org/1999/xhtml';
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function defaultLoadImage(doc, url) {
  return new Promise((resolve, reject) => {
    const img = doc.defaultView ? new doc.defaultView.Image() : doc.createElement('img');
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`图片加载失败：${url}`));
    img.src = String(url);
  });
}

async function loadLegacyBongoSpec(resolveUrl) {
  const modelsMod = await import(String(resolveUrl('models/index.js')));
  const firstKey = Object.keys(modelsMod.models ?? {})[0];
  const entry = modelsMod.models?.[firstKey];
  if (!entry) throw new Error('缺少 BongoCat 配置与模型入口');
  const prefix = `models/${entry.id}/`;
  const [profileMod, modelMod, physicsMod] = await Promise.all([
    import(String(resolveUrl(prefix + 'profile.js'))),
    import(String(resolveUrl(prefix + entry.model))),
    entry.physics ? import(String(resolveUrl(prefix + entry.physics))).catch(() => null) : Promise.resolve(null),
  ]);
  const profile = profileMod.default ?? {};
  const bongo = profile.bongo ?? { background: null, keys: [{}, {}] };
  const mapLegacyAssets = (obj) => {
    const out = {};
    for (const [k, v] of Object.entries(obj ?? {})) {
      if (v?.file) out[k.toLowerCase()] = { ...v, file: prefix + v.file };
    }
    return out;
  };
  return {
    legacy: true,
    mode: 'standard',
    modelJson: modelMod.default,
    mocUrl: resolveUrl(prefix + entry.moc),
    physicsJson: physicsMod?.default ?? null,
    poseJson: null,
    textureUrls: (entry.textures ?? []).map((t) => resolveUrl(prefix + t)),
    resources: {
      background: bongo.background ? { ...bongo.background, file: prefix + bongo.background.file } : null,
      leftKeys: mapLegacyAssets(bongo.keys?.[0]),
      rightKeys: mapLegacyAssets(bongo.keys?.[1]),
    },
    settings: normalizeBongoSettings({
      placement: profile.placement ?? 'pin',
      windowSnap: profile.windowSnap,
    }),
    motions: [],
    expressions: [],
  };
}

async function loadDirectBongoSpec(bongoData, resolveUrl) {
  const modelUrl = resolveUrl(bongoData.modelPath);
  const modelDirPrefix = bongoData.modelPath.includes('/')
    ? bongoData.modelPath.slice(0, bongoData.modelPath.lastIndexOf('/') + 1)
    : '';
  const resolveRel = (rel) => resolveUrl(modelDirPrefix + String(rel).replace(/^\.\//, ''));
  const modelJson = await fetch(modelUrl, { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error(`读取 ${bongoData.modelPath} 失败`);
    return r.json();
  });
  const refs = modelJson.FileReferences?.FileReferences ?? modelJson.FileReferences ?? {};
  const mocUrl = resolveRel(refs.Moc ?? refs.MocFile);
  const [physicsJson, poseJson] = await Promise.all([
    refs.Physics ? fetch(resolveRel(refs.Physics), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null,
    refs.Pose ? fetch(resolveRel(refs.Pose), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null,
  ]);
  const textureUrls = (refs.Textures ?? []).map((t) => resolveRel(t));
  const normalizeKeyMap = (map) => {
    const out = {};
    for (const [k, v] of Object.entries(map ?? {})) {
      if (v?.file) out[k.toLowerCase()] = v;
    }
    return out;
  };
  return {
    legacy: false,
    mode: bongoData.mode || 'standard',
    modelDirPrefix,
    modelJson,
    mocUrl,
    physicsJson,
    poseJson,
    textureUrls,
    resources: {
      background: bongoData.resources?.background ?? null,
      cover: bongoData.resources?.cover ?? null,
      leftKeys: normalizeKeyMap(bongoData.resources?.leftKeys),
      rightKeys: normalizeKeyMap(bongoData.resources?.rightKeys),
    },
    settings: normalizeBongoSettings(bongoData.settings),
    motions: Array.isArray(bongoData.actions?.motions) ? bongoData.actions.motions : [],
    expressions: Array.isArray(bongoData.actions?.expressions) ? bongoData.actions.expressions : [],
  };
}

export async function createBongoBody(base, opts = {}) {
  const { host } = opts;
  const doc = host.root.ownerDocument;
  const resolveUrl = (rel) => {
    if (typeof opts.asset === 'function') {
      const u = opts.asset(rel);
      return u instanceof URL ? u : new URL(String(u), base);
    }
    return new URL(rel, base);
  };
  const loadImage = opts.loadImage || ((u) => defaultLoadImage(doc, u));

  const [bongoJson, manifest] = await Promise.all([
    fetch(resolveUrl('bongo.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    fetch(resolveUrl('figure.json'), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);

  const spec = bongoJson ? await loadDirectBongoSpec(bongoJson, resolveUrl) : await loadLegacyBongoSpec(resolveUrl);
  const settings = spec.settings;
  const mocBuffer = await fetch(spec.mocUrl, { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error('读取 BongoCat moc3 失败');
    return r.arrayBuffer();
  });

  // Bare DOM widget container inside host.root — zero SVG jelly squash or ground shadow.
  const widgetEl = doc.createElementNS(XHTML, 'div');
  widgetEl.className = 'bongo-widget-root';
  widgetEl.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;user-select:none;transform-origin:0 0;will-change:transform;';

  const sceneEl = doc.createElementNS(XHTML, 'div');
  sceneEl.className = 'bongo-widget-scene';
  sceneEl.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;';
  if (settings.mirror) sceneEl.style.transform = 'scaleX(-1)';

  const makeLayerImg = (cls) => {
    const img = doc.createElementNS(XHTML, 'img');
    img.className = cls;
    img.alt = '';
    img.crossOrigin = 'anonymous';
    img.decoding = 'sync';
    img.hidden = true;
    img.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;user-select:none;';
    return img;
  };
  const bgImg = makeLayerImg('bongo-bg');
  const leftKeyImg = makeLayerImg('bongo-key-left');
  const rightKeyImg = makeLayerImg('bongo-key-right');

  const canvas = doc.createElementNS(XHTML, 'canvas');
  canvas.className = 'bongo-gl';
  canvas.width = 612;
  canvas.height = 354;
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;';

  sceneEl.append(bgImg, canvas, leftKeyImg, rightKeyImg);
  widgetEl.appendChild(sceneEl);
  host.root.appendChild(widgetEl);

  if (spec.resources.background?.file) {
    bgImg.onerror = () => { bgImg.hidden = true; };
    bgImg.src = String(resolveUrl(spec.resources.background.file));
    bgImg.hidden = false;
  }

  // Warm key overlay image cache in background so first key tap never flashes blank while decoding.
  const preloadedKeyImages = [];
  if (!opts.preview && doc.defaultView?.Image) {
    const seenUrls = new Set();
    for (const map of [spec.resources.leftKeys, spec.resources.rightKeys]) {
      for (const asset of Object.values(map ?? {})) {
        if (!asset?.file) continue;
        const href = String(resolveUrl(asset.file));
        if (seenUrls.has(href)) continue;
        seenUrls.add(href);
        const preload = new doc.defaultView.Image();
        preload.crossOrigin = 'anonymous';
        preload.src = href;
        preloadedKeyImages.push(preload);
      }
    }
  }

  const model = await ModelLoader.load({
    canvas,
    modelJson: spec.modelJson,
    mocBuffer,
    physicsJson: spec.physicsJson,
    poseJson: spec.poseJson,
    textureUrls: spec.textureUrls,
    loadImage,
    maxTextureSize: opts.preview && Number.isFinite(opts.previewSize) ? opts.previewSize : 0,
  });

  // Preload motions & expressions from bongo.json (raw files, zero base64 splitting).
  const actionMap = new Map();
  await Promise.all([
    ...spec.motions.map(async (m) => {
      try {
        const buf = await fetch(resolveUrl(m.file), { cache: 'no-store' }).then((r) => (r.ok ? r.arrayBuffer() : null));
        if (!buf) return;
        const json = JSON.parse(new TextDecoder().decode(buf));
        const isIdle = /^idle$/i.test(String(m.group || ''));
        const reg = model.motions.registerMotion(m.id, buf, json, {
          eyeBlinkIds: model._eyeBlinkIds,
          lipSyncIds: model._lipSyncIds,
          isIdle,
        });
        if (reg) actionMap.set(m.id, { kind: 'motion', id: m.id, seconds: reg.duration, isIdle });
      } catch (e) {
        console.warn('[bongo] motion load skipped:', m.id, e);
      }
    }),
    ...spec.expressions.map(async (e) => {
      try {
        const json = await fetch(resolveUrl(e.file), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
        if (!json) return;
        model.expressions.registerExpression(e.id, json, e.name || e.id);
        actionMap.set(e.id, { kind: 'expression', id: e.id, seconds: Number(e.seconds) || 1.4 });
      } catch (err) {
        console.warn('[bongo] expression load skipped:', e.id, err);
      }
    }),
  ]);

  const paramBounds = new Map();
  for (const name of [
    'ParamMouseX', 'ParamMouseY', 'ParamAngleX', 'ParamAngleY', 'ParamAngleZ',
    'ParamEyeBallX', 'ParamEyeBallY', 'ParamMouseLeftDown', 'ParamMouseRightDown',
    'CatParamLeftHandDown', 'CatParamRightHandDown',
  ]) {
    const b = model.getParameterBounds(name);
    if (b) paramBounds.set(name, b);
  }
  const axisSigns = calibrateBongoAxisSigns(model, paramBounds);

  const leftKeysList = Object.keys(spec.resources.leftKeys);
  const rightKeysList = Object.keys(spec.resources.rightKeys);
  const hasAnyKeyArt = leftKeysList.length > 0 || rightKeysList.length > 0;

  // Voice & bubble lip-sync support.
  const voiceEnvelope = createVoiceMouthEnvelope();
  let voiceMouth = 0;
  let talkPulse = 0;
  const voicePlayback = !opts.preview ? createFigureVoicePlayback(doc, resolveUrl) : null;

  // Preset scheme map for Dress up schemes / presets.
  const presetSchemes = new Map();
  for (const preset of manifest?.presets ?? []) {
    if (preset?.id && preset?.pick && Array.isArray(manifest?.axes)) {
      const schemeStr = manifest.axes.map((ax) => preset.pick[ax.id]).filter(Boolean).join('-');
      if (schemeStr) presetSchemes.set(preset.id, schemeStr);
    }
  }

  // Aspect & stage geometry
  const aspectW = spec.resources.background?.w || model.canvasInfo.pixelWidth || 612;
  const aspectH = spec.resources.background?.h || model.canvasInfo.pixelHeight || 354;
  const aspect = clamp(aspectW / Math.max(1, aspectH), 0.4, 3.2);

  let lastValidBounds = { W: 800, H: 600, floorY: 560, S: 1 };
  const stageBounds = () => {
    const b = host.bounds?.() ?? lastValidBounds;
    const rawW = Number(b.W);
    const rawH = Number(b.H);
    const S = Number.isFinite(b.S) && b.S > 0 ? b.S : lastValidBounds.S;
    if (rawW >= 120 && rawH >= 120) {
      lastValidBounds = {
        W: rawW,
        H: rawH,
        floorY: Number.isFinite(b.floorY) ? b.floorY : rawH - 24,
        S,
      };
    }
    const { W, H, floorY } = lastValidBounds;
    const ledges = Array.isArray(b.ledges) ? b.ledges : [];
    const windows = Array.isArray(b.windows) ? b.windows : [];
    const hasFullscreenOverlay = windows.some(
      (w) => w && w.x0 <= 2 && w.y0 <= 2 && w.x1 >= W - 2 && w.y1 >= H - 2,
    );
    return { W, H, floorY, S: lastValidBounds.S, ledges, hasFullscreenOverlay };
  };

  const widgetSize = (S) => {
    const baseH = 152 * S * settings.scale;
    const baseW = baseH * aspect;
    return { w: Math.round(baseW), h: Math.round(baseH) };
  };

  const initB = stageBounds();
  let posX = Number.isFinite(host.start?.x) ? host.start.x : initB.W * 0.78;
  let posY = Number.isFinite(host.start?.y)
    ? host.start.y
    : settings.placement === 'floor'
      ? initB.floorY
      : Math.min(initB.floorY, initB.H - 16 * initB.S);

  let snappedLedge = null;
  let snappedSide = null;
  let activeSnapPose = false;
  let dragging = false;
  let dragOffset = { x: 0, y: 0 };
  let downAt = null;
  let mousePressed = false;
  let targetCursor = null;
  let smoothCursor = null;
  let heldInput = null;
  let hostStatus = '';
  let persistentExprId = null;
  let tempExprTimer = 0;
  let idleQuietSec = 0;
  let throttleAccum = 0;
  let randomTimer = settings.randomBehavior.intervalSec * (0.85 + Math.random() * 0.3);
  let workTapClock = 0;
  let workBurstLeft = 0;
  let workPauseTimer = 0;
  let workActiveSide = 0;
  let workActiveKey = null;
  let manualTapTimer = 0;
  let manualTapSide = 0;
  let clickCursor = 0;

  const markActive = () => { idleQuietSec = 0; };
  const safeEmit = (kind, detail) => {
    try { host.emit?.(kind, detail); } catch { /* ignore */ }
  };

  function updateKeyElement(imgEl, asset) {
    if (!asset?.file) {
      imgEl.hidden = true;
      return;
    }
    const href = String(resolveUrl(asset.file));
    if (imgEl.getAttribute('src') !== href) imgEl.src = href;
    const rect = bongoKeyOverlayLayout(asset);
    imgEl.style.left = `${rect.leftPct}%`;
    imgEl.style.top = `${rect.topPct}%`;
    imgEl.style.width = `${rect.widthPct}%`;
    imgEl.style.height = `${rect.heightPct}%`;
    imgEl.hidden = false;
  }

  model.beforePhysics.addCallback((m) => {
    const b = stageBounds();
    if (smoothCursor && !settings.ignorePointer) {
      const mapped = computeBongoMouseParams(smoothCursor, b, paramBounds, {
        mirror: settings.mirror,
        mouseMirrorX: settings.mouseMirrorX,
        mouseMirrorY: settings.mouseMirrorY,
        ignorePointer: settings.ignorePointer,
        axisSigns,
      });
      if (mapped) {
        for (const [id, val] of Object.entries(mapped)) m.setParameter(id, val);
      }
    }
    if (mousePressed || heldInput?.primary) {
      const lb = paramBounds.get('ParamMouseLeftDown');
      if (lb) m.setParameter('ParamMouseLeftDown', lb.max);
    }
    if (heldInput?.secondary) {
      const rb = paramBounds.get('ParamMouseRightDown');
      if (rb) m.setParameter('ParamMouseRightDown', rb.max);
    }

    const keys = [...(heldInput?.keys ?? []), ...(workActiveKey ? [workActiveKey] : [])];
    const leftArt = keyArtwork(spec.resources.leftKeys, keys);
    const rightArt = keyArtwork(spec.resources.rightKeys, keys);
    updateKeyElement(leftKeyImg, leftArt);
    updateKeyElement(rightKeyImg, rightArt);

    const leftDown = Boolean(leftArt)
      || (!hasAnyKeyArt && keys.length > 0 && workActiveSide === 0)
      || (manualTapTimer > 0 && manualTapSide === 0);
    const rightDown = Boolean(rightArt)
      || (!hasAnyKeyArt && keys.length > 0 && workActiveSide === 1)
      || (manualTapTimer > 0 && manualTapSide === 1);

    if (leftDown) {
      const lp = paramBounds.get('CatParamLeftHandDown');
      if (lp) m.setParameter('CatParamLeftHandDown', lp.max);
    }
    if (rightDown) {
      const rp = paramBounds.get('CatParamRightHandDown');
      if (rp) m.setParameter('CatParamRightHandDown', rp.max);
    }
    m.effects.setLipSyncValue(Math.max(voiceMouth, talkPulse));
  });

  function stepWorkTyping(dt) {
    const isWorking = settings.workTyping && (
      hostStatus === 'working' || hostStatus === 'thinking' || hostStatus === 'typing' || hostStatus === 'coding'
      || hostStatus === 'write' || hostStatus === 'read'
    );
    if (!isWorking) {
      workActiveKey = null;
      workBurstLeft = 0;
      return;
    }
    markActive();
    if (workPauseTimer > 0) {
      workPauseTimer -= dt;
      workActiveKey = null;
      return;
    }
    workTapClock -= dt;
    if (workTapClock > 0) return;
    if (workBurstLeft <= 0) {
      workBurstLeft = 5 + Math.floor(Math.random() * 8);
    }
    workBurstLeft -= 1;
    workActiveSide = workActiveSide === 0 ? 1 : 0;
    const pool = workActiveSide === 0
      ? (leftKeysList.length ? leftKeysList : rightKeysList)
      : (rightKeysList.length ? rightKeysList : leftKeysList);
    workActiveKey = pool.length ? pool[Math.floor(Math.random() * pool.length)] : '__paw__';
    workTapClock = 0.085 + Math.random() * 0.065;
    if (workBurstLeft <= 0) {
      workPauseTimer = 0.28 + Math.random() * 0.55;
    }
  }

  function applySnapPoseState(docked) {
    if (!settings.snapPose) return;
    if (docked && !activeSnapPose) {
      activeSnapPose = true;
      triggerAction(settings.snapPose, { fromSnap: true });
    } else if (!docked && activeSnapPose) {
      activeSnapPose = false;
      if (persistentExprId) model.expressions.setExpression(persistentExprId);
      else model.expressions.clearExpression();
    }
  }

  function clampPositionToBounds(b, sz) {
    const halfW = sz.w / 2;
    posX = clamp(posX, halfW, Math.max(halfW, b.W - halfW));
    posY = clamp(posY, sz.h, b.H);
  }

  function settleReleaseSnapping() {
    const b = stageBounds();
    const sz = widgetSize(b.S);
    let docked = false;
    snappedLedge = null;
    snappedSide = null;

    if (settings.snapEdges.windowTop) {
      const snapThresh = 26 * b.S;
      const near = b.ledges
        .filter((l) => posX >= l.x0 - 12 && posX <= l.x1 + 12 && Math.abs(posY - l.y) <= snapThresh)
        .sort((a, c) => Math.abs(posY - a.y) - Math.abs(posY - c.y))[0];
      if (near) {
        posY = near.y;
        posX = clamp(posX, near.x0 + sz.w * 0.25, near.x1 - sz.w * 0.25);
        snappedLedge = { ...near };
        docked = true;
      }
    }
    if (!snappedLedge && settings.placement === 'floor') {
      posY = b.floorY;
    }
    if (settings.snapEdges.screenSides) {
      const sideThresh = 24 * b.S;
      const halfW = sz.w / 2;
      if (posX - halfW <= sideThresh) {
        posX = halfW;
        snappedSide = 'left';
        docked = true;
      } else if (b.W - (posX + halfW) <= sideThresh) {
        posX = b.W - halfW;
        snappedSide = 'right';
        docked = true;
      }
    }
    clampPositionToBounds(b, sz);
    applySnapPoseState(docked);
  }

  function evaluateSnapping(b, sz) {
    if (dragging) return;
    let docked = false;
    if (settings.snapEdges.windowTop && snappedLedge) {
      const match = b.ledges.find((l) => Math.abs(l.y - snappedLedge.y) < 36 * b.S && posX >= l.x0 - 20 && posX <= l.x1 + 20);
      if (match) {
        posY = match.y;
        posX = clamp(posX, match.x0 + sz.w * 0.25, match.x1 - sz.w * 0.25);
        snappedLedge = { ...match };
        docked = true;
      } else if (b.hasFullscreenOverlay) {
        // Hold docked position steady when a full-screen screenshot overlay (Win+Shift+S / Snipaste) covers windows.
        posY = snappedLedge.y;
        docked = true;
      } else {
        snappedLedge = null;
        if (settings.placement === 'floor') posY = b.floorY;
      }
    } else if (settings.placement === 'floor') {
      posY = b.floorY;
    }
    if (settings.snapEdges.screenSides && snappedSide) {
      const halfW = sz.w / 2;
      posX = snappedSide === 'left' ? halfW : b.W - halfW;
      docked = true;
    }
    clampPositionToBounds(b, sz);
    applySnapPoseState(docked);
  }

  function syncDomLayout() {
    const b = stageBounds();
    const sz = widgetSize(b.S);
    evaluateSnapping(b, sz);
    const left = Math.round(posX - sz.w / 2);
    const top = Math.round(posY - sz.h);
    widgetEl.style.width = `${sz.w}px`;
    widgetEl.style.height = `${sz.h}px`;
    widgetEl.style.transform = `translate3d(${left}px, ${top}px, 0)`;

    const dpr = clamp(doc.defaultView?.devicePixelRatio || 1, 1, 2.5);
    const targetW = Math.min(2048, Math.max(256, Math.round(sz.w * dpr)));
    const targetH = Math.min(2048, Math.max(148, Math.round(sz.h * dpr)));
    if (Math.abs(canvas.width - targetW) > 8 || Math.abs(canvas.height - targetH) > 8) {
      model.resize(targetW, targetH);
    }
    return { b, sz, left, top };
  }

  function jumpToNearestWindowTop(walkId) {
    if (!settings.snapEdges.windowTop) return false;
    const b = stageBounds();
    const sz = widgetSize(b.S);
    const candidates = b.ledges.filter((l) => l.x1 - l.x0 >= sz.w * 0.5 && l.y >= sz.h && l.y <= b.floorY);
    if (!candidates.length) return false;
    candidates.sort((a, c) => Math.hypot(posX - (a.x0 + a.x1) / 2, posY - a.y) - Math.hypot(posX - (c.x0 + c.x1) / 2, posY - c.y));
    const best = candidates[0];
    posX = clamp(posX, best.x0 + sz.w * 0.35, best.x1 - sz.w * 0.35);
    posY = best.y;
    snappedLedge = { ...best };
    snappedSide = null;
    markActive();
    applySnapPoseState(true);
    if (walkId !== undefined) safeEmit('arrived', { walkId, x: posX, y: posY });
    return true;
  }

  function triggerAction(word, { fromSnap = false } = {}) {
    if (!word) return false;
    if (word === 'window-top') return jumpToNearestWindowTop();
    if (word === 'neutral') {
      tempExprTimer = 0;
      if (persistentExprId) model.expressions.setExpression(persistentExprId);
      else model.expressions.clearExpression();
      markActive();
      return true;
    }
    const act = actionMap.get(word);
    if (!act) return false;
    markActive();
    if (act.kind === 'motion') {
      return model.motions.play(act.id, 3);
    }
    if (act.kind === 'expression') {
      const ok = model.expressions.setExpression(act.id);
      if (ok && !fromSnap) tempExprTimer = Math.max(1.2, act.seconds || 1.8);
      return ok;
    }
    return false;
  }

  function triggerRandomIdle() {
    const mode = settings.randomBehavior.mode;
    if (mode === 'off' || model.motions.isPlaying) return;
    const pool = [];
    if (mode === 'expressions' || mode === 'both') {
      for (const id of model.expressions.listIds()) pool.push(id);
    }
    if (mode === 'motions' || mode === 'both') {
      for (const [id, info] of actionMap) {
        if (info.kind === 'motion' && !info.isIdle) pool.push(id);
      }
    }
    if (!pool.length) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    triggerAction(pick);
  }

  function handleQuickTap() {
    markActive();
    const pool = settings.clickPool.filter((id) => actionMap.has(id));
    if (pool.length) {
      const id = pool[clickCursor % pool.length];
      clickCursor += 1;
      triggerAction(id);
    } else {
      manualTapSide = manualTapSide === 0 ? 1 : 0;
      manualTapTimer = 0.14;
    }
    safeEmit('touch', { kind: 'poke', x: posX, y: posY });
  }

  function applySchemeSync(rawScheme = '') {
    const resolved = presetSchemes.get(rawScheme) ?? String(rawScheme || '');
    const parts = resolved.split('-').filter(Boolean);
    const axis = manifest?.axes?.find((a) => a?.id === BONGO_EXPR_AXIS);
    if (!axis) return;
    const chosen = parts.find((optId) => axis.options?.some((o) => o.id === optId));
    if (!chosen || chosen === BONGO_EXPR_NONE) {
      persistentExprId = null;
      if (!activeSnapPose && tempExprTimer <= 0) model.expressions.clearExpression();
      return;
    }
    const exprItem = spec.expressions.find((e) => e.optionId === chosen || e.id.replace(/-/g, '') === chosen);
    if (exprItem && model.expressions.has(exprItem.id)) {
      persistentExprId = exprItem.id;
      model.expressions.setExpression(exprItem.id);
    }
  }

  if (opts.scheme) applySchemeSync(opts.scheme);

  const exposedWords = [
    ...(manifest?.vocab ?? []).map((v) => v?.id).filter(Boolean),
    ...(settings.snapEdges.windowTop ? ['window-top'] : []),
  ];

  // Preview / cover helpers when headless capture or workbench inspects the pack.
  globalThis.__l2dPreviewReady = () => Boolean(model.texturesReady);
  globalThis.__l2dRenderQuality = () => ({ mode: 'native-bongo', canvas: [canvas.width, canvas.height], error: null });
  globalThis.__l2dCover = () => {
    if (!model.texturesReady) return null;
    model.update(1 / 60, true);
    const makeShot = (size) => {
      const out = doc.createElement('canvas');
      out.width = size;
      out.height = size;
      const ctx = out.getContext('2d');
      const drawH = Math.round(size / aspect);
      const drawY = Math.round((size - drawH) / 2);
      if (!bgImg.hidden && bgImg.complete && bgImg.naturalWidth) {
        ctx.drawImage(bgImg, 0, drawY, size, drawH);
      }
      ctx.drawImage(canvas, 0, drawY, size, drawH);
      return out.toDataURL('image/png');
    };
    return { png: makeShot(512), png128: makeShot(128) };
  };

  syncDomLayout();
  model.update(1 / 60, true);

  const body = {
    words: [...new Set(['neutral', ...exposedWords])],

    step(dt, draw = true) {
      if (model.disposed) return;
      const delta = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 1 / 60;
      const voiceState = voicePlayback ? voiceEnvelope.update(voicePlayback.level(), voicePlayback.gain, delta) : null;
      voiceMouth = voiceState ? voiceState.open * voiceState.weight : 0;
      if (talkPulse > 0) talkPulse = Math.max(0, talkPulse - delta * 4.5);
      if (targetCursor && !settings.ignorePointer) {
        const prev = smoothCursor;
        smoothCursor = stepCursorSmooth(smoothCursor, targetCursor, delta);
        if (!prev || Math.hypot(smoothCursor.x - prev.x, smoothCursor.y - prev.y) > 0.35) markActive();
      }
      if (manualTapTimer > 0) manualTapTimer = Math.max(0, manualTapTimer - delta);
      if (tempExprTimer > 0) {
        tempExprTimer -= delta;
        if (tempExprTimer <= 0 && !activeSnapPose) {
          if (persistentExprId) model.expressions.setExpression(persistentExprId);
          else model.expressions.clearExpression();
        }
      }
      stepWorkTyping(delta);

      if (settings.randomBehavior.mode !== 'off') {
        randomTimer -= delta;
        if (randomTimer <= 0) {
          randomTimer = settings.randomBehavior.intervalSec * (0.85 + Math.random() * 0.3);
          triggerRandomIdle();
        }
      }

      if (model.motions.isPlaying || mousePressed || dragging || manualTapTimer > 0 || talkPulse > 0) markActive();
      else idleQuietSec += delta;

      syncDomLayout();

      let shouldDraw = draw;
      if (draw && settings.idleThrottle && idleQuietSec >= 45 && !opts.preview) {
        throttleAccum += delta;
        if (throttleAccum < 1 / 15) shouldDraw = false;
        else throttleAccum = 0;
      } else {
        throttleAccum = 0;
      }

      model.update(delta, shouldDraw);
    },

    layout() {
      const { b, sz, left, top } = syncDomLayout();
      const cx = posX;
      const cy = top + sz.h * 0.52;
      const hitR = Math.round(Math.max(sz.w, sz.h) * 0.48);
      const halfReach = sz.w * 0.52;
      const offFloor = settings.placement !== 'floor' || Boolean(snappedLedge);
      return {
        x: posX,
        ...(offFloor ? { y: posY } : {}),
        facing: settings.mirror ? -1 : 1,
        mode: dragging ? 'drag' : 'idle',
        busy: model.motions.isPlaying,
        moving: dragging,
        pressing: mousePressed,
        cursor: dragging ? 'grabbing' : 'grab',
        box: { x: left, y: top, w: sz.w, h: sz.h },
        hit: [{ x: cx, y: cy, r: hitR }],
        bubble: { x: cx, y: Math.max(12 * b.S, top - 8 * b.S) },
        side: { x: cx, y: cy, reach: halfReach, reachLeft: halfReach, reachRight: halfReach },
      };
    },

    do(word) {
      return triggerAction(word);
    },

    walk() {
      return false;
    },

    stopWalk() {},

    move(args, id) {
      if (args?.to === 'window-top') return jumpToNearestWindowTop(id);
      return false;
    },

    pointer(type, p) {
      if (type === 'leave' || type === 'cancel') {
        if (dragging) {
          dragging = false;
          settleReleaseSnapping();
          safeEmit('mode', { mode: 'idle' });
        }
        mousePressed = false;
        downAt = null;
        return;
      }
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        targetCursor = { x: p.x, y: p.y };
        if (!settings.ignorePointer) markActive();
      }
      const nowT = Number.isFinite(p?.t) ? p.t : performance.now();
      if (type === 'down' && p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        mousePressed = true;
        downAt = { x: p.x, y: p.y, t: nowT };
        dragOffset = { x: posX - p.x, y: posY - p.y };
        markActive();
      } else if (type === 'move' && mousePressed && downAt && p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        const dist = Math.hypot(p.x - downAt.x, p.y - downAt.y);
        if (!dragging && dist >= 5) {
          dragging = true;
          snappedLedge = null;
          snappedSide = null;
          applySnapPoseState(false);
          safeEmit('mode', { mode: 'drag' });
          safeEmit('touch', { kind: 'grab', x: posX, y: posY });
        }
        if (dragging) {
          const b = stageBounds();
          const sz = widgetSize(b.S);
          posX = p.x + dragOffset.x;
          posY = p.y + dragOffset.y;
          clampPositionToBounds(b, sz);
        }
      } else if (type === 'up') {
        if (dragging) {
          if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
            posX = p.x + dragOffset.x;
            posY = p.y + dragOffset.y;
          }
          dragging = false;
          settleReleaseSnapping();
          safeEmit('touch', { kind: 'drop', x: posX, y: posY });
          safeEmit('mode', { mode: 'idle' });
        } else if (downAt && nowT - downAt.t < 350) {
          const dist = p && Number.isFinite(p.x) && Number.isFinite(p.y)
            ? Math.hypot(p.x - downAt.x, p.y - downAt.y)
            : 0;
          if (dist < 8) handleQuickTap();
        }
        mousePressed = false;
        downAt = null;
      }
    },

    shift(dxOrPoint, dy) {
      const b = stageBounds();
      const sz = widgetSize(b.S);
      if (typeof dxOrPoint === 'number' && Number.isFinite(dxOrPoint)) {
        if (Math.abs(dxOrPoint) > 1 || (typeof dy === 'number' && Number.isFinite(dy) && Math.abs(dy) > 1)) {
          snappedLedge = null;
          snappedSide = null;
          applySnapPoseState(false);
        }
        posX += dxOrPoint;
        if (typeof dy === 'number' && Number.isFinite(dy)) posY += dy;
      } else if (dxOrPoint && typeof dxOrPoint === 'object' && Number.isFinite(dxOrPoint.x) && Number.isFinite(dxOrPoint.y)) {
        dragging = true;
        snappedLedge = null;
        snappedSide = null;
        applySnapPoseState(false);
        posX = dxOrPoint.x + dragOffset.x;
        posY = dxOrPoint.y + dragOffset.y;
      } else {
        return;
      }
      clampPositionToBounds(b, sz);
      markActive();
    },

    drop(p) {
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        if (dragging) {
          posX = p.x + dragOffset.x;
          posY = p.y + dragOffset.y;
        } else {
          posX = p.x;
          posY = p.y;
        }
      }
      const wasDrag = dragging;
      dragging = false;
      mousePressed = false;
      downAt = null;
      settleReleaseSnapping();
      if (wasDrag) {
        safeEmit('touch', { kind: 'drop', x: posX, y: posY });
        safeEmit('mode', { mode: 'idle' });
      }
      markActive();
    },

    place(x, _facing, y) {
      const b = stageBounds();
      const sz = widgetSize(b.S);
      if ((Number.isFinite(x) && Math.abs(x - posX) > 1.5) || (Number.isFinite(y) && Math.abs(y - posY) > 1.5)) {
        snappedLedge = null;
        snappedSide = null;
        applySnapPoseState(false);
      }
      if (Number.isFinite(x)) posX = x;
      if (Number.isFinite(y)) posY = y;
      clampPositionToBounds(b, sz);
    },

    set(state = {}) {
      if (state?.theme && doc?.documentElement) {
        doc.documentElement.dataset.theme = state.theme;
      }
      if ('status' in state) {
        const next = typeof state.status === 'string' ? state.status : '';
        if (next !== hostStatus) {
          hostStatus = next;
          if (hostStatus) markActive();
        }
      }
    },

    cue() {
      markActive();
    },

    talk() {
      talkPulse = 0.72;
      markActive();
    },

    async setScheme(scheme = '') {
      markActive();
      applySchemeSync(scheme);
    },

    input(snapshot) {
      heldInput = snapshot || null;
      if (snapshot) markActive();
    },

    resize() {
      syncDomLayout();
    },

    pickAtStage(sx, sy) {
      const { sz, left, top } = syncDomLayout();
      if (sx < left || sx > left + sz.w || sy < top || sy > top + sz.h) return null;
      let u = (sx - left) / Math.max(1, sz.w);
      const v = (sy - top) / Math.max(1, sz.h);
      if (settings.mirror) u = 1 - u;
      const [mx, my] = model.ndcToModel(u * 2 - 1, 1 - v * 2);
      return HitTestHelper.pickTopDrawable(model.coreModel, mx, my);
    },

    dispose() {
      preloadedKeyImages.length = 0;
      voicePlayback?.dispose?.();
      model.dispose();
      widgetEl.remove();
    },
  };

  return body;
}
