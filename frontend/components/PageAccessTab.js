import React, { useEffect, useState } from 'react';
import { usePageState } from '../pageState';
import { useSortedTable, getSortHeader } from '../tableSort';
import { sanitizeDraft } from '../accessDraft';
import { color } from '../theme';

const wrapperStyle = { border: `1px solid ${color.line}`, borderRadius: '4px', overflow: 'auto' };
const tableStyle = { width: '100%', borderCollapse: 'collapse' };
const theadStyle = { backgroundColor: color.surfaceAlt };
const thStyle = { padding: '6px 12px', textAlign: 'left', borderBottom: `1px solid ${color.line}`, fontSize: '13px' };
const tdStyle = { padding: '4px 12px', textAlign: 'left', borderBottom: `1px solid ${color.line}`, fontSize: '13px' };
const loadingStyle = { textAlign: 'center', padding: '8px' };
const errorStyle = { textAlign: 'center', padding: '8px', color: color.danger, backgroundColor: color.surfaceAlt, border: `1px solid ${color.danger}`, borderRadius: '4px', margin: '8px 0' };
const hintStyle = { fontSize: '12px', color: color.ink, backgroundColor: color.surfaceAlt, border: `1px solid ${color.statusWarn}`, borderRadius: '4px', padding: '8px 12px', display: 'inline-block', marginBottom: '8px' };
const saveButtonStyle = { padding: '5px 10px', color: color.surface, border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', backgroundColor: color.brand, marginTop: '8px' };
const savedChipStyle = { display: 'inline-block', padding: '2px 6px', margin: '0 0 0 10px', borderRadius: '3px', fontSize: '11px', color: color.surface, backgroundColor: color.statusOk };

const DRAFT_KEY = 'doppio.pageAccess.draft';
const isDraft = value => value == null || (typeof value === 'object' && !Array.isArray(value));

const draftChipStyle = { display: 'inline-block', padding: '2px 6px', margin: '0 0 0 10px', borderRadius: '3px', fontSize: '11px', color: color.ink, backgroundColor: color.surfaceAlt, border: `1px solid ${color.statusWarn}` };

function PageAccessTab({ coreApi }) {
  const { api } = coreApi;
  // Whether this user may save, as the server decides it; null = not known yet.
  const [canSave, setCanSave] = useState(null);
  const [pages, setPages] = useState([]);
  const [roles, setRoles] = useState([]);
  const [serverAccess, setServerAccess] = useState({});
  // Unsaved checkbox edits, kept per user across leaving the tab and reloads.
  const [draft, setDraft, resetDraft] = usePageState(coreApi, DRAFT_KEY, null, isDraft);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // An old unsaved edit is never shown to someone who cannot save it.
  const hasDraft = canSave === true && !!draft;
  const access = hasDraft ? draft : serverAccess;

  useEffect(() => {
    api.get('/doppio/page-access/can-save').then(() => setCanSave(true)).catch(() => setCanSave(false));
  }, [api]);

  useEffect(() => {
    api.get('/doppio/page-access')
      .then(res => {
        setPages(res.data.pages);
        setRoles(res.data.roles);
        setServerAccess(res.data.access);
        setDraft(prev => sanitizeDraft(prev, res.data.pages, res.data.roles, res.data.access));
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
    // setDraft's identity is core's to keep stable; refetching on it would reload the page-access list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  // Page name sorts as text; each role column sorts by whether it is ticked (as shown, draft included).
  const columns = { page: page => page.label };
  roles.forEach(role => {
    columns[`role:${role}`] = { value: page => (access[page.key] || []).includes(role), type: 'number' };
  });
  const table = useSortedTable(coreApi, pages, columns, { rememberAs: 'doppio.pageAccess.table' });
  const SortHeader = getSortHeader(coreApi);

  function toggleRole(pageKey, role) {
    if (!canSave) return;
    setSaved(false);
    const base = hasDraft ? draft : serverAccess;
    const current = base[pageKey] || [];
    const next = current.includes(role) ? current.filter(r => r !== role) : [...current, role];
    setDraft({ ...base, [pageKey]: next });
  }

  function handleSave() {
    setSaving(true);
    setError('');
    api.put('/doppio/page-access', { access })
      .then(() => { setServerAccess(access); resetDraft(); setSaved(true); })
      .catch(err => setError(err.message))
      .finally(() => setSaving(false));
  }

  if (loading || canSave === null) return <div style={loadingStyle}>Loading...</div>;
  if (error) return <div style={errorStyle}>{error}</div>;

  return (
    <div>
      <p style={hintStyle}>
        Who can use and start Doppio is set in Setup → Preferences → Modules → Access.
      </p>
      {!canSave && <p style={hintStyle}>Read-only - you cannot change page access.</p>}
      <div style={wrapperStyle}>
        <table style={tableStyle}>
          <thead style={theadStyle}>
            <tr>
              <SortHeader table={table} column="page" label="Page" style={thStyle}>Page</SortHeader>
              {roles.map(role => <SortHeader key={role} table={table} column={`role:${role}`} label={role} style={thStyle}>{role}</SortHeader>)}
            </tr>
          </thead>
          <tbody>
            {table.rows.map(page => (
              <tr key={page.key}>
                <td style={tdStyle}>{page.label}</td>
                {roles.map(role => (
                  <td key={role} style={tdStyle}>
                    <input type="checkbox" checked={(access[page.key] || []).includes(role)} disabled={!canSave} onChange={() => toggleRole(page.key, role)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canSave && (
        <div>
          <button style={saveButtonStyle} onClick={handleSave} disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
          {saved && <span style={savedChipStyle}>Saved</span>}
          {hasDraft && !saved && <span style={draftChipStyle}>Unsaved changes</span>}
        </div>
      )}
    </div>
  );
}
export default PageAccessTab;
