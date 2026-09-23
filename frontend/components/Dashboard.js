// This module's top-level content - the component passed to
// registerDashboardTab in frontend/index.js. Renders inside core's own
// Dashboard content wrapper, which already applies the outer page
// padding/background. Renders the embedded app (PanddaInspectTab) directly
// - PANDDA2INSPECT_APP_URL config controls what shows.
import React from 'react';
import PanddaInspectTab from './PanddaInspectTab';

function Dashboard({ coreApi }) {
  return <PanddaInspectTab coreApi={coreApi} />;
}

export default Dashboard;
