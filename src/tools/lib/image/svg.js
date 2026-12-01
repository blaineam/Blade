// SVG helpers. Optimising must never stop an animation, so anything that moves or reacts gets a
// conservative set of steps that leaves ids, shapes, groups and styles exactly as written. DOM-free.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';

const SMIL = /<(?:[\w-]+:)?(?:animate|animateTransform|animateMotion|animateColor|set|discard)[\s/>]/;
const CSS_MOTION = /@(?:-\w+-)?keyframes\b|(?:^|[;{"'\s])(?:-\w+-)?(?:animation|transition)(?:-[a-z-]+)?\s*:|:(?:hover|active|focus|target|checked)\b/i;
const SCRIPT = /<(?:[\w-]+:)?script[\s/>]|\son[a-z]+\s*=/i;

export const isAnimatedSvg = (text) => SMIL.test(text) || CSS_MOTION.test(text) || SCRIPT.test(text);

// Steps that only remove or tidy things that nothing can point at or animate.
const SAFE = ['removeDoctype', 'removeXMLProcInst', 'removeComments', 'removeMetadata', 'removeEditorsNSData', 'cleanupAttrs', 'removeUnusedNS'];

export async function optimiseSvg(text, { precision = 3, keepIds = false, multipass = true, pretty = false, removeDimensions = false, removeScripts = false } = {}) {
  if (!/<(?:[\w-]+:)?svg[\s/>]/.test(text)) throw new ToolError(t('That is not an SVG image.'));
  const { optimize } = await import('svgo/browser');
  const animated = isAnimatedSvg(text);
  // A sprite file's symbols are used from other documents, so they look unused from inside.
  const sprite = /<(?:[\w-]+:)?symbol[\s>]/.test(text) && !/<(?:[\w-]+:)?use[\s/>]/.test(text);
  const plugins = animated || sprite ? [...SAFE] : [{
    name: 'preset-default',
    params: { overrides: keepIds ? { cleanupIds: false } : {} },
  }];
  if (removeScripts) plugins.push('removeScripts');
  if (removeDimensions) plugins.push('removeDimensions');
  try {
    const result = optimize(text, { multipass, floatPrecision: precision, plugins, js2svg: { pretty, indent: 2 } });
    return { svg: result.data, animated };
  } catch (error) {
    throw new ToolError(t('This SVG could not be read: {error}', { error: String(error.reason || error.message).slice(0, 200) }));
  }
}

const UNITS = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, em: 16 };

const length = (value) => {
  const m = /^\s*([\d.]+(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(value || '');
  return m && m[2].toLowerCase() in UNITS ? Number(m[1]) * UNITS[m[2].toLowerCase()] : 0;
};

/** Natural size from the root element: width/height, else the viewBox, else 300×150. */
export function svgSize({ width, height, viewBox }) {
  const box = String(viewBox || '').trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box[2] > 0 && box[3] > 0;
  let w = length(width);
  let h = length(height);
  if (!w && h && hasBox) w = (h * box[2]) / box[3];
  if (!h && w && hasBox) h = (w * box[3]) / box[2];
  if (!w || !h) [w, h] = hasBox ? [box[2], box[3]] : [w || 300, h || 150];
  return { width: w, height: h, viewBox: hasBox ? box.join(' ') : `0 0 ${w} ${h}` };
}
