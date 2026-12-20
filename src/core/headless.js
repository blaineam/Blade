// A text-in, text-out way to run one tool without any page UI. Native apps call it from a hidden web view so Siri, Shortcuts
// and Apple Intelligence can use the tools (App Intents). It runs the same engine the pages use, so the Pro lock applies.
import { getTool } from './registry.js';
import { runTool } from './engine.js';
import { resolveWeb } from './webinput.js';
import { ToolError, isFile, isFileList, isTextType, makeFile, toText } from './values.js';
import { msg } from './i18n.js';

let markReady;
const ready = new Promise((resolve) => { markReady = resolve; });

export async function runHeadless(id, input, opts) {
  const tool = getTool(String(id));
  if (!tool) throw new ToolError(msg('This tool does not exist.'));
  if ((tool.in !== 'text' && tool.in !== 'none') || tool.folder) throw new ToolError(msg('This tool needs a file, so it cannot run from Siri or Shortcuts.'));
  const web = await resolveWeb(tool, String(input ?? ''), opts);
  const out = await runTool(tool, web.input, web.opts && typeof web.opts === 'object' ? web.opts : {});
  if (typeof out === 'string') return out;
  if (isFile(out) && /^text\/|json|xml/.test(out.type || '')) return toText(out);
  throw new ToolError(msg('This tool makes a file, so it cannot run from Siri or Shortcuts.'));
}

const toB64 = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const wrapFile = (f) => ({ name: f.name, type: f.type || '', b64: toB64(f.bytes) });

/**
 * The native UI's runner: any tool that is not interactive. `files` is [{name, type, b64}] for file tools. The result is
 * {text} or {files: [{name, type, b64}]} (text may accompany files), so a native view can show, copy, save or share it.
 */
export async function runNative(id, input, files, opts) {
  const tool = getTool(String(id));
  if (!tool) throw new ToolError(msg('This tool does not exist.'));
  if (typeof tool.run !== 'function') throw new ToolError(msg('This tool is interactive and is not available here.'));
  let value = input == null ? '' : String(input);
  if (tool.in === 'file' || tool.in === 'files') {
    const list = (files || []).map((f) => makeFile(f.name, fromB64(f.b64), f.type));
    if (!list.length) throw new ToolError(msg('Choose a file first.'));
    value = tool.in === 'files' || list.length > 1 ? list : list[0];
  }
  const web = tool.in === 'text' ? await resolveWeb(tool, value, opts) : { input: value, opts };
  const out = await runTool(tool, web.input, web.opts && typeof web.opts === 'object' ? web.opts : {});
  if (typeof out === 'string') return { text: out };
  if (isFile(out)) return isTextType(out.type) ? { text: toText(out), files: [wrapFile(out)] } : { files: [wrapFile(out)] };
  if (isFileList(out)) return { files: out.map(wrapFile) };
  return { text: String(out ?? '') };
}

/** Called by the app once entitlements are known, so a run never races the Pro check. */
export const headlessReady = () => markReady(true);

// For shells that cannot await a page promise (Android's evaluateJavascript): start a run under a key, then poll for its result.
const jobs = new Map();
function begin(key, id, input, files, opts) {
  jobs.set(String(key), { done: false });
  runNative(id, input, files, opts).then(
    (value) => jobs.set(String(key), { done: true, value }),
    (error) => jobs.set(String(key), { done: true, error: String(error?.message || error) }),
  );
  return true;
}
/** JSON text: `{done:false}` while running, then `{done:true, value}` or `{done:true, error}` once (the entry is dropped after it is read). */
function poll(key) {
  const job = jobs.get(String(key)) || { done: true, error: 'No such run.' };
  if (job.done) jobs.delete(String(key));
  return JSON.stringify(job);
}

globalThis.BladeHeadless = Object.freeze({ run: runHeadless, runNative, begin, poll, ready });
