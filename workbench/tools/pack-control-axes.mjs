import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { FIGURE_CONTROL_AXES, normalizeControlAxes } from '../pack/backends/control-axes.js';

function readJsonField(profileText, key) {
  const m = new RegExp(`^  ${key}: (\\{[^\\r\\n]*\\}|true|false|"[^"\\r\\n]*"|[0-9]+(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?),\\r?$`, 'm').exec(profileText);
  if (!m) return undefined;
  try { return JSON.parse(m[1]); } catch { return undefined; }
}

function summarizeProfileText(text) {
  if (!text) return null;
  if (/^  bongo:/m.test(text)) return { bongo: true };
  const crop = readJsonField(text, 'crop');
  const gaze = readJsonField(text, 'gaze');
  const shellPhysics = readJsonField(text, 'shellPhysics');
  const dragFeedback = readJsonField(text, 'dragFeedback');
  const randomBehavior = readJsonField(text, 'randomBehavior');
  const placement = readJsonField(text, 'placement');
  const windowSnap = readJsonField(text, 'windowSnap');
  const snapEdges = readJsonField(text, 'snapEdges');
  const motion = readJsonField(text, 'motion');
  const native = readJsonField(text, 'native');
  return {
    bongo: false,
    cropMode: crop?.mode === 'upper' ? 'upper' : 'full',
    hasSavedCropAxis: crop?.mode === 'upper' || crop?.mode === 'full',
    shellOff: shellPhysics === false || dragFeedback === 0,
    gazeFixed: gaze?.enabled === false,
    randomActive: Boolean(randomBehavior?.mode && randomBehavior.mode !== 'off'),
    idleMutedCount: Array.isArray(native?.idleDisabledWords) ? native.idleDisabledWords.length : 0,
    placement: typeof placement === 'string' ? placement : 'floor',
    standMotion: motion?.kind === 'stand',
    windowTop: typeof snapEdges?.windowTop === 'boolean' ? snapEdges.windowTop : (typeof windowSnap === 'boolean' ? windowSnap : placement === 'windows'),
    screenSides: Boolean(snapEdges?.screenSides),
  };
}

async function readPackProfileSummary(pack, overrideText) {
  if (typeof overrideText === 'string') return summarizeProfileText(overrideText);
  const modelsDir = join(pack, 'models');
  if (!existsSync(modelsDir)) return null;
  const entries = await readdir(modelsDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const text = await readFile(join(modelsDir, entry.name, 'profile.js'), 'utf8').catch(() => '');
    if (text) return summarizeProfileText(text);
  }
  return null;
}

function preferredOptionValue(key, summary) {
  if (!summary) return null;
  switch (key) {
    case 'framing':
      return summary.cropMode === 'upper' ? 'upper' : 'full';
    case 'idle':
      if (summary.randomActive) return 'lively';
      if (summary.idleMutedCount >= 18) return 'quiet';
      return 'auto';
    case 'shell':
      return summary.shellOff ? 'off' : 'on';
    case 'gaze':
      return summary.gazeFixed ? 'fixed' : 'cursor';
    case 'stance':
      if (summary.screenSides) return 'sides';
      if (summary.windowTop) return 'window';
      if (summary.standMotion) return 'stand';
      return 'roam';
    default:
      return null;
  }
}

function orderedOptions(def, preferredVal) {
  const base = def.options.map(({ id, name }) => ({ id, name }));
  if (!preferredVal) return base;
  const hit = def.options.find((o) => o.value === preferredVal);
  if (!hit) return base;
  const first = { id: hit.id, name: hit.name };
  return [first, ...base.filter((o) => o.id !== hit.id)];
}

function isOwnControlAxis(axis, def) {
  if (!axis || axis.id !== def.axisId || !Array.isArray(axis.options) || !axis.options.length) return false;
  const valid = new Set(def.options.map((o) => o.id));
  return axis.options.every((o) => valid.has(o?.id));
}

/**
 * Sync optional runtime shortcut axes on a Live2D pack's figure.json.
 * When `selection === undefined`, existing control axes on the manifest are preserved and refreshed.
 */
export async function writePackControlAxes(pack, manifest, selection, opts = {}) {
  const summary = await readPackProfileSummary(pack, opts?.profileText);
  if (summary?.bongo) return;
  const axes = Array.isArray(manifest.axes) ? [...manifest.axes] : [];

  const existingKeys = FIGURE_CONTROL_AXES
    .filter((def) => axes.some((a) => isOwnControlAxis(a, def)))
    .map((def) => def.key);

  const requested = new Set(selection === undefined ? existingKeys : normalizeControlAxes(selection));
  // Preserve explicit upper-body framing axis saved by the per-pack crop editor
  if (summary?.cropMode === 'upper' || (selection === undefined && existingKeys.includes('framing'))) {
    requested.add('framing');
  }
  if (summary?.placement === 'pin') {
    requested.delete('stance');
  }

  for (const def of FIGURE_CONTROL_AXES) {
    const idx = axes.findIndex((a) => a?.id === def.axisId);
    const own = idx >= 0 && isOwnControlAxis(axes[idx], def);
    if (idx >= 0 && !own) {
      if (requested.has(def.key)) throw Error(`${def.name.zh}栏位与已有装扮分组重复`);
      continue;
    }
    if (requested.has(def.key)) {
      const options = orderedOptions(def, preferredOptionValue(def.key, summary));
      const nextAxis = { id: def.axisId, name: def.name, options };
      if (idx >= 0) {
        axes[idx] = nextAxis;
      } else {
        // Insert before trailing theme/effect axes so wardrobe stays right after model, followed by control axes, then theme/effects
        const trailIdx = axes.findIndex((a) => a?.id === 'figuretheme' || a?.id === 'figureeffects');
        if (trailIdx >= 0) axes.splice(trailIdx, 0, nextAxis);
        else axes.push(nextAxis);
      }
      for (const preset of manifest.presets ?? []) {
        if (!options.some((o) => o.id === preset.pick?.[def.axisId])) {
          preset.pick = { ...preset.pick, [def.axisId]: options[0].id };
        }
      }
    } else if (own) {
      axes.splice(idx, 1);
      for (const preset of manifest.presets ?? []) {
        if (preset.pick) delete preset.pick[def.axisId];
      }
    }
  }

  manifest.axes = axes;

  // Ensure static host capabilities match `figurestance` when enabled
  if (requested.has('stance')) {
    manifest.can = { ...(manifest.can ?? {}), walk: true };
    const needs = Array.isArray(manifest.needs) ? [...manifest.needs] : [];
    if (!needs.includes('windows')) needs.push('windows');
    manifest.needs = needs;
    const moves = Array.isArray(manifest.moves) ? [...manifest.moves] : [];
    if (!moves.some((m) => m?.id === 'window-top')) {
      moves.push({
        id: 'window-top',
        name: { zh: '跳上窗口顶沿', en: 'Climb onto window top' },
        about: { zh: '跳到当前屏幕上最近的可见窗口上边缘停靠。', en: 'Jump onto the nearest visible window top edge.' },
      });
    }
    manifest.moves = moves;
  } else if (summary && !summary.windowTop) {
    if (Array.isArray(manifest.needs)) {
      const nextNeeds = manifest.needs.filter((n) => n !== 'windows');
      if (nextNeeds.length) manifest.needs = nextNeeds;
      else delete manifest.needs;
    }
    if (Array.isArray(manifest.moves)) {
      const nextMoves = manifest.moves.filter((m) => m?.id !== 'window-top');
      if (nextMoves.length) manifest.moves = nextMoves;
      else delete manifest.moves;
    }
    manifest.can = { ...(manifest.can ?? {}), walk: !summary.standMotion && summary.placement !== 'pin' };
  }
}
