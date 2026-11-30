// Doppio setup: what every new session's SLURM job asks for. The server
// (backend/routes/settingsRoutes.js) says who may change it and checks every
// value. Unsaved edits are kept per user (CLAUDE.md, "Page state persistence").
import React, { useEffect, useState } from 'react';
import { usePageState } from '../pageState';

const DRAFT_KEY = 'doppio.settings.draft';
const isDraft = value => value == null || (typeof value === 'object' && !Array.isArray(value));
const errorText = err => (err.response && err.response.data && err.response.data.error) || err.message;

const TEXT_FIELDS = [
  { key: 'cpusPerTask', label: 'CPUs' },
  { key: 'mem', label: 'Memory', hint: 'for example 16G' },
  { key: 'time', label: 'Time limit', hint: 'hours:minutes:seconds or days-hours:minutes:seconds. A session ends when it is reached.' },
  { key: 'gres', label: 'GPUs / generic resources', hint: 'optional, for example gpu:1' }
];

const loadingStyle = { textAlign: 'center', padding: '20px' };
const errorStyle = { color: 'red', backgroundColor: '#ffeeee', borderRadius: '4px', padding: '8px 12px', margin: '10px 0', fontSize: '13px' };
const hintStyle = { fontSize: '12px', color: '#856404', backgroundColor: '#fff3cd', border: '1px solid #ffc107', borderRadius: '4px', padding: '8px 12px', display: 'inline-block', margin: '0 0 12px' };
const rowStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '4px 12px', marginBottom: '10px' };
const labelStyle = { width: '180px', fontSize: '13px' };
const controlStyle = { width: '260px', maxWidth: '100%', padding: '5px 8px', fontSize: '13px', border: '1px solid #ced4da', borderRadius: '4px', boxSizing: 'border-box' };
const noteStyle = { fontSize: '12px', color: '#666' };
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

function JobSettings({ coreApi }) {
  const { api } = coreApi;
  // undefined = still loading, null = could not be loaded
  const [loaded, setLoaded] = useState(undefined);
  const [draft, setDraft, resetDraft] = usePageState(coreApi, DRAFT_KEY, null, isDraft);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    api.get('/doppio/settings')
      .then(res => { if (live) setLoaded(res.data); })
      .catch(err => { if (live) { setError(errorText(err)); setLoaded(null); } });
    return () => { live = false; };
  }, [api]);

  if (loaded === undefined) return <div style={loadingStyle}>Loading...</div>;
  if (loaded === null) return <div style={errorStyle}>{error}</div>;

  const { settings, partitions, partitionsError, canEdit } = loaded;
  const changes = canEdit ? changesIn(draft, settings) : null;
  const values = { ...settings, ...changes };
  const defaultPartition = partitions.find(p => p.isDefault);
  const listed = !values.partition || partitions.some(p => p.name === values.partition);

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
      .then(res => { setLoaded({ ...loaded, settings: res.data.settings }); resetDraft(); setSaved(true); })
      .catch(err => setError(errorText(err)))
      .finally(() => setSaving(false));
  }

  return (
    <div>
      {!canEdit && <p style={hintStyle}>Read-only - only developers and administrators can change these.</p>}
      <p style={noteStyle}>Used by every session launched after saving.</p>
      <div style={rowStyle}>
        <label style={labelStyle} htmlFor="doppio-partition">Partition</label>
        <select id="doppio-partition" style={controlStyle} value={values.partition} disabled={!canEdit} onChange={event => change('partition', event.target.value)}>
          <option value="">{defaultPartition ? `Cluster default (${defaultPartition.name})` : 'Cluster default'}</option>
          {partitions.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          {!listed && <option value={values.partition}>{values.partition}</option>}
        </select>
      </div>
      {partitionsError && <div style={errorStyle}>Could not get the partitions from SLURM: {partitionsError}</div>}
      {!partitionsError && !listed && <div style={errorStyle}>SLURM no longer reports a partition called {values.partition}. New sessions will fail until another is chosen.</div>}
      {TEXT_FIELDS.map(field => (
        <div key={field.key} style={rowStyle}>
          <label style={labelStyle} htmlFor={`doppio-${field.key}`}>{field.label}</label>
          <input id={`doppio-${field.key}`} style={controlStyle} value={values[field.key]} disabled={!canEdit} onChange={event => change(field.key, event.target.value)} />
          {field.hint && <span style={noteStyle}>{field.hint}</span>}
        </div>
      ))}
      {error && <div style={errorStyle}>{error}</div>}
      {canEdit && (
        <div>
          <button type="button" style={buttonStyle} onClick={save} disabled={saving || !changes}>{saving ? 'Saving...' : 'Save'}</button>
          {changes && <button type="button" style={discardButtonStyle} onClick={discard} disabled={saving}>Discard changes</button>}
          {saved && !changes && <span style={savedChipStyle}>Saved</span>}
          {changes && <span style={draftChipStyle}>Unsaved changes</span>}
        </div>
      )}
    </div>
  );
}

export default JobSettings;
