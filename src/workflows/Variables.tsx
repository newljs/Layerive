import { useRef, useState } from 'react';
import { useLanguage } from '../i18n';
import { readFileAsDataUrl, workflowApi } from '../api';

export type Rows = Map<File, Record<string, string>>;

function csv(text: string) {
  let quote = false,
    cell = '',
    row: string[] = [];
  const rows: string[][] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quote && text[i + 1] === '"') {
        i++;
        cell += '"';
      } else quote = !quote;
    } else if (!quote && ch === ',') {
      row.push(cell);
      cell = '';
    } else if (!quote && (ch === '\r' || ch === '\n')) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      rows.push([...row, cell]);
      row = [];
      cell = '';
      if (rows.length > 51) throw Error();
    } else cell += ch;
  }
  if (quote) throw Error();
  if (row.length || cell) rows.push([...row, cell]);
  return rows;
}
async function excel(file: File) {
  const { book, rels, sheets, strings } = await workflowApi.sheet(
    (await readFileAsDataUrl(file)).split(',')[1],
  );
  const xml = (data: string) => {
    if (!data || /<!DOCTYPE/i.test(data)) throw Error();
    const doc = new DOMParser().parseFromString(data, 'application/xml');
    if (doc.querySelector('parsererror')) throw Error();
    return doc;
  };
  const sheet = xml(book).getElementsByTagNameNS('*', 'sheet')[0];
  const key =
    sheet.getAttribute('r:id') ||
    sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const target = Array.from(xml(rels).getElementsByTagNameNS('*', 'Relationship'))
    .find((el) => el.getAttribute('Id') === key)
    ?.getAttribute('Target');
  if (!target) throw Error();
  const doc = xml(sheets[target.startsWith('/') ? target.slice(1) : 'xl/' + target]);
  const text = (node: Element) =>
    Array.from(node.getElementsByTagNameNS('*', 't'), (n) => n.textContent).join('');
  const pool = strings ? Array.from(xml(strings).getElementsByTagNameNS('*', 'si'), text) : [];
  const rows: string[][] = [];
  for (const r of Array.from(doc.getElementsByTagNameNS('*', 'row'))) {
    const row: string[] = [];
    for (const c of Array.from(r.getElementsByTagNameNS('*', 'c'))) {
      const col = c.getAttribute('r')?.match(/^[A-Z]+/)?.[0];
      if (!col || c.getElementsByTagNameNS('*', 'f').length) throw Error();
      const i = Array.from(col).reduce((a, b) => a * 26 + b.charCodeAt(0) - 64, 0) - 1;
      const v = c.getElementsByTagNameNS('*', 'v')[0]?.textContent || '';
      const type = c.getAttribute('t');
      if (type === 'e' || i >= 256) throw Error();
      row[i] = type === 'inlineStr' ? text(c) : type === 's' ? pool[Number(v)] || '' : v;
    }
    if (!row.some((v) => v.trim())) continue;
    if (Number(r.getAttribute('r')) !== rows.length + 1 || rows.length >= 51) throw Error();
    rows.push(row);
  }
  return rows;
}
export function Variables({
  files,
  keys,
  rows,
  change,
  selected,
  execute,
}: {
  files: File[];
  keys: string[];
  rows: Rows;
  change: (r: Rows) => void;
  selected: number;
  execute: (action: () => Promise<void>) => void;
}) {
  const { t } = useLanguage();
  const picker = useRef<HTMLInputElement>(null);
  const [message, set] = useState('');
  const file = files[selected];
  const apply = (key: string, value: string, all = false) => {
    const next = new Map(rows);
    for (const f of all ? files : [file]) next.set(f, { ...rows.get(f), [key]: value });
    change(next);
  };
  const load = (sheet: File) =>
    execute(async () => {
      try {
        if (sheet.size > 2 * 1024 * 1024) throw Error();
        const [head, ...data] = /\.xlsx$/i.test(sheet.name)
          ? await excel(sheet)
          : csv(new TextDecoder('utf-8', { fatal: true }).decode(await sheet.arrayBuffer()));
        const header = head.map((v) => v.trim());
        if (
          data.length !== files.length ||
          keys.some((k) => header.indexOf(k) < 0 || header.indexOf(k) !== header.lastIndexOf(k))
        )
          throw Error();
        const next: Rows = new Map();
        files.forEach((f, i) => {
          const row = Object.fromEntries(keys.map((k) => [k, data[i][header.indexOf(k)]?.trim()]));
          if (Object.values(row).some((v) => !v || v.length > 1000)) throw Error();
          next.set(f, row);
        });
        change(next);
        set(t('wf.sheetSuccess', { n: next.size }));
      } catch {
        set('');
        throw Error(t('err.workflow.sheet'));
      }
    });
  return (
    <div className="wf-vars">
      <h3>
        {t('wf.vars')} · {keys.join(' / ')}
      </h3>
      <p>{t('wf.sheetHint')}</p>
      <div className="wf-row">
        <button className="button secondary" disabled={!files.length} onClick={() => picker.current?.click()}>
          {t('wf.sheet')}
        </button>
        <input
          hidden
          type="file"
          accept=".csv,.xlsx"
          ref={picker}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) load(f);
            e.target.value = '';
          }}
        />
        <a
          download="variables.csv"
          href={'data:text/csv;charset=utf-8,' + encodeURIComponent('\ufeff' + keys.join(',') + '\r\n')}
        >
          {t('wf.sampleCsv')}
        </a>
      </div>
      {message && <small role="status">{message}</small>}
      {file && (
        <>
          <strong>
            {t('wf.varRow', { n: selected + 1 })} · {file.name}
          </strong>
          {keys.map((key) => (
            <label key={key}>
              {key}
              <span className="wf-row">
                <input
                  value={rows.get(file)?.[key] || ''}
                  maxLength={1000}
                  onChange={(e) => apply(key, e.target.value)}
                />
                {files.length > 1 && (
                  <button onClick={() => apply(key, rows.get(file)?.[key] || '', true)}>{t('wf.fill')}</button>
                )}
              </span>
            </label>
          ))}
        </>
      )}
    </div>
  );
}
