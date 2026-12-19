// May Doppio's pages be served through MFF? If not, nothing is started either:
// nobody could open it. On MFF's own web address Doppio's scripts (the interface,
// and the HTML reports its jobs write) could read the viewer's MFF sign-in, which
// the app keeps in that address's browser storage. So Doppio is off unless core
// gives proxied applications a web address of their own, coreApi.appsOrigin.
const BLOCKED_MESSAGE = 'Doppio cannot be started or opened on this server yet. '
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

module.exports = { BLOCKED_MESSAGE, appsOriginOf };
