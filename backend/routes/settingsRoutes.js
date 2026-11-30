// Doppio setup's job settings. Anyone who can open the module may read them (as
// with the rest of Doppio setup); developers and administrators change them.
const express = require('express');
const doppioSettings = require('../services/doppioSettings');

const mayEdit = user => !user.viewAs
  && (user.roles || []).some(role => doppioSettings.EDITOR_ROLES.includes(String(role).toLowerCase()));

module.exports = function buildSettingsRouter(coreApi) {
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
      const settings = await withConnection(doppioSettings.loadSettings);
      const { partitions, error } = await doppioSettings.listPartitions(coreApi, req.headers.authorization);
      res.json({ settings, partitions, partitionsError: error, canEdit: mayEdit(req.user) });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch the settings', message: err.message });
    }
  });

  router.put('/settings', coreApi.authenticateToken, coreApi.checkRole(doppioSettings.EDITOR_ROLES), async (req, res) => {
    const checked = doppioSettings.checkValues(req.body && req.body.settings);
    if (checked.error) return res.status(400).json({ error: checked.error });
    try {
      const current = await withConnection(doppioSettings.loadSettings);
      const { partition } = checked.values;
      // A newly chosen partition must be one SLURM reports. The saved one can
      // stay, so the other settings can be saved while SLURM does not answer.
      if (partition && partition !== current.partition) {
        const { partitions, error } = await doppioSettings.listPartitions(coreApi, req.headers.authorization);
        if (error) return res.status(503).json({ error: `Could not check the partition with SLURM: ${error}` });
        if (!partitions.some(p => p.name === partition)) return res.status(400).json({ error: `SLURM reports no partition called ${partition}` });
      }
      await withConnection(conn => doppioSettings.saveSettings(conn, checked.values, req.user.id));
      res.json({ settings: { ...current, ...checked.values } });
    } catch (err) {
      res.status(500).json({ error: 'Failed to save the settings', message: err.message });
    }
  });

  return router;
};
