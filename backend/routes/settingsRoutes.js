// Doppio setup. Only developers see how the server is set up for Doppio and
// change the one setting there is.
const express = require('express');
const doppioSettings = require('../services/doppioSettings');

const mayEdit = user => !user.viewAs
  && (user.roles || []).some(role => doppioSettings.EDITOR_ROLES.includes(String(role).toLowerCase()));

module.exports = function buildSettingsRouter(coreApi, servers) {
  const router = express.Router();

  async function withConnection(work) {
    const conn = await coreApi.pool.getConnection();
    try {
      return await work(conn);
    } finally {
      conn.release();
    }
  }

  router.get('/settings', coreApi.authenticateToken, async (req, res) => {
    try {
      if (!mayEdit(req.user)) return res.json({ settings: {}, canEdit: false });
      const settings = await withConnection(doppioSettings.loadSettings);
      res.json({ settings, canEdit: true, server: await servers.serverProblems() });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch the settings', message: err.message });
    }
  });

  router.put('/settings', coreApi.authenticateToken, coreApi.checkRole(doppioSettings.EDITOR_ROLES), async (req, res) => {
    if (req.user.viewAs) return res.status(403).json({ error: 'Settings cannot be changed while viewing as another user' });
    const checked = doppioSettings.checkValues(req.body && req.body.settings);
    if (checked.error) return res.status(400).json({ error: checked.error });
    try {
      await withConnection(conn => doppioSettings.saveSettings(conn, checked.values, req.user.id));
      res.json({ settings: await withConnection(doppioSettings.loadSettings) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to save the settings', message: err.message });
    }
  });

  return router;
};
