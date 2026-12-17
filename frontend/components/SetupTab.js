// The "Doppio setup" tab of the Doppio window: how Doppio is run on this server,
// and, for administrators and developers, everybody's running Doppio.
import React from 'react';
import ServerSettings from './ServerSettings';
import RunningList from './RunningList';
import { getHelp } from '../help';

const headingStyle = { fontSize: '14px', margin: '0 0 8px' };
const nextHeadingStyle = { ...headingStyle, marginTop: '20px' };

function SetupTab({ coreApi }) {
  const { HelpIcon } = getHelp(coreApi);
  const { userData } = coreApi.useAuth();
  const seesEveryone = coreApi.useRoles(userData).hasAnyRole(['administrator', 'developer']);
  return (
    <section>
      <h3 style={headingStyle}>Running Doppio <HelpIcon module="doppio" page="doppio" anchor="setup" label="Doppio setup" /></h3>
      <ServerSettings coreApi={coreApi} />
      {seesEveryone && (
        <div>
          <h3 style={nextHeadingStyle}>Running now <HelpIcon module="doppio" page="doppio" anchor="running" label="Running now" /></h3>
          <RunningList coreApi={coreApi} />
        </div>
      )}
    </section>
  );
}

export default SetupTab;
