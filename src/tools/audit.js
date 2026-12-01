// Site audits: SEO, accessibility and performance reports, and the bookmarklet that feeds them.
// The engines live in lib/audit and are loaded only when a report runs.
import { msg } from '../core/i18n.js';

const format = { id: 'format', type: 'select', label: msg('Output'), choices: [['report', msg('Readable report')], ['json', 'JSON']], default: 'report' };
const view = async (el, output, options, helpers) => (await import('./lib/audit/report.js')).reportView(el, output, options, helpers);

const SAMPLE_PAGE = `<!doctype html>
<html>
<head>
  <title>Home</title>
</head>
<body>
  <h1>Welcome</h1>
  <h3>Our work</h3>
  <img src="team.jpg">
  <input type="text">
  <button></button>
  <a href="/more">click here</a>
</body>
</html>`;

const SAMPLE_INVALID = `<!doctype html>
<html lang="en">
<head></head>
<body>
  <ul><div id="a">One</div></ul>
  <p id="a">Two</p>
  <center>Three</center>
</body>
</html>`;

const SAMPLE_HAR = JSON.stringify({
  log: {
    entries: [
      {
        startedDateTime: '2026-01-01T00:00:00.000Z', time: 1200, timings: { wait: 950 },
        request: { url: 'https://example.com/' },
        response: { status: 200, httpVersion: 'h2', headers: [], content: { size: 48000, mimeType: 'text/html' }, _transferSize: 48300 },
      },
      {
        startedDateTime: '2026-01-01T00:00:01.200Z', time: 640, timings: { wait: 120 },
        request: { url: 'https://example.com/hero.png' },
        response: { status: 200, httpVersion: 'h2', headers: [], content: { size: 860000, mimeType: 'image/png' }, _transferSize: 860400 },
      },
    ],
  },
}, null, 2);

const SAMPLE_LIGHTHOUSE = JSON.stringify({
  lighthouseVersion: '13.0.0',
  finalDisplayedUrl: 'https://example.com/',
  categories: { performance: { title: 'Performance', score: 0.62, auditRefs: [{ id: 'largest-contentful-paint', weight: 25 }] } },
  audits: { 'largest-contentful-paint': { title: 'Largest Contentful Paint', score: 0.31, scoreDisplayMode: 'numeric', displayValue: '4.8 s' } },
}, null, 2);

export default [{
  id: 'seo-report',
  name: msg('SEO Report Card'),
  cat: 'audit',
  desc: msg('Grade a whole website from A to F against SEO best practices, with what to fix first and a report you can share.'),
  tags: ['seo report', 'seo score', 'seo grade', 'website grader', 'site audit', 'site crawler', 'broken link checker', 'duplicate titles', 'sitemap', 'robots.txt', 'technical seo', 'client report', 'seo'],
  in: 'none',
  ui: async (root, ctx) => (await import('./lib/audit/site-report.js')).siteReport(root, ctx),
}, {
  id: 'page-scan',
  name: msg('Scan This Page'),
  cat: 'audit',
  desc: msg('A bookmarklet that checks the page you are on for SEO, accessibility and load speed, entirely in your browser.'),
  tags: ['bookmarklet', 'website audit', 'seo', 'accessibility', 'a11y', 'performance', 'core web vitals', 'lcp', 'cls', 'scanner'],
  in: 'none',
  ui: async (root, ctx) => (await import('./lib/audit/page-scan.js')).pageScan(root, ctx),
}, {
  id: 'seo-audit',
  name: msg('SEO Page Audit'),
  cat: 'audit',
  desc: msg('Check a page’s HTML for title, description, headings, image text, links, social tags and structured data.'),
  tags: ['seo checker', 'on-page', 'analyzer', 'analysis', 'website audit', 'meta', 'hreflang', 'open graph'],
  opts: [
    { id: 'url', type: 'text', label: msg('Page address (optional)'), default: '', placeholder: 'https://example.com/page', help: msg('Used to judge the canonical link and to tell internal links from external ones. Blade does not open it.') },
    { id: 'keyword', type: 'text', label: msg('Focus phrase (optional)'), default: '' },
    format,
  ],
  eachLine: false,
  placeholder: msg('Paste the page’s HTML source, or drop an .html file…'),
  run: async (input, o) => {
    const { auditSeo } = await import('./lib/audit/seo.js');
    const { emit } = await import('./lib/audit/report.js');
    return emit(await auditSeo(input, { pageUrl: o.url, keyword: o.keyword }), o.format);
  },
  view,
  example: { in: SAMPLE_PAGE, match: /meta description[\s\S]*Not checked/i },
}, {
  id: 'html-validate',
  name: msg('HTML Validator'),
  cat: 'audit',
  desc: msg('Check HTML against web standards: bad nesting, duplicate IDs, invalid attributes, outdated elements and more.'),
  tags: ['w3c', 'w3c validator', 'markup validation', 'html checker', 'lint', 'conformance', 'standards', 'website audit'],
  opts: [{ id: 'best', type: 'bool', label: msg('Include best practices'), default: false }, format],
  eachLine: false,
  accept: '.html,.htm,.xhtml,text/html',
  placeholder: msg('Paste the page’s HTML source, or drop an .html file…'),
  run: async (input, o) => {
    const { validateHtml } = await import('./lib/audit/validate.js');
    const { emit } = await import('./lib/audit/report.js');
    return emit(await validateHtml(input, { bestPractices: o.best }), o.format);
  },
  view,
  example: { in: SAMPLE_INVALID, match: /Duplicate ID/ },
}, {
  id: 'css-validate',
  name: msg('CSS Validator'),
  cat: 'audit',
  desc: msg('Check CSS for syntax errors, unclosed braces, unknown properties and values that are not valid.'),
  tags: ['w3c', 'w3c css validator', 'css checker', 'lint', 'stylesheet', 'conformance', 'standards'],
  opts: [format],
  eachLine: false,
  accept: '.css,.html,.htm,text/css,text/html',
  placeholder: msg('Paste CSS, or HTML with style blocks…'),
  run: async (input, o) => {
    const { validateCss } = await import('./lib/audit/validate.js');
    const { emit } = await import('./lib/audit/report.js');
    return emit(await validateCss(input), o.format);
  },
  view,
  example: { in: 'a {\n  colr: red;\n  width: 10pz;\n}\n.card { display: grid; gap: 1rem }', match: /colr/ },
}, {
  id: 'accessibility-scan',
  name: msg('Accessibility Scan'),
  cat: 'audit',
  desc: msg('Find accessibility problems in HTML with automated WCAG checks: labels, alt text, headings, ARIA, contrast and more.'),
  tags: ['a11y', 'wcag', 'ada', 'section 508', 'aria', 'screen reader', 'checker', 'website audit'],
  opts: [
    { id: 'level', type: 'select', label: msg('WCAG level'), choices: [['a', 'A'], ['aa', 'AA'], ['aaa', 'AAA']], default: 'aa' },
    { id: 'best', type: 'bool', label: msg('Include best practices'), default: true },
    { id: 'width', type: 'select', label: msg('Screen size'), choices: [['desktop', msg('Desktop')], ['mobile', msg('Phone')]], default: 'desktop' },
    format,
  ],
  browser: true,
  live: false,
  eachLine: false,
  placeholder: msg('Paste the page’s HTML source, or drop an .html file…'),
  run: async (input, o, ctx) => {
    const { auditAccessibility } = await import('./lib/audit/a11y.js');
    const { emit } = await import('./lib/audit/report.js');
    return emit(await auditAccessibility(input, { level: o.level, bestPractices: o.best, width: o.width }, ctx), o.format);
  },
  view,
  example: { in: SAMPLE_PAGE, node: false },
}, {
  id: 'har-analyzer',
  name: msg('HAR File Analyzer'),
  cat: 'audit',
  desc: msg('Turn a network recording from your browser into a speed report: weight, slow and failed requests, compression and caching.'),
  tags: ['har', 'network', 'performance', 'page speed', 'waterfall', 'load time', 'caching', 'website audit'],
  opts: [
    { id: 'queries', type: 'bool', label: msg('Show query strings (they can contain private tokens)'), default: false },
    format,
  ],
  eachLine: false,
  accept: '.har,.json,application/json',
  placeholder: msg('Drop a .har file here, or paste its contents…'),
  run: async (input, o) => {
    const { auditHar } = await import('./lib/audit/perf.js');
    const { emit } = await import('./lib/audit/report.js');
    return emit(auditHar(input, { queries: o.queries }), o.format);
  },
  view,
  example: { in: SAMPLE_HAR, match: /hero\.png/ },
}, {
  id: 'lighthouse-report',
  name: msg('Lighthouse Report Reader'),
  cat: 'audit',
  desc: msg('Read a saved Lighthouse JSON report: category scores, key measurements and what to fix first.'),
  tags: ['lighthouse', 'pagespeed', 'page speed', 'core web vitals', 'performance', 'viewer', 'website audit'],
  opts: [format],
  eachLine: false,
  accept: '.json,application/json',
  placeholder: msg('Drop a Lighthouse .json report here, or paste its contents…'),
  run: async (input, o) => {
    const { auditLighthouse } = await import('./lib/audit/perf.js');
    const { emit } = await import('./lib/audit/report.js');
    return emit(auditLighthouse(input), o.format);
  },
  view,
  example: { in: SAMPLE_LIGHTHOUSE, match: /62 \/ 100[\s\S]*4\.8 s/ },
}];
