-- This module's own tables. No migrations, ever - this file is the single
-- source of truth for this module's schema, edited directly (same rule as
-- mff-core's own App_backend/install/schema.sql). Every table MUST be
-- prefixed with module.manifest.json's tablePrefix ("doppio_").

-- Backs PageAccessTab.js / pageAccessRoutes.js: which roles can see which of
-- this module's own tabs. A row's presence means that role has access to
-- that page_key - no row for a page means nobody but staff (who bypass this
-- check entirely via checkRole in pageAccessRoutes.js) can see it.
CREATE TABLE IF NOT EXISTS doppio_page_access (
  page_key VARCHAR(100) NOT NULL,
  role VARCHAR(50) NOT NULL,
  PRIMARY KEY (page_key, role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The job settings chosen in Doppio setup (partition, CPUs, memory, time limit,
-- GPUs), one row per setting; a missing row means the default
-- (services/doppioSettings.js).
CREATE TABLE IF NOT EXISTS doppio_settings (
  setting_key VARCHAR(50) NOT NULL,
  setting_value VARCHAR(255) NOT NULL,
  updated_by BIGINT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per launched doppio-web session. SLURM's own GET /external/jobs/:jobId
-- (coreApi.callModule) gives transient sacct-derived state on demand but has
-- no persistent store queryable by owner - this table is that store, plus
-- the host/port this module alone discovers via the status file
-- doppioSlurm.js's submit.sh writes into work_dir once doppio-web is
-- confirmed listening (SLURM itself never sees or touches that file).
-- No FK to setup_users(id) here on purpose - core's own schema can change;
-- owner_id is validated at the application layer (coreApi.authenticateToken
-- populates req.user), not enforced by the database.
CREATE TABLE IF NOT EXISTS doppio_sessions (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  job_name VARCHAR(255) NULL,
  work_dir VARCHAR(1024) NOT NULL,
  slurm_job_id BIGINT NULL,
  app_state ENUM('submitting','queued','starting','running','failed','ended') NOT NULL DEFAULT 'submitting',
  slurm_state VARCHAR(30) NULL,
  slurm_reason VARCHAR(255) NULL,
  exit_code INT NULL,
  host VARCHAR(255) NULL,
  port INT NULL,
  token VARCHAR(255) NULL,
  proxy_ticket VARCHAR(64) NULL,
  proxy_ticket_expires_at TIMESTAMP NULL,
  last_error TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- The Science project this session runs in. NULL only on rows created
  -- before sessions were project-based.
  project_id BIGINT NULL,
  -- The app_state last registered on the Science project item (NULL = not
  -- registered yet) - lets a failed registration be retried.
  project_item_state VARCHAR(20) NULL,
  -- 1 for a pre-projects session that was moved into Science's "Project
  -- template" project (read-only to its owner, updated through its own route).
  project_is_template TINYINT(1) NOT NULL DEFAULT 0,
  KEY idx_owner_id (owner_id),
  KEY idx_slurm_job_id (slurm_job_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
