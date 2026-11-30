// Doppio setup: how Doppio is started on this server. Anyone who can open the
// module may see whether it is on; only developers see the server's details and
// change them.
const express = require('express');
const path = require('path');
const doppioSettings = require('../services/doppioSettings');
const { accountName } = require('../services/doppioServers');
const { checkInstall } = require('../services/doppioInstall');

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

  // The chosen folder must not be among the MFF workspaces.
  async function checkFolder(user, installDir) {
    const workspace = await coreApi.getUserWorkspacePath(user);
    return checkInstall(installDir, { forbidden: workspace.active ? [path.dirname(workspace.path)] : [] });
  }

  router.get('/settings', coreApi.authenticateToken, async (req, res) => {
    try {
      const settings = await withConnection(doppioSettings.loadSettings);
      const canEdit = mayEdit(req.user);
      if (!canEdit) return res.json({ settings: { launcher: settings.launcher }, canEdit });
      const install = settings.installDir ? await checkFolder(req.user, settings.installDir) : null;
      res.json({ settings, canEdit, account: accountName(), installProblem: install && !install.ok ? install.error : null });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch the settings', message: err.message });
    }
  });

  router.put('/settings', coreApi.authenticateToken, coreApi.checkRole(doppioSettings.EDITOR_ROLES), async (req, res) => {
    if (req.user.viewAs) return res.status(403).json({ error: 'Settings cannot be changed while viewing as another user' });
    const checked = doppioSettings.checkValues(req.body && req.body.settings);
    if (checked.error) return res.status(400).json({ error: checked.error });
    try {
      const current = await withConnection(doppioSettings.loadSettings);
      const next = { ...current, ...checked.values };
      // Switching off must always work; anything else needs a usable folder.
      const folderChanged = next.installDir !== current.installDir;
      if (next.installDir && (folderChanged || (next.launcher !== 'off' && next.launcher !== current.launcher))) {
        const install = await checkFolder(req.user, next.installDir);
        if (!install.ok) return res.status(400).json({ error: `Doppio folder: ${install.error}` });
      }
      if (next.launcher !== 'off' && !next.installDir) return res.status(400).json({ error: 'Doppio folder: set it before switching Doppio on' });
      await withConnection(conn => doppioSettings.saveSettings(conn, checked.values, req.user.id));
      servers.forgetOwners();
      if (next.launcher === 'off') await servers.stopAll('Stopped because starting Doppio was switched off.');
      res.json({ settings: next });
    } catch (err) {
      res.status(500).json({ error: 'Failed to save the settings', message: err.message });
    }
  });

  return router;
};
