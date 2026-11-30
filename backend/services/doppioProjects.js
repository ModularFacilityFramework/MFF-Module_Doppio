// Sessions launched by earlier versions belong to Science projects
// (docs/MFF-Module-Science_projects.md); those without one are still being
// moved into its "Project template" project (services/templateAdoption.js).
const manifest = require('../../module.manifest.json');

const ITEM_TYPE = 'doppio_session';
const TEMPLATE_BATCH = 200; // Science's per-call limit

function buildItem(session) {
  return {
    item_type: ITEM_TYPE,
    item_id: String(session.id),
    title: String(session.job_name || `Doppio session ${session.id}`).slice(0, 255),
    status: session.app_state,
    // core's own link form for a Dashboard tab
    link: `/dashboard?tab=${manifest.id}`
  };
}

// Items of the template project carry their owner: each user sees only theirs.
function buildTemplateItem(session) {
  const createdAt = session.created_at ? new Date(session.created_at).toISOString() : undefined;
  return { ...buildItem(session), created_by: Number(session.owner_id), created_at: createdAt };
}

module.exports = { ITEM_TYPE, TEMPLATE_BATCH, buildTemplateItem };
