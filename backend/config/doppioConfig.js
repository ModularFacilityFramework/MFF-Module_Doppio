// This module's own config keys, declared in module.manifest.json's
// `config` array and read back via the one coreApi.getModuleConfig() call
// backend/index.js already makes (docs/MFF-Core_env-policy.md - one
// mechanism for everything a module needs, database credentials included,
// no separate path for "non-database" settings). Takes the already-resolved
// config object, not coreApi itself, so that single call stays the only one.
//
// SLURM_TIME is the only thing that ends a doppio-web session today - the
// SLURM module has no cancel route (see
// docs/MFF-Module-SLURM_slurm-config.md), so a session's wall-clock time
// limit is its real lifecycle bound. Keep it conservative.
function resolveDoppioConfig(cfg) {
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
