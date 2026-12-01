// Doppio setup: how Doppio is run here, and when an unused one stops. Only
// developers see the server's details and change the setting; the server
// (backend/routes/settingsRoutes.js) decides and checks every value. Unsaved edits are kept per user (CLAUDE.md, "Page state
// persistence").
import React, { useCallback, useEffect, useState } from 'react';
import { usePageState } from '../pageState';

const DRAFT_KEY = 'doppio.settings.draft';
const isDraft = value => value == null || (typeof value === 'object' && !Array.isArray(value));
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;

const IDLE_CHOICES = [
  ['0', 'Never'],
  ['1', 'After 1 hour without use'],
  ['4', 'After 4 hours without use'],
  ['12', 'After 12 hours without use'],
  ['24', 'After 24 hours without use'],
  ['72', 'After 72 hours without use']
];

const loadingStyle = { textAlign: 'center', padding: '20px' };
const errorStyle = { color: 'red', backgroundColor: '#ffeeee', borderRadius: '4px', padding: '8px 12px', margin: '10px 0', fontSize: '13px' };
const hintStyle = { fontSize: '12px', color: '#856404', backgroundColor: '#fff3cd', border: '1px solid #ffc107', borderRadius: '4px', padding: '8px 12px', margin: '0 0 12px' };
const rowStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px', marginBottom: '10px' };
const labelStyle = { width: '180px', fontSize: '13px' };
const controlStyle = { width: '420px', maxWidth: '100%', padding: '5px 8px', fontSize: '13px', border: '1px solid #ced4da', borderRadius: '4px', boxSizing: 'border-box' };
const noteStyle = { fontSize: '12px', color: '#666' };
const textStyle = { fontSize: '13px', maxWidth: '760px' };
const buttonStyle = { padding: '5px 10px', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', backgroundColor: '#007bff', marginRight: '8px' };
const discardButtonStyle = { ...buttonStyle, backgroundColor: '#6c757d' };
const savedChipStyle = { display: 'inline-block', padding: '2px 6px', borderRadius: '3px', fontSize: '11px', color: 'white', backgroundColor: '#28a745' };
const draftChipStyle = { display: 'inline-block', padding: '2px 6px', borderRadius: '3px', fontSize: '11px', color: '#856404', backgroundColor: '#fff3cd', border: '1px solid #ffc107' };

// The saved draft reduced to fields that exist and differ from the saved
// settings; null when nothing is left.
function changesIn(draft, settings) {
  if (!draft) return null;
  const changed = Object.keys(settings).filter(key => typeof draft[key] === 'string' && draft[key] !== settings[key]);
  return changed.length ? Object.fromEntries(changed.map(key => [key, draft[key]])) : null;
}

function ServerSettings({ coreApi }) {
  const { api } = coreApi;
  // undefined = still loading, null = could not be loaded
  const [loaded, setLoaded] = useState(undefined);
  const [draft, setDraft, resetDraft] = usePageState(coreApi, DRAFT_KEY, null, isDraft);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(() => api.get('/doppio/settings')
    .then(res => setLoaded(res.data))
    .catch(err => { setError(errorText(err)); setLoaded(null); }), [api]);

  useEffect(() => { load(); }, [load]);

  if (loaded === undefined) return <div style={loadingStyle}>Loading...</div>;
  if (loaded === null) return <div style={errorStyle}>{error}</div>;

  const { settings, canEdit, server } = loaded;
  const intro = (
    <p style={textStyle}>
      Doppio runs on the MFF server as your own account there, the one with the same name as your MFF user name. Everyone who is given the
      Doppio module (Setup → Preferences → Modules → Access) can start their own.
    </p>
  );
  if (!canEdit) return intro;
  const changes = changesIn(draft, settings);
  const values = { ...settings, ...changes };

  function change(key, value) {
    setSaved(false);
    setError('');
    setDraft(changesIn({ ...values, [key]: value }, settings));
  }

  function discard() {
    setError('');
    resetDraft();
  }

  function save() {
    setSaving(true);
    setError('');
    api.put('/doppio/settings', { settings: changes })
      .then(() => load())
      .then(() => { resetDraft(); setSaved(true); })
      .catch(err => setError(errorText(err)))
      .finally(() => setSaving(false));
  }

  return (
    <div>
      {intro}
      <div style={rowStyle}>
        <span style={labelStyle}>Doppio folder</span>
        <span style={textStyle}>{server.folder || 'not set'}</span>
        <span style={noteStyle}>Set on the server (MODULE_DOPPIO_PATH).</span>
      </div>
      {server.folderProblem && <div style={errorStyle}>Doppio folder: {server.folderProblem}</div>}
      <div style={rowStyle}>
        <span style={labelStyle}>Launcher on the server</span>
        <span style={textStyle}>{server.launcherProblem ? 'not usable' : 'installed'}</span>
        <span style={noteStyle}>The sudo rule that goes with it can only be checked by starting Doppio.</span>
      </div>
      {server.launcherProblem && <div style={errorStyle}>Launcher: {server.launcherProblem}</div>}
      <div style={rowStyle}>
        <label style={labelStyle} htmlFor="doppio-idle">Stop an unused Doppio</label>
        <select id="doppio-idle" style={controlStyle} value={values.idleStopHours} onChange={event => change('idleStopHours', event.target.value)}>
          {IDLE_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <span style={noteStyle}>Not while a job Doppio started on this server is still running.</span>
      </div>
      <p style={noteStyle}>
        A restart of MFF&apos;s server, including one after a module update, can end Doppio and the jobs it is running on this server itself.
        Jobs sent to a cluster queue are not affected.
      </p>
      {error && <div style={errorStyle}>{error}</div>}
      <div>
        <button type="button" style={buttonStyle} onClick={save} disabled={saving || !changes}>{saving ? 'Saving...' : 'Save'}</button>
        {changes && <button type="button" style={discardButtonStyle} onClick={discard} disabled={saving}>Discard changes</button>}
        {saved && !changes && <span style={savedChipStyle}>Saved</span>}
        {changes && <span style={draftChipStyle}>Unsaved changes</span>}
      </div>
    </div>
  );
}

export default ServerSettings;
