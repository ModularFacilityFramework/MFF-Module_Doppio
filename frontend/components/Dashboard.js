// This module's one window - the component passed to registerDashboardTab in
// frontend/index.js. Renders inside core's own Dashboard content wrapper, which
// already applies the outer page padding/background. Its own tabs: Doppio itself
// (DoppioTab) and Doppio setup (SetupTab). Setup is a page declared in
// module.manifest.json: core's Access page decides who gets it.
import React from 'react';
import DoppioTab from './DoppioTab';
import SetupTab from './SetupTab';
import manifest from '../../module.manifest.json';

const TABS = [
  { key: 'sessions', label: 'Doppio', Component: DoppioTab },
  { key: 'setup', label: 'Doppio setup', Component: SetupTab, page: 'setup' }
];
const isTabKey = value => TABS.some(tab => tab.key === value);

function Dashboard({ coreApi }) {
  // The chosen tab, kept per user; an unknown saved value falls back to Doppio.
  const [savedKey, setSavedKey] = coreApi.usePageState('doppio.view', TABS[0].key, isTabKey);
  const wanted = TABS.find(tab => tab.key === savedKey) || TABS[0];
  // pages: the declared pages this user has (null: nothing declared to hide).
  const { loading, pages } = coreApi.useModuleAccess(manifest.id);
  const tabs = TABS.filter(tab => !tab.page || pages === null || pages.includes(tab.page));
  // Wait before showing a saved page tab. The Doppio tab never waits, so its
  // frame is not taken down while core asks again.
  if (loading && wanted.page) return null;
  const active = tabs.includes(wanted) ? wanted : TABS[0];

  return (
    <div>
      {tabs.length > 1 && (
        <div className="mff-tabs" role="tablist">
          {tabs.map(tab => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={tab.key === active.key}
              className="mff-tab"
              onClick={() => setSavedKey(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      <active.Component coreApi={coreApi} />
    </div>
  );
}

export default Dashboard;
