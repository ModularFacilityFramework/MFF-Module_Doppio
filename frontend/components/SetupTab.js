// The "Doppio setup" tab of the Doppio window: how Doppio is started on this
// server, then which roles can see the Doppio page.
import React from 'react';
import ServerSettings from './ServerSettings';
import PageAccessTab from './PageAccessTab';

const headingStyle = { fontSize: '16px', margin: '0 0 10px' };
const sectionStyle = { marginBottom: '28px' };

function SetupTab({ coreApi }) {
  return (
    <div>
      <section style={sectionStyle}>
        <h3 style={headingStyle}>Starting Doppio</h3>
        <ServerSettings coreApi={coreApi} />
      </section>
      <section style={sectionStyle}>
        <h3 style={headingStyle}>Page access</h3>
        <PageAccessTab coreApi={coreApi} />
      </section>
    </div>
  );
}

export default SetupTab;
