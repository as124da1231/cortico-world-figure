export const CLICK_REACTIONS = ['native', 'expression', 'none'];

export function normalizeClickReaction(value) {
  return CLICK_REACTIONS.includes(value) ? value : 'native';
}

export function normalizePartId(raw, fallbackIndex = 0) {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^[^a-zA-Z]+/, '');
  const base = cleaned ? cleaned[0].toLowerCase() + cleaned.slice(1) : `part_${fallbackIndex + 1}`;
  return base.slice(0, 32);
}

export function normalizeTouchParts(list, allowedWords) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const [idx, item] of list.entries()) {
    if (!item || typeof item !== 'object') continue;
    const kind = item.kind === 'hitArea' || item.kind === 'mesh' || item.kind === 'box' ? item.kind : null;
    if (!kind) continue;
    const id = normalizePartId(item.id || item.areaName || `part_${idx + 1}`, idx);
    if (!/^[a-z][a-zA-Z0-9_-]{0,31}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const nameZh = typeof item.nameZh === 'string' ? item.nameZh.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) : '';
    const nameEn = typeof item.nameEn === 'string' ? item.nameEn.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) : '';
    const rawName = typeof item.rawName === 'string' ? item.rawName.trim().slice(0, 80) : '';
    const reportToCoo = item.reportToCoo === true && Boolean(nameZh || nameEn);
    const poolRaw = Array.isArray(item.pool) ? item.pool : [];
    const pool = [...new Set(poolRaw.filter(w => typeof w === 'string' && (!allowedWords || allowedWords.has(w))))];
    if (kind === 'hitArea') {
      const areaName = typeof item.areaName === 'string' ? item.areaName.trim().slice(0, 120) : '';
      if (!areaName) continue;
      out.push({
        id, kind, areaName,
        ...(rawName ? { rawName } : {}),
        nameZh, ...(nameEn ? { nameEn } : {}),
        reportToCoo, pool,
      });
    } else if (kind === 'mesh') {
      const drawables = Array.isArray(item.drawables)
        ? [...new Set(item.drawables.filter(d => typeof d === 'string' && d.trim()).map(d => d.trim().slice(0, 120)))].slice(0, 64)
        : [];
      if (!drawables.length) continue;
      const box = normalizePartBox(item.box);
      out.push({
        id, kind, drawables,
        ...(box ? { box } : {}),
        ...(rawName ? { rawName } : {}),
        nameZh, ...(nameEn ? { nameEn } : {}),
        reportToCoo, pool,
      });
    } else if (kind === 'box') {
      const box = normalizePartBox(item.box);
      if (!box) continue;
      out.push({
        id, kind, box,
        ...(rawName ? { rawName } : {}),
        nameZh, ...(nameEn ? { nameEn } : {}),
        reportToCoo, pool,
      });
    }
  }
  return out.slice(0, 32);
}

export function normalizePartBox(box) {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const nums = box.map(Number);
  if (nums.some(n => !Number.isFinite(n))) return null;
  const x0 = Math.max(0, Math.min(256, Math.min(nums[0], nums[2])));
  const y0 = Math.max(0, Math.min(256, Math.min(nums[1], nums[3])));
  const x1 = Math.max(0, Math.min(256, Math.max(nums[0], nums[2])));
  const y1 = Math.max(0, Math.min(256, Math.max(nums[1], nums[3])));
  if (x1 - x0 < 4 || y1 - y0 < 4) return null;
  return [
    Math.round(x0 * 10) / 10,
    Math.round(y0 * 10) / 10,
    Math.round(x1 * 10) / 10,
    Math.round(y1 * 10) / 10,
  ];
}

/**
 * Native `figure.poke(logoPoint)` handler for bundled controllable body.
 * Evaluates explicit `hitPart(logoPoint)` -> `{ id, reportToCoo, pool } | null`,
 * triggers per-part pool or fallback global pool, and returns `{ part }` ONLY when `reportToCoo` is explicitly enabled.
 */
export function createPokeHandler({
  mode = 'native',
  words = [],
  partPools = {},
  hitPart,
  showExpression,
  nativePoke,
  play,
} = {}) {
  const normalizedMode = normalizeClickReaction(mode);
  const globalPool = Array.isArray(words) ? words.filter(Boolean) : [];
  let lastWord = '';
  const lastByPart = new Map();

  function pickFrom(pool, prev) {
    if (!pool.length) return null;
    const choices = pool.length > 1 ? pool.filter(w => w !== prev) : pool;
    return choices[Math.floor(Math.random() * choices.length)];
  }

  return function onPoke(point) {
    const rawHit = typeof hitPart === 'function' ? hitPart(point) : undefined;
    const hit = typeof rawHit === 'string'
      ? { id: rawHit, reportToCoo: true, pool: Array.isArray(partPools?.[rawHit]) ? partPools[rawHit] : [] }
      : rawHit && typeof rawHit === 'object' ? rawHit : null;
    const partId = typeof hit?.id === 'string' && hit.id ? hit.id : undefined;
    const reportPart = hit?.reportToCoo !== false && partId ? { part: partId } : undefined;
    const partPool = Array.isArray(hit?.pool) && hit.pool.length
      ? hit.pool.filter(Boolean)
      : (partId && Array.isArray(partPools?.[partId]) ? partPools[partId].filter(Boolean) : []);

    if (partPool.length && typeof play === 'function') {
      const chosen = pickFrom(partPool, lastByPart.get(partId));
      if (chosen) {
        lastByPart.set(partId, chosen);
        play(chosen);
      }
      return reportPart;
    }

    if (globalPool.length && typeof play === 'function') {
      const chosen = pickFrom(globalPool, lastWord);
      if (chosen) {
        lastWord = chosen;
        play(chosen);
      }
      return reportPart;
    }

    if (normalizedMode === 'expression') {
      showExpression?.();
    } else if (normalizedMode === 'native') {
      nativePoke?.();
    }
    return reportPart;
  };
}

function randomWord(words) {
  return words[Math.floor(Math.random() * words.length)];
}

export function createGrabReaction(config, allowed) {
  const candidates = config?.mode === 'fixed' ? [config.word]
    : config?.mode === 'random' && Array.isArray(config.pool) ? config.pool : [];
  const words = candidates.filter(allowed);
  if (!words.length) return null;
  let word, held = false, weight = 0, age = 0;
  return {
    event(kind, detail) {
      if (kind === 'touch' && detail?.kind === 'grab' && !held) {
        word = randomWord(words);
        held = true;
        age = 0;
      } else if (kind === 'mode' && detail?.mode !== 'drag'
          || kind === 'touch' && ['drop','throw'].includes(detail?.kind)) this.release();
    },
    release() { held = false; },
    frame(dt) {
      if (!word) return null;
      weight = held ? Math.min(1, weight + dt / .16) : Math.max(0, weight - dt / .22);
      if (!held && weight === 0) { word = undefined; return null; }
      age += dt;
      return {word, weight, age, held};
    },
  };
}
