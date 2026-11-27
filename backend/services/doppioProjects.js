// Doppio sessions belong to a Science project (docs/MFF-Module-Science_projects.md).
// Access checks go through coreApi.projects (fails closed); registering the
// session as a project item goes through Science's /external route, which needs
// "requires": ["science"] in the manifest.
const manifest = require('../../module.manifest.json');

const ITEM_TYPE = 'doppio_session';

function parseProjectId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function checkAccess(coreApi, user, rawProjectId, needWrite) {
  const projectId = parseProjectId(rawProjectId);
  if (projectId === null) return { ok: false, status: 400, error: 'Choose a project first' };
  if (!coreApi.projects) return { ok: false, status: 503, error: 'Projects need a newer mff-core' };

  const access = await coreApi.projects.access(user, projectId);
  if (!access.ok) return { ok: false, status: 403, error: access.error || 'Could not check your access to this project' };
  if (!access.can_read) return { ok: false, status: 404, error: 'Unknown project' };
  if (!needWrite) return { ok: true, projectId, project: access.project };

  if (!access.can_write) return { ok: false, status: 403, error: 'You have read-only access to this project' };
  // Archiving doesn't lower can_write, so it is refused separately.
  if (access.project && access.project.archived) return { ok: false, status: 409, error: 'This project is archived' };
  return { ok: true, projectId, project: access.project };
}

const checkCanRead = (coreApi, user, projectId) => checkAccess(coreApi, user, projectId, false);
const checkCanRun = (coreApi, user, projectId) => checkAccess(coreApi, user, projectId, true);

// Upserts the session as an item of its project whenever its state differs from
// what was last registered, so a failed attempt is retried on a later request.
// Never throws and never blocks the session itself: returns a warning string
// for the UI, or null.
async function syncProjectItem(coreApi, conn, session, authHeader) {
  if (session.project_id == null || session.project_item_state === session.app_state) return null;
  try {
    const result = await coreApi.callModule(authHeader, 'science', 'POST', `/external/projects/${Number(session.project_id)}/items`, {
      body: {
        item_type: ITEM_TYPE,
        item_id: String(session.id),
        title: session.job_name || `Doppio session ${session.id}`,
        status: session.app_state,
        // core's own link form for a Dashboard tab
        link: `/dashboard?tab=${manifest.id}`
      }
    });
    if (!result.ok) return `Could not record this session on its project: ${result.error || result.status}`;
    // updated_at is kept as is: it paces the SLURM status polling.
    await conn.query('UPDATE doppio_sessions SET project_item_state=?, updated_at=updated_at WHERE id=?', [session.app_state, session.id]);
    return null;
  } catch (err) {
    return `Could not record this session on its project: ${err.message}`;
  }
}

module.exports = { ITEM_TYPE, parseProjectId, checkCanRead, checkCanRun, syncProjectItem };
