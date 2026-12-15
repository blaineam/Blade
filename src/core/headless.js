// A text-in, text-out way to run one tool without any page UI. Native apps call it from a hidden web view so Siri, Shortcuts
// and Apple Intelligence can use the tools (App Intents). It runs the same engine the pages use, so the Pro lock applies.
import { getTool } from './registry.js';
import { runTool } from './engine.js';
import { ToolError, isFile, toText } from './values.js';
import { msg } from './i18n.js';

let markReady;
const ready = new Promise((resolve) => { markReady = resolve; });

export async function runHeadless(id, input, opts) {
  const tool = getTool(String(id));
  if (!tool) throw new ToolError(msg('This tool does not exist.'));
  if ((tool.in !== 'text' && tool.in !== 'none') || tool.folder) throw new ToolError(msg('This tool needs a file, so it cannot run from Siri or Shortcuts.'));
  const out = await runTool(tool, String(input ?? ''), opts && typeof opts === 'object' ? opts : {});
  if (typeof out === 'string') return out;
  if (isFile(out) && /^text\/|json|xml/.test(out.type || '')) return toText(out);
  throw new ToolError(msg('This tool makes a file, so it cannot run from Siri or Shortcuts.'));
}

/** Called by the app once entitlements are known, so a run never races the Pro check. */
export const headlessReady = () => markReady(true);

globalThis.BladeHeadless = Object.freeze({ run: runHeadless, ready });
