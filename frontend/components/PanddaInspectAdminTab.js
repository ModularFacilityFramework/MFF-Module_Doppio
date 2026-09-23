// Staff-only "pull latest + rebuild" trigger for the embedded app's checkout
// at PANDDA2INSPECT_APP_DIR (see backend/routes/deployRoutes.js). This tab
// is only ever reachable by staff - Dashboard.js pushes it the same way it
// already does for PageAccessTab, gated on canManageUsers - the backend
// route enforces developer/administrator independently regardless.
import React, { useEffect, useState } from 'react';

const loadingStyle = { textAlign: 'center', padding: '20px' };
const emptyStyle = { padding: '20px', color: '#999', fontStyle: 'italic', border: '1px solid #ddd', borderRadius: '4px' };
const buttonStyle = (disabled) => ({
  padding: '5px 10px',
  color: 'white',
  border: 'none',
  borderRadius: '4px',
  cursor: disabled ? 'default' : 'pointer',
  fontSize: '12px',
  backgroundColor: '#007bff',
  opacity: disabled ? 0.6 : 1
});
const outputStyle = (success) => ({
  marginTop: '10px',
  padding: '12px',
  border: '1px solid #ddd',
  borderRadius: '4px',
  backgroundColor: success ? '#f8f9fa' : '#ffeeee',
  color: success ? '#333' : 'red',
  fontSize: '12px',
  whiteSpace: 'pre-wrap',
  maxHeight: '300px',
  overflow: 'auto'
});

function PanddaInspectAdminTab({ coreApi }) {
  const { api } = coreApi;
  const [deployEnabled, setDeployEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [deploying, setDeploying] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.get('/pandda2inspect/config')
      .then(res => setDeployEnabled(res.data.deployEnabled))
      .finally(() => setLoading(false));
  }, [api]);

  const handleDeploy = () => {
    setDeploying(true);
    setResult(null);
    api.post('/pandda2inspect/deploy')
      .then(res => setResult(res.data))
      .catch(err => setResult(err.response?.data || { success: false, output: err.message }))
      .finally(() => setDeploying(false));
  };

  if (loading) return <div style={loadingStyle}>Loading...</div>;

  if (!deployEnabled) {
    return (
      <div style={emptyStyle}>
        Update is not configured. Ask an administrator to set PANDDA2INSPECT_APP_DIR.
      </div>
    );
  }

  return (
    <div>
      <button onClick={handleDeploy} disabled={deploying} style={buttonStyle(deploying)}>
        {deploying ? 'Updating...' : 'Update app'}
      </button>
      {result && <pre style={outputStyle(result.success)}>{result.output}</pre>}
    </div>
  );
}

export default PanddaInspectAdminTab;
