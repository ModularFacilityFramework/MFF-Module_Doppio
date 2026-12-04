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

-- The settings chosen in Doppio setup (when an unused Doppio stops), one row per
-- setting; a missing row means the default (services/doppioSettings.js).
CREATE TABLE IF NOT EXISTS doppio_settings (
  setting_key VARCHAR(50) NOT NULL,
  setting_value VARCHAR(255) NOT NULL,
  updated_by BIGINT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row for each time a user's Doppio server was started
-- (services/doppioServers.js). id is the :id in the proxy path. The token is
-- cleared when the server ends. No FK to setup_users(id) on purpose - core's
-- own schema can change; owner_id is validated by the application.
CREATE TABLE IF NOT EXISTS doppio_servers (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  -- The account on this server the Doppio runs as: the owner's MFF user name.
  unix_user VARCHAR(64) NULL,
  unix_uid BIGINT NULL,
  state ENUM('starting','running','stopped','failed') NOT NULL DEFAULT 'starting',
  work_dir VARCHAR(1024) NOT NULL,
  pid INT NULL,
  -- The process's start time from /proc, which tells it from a later process
  -- given the same pid.
  pid_start VARCHAR(32) NULL,
  port INT NULL,
  -- The socket Doppio listens on, as /proc/net/tcp numbers it.
  port_inode VARCHAR(32) NULL,
  token VARCHAR(255) NULL,
  proxy_ticket VARCHAR(64) NULL,
  proxy_ticket_expires_at DATETIME(3) NULL,
  last_error TEXT NULL,
  started_at DATETIME(3) NOT NULL,
  last_used_at DATETIME(3) NULL,
  ended_at DATETIME(3) NULL,
  KEY idx_owner_id (owner_id),
  KEY idx_state (state)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The code that links an MFF user to their account on the server: Doppio starts
-- there only once that account's owner has put this code in their own file
-- (launcher/doppio-launch). One per MFF user, made when first needed.
CREATE TABLE IF NOT EXISTS doppio_account_links (
  owner_id BIGINT PRIMARY KEY,
  code CHAR(64) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Sessions launched through SLURM by earlier versions. Nothing adds to it now;
-- it stays as the record behind their Science project items, which
-- services/templateAdoption.js may still need to register.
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
