export const EMOTION_EFFECTS = Object.freeze(['native', 'off', 'kaomoji', 'orb', 'flow', 'bubbles', 'softglow']);
export const EMOTION_EFFECT_SIZES = Object.freeze(['small', 'medium', 'large']);
export const NO_NATIVE_EFFECT_TOKEN = 'no-native';

export function normalizeEmotionEffects(value) {
  if (Array.isArray(value)) {
    const set = new Set(value.map((s) => String(s ?? '').trim()).filter(Boolean));
    if (set.size === 1 && set.has('none')) return ['none'];
    const picked = EMOTION_EFFECTS.filter((style) => set.has(style));
    return picked.length ? picked : ['none'];
  }
  if (typeof value === 'string') {
    const tokens = new Set(value.split(',').map((style) => style.trim()).filter(Boolean));
    if (!tokens.size) return ['native'];
    const omitNative = tokens.has(NO_NATIVE_EFFECT_TOKEN) || tokens.has('!native') || tokens.has('none');
    const picked = EMOTION_EFFECTS.filter((style) => (style === 'native' ? (!omitNative || tokens.has('native')) : tokens.has(style)));
    return picked.length ? picked : ['none'];
  }
  return ['native'];
}

export function serializeEmotionEffects(styles) {
  const list = normalizeEmotionEffects(styles);
  if (list.length === 1 && list[0] === 'none') return 'none';
  if (list.includes('native')) {
    const extras = list.filter((style) => style !== 'native');
    return extras.join(',') || 'native';
  }
  return [NO_NATIVE_EFFECT_TOKEN, ...list].join(',');
}

export function normalizeEmotionEffectSize(value) {
  return EMOTION_EFFECT_SIZES.includes(value) ? value : 'medium';
}

export const EMOTION_EFFECT_AXIS = 'figureeffects';
export const EMOTION_EFFECT_THUMBS = 'thumb/effects';
const emotionEffectNames = {
  native: ['Coo 原有特效', 'Coo original effects'],
  off: ['无特效', 'No effects'],
  kaomoji: ['颜文字', 'Kaomoji'],
  orb: ['情绪球', 'Emotion orb'],
  flow: ['全身粒子流', 'Full-body particle flow'],
  bubbles: ['右上角气泡', 'Upper-right bubbles'],
  softglow: ['柔光流尘 · 第二版', 'Softglow dust · V2'],
};

export function setEmotionEffectAxis(manifest, value) {
  const styles = normalizeEmotionEffects(value);
  const activeStyles = styles.filter((style) => style !== 'none');
  const hasCustomEffect = activeStyles.some((style) => style !== 'native' && style !== 'off');
  const options = activeStyles.map((style) => {
    const [zh, en] = emotionEffectNames[style];
    return { id: 'figurefx' + style, name: { zh, en }, thumb: EMOTION_EFFECT_THUMBS + '/' + style + '.png' };
  });
  const axis = { id: EMOTION_EFFECT_AXIS, name: { zh: '情绪特效', en: 'Emotion effects' }, options };
  const axes = manifest.axes ??= [];
  const index = axes.findIndex((item) => item.id === axis.id);
  const previous = axes[index]?.options;
  const ownAxis = previous?.length && previous.every((option) => EMOTION_EFFECTS.some((style) => option.id === 'figurefx' + style));

  if (activeStyles.length <= 1) {
    if (index !== -1 && !ownAxis) return;
    if (ownAxis) axes.splice(index, 1);
    for (const preset of manifest.presets ?? []) if (preset.pick) delete preset.pick[axis.id];
    if (hasCustomEffect) {
      manifest.effects = { ...manifest.effects, reach: Math.max(manifest.effects?.reach || 0, EMOTION_EFFECT_REACH) };
    } else if (manifest.effects?.reach === EMOTION_EFFECT_REACH) {
      delete manifest.effects.reach;
      if (!Object.keys(manifest.effects).length) delete manifest.effects;
    }
    return;
  }

  if (index !== -1 && !ownAxis) throw Error('情绪特效栏位与已有装扮分组重复');
  if (index === -1) axes.push(axis);
  else axes[index] = axis;
  const defaultOptionId = 'figurefx' + activeStyles[0];
  for (const preset of manifest.presets ?? []) {
    preset.pick = { ...preset.pick, [axis.id]: defaultOptionId };
  }
  manifest.effects = { ...manifest.effects, reach: Math.max(manifest.effects?.reach || 0, EMOTION_EFFECT_REACH) };
}

export function emotionStyleModule(value, size, manifest) {
  const styleList = normalizeEmotionEffects(value);
  const defaultStyle = styleList[0] || 'native';
  const activeStyles = styleList.filter((key) => key !== 'none');
  const picks = Object.fromEntries(activeStyles.map((key) => ['figurefx' + key, key]));
  const presets = Object.fromEntries((manifest.presets ?? []).map((preset) => [preset.id, preset.pick?.[EMOTION_EFFECT_AXIS]]));
  return `export default ${JSON.stringify(defaultStyle)};\nexport const emotionEffectSize = ${JSON.stringify(normalizeEmotionEffectSize(size))};\n`
    + `export const hasNamedPresets = ${Boolean(manifest.presets?.length)};\n`
    + `export const emotionEffectPicks = ${JSON.stringify(picks)};\nexport const emotionEffectPresets = ${JSON.stringify(presets)};\n`;
}

// Keep the effect travel independent of the body bounds.
export const EMOTION_EFFECT_REACH = 1.95;
