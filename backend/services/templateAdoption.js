// Sessions created before Doppio was project-based have no project. They are
// moved into Science's "Project template" project
// (docs/MFF-Module-Science_projects.md). This runs on a retrying timer, not in
// register() itself: the server may not be listening yet, Science may not be
// ready (503 until an administrator exists), and the schema may not be applied.
// Each owner's sessions are sent acting as that owner (manifest
// "actsAsUsers"), so it never uses one user's identity for another's records.
const projects = require('./doppioProjects');

const FIRST_DELAY_MS = 15000;
const MAX_DELAY_MS = 60 * 60 * 1000;

async function adoptForOwner(coreApi, conn, ownerId, sessions) {
  const template = await coreApi.callModuleAsUser(ownerId, 'science', 'GET', '/external/template');
  if (!template.ok || !template.data || !template.data.id) throw new Error(template.error || `template lookup failed (${template.status})`);

  for (let from = 0; from < sessions.length; from += projects.TEMPLATE_BATCH) {
    const batch = sessions.slice(from, from + projects.TEMPLATE_BATCH);
    const result = await coreApi.callModuleAsUser(ownerId, 'science', 'POST', '/external/template/items', {
      body: { items: batch.map(projects.buildTemplateItem) }
    });
    if (!result.ok || !result.data || !result.data.project) throw new Error(result.error || `template items failed (${result.status})`);

    const skipped = new Map((result.data.skipped || []).map(item => [String(item.item_id), item]));
    for (const session of batch) {
      const skip = skipped.get(String(session.id));
      let values = null;
      if (!skip) values = [result.data.project.id, 1, session.app_state];
      // Science already has it elsewhere: follow Science.
      else if (skip.reason === 'in_another_project' && skip.project_id) values = [skip.project_id, 0, session.app_state];
      else console.warn(`doppio: session ${session.id} was not adopted: ${skip.error || skip.reason}`);
      if (values) {
        await conn.query(
          'UPDATE doppio_sessions SET project_id=?, project_is_template=?, project_item_state=?, updated_at=updated_at WHERE id=? AND project_id IS NULL',
          [...values, session.id]
        );
      }
    }
  }
}

// One pass over every owner with unadopted sessions. Returns how many sessions
// are still without a project.
async function adoptOnce(coreApi) {
  const conn = await coreApi.pool.getConnection();
  try {
    const rows = await conn.query('SELECT id, owner_id, job_name, app_state, created_at FROM doppio_sessions WHERE project_id IS NULL ORDER BY id');
    const byOwner = new Map();
    for (const row of rows) {
      const ownerId = Number(row.owner_id);
      if (!byOwner.has(ownerId)) byOwner.set(ownerId, []);
      byOwner.get(ownerId).push(row);
    }
    for (const [ownerId, sessions] of byOwner) {
      try {
        await adoptForOwner(coreApi, conn, ownerId, sessions);
      } catch (err) {
        console.warn(`doppio: could not adopt the sessions of user ${ownerId} into the Project template yet: ${err.message}`);
      }
    }
    const left = await conn.query('SELECT id FROM doppio_sessions WHERE project_id IS NULL');
    return left.length;
  } finally {
    conn.release();
  }
}

// Retries with a doubling delay until nothing is left (new sessions always
// have a project, so the set only shrinks). Never throws.
function startTemplateAdoption(coreApi, firstDelayMs = FIRST_DELAY_MS) {
  if (typeof coreApi.callModuleAsUser !== 'function') {
    console.warn('doppio: this mff-core has no callModuleAsUser - sessions without a project are not adopted');
    return;
  }
  const schedule = delay => {
    const timer = setTimeout(async () => {
      let left = null;
      try {
        left = await adoptOnce(coreApi);
      } catch (err) {
        console.warn(`doppio: Project template adoption failed: ${err.message}`);
      }
      if (left !== 0) schedule(Math.min(delay * 2, MAX_DELAY_MS));
    }, delay);
    if (timer.unref) timer.unref();
  };
  schedule(firstDelayMs);
}

module.exports = startTemplateAdoption;
module.exports.adoptOnce = adoptOnce;
