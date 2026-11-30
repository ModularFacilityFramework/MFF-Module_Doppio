// This module's own tab content - the component passed to
// registerDashboardTab in frontend/index.js. core's ProjectTabs is the top
// layer (one tab per project); each project tab lists the caller's own Doppio
// sessions in it and shows the selected one, driving a session state machine
// against backend/routes/sessionRoutes.js:
//   no active session           -> "Launch" button -> POST /sessions
//   submitting/queued/starting  -> polled waiting UI (GET /sessions/:id)
//   running                     -> POST /sessions/:id/proxy-ticket, then
//                                   an iframe at the ticketed proxy URL
// No cancel button - the SLURM module has no cancel route to call (see
// docs/MFF-Module-Doppio_config.md), so a session's SLURM wall-time is its
// only lifecycle bound today.
import React, { useCallback, useEffect, useState } from 'react';
import { usePageState } from '../pageState';
import { useSortedTable, getSortHeader } from '../tableSort';
import { formatDateTime } from '../formatDate';

const POLL_INTERVAL_MS = 3000;
const TERMINAL_STATES = ['failed', 'ended'];
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;
const isActive = session => !TERMINAL_STATES.includes(session.appState);
const isSavedSelection = value => value === null || Number.isInteger(value);

const wrapStyle = { padding: '20px' };
const loadingStyle = { textAlign: 'center', padding: '20px' };
const errorStyle = { textAlign: 'center', padding: '20px', color: 'red', backgroundColor: '#ffeeee', borderRadius: '4px', margin: '10px 0' };
const statusLineStyle = { fontSize: '13px', color: '#666', marginBottom: '12px' };
const warningStyle = { fontSize: '12px', color: '#856404', backgroundColor: '#fff3cd', border: '1px solid #ffc107', borderRadius: '4px', padding: '8px 12px', marginBottom: '12px' };
const launchButtonStyle = { padding: '8px 16px', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '14px', backgroundColor: '#007bff' };
const tableWrapperStyle = { border: '1px solid #ddd', borderRadius: '4px', overflow: 'auto', margin: '12px 0' };
const tableStyle = { width: '100%', borderCollapse: 'collapse' };
const theadStyle = { backgroundColor: '#f8f9fa' };
const thStyle = { padding: '12px', textAlign: 'left', borderBottom: '1px solid #ddd', fontSize: '13px' };
const tdStyle = { padding: '12px', textAlign: 'left', borderBottom: '1px solid #eee', fontSize: '13px' };
const selectedRowStyle = { backgroundColor: '#e7f1ff' };
const linkButtonStyle = { padding: 0, background: 'none', border: 'none', color: '#007bff', cursor: 'pointer', fontSize: '13px', textDecoration: 'underline' };

const sessionName = session => session.jobName || `Doppio session ${session.id}`;
const COLUMNS = {
  name: sessionName,
  status: session => session.appState,
  slurmJob: { value: session => session.slurmJobId, type: 'number' },
  created: { value: session => session.createdAt, type: 'date' }
};

// The caller's sessions in one project. Keyed by project id from DoppioTab, so
// switching project tab starts from a clean state (and stops the old polling).
function ProjectSessions({ coreApi, selection }) {
  const { api } = coreApi;
  const { ProjectTask } = coreApi.ui;
  const { projectId } = selection;
  // undefined = still loading
  const [sessions, setSessions] = useState(undefined);
  // The chosen session of this project, kept per user; null (or one that no
  // longer exists) falls back to the active one, else the newest.
  const [savedId, setSavedId] = usePageState(coreApi, `doppio.sessions.selected:${projectId}`, null, isSavedSelection);
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const [launching, setLaunching] = useState(false);

  const table = useSortedTable(coreApi, sessions || [], COLUMNS, { rememberAs: 'doppio.sessions.table' });
  const SortHeader = getSortHeader(coreApi);

  const list = sessions || [];
  const activeSession = list.find(isActive) || null;
  const session = list.find(s => s.id === savedId) || activeSession || list[0] || null;

  const putSession = useCallback(updated => {
    setSessions(previous => {
      const current = previous || [];
      return current.some(s => s.id === updated.id)
        ? current.map(s => (s.id === updated.id ? updated : s))
        : [updated, ...current];
    });
  }, []);

  // Lists this project's sessions on mount, so an active one is resumed rather
  // than launched twice after a page reload.
  useEffect(() => {
    let live = true;
    api.get('/doppio/sessions', { params: { projectId } })
      .then(res => { if (live) setSessions(res.data || []); })
      .catch(err => { if (live) { setError(errorText(err)); setSessions([]); } });
    return () => { live = false; };
  }, [api, projectId]);

  // Polls every session that hasn't reached a final state.
  const activeIds = list.filter(isActive).map(s => s.id).join(',');
  useEffect(() => {
    if (!activeIds) return undefined;
    let live = true;
    const timer = setInterval(() => {
      activeIds.split(',').forEach(id => {
        api.get(`/doppio/sessions/${id}`)
          .then(res => { if (live) putSession(res.data); })
          .catch(err => { if (live) setError(errorText(err)); });
      });
    }, POLL_INTERVAL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [api, activeIds, putSession]);

  // Once running, mint a proxy ticket and build the iframe URL off the
  // same axios instance's own baseURL - core's own real coreApi.api client
  // (see docs/MFF-Core_module-core-api.md) - the reliable source for the
  // absolute path the browser can actually reach.
  const runningId = session && session.appState === 'running' ? session.id : null;
  useEffect(() => {
    setTicket(null);
    if (runningId === null) return undefined;
    let live = true;
    api.post(`/doppio/sessions/${runningId}/proxy-ticket`)
      .then(res => {
        const base = api.defaults.baseURL || '';
        if (live) setTicket({ id: runningId, url: `${base}/doppio/sessions/${runningId}/proxy/?ticket=${res.data.ticket}` });
      })
      .catch(err => { if (live) setError(errorText(err)); });
    return () => { live = false; };
  }, [api, runningId]);

  function handleLaunch() {
    if (!selection.canCreate) return;
    setLaunching(true);
    setError('');
    api.post('/doppio/sessions', { projectId })
      .then(res => { putSession(res.data); setSavedId(res.data.id); })
      .catch(err => setError(errorText(err)))
      .finally(() => setLaunching(false));
  }

  function selectSession(id) {
    setError('');
    setSavedId(id);
  }

  if (sessions === undefined) return <div style={loadingStyle}>Loading...</div>;

  const waiting = session && isActive(session) && session.appState !== 'running';

  return (
    <div style={wrapStyle}>
      {error && <div style={errorStyle}>{error}</div>}
      {!activeSession && !selection.isTemplate && (
        <ProjectTask selection={selection}>
          <button style={launchButtonStyle} onClick={handleLaunch} disabled={launching || !selection.canCreate}>
            {launching ? 'Launching...' : 'Launch Doppio session'}
          </button>
        </ProjectTask>
      )}
      {list.length === 0 && <div style={loadingStyle}>You have no Doppio session in this project.</div>}
      {list.length > 0 && (
        <div style={tableWrapperStyle}>
          <table style={tableStyle}>
            <thead style={theadStyle}>
              <tr>
                <SortHeader table={table} column="name" label="Session" style={thStyle}>Session</SortHeader>
                <SortHeader table={table} column="status" label="Status" style={thStyle}>Status</SortHeader>
                <SortHeader table={table} column="slurmJob" label="SLURM job" style={thStyle}>SLURM job</SortHeader>
                <SortHeader table={table} column="created" label="Created" style={thStyle}>Created</SortHeader>
              </tr>
            </thead>
            <tbody>
              {table.rows.map(row => (
                <tr key={row.id} style={session && row.id === session.id ? selectedRowStyle : undefined}>
                  <td style={tdStyle}>
                    <button style={linkButtonStyle} onClick={() => selectSession(row.id)} aria-current={!!session && row.id === session.id}>{sessionName(row)}</button>
                  </td>
                  <td style={tdStyle}>{row.appState}</td>
                  <td style={tdStyle}>{row.slurmJobId}</td>
                  <td style={tdStyle}>{formatDateTime(row.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {session && session.projectWarning && <div style={warningStyle}>{session.projectWarning}</div>}
      {session && (
        <div style={statusLineStyle}>
          {sessionName(session)} - status: {session.appState}
          {session.slurmState ? ` (SLURM: ${session.slurmState}${session.slurmReason ? ` - ${session.slurmReason}` : ''})` : ''}
          {session.lastError ? ` — ${session.lastError}` : ''}
        </div>
      )}
      {waiting && <div style={loadingStyle}>Waiting for Doppio to start...</div>}
      {ticket && ticket.id === runningId && (
        <>
          {/* doppio-web's 3D viewer needs a cross-origin isolated page, which a
              frame inside core's page never is. */}
          <div style={statusLineStyle}>
            <a href={ticket.url} target="_blank" rel="noopener noreferrer">Open Doppio in a new tab</a> - needed for its 3D viewer.
          </div>
          <iframe src={ticket.url} title="Doppio" style={{ width: '100%', height: '80vh', border: 'none' }} />
        </>
      )}
    </div>
  );
}

// Every session runs in a Science project. core's ProjectTabs picks and
// remembers the project; the server decides again who may launch in it.
function DoppioTab({ coreApi }) {
  const { ProjectTabs, ProjectTask } = coreApi.ui || {};
  if (!ProjectTabs || !ProjectTask) return <div style={errorStyle}>Doppio needs a newer mff-core with project support.</div>;

  return (
    <ProjectTabs rememberAs="doppio.sessions" moduleId="doppio">
      {selection => (selection.ready && selection.projectId
        ? <ProjectSessions key={selection.projectId} coreApi={coreApi} selection={selection} />
        : null)}
    </ProjectTabs>
  );
}

export default DoppioTab;
