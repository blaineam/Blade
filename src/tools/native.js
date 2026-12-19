// Native-only tools: they exist only inside a native shell (Android and Apple apps), never on the website, because a browser
// cannot do these jobs (no CORS rules, raw DNS, TLS handshakes, TCP connects, broadcast packets). Every id starts with `native-`
// and is Pro. The work happens in the shell: `BladeNative.runNative(id, input, options)` returns the finished text.
// The shells refuse anything that is not on their own list, enforce the safety rules (see docs/NATIVE.md) and rate limit.
import { msg, t } from '../core/i18n.js';
import { ToolError } from '../core/values.js';

// Messages the app shells send, always in English. The page translates them here, so a refusal reads in the person's language.
const SHELL_MESSAGES = new Set([
  msg('Choose 2x, 3x or 4x.'),
  msg('Choose PNG or JPEG.'),
  msg('Choose SMTP, IMAP or POP3.'),
  msg('Choose a connection security from the list.'),
  msg('Choose a record type from the list.'),
  msg('Choose an HTTP method from the list.'),
  msg('Choose at least one change: text to find, a prefix or suffix, numbering or a case change.'),
  msg('Choose one of the conversion presets.'),
  msg('Choosing a folder is not available here.'),
  msg('Choosing a folder is not available on this device.'),
  msg('Converting media is not available on this device.'),
  msg('Could not complete a TLS handshake.'),
  msg('Could not open a network socket.'),
  msg('Enlarging images is not available on this device.'),
  msg('Enter a host name or an IP address.'),
  msg('Enter a range on your own network, like 192.168.1.0/24.'),
  msg('Enter a service type like _http._tcp, or leave it empty to look for common ones.'),
  msg('Enter an http or https URL without a user name or password.'),
  msg('Enter at least one port.'),
  msg('Enter the MAC address like 00:11:22:33:44:55.'),
  msg('Headers go one per line as Name: value.'),
  msg('No folder was chosen.'),
  msg('No images were found in that folder.'),
  msg('No video files were found in that folder.'),
  msg('No audio or video files were found in that folder.'),
  msg('Please wait a moment before running this tool again.'),
  msg('Ports are numbers from 1 to 65535, like 22,80,443 or 8000-8010.'),
  msg('Ports are numbers from 1 to 65535.'),
  msg('Removing backgrounds is not available on this device.'),
  msg('Service discovery is not available on this device.'),
  msg('Text recognition is not available on this device.'),
  msg('That file is not a picture Blade can read.'),
  msg('That folder could not be read.'),
  msg('That header cannot be set.'),
  msg('That host could not be found.'),
  msg('That is not a valid IP address.'),
  msg('That is not a valid URL.'),
  msg('That is not a valid host name.'),
  msg('That picture is too large to work on here.'),
  msg('The broadcast address must be an IPv4 address.'),
  msg('The packet could not be sent. Check that you are connected to your network and that Local Network access is allowed.'),
  msg('The registration service sent an answer that is not RDAP.'),
  msg('The registration service sent no usable data.'),
  msg('The request body is too large.'),
  msg('The resolver could not be found.'),
  msg('The resolver did not answer in time.'),
  msg('The resolver sent a malformed answer.'),
  msg('The resolver sent an answer to a different question.'),
  msg('The server closed the connection.'),
  msg('The server did not answer with HTTP.'),
  msg('The server sent too much data.'),
  msg('This device is not on a local network.'),
  msg('This tool is already running. Wait for it to finish.'),
  msg('Unknown tool.'),
  msg('Wake-on-LAN only works on your own network.'),
  msg('These tools are part of Blade Pro.'),
  msg('This purchase is not available right now.'),
  msg('The purchase could not be verified.'),
]);
const SHELL_PATTERNS = [
  [/^That folder has more than (\d+) images\. Choose a smaller folder\.$/, (m) => t('That folder has more than {n} images. Choose a smaller folder.', { n: m[1] })],
  [/^That folder has more than (\d+) files\. Choose a smaller folder\.$/, (m) => t('That folder has more than {n} files. Choose a smaller folder.', { n: m[1] })],
  [/^That folder has more than (\d+) media files\. Choose a smaller folder\.$/, (m) => t('That folder has more than {n} media files. Choose a smaller folder.', { n: m[1] })],
  [/^For a host outside your own network, check at most (\d+) ports at a time\.$/, (m) => t('For a host outside your own network, check at most {n} ports at a time.', { n: m[1] })],
  [/^At most (\d+) ports per check\.$/, (m) => t('At most {n} ports per check.', { n: m[1] })],
  [/^No registration record was found for (.+)\.$/, (m) => t('No registration record was found for {q}.', { q: m[1] })],
];
const shellText = (raw) => {
  for (const [re, fill] of SHELL_PATTERNS) { const m = re.exec(raw); if (m) return fill(m); }
  return SHELL_MESSAGES.has(raw) ? t(raw) : raw;
};

// Result reports the shells write in English. The page translates them line by line, so the report reads in the person's language.
const REPORT_LINES = [
  msg("Enlarged {done} of {total} images {scale}x with high-quality resampling into \"{folder}\" inside {root}: {before} -> {after}."),
  msg("Cut out the subject in {done} of {total} images on this device, as PNG files with a transparent background in \"{folder}\" inside {root}."),
  msg("Converted {done} of {total} files with the hardware encoder into \"{folder}\" inside {root}: {before} -> {after}."),
  msg("Read {n} images in {root} on this device: text found in {k}."),
  msg("Renamed {done} of {total} files in {root}."),
  msg("Preview for {root}: {n} of {total} files would be renamed. Nothing has been changed. Turn on Apply to rename them."),
  msg("Looked at {seen} files ({size}) in {root}: {sets} sets of identical files, {free} could be freed by keeping one of each."),
  msg("Looked for {label} for {sec} s: {n} found"),
  msg("Looked for {label} for {sec} s: nothing answered. Devices can take a few seconds to announce; try a longer wait, or check that you are on the same network."),
  msg("Magic packet for {mac} sent to {target}. A computer that supports Wake-on-LAN should start within a few seconds."),
  msg("Your original files were not changed."),
  msg("The folder was too big to finish, so this is a partial answer."),
  msg("Nothing was changed or deleted."),
  msg("To undo, rename each file in the list above from its new name back to its old name."),
  msg("(no text found)"),
  msg("(could not be read)"),
  msg("{i}. {n} copies, {size} each"),
  msg("and {n} more"),
  msg("Showing the 200 largest of {n} sets."),
  msg("Skipped {n}:"),
  msg("Could not rename {n}:"),
  msg("{rel}: already done, skipped"),
  msg("{rel}: already converted, skipped"),
  msg("{rel}: this preset cannot be used for this file, skipped"),
  msg("{rel}: could not start the converter, skipped"),
  msg("{rel}: {a} -> {b} in {sec} s (reduced from {w} x {h} to fit in memory)"),
  msg("{rel}: not enough memory for a picture this large, skipped"),
  msg("{rel}: {a} -> {b} in {sec} s"),
  msg("{rel}: failed ({e})"),
  msg("{rel}: could not be read, skipped"),
  msg("{rel}: could not be saved, skipped"),
  msg("{rel}: no subject was found, skipped"),
  msg("{rel}: would be larger than {n} megapixels, skipped"),
];
const REPORT_ENDINGS = [
  msg(" Skipped {n}."),
  msg(" Failed {n}."),
  msg(" It ran out of time, so the rest were left for the next run."),
  msg(" No subject found in {n}."),
  msg(" {n} could not be read."),
  msg(" It took too long, so the rest were skipped."),
];
const reportRegex = (template, digits) => new RegExp('^' + template.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, v) => `(?<${v}>${digits ? '\\d+' : '.+?'})`) + '$');
const REPORT_LINE_RES = REPORT_LINES.map((tpl) => [reportRegex(tpl, false), tpl]);
const REPORT_ENDING_RES = REPORT_ENDINGS.map((tpl) => [new RegExp('^(.+?)' + reportRegex(tpl, true).source.slice(1)), tpl]);
const REPORT_LABEL_KEY = msg('{n} common service types');
const REPORT_LABEL = /^(\d+) common service types$/;
const reportLine = (line) => {
  const endings = [];
  let rest = line;
  for (let again = true; again;) {
    again = false;
    for (const [re, tpl] of REPORT_ENDING_RES) {
      const m = re.exec(rest);
      if (m) { const { n } = m.groups; endings.unshift(t(tpl, { n })); rest = m[1]; again = true; break; }
    }
  }
  for (const [re, tpl] of REPORT_LINE_RES) {
    const m = re.exec(rest);
    if (!m) continue;
    const vars = { ...m.groups };
    if (vars.label) { const c = REPORT_LABEL.exec(vars.label); if (c) vars.label = t(REPORT_LABEL_KEY, { n: c[1] }); }
    return t(tpl, vars) + endings.join('');
  }
  return line;
};
// Only the tools whose output is a report written by the shell. The text-recognition result is the recognised text itself, so only its first line is a report.
const REPORT_TOOLS = new Set(['native-bulk-rename', 'native-duplicates', 'native-transcode', 'native-upscale', 'native-remove-bg', 'native-mdns', 'native-wake-on-lan']);
const reportText = (id, raw) => {
  if (id === 'native-ocr') { const lines = raw.split('\n'); lines[0] = reportLine(lines[0]); return lines.map((l) => (l === '(no text found)' || l === '(could not be read)' ? reportLine(l) : l)).join('\n'); }
  return REPORT_TOOLS.has(id) ? raw.split('\n').map((l) => { const lead = /^\s*/.exec(l)[0]; return lead + reportLine(l.slice(lead.length)); }).join('\n') : raw;
};

const call = async (id, input, o) => {
  const native = globalThis.BladeNative;
  if (!native || typeof native.runNative !== 'function') throw new ToolError(msg('This tool only runs in the Blade app.'));
  try { return reportText(id, String(await native.runNative(id, String(input ?? ''), o))); } catch (e) { throw new ToolError(shellText(e?.message || String(e))); }
};

const base = { cat: 'web', in: 'text', eachLine: false, native: true };

export default [
  {
    ...base, id: 'native-dns-lookup', name: msg('DNS Lookup'),
    desc: msg('Ask a DNS server for any record type: A, AAAA, MX, TXT, NS, CNAME, SOA, SRV, CAA or PTR.'),
    tags: ['dig', 'nslookup', 'mx', 'txt', 'nameserver'],
    opts: [
      { id: 'type', type: 'select', label: msg('Record type'), default: 'A', choices: ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'SRV', 'CAA', 'PTR'] },
      { id: 'resolver', type: 'text', label: msg('DNS server'), help: msg('An IP address or host name. Empty uses 1.1.1.1.'), default: '' },
    ],
    run: (input, o) => call('native-dns-lookup', input, o),
  },
  {
    ...base, id: 'native-http-request', name: msg('HTTP Request'),
    desc: msg('Send a web request with any method, headers and body and see the status, timing, headers and body. No browser limits apply.'),
    tags: ['curl', 'api', 'rest', 'headers', 'status code', 'redirect'],
    opts: [
      { id: 'method', type: 'select', label: msg('Method'), default: 'GET', choices: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] },
      { id: 'headers', type: 'textarea', label: msg('Headers'), help: msg('One per line as Name: value.'), default: '' },
      { id: 'body', type: 'textarea', label: msg('Request body'), default: '' },
      { id: 'follow', type: 'bool', label: msg('Follow redirects'), default: true },
    ],
    run: (input, o) => call('native-http-request', input, o),
  },
  {
    ...base, id: 'native-tls-inspector', name: msg('TLS Certificate Inspector'),
    desc: msg('Read the certificate chain a server presents: names, issuer, expiry, key and fingerprints.'),
    tags: ['ssl', 'https', 'certificate', 'expiry', 'chain'],
    opts: [{ id: 'port', type: 'int', label: msg('Port'), default: 443, min: 1, max: 65535 }],
    run: (input, o) => call('native-tls-inspector', input, o),
  },
  {
    ...base, id: 'native-port-check', name: msg('Port Check'),
    desc: msg('See which TCP ports accept a connection on one host. Use it only on hosts you own or may test.'),
    tags: ['open ports', 'tcp', 'firewall', 'nmap', 'scanner'],
    opts: [{ id: 'ports', type: 'text', label: msg('Ports'), help: msg('Like 22,80,443 or 8000-8010. Up to 64 on your own network, 5 elsewhere.'), default: '80,443' }],
    run: (input, o) => call('native-port-check', input, o),
  },
  {
    ...base, id: 'native-ping', name: msg('Connection Ping'),
    desc: msg('Time TCP connections to a host and port, with minimum, average, maximum and packet loss.'),
    tags: ['latency', 'ping', 'reachability', 'uptime'],
    opts: [
      { id: 'port', type: 'int', label: msg('Port'), default: 443, min: 1, max: 65535 },
      { id: 'count', type: 'int', label: msg('Tries'), default: 4, min: 1, max: 10 },
    ],
    run: (input, o) => call('native-ping', input, o),
  },
  {
    ...base, id: 'native-wake-on-lan', name: msg('Wake on LAN'),
    desc: msg('Switch on a computer on your own network by sending it a magic packet. Enter its MAC address.'),
    tags: ['wol', 'magic packet', 'power on', 'mac address'],
    opts: [{ id: 'broadcast', type: 'text', label: msg('Broadcast address'), help: msg('Empty uses 255.255.255.255. Your own network only.'), default: '' }],
    run: (input, o) => call('native-wake-on-lan', input, o),
  },
  {
    ...base, id: 'native-whois', name: msg('Domain and IP Registration Lookup'),
    desc: msg('Find who a domain or IP address is registered to, when it expires, its name servers and registrar. Uses RDAP, the modern WHOIS.'),
    tags: ['whois', 'rdap', 'domain owner', 'expiry', 'registrar', 'nameservers'],
    opts: [],
    run: (input, o) => call('native-whois', input, o),
  },
  {
    ...base, id: 'native-mail-test', name: msg('Mail Server Test'),
    desc: msg('Check an SMTP, IMAP or POP3 server: greeting, features, STARTTLS and certificate. It never logs in and never sends mail.'),
    tags: ['smtp', 'imap', 'pop3', 'starttls', 'email server', 'deliverability'],
    opts: [
      { id: 'protocol', type: 'select', label: msg('Protocol'), default: 'smtp', choices: ['smtp', 'imap', 'pop3'] },
      { id: 'port', type: 'int', label: msg('Port'), help: msg('0 uses the usual port for the protocol and security.'), default: 0, min: 0, max: 65535 },
      { id: 'security', type: 'select', label: msg('Security'), default: 'auto', choices: ['auto', 'tls', 'starttls', 'none'] },
    ],
    run: (input, o) => call('native-mail-test', input, o),
  },
  {
    ...base, id: 'native-lan-scan', name: msg('Local Network Scan'),
    desc: msg('List the devices on your own network that answer on a few common ports. Leave the range empty to scan this network. Only your own network.'),
    tags: ['lan', 'network scanner', 'devices', 'ip scanner', 'home network'],
    opts: [{ id: 'ports', type: 'text', label: msg('Ports'), help: msg('Up to 16, like 22,80,443,445. Empty uses 22, 80, 443 and 445.'), default: '' }],
    run: (input, o) => call('native-lan-scan', input, o),
  },
  {
    ...base, id: 'native-mdns', name: msg('Find Devices and Services (Bonjour)'),
    desc: msg('List devices announcing themselves on your own network: printers, AirPlay, Chromecast, file shares, smart-home hubs. Leave the type empty for common ones.'),
    tags: ['bonjour', 'mdns', 'zeroconf', 'service discovery', 'airplay', 'chromecast', 'printers', 'local network'],
    opts: [{ id: 'seconds', type: 'int', label: msg('Seconds to listen'), help: msg('Devices announce at their own pace; 3 is usually enough.'), default: 3, min: 1, max: 8 }],
    run: (input, o) => call('native-mdns', input, o),
  },
  {
    ...base, cat: 'files', in: 'none', folder: true, id: 'native-duplicates', name: msg('Duplicate File Finder'),
    desc: msg('Pick a folder and find files that are exactly the same, with the space you would free. Reads only: nothing is changed or deleted.'),
    tags: ['duplicates', 'duplicate files', 'disk space', 'cleanup', 'folder', 'hash'],
    opts: [{ id: 'min', type: 'int', label: msg('Smallest file (KB)'), help: msg('Files smaller than this are ignored. 1 skips empty and tiny files.'), default: 1, min: 0, max: 1048576 }],
    run: (input, o) => call('native-duplicates', input, o),
  },
  {
    ...base, cat: 'files', in: 'none', folder: true, id: 'native-bulk-rename', name: msg('Bulk Rename Files'),
    desc: msg('Pick a folder and rename its files by find and replace, prefix, suffix, numbering or case. It shows a preview first; nothing changes until you turn on Apply.'),
    tags: ['rename', 'batch rename', 'files', 'folder', 'numbering', 'prefix', 'suffix'],
    opts: [
      { id: 'find', type: 'text', label: msg('Find'), default: '' },
      { id: 'replace', type: 'text', label: msg('Replace with'), default: '' },
      { id: 'prefix', type: 'text', label: msg('Add at the start'), default: '' },
      { id: 'suffix', type: 'text', label: msg('Add at the end'), default: '' },
      { id: 'number', type: 'bool', label: msg('Number the files (001-, 002-, ...)'), default: false },
      { id: 'case', type: 'select', label: msg('Letter case'), default: 'none', choices: ['none', 'lower', 'upper'] },
      { id: 'apply', type: 'bool', label: msg('Apply: really rename the files'), default: false },
    ],
    run: (input, o) => call('native-bulk-rename', input, o),
  },
  {
    ...base, cat: 'files', in: 'none', folder: true, id: 'native-ocr', name: msg('Read Text from Images (OCR)'),
    desc: msg('Pick a folder and read the text in every image in it, on this device. Nothing is uploaded. Shows the text for each picture.'),
    tags: ['ocr', 'text recognition', 'scan', 'screenshot text', 'images to text', 'photos'],
    opts: [{ id: 'languages', type: 'text', label: msg('Languages'), help: msg('Leave empty to detect the language. Or list codes like en-US, de-DE, fr-FR.'), default: '' }],
    run: (input, o) => call('native-ocr', input, o),
  },
  {
    ...base, cat: 'media', in: 'none', folder: true, id: 'native-transcode', name: msg('Batch Convert Video and Audio'),
    desc: msg('Pick a folder and convert every video in it with your device’s hardware encoder. Results go in a new folder; your originals are never touched.'),
    tags: ['transcode', 'batch convert', 'video compress', 'hevc', 'h264', 'mp4', 'extract audio', 'folder', 'hardware'],
    opts: [
      { id: 'preset', type: 'select', label: msg('Convert to'), default: 'h264-1080', choices: [['h264-1080', 'H.264, 1080p'], ['h264-720', 'H.264, 720p'], ['hevc-1080', 'HEVC, 1080p (smaller)'], ['hevc-4k', 'HEVC, 4K'], ['audio-m4a', 'Audio only (M4A)']] },
      { id: 'overwrite', type: 'bool', label: msg('Replace files converted before'), default: false },
    ],
    run: (input, o) => call('native-transcode', input, o),
  },
  {
    ...base, cat: 'image', in: 'none', folder: true, id: 'native-upscale', name: msg('Enlarge Images (Upscale)'),
    desc: msg('Pick a folder and enlarge every image 2x, 3x or 4x with high-quality resampling and sharpening. Copies go in a new folder; originals are untouched.'),
    tags: ['upscale', 'enlarge', 'resize', 'bigger', 'resolution', 'lanczos', 'photos', 'batch', 'folder'],
    opts: [
      { id: 'scale', type: 'select', label: msg('Enlarge by'), default: '2', choices: [['2', '2x'], ['3', '3x'], ['4', '4x']] },
      { id: 'sharpen', type: 'bool', label: msg('Sharpen the result a little'), default: true },
      { id: 'format', type: 'select', label: msg('Save as'), default: 'png', choices: [['png', 'PNG (lossless)'], ['jpeg', 'JPEG (smaller)']] },
      { id: 'overwrite', type: 'bool', label: msg('Replace images enlarged before'), default: false },
    ],
    run: (input, o) => call('native-upscale', input, o),
  },
  {
    ...base, cat: 'image', in: 'none', folder: true, id: 'native-remove-bg', name: msg('Remove Image Backgrounds'),
    desc: msg('Pick a folder and cut the main subject out of every picture, on this device. Results are PNG files with a transparent background in a new folder.'),
    tags: ['remove background', 'background removal', 'cutout', 'transparent', 'subject', 'png', 'photos', 'batch', 'folder'],
    opts: [{ id: 'overwrite', type: 'bool', label: msg('Replace cutouts made before'), default: false }],
    run: (input, o) => call('native-remove-bg', input, o),
  },
];
