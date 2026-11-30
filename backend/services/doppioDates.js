// Every date the user sees is day month year (CLAUDE.md, user's order of
// 30/11/2026), doppio-web's own interface included. That interface is CCP-EM's
// installed software, so nothing there is edited: the proxy changes what it
// sends to the browser. Checked against Doppio 1.6.0b1; nothing on disk changes.
//
// 1. The page: a script ahead of doppio-web's own makes the browser's three
//    locale date methods answer day month year (used by its Mol* and Moorhen
//    viewers and its data grid).
// 2. project-info: "created" and "modified" arrive from Pipeliner as year-first
//    text and the interface prints it as it comes.
// 3. Moorhen's backup names build their own unpadded time after the date.

// Runs in the browser (sent as its own source text), so it must stay
// self-contained. Only dates are affected; numbers keep their own toLocaleString.
function installDayMonthYear(DateType) {
  const two = number => String(number).padStart(2, '0');
  const day = date => `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
  const clock = date => `${two(date.getHours())}:${two(date.getMinutes())}`;
  const define = (name, format) => {
    Object.defineProperty(DateType.prototype, name, {
      configurable: true,
      writable: true,
      value(locales, options) {
        return Number.isNaN(this.getTime()) ? 'Invalid Date' : format(this, options);
      }
    });
  };
  define('toLocaleDateString', date => day(date));
  define('toLocaleString', date => `${day(date)} ${clock(date)}`);
  // Asked for a time, but some callers add the day, month or year to it.
  define('toLocaleTimeString', (date, options) => (
    options && (options.year || options.month || options.day) ? `${day(date)} ${clock(date)}` : clock(date)
  ));
}

const PAGE_SCRIPT = `<script>(${installDayMonthYear})(Date);</script>`;

function rewriteHtml(html) {
  return html.replace(/<head(\s[^>]*)?>/i, head => `${head}${PAGE_SCRIPT}`);
}

const YEAR_FIRST = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}).*)?$/;

// Pipeliner's "YYYY-MM-DD HH:MM:SS.mmm", kept in the time zone it was written in.
function dayMonthYearText(value) {
  const parts = typeof value === 'string' && YEAR_FIRST.exec(value);
  if (!parts) return value;
  const [, year, month, date, hours, minutes] = parts;
  return `${date}/${month}/${year}${hours ? ` ${hours}:${minutes}` : ''}`;
}

function rewriteProjectInfo(text) {
  let info;
  try {
    info = JSON.parse(text);
  } catch (err) {
    return text;
  }
  if (!info || typeof info !== 'object') return text;
  ['created', 'modified'].forEach(key => {
    if (key in info) info[key] = dayMonthYearText(info[key]);
  });
  return JSON.stringify(info);
}

// `locale date + " " + getHours() ":" getMinutes() ":" getSeconds()`, whatever
// the minifier called the date. In a version where it differs, nothing is
// replaced and the date part is still day month year through the page script.
const BACKUP_LABEL_TIME = /""\.concat\(([\w$]+)\.toLocaleDateString\(Intl\.NumberFormat\(\)\.resolvedOptions\(\)\.locale,\{[^{}]*\}\)," "\)\.concat\(\1\.getHours\(\),":"\)\.concat\(\1\.getMinutes\(\),":"\)\.concat\(\1\.getSeconds\(\)\)/g;

function rewriteScript(text) {
  return text.replace(BACKUP_LABEL_TIME, (match, date) => `${date}.toLocaleString()`);
}

// pathInSession is the request path after ".../sessions/:id/proxy/". Returns how
// to rewrite the reply, or null to stream it through untouched.
function rewriteFor(method, pathInSession) {
  if (/^project-info\/?$/.test(pathInSession) && (method === 'GET' || method === 'PATCH')) {
    return { type: /^application\/json/i, apply: rewriteProjectInfo };
  }
  if (method !== 'GET') return null;
  if (/^ui(\/|\/index\.html)?$/.test(pathInSession)) return { type: /^text\/html/i, apply: rewriteHtml };
  if (/^ui\/static\/js\/main\.[\w-]+\.js$/.test(pathInSession)) return { type: /javascript/i, apply: rewriteScript };
  return null;
}

// A rewritten reply carries its own ETag, so a browser's copy from before the
// rewrite is never revalidated as current. Raise the number if a rewrite changes.
const ETAG_MARK = '-dmy1';
const markEtag = etag => etag.replace(/("?)$/, `${ETAG_MARK}$1`);

function prepareRequest(headers) {
  const known = headers['if-none-match'];
  delete headers['if-none-match'];
  if (known && known.includes(ETAG_MARK)) headers['if-none-match'] = known.split(ETAG_MARK).join('');
  delete headers['if-modified-since'];
  delete headers.range;
  delete headers['if-range'];
  delete headers['accept-encoding']; // a compressed body cannot be rewritten
}

// Sends doppio-web's reply on to the browser, rewritten when it is the expected
// kind of body. Headers already set on res (the ticket cookie) stay.
function sendRewritten(proxyRes, res, rewrite) {
  const chunks = [];
  proxyRes.on('data', chunk => chunks.push(chunk));
  proxyRes.on('error', () => res.destroy());
  proxyRes.on('end', () => {
    let body = Buffer.concat(chunks);
    const headers = { ...proxyRes.headers };
    const status = proxyRes.statusCode;
    const applies = status === 200 && !headers['content-encoding'] && rewrite.type.test(headers['content-type'] || '');
    if (applies) body = Buffer.from(rewrite.apply(body.toString('utf8')), 'utf8');
    if (applies || status === 304) {
      if (headers.etag) headers.etag = markEtag(headers.etag);
      delete headers['last-modified'];
      delete headers['accept-ranges'];
      headers['cache-control'] = 'no-cache';
    }
    delete headers['transfer-encoding'];
    delete headers.connection;
    delete headers['content-length'];
    if (status !== 304 && status !== 204) headers['content-length'] = String(body.length);
    res.statusCode = status;
    Object.entries(headers).forEach(([name, value]) => res.setHeader(name, value));
    res.end(status === 304 || status === 204 ? undefined : body);
  });
}

module.exports = {
  installDayMonthYear,
  rewriteHtml,
  rewriteProjectInfo,
  rewriteScript,
  rewriteFor,
  prepareRequest,
  sendRewritten
};
