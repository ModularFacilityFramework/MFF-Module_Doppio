// Module entry point. mff-core's auto-loader (App_frontend/src/core/moduleLoader.js)
// finds this file and calls register(coreApi) once at app startup - see
// docs/MFF-Core_module-core-api.md for the full coreApi contract. This file is the ONLY place
// this module's frontend talks to core.
//
// registerDashboardTab + sidebarEntry: true is the default (see
// docs/MFF-Core_module-ui-guide.md) - one call gives a sidebar button AND a
// Dashboard tab together, landing on the real tab bar with this tab already
// selected. registerMenuPage (a fully separate page, outside Dashboard
// entirely) is only for content that genuinely can't live in Dashboard's
// shared tab bar - not the case here, so this module doesn't use it.
//
// `position` is this module's own default (lower sorts first; core's own
// tabs publish 5/10/15, so 11/12 below land in that gap) - an admin can
// override it per deployment without touching this code, via
// MODULE_DOPPIO_DASHBOARD_POSITION in App_backend/.env; core applies that
// itself, no config of our own needed for it.
import Dashboard from './components/Dashboard';
import SetupTab from './components/SetupTab';
import manifest from '../module.manifest.json';

export function register(coreApi) {
  coreApi.registerDashboardTab(manifest.id, {
    key: manifest.id,
    label: manifest.label,
    component: () => <Dashboard coreApi={coreApi} />,
    position: 11,
    sidebarEntry: true
  });

  coreApi.registerDashboardTab(manifest.id, {
    key: `${manifest.id}-setup`,
    label: 'Doppio setup',
    component: () => <SetupTab coreApi={coreApi} />,
    position: 12
  });
}
