// How the live proxy routes (/sessions/:id/proxy and everything under it; :id
// is the Doppio server's number) know
// who is asking. The browser loads them itself (iframe, doppio-web's own
// requests), so no core login header is there: the sign-in is this module's own
// short-lived proxy ticket - ?ticket= on the first load, then an HttpOnly cookie.
// core calls identify() for every request on these paths (manifest
// "identifiedRoutes" + coreApi.registerIdentifiedRoute) and then checks module
// access itself.
const crypto = require('crypto');

// Sliding idle window: every validated request pushes the ticket's expiry
// forward. A session idle longer than this needs the parent tab to mint a fresh
// ticket (POST /sessions/:id/proxy-ticket again) and reload the iframe.
const TICKET_IDLE_TTL_MS = 20 * 60 * 1000;
// The expiry is only rewritten once it has moved by this much: identify() runs
// for every asset.
const SLIDE_STEP_MS = 60 * 1000;
const COOKIE_NAME = 'doppio_proxy_ticket';

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1 || part.slice(0, idx).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch (err) {
      return null;
    }
  }
  return null;
}

function sameTicket(expected, presented) {
  if (!expected || typeof presented !== 'string') return false;
  const a = Buffer.from(String(expected));
  const b = Buffer.from(presented);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createProxySignIn(coreApi, servers) {
  // The ticket must belong to THIS server and be unexpired, and its owner must
  // still be allowed to use it. Returns { server, ticket, viaQuery } or null.
  async function check(req, rawServerId) {
    if (!/^\d+$/.test(String(rawServerId))) return null;
    const fromQuery = req.query && typeof req.query.ticket === 'string' ? req.query.ticket : null;
    const fromCookie = readCookie(req, COOKIE_NAME);
    if (!fromQuery && !fromCookie) return null;

    const server = await servers.getRow(rawServerId);
    if (!server) return null;
    const viaQuery = sameTicket(server.proxy_ticket, fromQuery);
    if (!viaQuery && !sameTicket(server.proxy_ticket, fromCookie)) return null;
    const expiresAt = server.proxy_ticket_expires_at ? new Date(server.proxy_ticket_expires_at).getTime() : 0;
    if (expiresAt < Date.now()) return null;
    if (!(await servers.ownerMayUse(server.owner_id))) return null;

    if (Date.now() + TICKET_IDLE_TTL_MS - expiresAt > SLIDE_STEP_MS) {
      const conn = await coreApi.pool.getConnection();
      try {
        await conn.query('UPDATE doppio_servers SET proxy_ticket_expires_at=? WHERE id=?', [new Date(Date.now() + TICKET_IDLE_TTL_MS), server.id]);
      } finally {
        conn.release();
      }
    }
    return { server, ticket: server.proxy_ticket, viaQuery };
  }

  // core's identify(): the user id to act as, or null (401).
  async function identify(req, context) {
    const signedIn = await check(req, context && context.params && context.params.id);
    if (!signedIn) return null;
    req.doppioProxy = signedIn;
    return Number(signedIn.server.owner_id);
  }

  // The user's sign-in ended (core.onUserSignOut: logout, expiry, deactivation,
  // password change, deletion): none of their tickets works any more. check()
  // reads the ticket from the database every time, so this is immediate for new
  // requests. Opening the Doppio page again after signing in gets a new ticket.
  async function endTicketsForUser(userId) {
    const conn = await coreApi.pool.getConnection();
    try {
      await conn.query(
        'UPDATE doppio_servers SET proxy_ticket=NULL, proxy_ticket_expires_at=NULL WHERE owner_id=? AND proxy_ticket IS NOT NULL',
        [Number(userId)]
      );
    } finally {
      conn.release();
    }
  }

  return { check, identify, endTicketsForUser };
}

module.exports = { createProxySignIn, TICKET_IDLE_TTL_MS, COOKIE_NAME };
