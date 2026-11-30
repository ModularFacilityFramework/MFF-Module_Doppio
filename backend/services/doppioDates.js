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
// 4. Log and result text on screen: Pipeliner and the programs it runs write
//    year-first or month-first dates into it. File downloads are left as they
//    are on disk.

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

// Dates inside running text. Every replacement keeps the text's length: the
// interface asks for new log lines by the length of what it already has.
// A date that is part of a path or a longer name is left alone, so links work.
const ISO_IN_TEXT = /(?<![\w/.\\-])((?:19|20)\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![\d/\\_-]|\.\w)/g;
// "Mon Nov 30 16:29:26 2026" (C's ctime), with a time zone as `date` prints it.
const MONTH_FIRST_IN_TEXT = /\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) ([ \d]\d) (\d{2}:\d{2}:\d{2})( [A-Z]{2,5})? ((?:19|20)\d{2})\b/g;

function datesInText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(ISO_IN_TEXT, (match, year, month, date) => `${date}/${month}/${year}`)
    .replace(MONTH_FIRST_IN_TEXT, (match, weekday, month, date, time, zone, year) => (
      `${weekday} ${date.replace(' ', '0')} ${month} ${year} ${time}${zone || ''}`
    ));
}

// Applies change() to the parsed reply; a reply that is not JSON stays as it is.
const rewriteJson = change => text => {
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return text;
  }
  return JSON.stringify(change(data));
};

const everyString = value => {
  if (Array.isArray(value)) return value.map(everyString);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, everyString(item)]));
  return datesInText(value);
};

// { stdout, stderr }; the file names beside them are not text to be read.
const rewriteLogs = rewriteJson(data => {
  if (!data || typeof data !== 'object') return data;
  ['stdout', 'stderr'].forEach(key => {
    if (key in data) data[key] = datesInText(data[key]);
  });
  return data;
});

// The clean-up log comes back as one JSON string.
const rewriteCleanupLog = rewriteJson(data => datesInText(data));

// Result displays: only what is printed (text results and table cells); every
// other field names files or drives a viewer.
const PRINTED_KEYS = ['displayData', 'body'];
const printedStrings = value => {
  if (Array.isArray(value)) return value.map(printedStrings);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key, PRINTED_KEYS.includes(key) ? everyString(item) : printedStrings(item)
  ]));
};
const rewriteResults = rewriteJson(printedStrings);

const LOG_ROUTES = { logs: rewriteLogs, 'get-package-logs': rewriteLogs, 'project-cleanup': rewriteCleanupLog };
const RESULT_ROUTES = ['get-job-results', 'get-node-display', 'get-node-summary'];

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
  const route = pathInSession.replace(/\/$/, '');
  if (method === 'POST' && RESULT_ROUTES.includes(route)) return { type: /^application\/json/i, apply: rewriteResults };
  if (method !== 'GET') return null;
  if (Object.prototype.hasOwnProperty.call(LOG_ROUTES, route)) return { type: /^application\/json/i, apply: LOG_ROUTES[route] };
  if (/^ui(\/|\/index\.html)?$/.test(pathInSession)) return { type: /^text\/html/i, apply: rewriteHtml };
  if (/^ui\/static\/js\/main\.[\w-]+\.js$/.test(pathInSession)) return { type: /javascript/i, apply: rewriteScript };
  return null;
}

// A rewritten reply carries its own ETag, so a browser's copy from before the
// rewrite is never revalidated as current. Raise the number if a rewrite changes.
const ETAG_MARK = '-dmy2';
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
// kind of body. Headers already set on res (the ticket cookie) stay. With
// rewrite.required, a page that cannot be rewritten (apply returns null) is not
// sent at all.
function sendRewritten(proxyRes, res, rewrite) {
  const chunks = [];
  proxyRes.on('data', chunk => chunks.push(chunk));
  proxyRes.on('error', () => res.destroy());
  proxyRes.on('end', () => {
    let body = Buffer.concat(chunks);
    const headers = { ...proxyRes.headers };
    const status = proxyRes.statusCode;
    const applies = status === 200 && !headers['content-encoding'] && rewrite.type.test(headers['content-type'] || '');
    const rewritten = applies ? rewrite.apply(body.toString('utf8')) : null;
    if (rewrite.required && status === 200 && rewritten === null) {
      res.statusCode = 502;
      res.setHeader('content-type', 'text/plain; charset=utf-8');
      res.end('This Doppio version sent a page that cannot be shown safely.');
      return;
    }
    if (applies) body = Buffer.from(rewritten, 'utf8');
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
  datesInText,
  rewriteFor,
  prepareRequest,
  sendRewritten
};
