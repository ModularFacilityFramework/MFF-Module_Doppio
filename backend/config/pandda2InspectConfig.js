// Non-database config for this module, via coreApi.getModuleConfig() (see
// docs/MFF-Core_module-core-api.md) - core's own App_backend/.env,
// namespaced MODULE_PANDDA2INSPECT_*, prefix already stripped by core.
// Database credentials are a separate, still-legacy mechanism (module-local
// .env, see config/database.js) - not touched here.
// appDir doubles as: where the Update button runs git pull/build, and
// what backend/index.js serves at /app - the module serves its own
// build directly, so there's no separate admin-configured app URL.
function resolvePandda2InspectConfig(coreApi) {
  const cfg = coreApi.getModuleConfig();
  return {
    appDir: cfg.APP_DIR || null,
    gitlabUrl: cfg.GITLAB_URL || null,
    gitlabToken: cfg.GITLAB_TOKEN || null
  };
}

module.exports = resolvePandda2InspectConfig;
