// How the live proxy routes (/sessions/:id/proxy and everything under it) know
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
// The expiry is only rewritten once it has moved by this much, and the project
// access answer is reused this long: identify() runs for every asset.
const SLIDE_STEP_MS = 60 * 1000;
const ACCESS_CACHE_MS = 30 * 1000;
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

// Working inside doppio-web runs jobs, so it needs write on the session's
// project. (An archived project doesn't cut off a session that is already
// running.) A pre-projects session moved into the read-only template stays
// usable by its owner, as it was before.
async function mayUseSession(coreApi, userOrUserId, session) {
  if (session.project_id == null || session.project_is_template) return true;
  const access = await coreApi.projects.access(userOrUserId, Number(session.project_id));
  return !!(access.ok && access.can_write);
}

function createProxySignIn(coreApi) {
  const accessCache = new Map(); // session id -> { allowed, until }

  async function ownerStillAllowed(session) {
    const key = Number(session.id);
    const cached = accessCache.get(key);
    if (cached && cached.until > Date.now()) return cached.allowed;
    const allowed = await mayUseSession(coreApi, Number(session.owner_id), session);
    accessCache.set(key, { allowed, until: Date.now() + ACCESS_CACHE_MS });
    return allowed;
  }

  // The ticket must belong to THIS session and be unexpired, and the session's
  // owner must still be allowed to use it. Returns { session, ticket,
  // viaQuery } or null.
  async function check(req, rawSessionId) {
    if (!/^\d+$/.test(String(rawSessionId))) return null;
    const fromQuery = req.query && typeof req.query.ticket === 'string' ? req.query.ticket : null;
    const fromCookie = readCookie(req, COOKIE_NAME);
    if (!fromQuery && !fromCookie) return null;

    const conn = await coreApi.pool.getConnection();
    try {
      const rows = await conn.query('SELECT * FROM doppio_sessions WHERE id = ?', [Number(rawSessionId)]);
      const session = rows[0];
      if (!session) return null;
      const viaQuery = sameTicket(session.proxy_ticket, fromQuery);
      if (!viaQuery && !sameTicket(session.proxy_ticket, fromCookie)) return null;
      const expiresAt = session.proxy_ticket_expires_at ? new Date(session.proxy_ticket_expires_at).getTime() : 0;
      if (expiresAt < Date.now()) return null;
      if (!(await ownerStillAllowed(session))) return null;

      if (Date.now() + TICKET_IDLE_TTL_MS - expiresAt > SLIDE_STEP_MS) {
        // updated_at is kept as is: it paces the SLURM status polling.
        await conn.query('UPDATE doppio_sessions SET proxy_ticket_expires_at=?, updated_at=updated_at WHERE id=?', [new Date(Date.now() + TICKET_IDLE_TTL_MS), session.id]);
      }
      return { session, ticket: session.proxy_ticket, viaQuery };
    } finally {
      conn.release();
    }
  }

  // core's identify(): the user id to act as, or null (401).
  async function identify(req, context) {
    const signedIn = await check(req, context && context.params && context.params.id);
    if (!signedIn) return null;
    req.doppioProxy = signedIn;
    return Number(signedIn.session.owner_id);
  }

  // The user's sign-in ended (core.onUserSignOut: logout, expiry, deactivation,
  // password change, deletion): none of their tickets works any more. check()
  // reads the ticket from the database every time, so this is immediate for new
  // requests. Opening the Doppio page again after signing in gets a new ticket.
  async function endTicketsForUser(userId) {
    const conn = await coreApi.pool.getConnection();
    try {
      await conn.query(
        'UPDATE doppio_sessions SET proxy_ticket=NULL, proxy_ticket_expires_at=NULL, updated_at=updated_at WHERE owner_id=? AND proxy_ticket IS NOT NULL',
        [Number(userId)]
      );
    } finally {
      conn.release();
    }
  }

  return { check, identify, endTicketsForUser };
}

module.exports = { createProxySignIn, mayUseSession, TICKET_IDLE_TTL_MS, COOKIE_NAME };
