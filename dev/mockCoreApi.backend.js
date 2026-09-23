require('dotenv').config({ path: require('path').join(__dirname, '.env.dev') });
const mariadb = require('mariadb');

function authenticateToken(req, res, next) {
  const rolesHeader = req.headers['x-mock-roles'];
  req.user = {
    id: 1,
    username: 'devuser',
    roles: rolesHeader ? rolesHeader.split(',').map(r => r.trim()) : ['developer']
  };
  next();
}
const authenticateTokenFromHeaderOrQuery = authenticateToken;

function checkRole(allowedRoles) {
  return (req, res, next) => {
    const roles = (req.user && req.user.roles) || [];
    const ok = roles.includes('developer') || roles.some(r => allowedRoles.includes(r));
    if (!ok) return res.status(403).json({ error: 'Insufficient permissions' });
    next();
  };
}

const pool = mariadb.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'example_dev',
  connectionLimit: 5,
  bigIntAsNumber: true,
  insertIdAsNumber: true
});

const FIXTURE_ROLES = ['developer', 'administrator', 'facility_manager', 'facility_staff', 'user'];
const FIXTURE_USERS = [
  { id: 1, username: 'devuser', email: 'devuser@example.test', first_name: 'Dev', last_name: 'User', status: 'active', roles: ['developer'] },
  { id: 2, username: 'admin1', email: 'admin1@example.test', first_name: 'Admin', last_name: 'One', status: 'active', roles: ['administrator'] },
  { id: 3, username: 'staff1', email: 'staff1@example.test', first_name: 'Staff', last_name: 'One', status: 'active', roles: ['facility_staff'] }
];
async function listRoles() { return FIXTURE_ROLES; }
async function listUsers() { return FIXTURE_USERS; }

async function callModule(token, moduleId, method, path, opts) {
  return { ok: false, status: 404, data: null, error: `Module '${moduleId}' not installed` };
}

async function getUserWorkspacePath(user) {
  return { active: true, path: `/mock/workspace/${user.id}`, reason: null };
}

// Mirrors real core's coreApi.getModuleConfig() (docs/MFF-Core_module-core-api.md):
// no argument, reads this module's own MODULE_PANDDA2INSPECT_* keys straight
// from process.env (dotenv.config()'d from .env.dev above), prefix stripped.
// Real core binds this to the calling module's id automatically; this
// harness only ever serves one module, so the prefix is just hardcoded.
function getModuleConfig() {
  const prefix = 'MODULE_PANDDA2INSPECT_';
  const cfg = {};
  for (const key of Object.keys(process.env)) {
    if (key.startsWith(prefix)) cfg[key.slice(prefix.length)] = process.env[key];
  }
  return cfg;
}

module.exports = {
  authenticateToken,
  authenticateTokenFromHeaderOrQuery,
  checkRole,
  listRoles,
  listUsers,
  getUserWorkspacePath,
  callModule,
  getModuleConfig,
  pool,
  apiBasePath: '/api',
  config: {
    apiBasePath: '/api',
    appName: 'Module Dev Harness',
    bannerTitle: 'Module Dev Harness',
    superuserRole: 'developer',
    nodeEnv: 'development'
  }
};
