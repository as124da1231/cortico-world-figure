import {createEmotionEffects} from './emotion-effects.js';

// The adjacent emotion-* modules are authored by as124da1231 (MIT License).
const SVG_NS = 'http://www.w3.org/2000/svg';
const SIZE_SCALES = {small: .6, medium: .8, large: 1};

function scaleLayers(make, layers, [left, top, right, bottom], style, scale) {
  const height = bottom - top;
  let x = (left + right) / 2;
  let y = top + height / 2;
  if (style === 'orb' || style === 'bubbles') {
    x = right;
    y = top + height * .23;
  } else if (style !== 'flow' && style !== 'softglow') {
    x = left;
    y = top + height * .10;
  }
  const transform = `translate(${x} ${y}) scale(${scale}) translate(${-x} ${-y})`;
  for (const layer of layers) {
    const children = [...layer.childNodes];
    // Keep the painter's outer group free to mirror independently of size.
    make('g', {transform}, layer).append(...children);
  }
}

export function createPetEmotionEffects({doc, parent, art, bounds, kaomojiBox, style, size, theme}) {
  const scale = Object.hasOwn(SIZE_SCALES, size) ? SIZE_SCALES[size] : SIZE_SCALES.medium;
  const wrapLayers = scale !== 1 && style !== 'kaomoji';
  const make = (tag, attrs, container) => {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    container.appendChild(node);
    return node;
  };
  // Soft glow can animate the donor's flat artwork. Give it an inert sibling
  // instead so Cubism remains responsible for the model pose and geometry.
  const marker = make('g', {'aria-hidden': 'true'}, parent);
  if (art?.parentNode === parent) parent.insertBefore(marker, art);
  const media = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');
  let effects, geometry, pending;
  let effectLayers = [], isVisible = true;
  let scheme = theme;

  return {
    draw(frame, visible = typeof bounds === 'function' ? bounds() : bounds) {
      if (!Number.isFinite(frame.t) || !Array.isArray(visible) || visible.length !== 4
        || !visible.every(Number.isFinite) || visible[2] <= visible[0] || visible[3] <= visible[1]) return;

      const changed = !geometry || visible.some((value, index) => value !== geometry[index]);
      if (changed) geometry = [...visible];
      if (!effects || changed && style !== 'kaomoji') {
        effects?.dispose();
        effectLayers = [];
        const makeEffectNode = (tag, attrs, container) => {
          const node = make(tag, attrs, container);
          if (container === parent) {
            if (!isVisible) node.style.display = 'none';
            effectLayers.push(node);
          }
          return node;
        };
        effects = createEmotionEffects({make: makeEffectNode, parent, art: marker, media,
          model: {visible: geometry, effectStyle: style, emotionIntensity: 'natural', kaomojiScale:scale,
            kaomojiBox: () => kaomojiBox?.(geometry) ?? {left:geometry[0],top:geometry[1],right:geometry[2],height:geometry[3]-geometry[1]}}});
        if (wrapLayers) scaleLayers(make, effectLayers, geometry, style, scale);
        effects.setTheme?.(scheme);
      }
      if (pending !== undefined) {
        effects.trigger(pending);
        pending = undefined;
      }
      effects.draw(frame);
    },
    setTheme(value) {
      scheme = value;
      effects?.setTheme?.(value);
    },
    setVisible(visible) {
      const next = Boolean(visible);
      if (next === isVisible) return;
      isVisible = next;
      if (!next) pending = undefined;
      for (const layer of effectLayers) layer.style.display = next ? '' : 'none';
    },
    trigger(word) { if (isVisible) pending = word; },
    dispose() {
      effects?.dispose();
      effectLayers = [];
      marker.remove();
    },
  };
}
