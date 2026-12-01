// Standards checks for HTML (html-validate) and CSS (css-tree). Both run on this device. Neither
// is the W3C's own checker, which is an online service, and the reports say so.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { createReport, num } from './report.js';

export const MAX_SOURCE = 2_000_000;
const MAX_MESSAGES = 1000;

function checkSize(source, empty) {
  if (!String(source || '').trim()) throw new ToolError(empty);
  if (source.length > MAX_SOURCE) throw new ToolError(t('That page is too large. The limit is {max} characters.', { max: num(MAX_SOURCE) }));
}

/** One finding per distinct message, listing every place it happens. */
function group(r, messages) {
  const groups = new Map();
  for (const m of messages.slice(0, MAX_MESSAGES)) {
    const key = `${m.severity}|${m.title}|${m.detail}`;
    if (!groups.has(key)) groups.set(key, { ...m, places: [] });
    groups.get(key).places.push(m.place);
  }
  for (const g of groups.values()) r[g.severity](g.title, g.detail, g.places);
  if (messages.length > MAX_MESSAGES) r.limit(t('Only the first {max} messages are listed.', { max: num(MAX_MESSAGES) }));
}

const lineAt = (lines, line, column) => {
  const text = lines[line - 1] || '';
  const from = Math.max(0, column - 40);
  const shown = text.slice(from, from + 110).trim();
  return `${t('Line {line}, column {column}', { line, column })}: ${shown}`;
};

export async function validateHtml(html, { bestPractices = false, rebuilt = false } = {}) {
  checkSize(html, t('Paste the HTML of a page first.'));
  if (!/<[a-z!/]/i.test(html)) throw new ToolError(t('That does not look like HTML. Paste the page’s source code, not its address.'));
  const { HtmlValidate, StaticConfigLoader } = await import('html-validate/browser');
  const document = /<html[\s>]|<!doctype\s/i.test(html);
  const presets = ['html-validate:standard'];
  if (bestPractices) presets.push('html-validate:recommended');
  // The library's "document" preset mixes in advice, so only its standards checks are picked.
  const rules = {};
  if (document) Object.assign(rules, { 'missing-doctype': 'error', 'no-missing-references': 'error' });
  if (bestPractices) Object.assign(rules, { 'input-missing-label': 'error', ...(document ? { 'heading-level': 'error' } : {}) });
  const validator = new HtmlValidate(new StaticConfigLoader({ root: true, extends: presets, rules }));
  const lines = html.split(/\r?\n/);
  let report;
  try {
    report = await validator.validateString(html);
  } catch (error) {
    throw new ToolError(t('The checker could not read this HTML: {error}', { error: error.message.slice(0, 300) }));
  }
  const r = createReport(t('HTML validation'));
  const messages = report.results.flatMap((x) => x.messages).map((m) => ({
    severity: m.severity === 2 ? 'error' : 'warning', title: m.message, detail: `[${m.ruleId}]`, place: lineAt(lines, m.line, m.column),
  }));
  group(r, messages);
  if (!messages.length) r.pass(t('No errors found'));
  r.stat(t('Lines'), num(lines.length));
  r.limit(t('This is not the official W3C validator, which is an online service. It runs on your device, and the two can disagree.'));
  r.limit(t('The checker’s own messages are in English.'));
  if (rebuilt) r.limit(t('This checked the page as the browser rebuilt it, so mistakes the browser repaired do not show. To find those, validate the original HTML source.'));
  if (!document) r.limit(t('This looks like part of a page, so whole-page rules such as the title and language were skipped.'));
  return r.report;
}

// Descriptions inside these at-rules are not ordinary CSS properties.
const DESCRIPTOR_RULES = /^(font-face|property|font-palette-values|counter-style|page|font-feature-values|view-transition|position-try)$/i;
const AT_RULES = new Set(['charset', 'import', 'namespace', 'media', 'supports', 'keyframes', 'font-face', 'page', 'layer', 'container', 'property', 'scope', 'starting-style', 'counter-style', 'font-feature-values', 'font-palette-values', 'view-transition', 'position-try', 'function', 'document',
  'styleset', 'stylistic', 'swash', 'ornaments', 'annotation', 'character-variant', 'historical-forms',
  'top-left-corner', 'top-left', 'top-center', 'top-right', 'top-right-corner', 'bottom-left-corner', 'bottom-left', 'bottom-center', 'bottom-right', 'bottom-right-corner', 'left-top', 'left-middle', 'left-bottom', 'right-top', 'right-middle', 'right-bottom']);

/** The positions of braces that are never closed, or close nothing. Strings and comments are skipped. */
export function unbalancedBraces(css) {
  const open = [];
  const stray = [];
  let line = 1;
  let quote = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '\n') { line++; quote = ''; } else if (c === '\\') { if (css[++i] === '\n') line++; } else if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      const stop = end < 0 ? css.length : end + 1;
      for (; i < stop; i++) if (css[i + 1] === '\n') line++;
    } else if (c === '{') open.push(line);
    else if (c === '}') { if (open.length) open.pop(); else stray.push(line); }
  }
  return { open, stray };
}

export async function validateCss(source) {
  checkSize(source, t('Paste some CSS first.'));
  const csstree = await import('css-tree');
  // A page was given: check its <style> blocks, keeping line numbers.
  let css = source;
  const fromPage = /^\s*<(!doctype|html|head|style|body)/i.test(source);
  if (fromPage) {
    const kept = [];
    let end = 0;
    for (const m of source.matchAll(/(<style\b[^>]*>)([\s\S]*?)<\/style\s*>/gi)) {
      const start = m.index + m[1].length;
      kept.push(source.slice(end, start).replace(/[^\n]+/g, ''), m[2]);
      end = start + m[2].length;
    }
    if (!kept.length) throw new ToolError(t('This page has no <style> blocks. Paste the CSS itself.'));
    css = kept.join('');
  }
  const lines = css.split(/\r?\n/);
  const messages = [];
  const add = (severity, title, line, column, detail = '') => messages.push({ severity, title, detail, place: lineAt(lines, line, column) });

  const { open, stray } = unbalancedBraces(css);
  for (const line of open) add('error', t('A “{” is never closed'), line, 1);
  for (const line of stray) add('error', t('A “}” has nothing to close'), line, 1);

  const ast = csstree.parse(css, { positions: true, parseCustomProperty: false, onParseError: (e) => add('error', t('Syntax error'), e.line, e.column, e.message) });
  let rules = 0;
  let declarations = 0;
  csstree.walk(ast, function visit(node) {
    if (node.type === 'Rule') rules++;
    if (node.type === 'Atrule' && !node.name.startsWith('-') && !AT_RULES.has(node.name.toLowerCase())) {
      add('warning', t('Unknown at-rule “@{name}”', { name: node.name }), node.loc.start.line, node.loc.start.column);
    }
    if (node.type !== 'Declaration') return;
    declarations++;
    if (this.atrule && DESCRIPTOR_RULES.test(this.atrule.name)) return;
    const property = node.property;
    // Custom properties, vendor prefixes and old browser hacks are outside the standard.
    if (/^(--|-[a-z]+-|\*|_)/i.test(property)) return;
    const value = csstree.generate(node.value);
    // These are only known when the page runs.
    if (/\b(var|env|attr|if)\(/i.test(value)) return;
    const { error } = csstree.lexer.matchDeclaration(node);
    if (!error) return;
    const { line, column } = node.loc.start;
    if (/Unknown property/i.test(error.message)) add('warning', t('Unknown property “{property}”', { property }), line, column);
    else add('warning', t('Unrecognized value for “{property}”', { property }), line, column, value.slice(0, 120));
  });
  const r = createReport(t('CSS validation'));
  group(r, messages);
  if (!messages.length) r.pass(t('No errors found'));
  r.stat(t('Style rules'), num(rules));
  r.stat(t('Declarations'), num(declarations));
  if (fromPage) r.limit(t('Only the <style> blocks were checked, not linked stylesheets or style attributes.'));
  r.limit(t('This is not the official W3C validator, which is an online service. It runs on your device, and the two can disagree.'));
  r.limit(t('Very new CSS may be flagged before the checker knows it. Vendor prefixes, custom properties and values using var() are not judged.'));
  return r.report;
}
