// Doppio setup: who Doppio runs as, and the one setting, when an unused Doppio
// stops. The server (backend/routes/settingsRoutes.js) checks the value and who
// may change it. An unsaved
// edit is kept per user (CLAUDE.md, "Page state persistence").
import React, { useCallback, useEffect, useState } from 'react';
import manifest from '../../module.manifest.json';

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

const textStyle = { maxWidth: '760px' };

// The saved draft reduced to fields that exist and differ from the saved
// settings; null when nothing is left.
function changesIn(draft, settings) {
  if (!draft) return null;
  const changed = Object.keys(settings).filter(key => typeof draft[key] === 'string' && draft[key] !== settings[key]);
  return changed.length ? Object.fromEntries(changed.map(key => [key, draft[key]])) : null;
}

function ServerSettings({ coreApi }) {
  const { api } = coreApi;
  const { HelpTip } = coreApi.ui;
  // May this user change the setting, or only see it?
  const canWrite = coreApi.useModuleAccess(manifest.id).canWrite('setup');
  // undefined = still loading, null = could not be loaded
  const [loaded, setLoaded] = useState(undefined);
  const [draft, setDraft, resetDraft] = coreApi.usePageState(DRAFT_KEY, null, isDraft);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(() => api.get('/doppio/settings')
    .then(res => setLoaded(res.data))
    .catch(err => { setError(errorText(err)); setLoaded(null); }), [api]);

  useEffect(() => { load(); }, [load]);

  if (loaded === undefined) return <div className="mff-loading">Loading...</div>;
  if (loaded === null) return <div className="mff-error">{error}</div>;

  const { settings } = loaded;
  const changes = canWrite ? changesIn(draft, settings) : null;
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
      <p style={textStyle}>
        Doppio runs on the MFF server as your own account there, the one with the same name as your MFF user name. Everyone who is given the
        Doppio module on MFF&apos;s Access page can start their own, after linking that account once on the Doppio tab.
      </p>
      <div className="mff-field">
        <label className="mff-label" htmlFor="doppio-idle">
          <HelpTip module="doppio" tab="doppio" tipKey="idle_stop" anchor="setup-staff">Stop an unused Doppio</HelpTip>
        </label>
        <select id="doppio-idle" className="mff-input" value={values.idleStopHours} disabled={!canWrite} onChange={event => change('idleStopHours', event.target.value)}>
          {IDLE_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <span className="mff-muted">Not while a job Doppio started on this server is still running.</span>
      </div>
      <p className="mff-muted">
        A restart of MFF&apos;s server, including one after a module update, can end Doppio and the jobs it is running on this server itself.
        Jobs sent to a cluster queue are not affected.
      </p>
      {error && <div className="mff-error">{error}</div>}
      {canWrite ? (
        <div className="mff-toolbar">
          <button type="button" className="mff-btn mff-btn-primary" onClick={save} disabled={saving || !changes}>{saving ? 'Saving...' : 'Save'}</button>
          {changes && <button type="button" className="mff-btn" onClick={discard} disabled={saving}>Discard changes</button>}
          {saved && !changes && <span className="mff-chip mff-chip-ok">Saved</span>}
          {changes && <span className="mff-chip mff-chip-warn">Unsaved changes</span>}
        </div>
      ) : (
        <p className="mff-muted">You can see this setting but not change it.</p>
      )}
    </div>
  );
}

export default ServerSettings;
