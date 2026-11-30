// The "Doppio setup" tab: the job settings for new sessions, then which roles
// can see the Doppio page.
import React from 'react';
import JobSettings from './JobSettings';
import PageAccessTab from './PageAccessTab';

const headingStyle = { fontSize: '16px', margin: '0 0 10px' };
const sectionStyle = { marginBottom: '28px' };

function SetupTab({ coreApi }) {
  return (
    <div>
      <section style={sectionStyle}>
        <h3 style={headingStyle}>Job settings</h3>
        <JobSettings coreApi={coreApi} />
      </section>
      <section style={sectionStyle}>
        <h3 style={headingStyle}>Page access</h3>
        <PageAccessTab coreApi={coreApi} />
      </section>
    </div>
  );
}

export default SetupTab;
