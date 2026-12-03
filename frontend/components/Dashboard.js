// This module's one window - the component passed to registerDashboardTab in
// frontend/index.js. Renders inside core's own Dashboard content wrapper, which
// already applies the outer page padding/background. Its own tabs: Doppio itself
// (DoppioTab) and Doppio setup (SetupTab). Whoever can open the window sees
// both; setup only shows the details to those who may change them.
import React from 'react';
import DoppioTab from './DoppioTab';
import SetupTab from './SetupTab';
import { usePageState } from '../pageState';
import { color } from '../theme';

const TABS = [
  { key: 'sessions', label: 'Doppio', Component: DoppioTab },
  { key: 'setup', label: 'Doppio setup', Component: SetupTab }
];
const isTabKey = value => TABS.some(tab => tab.key === value);

const tabBarStyle = { display: 'flex', borderBottom: `1px solid ${color.line}`, marginBottom: '8px', backgroundColor: color.surfaceAlt };
const tabStyle = { padding: '6px 16px', cursor: 'pointer', fontSize: '14px', color: color.ink, backgroundColor: 'transparent', border: 'none' };
const activeTabStyle = { ...tabStyle, backgroundColor: color.surface, border: `1px solid ${color.line}`, borderBottom: `2px solid ${color.brand}`, fontWeight: 'bold' };

function Dashboard({ coreApi }) {
  // The chosen tab, kept per user; an unknown saved value falls back to Doppio.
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
