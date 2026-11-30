// May doppio-web's pages be served through MFF? If not, no session is launched
// either: nobody could open it. On MFF's own web address their
// scripts (the interface, and the HTML reports its jobs write) could read the
// viewer's MFF sign-in, which the app keeps in that address's browser storage.
// So the live view is off unless core gives proxied applications a web address
// of their own, coreApi.appsOrigin. A core without that feature leaves it
// undefined; one that has it but is not set up gives null. The manifest marks
// the proxy route "origin": "apps", so that such a core serves it there only.
const BLOCKED_MESSAGE = 'Launching and opening Doppio are switched off on this server. '
  + 'Doppio\'s pages would run on MFF\'s own web address, where their scripts could read your MFF sign-in. '
  + 'A separate web address for Doppio must be set up in MFF first.';

// The address as "https://host:port", or null for anything that is not one.
function appsOriginOf(coreApi) {
  const value = coreApi.appsOrigin;
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const bare = url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
    return bare && /^https?:$/.test(url.protocol) ? url.origin : null;
  } catch (err) {
    return null;
  }
}

// Another web address on the same site (MFF's own included) can make the
// browser load a page here, with the ticket cookie, and not every GET of
// doppio-web is harmless. Such a load gets the two start pages only: the
// redirect and the interface's static page. pathAfterProxy is what follows
// ".../sessions/:id/proxy".
const ENTRY_PATHS = ['', '/', '/ui', '/ui/'];

function allowedFromThere(req, pathAfterProxy) {
  if (req.headers['sec-fetch-site'] !== 'same-site') return true;
  return req.method === 'GET' && ENTRY_PATHS.includes(pathAfterProxy);
}

// The proxy sends the path on to doppio-web, which decodes it once. Refused: a
// path that is not under this session's own proxy address as written, and one
// that has, plain or encoded, a "." or ".." segment (with or without
// ";parameters"), a backslash, a NUL or a raw "#". Newer cores refuse most of
// these themselves; deployments may not have one yet.
function isForwardablePath(rawUrl, proxyPath) {
  const rawPath = rawUrl.split('?')[0];
  if (rawPath !== proxyPath && !rawPath.startsWith(`${proxyPath}/`)) return false;
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch (err) {
    return false;
  }
  if (rawPath.includes('#') || decoded.includes('\\') || decoded.includes('\0')) return false;
  return !decoded.split('/').some(segment => ['.', '..'].includes(segment.split(';')[0]));
}

module.exports = { BLOCKED_MESSAGE, appsOriginOf, allowedFromThere, isForwardablePath };
