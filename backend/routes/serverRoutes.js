// The caller's own Doppio server: its state, Start and Stop. The browser never
// learns Doppio's token or port; once the server is running it asks
// POST /sessions/:id/proxy-ticket (proxyRoutes.js) for an address to load.
// Administrators and developers can also list everybody's running Doppio and
// stop any of them; opening another person's stays refused (proxyRoutes.js).
const express = require('express');
const { BLOCKED_MESSAGE, appsOriginOf } = require('../services/liveViewGate');
const { OWN_USER_MESSAGE, actsForUser } = require('../services/ownUser');
const { LINK_MESSAGE } = require('../services/doppioServers');

const ADMIN_STOP_MESSAGE = 'Stopped by an administrator.';

const fullName = user => [user.first_name, user.last_name].filter(Boolean).join(' ');
const ownerLabel = (user, ownerId) => {
  if (!user) return `User ${ownerId}`;
  return fullName(user) ? `${fullName(user)} (${user.username})` : user.username;
};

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

  const everyone = coreApi.checkRole(['administrator', 'developer']);

  router.get('/servers', coreApi.authenticateToken, everyone, async (req, res) => {
    if (actsForUser(req)) return res.status(403).json({ error: OWN_USER_MESSAGE });
    try {
      const rows = await servers.activeServers();
      const users = new Map((await coreApi.listUsers()).map(user => [Number(user.id), user]));
      res.json({
        servers: rows.map(row => ({
          id: Number(row.id),
          owner: ownerLabel(users.get(Number(row.owner_id)), Number(row.owner_id)),
          state: row.state,
          startedAt: row.started_at
        }))
      });
    } catch (err) {
      fail(res, err, 'Failed to list the running Doppios');
    }
  });

  router.post('/servers/:id/stop', coreApi.authenticateToken, everyone, async (req, res) => {
    if (req.user.viewAs) return res.status(403).json({ error: 'Doppio cannot be stopped while viewing as another user' });
    if (actsForUser(req)) return res.status(403).json({ error: OWN_USER_MESSAGE });
    try {
      const row = /^\d+$/.test(req.params.id) ? await servers.stopServer(req.params.id, ADMIN_STOP_MESSAGE) : null;
      if (!row) return res.status(404).json({ error: 'Unknown Doppio server' });
      // Says so when it had already ended, or its process could not be ended.
      res.json({ warning: row.last_error === ADMIN_STOP_MESSAGE ? null : row.last_error });
    } catch (err) {
      fail(res, err, 'Failed to stop Doppio');
    }
  });

  return router;
};
