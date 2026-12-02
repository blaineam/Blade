// URLs, HTTP, network math and server configuration. Nothing here makes a network request.
import { t, msg } from '../core/i18n.js';
import { ToolError } from '../core/values.js';
import { shellSplit, shellQuote } from './encode.js';

const L = {
  indent: msg('Indent'),
  value: msg('Value'),
  status: msg('Redirect type'),
  domain: msg('Domain'),
};

const need = (s, message) => {
  if (!s.trim()) throw new ToolError(message || t('Type some text first.'));
  return s.trim();
};

const pretty = (v) => JSON.stringify(v, null, 2);

function parseJson(text) {
  try { return JSON.parse(text); } catch { throw new ToolError(t('That is not valid JSON.')); }
}

function jsonObject(text) {
  const v = parseJson(text);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ToolError(t('Paste a JSON object.'));
  return v;
}

const tool = (id, name, desc, tags, run, example, extra = {}) => ({ id, name, desc, cat: 'web', tags, run, example, ...extra });

const lineList = (s) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
const noControl = (s) => String(s).replace(/[\x00-\x1f\x7f]+/g, ' ').trim();

// ---- URLs -------------------------------------------------------------------

function toUrl(text, assume = true) {
  const s = need(text, t('Paste a URL.'));
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) || !assume ? s : `https://${s.replace(/^\/\//, '')}`);
  } catch {
    throw new ToolError(t('That is not a valid URL.'));
  }
}

const formDecode = (s) => {
  const spaced = s.replace(/\+/g, ' ');
  return spaced.replace(/(?:%[0-9a-f]{2})+/gi, (run) => new TextDecoder().decode(Uint8Array.from(run.slice(1).split('%'), (h) => parseInt(h, 16))));
};

const queryPairs = (query) => query.replace(/^\?/, '').split('&').filter(Boolean).map((pair) => {
  const eq = pair.indexOf('=');
  return eq < 0 ? [formDecode(pair), ''] : [formDecode(pair.slice(0, eq)), formDecode(pair.slice(eq + 1))];
});

/** Repeated keys become arrays. A null-prototype object keeps "__proto__" an ordinary key. */
function pairsToObject(pairs, nested = false) {
  const out = Object.create(null);
  for (const [key, value] of pairs) {
    const list = nested && key.endsWith('[]');
    const name = list ? key.slice(0, -2) : key;
    if (!(name in out)) out[name] = list ? [value] : value;
    else if (Array.isArray(out[name])) out[name].push(value);
    else out[name] = [out[name], value];
  }
  return out;
}

const TRACKING = new RegExp(`^(${[
  'utm_[a-z0-9_]+', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'gad_source', 'gad_campaignid', 'srsltid', 'fbclid', 'msclkid', 'yclid', 'ysclid', 'twclid', 'ttclid', 'li_fat_id',
  'igshid', 'igsh', 'mc_cid', 'mc_eid', 'mkt_tok', '_ga', '_gl', '_hsenc', '_hsmi', '__hssc', '__hstc', '__hsfp', 'hsctatracking', 'oly_anon_id', 'oly_enc_id', 'vero_id', 'vero_conv',
  '_openstat', 'wickedid', 'rb_clickid', 's_cid', 's_kwcid', 'ef_id', 'epik', 'sc_cid', 'rdt_cid', 'irclickid', '_branch_match_id', '_branch_referrer', 'mtm_[a-z]+', 'pk_(campaign|kwd|source|medium|content)',
  'piwik_[a-z]+', 'ml_subscriber(_hash)?', 'trk_(contact|msg|module|sid)', 'oicd', 'cmpid', 'ga_(source|medium|campaign|term|content)',
].join('|')})$`, 'i');

function cleanUrl(raw, o, extra) {
  const hashAt = raw.indexOf('#');
  let hash = hashAt < 0 ? '' : raw.slice(hashAt);
  const body = hashAt < 0 ? raw : raw.slice(0, hashAt);
  const q = body.indexOf('?');
  const base = q < 0 ? body : body.slice(0, q);
  const kept = (q < 0 ? '' : body.slice(q + 1)).split('&').filter((pair) => {
    if (!pair) return false;
    const key = formDecode(pair.split('=')[0]);
    return !TRACKING.test(key) && !extra.has(key.toLowerCase());
  });
  if (o.hash || /^#(utm_|:~:text=|xtor=)/i.test(hash)) hash = '';
  return base + (kept.length ? `?${kept.join('&')}` : '') + hash;
}

const urlTools = [
  tool('url-parse', msg('URL Parser'), msg('Break a URL into its protocol, host, path, query parameters and fragment.'), ['url analyzer', 'query string', 'hostname'],
    (s) => {
      const u = toUrl(s);
      return pretty({
        href: u.href,
        protocol: u.protocol.replace(/:$/, ''),
        ...(u.username ? { username: u.username } : {}),
        ...(u.password ? { password: u.password } : {}),
        hostname: u.hostname,
        port: u.port || ({ 'http:': '80', 'https:': '443', 'ftp:': '21', 'ws:': '80', 'wss:': '443' }[u.protocol] || ''),
        origin: u.origin,
        path: u.pathname,
        segments: u.pathname.split('/').filter(Boolean).map((p) => formDecode(p.replace(/\+/g, '%2B'))),
        query: pairsToObject(queryPairs(u.search)),
        fragment: formDecode(u.hash.slice(1).replace(/\+/g, '%2B')),
      });
    }, { in: 'https://user@example.com:8443/a/b%20c?x=1&x=2&q=hi+there#top', match: /"port": "8443"[\s\S]*"b c"[\s\S]*"q": "hi there"[\s\S]*"fragment": "top"/ }, {
      view(el, output, o, { h }) {
        let data;
        try { data = JSON.parse(output); } catch { return; }
        const rows = Object.entries(data.query || {}).flatMap(([k, v]) => [v].flat().map((x) => h('tr', h('th', k), h('td', x))));
        if (rows.length) el.append(h('div.table-wrap', h('table', h('tbody', rows))));
      },
    }),
  tool('url-clean', msg('URL Tracking Remover'), msg('Strip tracking parameters such as utm_ and click IDs from every link in your text.'), ['remove utm', 'clean link', 'privacy', 'fbclid', 'gclid'],
    (s, o) => {
      const extra = new Set(o.extra.split(/[\s,]+/).filter(Boolean).map((v) => v.toLowerCase()));
      return s.replace(/\bhttps?:\/\/[^\s<>"'`]+/gi, (found) => {
        const tail = /[.,;:!?)\]}]+$/.exec(found)?.[0] || '';
        return cleanUrl(found.slice(0, found.length - tail.length), o, extra) + tail;
      });
    }, { in: 'See https://example.com/p?id=7&utm_source=news&fbclid=abc.', out: 'See https://example.com/p?id=7.' }, {
      opts: [
        { id: 'extra', type: 'text', label: msg('Also remove these parameters'), default: '' },
        { id: 'hash', type: 'bool', label: msg('Remove the #fragment'), default: false },
      ],
    }),
  tool('url-build', msg('URL Builder'), msg('Assemble a URL from a JSON description of its parts.'), ['create url'],
    (s) => {
      const d = jsonObject(s);
      const host = d.hostname || d.host;
      if (!host && !d.href) throw new ToolError(t('The JSON needs a "hostname".'));
      let u;
      try { u = new URL(host ? `${String(d.protocol || 'https').replace(/:$/, '')}://${host}` : String(d.href)); } catch { throw new ToolError(t('That is not a valid URL.')); }
      if (d.username) u.username = d.username;
      if (d.password) u.password = d.password;
      if (d.port) u.port = String(d.port);
      if (d.path || d.pathname) u.pathname = String(d.path || d.pathname);
      else if (Array.isArray(d.segments)) u.pathname = d.segments.map((p) => encodeURIComponent(p)).join('/');
      if (d.query) {
        const params = new URLSearchParams();
        for (const [k, v] of Object.entries(d.query)) for (const x of [v].flat()) params.append(k, String(x));
        u.search = params.toString();
      }
      if (d.fragment || d.hash) u.hash = String(d.fragment || d.hash);
      return u.href;
    }, { in: '{"hostname":"example.com","path":"/search","query":{"q":"a b","tag":["x","y"]}}', out: 'https://example.com/search?q=a+b&tag=x&tag=y' }, { eachLine: false }),
  tool('query-to-json', msg('Query String to JSON'), msg('Turn a query string or a URL’s parameters into JSON.'), ['url params', 'form data', 'search params'],
    (s, o) => {
      let q = need(s);
      const mark = q.indexOf('?');
      if (mark >= 0) q = q.slice(mark + 1);
      else if (/^[a-z]+:\/\//i.test(q)) q = '';
      return pretty(pairsToObject(queryPairs(q.split('#')[0]), o.brackets));
    }, { in: '?a=1&b[]=x&b[]=y&c=%26', out: pretty({ a: '1', b: ['x', 'y'], c: '&' }) }, {
      opts: [{ id: 'brackets', type: 'bool', label: msg('Read name[] as a list'), default: true }],
    }),
  tool('json-to-query', msg('JSON to Query String'), msg('Turn a JSON object into an encoded query string.'), ['url params', 'form data', 'search params'],
    (s, o) => {
      const params = new URLSearchParams();
      const add = (key, value, depth) => {
        if (depth > 20) throw new ToolError(t('The JSON is nested too deeply.'));
        if (Array.isArray(value)) {
          value.forEach((v, i) => add(o.arrays === 'brackets' ? `${key}[]` : o.arrays === 'index' ? `${key}[${i}]` : key, v, depth + 1));
        } else if (value && typeof value === 'object') {
          for (const [k, v] of Object.entries(value)) add(`${key}[${k}]`, v, depth + 1);
        } else params.append(key, value == null ? '' : String(value));
      };
      for (const [k, v] of Object.entries(jsonObject(s))) add(k, v, 0);
      return (o.prefix ? '?' : '') + params.toString();
    }, { in: '{"a":1,"b":["x","y"],"c":"a b"}', out: 'a=1&b=x&b=y&c=a+b' }, {
      eachLine: false,
      opts: [
        { id: 'arrays', type: 'select', label: msg('List style'), default: 'repeat', choices: [['repeat', 'a=1&a=2'], ['brackets', 'a[]=1&a[]=2'], ['index', 'a[0]=1&a[1]=2']] },
        { id: 'prefix', type: 'bool', label: msg('Start with ?'), default: false },
      ],
    }),
  tool('url-sort-query', msg('Sort URL Parameters'), msg('Sort the query parameters of a URL and optionally remove duplicates or empty ones.'), ['normalize url', 'canonical'],
    (s, o) => {
      const [body, ...rest] = s.trim().split('#');
      const q = body.indexOf('?');
      if (q < 0) return s.trim();
      let pairs = body.slice(q + 1).split('&').filter(Boolean);
      if (o.empty) pairs = pairs.filter((p) => !/^[^=]*=?$/.test(p));
      if (o.dedupe) pairs = [...new Set(pairs)];
      const key = (p) => p.split('=')[0];
      pairs.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
      return body.slice(0, q) + (pairs.length ? `?${pairs.join('&')}` : '') + (rest.length ? `#${rest.join('#')}` : '');
    }, { in: 'https://example.com/?b=2&a=1&b=2', out: 'https://example.com/?a=1&b=2&b=2' }, {
      opts: [{ id: 'dedupe', type: 'bool', label: msg('Remove exact duplicates'), default: false }, { id: 'empty', type: 'bool', label: msg('Remove empty parameters'), default: false }],
    }),
  tool('url-resolve', msg('Relative URL Resolver'), msg('Resolve relative links against a base URL, one per line.'), ['absolute url', 'join url'],
    (s, o) => {
      const base = toUrl(o.base);
      return s.split('\n').map((line) => {
        if (!line.trim()) return '';
        try { return new URL(line.trim(), base).href; } catch { throw new ToolError(t('That is not a valid URL.')); }
      }).join('\n');
    }, { in: '../c?x=1', opts: { base: 'https://example.com/a/b/page' }, out: 'https://example.com/a/c?x=1' }, {
      eachLine: false, opts: [{ id: 'base', type: 'text', label: msg('Base URL'), default: 'https://example.com/' }],
    }),
  tool('url-extract-param', msg('Extract URL Parameter'), msg('Pull the value of one query parameter out of each URL.'), ['query value', 'get parameter'],
    (s, o) => queryPairs(toUrl(s).search).filter(([k]) => k === o.param).map(([, v]) => v).join('\n'),
    { in: 'https://example.com/?id=42&x=1', opts: { param: 'id' }, out: '42' }, { opts: [{ id: 'param', type: 'text', label: msg('Parameter name'), default: 'id' }] }),
];

// ---- HTTP status codes, MIME types, ports -----------------------------------

const STATUS = [
  [100, 'Continue', msg('Send the rest of the request.')], [101, 'Switching Protocols', msg('Changing protocol, e.g. to WebSocket.')], [102, 'Processing', msg('Still working on it.')], [103, 'Early Hints', msg('Preload hints before the response.')],
  [200, 'OK', msg('The request worked.')], [201, 'Created', msg('A new resource was made.')], [202, 'Accepted', msg('Queued for later processing.')], [203, 'Non-Authoritative Information', msg('Changed by an intermediary.')],
  [204, 'No Content', msg('Success with an empty body.')], [205, 'Reset Content', msg('Clear the form or view.')], [206, 'Partial Content', msg('Part of the file, as requested.')], [207, 'Multi-Status', msg('Several results in one (WebDAV).')], [208, 'Already Reported', msg('Already listed earlier (WebDAV).')], [226, 'IM Used', msg('A delta of the resource.')],
  [300, 'Multiple Choices', msg('Several versions are available.')], [301, 'Moved Permanently', msg('Permanent redirect; method may become GET.')], [302, 'Found', msg('Temporary redirect; method may become GET.')], [303, 'See Other', msg('Fetch the other address with GET.')],
  [304, 'Not Modified', msg('Use the cached copy.')], [305, 'Use Proxy', msg('Obsolete.')], [307, 'Temporary Redirect', msg('Temporary redirect, same method.')], [308, 'Permanent Redirect', msg('Permanent redirect, same method.')],
  [400, 'Bad Request', msg('The server cannot understand the request.')], [401, 'Unauthorized', msg('Sign-in is missing or invalid.')], [402, 'Payment Required', msg('Reserved; used by some APIs for billing.')], [403, 'Forbidden', msg('You are not allowed to do this.')],
  [404, 'Not Found', msg('Nothing exists at this address.')], [405, 'Method Not Allowed', msg('This method is not supported here.')], [406, 'Not Acceptable', msg('No acceptable format is available.')], [407, 'Proxy Authentication Required', msg('Sign in to the proxy first.')],
  [408, 'Request Timeout', msg('The client took too long.')], [409, 'Conflict', msg('Clashes with the current state.')], [410, 'Gone', msg('Removed for good.')], [411, 'Length Required', msg('Content-Length is missing.')], [412, 'Precondition Failed', msg('A condition header did not match.')],
  [413, 'Content Too Large', msg('The request body is too big.')], [414, 'URI Too Long', msg('The address is too long.')], [415, 'Unsupported Media Type', msg('The body format is not supported.')], [416, 'Range Not Satisfiable', msg('The requested range does not exist.')],
  [417, 'Expectation Failed', msg('The Expect header cannot be met.')], [418, "I'm a teapot", msg('An April Fools’ joke from RFC 2324.')], [421, 'Misdirected Request', msg('Sent to the wrong server.')], [422, 'Unprocessable Content', msg('Well formed, but the data is invalid.')],
  [423, 'Locked', msg('The resource is locked (WebDAV).')], [424, 'Failed Dependency', msg('An earlier action failed (WebDAV).')], [425, 'Too Early', msg('Unwilling to risk a replayed request.')], [426, 'Upgrade Required', msg('Switch to a newer protocol.')],
  [428, 'Precondition Required', msg('The request must be conditional.')], [429, 'Too Many Requests', msg('Rate limit reached; slow down.')], [431, 'Request Header Fields Too Large', msg('The headers are too big.')], [451, 'Unavailable For Legal Reasons', msg('Blocked for legal reasons.')],
  [500, 'Internal Server Error', msg('The server hit an unexpected error.')], [501, 'Not Implemented', msg('The server cannot do this at all.')], [502, 'Bad Gateway', msg('An upstream server sent a bad reply.')], [503, 'Service Unavailable', msg('Overloaded or down for maintenance.')],
  [504, 'Gateway Timeout', msg('An upstream server took too long.')], [505, 'HTTP Version Not Supported', msg('This HTTP version is not supported.')], [506, 'Variant Also Negotiates', msg('Server negotiation is misconfigured.')], [507, 'Insufficient Storage', msg('Out of storage space (WebDAV).')],
  [508, 'Loop Detected', msg('An endless loop was found (WebDAV).')], [510, 'Not Extended', msg('More extensions are needed.')], [511, 'Network Authentication Required', msg('Sign in to the network first.')],
];

const MIME_TABLE = `text/plain txt text log conf ini|text/html html htm|text/css css|text/csv csv|text/tab-separated-values tsv|text/markdown md markdown|text/javascript js mjs|text/calendar ics|text/vcard vcf|text/vtt vtt|text/xml xsd
application/json json map|application/ld+json jsonld|application/manifest+json webmanifest|application/xml xml xsl|application/yaml yaml yml|application/toml toml|application/pdf pdf|application/rtf rtf|application/zip zip|application/gzip gz tgz|application/x-tar tar|application/x-bzip2 bz2|application/x-xz xz|application/zstd zst|application/x-7z-compressed 7z|application/vnd.rar rar|application/wasm wasm|application/octet-stream bin exe dll iso img dmg
application/java-archive jar|application/x-sh sh|application/x-httpd-php php|application/sql sql|application/rss+xml rss|application/atom+xml atom|application/xhtml+xml xhtml|application/epub+zip epub|application/vnd.apple.mpegurl m3u8|application/dash+xml mpd|application/pkix-cert cer der|application/x-pem-file pem|application/x-x509-ca-cert crt|application/pkcs12 p12 pfx|application/pgp-signature asc sig
application/msword doc|application/vnd.openxmlformats-officedocument.wordprocessingml.document docx|application/vnd.ms-excel xls|application/vnd.openxmlformats-officedocument.spreadsheetml.sheet xlsx|application/vnd.ms-powerpoint ppt|application/vnd.openxmlformats-officedocument.presentationml.presentation pptx|application/vnd.oasis.opendocument.text odt|application/vnd.oasis.opendocument.spreadsheet ods|application/vnd.oasis.opendocument.presentation odp|application/vnd.android.package-archive apk|application/x-apple-diskimage dmg|application/vnd.sqlite3 sqlite db|application/x-ndjson ndjson jsonl|application/geo+json geojson|application/gpx+xml gpx|application/vnd.google-earth.kml+xml kml|application/x-bittorrent torrent
image/png png|image/jpeg jpg jpeg jfif|image/gif gif|image/webp webp|image/avif avif|image/apng apng|image/svg+xml svg svgz|image/bmp bmp|image/tiff tif tiff|image/x-icon ico|image/heic heic|image/heif heif|image/jxl jxl|image/vnd.adobe.photoshop psd
audio/mpeg mp3|audio/wav wav|audio/ogg ogg oga opus|audio/mp4 m4a|audio/aac aac|audio/flac flac|audio/webm weba|audio/midi mid midi|audio/aiff aif aiff
video/mp4 mp4 m4v|video/webm webm|video/ogg ogv|video/quicktime mov|video/x-msvideo avi|video/x-matroska mkv|video/mpeg mpeg mpg|video/mp2t ts|video/3gpp 3gp
font/woff woff|font/woff2 woff2|font/ttf ttf|font/otf otf|font/collection ttc
multipart/form-data|application/x-www-form-urlencoded|text/event-stream|message/rfc822 eml|model/gltf+json gltf|model/gltf-binary glb|model/stl stl`
  .split(/[|\n]/).map((entry) => { const [type, ...exts] = entry.split(' '); return { type, exts }; });

const PORTS = '20 FTP data|21 FTP|22 SSH, SFTP|23 Telnet|25 SMTP|53 DNS|67 DHCP server|68 DHCP client|69 TFTP|80 HTTP|88 Kerberos|110 POP3|119 NNTP|123 NTP|135 MS RPC|137 NetBIOS name|139 NetBIOS session|143 IMAP|161 SNMP|162 SNMP trap|179 BGP|389 LDAP|443 HTTPS, HTTP/3|445 SMB|465 SMTPS|500 IKE|514 Syslog|515 LPD|546 DHCPv6 client|547 DHCPv6 server|554 RTSP|587 SMTP submission|631 IPP|636 LDAPS|853 DNS over TLS|873 rsync|990 FTPS|993 IMAPS|995 POP3S|1080 SOCKS|1194 OpenVPN|1433 SQL Server|1521 Oracle|1723 PPTP|1883 MQTT|2049 NFS|2181 ZooKeeper|2375 Docker API (plain)|2376 Docker API (TLS)|2379 etcd|3000 Development servers|3128 HTTP proxy|3306 MySQL, MariaDB|3389 RDP|3478 STUN, TURN|4222 NATS|5000 Development servers|5060 SIP|5061 SIP over TLS|5173 Vite|5222 XMPP|5353 mDNS|5432 PostgreSQL|5672 AMQP|5900 VNC|5984 CouchDB|6379 Redis|6443 Kubernetes API|8000 HTTP alternative|8080 HTTP alternative|8443 HTTPS alternative|8883 MQTT over TLS|9000 Development servers|9042 Cassandra|9092 Kafka|9100 Raw printing|9200 Elasticsearch|9418 Git|11211 Memcached|25565 Minecraft|27017 MongoDB|51820 WireGuard'
  .split('|').map((entry) => { const i = entry.indexOf(' '); return [Number(entry.slice(0, i)), entry.slice(i + 1)]; });

const referenceTools = [
  tool('http-status', msg('HTTP Status Codes'), msg('Look up HTTP status codes by number, class or name.'), ['response codes', '404', '301', '500'],
    (s) => {
      const q = s.trim().toLowerCase().replace(/^([1-5])xx$/, '$1');
      const rows = STATUS.filter(([code, name, about]) => !q || (/^\d+$/.test(q) ? String(code).startsWith(q) : `${name} ${t(about)}`.toLowerCase().includes(q)));
      if (!rows.length) throw new ToolError(t('No status code matches that.'));
      return rows.map(([code, name, about]) => `${code} ${name} — ${t(about)}`).join('\n');
    }, { in: '404', match: /^404 Not Found/ }, { eachLine: false }),
  tool('mime-lookup', msg('MIME Type Lookup'), msg('Find the MIME type for a file extension, or the extensions for a type.'), ['content-type', 'media type', 'file extension'],
    (s) => {
      const q = need(s, t('Type a file name, extension or MIME type.')).toLowerCase();
      if (q.includes('/')) {
        const hits = MIME_TABLE.filter((m) => m.type.includes(q.split(';')[0]));
        if (hits.length) return hits.map((m) => `${m.type}: ${m.exts.map((e) => `.${e}`).join(' ')}`.trimEnd()).join('\n');
      }
      const ext = q.split(/[./\\]/).pop();
      const hits = MIME_TABLE.filter((m) => m.exts.includes(ext));
      if (!hits.length) throw new ToolError(t('No match found.'));
      return hits.map((m) => m.type).join('\n');
    }, { in: 'photo.JPG', out: 'image/jpeg' }),
  tool('port-lookup', msg('Port Number Lookup'), msg('Find the service that usually uses a TCP or UDP port, or search by name.'), ['tcp', 'udp', 'well-known ports'],
    (s) => {
      const q = s.trim().toLowerCase();
      const rows = PORTS.filter(([port, name]) => !q || (/^\d+$/.test(q) ? port === Number(q) : name.toLowerCase().includes(q)));
      if (!rows.length) throw new ToolError(t('No match found.'));
      return rows.map(([port, name]) => `${port}\t${name}`).join('\n');
    }, { in: '5432', out: '5432\tPostgreSQL' }),
];

// ---- user agents ------------------------------------------------------------

function parseUserAgent(ua) {
  const grab = (re) => re.exec(ua)?.[1]?.replace(/_/g, '.') || '';
  const BROWSERS = [
    ['Edge', /(?:Edg|EdgA|EdgiOS|Edge)\/([\d.]+)/], ['Opera', /(?:OPR|OPiOS|Opera)\/([\d.]+)/], ['Samsung Internet', /SamsungBrowser\/([\d.]+)/], ['Vivaldi', /Vivaldi\/([\d.]+)/],
    ['Yandex Browser', /YaBrowser\/([\d.]+)/], ['UC Browser', /UCBrowser\/([\d.]+)/], ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/], ['Electron', /Electron\/([\d.]+)/],
    ['Headless Chrome', /HeadlessChrome\/([\d.]+)/], ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/], ['Safari', /Version\/([\d.]+).*Safari\//],
    ['Internet Explorer', /(?:MSIE |Trident\/.*rv:)([\d.]+)/], ['curl', /^curl\/([\d.]+)/], ['Wget', /^Wget\/([\d.]+)/], ['Python Requests', /python-requests\/([\d.]+)/], ['Postman', /PostmanRuntime\/([\d.]+)/],
  ];
  const found = BROWSERS.find(([, re]) => re.test(ua));
  let os = { name: '', version: '' };
  if (/Windows NT/.test(ua)) {
    const nt = grab(/Windows NT ([\d.]+)/);
    os = { name: 'Windows', version: { '10.0': '10 / 11', 6.3: '8.1', 6.2: '8', 6.1: '7' }[nt] || nt };
  } else if (/iPhone|iPad|iPod/.test(ua)) os = { name: /iPad/.test(ua) ? 'iPadOS' : 'iOS', version: grab(/OS ([\d_]+) like/) };
  else if (/Android/.test(ua)) os = { name: 'Android', version: grab(/Android ([\d.]+)/) };
  else if (/CrOS/.test(ua)) os = { name: 'ChromeOS', version: grab(/CrOS \S+ ([\d.]+)/) };
  else if (/Mac OS X|Macintosh/.test(ua)) os = { name: 'macOS', version: grab(/Mac OS X ([\d_.]+)/) };
  else if (/Linux/.test(ua)) os = { name: 'Linux', version: '' };
  else if (/FreeBSD|OpenBSD/.test(ua)) os = { name: 'BSD', version: '' };
  const bot = /bot\b|bot\/|crawler|spider|slurp|crawling|preview|monitor/i.test(ua);
  const tablet = /iPad|Tablet/i.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua));
  const engine = /Trident|MSIE/.test(ua) ? 'Trident' : /Firefox\//.test(ua) && /Gecko\//.test(ua) ? 'Gecko' : /Chrome\/|Chromium|Edg\//.test(ua) ? 'Blink' : /AppleWebKit/.test(ua) ? 'WebKit' : '';
  return {
    browser: { name: found?.[0] || '', version: found ? grab(found[1]) : '' },
    engine,
    os,
    device: bot ? 'bot' : tablet ? 'tablet' : /Mobi|iPhone|iPod/.test(ua) ? 'mobile' : os.name ? 'desktop' : '',
    bot,
    ...(bot ? { botName: /([\w-]*(?:bot|spider|crawler|slurp)[\w-]*)/i.exec(ua)?.[1] || '' } : {}),
  };
}

// ---- headers and cookies ----------------------------------------------------

function parseHeaders(text) {
  const pairs = [];
  let startLine = '';
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { if (pairs.length) break; continue; }
    if (/^[ \t]/.test(line) && pairs.length) { pairs.at(-1)[1] += ` ${line.trim()}`; continue; }
    if (!pairs.length && !startLine && (/^HTTP\/[\d.]+ /.test(line) || /^[A-Z]+ \S+ HTTP\//.test(line))) { startLine = line.trim(); continue; }
    const m = /^(:?[!#$%&'*+.^_`|~0-9A-Za-z-]+)\s*:\s?(.*)$/.exec(line);
    if (!m) throw new ToolError(t('This line is not a header: {line}', { line: line.slice(0, 80) }));
    pairs.push([m[1], m[2].trim()]);
  }
  if (!pairs.length) throw new ToolError(t('Paste some HTTP headers.'));
  return { startLine, pairs };
}

function parseSetCookie(line) {
  const [first, ...attributes] = line.replace(/^set-cookie:\s*/i, '').split(';');
  const eq = first.indexOf('=');
  if (eq < 1) throw new ToolError(t('That is not a Set-Cookie header.'));
  const cookie = { name: first.slice(0, eq).trim(), value: first.slice(eq + 1).trim() };
  const names = { expires: 'Expires', 'max-age': 'Max-Age', domain: 'Domain', path: 'Path', samesite: 'SameSite', secure: 'Secure', httponly: 'HttpOnly', partitioned: 'Partitioned', priority: 'Priority' };
  for (const part of attributes) {
    const [key, ...rest] = part.split('=');
    const name = names[key.trim().toLowerCase()];
    if (name) cookie[name] = rest.length ? rest.join('=').trim() : true;
  }
  return cookie;
}

const SECURITY_HEADERS = [
  ['strict-transport-security', msg('Forces HTTPS on later visits.')],
  ['content-security-policy', msg('Limits where scripts and other content can load from.')],
  ['x-content-type-options', msg('Stops browsers guessing content types (nosniff).')],
  ['referrer-policy', msg('Controls what is sent in the Referer header.')],
  ['permissions-policy', msg('Turns off browser features you do not use.')],
  ['x-frame-options', msg('Blocks framing; CSP frame-ancestors also does this.')],
  ['cross-origin-opener-policy', msg('Isolates your window from other sites.')],
  ['cross-origin-resource-policy', msg('Limits which sites can load your files.')],
];

const toBase64Utf8 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

const headerTools = [
  tool('user-agent-parse', msg('User-Agent Parser'), msg('Find the browser, engine, operating system and device type in a user-agent string.'), ['ua parser', 'browser detection'],
    (s) => pretty(parseUserAgent(need(s, t('Paste a user-agent string.')))),
    { in: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', match: /"Safari"[\s\S]*"iOS"[\s\S]*"mobile"/ }),
  tool('http-headers-to-json', msg('HTTP Headers to JSON'), msg('Parse a block of raw HTTP headers into JSON.'), ['header parser', 'response headers'],
    (s) => {
      const { startLine, pairs } = parseHeaders(s);
      const headers = pairsToObject(pairs.map(([k, v]) => [k.toLowerCase(), v]));
      return pretty(startLine ? { startLine, headers } : headers);
    }, { in: 'Content-Type: text/html\nSet-Cookie: a=1\nSet-Cookie: b=2', out: pretty({ 'content-type': 'text/html', 'set-cookie': ['a=1', 'b=2'] }) }, { eachLine: false }),
  tool('json-to-http-headers', msg('JSON to HTTP Headers'), msg('Turn a JSON object into raw HTTP header lines.'), ['header builder'],
    (s) => Object.entries(jsonObject(s)).flatMap(([k, v]) => [v].flat().map((x) => `${k.replace(/[^!#$%&'*+.^_`|~0-9A-Za-z-]/g, '')}: ${noControl(typeof x === 'object' ? JSON.stringify(x) : x)}`)).join('\n'),
    { in: '{"Accept":"application/json"}', out: 'Accept: application/json' }, { eachLine: false }),
  tool('security-headers-check', msg('Security Headers Checker'), msg('Paste response headers to see which security headers are set or missing.'), ['hsts', 'csp', 'header audit'],
    (s) => {
      const { pairs } = parseHeaders(s);
      const map = new Map(pairs.map(([k, v]) => [k.toLowerCase(), v]));
      const lines = SECURITY_HEADERS.map(([name, about]) => (map.has(name) ? `✓ ${name}: ${map.get(name)}` : `✗ ${name} — ${t(about)}`));
      for (const name of ['server', 'x-powered-by', 'x-aspnet-version']) if (map.has(name)) lines.push(`⚠ ${t('{header} reveals server details.', { header: name })}`);
      for (const [k, v] of pairs) {
        if (k.toLowerCase() !== 'set-cookie') continue;
        const missing = ['Secure', 'HttpOnly', 'SameSite'].filter((a) => !new RegExp(`;\\s*${a}\\b`, 'i').test(v));
        if (missing.length) lines.push(`⚠ ${t('Cookie {name} is missing: {list}', { name: v.split('=')[0], list: missing.join(', ') })}`);
      }
      return lines.join('\n');
    }, { in: 'x-content-type-options: nosniff\nserver: demo', match: /✓ x-content-type-options[\s\S]*⚠/ }, { eachLine: false }),
  tool('cookie-parse', msg('Cookie Header Parser'), msg('Split a Cookie request header into names and decoded values.'), ['cookies to json'],
    (s) => {
      const parts = need(s, t('Paste a Cookie header.')).replace(/^cookie:\s*/i, '').split(';').map((p) => p.trim()).filter(Boolean);
      return pretty(pairsToObject(parts.map((p) => {
        const eq = p.indexOf('=');
        const value = eq < 0 ? '' : p.slice(eq + 1).trim().replace(/^"([\s\S]*)"$/, '$1');
        return [eq < 0 ? p : p.slice(0, eq).trim(), formDecode(value.replace(/\+/g, '%2B'))];
      })));
    }, { in: 'Cookie: theme=dark; name=a%20b', out: pretty({ theme: 'dark', name: 'a b' }) }),
  tool('set-cookie-parse', msg('Set-Cookie Parser'), msg('Explain the name, value and attributes of Set-Cookie headers.'), ['cookie attributes', 'samesite'],
    (s) => {
      const list = lineList(s).map(parseSetCookie);
      if (!list.length) throw new ToolError(t('That is not a Set-Cookie header.'));
      return pretty(list.length === 1 ? list[0] : list);
    }, { in: 'Set-Cookie: id=1; Path=/; Secure; SameSite=Lax', match: /"Secure": true[\s\S]*"SameSite": "Lax"/ }, { eachLine: false }),
  tool('set-cookie-build', msg('Set-Cookie Builder'), msg('Build a safe Set-Cookie header with the attributes you choose.'), ['cookie generator'],
    (_, o) => {
      const name = o.cookie.replace(/[^!#$%&'*+.^_`|~0-9A-Za-z-]/g, '');
      if (!name) throw new ToolError(t('Enter a cookie name.'));
      const parts = [`${name}=${encodeURIComponent(o.value.toWellFormed())}`];
      const host = name.startsWith('__Host-');
      if (o.domain && !host) parts.push(`Domain=${noControl(o.domain).replace(/;/g, '')}`);
      parts.push(`Path=${host ? '/' : noControl(o.path).replace(/;/g, '') || '/'}`);
      if (o.maxAge > 0) parts.push(`Max-Age=${o.maxAge}`);
      if (o.sameSite !== 'unset') parts.push(`SameSite=${o.sameSite}`);
      // Browsers reject SameSite=None and the name prefixes without Secure.
      if (o.secure || o.sameSite === 'None' || /^__(Host|Secure)-/.test(name)) parts.push('Secure');
      if (o.httpOnly) parts.push('HttpOnly');
      return `Set-Cookie: ${parts.join('; ')}`;
    }, { opts: { cookie: 'session', value: 'abc' }, out: 'Set-Cookie: session=abc; Path=/; Max-Age=86400; SameSite=Lax; Secure; HttpOnly' }, {
      in: 'none',
      opts: [
        { id: 'cookie', type: 'text', label: msg('Cookie name'), default: 'session' },
        { id: 'value', type: 'text', label: L.value, default: 'value' },
        { id: 'domain', type: 'text', label: L.domain, default: '' },
        { id: 'path', type: 'text', label: msg('Path'), default: '/' },
        { id: 'maxAge', type: 'int', label: msg('Max age in seconds (0 = session)'), default: 86400, min: 0, max: 34560000 },
        { id: 'sameSite', type: 'select', label: 'SameSite', default: 'Lax', choices: ['Lax', 'Strict', 'None', ['unset', msg('Not set')]] },
        { id: 'secure', type: 'bool', label: 'Secure', default: true },
        { id: 'httpOnly', type: 'bool', label: 'HttpOnly', default: true },
      ],
    }),
  tool('basic-auth-header', msg('Basic Auth Header Generator'), msg('Make an Authorization: Basic header from a user name and password.'), ['authorization', 'http basic'],
    (s, o) => {
      const text = s.replace(/\r?\n$/, '');
      const pair = text.includes(':') ? text : `${text}:`;
      const value = `Basic ${toBase64Utf8(pair)}`;
      return o.header ? `Authorization: ${value}` : value;
    }, { in: 'Aladdin:open sesame', out: 'Authorization: Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==' }, {
      placeholder: msg('user:password'), opts: [{ id: 'header', type: 'bool', label: msg('Include the header name'), default: true }],
    }),
  tool('basic-auth-decode', msg('Basic Auth Header Decoder'), msg('Read the user name and password from a Basic Authorization header.'), ['authorization'],
    (s) => {
      const b64 = need(s).replace(/^authorization:\s*/i, '').replace(/^basic\s+/i, '');
      let text;
      try { text = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))); } catch { throw new ToolError(t('That is not valid Base64.')); }
      if (!text.includes(':')) throw new ToolError(t('That is not a Basic Auth value.'));
      return pretty({ username: text.slice(0, text.indexOf(':')), password: text.slice(text.indexOf(':') + 1) });
    }, { in: 'Basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==', match: /"open sesame"/ }),
];

// ---- curl -------------------------------------------------------------------

const CURL_VALUE = {
  '-X': 'method', '--request': 'method', '-H': 'header', '--header': 'header', '-d': 'data', '--data': 'data', '--data-ascii': 'data', '--data-binary': 'binary', '--data-raw': 'raw',
  '--data-urlencode': 'urlencode', '--json': 'json', '-u': 'user', '--user': 'user', '-F': 'form', '--form': 'form', '--form-string': 'formString', '-A': 'agent', '--user-agent': 'agent',
  '-e': 'referer', '--referer': 'referer', '-b': 'cookie', '--cookie': 'cookie', '--url': 'url', '--oauth2-bearer': 'bearer', '-m': 'timeout', '--max-time': 'timeout',
  '-o': 'ignore', '--output': 'ignore', '--connect-timeout': 'ignore', '-w': 'ignore', '--write-out': 'ignore', '-x': 'ignore', '--proxy': 'ignore', '--retry': 'ignore', '-E': 'ignore', '--cert': 'ignore', '--key': 'ignore', '--cacert': 'ignore', '-c': 'ignore', '--cookie-jar': 'ignore', '-T': 'upload', '--upload-file': 'upload', '--resolve': 'ignore', '--max-redirs': 'ignore', '-D': 'ignore', '--dump-header': 'ignore', '-r': 'range', '--range': 'range',
};
const CURL_FLAG = { '-G': 'get', '--get': 'get', '-I': 'head', '--head': 'head', '-L': 'follow', '--location': 'follow', '-k': 'insecure', '--insecure': 'insecure', '--compressed': 'compressed' };

export function parseCurl(command) {
  const words = shellSplit(command.trim().replace(/^\$\s+/, '').replace(/\s\^\r?\n/g, ' '));
  if (words[0] !== 'curl' && words[0] !== 'curl.exe') throw new ToolError(t('The command must start with "curl".'));
  const req = { urls: [], method: '', headers: [], data: [], form: [], user: null, flags: new Set(), ignored: [], timeout: 0 };
  const apply = (kind, value, option) => {
    const header = (k, v) => req.headers.push([k, v]);
    if (kind === 'method') req.method = value;
    else if (kind === 'header') {
      const colon = value.indexOf(':');
      if (colon > 0 && value.slice(colon + 1).trim()) header(value.slice(0, colon).trim(), value.slice(colon + 1).trim());
      else if (value.endsWith(';')) header(value.slice(0, -1), '');
    } else if (kind === 'data' || kind === 'binary' || kind === 'raw' || kind === 'json') {
      if (value.startsWith('@') && kind !== 'raw') req.ignored.push(`${option} ${value}`);
      req.data.push(value);
      if (kind === 'json') req.flags.add('json');
    } else if (kind === 'urlencode') {
      const m = /^([^=@]*)([=@])([\s\S]*)$/.exec(value);
      if (m && m[2] === '@') req.ignored.push(`${option} ${value}`);
      req.data.push(m ? `${m[1] ? `${m[1]}=` : ''}${encodeURIComponent(m[3])}` : encodeURIComponent(value));
    } else if (kind === 'form' || kind === 'formString') {
      const eq = value.indexOf('=');
      const name = value.slice(0, Math.max(0, eq));
      const content = value.slice(eq + 1);
      req.form.push({ name, value: content, file: kind === 'form' && /^[@<]/.test(content) });
    } else if (kind === 'user') req.user = value;
    else if (kind === 'agent') header('User-Agent', value);
    else if (kind === 'referer') header('Referer', value);
    else if (kind === 'cookie') { if (value.includes('=')) header('Cookie', value); else req.ignored.push(`${option} ${value}`); }
    else if (kind === 'url') req.urls.push(value);
    else if (kind === 'bearer') header('Authorization', `Bearer ${value}`);
    else if (kind === 'range') header('Range', `bytes=${value}`);
    else if (kind === 'timeout') req.timeout = Number(value) || 0;
    else req.ignored.push(option);
  };
  let optionsDone = false;
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    const takeNext = (option) => {
      if (i + 1 >= words.length) throw new ToolError(t('{option} needs a value.', { option }));
      return words[++i];
    };
    if (optionsDone || !word.startsWith('-') || word === '-') req.urls.push(word);
    else if (word === '--') optionsDone = true;
    else if (word.startsWith('--')) {
      const [name, ...rest] = word.split('=');
      if (Object.hasOwn(CURL_VALUE, name)) apply(CURL_VALUE[name], rest.length ? rest.join('=') : takeNext(name), name);
      else if (Object.hasOwn(CURL_FLAG, name)) req.flags.add(CURL_FLAG[name]);
      else if (!['--silent', '--show-error', '--verbose', '--include', '--fail', '--globoff', '--no-buffer', '--progress-bar', '--http1.1', '--http2'].includes(name)) req.ignored.push(name);
    } else {
      for (let j = 1; j < word.length; j++) {
        const name = `-${word[j]}`;
        if (Object.hasOwn(CURL_VALUE, name)) {
          apply(CURL_VALUE[name], word.slice(j + 1) || takeNext(name), name);
          break;
        }
        if (Object.hasOwn(CURL_FLAG, name)) req.flags.add(CURL_FLAG[name]);
        else if (!'sSvifgN#'.includes(word[j])) req.ignored.push(name);
      }
    }
  }
  if (!req.urls.length) throw new ToolError(t('No URL was found in the command.'));
  let url = req.urls[0];
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
  const has = (name) => req.headers.some(([k]) => k.toLowerCase() === name);
  let body = req.data.length ? req.data.join(req.flags.has('json') ? '' : '&') : null;
  if (req.flags.has('get') && body !== null) {
    url += (url.includes('?') ? '&' : '?') + body;
    body = null;
  }
  if (req.flags.has('json')) {
    if (!has('content-type')) req.headers.push(['Content-Type', 'application/json']);
    if (!has('accept')) req.headers.push(['Accept', 'application/json']);
  } else if (body !== null && !has('content-type')) req.headers.push(['Content-Type', 'application/x-www-form-urlencoded']);
  const method = req.method || (req.flags.has('head') ? 'HEAD' : body !== null || req.form.length ? 'POST' : 'GET');
  return { ...req, url, body, method: method.toUpperCase() };
}

const js = (s) => JSON.stringify(s);
const bodyIsJson = (req) => req.headers.some(([k, v]) => k.toLowerCase() === 'content-type' && /json/i.test(v));
const notes = (req, mark) => (req.ignored.length ? `${mark} ${t('Not converted: {list}', { list: noControl(req.ignored.join(', ')) })}\n` : '');

function toFetch(req) {
  const lines = [];
  const headers = new Map();
  for (const [k, v] of req.headers) headers.set(k, headers.has(k) ? `${headers.get(k)}, ${v}` : v);
  const entries = [...headers].map(([k, v]) => `    ${js(k)}: ${js(v)},`);
  if (req.user !== null) {
    const pair = req.user.includes(':') ? req.user : `${req.user}:`;
    entries.push(`    "Authorization": "Basic " + btoa(${js(pair)}),`);
  }
  if (req.form.length) {
    lines.push('const form = new FormData();');
    for (const f of req.form) {
      lines.push(f.file ? `form.append(${js(f.name)}, fileInput.files[0]); // ${noControl(f.value)}` : `form.append(${js(f.name)}, ${js(f.value)});`);
    }
    lines.push('');
  }
  const options = [`  method: ${js(req.method)},`];
  if (entries.length) options.push(`  headers: {\n${entries.join('\n')}\n  },`);
  if (req.form.length) options.push('  body: form,');
  else if (req.body !== null) {
    let parsed;
    if (bodyIsJson(req)) { try { parsed = JSON.parse(req.body); } catch { parsed = undefined; } }
    options.push(parsed !== undefined ? `  body: JSON.stringify(${JSON.stringify(parsed, null, 2).replace(/\n/g, '\n  ')}),` : `  body: ${js(req.body)},`);
  }
  if (req.timeout > 0) options.push(`  signal: AbortSignal.timeout(${Math.round(req.timeout * 1000)}),`);
  lines.push(`const response = await fetch(${js(req.url)}, {\n${options.join('\n')}\n});`);
  lines.push('if (!response.ok) throw new Error(`HTTP ${response.status}`);', 'const data = await response.text();');
  return notes(req, '//') + lines.join('\n');
}

function toPython(req) {
  const lines = ['import requests', ''];
  const args = [js(req.method), js(req.url)];
  if (req.headers.length) {
    lines.push(`headers = {\n${[...new Map(req.headers)].map(([k, v]) => `    ${js(k)}: ${js(v)},`).join('\n')}\n}`);
    args.push('headers=headers');
  }
  if (req.form.length) {
    lines.push(`files = {\n${req.form.map((f) => `    ${js(f.name)}: ${f.file ? `open(${js(f.value.slice(1).split(';')[0])}, "rb")` : `(None, ${js(f.value)})`},`).join('\n')}\n}`);
    args.push('files=files');
  } else if (req.body !== null) {
    lines.push(`data = ${js(req.body)}.encode()`);
    args.push('data=data');
  }
  if (req.user !== null) {
    const colon = req.user.indexOf(':');
    args.push(`auth=(${js(colon < 0 ? req.user : req.user.slice(0, colon))}, ${js(colon < 0 ? '' : req.user.slice(colon + 1))})`);
  }
  if (req.flags.has('insecure')) args.push('verify=False');
  if (!req.flags.has('follow')) args.push('allow_redirects=False');
  args.push(`timeout=${req.timeout > 0 ? req.timeout : 30}`);
  lines.push('', `response = requests.request(${args.join(', ')})`, 'response.raise_for_status()', 'print(response.text)');
  return notes(req, '#') + lines.join('\n');
}

const SAMPLE_CURL = 'curl -X POST https://api.example.com/items -H "Content-Type: application/json" -d \'{"name":"pen"}\'';

const curlTools = [
  tool('curl-to-fetch', msg('cURL to fetch'), msg('Convert a curl command into JavaScript fetch() code. The command is never run.'), ['curl converter', 'javascript'],
    (s) => toFetch(parseCurl(s)), { in: SAMPLE_CURL, match: /await fetch\("https:\/\/api\.example\.com\/items"[\s\S]*"name": "pen"/ }, { eachLine: false }),
  tool('curl-to-python', msg('cURL to Python'), msg('Convert a curl command into Python requests code. The command is never run.'), ['curl converter', 'requests'],
    (s) => toPython(parseCurl(s)), { in: SAMPLE_CURL, match: /requests\.request\("POST"/ }, { eachLine: false }),
  tool('curl-to-json', msg('cURL to JSON'), msg('Break a curl command into its method, URL, headers and body.'), ['curl parser'],
    (s) => {
      const r = parseCurl(s);
      return pretty({ method: r.method, url: r.url, headers: pairsToObject(r.headers), ...(r.body !== null ? { body: r.body } : {}), ...(r.form.length ? { form: r.form } : {}), ...(r.user !== null ? { user: r.user } : {}) });
    }, { in: SAMPLE_CURL, match: /"method": "POST"/ }, { eachLine: false }),
  tool('curl-build', msg('cURL Command Builder'), msg('Build a correctly quoted curl command for the URL in the input.'), ['curl generator'],
    (s, o) => {
      const url = need(s, t('Paste a URL.'));
      const parts = ['curl'];
      if (o.follow) parts.push('-L');
      if (o.method === 'HEAD') parts.push('-I');
      else if (!(o.method === 'GET' && !o.body) && !(o.method === 'POST' && o.body)) parts.push('-X', o.method);
      parts.push(shellQuote(url));
      for (const h of lineList(o.headers)) parts.push('\\\n  -H', shellQuote(h));
      if (o.body) parts.push('\\\n  --data-raw', shellQuote(o.body));
      return parts.join(' ').replace(/ \\\n {2}/g, ' \\\n  ');
    }, { in: 'https://example.com/api', opts: { headers: 'Accept: application/json' }, out: "curl -L https://example.com/api \\\n  -H 'Accept: application/json'" }, {
      eachLine: false,
      opts: [
        { id: 'method', type: 'select', label: msg('Method'), default: 'GET', choices: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] },
        { id: 'headers', type: 'textarea', label: msg('Headers (one per line)'), default: '' },
        { id: 'body', type: 'textarea', label: msg('Body'), default: '' },
        { id: 'follow', type: 'bool', label: msg('Follow redirects'), default: true },
      ],
    }),
];

// ---- IP addresses -----------------------------------------------------------

const badIp = (s) => new ToolError(t('"{value}" is not a valid IP address.', { value: String(s).slice(0, 60) }));

function parseV4(s) {
  const parts = s.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) return null;
  return parts.reduce((n, p) => (n << 8n) | BigInt(p), 0n);
}

function parseV6(source) {
  let s = source.split('%')[0].toLowerCase();
  const dotted = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const v4 = parseV4(dotted[2]);
    if (v4 === null) return null;
    s = `${dotted[1]}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const gap = 8 - head.length - tail.length;
  if (halves.length === 2 ? gap < 1 : gap !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? gap : 0).fill('0'), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.reduce((n, g) => (n << 16n) | BigInt(`0x${g}`), 0n);
}

function parseIp(s) {
  const v4 = parseV4(s);
  if (v4 !== null) return { value: v4, bits: 32 };
  const v6 = s.includes(':') ? parseV6(s) : null;
  if (v6 !== null) return { value: v6, bits: 128 };
  throw badIp(s);
}

const v4Text = (n) => [24n, 16n, 8n, 0n].map((s) => Number((n >> s) & 255n)).join('.');
const v6Groups = (n) => Array.from({ length: 8 }, (_, i) => Number((n >> BigInt(112 - 16 * i)) & 0xffffn));
const v6Full = (n) => v6Groups(n).map((g) => g.toString(16).padStart(4, '0')).join(':');

/** RFC 5952: shorten the longest run of zero groups. */
function v6Text(n) {
  if (n >> 32n === 0xffffn) return `::ffff:${v4Text(n & 0xffffffffn)}`;
  const groups = v6Groups(n);
  let best = [0, 0];
  for (let i = 0; i < 8; i++) {
    let j = i;
    while (j < 8 && groups[j] === 0) j++;
    if (j - i > best[1] && j - i > 1) best = [i, j - i];
  }
  const hex = groups.map((g) => g.toString(16));
  if (!best[1]) return hex.join(':');
  return `${hex.slice(0, best[0]).join(':')}::${hex.slice(best[0] + best[1]).join(':')}`;
}

const ipText = (n, bits) => (bits === 32 ? v4Text(n) : v6Text(n));

function parseCidr(text) {
  const s = text.trim();
  const m = /^([^/\s]+)(?:\s*\/\s*|\s+)?([\d.]+)?$/.exec(s);
  if (!m) throw badIp(s);
  const ip = parseIp(m[1]);
  let prefix = ip.bits;
  if (m[2] !== undefined) {
    if (m[2].includes('.')) {
      const mask = ip.bits === 32 ? parseV4(m[2]) : null;
      const binary = mask === null ? '' : mask.toString(2).padStart(32, '0');
      if (!/^1*0*$/.test(binary) || !binary) throw new ToolError(t('"{value}" is not a valid subnet mask.', { value: m[2] }));
      prefix = binary.indexOf('0') < 0 ? 32 : binary.indexOf('0');
    } else {
      prefix = Number(m[2]);
      if (prefix > ip.bits) throw new ToolError(t('The prefix can be at most /{max}.', { max: ip.bits }));
    }
  }
  const host = BigInt(ip.bits - prefix);
  const first = (ip.value >> host) << host;
  const last = first + (1n << host) - 1n;
  return { ...ip, prefix, first, last };
}

const KINDS = {
  32: [['0.0.0.0/8', msg('This network')], ['10.0.0.0/8', msg('Private')], ['100.64.0.0/10', msg('Carrier-grade NAT')], ['127.0.0.0/8', msg('Loopback')], ['169.254.0.0/16', msg('Link-local')], ['172.16.0.0/12', msg('Private')], ['192.0.2.0/24', msg('Documentation')], ['192.168.0.0/16', msg('Private')], ['198.18.0.0/15', msg('Benchmarking')], ['198.51.100.0/24', msg('Documentation')], ['203.0.113.0/24', msg('Documentation')], ['224.0.0.0/4', msg('Multicast')], ['255.255.255.255/32', msg('Broadcast')], ['240.0.0.0/4', msg('Reserved')]],
  128: [['::/128', msg('Unspecified')], ['::1/128', msg('Loopback')], ['::ffff:0:0/96', msg('IPv4-mapped')], ['64:ff9b::/96', 'NAT64'], ['2001:db8::/32', msg('Documentation')], ['3fff::/20', msg('Documentation')], ['2002::/16', '6to4'], ['fc00::/7', msg('Unique local (private)')], ['fe80::/10', msg('Link-local')], ['ff00::/8', msg('Multicast')], ['2000::/3', msg('Global unicast (public)')]],
};

function kindOf(value, bits) {
  const hit = KINDS[bits].find(([cidr]) => { const c = parseCidr(cidr); return value >= c.first && value <= c.last; });
  return hit ? t(hit[1]) : bits === 32 ? t('Public') : t('Reserved');
}

const report = (rows) => rows.map(([label, value]) => `${label}: ${value}`).join('\n');

function subnetV4(s) {
  const c = parseCidr(s);
  if (c.bits !== 32) throw new ToolError(t('This tool is for IPv4. Use the IPv6 tool for this address.'));
  const total = c.last - c.first + 1n;
  const mask = (0xffffffffn >> BigInt(32 - c.prefix)) << BigInt(32 - c.prefix);
  const edges = c.prefix >= 31;
  return report([
    ['CIDR', `${v4Text(c.first)}/${c.prefix}`],
    [t('Address'), v4Text(c.value)],
    [t('Network'), v4Text(c.first)],
    [t('Broadcast'), c.prefix >= 31 ? '—' : v4Text(c.last)],
    [t('Subnet mask'), v4Text(mask)],
    [t('Wildcard mask'), v4Text(0xffffffffn ^ mask)],
    [t('First host'), v4Text(edges ? c.first : c.first + 1n)],
    [t('Last host'), v4Text(edges ? c.last : c.last - 1n)],
    [t('Total addresses'), total.toString()],
    [t('Usable hosts'), (edges ? total : total - 2n).toString()],
    [t('Type'), kindOf(c.value, 32)],
    [t('Mask in binary'), v4Text(mask).split('.').map((o) => Number(o).toString(2).padStart(8, '0')).join('.')],
    [t('Reverse DNS name'), `${v4Text(c.value).split('.').reverse().join('.')}.in-addr.arpa`],
  ]);
}

function infoV6(s) {
  const c = parseCidr(s);
  if (c.bits !== 128) throw new ToolError(t('This tool is for IPv6. Use the IPv4 tool for this address.'));
  return report([
    [t('Address'), v6Text(c.value)],
    [t('Expanded'), v6Full(c.value)],
    ['CIDR', `${v6Text(c.first)}/${c.prefix}`],
    [t('First address'), v6Text(c.first)],
    [t('Last address'), v6Text(c.last)],
    [t('Total addresses'), c.prefix >= 64 ? (1n << BigInt(128 - c.prefix)).toString() : `2^${128 - c.prefix}`],
    [t('Type'), kindOf(c.value, 128)],
    [t('Reverse DNS name'), `${v6Full(c.value).replace(/:/g, '').split('').reverse().join('.')}.ip6.arpa`],
  ]);
}

/** The shortest list of CIDR blocks that covers first..last. */
function rangeToCidrs(first, last, bits, out = []) {
  let at = first;
  while (at <= last) {
    let size = 0;
    while (size < bits && (at & ((1n << BigInt(size + 1)) - 1n)) === 0n && at + (1n << BigInt(size + 1)) - 1n <= last) size++;
    out.push(`${ipText(at, bits)}/${bits - size}`);
    at += 1n << BigInt(size);
  }
  return out;
}

const ipTools = [
  tool('ipv4-subnet', msg('IPv4 Subnet Calculator'), msg('Get the network, broadcast, mask and host range for an IPv4 CIDR block.'), ['cidr', 'netmask', 'ip calculator', 'wildcard'],
    subnetV4, { in: '192.168.10.77/26', match: /192\.168\.10\.64\/26[\s\S]*192\.168\.10\.127[\s\S]*255\.255\.255\.192[\s\S]*: 62/ }, { eachLine: false }),
  tool('ipv6-subnet', msg('IPv6 Subnet Calculator'), msg('Expand an IPv6 address or prefix and show its range and type.'), ['cidr', 'prefix', 'ip6.arpa'],
    infoV6, { in: '2001:db8:abcd:12::1/64', match: /2001:db8:abcd:12::\/64[\s\S]*2001:db8:abcd:12:ffff:ffff:ffff:ffff/ }, { eachLine: false }),
  tool('ipv6-expand', msg('IPv6 Expand'), msg('Write IPv6 addresses out in full.'), ['uncompress'],
    (s) => {
      const ip = parseIp(need(s));
      if (ip.bits !== 128) throw badIp(s);
      return v6Full(ip.value);
    }, { in: '2001:db8::1', out: '2001:0db8:0000:0000:0000:0000:0000:0001' }),
  tool('ipv6-compress', msg('IPv6 Compress'), msg('Shorten IPv6 addresses to the standard RFC 5952 form.'), ['canonical', 'normalize'],
    (s) => {
      const ip = parseIp(need(s));
      if (ip.bits !== 128) throw badIp(s);
      return v6Text(ip.value);
    }, { in: '2001:0DB8:0000:0000:0001:0000:0000:0001', out: '2001:db8::1:0:0:1' }),
  tool('ip-to-number', msg('IP to Number'), msg('Convert IPv4 or IPv6 addresses to decimal or hex integers.'), ['ip to decimal', 'ip to int', 'ip2long'],
    (s, o) => {
      const ip = parseIp(need(s));
      return o.format === 'hex' ? `0x${ip.value.toString(16).padStart(ip.bits / 4, '0')}` : ip.value.toString();
    }, { in: '192.168.1.1', out: '3232235777' }, { opts: [{ id: 'format', type: 'select', label: msg('Format'), default: 'decimal', choices: [['decimal', msg('Decimal')], ['hex', msg('Hex')]] }] }),
  tool('number-to-ip', msg('Number to IP'), msg('Convert a decimal or 0x hex integer back to an IP address.'), ['decimal to ip', 'long2ip'],
    (s, o) => {
      const v = need(s);
      if (!/^(0x[0-9a-f]{1,32}|\d{1,39})$/i.test(v)) throw new ToolError(t('Enter a whole number.'));
      const n = BigInt(v);
      const bits = o.version === 'auto' ? (n <= 0xffffffffn ? 32 : 128) : o.version === '4' ? 32 : 128;
      if (n >= 1n << BigInt(bits)) throw new ToolError(t('That number is too large for an IP address.'));
      return ipText(n, bits);
    }, { in: '3232235777', out: '192.168.1.1' }, { opts: [{ id: 'version', type: 'select', label: msg('IP version'), default: 'auto', choices: [['auto', msg('Detect')], ['4', 'IPv4'], ['6', 'IPv6']] }] }),
  tool('ip-range-to-cidr', msg('IP Range to CIDR'), msg('Convert a start and end IP address into the fewest CIDR blocks.'), ['range to subnet'],
    (s) => {
      const parts = need(s).split(/\s*(?:-|–|,|\bto\b|\s)\s*/).filter(Boolean);
      if (parts.length !== 2) throw new ToolError(t('Enter two addresses, such as 10.0.0.1 - 10.0.0.50.'));
      const [a, b] = parts.map(parseIp);
      if (a.bits !== b.bits || a.value > b.value) throw new ToolError(t('Both addresses must be the same version, lowest first.'));
      return rangeToCidrs(a.value, b.value, a.bits).join('\n');
    }, { in: '192.168.1.0 - 192.168.1.130', out: '192.168.1.0/25\n192.168.1.128/31\n192.168.1.130/32' }),
  tool('cidr-to-range', msg('CIDR to IP Range'), msg('Show the first and last address of a CIDR block.'), ['subnet to range'],
    (s) => { const c = parseCidr(need(s)); return `${ipText(c.first, c.bits)} - ${ipText(c.last, c.bits)}`; },
    { in: '10.1.0.0/22', out: '10.1.0.0 - 10.1.3.255' }),
  tool('cidr-contains', msg('IP in CIDR Checker'), msg('Check which of your IP addresses fall inside the given CIDR blocks.'), ['allowlist', 'ip range check'],
    (s, o) => {
      const blocks = o.blocks.split(/[\s,]+/).filter(Boolean).slice(0, 1000).map((b) => ({ text: b, ...parseCidr(b) }));
      if (!blocks.length) throw new ToolError(t('Enter at least one CIDR block.'));
      return lineList(s).map((line) => {
        const ip = parseIp(line);
        const hit = blocks.find((b) => b.bits === ip.bits && ip.value >= b.first && ip.value <= b.last);
        return hit ? `✓ ${line}  ${hit.text}` : `✗ ${line}`;
      }).join('\n');
    }, { in: '10.1.2.3\n8.8.8.8', opts: { blocks: '10.0.0.0/8' }, out: '✓ 10.1.2.3  10.0.0.0/8\n✗ 8.8.8.8' }, {
      eachLine: false, opts: [{ id: 'blocks', type: 'textarea', label: msg('CIDR blocks'), default: '10.0.0.0/8\n172.16.0.0/12\n192.168.0.0/16' }],
    }),
  tool('cidr-split', msg('Subnet Splitter'), msg('Split a CIDR block into equal smaller subnets.'), ['subnetting', 'vlsm'],
    (s, o) => {
      const c = parseCidr(need(s));
      if (o.prefix < c.prefix || o.prefix > c.bits) throw new ToolError(t('The new prefix must be between /{min} and /{max}.', { min: c.prefix, max: c.bits }));
      if (o.prefix - c.prefix > 12) throw new ToolError(t('That would make more than 4096 subnets.'));
      const step = 1n << BigInt(c.bits - o.prefix);
      const out = [];
      for (let at = c.first; at <= c.last; at += step) out.push(`${ipText(at, c.bits)}/${o.prefix}`);
      return out.join('\n');
    }, { in: '192.168.0.0/24', opts: { prefix: 26 }, out: '192.168.0.0/26\n192.168.0.64/26\n192.168.0.128/26\n192.168.0.192/26' }, {
      eachLine: false, opts: [{ id: 'prefix', type: 'int', label: msg('New prefix length'), default: 26, min: 0, max: 128 }],
    }),
  tool('cidr-merge', msg('CIDR Merger'), msg('Combine overlapping and adjacent IPs and CIDR blocks into the shortest list.'), ['aggregate', 'summarize routes', 'supernet'],
    (s) => {
      const items = s.split(/[\s,]+/).filter(Boolean);
      if (!items.length) throw new ToolError(t('Enter at least one CIDR block.'));
      if (items.length > 10000) throw new ToolError(t('That is too many addresses at once.'));
      const parsed = items.map(parseCidr);
      const out = [];
      for (const bits of [32, 128]) {
        const list = parsed.filter((p) => p.bits === bits).sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
        let current = null;
        for (const p of list) {
          if (current && p.first <= current.last + 1n) { if (p.last > current.last) current.last = p.last; }
          else {
            if (current) rangeToCidrs(current.first, current.last, bits, out);
            current = { first: p.first, last: p.last };
          }
        }
        if (current) rangeToCidrs(current.first, current.last, bits, out);
      }
      return out.join('\n');
    }, { in: '10.0.0.0/25\n10.0.0.128/25\n10.0.0.5', out: '10.0.0.0/24' }, { eachLine: false }),
  tool('mac-address-format', msg('MAC Address Formatter'), msg('Reformat MAC addresses and show their flags and IPv6 link-local address.'), ['eui-48', 'eui-64', 'mac converter'],
    (s, o) => {
      const raw = need(s).replace(/[\s:.-]/g, '');
      if (!/^[0-9a-f]{12}$/i.test(raw)) throw new ToolError(t('That is not a MAC address.'));
      const hex = o.upper ? raw.toUpperCase() : raw.toLowerCase();
      const pairs = hex.match(/../g);
      const styles = { colon: pairs.join(':'), hyphen: pairs.join('-'), dot: hex.match(/.{4}/g).join('.'), none: hex };
      if (o.style !== 'info') return styles[o.style];
      const first = parseInt(raw.slice(0, 2), 16);
      const eui = `${(first ^ 2).toString(16).padStart(2, '0')}${raw.slice(2, 6)}fffe${raw.slice(6)}`;
      const local = (0xfe80n << 112n) | BigInt(`0x${eui}`);
      return report([
        ...Object.values(styles).map((v) => [t('Format'), v]),
        [t('Delivery'), first & 1 ? t('Multicast') : t('Unicast')],
        [t('Administration'), first & 2 ? t('Locally administered') : t('Vendor assigned')],
        [t('IPv6 link-local'), v6Text(local)],
      ]);
    }, { in: '00-1A-2B-3C-4D-5E', out: '00:1a:2b:3c:4d:5e' }, {
      opts: [
        { id: 'style', type: 'select', label: msg('Format'), default: 'colon', choices: [['colon', '00:1a:2b:3c:4d:5e'], ['hyphen', '00-1a-2b-3c-4d-5e'], ['dot', '001a.2b3c.4d5e'], ['none', '001a2b3c4d5e'], ['info', msg('All details')]] },
        { id: 'upper', type: 'bool', label: msg('Uppercase'), default: false },
      ],
    }),
];

// ---- chmod ------------------------------------------------------------------

function parseMode(text) {
  const s = text.trim().replace(/^chmod\s+/, '');
  if (/^[0-7]{3,4}$/.test(s)) return parseInt(s, 8);
  const m = /^[-dlbcps]?([r-][w-][xsS-])([r-][w-][xsS-])([r-][w-][xtT-])[.+@]?$/.exec(s);
  if (m) {
    let mode = 0;
    for (let i = 0; i < 3; i++) {
      const [r, w, x] = m[i + 1];
      mode = (mode << 3) | (r === 'r' ? 4 : 0) | (w === 'w' ? 2 : 0) | (/[xst]/.test(x) ? 1 : 0);
      if (/[sStT]/.test(x)) mode |= [0o4000, 0o2000, 0o1000][i];
    }
    return mode;
  }
  throw new ToolError(t('Enter a mode such as 755 or rwxr-xr-x.'));
}

function symbolic(mode) {
  return [6, 3, 0].map((shift, i) => {
    const bits = mode >> shift;
    const special = mode & [0o4000, 0o2000, 0o1000][i];
    const x = bits & 1;
    const letter = i === 2 ? 't' : 's';
    return `${bits & 4 ? 'r' : '-'}${bits & 2 ? 'w' : '-'}${special ? (x ? letter : letter.toUpperCase()) : x ? 'x' : '-'}`;
  }).join('');
}

function modeReport(mode) {
  const octal = mode.toString(8).padStart(mode > 0o777 ? 4 : 3, '0');
  const classes = [[t('Owner'), 6], [t('Group'), 3], [t('Others'), 0]];
  const clause = [['u', 6], ['g', 3], ['o', 0]].map(([who, shift], i) => {
    const bits = mode >> shift;
    return `${who}=${bits & 4 ? 'r' : ''}${bits & 2 ? 'w' : ''}${bits & 1 ? 'x' : ''}${mode & [0o4000, 0o2000, 0o1000][i] ? (i === 2 ? 't' : 's') : ''}`;
  }).join(',');
  const lines = [`${t('Octal')}: ${octal}`, `${t('Symbolic')}: ${symbolic(mode)}`, `chmod ${octal} file`, `chmod ${clause} file`, ''];
  for (const [label, shift] of classes) {
    const bits = mode >> shift;
    const can = [bits & 4 && t('read'), bits & 2 && t('write'), bits & 1 && t('execute')].filter(Boolean);
    lines.push(`${label}: ${can.join(', ') || t('no access')}`);
  }
  if (mode & 0o4000) lines.push(t('setuid: runs as the file’s owner.'));
  if (mode & 0o2000) lines.push(t('setgid: runs as the file’s group.'));
  if (mode & 0o1000) lines.push(t('Sticky bit: only owners can delete files.'));
  if (mode & 0o002) lines.push(`⚠ ${t('Anyone can write to this.')}`);
  return lines.join('\n');
}

// ---- .env -------------------------------------------------------------------

export function parseEnv(text) {
  const out = [];
  const re = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*=[ \t]*(?:"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|`([^`]*)`|([^\r\n]*))[ \t]*(?:#[^\r\n]*)?\r?$/gm;
  for (const m of text.matchAll(re)) {
    const [, key, double, single, back, bare] = m;
    let value;
    if (double !== undefined) value = double.replace(/\\([nrt"\\$])/g, (x, c) => ({ n: '\n', r: '\r', t: '\t' }[c] || c));
    else value = single ?? back ?? bare.replace(/(^|\s+)#.*$/, '').trim();
    out.push([key, value]);
  }
  return out;
}

const envTools = [
  tool('chmod-calculator', msg('chmod Calculator'), msg('Convert Unix file permissions between octal and symbolic form.'), ['permissions', '755', 'rwx', 'unix'],
    (s) => modeReport(parseMode(s)), { in: '755', match: /rwxr-xr-x[\s\S]*chmod u=rwx,g=rx,o=rx file/ }, { eachLine: false }),
  tool('umask-calculator', msg('umask Calculator'), msg('See the default file and folder permissions that a umask produces.'), ['permissions', 'unix'],
    (s) => {
      const v = need(s);
      if (!/^[0-7]{3,4}$/.test(v)) throw new ToolError(t('Enter a umask such as 022.'));
      const mask = parseInt(v, 8) & 0o777;
      const show = (m) => `${m.toString(8).padStart(3, '0')} (${symbolic(m)})`;
      return `${t('New files')}: ${show(0o666 & ~mask)}\n${t('New folders')}: ${show(0o777 & ~mask)}`;
    }, { in: '022', match: /644 \(rw-r--r--\)[\s\S]*755 \(rwxr-xr-x\)/ }, { eachLine: false }),
  tool('env-to-json', msg('.env to JSON'), msg('Convert a .env file to JSON, handling quotes, comments and export.'), ['dotenv', 'environment variables'],
    (s) => {
      const pairs = parseEnv(s);
      if (!pairs.length) throw new ToolError(t('No KEY=value lines were found.'));
      const out = Object.create(null);
      for (const [k, v] of pairs) out[k] = v;
      return pretty(out);
    }, { in: '# comment\nexport A=1\nB="two words" # note\nC=\'#x\'', out: pretty({ A: '1', B: 'two words', C: '#x' }) }, { eachLine: false }),
  tool('json-to-env', msg('JSON to .env'), msg('Convert a JSON object into .env lines, flattening nested keys.'), ['dotenv', 'environment variables'],
    (s, o) => {
      const lines = [];
      const add = (key, value, depth) => {
        if (depth > 20) throw new ToolError(t('The JSON is nested too deeply.'));
        if (value && typeof value === 'object') {
          for (const [k, v] of Object.entries(value)) add(key ? `${key}_${k}` : k, v, depth + 1);
          return;
        }
        let name = key.replace(/[^A-Za-z0-9_]/g, '_');
        if (/^\d/.test(name)) name = `_${name}`;
        if (o.upper) name = name.toUpperCase();
        let v = value == null ? '' : String(value);
        if (!/^[\w.,:/@+-]*$/.test(v)) {
          v = !v.includes("'") && !/[\r\n]/.test(v) ? `'${v}'` : `"${v.replace(/[\\"$]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
        }
        lines.push(`${o.exportPrefix ? 'export ' : ''}${name}=${v}`);
      };
      add('', jsonObject(s), 0);
      return lines.join('\n');
    }, { in: '{"db":{"host":"localhost"},"greeting":"hi there"}', out: "DB_HOST=localhost\nGREETING='hi there'" }, {
      eachLine: false,
      opts: [{ id: 'upper', type: 'bool', label: msg('Uppercase names'), default: true }, { id: 'exportPrefix', type: 'bool', label: msg('Prefix with export'), default: false }],
    }),
  tool('env-example', msg('.env.example Maker'), msg('Blank out every value in a .env file so it is safe to share.'), ['dotenv', 'redact secrets'],
    (s) => {
      let quote = '';
      return s.split('\n').flatMap((line) => {
        // Skip the continuation lines of a multi-line quoted value, which may hold secrets.
        if (quote) { if (line.includes(quote)) quote = ''; return []; }
        const m = /^(\s*(?:export\s+)?[A-Za-z_][\w.-]*\s*=)\s*(.*)$/.exec(line);
        if (m) {
          const q = /^["'`]/.exec(m[2])?.[0];
          if (q && !m[2].slice(1).includes(q)) quote = q;
          return [m[1]];
        }
        if (!line.trim()) return [''];
        return /^\s*#(?!.*=)/.test(line) ? [line] : [];
      }).join('\n');
    }, { in: '# Keys\nAPI_KEY="abc123"\nDEBUG=true', out: '# Keys\nAPI_KEY=\nDEBUG=' }, { eachLine: false }),
];

// ---- server configuration ---------------------------------------------------

/** Lines of "from to"; characters that could end a directive are refused. */
function redirectPairs(text) {
  return lineList(text).filter((l) => !l.startsWith('#')).map((line) => {
    const parts = line.split(/[\s,]+/).filter(Boolean);
    if (parts.length !== 2 || parts.some((p) => /[;{}"'\\<>\x00-\x1f]/.test(p))) throw new ToolError(t('Each line needs an old path and a new address: {line}', { line: line.slice(0, 80) }));
    let [from, to] = parts;
    if (/^https?:\/\//i.test(from)) { const u = toUrl(from); from = u.pathname + u.search; }
    if (!from.startsWith('/')) from = `/${from}`;
    return [from, to];
  });
}

const regexPath = (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const codeOpt = { id: 'code', type: 'select', label: L.status, default: '301', choices: [['301', msg('301 permanent')], ['302', msg('302 temporary')], ['307', msg('307 temporary, same method')], ['308', msg('308 permanent, same method')]] };
const SAMPLE_REDIRECTS = '/old-page /new-page\n/blog/hello https://example.com/posts/hello';
const hostName = (s) => {
  const h = s.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^[a-z0-9.-]{1,253}$/.test(h)) throw new ToolError(t('Enter a valid domain name.'));
  return h;
};

const gen = (id, name, desc, tags, opts, run, example) => ({ id, name, desc, cat: 'web', tags, in: 'none', opts, run: (_, o) => run(o), example });

const configTools = [
  tool('htaccess-redirects', msg('.htaccess Redirect Generator'), msg('Turn a list of old and new URLs into Apache .htaccess redirect rules.'), ['apache', '301', 'mod_rewrite'],
    (s, o) => {
      const rules = redirectPairs(need(s)).map(([from, to]) => {
        const [path, query] = from.split('?');
        const rule = `RewriteRule ^${regexPath(path.slice(1))}$ ${to}${query !== undefined && !to.includes('?') ? '?' : ''} [R=${o.code},L${query !== undefined ? '' : ',QSA'}]`;
        return query !== undefined ? `RewriteCond %{QUERY_STRING} ^${regexPath(query)}$\n${rule}` : rule;
      });
      return `RewriteEngine On\n\n${rules.join('\n')}`;
    }, { in: SAMPLE_REDIRECTS, match: /RewriteRule \^old-page\$ \/new-page \[R=301,L,QSA\]/ }, { eachLine: false, opts: [codeOpt] }),
  tool('nginx-redirects', msg('Nginx Redirect Generator'), msg('Turn a list of old and new URLs into Nginx location redirects.'), ['nginx', '301', 'rewrite'],
    (s, o) => redirectPairs(need(s)).map(([from, to]) => {
      const [path, query] = from.split('?');
      return query === undefined
        ? `location = ${path} {\n    return ${o.code} ${to};\n}`
        : `if ($request_uri = ${from}) {\n    return ${o.code} ${to};\n}`;
    }).join('\n\n'), { in: SAMPLE_REDIRECTS, match: /location = \/old-page \{\n {4}return 301 \/new-page;/ }, { eachLine: false, opts: [codeOpt] }),
  tool('redirects-file', msg('_redirects File Generator'), msg('Make a _redirects file for static hosts from a list of old and new URLs.'), ['static hosting', '301'],
    (s, o) => redirectPairs(need(s)).map(([from, to]) => `${from}  ${to}  ${o.code}`).join('\n'),
    { in: '/a /b', out: '/a  /b  301' }, { eachLine: false, opts: [codeOpt] }),
  gen('htaccess-generator', msg('.htaccess Generator'), msg('Common Apache rules: force HTTPS, choose www, caching, compression and error pages.'), ['apache', 'force https'], [
    { id: 'https', type: 'bool', label: msg('Force HTTPS'), default: true },
    { id: 'www', type: 'select', label: msg('www prefix'), default: 'keep', choices: [['keep', msg('Leave as is')], ['add', msg('Redirect to www')], ['remove', msg('Redirect to the bare domain')]] },
    { id: 'listing', type: 'bool', label: msg('Disable folder listings'), default: true },
    { id: 'compress', type: 'bool', label: msg('Compress text files'), default: true },
    { id: 'cache', type: 'bool', label: msg('Cache static files'), default: true },
    { id: 'dotfiles', type: 'bool', label: msg('Block hidden files'), default: true },
    { id: 'headers', type: 'bool', label: msg('Add basic security headers'), default: true },
    { id: 'spa', type: 'bool', label: msg('Single-page app fallback'), default: false },
    { id: 'notFound', type: 'text', label: msg('404 page path'), default: '/404.html' },
  ], (o) => {
    const out = [];
    if (o.listing) out.push('Options -Indexes');
    if (o.notFound && /^\/[\w./-]*$/.test(o.notFound)) out.push(`ErrorDocument 404 ${o.notFound}`);
    const rewrite = [];
    if (o.https) rewrite.push('RewriteCond %{HTTPS} off\nRewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [R=301,L]');
    if (o.www === 'add') rewrite.push('RewriteCond %{HTTP_HOST} !^www\\. [NC]\nRewriteRule ^ https://www.%{HTTP_HOST}%{REQUEST_URI} [R=301,L]');
    if (o.www === 'remove') rewrite.push('RewriteCond %{HTTP_HOST} ^www\\.(.+)$ [NC]\nRewriteRule ^ https://%1%{REQUEST_URI} [R=301,L]');
    if (o.dotfiles) rewrite.push('RewriteRule (^|/)\\.(?!well-known/) - [F]');
    if (o.spa) rewrite.push('RewriteCond %{REQUEST_FILENAME} !-f\nRewriteCond %{REQUEST_FILENAME} !-d\nRewriteRule ^ /index.html [L]');
    if (rewrite.length) out.push(`RewriteEngine On\n\n${rewrite.join('\n\n')}`);
    if (o.compress) out.push('<IfModule mod_deflate.c>\n  AddOutputFilterByType DEFLATE text/html text/plain text/css text/javascript application/javascript application/json image/svg+xml application/xml\n</IfModule>');
    if (o.cache) out.push('<IfModule mod_expires.c>\n  ExpiresActive On\n  ExpiresByType text/html "access plus 0 seconds"\n  ExpiresByType text/css "access plus 1 year"\n  ExpiresByType text/javascript "access plus 1 year"\n  ExpiresByType image/png "access plus 1 month"\n  ExpiresByType image/jpeg "access plus 1 month"\n  ExpiresByType image/webp "access plus 1 month"\n  ExpiresByType image/svg+xml "access plus 1 month"\n  ExpiresByType font/woff2 "access plus 1 year"\n</IfModule>');
    if (o.headers) out.push('<IfModule mod_headers.c>\n  Header always set X-Content-Type-Options "nosniff"\n  Header always set Referrer-Policy "strict-origin-when-cross-origin"\n  Header always set X-Frame-Options "SAMEORIGIN"\n</IfModule>');
    return `${out.join('\n\n')}\n`;
  }, { match: /Options -Indexes[\s\S]*RewriteCond %\{HTTPS\} off/ }),
  gen('nginx-config-generator', msg('Nginx Config Generator'), msg('Make an Nginx server block for a static site or reverse proxy with HTTPS.'), ['server block', 'reverse proxy', 'vhost'], [
    { id: 'domain', type: 'text', label: L.domain, default: 'example.com' },
    { id: 'mode', type: 'select', label: msg('Type'), default: 'static', choices: [['static', msg('Static site')], ['spa', msg('Single-page app')], ['proxy', msg('Reverse proxy')]] },
    { id: 'root', type: 'text', label: msg('Web root folder'), default: '/var/www/html' },
    { id: 'upstream', type: 'text', label: msg('Upstream address'), default: 'http://127.0.0.1:3000' },
    { id: 'tls', type: 'bool', label: msg('HTTPS with redirect'), default: true },
  ], (o) => {
    const domain = hostName(o.domain);
    const clean = (v) => {
      if (/[\s;{}"'$\\]/.test(v)) throw new ToolError(t('Paths and addresses cannot contain spaces, quotes, braces or semicolons.'));
      return v;
    };
    const location = o.mode === 'proxy'
      ? `    location / {\n        proxy_pass ${clean(o.upstream)};\n        proxy_http_version 1.1;\n        proxy_set_header Host $host;\n        proxy_set_header X-Real-IP $remote_addr;\n        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n        proxy_set_header X-Forwarded-Proto $scheme;\n        proxy_set_header Upgrade $http_upgrade;\n        proxy_set_header Connection $connection_upgrade;\n    }`
      : `    root ${clean(o.root)};\n    index index.html;\n\n    location / {\n        try_files $uri $uri/ ${o.mode === 'spa' ? '/index.html' : '=404'};\n    }`;
    const map = o.mode === 'proxy' ? 'map $http_upgrade $connection_upgrade {\n    default upgrade;\n    \'\'      close;\n}\n\n' : '';
    const listen = o.tls
      ? `server {\n    listen 80;\n    listen [::]:80;\n    server_name ${domain};\n    return 301 https://$host$request_uri;\n}\n\nserver {\n    listen 443 ssl;\n    listen [::]:443 ssl;\n    http2 on;\n    server_name ${domain};\n\n    ssl_certificate     /etc/ssl/certs/${domain}.crt;\n    ssl_certificate_key /etc/ssl/private/${domain}.key;\n    ssl_protocols TLSv1.2 TLSv1.3;\n`
      : `server {\n    listen 80;\n    listen [::]:80;\n    server_name ${domain};\n`;
    return `${map}${listen}\n    add_header X-Content-Type-Options "nosniff" always;\n    add_header Referrer-Policy "strict-origin-when-cross-origin" always;\n\n${location}\n}\n`;
  }, { match: /server_name example\.com;[\s\S]*try_files/ }),
  gen('robots-txt-generator', msg('robots.txt Generator'), msg('Write a robots.txt with allow and block rules, AI crawler opt-outs and a sitemap.'), ['robots', 'crawler', 'seo'], [
    { id: 'policy', type: 'select', label: msg('Default policy'), default: 'allow', choices: [['allow', msg('Allow all crawlers')], ['block', msg('Block all crawlers')]] },
    { id: 'disallow', type: 'textarea', label: msg('Blocked paths (one per line)'), default: '/admin/' },
    { id: 'allow', type: 'textarea', label: msg('Allowed paths (one per line)'), default: '' },
    { id: 'ai', type: 'bool', label: msg('Block common AI training crawlers'), default: false },
    { id: 'sitemap', type: 'text', label: msg('Sitemap URL'), default: 'https://example.com/sitemap.xml' },
  ], (o) => {
    const paths = (text) => lineList(text).map(noControl);
    const lines = ['User-agent: *'];
    if (o.policy === 'block') lines.push('Disallow: /');
    else {
      const blocked = paths(o.disallow);
      lines.push(...(blocked.length ? blocked.map((p) => `Disallow: ${p}`) : ['Disallow:']));
    }
    lines.push(...paths(o.allow).map((p) => `Allow: ${p}`));
    if (o.ai) lines.push('', ...['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended', 'Applebot-Extended', 'meta-externalagent', 'Bytespider', 'PerplexityBot', 'Amazonbot'].map((b) => `User-agent: ${b}`), 'Disallow: /');
    if (o.sitemap.trim()) lines.push('', `Sitemap: ${noControl(o.sitemap)}`);
    return `${lines.join('\n')}\n`;
  }, { match: /^User-agent: \*\nDisallow: \/admin\/\n\nSitemap: / }),
  gen('csp-builder', msg('Content Security Policy Builder'), msg('Build a Content-Security-Policy header from simple choices.'), ['csp', 'security headers', 'xss'], [
    { id: 'default', type: 'text', label: 'default-src', default: "'self'" },
    { id: 'script', type: 'text', label: 'script-src', default: '' },
    { id: 'style', type: 'text', label: 'style-src', default: '' },
    { id: 'img', type: 'text', label: 'img-src', default: "'self' data:" },
    { id: 'connect', type: 'text', label: 'connect-src', default: '' },
    { id: 'font', type: 'text', label: 'font-src', default: '' },
    { id: 'frame', type: 'text', label: 'frame-src', default: '' },
    { id: 'ancestors', type: 'text', label: 'frame-ancestors', default: "'none'" },
    { id: 'strict', type: 'bool', label: msg('Add object-src, base-uri and form-action limits'), default: true },
    { id: 'upgrade', type: 'bool', label: msg('Upgrade insecure requests'), default: true },
    { id: 'reportOnly', type: 'bool', label: msg('Report only (do not block)'), default: false },
    { id: 'output', type: 'select', label: msg('Output format'), default: 'header', choices: [['header', msg('HTTP header')], ['meta', msg('HTML meta tag')], ['nginx', 'Nginx'], ['apache', 'Apache']] },
  ], (o) => {
    const clean = (v) => noControl(v).replace(/[;,"<>]/g, '');
    const fields = [['default-src', o.default], ['script-src', o.script], ['style-src', o.style], ['img-src', o.img], ['connect-src', o.connect], ['font-src', o.font], ['frame-src', o.frame], ['frame-ancestors', o.ancestors]];
    const directives = fields.filter(([k, v]) => clean(v) && !(k === 'frame-ancestors' && o.output === 'meta')).map(([k, v]) => `${k} ${clean(v)}`);
    if (o.strict) directives.push("object-src 'none'", "base-uri 'self'", "form-action 'self'");
    if (o.upgrade) directives.push('upgrade-insecure-requests');
    const policy = directives.join('; ');
    const name = o.reportOnly ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
    if (o.output === 'meta') return `<meta http-equiv="Content-Security-Policy" content="${policy}">`;
    if (o.output === 'nginx') return `add_header ${name} "${policy}" always;`;
    if (o.output === 'apache') return `Header always set ${name} "${policy}"`;
    return `${name}: ${policy}`;
  }, { opts: { upgrade: false, strict: false }, out: "Content-Security-Policy: default-src 'self'; img-src 'self' data:; frame-ancestors 'none'" }),
  tool('csp-analyze', msg('CSP Analyzer'), msg('Split a Content-Security-Policy into directives and point out weak settings.'), ['content security policy', 'evaluator'],
    (s) => {
      const policy = need(s, t('Paste a Content-Security-Policy.')).replace(/^content-security-policy(-report-only)?:\s*/i, '');
      const map = new Map();
      for (const part of policy.split(';')) {
        const [name, ...values] = part.trim().split(/\s+/);
        if (name && !map.has(name.toLowerCase())) map.set(name.toLowerCase(), values);
      }
      const lines = [...map].map(([k, v]) => `${k}\n${v.map((x) => `  ${x}`).join('\n')}`.trimEnd());
      const warn = [];
      const scripts = map.get('script-src') || map.get('default-src');
      if (!scripts) warn.push(t('Scripts are not restricted at all.'));
      else {
        const nonce = scripts.some((v) => /^'(nonce|sha(256|384|512))-/.test(v));
        if (scripts.includes("'unsafe-inline'") && !nonce) warn.push(t('Inline scripts are allowed (unsafe-inline).'));
        if (scripts.includes("'unsafe-eval'")) warn.push(t('eval is allowed (unsafe-eval).'));
        if (scripts.some((v) => ['*', 'http:', 'https:', 'data:'].includes(v)) && !scripts.includes("'strict-dynamic'")) warn.push(t('Scripts can load from very broad sources.'));
      }
      if (!map.has('object-src') && map.get('default-src')?.join(' ') !== "'none'") warn.push(t('Set object-src to none.'));
      if (!map.has('base-uri')) warn.push(t('Set base-uri to stop base tag hijacking.'));
      if (!map.has('frame-ancestors')) warn.push(t('Set frame-ancestors to control framing.'));
      return `${lines.join('\n')}${warn.length ? `\n\n${warn.map((w) => `⚠ ${w}`).join('\n')}` : ''}`;
    }, { in: "default-src 'self'; script-src 'self' 'unsafe-inline'", match: /script-src\n {2}'self'[\s\S]*⚠/ }, { eachLine: false }),
  gen('cors-headers-generator', msg('CORS Headers Generator'), msg('Make Access-Control headers for your API.'), ['cross-origin', 'access-control-allow-origin'], [
    { id: 'origin', type: 'text', label: msg('Allowed origin'), default: 'https://example.com' },
    { id: 'methods', type: 'text', label: msg('Allowed methods'), default: 'GET, POST, OPTIONS' },
    { id: 'headers', type: 'text', label: msg('Allowed headers'), default: 'Content-Type, Authorization' },
    { id: 'credentials', type: 'bool', label: msg('Allow credentials'), default: false },
    { id: 'maxAge', type: 'int', label: msg('Preflight cache (seconds)'), default: 600, min: 0, max: 86400 },
  ], (o) => {
    const origin = noControl(o.origin) || '*';
    if (o.credentials && origin === '*') throw new ToolError(t('Credentials cannot be used with the origin *.'));
    return [
      `Access-Control-Allow-Origin: ${origin}`,
      `Access-Control-Allow-Methods: ${noControl(o.methods)}`,
      `Access-Control-Allow-Headers: ${noControl(o.headers)}`,
      o.credentials && 'Access-Control-Allow-Credentials: true',
      o.maxAge && `Access-Control-Max-Age: ${o.maxAge}`,
      origin !== '*' && 'Vary: Origin',
    ].filter(Boolean).join('\n');
  }, { match: /Allow-Origin: https:\/\/example\.com[\s\S]*Vary: Origin/ }),
  gen('cache-control-builder', msg('Cache-Control Builder'), msg('Build the right Cache-Control header for your content.'), ['caching', 'max-age', 'http headers'], [
    { id: 'preset', type: 'select', label: msg('Content'), default: 'asset', choices: [['asset', msg('Versioned asset (cache for a year)')], ['html', msg('HTML page (always revalidate)')], ['private', msg('Private data (never store)')], ['custom', msg('Custom')]] },
    { id: 'maxAge', type: 'int', label: msg('max-age (seconds)'), default: 3600, min: 0, max: 31536000 },
    { id: 'shared', type: 'int', label: msg('s-maxage (seconds, 0 = off)'), default: 0, min: 0, max: 31536000 },
    { id: 'stale', type: 'int', label: msg('stale-while-revalidate (seconds, 0 = off)'), default: 0, min: 0, max: 31536000 },
  ], (o) => {
    if (o.preset === 'asset') return 'Cache-Control: public, max-age=31536000, immutable';
    if (o.preset === 'html') return 'Cache-Control: no-cache';
    if (o.preset === 'private') return 'Cache-Control: no-store';
    return `Cache-Control: ${['public', `max-age=${o.maxAge}`, o.shared && `s-maxage=${o.shared}`, o.stale && `stale-while-revalidate=${o.stale}`].filter(Boolean).join(', ')}`;
  }, { out: 'Cache-Control: public, max-age=31536000, immutable' }),
  gen('security-txt-generator', msg('security.txt Generator'), msg('Make a security.txt file (RFC 9116) so researchers can report problems.'), ['rfc 9116', 'vulnerability disclosure'], [
    { id: 'contact', type: 'text', label: msg('Contact email or URL'), default: 'security@example.com' },
    { id: 'days', type: 'int', label: msg('Valid for (days)'), default: 365, min: 1, max: 730 },
    { id: 'languages', type: 'text', label: msg('Preferred languages'), default: 'en' },
    { id: 'policy', type: 'text', label: msg('Policy URL'), default: '' },
    { id: 'canonical', type: 'text', label: msg('Canonical URL'), default: 'https://example.com/.well-known/security.txt' },
  ], (o) => {
    const contact = noControl(o.contact);
    const expires = new Date(Date.now() + o.days * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
    return `${[
      `Contact: ${/^[^:]+@/.test(contact) ? 'mailto:' : ''}${contact}`,
      `Expires: ${expires}`,
      o.languages && `Preferred-Languages: ${noControl(o.languages)}`,
      o.policy && `Policy: ${noControl(o.policy)}`,
      o.canonical && `Canonical: ${noControl(o.canonical)}`,
    ].filter(Boolean).join('\n')}\n`;
  }, { match: /^Contact: mailto:security@example\.com\nExpires: \d{4}-/ }),
];

export default [...urlTools, ...referenceTools, ...headerTools, ...curlTools, ...ipTools, ...envTools, ...configTools];
