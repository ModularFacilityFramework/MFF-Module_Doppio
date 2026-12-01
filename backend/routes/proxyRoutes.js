// The live reverse-proxy hop: browser <-> this module's backend <-> the user's
// own doppio-web on 127.0.0.1 (services/doppioServers.js). See
// docs/MFF-Module-Doppio_config.md. The load-bearing decisions:
//
// 1. An <iframe src> GET can't carry an Authorization header, so the browser
//    can't use core's bearer token to prove the server is its user's.
//    POST /sessions/:id/proxy-ticket (a normal authenticated call; :id is the
//    server's number) makes a short-lived ticket for that one server, which
//    never touches core's own credential.
// 2. A ticket in the URL only covers the first GET - Doppio's page makes its own
//    requests. So a request with a valid ticket is also given an HttpOnly cookie
//    holding it, scoped to this server's path, and each valid request pushes its
//    expiry forward.
// 3. Doppio's own token stays here: it is sent to doppio-web as Doppio's cookie
//    (never in the address, which doppio-web writes into its log), and
//    doppio-web's Set-Cookie is never passed on.
// 4. All of this stays off unless MFF has a web address for Doppio that is not
//    its own (services/liveViewGate.js): then no ticket is issued and nothing is
//    forwarded.
// 5. Nothing is forwarded to a port the user's server is not itself listening
//    on (services/doppioProcess.js).
// 6. What jobs write is only ever shown sandboxed (services/doppioSandbox.js).
//
// http-proxy (not http-proxy-middleware) because the target port is only known
// per request.
const express = require('express');
const crypto = require('crypto');
const httpProxy = require('http-proxy');
const { Readable } = require('stream');
const manifest = require('../../module.manifest.json');
const { createProxySignIn, TICKET_IDLE_TTL_MS, COOKIE_NAME } = require('../services/proxySignIn');
const { AUTH_COOKIE } = require('../services/doppioServers');
const doppioDates = require('../services/doppioDates');
const doppioSandbox = require('../services/doppioSandbox');
const { OWN_USER_MESSAGE, actsForUser } = require('../services/ownUser');
const { BLOCKED_MESSAGE, appsOriginOf, allowedFromThere, isForwardablePath } = require('../services/liveViewGate');

function cookiePathFor(coreApi, serverId) {
  return `${coreApi.apiBasePath}${manifest.mountPath}/sessions/${serverId}/proxy`;
}

// On MFF's own port core's express.json has already consumed a JSON body, so it
// has to be sent on again. Anything unread - on the apps port, every body -
// streams through untouched.
function consumedJsonBody(req) {
  if (!req.readableEnded || req.body === undefined || !req.is('application/json')) return null;
  if (req.headers['content-length'] === '0') return null;
  return Buffer.from(JSON.stringify(req.body));
}

module.exports = function buildProxyRouter(coreApi, servers) {
  const router = express.Router();
  const proxy = httpProxy.createProxyServer({});
  const signIn = createProxySignIn(coreApi, servers);

  proxy.on('proxyRes', (proxyRes, req, res) => {
    // doppio-web's own cookie is never used (see the header comment), and
    // forwarding it would replace this module's ticket cookie.
    delete proxyRes.headers['set-cookie'];
    // doppio-web builds some redirects from the address it was reached at,
    // 127.0.0.1, which in the browser would be the user's own computer.
    if (proxyRes.headers.location) {
      proxyRes.headers.location = proxyRes.headers.location.replace(/^https?:\/\/127\.0\.0\.1(:\d+)?\/+/i, '/');
    }
    // doppio-web lets some local web addresses read its replies from elsewhere.
    // Its page here only ever calls its own address, so none of that goes on.
    Object.keys(proxyRes.headers).filter(name => name.startsWith('access-control-')).forEach(name => delete proxyRes.headers[name]);
    // Which pages may frame this one is core's header to set, not doppio-web's.
    delete proxyRes.headers['x-frame-options'];
    delete proxyRes.headers['content-security-policy'];
    // So is which pages may keep a hold on it: core sends the strict opener
    // policy but lets an upstream one replace it.
    delete proxyRes.headers['cross-origin-opener-policy'];
    // Anything but Doppio's own interface is sandboxed; core adds its framing
    // rule to this one.
    if (doppioSandbox.needsSandbox(req.method, req.doppioPath, proxyRes.headers['content-type'])) {
      proxyRes.headers['content-security-policy'] = doppioSandbox.POLICY;
    }
    // core needs form posts to send a real Origin, which no-referrer prevents.
    if (/no-referrer(?!-)/i.test(proxyRes.headers['referrer-policy'] || '')) delete proxyRes.headers['referrer-policy'];
    // Set by the handler for the replies that show dates (services/doppioDates.js).
    if (req.doppioRewrite) doppioDates.sendRewritten(proxyRes, res, req.doppioRewrite);
  });

  // The proxy paths are signed in by this module's ticket (manifest
  // "identifiedRoutes"). An older core has no such registration, and its login
  // gate then refuses these paths.
  if (typeof coreApi.registerIdentifiedRoute === 'function') {
    coreApi.registerIdentifiedRoute('/sessions/:id/proxy', { identify: signIn.identify });
  } else {
    console.warn('doppio: this mff-core has no registerIdentifiedRoute - the live session view needs core 0.1.233 or later');
  }

  // A ticket must not outlive its user's sign-in. A core without this hook
  // (before 0.1.235) leaves the ticket's own idle expiry as the only limit,
  // which also covers the endings core never reports.
  if (typeof coreApi.onUserSignOut === 'function') {
    coreApi.onUserSignOut(({ userId }) => signIn.endTicketsForUser(userId));
  }

  // Lets the Doppio tab say before any launch that a session cannot be opened.
  router.get('/live-view', coreApi.authenticateToken, (req, res) => {
    const available = !!appsOriginOf(coreApi);
    res.json({ available, reason: available ? null : BLOCKED_MESSAGE });
  });

  router.post('/sessions/:id/proxy-ticket', coreApi.authenticateToken, async (req, res) => {
    const origin = appsOriginOf(coreApi);
    if (!origin) return res.status(403).json({ error: BLOCKED_MESSAGE });
    // "view as" is read-only; a ticket would let it work inside Doppio.
    if (req.user.viewAs) return res.status(403).json({ error: 'Doppio cannot be opened while viewing as another user' });
    if (actsForUser(req)) return res.status(403).json({ error: OWN_USER_MESSAGE });
    try {
      const server = /^\d+$/.test(req.params.id) ? await servers.getRow(req.params.id) : null;
      if (!server) return res.status(404).json({ error: 'Unknown Doppio server' });
      if (Number(server.owner_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Not your Doppio' });
      if (server.state !== 'running') return res.status(409).json({ error: 'Doppio is not running' });
      servers.forgetOwners();
      if (!(await servers.ownerMayUse(server))) return res.status(403).json({ error: 'Doppio may no longer be run for your account' });

      const ticket = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + TICKET_IDLE_TTL_MS);
      const conn = await coreApi.pool.getConnection();
      try {
        await conn.query('UPDATE doppio_servers SET proxy_ticket=?, proxy_ticket_expires_at=? WHERE id=?', [ticket, expiresAt, server.id]);
      } finally {
        conn.release();
      }
      res.json({ ticket, expiresAt, url: `${origin}${cookiePathFor(coreApi, server.id)}/?ticket=${ticket}` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to issue proxy ticket', message: err.message });
    }
  });

  // Deliberately NOT behind coreApi.authenticateToken - the browser reaches
  // this via a plain <iframe src>, which can't send an Authorization
  // header. The proxy ticket (query param on first hit, cookie afterward)
  // is this route's sign-in: core calls proxySignIn's identify() first, and
  // the handler does not trust a request that has not passed that check.
  //
  // Registered on both /proxy and /proxy/*splat: Express 5's *splat
  // wildcard requires at least one path segment after the trailing slash,
  // so it never matches the bare /proxy or /proxy/ root, which is where the
  // iframe starts.
  const proxyHandler = async (req, res) => {
    // First, so that a ticket or cookie issued earlier opens nothing either.
    const origin = appsOriginOf(coreApi);
    if (!origin) return res.status(403).type('text/plain').send(BLOCKED_MESSAGE);
    let signedIn;
    try {
      signedIn = req.doppioProxy || await signIn.check(req, req.params.id);
    } catch (err) {
      return res.status(503).send('Could not check the session ticket');
    }
    if (!signedIn || Number(signedIn.server.id) !== Number(req.params.id)) return res.status(401).send('Missing, invalid or expired ticket');
    const { server, viaQuery } = signedIn;
    const port = servers.forwardPort(server);
    if (!port) {
      // Finds out what happened to it, for the Doppio tab to show.
      if (server.state === 'running') servers.current(server.owner_id).catch(err => console.warn(`doppio: could not check server ${server.id}: ${err.message}`));
      return res.status(409).send('Doppio is not running');
    }
    if (!isForwardablePath(req.originalUrl, cookiePathFor(coreApi, server.id))) return res.status(400).send('Bad request path');
    const pathAfterProxy = new URL(req.originalUrl, 'http://internal').pathname.slice(cookiePathFor(coreApi, server.id).length);
    if (!allowedFromThere(req, pathAfterProxy)) return res.status(403).send('Open Doppio from its start page');

    res.cookie(COOKIE_NAME, signedIn.ticket, {
      path: cookiePathFor(coreApi, server.id),
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure || origin.startsWith('https:'),
      maxAge: TICKET_IDLE_TTL_MS
    });

    // Nothing of the browser's sign-in goes on to doppio-web: not core's, not
    // this module's ticket. The only sign-in there is Doppio's own token.
    delete req.headers.authorization;
    req.headers.cookie = `${AUTH_COOKIE}=${server.token}`;
    servers.noteUse(server).catch(err => console.warn(`doppio: could not note the use of server ${server.id}: ${err.message}`));

    // req.url here is relative to this router's own mount; doppio-web was told
    // (DOPPIO_BASE_URL) that it lives at the FULL path (apiBasePath +
    // mountPath + /sessions/:id/proxy), so the outgoing request must use
    // req.originalUrl, not req.url.
    const outgoing = new URL(req.originalUrl, 'http://internal');
    if (viaQuery) outgoing.searchParams.delete('ticket'); // ours; doppio-web's own parameters pass through
    outgoing.searchParams.delete('token'); // no token but ours reaches Doppio
    req.url = outgoing.pathname + outgoing.search;

    const options = { target: `http://127.0.0.1:${port}`, changeOrigin: true };
    // Replies that show dates are rewritten on the way back; the rest stream through.
    const prefix = `${cookiePathFor(coreApi, server.id)}/`;
    req.doppioPath = outgoing.pathname.startsWith(prefix) ? outgoing.pathname.slice(prefix.length) : '';
    req.doppioRewrite = doppioDates.rewriteFor(req.method, req.doppioPath);
    if (doppioSandbox.isPage(req.method, req.doppioPath)) {
      const dates = req.doppioRewrite;
      req.doppioRewrite = { ...dates, required: true, apply: html => doppioSandbox.guardPage(dates.apply(html)) };
    }
    if (req.doppioRewrite) {
      doppioDates.prepareRequest(req.headers);
      options.selfHandleResponse = true;
    }
    const body = consumedJsonBody(req);
    if (body) {
      req.headers['content-length'] = String(body.length);
      delete req.headers['transfer-encoding'];
      delete req.headers['content-encoding'];
      options.buffer = Readable.from([body]);
    }

    proxy.web(req, res, options, (err) => {
      if (!res.headersSent) res.status(502);
      res.end(`Proxy error: ${err.message}`);
    });
  };

  router.all('/sessions/:id/proxy', proxyHandler);
  router.all('/sessions/:id/proxy/*splat', proxyHandler);

  return router;
};
