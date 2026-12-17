// Everybody's running Doppio, for administrators and developers: whose it is,
// since when, and Stop (backend/routes/serverRoutes.js, which checks the role).
// No way to open one from here: it would work as that person's account.
import React, { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '../formatDate';
import { color } from '../theme';
import { getHelp } from '../help';

const POLL_MS = 15000;
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;

const COLUMNS = {
  owner: server => server.owner,
  since: { value: server => server.startedAt, type: 'date' }
};

const errorStyle = { color: color.danger, backgroundColor: color.surfaceAlt, border: `1px solid ${color.danger}`, borderRadius: '4px', padding: '8px 12px', margin: '0 0 8px', fontSize: '13px' };
const noteStyle = { fontSize: '12px', color: color.inkMuted };
const tableStyle = { borderCollapse: 'collapse', fontSize: '13px', color: color.ink, maxWidth: '100%' };
const headStyle = { textAlign: 'left', padding: '6px 12px', backgroundColor: color.surfaceAlt, borderBottom: `1px solid ${color.line}` };
const cellStyle = { padding: '6px 12px', borderBottom: `1px solid ${color.line}` };
const stopButtonStyle = { padding: '4px 10px', color: color.surface, border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', backgroundColor: color.danger };

function RunningList({ coreApi }) {
  const { api, useSortedRows } = coreApi;
  const { SortHeader } = coreApi.ui;
  const { HelpTip } = getHelp(coreApi);
  const tip = (tipKey, children) => <HelpTip module="doppio" tab="doppio" tipKey={tipKey} anchor="running">{children}</HelpTip>;
  // undefined = still loading, null = could not be loaded
  const [servers, setServers] = useState(undefined);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stopping, setStopping] = useState(null);
  const table = useSortedRows(servers || [], COLUMNS, { rememberAs: 'doppio.setup.running', defaultSort: { column: 'since', direction: 'desc' } });

  const load = useCallback(() => api.get('/doppio/servers')
    .then(res => { setServers(res.data.servers); setError(''); })
    .catch(err => { setError(errorText(err)); setServers(previous => previous || null); }), [api]);

  useEffect(() => {
    load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  function stop(server) {
    setStopping(server.id);
    setNotice('');
    api.post(`/doppio/servers/${server.id}/stop`)
      .then(res => { if (res.data.warning) setNotice(`${server.owner}: ${res.data.warning}`); return load(); })
      .catch(err => setError(errorText(err)))
      .finally(() => setStopping(null));
  }

  if (servers === undefined) return <div style={noteStyle}>Loading...</div>;

  return (
    <div>
      {error && <div style={errorStyle}>{error}</div>}
      {notice && <div style={errorStyle}>{notice}</div>}
      {servers && !servers.length && <p style={noteStyle}>No Doppio is running.</p>}
      {servers && !!servers.length && (
        <table style={tableStyle}>
          <thead>
            <tr>
              <SortHeader table={table} column="owner" label="User" style={headStyle}>{tip('running_user', 'User')}</SortHeader>
              <SortHeader table={table} column="since" label="Running since" style={headStyle}>{tip('running_since', 'Running since')}</SortHeader>
              <th style={headStyle}>{tip('running_stop', 'Stop')}</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map(server => (
              <tr key={server.id}>
                <td style={cellStyle}>{server.owner}</td>
                <td style={cellStyle}>{formatDateTime(server.startedAt)}{server.state === 'starting' ? ' (starting)' : ''}</td>
                <td style={cellStyle}>
                  <button type="button" style={stopButtonStyle} onClick={() => stop(server)} disabled={stopping !== null}>
                    {stopping === server.id ? 'Stopping...' : 'Stop'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default RunningList;
