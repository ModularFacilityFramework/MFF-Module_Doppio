// Launches and tracks doppio-web sessions. Mirrors ABCFold's own SLURM
// submission pattern exactly: coreApi.callModule(token, 'slurm', 'POST',
// '/external/jobs', { body: { workDir, jobName } }) with workDir from
// coreApi.getUserWorkspacePath(req.user) - see
// docs/MFF-Core_module-core-api.md and docs/MFF-Module-SLURM_slurm-config.md
// for both contracts. The one thing SLURM's own external API can't give us
// is a live network endpoint for a still-running job - that's bridged via
// doppioSlurm.js's status-file handoff (see that file's own header comment).
//
// No DELETE/cancel route here on purpose: the SLURM module has no cancel
// route to call (see docs/MFF-Module-Doppio_config.md's "what this module
// does NOT do" section) - a session's SLURM wall-time (the time limit in Doppio
// setup) is its only lifecycle bound today. The frontend must not offer a
// cancel button for the same reason.
const express = require('express');
const path = require('path');
const manifest = require('../../module.manifest.json');
const doppioSlurm = require('../services/doppioSlurm');
const projects = require('../services/doppioProjects');
const doppioSettings = require('../services/doppioSettings');
const { BLOCKED_MESSAGE, appsOriginOf } = require('../services/liveViewGate');

const TERMINAL_FAILURE_STATES = ['FAILED', 'CANCELLED', 'TIMEOUT', 'OUT_OF_MEMORY', 'NODE_FAIL'];

// Never leak doppio's own token, the proxy ticket, or the raw compute-node
// host/port to the browser - the frontend only ever needs app_state to
// drive its polling UI, then hits POST /sessions/:id/proxy-ticket once
// running (see proxyRoutes.js).
function serializeSession(row) {
  return {
    id: row.id,
    jobName: row.job_name,
    projectId: row.project_id == null ? null : Number(row.project_id),
    inTemplate: !!row.project_is_template,
    appState: row.app_state,
    slurmJobId: row.slurm_job_id,
    slurmState: row.slurm_state,
    slurmReason: row.slurm_reason,
    exitCode: row.exit_code,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

module.exports = function buildSessionRouter(coreApi, cfg) {
  const router = express.Router();

  async function fetchOwnedSession(conn, id, ownerId) {
    const rows = await conn.query('SELECT * FROM doppio_sessions WHERE id = ?', [id]);
    const session = rows[0];
    if (!session) return { session: null, status: 404 };
    if (Number(session.owner_id) !== Number(ownerId)) return { session: null, status: 403 };
    return { session, status: 200 };
  }

  // Re-checks SLURM job state and the workDir status file for a
  // non-terminal session, rate-limited by cfg.statusPollIntervalMs
  // so GET /sessions/:id polling from the frontend doesn't hammer either
  // SLURM's own API or the shared filesystem on every request.
  async function refreshSession(conn, session, authHeader) {
    if (['failed', 'ended'].includes(session.app_state)) return session;
    const elapsedMs = Date.now() - new Date(session.updated_at).getTime();
    if (elapsedMs < cfg.statusPollIntervalMs) return session;

    let slurmState = session.slurm_state;
    let slurmReason = session.slurm_reason;
    let exitCode = session.exit_code;
    if (session.slurm_job_id) {
      const result = await coreApi.callModule(authHeader, 'slurm', 'GET', `/external/jobs/${session.slurm_job_id}`);
      if (result.ok && result.data) {
        slurmState = result.data.state || slurmState;
        slurmReason = result.data.reason || slurmReason;
        exitCode = result.data.exitCode != null ? result.data.exitCode : exitCode;
      }
    }

    const status = await doppioSlurm.pollStatusFile(session.work_dir);
    let appState = session.app_state;
    let lastError = session.last_error;
    let host = session.host;
    let port = session.port;

    if (status.state === 'running') {
      appState = 'running';
      host = status.host;
      port = status.port;
    } else if (status.state === 'error') {
      appState = 'failed';
      lastError = status.error;
    } else if (session.app_state === 'running' && slurmState === 'COMPLETED') {
      appState = 'ended';
    } else if (TERMINAL_FAILURE_STATES.includes(slurmState)) {
      appState = 'failed';
      lastError = lastError || `SLURM job ended (${slurmState}${slurmReason ? `: ${slurmReason}` : ''}) before doppio-web became ready`;
    } else if (slurmState === 'COMPLETED') {
      appState = 'failed';
      lastError = lastError || 'SLURM job completed without doppio-web ever becoming ready';
    } else if (slurmState === 'RUNNING') {
      appState = 'starting';
    }

    // UI give-up point, not a scancel - if the job's still occupying a
    // SLURM allocation but never produced a usable session within
    // cfg.statusPollTimeoutMs, stop asking the user to wait.
    if (!['running', 'failed', 'ended'].includes(appState)) {
      const ageMs = Date.now() - new Date(session.created_at).getTime();
      if (ageMs > cfg.statusPollTimeoutMs) {
        appState = 'failed';
        lastError = lastError || 'Timed out waiting for the session to become ready';
      }
    }

    const updated = { ...session, slurm_state: slurmState, slurm_reason: slurmReason, exit_code: exitCode, app_state: appState, last_error: lastError, host, port };
    await conn.query(
      `UPDATE doppio_sessions SET slurm_state=?, slurm_reason=?, exit_code=?, app_state=?, last_error=?, host=?, port=? WHERE id=?`,
      [slurmState, slurmReason, exitCode, appState, lastError, host, port, session.id]
    );
    return updated;
  }

  router.post('/sessions', coreApi.authenticateToken, async (req, res) => {
    // First: nothing is created or sent to SLURM for a session nobody can open.
    if (!appsOriginOf(coreApi)) return res.status(403).json({ error: BLOCKED_MESSAGE });
    const jobName = typeof req.body.jobName === 'string' ? req.body.jobName : null;
    const check = await projects.checkCanRun(coreApi, req.user, req.body.projectId);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    const workspace = await coreApi.getUserWorkspacePath(req.user);
    if (!workspace.active) {
      return res.status(400).json({ error: 'No workspace available', reason: workspace.reason });
    }

    const conn = await coreApi.pool.getConnection();
    let sessionId;
    try {
      // Read first: if the settings cannot be read, no session is created.
      const jobCfg = doppioSettings.jobConfig(cfg, await doppioSettings.loadSettings(conn));
      const insertResult = await conn.query(
        'INSERT INTO doppio_sessions (owner_id, project_id, job_name, work_dir, app_state) VALUES (?, ?, ?, ?, ?)',
        [req.user.id, check.projectId, jobName, '', 'submitting']
      );
      sessionId = insertResult.insertId;

      const workDir = path.join(workspace.path, cfg.workdirSubdir, String(sessionId));
      const baseUrlPath = `${coreApi.apiBasePath}${manifest.mountPath}/sessions/${sessionId}/proxy/`;
      const token = doppioSlurm.generateToken();

      await conn.query('UPDATE doppio_sessions SET work_dir=?, token=? WHERE id=?', [workDir, token, sessionId]);
      await doppioSlurm.writeSubmitScript({ workDir, jobName, token, baseUrlPath, cfg: jobCfg });

      const result = await coreApi.callModule(req.headers.authorization, 'slurm', 'POST', '/external/jobs', { body: { workDir, jobName: `doppio-${sessionId}` } });
      if (!result.ok) {
        await conn.query('UPDATE doppio_sessions SET app_state=?, last_error=? WHERE id=?', ['failed', result.error || `SLURM submission failed (${result.status})`, sessionId]);
      } else {
        await conn.query('UPDATE doppio_sessions SET app_state=?, slurm_job_id=? WHERE id=?', ['queued', result.data && result.data.jobId, sessionId]);
      }

      const rows = await conn.query('SELECT * FROM doppio_sessions WHERE id = ?', [sessionId]);
      const projectWarning = await projects.syncProjectItem(coreApi, conn, rows[0], req.headers.authorization);
      res.status(201).json({ ...serializeSession(rows[0]), projectWarning });
    } catch (err) {
      if (sessionId) {
        await conn.query('UPDATE doppio_sessions SET app_state=?, last_error=? WHERE id=?', ['failed', err.message, sessionId]).catch(() => {});
      }
      res.status(500).json({ error: 'Failed to launch session', message: err.message });
    } finally {
      conn.release();
    }
  });

  // The caller's own sessions; ?projectId= narrows to one project, which the
  // caller must still be able to read.
  router.get('/sessions', coreApi.authenticateToken, async (req, res) => {
    let projectId = null;
    if (req.query.projectId !== undefined) {
      const check = await projects.checkCanRead(coreApi, req.user, req.query.projectId);
      if (!check.ok) return res.status(check.status).json({ error: check.error });
      projectId = check.projectId;
    }
    const conn = await coreApi.pool.getConnection();
    try {
      const rows = projectId === null
        ? await conn.query('SELECT * FROM doppio_sessions WHERE owner_id = ? ORDER BY created_at DESC', [req.user.id])
        : await conn.query('SELECT * FROM doppio_sessions WHERE owner_id = ? AND project_id = ? ORDER BY created_at DESC', [req.user.id, projectId]);
      res.json(rows.map(serializeSession));
    } catch (err) {
      res.status(500).json({ error: 'Failed to list sessions', message: err.message });
    } finally {
      conn.release();
    }
  });

  router.get('/sessions/:id', coreApi.authenticateToken, async (req, res) => {
    const conn = await coreApi.pool.getConnection();
    try {
      const { session, status } = await fetchOwnedSession(conn, req.params.id, req.user.id);
      if (!session) return res.status(status).json({ error: status === 403 ? 'Not your session' : 'Unknown session' });

      const refreshed = await refreshSession(conn, session, req.headers.authorization);
      const projectWarning = await projects.syncProjectItem(coreApi, conn, refreshed, req.headers.authorization);
      res.json({ ...serializeSession(refreshed), projectWarning });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch session', message: err.message });
    } finally {
      conn.release();
    }
  });

  return router;
};
