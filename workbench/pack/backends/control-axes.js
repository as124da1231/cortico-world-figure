export const FIGURE_CONTROL_AXES = Object.freeze([
  {
    key: 'framing',
    axisId: 'figureframing',
    name: { zh: '取景', en: 'Framing' },
    options: [
      { id: 'figurefullframe', value: 'full', name: { zh: '全身', en: 'Full body' } },
      { id: 'figureupperframe', value: 'upper', name: { zh: '上半身', en: 'Upper body' } },
    ],
  },
  {
    key: 'idle',
    axisId: 'figureidle',
    name: { zh: '待机表现', en: 'Idle mode' },
    options: [
      { id: 'figureidleauto', value: 'auto', name: { zh: '默认待机', en: 'Default idle' } },
      { id: 'figureidlequiet', value: 'quiet', name: { zh: '安静模式', en: 'Quiet mode' } },
      { id: 'figureidlelively', value: 'lively', name: { zh: '活泼随机', en: 'Lively random' } },
    ],
  },
  {
    key: 'shell',
    axisId: 'figureshell',
    name: { zh: '外框动效', en: 'Shell motion' },
    options: [
      { id: 'figureshellon', value: 'on', name: { zh: 'Q弹物理', en: 'Bouncy' } },
      { id: 'figureshellsoft', value: 'soft', name: { zh: '轻柔动效', en: 'Gentle' } },
      { id: 'figureshelloff', value: 'off', name: { zh: '仅模型原生', en: 'Native only' } },
    ],
  },
  {
    key: 'gaze',
    axisId: 'figuregaze',
    name: { zh: '视线跟随', en: 'Gaze' },
    options: [
      { id: 'figuregazecursor', value: 'cursor', name: { zh: '跟随鼠标', en: 'Follow cursor' } },
      { id: 'figuregazechat', value: 'chat', name: { zh: '仅对话注视', en: 'Chat only' } },
      { id: 'figuregazefixed', value: 'fixed', name: { zh: '固定正视', en: 'Look forward' } },
    ],
  },
  {
    key: 'stance',
    axisId: 'figurestance',
    name: { zh: '活动与停靠', en: 'Movement' },
    options: [
      { id: 'figurestanceroam', value: 'roam', name: { zh: '桌面漫步', en: 'Roam' } },
      { id: 'figurestancestand', value: 'stand', name: { zh: '原地站桩', en: 'Stand still' } },
      { id: 'figurestancewin', value: 'window', name: { zh: '窗口顶沿', en: 'Window tops' } },
      { id: 'figurestanceside', value: 'sides', name: { zh: '窗口与侧边', en: 'Windows & sides' } },
    ],
  },
]);

export const FIGURE_CONTROL_AXIS_KEYS = Object.freeze(FIGURE_CONTROL_AXES.map((item) => item.key));
export const FIGURE_CONTROL_AXIS_IDS = Object.freeze(FIGURE_CONTROL_AXES.map((item) => item.axisId));
export const RECOMMENDED_CONTROL_AXES = Object.freeze(['framing', 'idle', 'shell', 'gaze']);

export function normalizeControlAxes(value) {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',').map((item) => item.trim()).filter(Boolean)
      : [];
  const wanted = new Set(list.map((item) => String(item ?? '').trim()));
  return FIGURE_CONTROL_AXIS_KEYS.filter((key) => wanted.has(key));
}

export function serializeControlAxes(value) {
  return normalizeControlAxes(value).join(',');
}

export function controlPicksForScheme(scheme) {
  const tokens = new Set(String(scheme ?? '').split('-').filter(Boolean));
  const picks = {};
  for (const def of FIGURE_CONTROL_AXES) {
    for (const opt of def.options) {
      if (tokens.has(opt.id)) {
        picks[def.key] = opt.value;
        break;
      }
    }
  }
  return picks;
}
