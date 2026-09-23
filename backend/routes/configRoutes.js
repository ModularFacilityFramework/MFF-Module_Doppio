// Exposes whether the embedded app's build is available, and the exact
// absolute path it's served at. Computed here, backend-side, using
// coreApi.apiBasePath - the one reliably documented source for this
// (docs/MFF-Core_module-core-api.md) - rather than the frontend guessing
// at axios internals (api.defaults.baseURL), which caused the iframe to
// resolve to the wrong URL and load core's own SPA fallback recursively
// instead of the static app.
const express = require('express');
const manifest = require('../../module.manifest.json');
const resolvePandda2InspectConfig = require('../config/pandda2InspectConfig');

module.exports = function buildRouter(coreApi) {
  const router = express.Router();

  // GET /api/pandda2inspect/config - any authenticated user
  router.get('/config', coreApi.authenticateToken, (req, res) => {
    const { appDir } = resolvePandda2InspectConfig(coreApi);
    const appPath = `${coreApi.apiBasePath}${manifest.mountPath}/app/index.html`;
    res.json({ deployEnabled: Boolean(appDir), appPath });
  });

  return router;
};
