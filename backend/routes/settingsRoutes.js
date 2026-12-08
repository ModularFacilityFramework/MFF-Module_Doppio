// Doppio setup has one setting, when an unused Doppio stops. Who may see and
// change it is whoever has the "setup" page on core's Access page: core's check
// asks for read on a GET and write on anything else.
const express = require('express');
const doppioSettings = require('../services/doppioSettings');
const { actsForUser } = require('../services/ownUser');

module.exports = function buildSettingsRouter(coreApi) {
  const router = express.Router();
  const setupPage = coreApi.requirePage('setup');

  async function withConnection(work) {
    const conn = await coreApi.pool.getConnection();
    try {
      return await work(conn);
    } finally {
      conn.release();
    }
  }

  router.get('/settings', coreApi.authenticateToken, setupPage, async (req, res) => {
    try {
      res.json({ settings: await withConnection(doppioSettings.loadSettings) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch the settings', message: err.message });
    }
  });

  router.put('/settings', coreApi.authenticateToken, setupPage, async (req, res) => {
    if (req.user.viewAs) return res.status(403).json({ error: 'Settings cannot be changed while viewing as another user' });
    // core lets another module's call for a user through without the page.
    if (actsForUser(req)) return res.status(403).json({ error: 'Settings can only be changed in the Doppio module itself' });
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
