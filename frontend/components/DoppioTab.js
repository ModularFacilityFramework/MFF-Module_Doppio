// The "Doppio" tab: opening it starts the person's own Doppio, or reuses the one
// already running, and then shows Doppio filling the page through core's embedded
// program (coreApi.ui.EmbeddedApp; the backend side is services/embeddedDoppio.js).
// There is no Start or Stop button. A fault is shown here as its plain message.
import React, { useCallback, useEffect, useState } from 'react';

const STARTING_POLL_MS = 3000;
const RUNNING_POLL_MS = 15000;
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;

// MFF cannot see into the frame, so it cannot tell whether Doppio holds unsaved work.
const HOLD_REASON = 'Doppio is open on this page. Reloading loads it again, and anything not saved in Doppio is lost.';

function DoppioTab({ coreApi }) {
  const { api } = coreApi;
  const { HelpIcon } = coreApi.ui;
  // null = nothing heard yet
  const [server, setServer] = useState(null);
  const [error, setError] = useState('');
  // false once the server says Doppio's pages cannot be served now
  const [canOpen, setCanOpen] = useState(true);
  const [reason, setReason] = useState('');

  // On opening: start Doppio, or get the one already up (the server does either).
  useEffect(() => {
    let gone = false;
    api.post('/doppio/server/start')
      .then(res => { if (!gone) setServer(res.data.server); })
      .catch(err => { if (!gone) setError(errorText(err)); });
    return () => { gone = true; };
  }, [api]);

  const refresh = useCallback(() => api.get('/doppio/server')
    .then(res => {
      setServer(res.data.server);
      setCanOpen(res.data.liveView.available);
      setReason(res.data.liveView.reason || '');
    })
    .catch(err => setError(errorText(err))), [api]);

  const state = server ? server.state : null;
  const pollMs = (state === 'starting' && STARTING_POLL_MS) || (state === 'running' && RUNNING_POLL_MS) || 0;
  useEffect(() => {
    if (!pollMs) return undefined;
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, refresh]);

  // True exactly while Doppio's frame is on the page.
  const shown = state === 'running' && canOpen && !error;
  coreApi.useHoldReload(shown, HOLD_REASON);

  if (!canOpen) return <div className="mff-error" role="alert">{reason}</div>;
  if (error) return <div className="mff-error" role="alert">{error}</div>;
  if (!server || state === 'starting') return <div className="mff-loading" role="status">Starting Doppio...</div>;
  if (state !== 'running') {
    return (
      <div className="mff-error" role="alert">
        {server.message || 'Doppio is not running.'} Open this page again to start it.
      </div>
    );
  }

  return (
    <div>
      <div className="mff-toolbar">
        <HelpIcon module="doppio" page="doppio" label="Doppio" />
      </div>
      <coreApi.ui.EmbeddedApp ticketPath="/doppio/app-ticket" title="Doppio" />
    </div>
  );
}

export default DoppioTab;
