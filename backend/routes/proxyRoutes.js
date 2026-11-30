// The live reverse-proxy hop: browser <-> this module's backend <-> a
// doppio-web process running on a SLURM compute node. See
// docs/MFF-Module-Doppio_config.md for the full design rationale; the
// load-bearing decisions:
//
// 1. An <iframe src> GET can't carry an Authorization header, so the
//    browser can't reuse mff-core's own bearer token to prove it owns a
//    session. POST /sessions/:id/proxy-ticket (a normal authenticated
//    coreApi.apiPost call) mints a short-lived, single-session ticket for
//    that - self-contained to this module, never touches mff-core's real
//    credential.
// 2. A ticket in the URL only covers the iframe's own initial GET - every
//    sub-resource/XHR request doppio-web's own frontend JS makes afterward
//    won't carry an arbitrary query param it doesn't know about. So the
//    first request that presents a valid ?ticket= also gets handed a
//    scoped, httpOnly cookie carrying that same ticket value; every
//    subsequent proxied request (with or without ?ticket=) accepts either,
//    and a valid hit slides the ticket's expiry forward. This keeps the
//    "browser never learns doppio's own token" property while still
//    working for a live single-page app, not just its first paint.
// 3. This backend adds Doppio's own token to what it forwards.
//
// 4. All of this stays off unless MFF has a web address for Doppio that is not
//    its own (services/liveViewGate.js): then no ticket is issued and nothing
//    is forwarded.
//
// http-proxy (not http-proxy-middleware) because the proxy target
// (compute-node host:port) is decided per-session at request time, not at
// config/mount time - proxy.web(req, res, {target}) per call fits that
// better than a static-target-oriented middleware.
const express = require('express');
const crypto = require('crypto');
const httpProxy = require('http-proxy');
const { Readable } = require('stream');
const manifest = require('../../module.manifest.json');
const { createProxySignIn, mayUseSession, TICKET_IDLE_TTL_MS, COOKIE_NAME } = require('../services/proxySignIn');
const doppioDates = require('../services/doppioDates');
const { BLOCKED_MESSAGE, appsOriginOf, allowedFromThere, isForwardablePath } = require('../services/liveViewGate');

function cookiePathFor(coreApi, sessionId) {
  return `${coreApi.apiBasePath}${manifest.mountPath}/sessions/${sessionId}/proxy`;
}

// core's express.json has already consumed a JSON body, so it has to be sent on
// again; form and binary bodies are still unread and stream through untouched.
function consumedJsonBody(req) {
  if (!req.readableEnded || req.body === undefined || !req.is('application/json')) return null;
  if (req.headers['content-length'] === '0') return null;
  return Buffer.from(JSON.stringify(req.body));
}

module.exports = function buildProxyRouter(coreApi) {
  const router = express.Router();
  const proxy = httpProxy.createProxyServer({});
  const signIn = createProxySignIn(coreApi);

  proxy.on('proxyRes', (proxyRes, req, res) => {
    // doppio-web's own cookie is never used (see the header comment), and
    // forwarding it would replace this module's ticket cookie.
    delete proxyRes.headers['set-cookie'];
    // Which pages may frame this one is core's header to set, not doppio-web's.
    delete proxyRes.headers['x-frame-options'];
    delete proxyRes.headers['content-security-policy'];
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
    // "view as" is read-only; a ticket would let it work inside the session.
    if (req.user.viewAs) return res.status(403).json({ error: 'The live session cannot be opened while viewing as another user' });
    const conn = await coreApi.pool.getConnection();
    try {
      const rows = await conn.query('SELECT id, owner_id, app_state, project_id, project_is_template FROM doppio_sessions WHERE id = ?', [req.params.id]);
      const session = rows[0];
      if (!session) return res.status(404).json({ error: 'Unknown session' });
      if (Number(session.owner_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Not your session' });
      if (session.app_state !== 'running') return res.status(409).json({ error: 'Session is not running' });
      if (!(await mayUseSession(coreApi, req.user, session))) return res.status(403).json({ error: 'You no longer have write access to this session\'s project' });

      const ticket = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + TICKET_IDLE_TTL_MS);
      await conn.query('UPDATE doppio_sessions SET proxy_ticket=?, proxy_ticket_expires_at=? WHERE id=?', [ticket, expiresAt, session.id]);
      res.json({ ticket, expiresAt, url: `${origin}${cookiePathFor(coreApi, session.id)}/?ticket=${ticket}` });
    } catch (err) {
      res.status(500).json({ error: 'Failed to issue proxy ticket', message: err.message });
    } finally {
      conn.release();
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
  // so it never matches the bare /proxy or /proxy/ root - which is exactly
  // doppio-web's own top-level page (DOPPIO_BASE_URL ends in /, and the
  // iframe's initial src is exactly that root, with no path after it).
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
    if (!signedIn || Number(signedIn.session.id) !== Number(req.params.id)) return res.status(401).send('Missing, invalid or expired ticket');
    const { session, viaQuery } = signedIn;
    if (session.app_state !== 'running' || !session.host || !session.port) return res.status(409).send('Session is not running');
    if (!isForwardablePath(req.originalUrl, cookiePathFor(coreApi, session.id))) return res.status(400).send('Bad request path');
    const pathAfterProxy = new URL(req.originalUrl, 'http://internal').pathname.slice(cookiePathFor(coreApi, session.id).length);
    if (!allowedFromThere(req, pathAfterProxy)) return res.status(403).send('Open Doppio from its start page');

    res.cookie(COOKIE_NAME, signedIn.ticket, {
      path: cookiePathFor(coreApi, session.id),
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure || origin.startsWith('https:'),
      maxAge: TICKET_IDLE_TTL_MS
    });

    // Never forward the browser's own mff-core auth material (or this
    // module's own proxy cookie) upstream to doppio-web - only this module
    // backend's own server-held doppio token (below) authenticates the
    // upstream hop.
    delete req.headers.authorization;
    delete req.headers.cookie;

    // req.url here is relative to this router's own mount; doppio-web was
    // told (via DOPPIO_BASE_URL, see doppioSlurm.js) to generate all its
    // own links relative to the FULL incoming path (apiBasePath + mountPath
    // + /sessions/:id/proxy/), so the outgoing request must use
    // req.originalUrl, not req.url, to avoid every doppio-generated link
    // silently pointing at the wrong path.
    const outgoing = new URL(req.originalUrl, 'http://internal');
    if (viaQuery) outgoing.searchParams.delete('ticket'); // ours; doppio-web's own parameters pass through
    outgoing.searchParams.set('token', session.token);
    req.url = outgoing.pathname + outgoing.search;

    const options = { target: `http://${session.host}:${session.port}`, changeOrigin: true };
    // Replies that show dates are rewritten on the way back; the rest stream through.
    const prefix = `${cookiePathFor(coreApi, session.id)}/`;
    req.doppioRewrite = outgoing.pathname.startsWith(prefix)
      ? doppioDates.rewriteFor(req.method, outgoing.pathname.slice(prefix.length))
      : null;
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
