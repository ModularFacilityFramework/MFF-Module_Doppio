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
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;
const TERMINAL_STATES = ['failed', 'ended'];

const wrapStyle = { padding: '20px' };
const loadingStyle = { textAlign: 'center', padding: '20px' };
const errorStyle = { textAlign: 'center', padding: '20px', color: 'red', backgroundColor: '#ffeeee', borderRadius: '4px', margin: '10px 0' };
const statusLineStyle = { fontSize: '13px', color: '#666', marginBottom: '12px' };
const launchButtonStyle = { padding: '8px 16px', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '14px', backgroundColor: '#007bff' };

const PICKER_KEY = 'doppio.sessions.project';
const pickerStyle = { marginBottom: '12px' };
const warningStyle = { fontSize: '12px', color: '#856404', backgroundColor: '#fff3cd', border: '1px solid #ffc107', borderRadius: '4px', padding: '8px 12px', marginBottom: '12px' };

// The session view of one project. Keyed by project id from DoppioTab, so
// switching project starts from a clean state (and stops the old polling).
function ProjectSessions({ coreApi, projectId, picker }) {
  const { api } = coreApi;
  // undefined = still loading the initial session list, null = no session
  const [session, setSession] = useState(undefined);
  const [ticketUrl, setTicketUrl] = useState(null);
  const [error, setError] = useState('');
  const [launching, setLaunching] = useState(false);
  const pollRef = useRef(null);
  // A reply arriving after the user switched project must not start polling again.
  const mountedRef = useRef(true);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const refreshSession = useCallback((id) => {
    api.get(`/doppio/sessions/${id}`)
      .then(res => setSession(res.data))
      .catch(err => setError(errorText(err)));
  }, [api]);

  const startPolling = useCallback((id) => {
    stopPolling();
    pollRef.current = setInterval(() => refreshSession(id), POLL_INTERVAL_MS);
  }, [refreshSession, stopPolling]);

  // On mount, resume this project's most recent session (if still active)
  // rather than always starting fresh - avoids double-submitting a job on
  // page reload.
  useEffect(() => {
    mountedRef.current = true;
    api.get('/doppio/sessions', { params: { projectId } })
      .then(res => {
        if (!mountedRef.current) return;
        const latest = (res.data || [])[0] || null;
        setSession(latest);
        if (latest && !TERMINAL_STATES.includes(latest.appState)) startPolling(latest.id);
      })
      .catch(err => { setError(errorText(err)); setSession(null); });
    return () => { mountedRef.current = false; stopPolling(); };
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
        .catch(err => setError(errorText(err)));
    } else if (session.appState !== 'running' && ticketUrl) {
      setTicketUrl(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session && session.id, session && session.appState]);

  function handleLaunch() {
    setLaunching(true);
    setError('');
    api.post('/doppio/sessions', { projectId })
      .then(res => {
        if (!mountedRef.current) return;
        setSession(res.data);
        startPolling(res.data.id);
      })
      .catch(err => setError(errorText(err)))
      .finally(() => setLaunching(false));
  }

  if (session === undefined) return <div style={wrapStyle}>{picker}<div style={loadingStyle}>Loading...</div></div>;

  if (session && session.appState === 'running' && ticketUrl) {
    return (
      <div>
        <div style={wrapStyle}>
          {picker}
          {session.projectWarning && <div style={warningStyle}>{session.projectWarning}</div>}
        </div>
        <iframe src={ticketUrl} title="Doppio" style={{ width: '100%', height: '80vh', border: 'none' }} />
      </div>
    );
  }

  const showLaunch = !session || TERMINAL_STATES.includes(session.appState);

  return (
    <div style={wrapStyle}>
      {picker}
      {error && <div style={errorStyle}>{error}</div>}
      {session && session.projectWarning && <div style={warningStyle}>{session.projectWarning}</div>}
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

// Every session runs in a Science project: pick one (write access needed -
// core's picker greys out read-only ones with the reason), then work in it.
// The picker remembers the choice per user through rememberAs.
function DoppioTab({ coreApi }) {
  const ProjectPicker = coreApi.ui && coreApi.ui.ProjectPicker;
  const [projectId, setProjectId] = useState(null);

  if (!ProjectPicker) return <div style={errorStyle}>Doppio needs a newer mff-core with project support.</div>;

  const picker = (
    <div style={pickerStyle}>
      <ProjectPicker mode="single" requireWrite rememberAs={PICKER_KEY} value={projectId} onChange={id => setProjectId(id || null)} />
    </div>
  );

  if (projectId === null) {
    return (
      <div style={wrapStyle}>
        {picker}
        <div style={loadingStyle}>Choose a project to launch or resume a Doppio session.</div>
      </div>
    );
  }
  return <ProjectSessions key={projectId} coreApi={coreApi} projectId={projectId} picker={picker} />;
}

export default DoppioTab;
