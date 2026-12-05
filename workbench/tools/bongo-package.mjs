import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { PNG } from 'pngjs';
import { BONGO_EXPR_AXIS, BONGO_EXPR_NONE } from '../pack/backends/bongo-config.js';

const KEY_DIRS = ['left-keys', 'right-keys'];
const keyNamePattern = /^[a-z][a-z0-9_-]{0,31}$/i;

/**
 * Legacy Bongo-Cat-Mver key code tables adapted from ayangweb/BongoCat-Converter (MIT).
 * Source: https://github.com/ayangweb/BongoCat-Converter
 */
export const MVER_DEVICE_KEY_MAP = {
  8: 'Backspace', 9: 'Tab', 13: 'Enter', 16: 'ShiftLeft', 17: 'ControlLeft', 18: 'AltLeft',
  19: 'Pause', 20: 'CapsLock', 27: 'Escape', 32: 'Space', 33: 'PageUp', 34: 'PageDown',
  35: 'End', 36: 'Home', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown',
  44: 'PrintScreen', 45: 'Insert', 46: 'Delete',
  48: 'Num0', 49: 'Num1', 50: 'Num2', 51: 'Num3', 52: 'Num4',
  53: 'Num5', 54: 'Num6', 55: 'Num7', 56: 'Num8', 57: 'Num9',
  65: 'KeyA', 66: 'KeyB', 67: 'KeyC', 68: 'KeyD', 69: 'KeyE', 70: 'KeyF', 71: 'KeyG',
  72: 'KeyH', 73: 'KeyI', 74: 'KeyJ', 75: 'KeyK', 76: 'KeyL', 77: 'KeyM', 78: 'KeyN',
  79: 'KeyO', 80: 'KeyP', 81: 'KeyQ', 82: 'KeyR', 83: 'KeyS', 84: 'KeyT', 85: 'KeyU',
  86: 'KeyV', 87: 'KeyW', 88: 'KeyX', 89: 'KeyY', 90: 'KeyZ',
  91: 'MetaLeft', 92: 'MetaRight', 93: 'Apps',
  96: 'Kp0', 97: 'Kp1', 98: 'Kp2', 99: 'Kp3', 100: 'Kp4',
  101: 'Kp5', 102: 'Kp6', 103: 'Kp7', 104: 'Kp8', 105: 'Kp9',
  106: 'KpMultiply', 107: 'KpPlus', 109: 'KpMinus', 110: 'KpDecimal', 111: 'KpDivide',
  112: 'F1', 113: 'F2', 114: 'F3', 115: 'F4', 116: 'F5', 117: 'F6',
  118: 'F7', 119: 'F8', 120: 'F9', 121: 'F10', 122: 'F11', 123: 'F12',
  144: 'NumLock', 145: 'ScrollLock', 186: 'Semicolon', 187: 'Equal', 188: 'Comma',
  189: 'Minus', 190: 'Period', 191: 'Slash', 192: 'Backquote', 219: 'BracketLeft',
  220: 'Backslash', 221: 'BracketRight', 222: 'Quote',
};

export const MVER_GAMEPAD_KEY_MAP = {
  0: 'South', 1: 'East', 2: 'West', 3: 'North',
  4: 'LeftTrigger', 5: 'RightTrigger', 6: 'LeftTrigger2', 7: 'RightTrigger2',
  8: 'LeftThumb', 9: 'RightThumb',
  10: 'DPadLeft', 11: 'DPadRight', 12: 'DPadUp', 13: 'DPadDown',
  14: 'Start', 15: 'Select',
};

const LEGACY_KEY_NORMALIZE = {
  alt: 'AltLeft',
  altgr: 'AltRight',
  return: 'Enter',
  backspace: 'Backspace',
  uparrow: 'ArrowUp',
  downarrow: 'ArrowDown',
  leftarrow: 'ArrowLeft',
  rightarrow: 'ArrowRight',
  semicolon: 'Semicolon',
  backquote: 'Backquote',
  dot: 'Period',
  leftbracket: 'BracketLeft',
  rightbracket: 'BracketRight',
};

export const BONGO_MODE_LABELS = {
  standard: { zh: '标准键鼠', en: 'Mouse & Keyboard' },
  keyboard: { zh: '纯键盘', en: 'Keyboard' },
  gamepad: { zh: '手柄', en: 'Gamepad' },
};

const GAMEPAD_KEYS = new Set(Object.values(MVER_GAMEPAD_KEY_MAP).map((k) => k.toLowerCase()));

export function normalizeBongoKeyName(rawName) {
  const clean = String(rawName || '').trim();
  if (!clean) return '';
  const low = clean.toLowerCase();
  return LEGACY_KEY_NORMALIZE[low] ?? clean;
}

/** Parse JSON / JSON5-like Mver config.json safely (supports //, /* * /, and trailing commas). */
export function parseLenientJson(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  let out = '';
  let inStr = false;
  let quote = '"';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) { out += src[i + 1]; i += 2; continue; }
      if (ch === quote) inStr = false;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = true;
      quote = ch;
      out += '"';
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  const noTrailing = out.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(noTrailing);
}

/** Alpha-over composite a foreground hand PNG over an optional keyboard keycap PNG in pure JS. */
export function compositePngBuffers(underBytes, overBytes) {
  const bottom = PNG.sync.read(underBytes);
  const top = PNG.sync.read(overBytes);
  const width = Math.min(bottom.width, top.width);
  const height = Math.min(bottom.height, top.height);
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const bi = (y * bottom.width + x) * 4;
      const ti = (y * top.width + x) * 4;
      const di = (y * width + x) * 4;
      const ba = bottom.data[bi + 3] / 255;
      const ta = top.data[ti + 3] / 255;
      const outA = ta + ba * (1 - ta);
      if (outA > 0) {
        data[di] = Math.round((top.data[ti] * ta + bottom.data[bi] * ba * (1 - ta)) / outA);
        data[di + 1] = Math.round((top.data[ti + 1] * ta + bottom.data[bi + 1] * ba * (1 - ta)) / outA);
        data[di + 2] = Math.round((top.data[ti + 2] * ta + bottom.data[bi + 2] * ba * (1 - ta)) / outA);
        data[di + 3] = Math.round(outA * 255);
      }
    }
  }
  return { bytes: PNG.sync.write({ width, height, data }), w: width, h: height };
}

function detectStandardMode(keys, parameters, dirName) {
  const allNames = [...Object.keys(keys[0] ?? {}), ...Object.keys(keys[1] ?? {})];
  if (allNames.some((n) => GAMEPAD_KEYS.has(n))) return 'gamepad';
  if (/gamepad|手柄/i.test(dirName)) return 'gamepad';
  if (/keyboard|键盘/i.test(dirName) && !/标准|键鼠|standard/i.test(dirName)) return 'keyboard';
  if (!parameters.includes('ParamMouseX') && allNames.length > 0) return 'keyboard';
  return 'standard';
}

async function readLegacyMverPackage(modelDir, pngSize) {
  if (basename(modelDir).toLowerCase() !== 'cat_model') return null;
  const modeDir = dirname(modelDir);
  const rawMode = basename(modeDir).toLowerCase();
  const mode = ['standard', 'keyboard', 'gamepad'].includes(rawMode) ? rawMode : null;
  if (!mode) return null;
  const mverRoot = dirname(modeDir);
  const configPath = join(mverRoot, 'config.json');
  if (!existsSync(configPath)) return null;
  let config;
  try {
    config = parseLenientJson(await readFile(configPath, 'utf8'));
  } catch {
    return null;
  }

  const files = [];
  const resourcesFiles = [];
  const takePng = (fullPath, relOut) => {
    if (!existsSync(fullPath)) return null;
    const size = pngSize(fullPath);
    if (!size || Math.min(size.w, size.h) < 1 || Math.max(size.w, size.h) > 4096) return null;
    files.push({ source: fullPath, file: 'bongo/' + relOut });
    resourcesFiles.push({ source: fullPath, file: 'resources/' + relOut });
    return { file: 'resources/' + relOut, legacyFile: 'bongo/' + relOut, ...size };
  };

  const bgName = mode === 'standard' ? 'mousebg.png' : 'bg.png';
  const background = takePng(join(modeDir, bgName), 'background.png')
    ?? takePng(join(modeDir, 'bg.png'), 'background.png');
  const cover = takePng(join(modeDir, 'cat.png'), 'cover.png')
    ?? takePng(join(mverRoot, 'img', 'cat.png'), 'cover.png');

  const keyboardDir = join(modeDir, 'keyboard');
  const hasKeyboardLayer = existsSync(keyboardDir);
  const keyTable = mode === 'gamepad' ? MVER_GAMEPAD_KEY_MAP : MVER_DEVICE_KEY_MAP;
  const leftKeys = {};
  const rightKeys = {};

  const processHandSide = async (handMatrix, handFolder, outSideDir, targetMap, kbIndexOffset = 0) => {
    if (!Array.isArray(handMatrix)) return;
    const handDir = join(modeDir, handFolder);
    if (!existsSync(handDir)) return;
    for (let idx = 0; idx < handMatrix.length; idx++) {
      const row = handMatrix[idx];
      const keyCode = Array.isArray(row) ? row[0] : row;
      const mappedKey = keyTable[keyCode];
      if (!mappedKey) continue;
      const handPng = join(handDir, `${idx}.png`);
      if (!existsSync(handPng)) continue;
      const canonical = normalizeBongoKeyName(mappedKey);
      const outRel = `${outSideDir}/${canonical}.png`;
      const kbPng = hasKeyboardLayer ? join(keyboardDir, `${kbIndexOffset + idx}.png`) : '';
      if (kbPng && existsSync(kbPng)) {
        try {
          const merged = compositePngBuffers(await readFile(kbPng), await readFile(handPng));
          files.push({ bytes: merged.bytes, file: 'bongo/' + outRel });
          resourcesFiles.push({ bytes: merged.bytes, file: 'resources/' + outRel });
          targetMap[canonical.toLowerCase()] = {
            file: 'resources/' + outRel,
            legacyFile: 'bongo/' + outRel,
            keyName: canonical,
            w: merged.w,
            h: merged.h,
          };
          continue;
        } catch { /* fallback to hand image directly */ }
      }
      const single = takePng(handPng, outRel);
      if (single) targetMap[canonical.toLowerCase()] = { ...single, keyName: canonical };
    }
  };

  if (mode === 'standard') {
    await processHandSide(config?.standard?.hand, 'hand', 'left-keys', leftKeys, 0);
  } else {
    const section = mode === 'keyboard' ? config?.keyboard : config?.gamepad;
    const leftArr = Array.isArray(section?.lefthand) ? section.lefthand : [];
    const rightArr = Array.isArray(section?.righthand) ? section.righthand : [];
    await processHandSide(leftArr, 'lefthand', 'left-keys', leftKeys, 0);
    await processHandSide(rightArr, 'righthand', 'right-keys', rightKeys, leftArr.length);
  }

  const rootTitle = basename(mverRoot);
  const modeTitle = BONGO_MODE_LABELS[mode]?.zh ?? mode;
  return {
    isMver: true,
    mode,
    suggestedTitle: `${rootTitle} · ${modeTitle}`,
    suggestedId: `${rootTitle}-${mode}`,
    profile: {
      background: background ? { file: background.legacyFile, w: background.w, h: background.h } : null,
      keys: [
        Object.fromEntries(Object.entries(leftKeys).map(([k, v]) => [k, { file: v.legacyFile, w: v.w, h: v.h }])),
        Object.fromEntries(Object.entries(rightKeys).map(([k, v]) => [k, { file: v.legacyFile, w: v.w, h: v.h }])),
      ],
    },
    directResources: {
      background: background ? { file: background.file, w: background.w, h: background.h } : null,
      cover: cover ? { file: cover.file, w: cover.w, h: cover.h } : null,
      leftKeys: Object.fromEntries(Object.entries(leftKeys).map(([k, v]) => [k, { file: v.file, w: v.w, h: v.h }])),
      rightKeys: Object.fromEntries(Object.entries(rightKeys).map(([k, v]) => [k, { file: v.file, w: v.w, h: v.h }])),
    },
    files,
    resourcesFiles,
    cover: cover ? { file: cover.legacyFile, directFile: cover.file, w: cover.w, h: cover.h } : null,
  };
}

/** Detect and read either standard BongoCat (`resources/`) or legacy `Bongo-Cat-Mver` (`config.json` + `<mode>/cat_model/`). */
export async function readBongoPackage(dir, parameters, motionGroups, resolveAsset, pngSize) {
  const mver = await readLegacyMverPackage(dir, pngSize);
  if (mver) return mver;

  const files = [];
  const resourcesFiles = [];
  const art = (name, outName = name) => {
    const source = resolveAsset('resources/' + name, false);
    const size = source && pngSize(source);
    if (!size || Math.min(size.w, size.h) < 1 || Math.max(size.w, size.h) > 4096) return null;
    const legacyFile = 'bongo/' + outName;
    const directFile = 'resources/' + outName;
    files.push({ source, file: legacyFile });
    resourcesFiles.push({ source, file: directFile });
    return { file: legacyFile, directFile, ...size };
  };
  const keys = [];
  const directKeys = [];
  for (const side of KEY_DIRS) {
    const entries = await readdir(join(dir, 'resources', side), { withFileTypes: true }).catch(() => []);
    const mapped = {};
    const directMapped = {};
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 256)) {
      const rawStem = entry.name.slice(0, -4);
      if (!entry.isFile() || !/\.png$/i.test(entry.name) || !keyNamePattern.test(rawStem)) continue;
      const canonical = normalizeBongoKeyName(rawStem);
      const image = art(side + '/' + entry.name, side + '/' + canonical + '.png');
      if (image) {
        const k = canonical.toLowerCase();
        mapped[k] = { file: image.file, w: image.w, h: image.h };
        directMapped[k] = { file: image.directFile, w: image.w, h: image.h };
      }
    }
    keys.push(mapped);
    directKeys.push(directMapped);
  }
  const hasKeys = keys.some((side) => Object.keys(side).length);
  const hasBongoControls = parameters.includes('CatParamLeftHandDown') ||
    (Object.hasOwn(motionGroups ?? {}, 'CAT_motion') && parameters.includes('ParamMouseX') && parameters.includes('ParamMouseY'));
  if (!hasKeys && !hasBongoControls) return null;

  const bg = art('background.png');
  const cover = art('cover.png');
  const mode = detectStandardMode(directKeys, parameters, basename(dir));
  return {
    isMver: false,
    mode,
    profile: {
      background: bg ? { file: bg.file, w: bg.w, h: bg.h } : null,
      keys,
    },
    directResources: {
      background: bg ? { file: bg.directFile, w: bg.w, h: bg.h } : null,
      cover: cover ? { file: cover.directFile, w: cover.w, h: cover.h } : null,
      leftKeys: directKeys[0],
      rightKeys: directKeys[1],
    },
    files,
    resourcesFiles,
    cover: cover ? { file: cover.file, directFile: cover.directFile, w: cover.w, h: cover.h } : null,
  };
}

const VOCAB_FORBIDDEN_RX = /[,，、\s【】<>＜＞]+/g;

function cleanVocabAlias(raw, fallback) {
  const s = String(raw || '').replace(VOCAB_FORBIDDEN_RX, '_').replace(/^_+|_+$/g, '').slice(0, 28);
  return s || fallback;
}

/** Build figure.json vocab + wardrobe expression axis from BongoCat actions configuration. */
export function buildBongoManifestCapabilities(actions = {}, existingAxes = []) {
  const motions = Array.isArray(actions.motions) ? actions.motions : [];
  const expressions = Array.isArray(actions.expressions) ? actions.expressions : [];
  const usedNames = new Set();
  const takeUnique = (candidate, fallbackBase) => {
    let base = cleanVocabAlias(candidate, fallbackBase);
    if (!usedNames.has(base)) { usedNames.add(base); return base; }
    let n = 2;
    while (usedNames.has(`${base.slice(0, 24)}${n}`)) n++;
    const next = `${base.slice(0, 24)}${n}`;
    usedNames.add(next);
    return next;
  };

  const vocab = [];
  for (const item of [...expressions, ...motions]) {
    if (item?.expose === false || !item?.id) continue;
    usedNames.add(item.id);
  }
  for (const [idx, exp] of expressions.entries()) {
    if (exp.expose === false) continue;
    const zh = takeUnique(exp.labelZh || exp.name, `表情${idx + 1}`);
    const en = takeUnique(exp.labelEn || exp.name, `Expr${idx + 1}`);
    vocab.push({
      id: exp.id,
      kind: 'expression',
      names: { zh: [zh], en: [en] },
      about: { zh: `原生表情：${zh}`, en: `Native expression: ${en}` },
      seconds: Math.max(0.2, Number(exp.seconds) || 1.4),
    });
  }
  for (const [idx, mot] of motions.entries()) {
    if (mot.expose === false) continue;
    const zh = takeUnique(mot.labelZh || mot.name, `动作${idx + 1}`);
    const en = takeUnique(mot.labelEn || mot.name, `Motion${idx + 1}`);
    vocab.push({
      id: mot.id,
      kind: 'motion',
      names: { zh: [zh], en: [en] },
      about: { zh: `原生动作：${zh}`, en: `Native motion: ${en}` },
      seconds: Math.max(0.2, Number(mot.seconds) || 1.5),
    });
  }

  const baseAxes = (Array.isArray(existingAxes) ? existingAxes : []).filter((a) => a?.id !== BONGO_EXPR_AXIS);
  const wardrobeExprs = expressions.filter((e) => e.wardrobe === true);
  if (wardrobeExprs.length) {
    const options = [
      { id: BONGO_EXPR_NONE, name: { zh: '默认状态', en: 'Default' } },
      ...wardrobeExprs.map((e, idx) => ({
        id: e.optionId || e.id.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 24) || `bongoe${idx}`,
        name: { zh: String(e.labelZh || e.name || `表情 ${idx + 1}`).slice(0, 32), en: String(e.labelEn || e.name || `Expr ${idx + 1}`).slice(0, 32) },
      })),
    ];
    baseAxes.splice(1, 0, {
      id: BONGO_EXPR_AXIS,
      name: { zh: '常驻表情', en: 'Expression' },
      options,
    });
  }

  return { vocab, axes: baseAxes };
}
