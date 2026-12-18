// The "Doppio" tab: the user's own Doppio server - Start, Stop, and Doppio's own
// web interface in a frame once it is running (backend/routes/serverRoutes.js).
// The frame's address comes from POST /sessions/:id/proxy-ticket and is never on
// MFF's own web address; while MFF has no separate address for Doppio, a notice
// says so and nothing is started.
import React, { useCallback, useEffect, useState } from 'react';

const STARTING_POLL_MS = 3000;
const RUNNING_POLL_MS = 15000;
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;
const isActive = server => !!server && (server.state === 'starting' || server.state === 'running');

// Colours are core's (coreApi.theme.color).
function makeStyles(color) {
  const loadingStyle = { textAlign: 'center', padding: '8px' };
  const errorStyle = { color: color.danger, backgroundColor: color.surfaceAlt, border: `1px solid ${color.danger}`, borderRadius: '4px', padding: '8px 12px', margin: '0 0 8px', fontSize: '13px' };
  const warningStyle = { fontSize: '13px', color: color.ink, backgroundColor: color.surfaceAlt, border: `1px solid ${color.statusWarn}`, borderRadius: '4px', padding: '8px 12px', margin: '0 0 8px' };
  const barStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 14px', marginBottom: '8px', fontSize: '13px' };
  const noteStyle = { fontSize: '12px', color: color.inkMuted };
  const linkStyle = { fontSize: '13px', border: `1px solid ${color.line}`, backgroundColor: color.surfaceAlt, borderRadius: '4px', padding: '8px 12px', margin: '0 0 8px' };
  const commandStyle = { display: 'block', fontSize: '12px', padding: '6px 8px', margin: '6px 0', backgroundColor: color.surface, border: `1px solid ${color.line}`, borderRadius: '4px', overflowWrap: 'anywhere', userSelect: 'all' };
  const buttonStyle = { padding: '6px 14px', color: color.surface, border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '13px', backgroundColor: color.brand };
  const stopButtonStyle = { ...buttonStyle, backgroundColor: color.danger };
  const secondButtonStyle = { ...buttonStyle, backgroundColor: color.inkMuted };
  const disabledStyle = { opacity: 0.5, cursor: 'default' };
  const frameStyle = { width: '100%', height: '80vh', border: `1px solid ${color.line}`, borderRadius: '4px', backgroundColor: color.surface };
  return { loadingStyle, errorStyle, warningStyle, barStyle, noteStyle, linkStyle, commandStyle, buttonStyle, stopButtonStyle, secondButtonStyle, disabledStyle, frameStyle };
}

// Doppio's scripts must never run on MFF's own web address.
function isSeparateAddress(url) {
  try {
    return new URL(url, window.location.origin).origin !== window.location.origin;
  } catch (err) {
    return false;
  }
}
const NOT_SEPARATE = 'Doppio was not given a web address of its own, so it is not shown.';
// allow-same-origin means Doppio's own address (it keeps its cookie there);
// without allow-top-navigation it cannot take the MFF page elsewhere.
// A tab opened from Doppio (a job's file, a documentation link) must not carry
// this sandbox over: the browser refuses a sandboxed tab any page that sends a
// strict opener policy, as core's apps address does. A job's file stays
// sandboxed by its own reply header (backend/services/doppioSandbox.js).
const FRAME_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals';
// MFF cannot see into the frame, so it cannot tell whether Doppio holds unsaved work.
const HOLD_REASON = 'Doppio is open on this page. Reloading loads it again, and anything not saved in Doppio is lost.';

const STATE_TEXT = { starting: 'Doppio is starting...', running: 'Doppio is running.', stopped: 'Doppio is stopped.', failed: 'Doppio did not start.' };

function DoppioTab({ coreApi }) {
  const { api } = coreApi;
  const { HelpIcon, HelpTip } = coreApi.ui;
  const { loadingStyle, errorStyle, warningStyle, barStyle, noteStyle, linkStyle, commandStyle, buttonStyle, stopButtonStyle, secondButtonStyle, disabledStyle, frameStyle } = makeStyles(coreApi.theme.color);
  // A tip from the "doppio" group of tips.md around its field or button.
  const tip = (tipKey, anchor, children) => <HelpTip module="doppio" tab="doppio" tipKey={tipKey} anchor={anchor}>{children}</HelpTip>;
  // undefined = still loading
  const [info, setInfo] = useState(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [ticket, setTicket] = useState(null);
  // Raised to ask for a new address, which loads Doppio again.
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

  const canOpen = !!(info && info.liveView.available);
  const runningId = state === 'running' ? server.id : null;
  useEffect(() => {
    setTicket(null);
    if (runningId === null || !canOpen) return undefined;
    let live = true;
    api.post(`/doppio/sessions/${runningId}/proxy-ticket`)
      .then(res => {
        if (!live) return;
        if (isSeparateAddress(res.data.url)) setTicket({ id: runningId, url: res.data.url, reload });
        else setError(NOT_SEPARATE);
      })
      .catch(err => { if (live) setError(errorText(err)); });
    return () => { live = false; };
  }, [api, runningId, canOpen, reload]);

  // True exactly while Doppio's frame is on the page.
  const shown = !!ticket && ticket.id === runningId;
  coreApi.useHoldReload(shown, HOLD_REASON);

  function act(action, label) {
    setBusy(label);
    setError('');
    api.post(`/doppio/server/${action}`)
      .then(() => refresh())
      .catch(err => setError(errorText(err)))
      .finally(() => setBusy(''));
  }

  if (info === undefined) return <div style={loadingStyle}>Loading...</div>;
  if (info === null) return <div style={errorStyle}>{error}</div>;

  const active = isActive(server);
  const blocked = info.startBlockedReason;
  const link = !active && info.link;
  const startedAt = active ? coreApi.dates.formatDateTime(server.startedAt) : '';
  const endedAt = !active && server ? coreApi.dates.formatDateTime(server.endedAt) : '';

  return (
    <div>
      {error && <div style={errorStyle}>{error}</div>}
      {!active && blocked && <div style={warningStyle} role="alert">{blocked}</div>}
      {link && (
        <div style={linkStyle}>
          <div>
            Once only: sign in to the server as <strong>{link.username}</strong>, open a terminal, run this command, then press <strong>Check again</strong>.
          </div>
          <code style={commandStyle}>{link.command}</code>
          <div style={noteStyle}>Run only the command shown on your own Doppio page, never one somebody sends you.</div>
          <button type="button" style={secondButtonStyle} onClick={() => { setError(''); refresh(); }}>Check again</button>
        </div>
      )}
      {active && !canOpen && <div style={warningStyle} role="alert">{info.liveView.reason}</div>}
      <div style={barStyle}>
        <span role="status">{tip('status', 'start-and-stop', <span>{state ? STATE_TEXT[state] : 'You have not started Doppio yet.'}</span>)}</span>
        {startedAt && tip('started', 'start-and-stop', <span style={noteStyle}>Started {startedAt}</span>)}
        {endedAt && tip('ended', 'stopping', <span style={noteStyle}>Ended {endedAt}</span>)}
        {!active && tip('start', 'start-and-stop', (
          <button type="button" style={blocked || busy ? { ...buttonStyle, ...disabledStyle } : buttonStyle} onClick={() => act('start', 'start')} disabled={!!blocked || !!busy}>
            {busy === 'start' ? 'Starting...' : 'Start Doppio'}
          </button>
        ))}
        {active && tip('stop', 'start-and-stop', (
          <button type="button" style={stopButtonStyle} onClick={() => act('stop', 'stop')} disabled={!!busy}>
            {busy === 'stop' ? 'Stopping...' : 'Stop Doppio'}
          </button>
        ))}
        {shown && tip('reload', 'working', <button type="button" style={secondButtonStyle} onClick={() => { setError(''); setReload(count => count + 1); }}>Reload Doppio</button>)}
        <HelpIcon module="doppio" page="doppio" label="Doppio" />
      </div>
      {!active && server && server.message && <div style={state === 'failed' ? errorStyle : noteStyle}>{server.message}</div>}
      {active && (
        <p style={noteStyle}>
          Updating or restarting MFF can end Doppio and the jobs it is running on this server itself. Jobs sent to a cluster queue are not affected.
        </p>
      )}
      {shown && (
        <iframe key={ticket.url} src={ticket.url} title="Doppio" sandbox={FRAME_SANDBOX} style={frameStyle} />
      )}
    </div>
  );
}

export default DoppioTab;
