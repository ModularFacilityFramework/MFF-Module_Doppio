// The "Doppio setup" tab of the Doppio window: how Doppio is run on this server.
import React from 'react';
import ServerSettings from './ServerSettings';
import { getHelp } from '../help';

const headingStyle = { fontSize: '14px', margin: '0 0 8px' };

function SetupTab({ coreApi }) {
  const { HelpIcon } = getHelp(coreApi);
  return (
    <section>
      <h3 style={headingStyle}>Running Doppio <HelpIcon module="doppio" page="doppio" anchor="setup" label="Doppio setup" /></h3>
      <ServerSettings coreApi={coreApi} />
    </section>
  );
}

export default SetupTab;
