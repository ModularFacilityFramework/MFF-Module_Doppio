// The "Doppio" tab: the user's own Doppio server - Start, Stop, and Doppio's own
// web interface once it is running, shown by core's embedded program
// (coreApi.ui.EmbeddedApp; the backend side is services/embeddedDoppio.js).
// While MFF has no separate address for Doppio, a notice says so and nothing is
// started.
import React, { useCallback, useEffect, useState } from 'react';

const STARTING_POLL_MS = 3000;
const RUNNING_POLL_MS = 15000;
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;
const isActive = server => !!server && (server.state === 'starting' || server.state === 'running');

// MFF cannot see into the frame, so it cannot tell whether Doppio holds unsaved work.
const HOLD_REASON = 'Doppio is open on this page. Reloading loads it again, and anything not saved in Doppio is lost.';

const STATE_TEXT = { starting: 'Doppio is starting...', running: 'Doppio is running.', stopped: 'Doppio is stopped.', failed: 'Doppio did not start.' };

function DoppioTab({ coreApi }) {
  const { api } = coreApi;
  const { HelpIcon, HelpTip } = coreApi.ui;
  // A tip from the "doppio" group of tips.md around its field or button.
  const tip = (tipKey, anchor, children) => <HelpTip module="doppio" tab="doppio" tipKey={tipKey} anchor={anchor}>{children}</HelpTip>;
  // undefined = still loading
  const [info, setInfo] = useState(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  // Raised to load Doppio again.
  const [reload, setReload] = useState(0);

  const refresh = useCallback(() => api.get('/doppio/server')
    .then(res => { setInfo(res.data); return res.data; })
    .catch(err => { setError(errorText(err)); setInfo(previous => previous || null); }), [api]);

  useEffect(() => { refresh(); }, [refresh]);

  const server = info ? info.server : null;
  const state = server ? server.state : null;
  const pollMs = (state === 'starting' && STARTING_POLL_MS) || (state === 'running' && RUNNING_POLL_MS) || 0;
  useEffect(() => {
    if (!pollMs) return undefined;
    const timer = setInterval(refresh, pollMs);
    return () => clearInterval(timer);
  }, [pollMs, refresh]);

  // True exactly while Doppio's frame is on the page.
  const canOpen = !!(info && info.liveView.available);
  const shown = canOpen && state === 'running';
  coreApi.useHoldReload(shown, HOLD_REASON);

  function act(action, label) {
    setBusy(label);
    setError('');
    api.post(`/doppio/server/${action}`)
      .then(() => refresh())
      .catch(err => setError(errorText(err)))
      .finally(() => setBusy(''));
  }

  if (info === undefined) return <div className="mff-loading">Loading...</div>;
  if (info === null) return <div className="mff-error">{error}</div>;

  const active = isActive(server);
  const blocked = info.startBlockedReason;
  const startedAt = active ? coreApi.dates.formatDateTime(server.startedAt) : '';
  const endedAt = !active && server ? coreApi.dates.formatDateTime(server.endedAt) : '';

  return (
    <div>
      {error && <div className="mff-error">{error}</div>}
      {!active && blocked && <div className="mff-warning" role="alert">{blocked}</div>}
      {active && !canOpen && <div className="mff-warning" role="alert">{info.liveView.reason}</div>}
      <div className="mff-toolbar">
        <span role="status">{tip('status', 'start-and-stop', <span>{state ? STATE_TEXT[state] : 'You have not started Doppio yet.'}</span>)}</span>
        {startedAt && tip('started', 'start-and-stop', <span className="mff-muted">Started {startedAt}</span>)}
        {endedAt && tip('ended', 'stopping', <span className="mff-muted">Ended {endedAt}</span>)}
        {!active && tip('start', 'start-and-stop', (
          <button type="button" className="mff-btn mff-btn-primary" onClick={() => act('start', 'start')} disabled={!!blocked || !!busy}>
            {busy === 'start' ? 'Starting...' : 'Start Doppio'}
          </button>
        ))}
        {active && tip('stop', 'start-and-stop', (
          <button type="button" className="mff-btn mff-btn-danger" onClick={() => act('stop', 'stop')} disabled={!!busy}>
            {busy === 'stop' ? 'Stopping...' : 'Stop Doppio'}
          </button>
        ))}
        {shown && tip('reload', 'working', <button type="button" className="mff-btn" onClick={() => { setError(''); setReload(count => count + 1); }}>Reload Doppio</button>)}
        <HelpIcon module="doppio" page="doppio" label="Doppio" />
      </div>
      {!active && server && server.message && <div className={state === 'failed' ? 'mff-error' : 'mff-muted'}>{server.message}</div>}
      {active && (
        <p className="mff-muted">
          Updating or restarting MFF can end Doppio and the jobs it is running on this server itself. Jobs sent to a cluster queue are not affected.
        </p>
      )}
      {shown && <coreApi.ui.EmbeddedApp key={reload} ticketPath="/doppio/app-ticket" title="Doppio" />}
    </div>
  );
}

export default DoppioTab;
