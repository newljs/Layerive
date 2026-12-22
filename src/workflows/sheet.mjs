export function sharedString(pool, value) {
  const index = value.trim();
  if (!index) return '';
  if (!/^\d+$/.test(index) || Number(index) >= pool.length) throw Error();
  return pool[Number(index)];
}

export function csv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === ',' || ch === '\r' || ch === '\n') {
      row.push(cell);
      closed = false;
      cell = '';
      if (ch !== ',') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        rows.push(row);
        row = [];
        if (rows.length > 51) throw Error();
      }
    } else if (closed) throw Error();
    else if (ch === '"') {
      if (cell) throw Error();
      quoted = true;
    } else cell += ch;
  }
  if (quoted) throw Error();
  if (row.length || cell || closed) rows.push([...row, cell]);
  if (rows.length > 51) throw Error();
  return rows;
}
