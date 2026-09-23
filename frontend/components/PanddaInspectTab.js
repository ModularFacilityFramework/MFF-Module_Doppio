// Renders the embedded app in an iframe. The app is served directly by
// this module's own backend (backend/index.js's static mount at /app) -
// the src is the absolute path GET /config computes and returns
// (backend-side, off coreApi.apiBasePath - the reliable source), not
// something guessed at client-side. See MFF-Module-Pandda2Inspect_config.md.
import React, { useEffect, useState } from 'react';

const loadingStyle = { textAlign: 'center', padding: '20px' };
const errorStyle = { textAlign: 'center', padding: '20px', color: 'red', backgroundColor: '#ffeeee', borderRadius: '4px', margin: '10px 0' };
const emptyStyle = { padding: '20px', color: '#999', fontStyle: 'italic', border: '1px solid #ddd', borderRadius: '4px' };

function PanddaInspectTab({ coreApi }) {
  const { api } = coreApi;
  // undefined = still loading, null = loaded but not configured
  const [appPath, setAppPath] = useState(undefined);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/pandda2inspect/config')
      .then(res => setAppPath(res.data.deployEnabled ? res.data.appPath : null))
      .catch(err => { setError(err.message); setAppPath(null); });
  }, [api]);

  if (appPath === undefined) return <div style={loadingStyle}>Loading...</div>;
  if (error) return <div style={errorStyle}>{error}</div>;
  if (!appPath) {
    return (
      <div style={emptyStyle}>
        PanDDA2 Inspect is not configured. Ask an administrator to set PANDDA2INSPECT_APP_DIR and build it (Update App tab).
      </div>
    );
  }

  return (
    <iframe
      src={appPath}
      title="PanDDA2 Inspect"
      style={{ width: '100%', height: '80vh', border: 'none' }}
    />
  );
}

export default PanddaInspectTab;
