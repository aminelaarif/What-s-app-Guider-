// Opaque cursors for "load more" lists. A cursor is the sort key of the last
// item seen (a timestamp with microseconds, plus the id to break ties), so
// the next page starts exactly after it: no gaps or repeats when new rows
// arrive in between, unlike page numbers.
export function encodeCursor(sortKey, id) {
  return Buffer.from(JSON.stringify([sortKey, id])).toString('base64url');
}

export function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const [sortKey, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof sortKey !== 'string' || typeof id !== 'string') return null;
    if (Number.isNaN(Date.parse(sortKey))) return null;
    return { sortKey, id };
  } catch {
    return null;
  }
}

// SQL expression giving a timestamp column as ISO text with microseconds
// (JavaScript dates stop at milliseconds, which would break ties).
export const isoMicros = (column) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
