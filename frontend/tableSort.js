// Natural, per-user table sorting from core (docs/MFF-Core_module-core-api.md,
// "Sortable tables"). Thin wrapper so every table gets it from one place. On an
// older core without it, rows keep their given order and headers are plain <th>s.
// core's presence of the hook never changes during a session, so the hook order
// stays stable.
import React from 'react';

function useUnsortedRows(rows) {
  return { rows };
}

function PlainHeader({ table, column, label, children, ...thProps }) {
  return <th {...thProps}>{children}</th>;
}

export function useSortedTable(coreApi, rows, columns, options) {
  const hook = typeof coreApi.useSortedRows === 'function' ? coreApi.useSortedRows : useUnsortedRows;
  return hook(rows, columns, options);
}

export function getSortHeader(coreApi) {
  const supported = typeof coreApi.useSortedRows === 'function' && coreApi.ui && coreApi.ui.SortHeader;
  return supported ? coreApi.ui.SortHeader : PlainHeader;
}
