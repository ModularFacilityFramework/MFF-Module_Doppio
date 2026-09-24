// This module's top-level content - the component passed to
// registerDashboardTab in frontend/index.js. Renders inside core's own
// Dashboard content wrapper, which already applies the outer page
// padding/background. Renders DoppioTab directly - its own session state
// machine controls what shows.
import React from 'react';
import DoppioTab from './DoppioTab';

function Dashboard({ coreApi }) {
  return <DoppioTab coreApi={coreApi} />;
}

export default Dashboard;
