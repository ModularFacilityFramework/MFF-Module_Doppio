// Non-database config for this module, via coreApi.getModuleConfig() (see
// docs/MFF-Core_module-core-api.md) - core's own App_backend/.env,
// namespaced MODULE_DOPPIO_*, prefix already stripped by core. Database
// credentials are a separate, still-legacy mechanism (module-local .env,
// see config/database.js) - not touched here.
//
// MODULE_DOPPIO_SLURM_TIME is the only thing that ends a doppio-web
// session today - the SLURM module has no cancel route (see
// docs/MFF-Module-SLURM_slurm-config.md), so a session's wall-clock time
// limit is its real lifecycle bound. Keep it conservative.
function resolveDoppioConfig(coreApi) {
  const cfg = coreApi.getModuleConfig();
  return {
    slurmPartition: cfg.SLURM_PARTITION || null,
    slurmGres: cfg.SLURM_GRES || null,
    slurmCpusPerTask: cfg.SLURM_CPUS_PER_TASK || '4',
    slurmMem: cfg.SLURM_MEM || '16G',
    slurmTime: cfg.SLURM_TIME || '04:00:00',
    loadCmd: cfg.LOAD_CMD || null,
    bin: cfg.BIN || 'doppio-web',
    workdirSubdir: cfg.WORKDIR_SUBDIR || 'doppio-sessions',
    startupTimeoutS: Number(cfg.STARTUP_TIMEOUT_S) || 120,
    statusPollIntervalMs: Number(cfg.STATUS_POLL_INTERVAL_MS) || 3000,
    statusPollTimeoutMs: Number(cfg.STATUS_POLL_TIMEOUT_MS) || 180000
  };
}

module.exports = resolveDoppioConfig;
