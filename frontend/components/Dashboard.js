// This module's one window - the component passed to registerDashboardTab in
// frontend/index.js. Renders inside core's own Dashboard content wrapper, which
// already applies the outer page padding/background. Its own tabs: the sessions
// (DoppioTab) and Doppio setup (PageAccessTab). Whoever can open the window sees
// both; setup is read-only for those who may not change it.
import React from 'react';
import DoppioTab from './DoppioTab';
import PageAccessTab from './PageAccessTab';
import { usePageState } from '../pageState';

const TABS = [
  { key: 'sessions', label: 'Sessions', Component: DoppioTab },
  { key: 'setup', label: 'Doppio setup', Component: PageAccessTab }
];
const isTabKey = value => TABS.some(tab => tab.key === value);

const tabBarStyle = { display: 'flex', borderBottom: '1px solid #dee2e6', marginBottom: '20px', backgroundColor: '#f8f9fa' };
const tabStyle = { padding: '10px 20px', cursor: 'pointer', fontSize: '14px', backgroundColor: 'transparent', border: 'none' };
const activeTabStyle = { ...tabStyle, backgroundColor: '#ffffff', border: '1px solid #dee2e6', borderBottom: '2px solid #007bff', fontWeight: 'bold' };

function Dashboard({ coreApi }) {
  // The chosen tab, kept per user; an unknown saved value falls back to Sessions.
  const [savedKey, setSavedKey] = usePageState(coreApi, 'doppio.view', TABS[0].key, isTabKey);
  const active = TABS.find(tab => tab.key === savedKey) || TABS[0];

  return (
    <div>
      <div style={tabBarStyle} role="tablist">
        {TABS.map(tab => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={tab.key === active.key}
            style={tab.key === active.key ? activeTabStyle : tabStyle}
            onClick={() => setSavedKey(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <active.Component coreApi={coreApi} />
    </div>
  );
}

export default Dashboard;
