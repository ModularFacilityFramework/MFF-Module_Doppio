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
// http-proxy (not http-proxy-middleware) because the proxy target
// (compute-node host:port) is decided per-session at request time, not at
// config/mount time - proxy.web(req, res, {target}) per call fits that
// better than a static-target-oriented middleware.
const express = require('express');
const crypto = require('crypto');
const httpProxy = require('http-proxy');
const manifest = require('../../module.manifest.json');

// Sliding idle window: every validated request (query ticket or cookie)
// pushes the ticket's expiry forward by this much. A session idle longer
// than this needs the parent tab to mint a fresh ticket (POST
// /sessions/:id/proxy-ticket again) and reload the iframe - a known
// limitation, not handled automatically from inside the iframe itself.
const TICKET_IDLE_TTL_MS = 20 * 60 * 1000;
const COOKIE_NAME = 'doppio_proxy_ticket';

function cookiePathFor(coreApi, sessionId) {
  return `${coreApi.apiBasePath}${manifest.mountPath}/sessions/${sessionId}/proxy`;
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

module.exports = function buildProxyRouter(coreApi) {
  const router = express.Router();
  const proxy = httpProxy.createProxyServer({});

  router.post('/sessions/:id/proxy-ticket', coreApi.authenticateToken, async (req, res) => {
    const conn = await coreApi.pool.getConnection();
    try {
      const rows = await conn.query('SELECT id, owner_id, app_state, project_id, project_is_template FROM doppio_sessions WHERE id = ?', [req.params.id]);
      const session = rows[0];
      if (!session) return res.status(404).json({ error: 'Unknown session' });
      if (Number(session.owner_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Not your session' });
      if (session.app_state !== 'running') return res.status(409).json({ error: 'Session is not running' });
      // Working inside doppio-web runs jobs, so it needs write on the project.
      // (An archived project doesn't cut off a session that is already running.)
      // A pre-projects session moved into the read-only template stays usable
      // by its owner (checked above), as it was before.
      if (session.project_id != null && !session.project_is_template) {
        const access = await coreApi.projects.access(req.user, Number(session.project_id));
        if (!access.ok || !access.can_write) return res.status(403).json({ error: 'You no longer have write access to this session\'s project' });
      }

      const ticket = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + TICKET_IDLE_TTL_MS);
      await conn.query('UPDATE doppio_sessions SET proxy_ticket=?, proxy_ticket_expires_at=? WHERE id=?', [ticket, expiresAt, session.id]);
      res.json({ ticket, expiresAt });
    } catch (err) {
      res.status(500).json({ error: 'Failed to issue proxy ticket', message: err.message });
    } finally {
      conn.release();
    }
  });

  // Deliberately NOT behind coreApi.authenticateToken - the browser reaches
  // this via a plain <iframe src>, which can't send an Authorization
  // header. The proxy ticket (query param on first hit, cookie afterward)
  // is this route's own auth.
  //
  // Registered on both /proxy and /proxy/*splat: Express 5's *splat
  // wildcard requires at least one path segment after the trailing slash,
  // so it never matches the bare /proxy or /proxy/ root - which is exactly
  // doppio-web's own top-level page (DOPPIO_BASE_URL ends in /, and the
  // iframe's initial src is exactly that root, with no path after it).
  const proxyHandler = async (req, res) => {
    const presentedTicket = req.query.ticket || readCookie(req, COOKIE_NAME);
    if (!presentedTicket) return res.status(401).send('Missing ticket');

    const conn = await coreApi.pool.getConnection();
    let session;
    try {
      const rows = await conn.query('SELECT * FROM doppio_sessions WHERE id = ?', [req.params.id]);
      session = rows[0];
      if (session && session.proxy_ticket === presentedTicket &&
          session.proxy_ticket_expires_at && new Date(session.proxy_ticket_expires_at).getTime() >= Date.now()) {
        // Slide the idle window forward on every validated hit.
        await conn.query('UPDATE doppio_sessions SET proxy_ticket_expires_at=? WHERE id=?', [new Date(Date.now() + TICKET_IDLE_TTL_MS), session.id]);
      }
    } finally {
      conn.release();
    }
    if (!session) return res.status(404).send('Unknown session');
    if (session.app_state !== 'running' || !session.host || !session.port) return res.status(409).send('Session is not running');
    if (!session.proxy_ticket || session.proxy_ticket !== presentedTicket) return res.status(401).send('Invalid ticket');
    if (!session.proxy_ticket_expires_at || new Date(session.proxy_ticket_expires_at).getTime() < Date.now()) return res.status(401).send('Ticket expired');

    res.cookie(COOKIE_NAME, presentedTicket, {
      path: cookiePathFor(coreApi, session.id),
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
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
    outgoing.searchParams.delete('ticket');
    outgoing.searchParams.set('token', session.token);
    req.url = outgoing.pathname + outgoing.search;

    proxy.web(req, res, { target: `http://${session.host}:${session.port}`, changeOrigin: true }, (err) => {
      if (!res.headersSent) res.status(502);
      res.end(`Proxy error: ${err.message}`);
    });
  };

  router.all('/sessions/:id/proxy', proxyHandler);
  router.all('/sessions/:id/proxy/*splat', proxyHandler);

  return router;
};
