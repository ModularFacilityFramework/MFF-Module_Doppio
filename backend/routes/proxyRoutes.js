// The live reverse-proxy hop: browser <-> this module's backend <-> a
// doppio-web process running on a SLURM compute node. See
// docs/MFF-Module-Doppio_config.md for the full design rationale; the two
// load-bearing decisions:
//
// 1. An <iframe src> GET can't carry an Authorization header, so the
//    browser can't reuse mff-core's own bearer token to prove it owns a
//    session. POST /sessions/:id/proxy-ticket (a normal authenticated
//    coreApi.apiPost call) mints a short-lived, single-session ticket for
//    that - self-contained to this module, never touches mff-core's real
//    credential.
// 2. This backend adds Doppio's own token to what it forwards.
//
// http-proxy (not http-proxy-middleware) because the proxy target
// (compute-node host:port) is decided per-session at request time, not at
// config/mount time - proxy.web(req, res, {target}) per call fits that
// better than a static-target-oriented middleware.
const express = require('express');
const crypto = require('crypto');
const httpProxy = require('http-proxy');

const TICKET_TTL_MS = 60 * 1000;

module.exports = function buildProxyRouter(coreApi) {
  const router = express.Router();
  const proxy = httpProxy.createProxyServer({});

  router.post('/sessions/:id/proxy-ticket', coreApi.authenticateToken, async (req, res) => {
    const conn = await coreApi.pool.getConnection();
    try {
      const rows = await conn.query('SELECT id, owner_id, app_state FROM doppio_sessions WHERE id = ?', [req.params.id]);
      const session = rows[0];
      if (!session) return res.status(404).json({ error: 'Unknown session' });
      if (Number(session.owner_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Not your session' });
      if (session.app_state !== 'running') return res.status(409).json({ error: 'Session is not running' });

      const ticket = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + TICKET_TTL_MS);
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
  // header. The proxy_ticket query param is this route's own auth.
  router.all('/sessions/:id/proxy/*splat', async (req, res) => {
    const ticket = req.query.ticket;
    if (!ticket) return res.status(401).send('Missing ticket');

    const conn = await coreApi.pool.getConnection();
    let session;
    try {
      const rows = await conn.query('SELECT * FROM doppio_sessions WHERE id = ?', [req.params.id]);
      session = rows[0];
    } finally {
      conn.release();
    }
    if (!session) return res.status(404).send('Unknown session');
    if (session.app_state !== 'running' || !session.host || !session.port) return res.status(409).send('Session is not running');
    if (!session.proxy_ticket || session.proxy_ticket !== ticket) return res.status(401).send('Invalid ticket');
    if (!session.proxy_ticket_expires_at || new Date(session.proxy_ticket_expires_at).getTime() < Date.now()) return res.status(401).send('Ticket expired');

    // Never forward the browser's own mff-core auth material upstream to
    // doppio-web - only this module backend's own server-held doppio token
    // (below) authenticates the upstream hop.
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
  });

  return router;
};
