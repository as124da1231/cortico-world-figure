/**
 * Clean-room MIT sandboxed preview frame host for the browser editor.
 * Copyright (c) 2026 as124da1231. Released under the MIT License.
 */

const root = document.getElementById('root');
const reply = (payload) => window.parent?.postMessage(payload, '*');

let body = null;
let stageBounds = { W: 620, H: 620, floorY: 512, S: 2 };

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Image load failed: ${url}`));
    img.src = String(url);
  });
}

window.addEventListener('message', async (event) => {
  if (event.source !== window.parent) return;
  const msg = event.data;
  if (!msg || typeof msg.t !== 'string') return;

  try {
    if (msg.t === 'init') {
      body?.dispose?.();
      body = null;
      root.replaceChildren();
      if (msg.bounds && typeof msg.bounds === 'object') {
        stageBounds = { ...stageBounds, ...msg.bounds };
      }
      if (typeof msg.theme === 'string') {
        document.documentElement.dataset.theme = msg.theme;
      }
      const base = new URL(msg.base, location.href);
      const mod = await import(new URL(msg.entry, location.href).href);
      const factory = mod[msg.export || 'createFigureBody'];
      if (typeof factory !== 'function') {
        throw new Error(`Missing export: ${msg.export}`);
      }
      body = await factory(base, {
        preview: true,
        previewSize: msg.previewSize,
        scheme: msg.scheme || '',
        loadImage,
        asset: (p) => new URL(p, base),
        host: {
          root,
          bounds: () => stageBounds,
          start: msg.start || { x: stageBounds.W / 2, y: stageBounds.floorY, facing: 1 },
          emit() {},
          sound() {},
        },
      });
      reply({ t: 'ready' });
      return;
    }

    if (msg.t === 'tick') {
      body?.step?.(Number(msg.dt) || 1 / 60, true);
      reply({ t: 'frame' });
      return;
    }

    if (msg.t === 'set') {
      body?.set?.(msg.state || {});
      return;
    }

    if (msg.t === 'preview-info') {
      reply({
        t: 'preview-info',
        ready: Boolean(globalThis.__l2dPreviewReady?.()),
        quality: globalThis.__l2dRenderQuality?.() ?? null,
      });
      return;
    }

    if (msg.t === 'preview-wardrobe') {
      globalThis.__l2dPreview?.wardrobe?.(msg.groups, msg.picks);
      return;
    }

    if (msg.t === 'preview-play') {
      globalThis.__l2dPreview?.play?.(msg.resource, msg.word, msg.bindings, msg.raw, msg.interaction);
      return;
    }

    if (msg.t === 'preview-hover-drawable') {
      const hovered = globalThis.__l2dPreview?.hoverDrawable?.(msg.x, msg.y) ?? null;
      if (msg.reqId) reply({ t: 'preview-hovered-drawable', reqId: msg.reqId, hovered });
      return;
    }

    if (msg.t === 'preview-pick-drawable') {
      const picked = globalThis.__l2dPreview?.pickDrawable?.(msg.x, msg.y) ?? null;
      reply({ t: 'preview-picked-drawable', reqId: msg.reqId, picked });
      return;
    }

    if (msg.t === 'preview-stage-to-logo') {
      const point = globalThis.__l2dPreview?.stageToLogo?.(msg.x, msg.y) ?? null;
      reply({ t: 'preview-logo-point', reqId: msg.reqId, point });
      return;
    }

    if (msg.t === 'preview-highlight-part') {
      globalThis.__l2dPreview?.highlightPart?.(msg.part);
    }
  } catch (err) {
    reply({ t: 'error', message: String(err?.message ?? err) });
  }
});

reply({ t: 'loaded' });
