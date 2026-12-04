// The "Doppio setup" tab of the Doppio window: how Doppio is run on this
// server, then the module's page ticks.
import React from 'react';
import ServerSettings from './ServerSettings';
import PageAccessTab from './PageAccessTab';
import { getHelp } from '../help';

const headingStyle = { fontSize: '14px', margin: '0 0 8px' };
const sectionStyle = { marginBottom: '16px' };

function SetupTab({ coreApi }) {
  const { HelpIcon, HelpTip } = getHelp(coreApi);
  return (
    <div>
      <section style={sectionStyle}>
        <h3 style={headingStyle}>Running Doppio <HelpIcon module="doppio" page="doppio" anchor="setup" label="Doppio setup" /></h3>
        <ServerSettings coreApi={coreApi} />
      </section>
      <section style={sectionStyle}>
        <h3 style={headingStyle}>
          <HelpTip module="doppio" tab="doppio" tipKey="page_access" anchor="setup-staff">Page access</HelpTip>{' '}
          <HelpIcon module="doppio" page="doppio" anchor="setup" label="Page access" />
        </h3>
        <PageAccessTab coreApi={coreApi} />
      </section>
    </div>
  );
}

export default SetupTab;
