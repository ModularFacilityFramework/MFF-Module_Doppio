-- This module's own tables. No migrations, ever - this file is the single
-- source of truth for this module's schema, edited directly (same rule as
-- mff-core's own App_backend/install/schema.sql). Every table MUST be
-- prefixed with module.manifest.json's tablePrefix ("pandda2inspect_").

CREATE TABLE IF NOT EXISTS pandda2inspect_things (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  owner_id BIGINT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_owner_id (owner_id)
  -- No FK to setup_users(id) here on purpose: this file also runs standalone
  -- against dev/db/dev-setup.js's throwaway <id>_dev database, which has no
  -- setup_users table at all. Add the FK back in when installing into a real
  -- core database if you want it enforced there (core's own schema.sql
  -- pattern shows the FK syntax to copy).
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Backs PageAccessTab.js / pageAccessRoutes.js: which roles can see which of
-- this module's own tabs. A row's presence means that role has access to
-- that page_key - no row for a page means nobody but staff (who bypass this
-- check entirely via checkRole in pageAccessRoutes.js) can see it.
CREATE TABLE IF NOT EXISTS pandda2inspect_page_access (
  page_key VARCHAR(100) NOT NULL,
  role VARCHAR(50) NOT NULL,
  PRIMARY KEY (page_key, role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Audit trail for POST /deploy (backend/routes/deployRoutes.js) - every
-- git-pull-and-rebuild attempt against PANDDA2INSPECT_APP_DIR, success or
-- failure.
CREATE TABLE IF NOT EXISTS pandda2inspect_deploy_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  triggered_by BIGINT NOT NULL,
  success TINYINT(1) NOT NULL,
  output MEDIUMTEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  KEY idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
