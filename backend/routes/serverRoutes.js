// The caller's own Doppio server: its state, Start and Stop. The browser never
// learns Doppio's token or port; once the server is running it asks
// POST /sessions/:id/proxy-ticket (proxyRoutes.js) for an address to load.
const express = require('express');
const { BLOCKED_MESSAGE, appsOriginOf } = require('../services/liveViewGate');
const { OWN_USER_MESSAGE, actsForUser } = require('../services/ownUser');
const { LINK_MESSAGE } = require('../services/doppioServers');

const serialize = row => (row ? {
  id: Number(row.id),
  state: row.state,
  message: row.last_error,
  startedAt: row.started_at,
  endedAt: row.ended_at
} : null);

const fail = (res, err, what) => {
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.warn(`doppio: ${what}: ${err.message}`);
  return res.status(500).json({ error: what });
};

module.exports = function buildServerRouter(coreApi, servers) {
  const router = express.Router();

  // Why the caller cannot start Doppio now, or null.
  async function startBlock(user) {
    if (!appsOriginOf(coreApi)) return BLOCKED_MESSAGE;
    if (user.viewAs) return 'Doppio cannot be started or stopped while viewing as another user';
    return servers.blockReason(user);
  }

  router.get('/server', coreApi.authenticateToken, async (req, res) => {
    try {
      const available = !!appsOriginOf(coreApi);
      const server = serialize(await servers.current(req.user.id));
      const up = !!server && (server.state === 'starting' || server.state === 'running');
      // Not asked while one is up: nothing is to be started then.
      const startBlockedReason = up ? null : await startBlock(req.user);
      res.json({
        server,
        liveView: { available, reason: available ? null : BLOCKED_MESSAGE },
        startBlockedReason,
        // The command is for the user's own eyes: not for anyone acting for them.
        link: startBlockedReason === LINK_MESSAGE && !actsForUser(req)
          ? { username: req.user.username, command: await servers.linkCommand(req.user.id) }
          : null
      });
    } catch (err) {
      fail(res, err, 'Failed to look up your Doppio');
    }
  });

  router.post('/server/start', coreApi.authenticateToken, async (req, res) => {
    // First: nothing is started that nobody can open.
    if (!appsOriginOf(coreApi)) return res.status(403).json({ error: BLOCKED_MESSAGE });
    if (req.user.viewAs) return res.status(403).json({ error: 'Doppio cannot be started while viewing as another user' });
    if (actsForUser(req)) return res.status(403).json({ error: OWN_USER_MESSAGE });
    try {
      res.status(201).json({ server: serialize(await servers.start(req.user)) });
    } catch (err) {
      fail(res, err, 'Failed to start Doppio');
    }
  });

  // Always possible for one's own server, even when none could be started now.
  router.post('/server/stop', coreApi.authenticateToken, async (req, res) => {
    if (req.user.viewAs) return res.status(403).json({ error: 'Doppio cannot be stopped while viewing as another user' });
    if (actsForUser(req)) return res.status(403).json({ error: OWN_USER_MESSAGE });
    try {
      res.json({ server: serialize(await servers.stop(req.user.id, 'Stopped by you.')) });
    } catch (err) {
      fail(res, err, 'Failed to stop Doppio');
    }
  });

  return router;
};
