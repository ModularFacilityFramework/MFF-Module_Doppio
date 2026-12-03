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
// One registration only: the module's own tabs (Doppio, Doppio setup) are
// inside its window, see components/Dashboard.js - Doppio setup is not an entry
// in core's own menu. Core no longer uses `position` (the order of its
// Dashboard tabs is not a module's to set).
import Dashboard from './components/Dashboard';
import manifest from '../module.manifest.json';

export function register(coreApi) {
  coreApi.registerDashboardTab(manifest.id, {
    key: manifest.id,
    label: manifest.label,
    component: () => <Dashboard coreApi={coreApi} />,
    position: 11,
    sidebarEntry: true,
    // core >= 0.1.275: the menu symbol, and the page can go into Focus mode (an older core ignores both)
    icon: 'Dp',
    focus: true
  });
}
