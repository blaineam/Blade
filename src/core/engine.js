// Runs a single tool or a whole Blade (an ordered list of steps), coercing values between steps.
import { getTool, canRunEach, choiceValue, chainable } from './registry.js';
import { ToolError, toText, toFile, toFiles, isFile, isFileList } from './values.js';
import { t } from './i18n.js';
import { isLocked } from './pro.js';

/** Option values can arrive from a shared link, so everything is coerced and clamped to the schema. */
export function normalizeOptions(tool, raw = {}) {
  const out = {};
  for (const o of tool.opts) {
    let v = Object.hasOwn(raw, o.id) ? raw[o.id] : o.default;
    switch (o.type) {
      case 'bool':
        v = v === true || v === 'true' || v === '1' || v === '';
        break;
      case 'int':
      case 'number':
      case 'range': {
        if (v === '' || v == null) v = o.default;
        v = Number(v);
        if (!Number.isFinite(v)) v = Number(o.default) || 0;
        if (o.type === 'int') v = Math.trunc(v);
        if (o.min != null) v = Math.max(o.min, v);
        if (o.max != null) v = Math.min(o.max, v);
        break;
      }
      case 'select': {
        const values = o.choices.map(choiceValue);
        const hit = values.find((c) => String(c) === String(v));
        v = hit ?? o.default ?? values[0];
        break;
      }
      case 'file':
        v = isFile(v) ? v : null;
        break;
      default:
        v = v == null ? '' : String(v);
    }
    out[o.id] = v;
  }
  return out;
}

export function makeContext(extra = {}) {
  return {
    /** URL of a file copied into the build's wasm/ folder. */
    // Codec file names don't carry a hash, and the CDN keeps files for a year, so the URL does.
    asset: (path) => new URL(`${path}${globalThis.BLADE_ASSET_VERSION ? `?v=${globalThis.BLADE_ASSET_VERSION}` : ''}`,
      globalThis.BLADE_BASE || 'http://localhost/').href,
    progress: () => {},
    signal: undefined,
    ...extra,
  };
}

async function runEachLine(tool, text, opts, ctx) {
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const trailing = lines.length > 1 && lines.at(-1) === '';
  if (trailing) lines.pop();
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === '') { out.push(''); continue; }
    try {
      out.push(toText(await tool.run(lines[i], opts, ctx)));
    } catch (error) {
      throw new ToolError(t('Line {line}: {error}', { line: i + 1, error: error.message }));
    }
  }
  return out.join(newline) + (trailing ? newline : '');
}

export async function runTool(tool, input, rawOpts = {}, { each = false, ctx = makeContext() } = {}) {
  if (!chainable(tool)) throw new ToolError(t('{tool} is interactive and cannot run as a step.', { tool: t(tool.name) }));
  if (isLocked(tool)) throw new ToolError(t('{tool} is part of Blade Pro. Unlock it from the tool’s page.', { tool: t(tool.name) }));
  const opts = normalizeOptions(tool, rawOpts);
  if (tool.in === 'none') return tool.run(undefined, opts, ctx);
  if (tool.in === 'files') return tool.run(toFiles(input), opts, ctx);

  // A list of files feeding a one-at-a-time tool runs as a batch.
  if (isFileList(input)) {
    const results = [];
    for (let i = 0; i < input.length; i++) {
      ctx.progress(i / input.length);
      results.push(await runTool(tool, input[i], rawOpts, { each, ctx }));
    }
    if (results.every((r) => typeof r === 'string')) return results.join('\n');
    return results.flatMap((r, i) => (typeof r === 'string' ? [toFile(r, `${input[i].name}.txt`)] : toFiles(r)));
  }

  if (tool.in === 'file') return tool.run(toFile(input), opts, ctx);
  const text = toText(input);
  if (each && canRunEach(tool)) return runEachLine(tool, text, opts, ctx);
  return tool.run(text, opts, ctx);
}

/** steps: [{id, opts, each}] — returns {output, trace} where trace holds every step's output. */
export async function runPipeline(steps, input, ctx = makeContext()) {
  const trace = [];
  let value = input;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const tool = getTool(step.id);
    try {
      if (!tool) throw new ToolError(t('Unknown tool "{id}".', { id: step.id }));
      value = await runTool(tool, value, step.opts, { each: step.each, ctx });
      if (!(typeof value === 'string' || isFile(value) || isFileList(value))) value = String(value ?? '');
    } catch (cause) {
      const error = new ToolError(t('Step {step} ({tool}): {error}', {
        step: i + 1, tool: tool ? t(tool.name) : step.id, error: cause.message,
      }));
      error.stepIndex = i;
      error.trace = trace;
      throw error;
    }
    trace.push(value);
    ctx.progress((i + 1) / steps.length);
  }
  return { output: value, trace };
}
