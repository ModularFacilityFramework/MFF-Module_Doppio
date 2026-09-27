// This module's own tab content - the component passed to
// registerDashboardTab in frontend/index.js. Drives a session state
// machine against backend/routes/sessionRoutes.js:
//   no session / failed / ended -> "Launch" button -> POST /sessions
//   submitting/queued/starting  -> polled waiting UI (GET /sessions/:id)
//   running                     -> POST /sessions/:id/proxy-ticket, then
//                                   an iframe at the ticketed proxy URL
// No cancel button - the SLURM module has no cancel route to call (see
// docs/MFF-Module-Doppio_config.md), so a session's SLURM wall-time is its
// only lifecycle bound today.
import React, { useCallback, useEffect, useRef, useState } from 'react';

const POLL_INTERVAL_MS = 3000;
const TERMINAL_STATES = ['failed', 'ended'];

const wrapStyle = { padding: '20px' };
const loadingStyle = { textAlign: 'center', padding: '20px' };
const errorStyle = { textAlign: 'center', padding: '20px', color: 'red', backgroundColor: '#ffeeee', borderRadius: '4px', margin: '10px 0' };
const statusLineStyle = { fontSize: '13px', color: '#666', marginBottom: '12px' };
const launchButtonStyle = { padding: '8px 16px', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '14px', backgroundColor: '#007bff' };

function DoppioTab({ coreApi }) {
  const { api } = coreApi;
  // undefined = still loading the initial session list, null = no session
  const [session, setSession] = useState(undefined);
  const [ticketUrl, setTicketUrl] = useState(null);
  const [error, setError] = useState('');
  const [launching, setLaunching] = useState(false);
  const pollRef = useRef(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const refreshSession = useCallback((id) => {
    api.get(`/doppio/sessions/${id}`)
      .then(res => setSession(res.data))
      .catch(err => setError(err.message));
  }, [api]);

  const startPolling = useCallback((id) => {
    stopPolling();
    pollRef.current = setInterval(() => refreshSession(id), POLL_INTERVAL_MS);
  }, [refreshSession, stopPolling]);

  // On mount, resume the most recent session (if still active) rather than
  // always starting fresh - avoids double-submitting a job on page reload.
  useEffect(() => {
    api.get('/doppio/sessions')
      .then(res => {
        const latest = (res.data || [])[0] || null;
        setSession(latest);
        if (latest && !TERMINAL_STATES.includes(latest.appState)) startPolling(latest.id);
      })
      .catch(err => { setError(err.message); setSession(null); });
    return () => stopPolling();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (session && TERMINAL_STATES.includes(session.appState)) stopPolling();
  }, [session, stopPolling]);

  // Once running, mint a proxy ticket and build the iframe URL off the
  // same axios instance's own baseURL - core's own real coreApi.api client
  // (see docs/MFF-Core_module-core-api.md) - the reliable source for the
  // absolute path the browser can actually reach.
  useEffect(() => {
    if (!session) return;
    if (session.appState === 'running' && !ticketUrl) {
      api.post(`/doppio/sessions/${session.id}/proxy-ticket`)
        .then(res => {
          const base = api.defaults.baseURL || '';
          setTicketUrl(`${base}/doppio/sessions/${session.id}/proxy/?ticket=${res.data.ticket}`);
        })
        .catch(err => setError(err.message));
    } else if (session.appState !== 'running' && ticketUrl) {
      setTicketUrl(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session && session.id, session && session.appState]);

  function handleLaunch() {
    setLaunching(true);
    setError('');
    api.post('/doppio/sessions', {})
      .then(res => {
        setSession(res.data);
        startPolling(res.data.id);
      })
      .catch(err => setError(err.message))
      .finally(() => setLaunching(false));
  }

  if (session === undefined) return <div style={loadingStyle}>Loading...</div>;

  if (session && session.appState === 'running' && ticketUrl) {
    return <iframe src={ticketUrl} title="Doppio" style={{ width: '100%', height: '80vh', border: 'none' }} />;
  }

  const showLaunch = !session || TERMINAL_STATES.includes(session.appState);

  return (
    <div style={wrapStyle}>
      {error && <div style={errorStyle}>{error}</div>}
      {session && (
        <div style={statusLineStyle}>
          Status: {session.appState}
          {session.slurmState ? ` (SLURM: ${session.slurmState}${session.slurmReason ? ` - ${session.slurmReason}` : ''})` : ''}
          {session.lastError ? ` — ${session.lastError}` : ''}
        </div>
      )}
      {!showLaunch && <div style={loadingStyle}>Waiting for Doppio to start...</div>}
      {showLaunch && (
        <button style={launchButtonStyle} onClick={handleLaunch} disabled={launching}>
          {launching ? 'Launching...' : 'Launch Doppio session'}
        </button>
      )}
    </div>
  );
}

export default DoppioTab;
