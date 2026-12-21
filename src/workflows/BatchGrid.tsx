import { useRef, useState } from 'react';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import { Thumb } from './ImageStage';

type Props = {
  files: File[];
  current: File;
  view: (index: number) => void;
  change: (next: File[]) => void;
  add: () => void;
  busy: boolean;
};

export function BatchGrid({ files, current, view, change, add, busy }: Props) {
  const { t } = useLanguage();
  const [checked, setChecked] = useState<File[]>([]);
  const [target, setTarget] = useState<number>();
  const dragged = useRef<File | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const index = files.indexOf(current);
  const remove = (items: File[]) => {
    const next = files.filter((f) => !items.includes(f));
    setChecked(checked.filter((f) => next.includes(f)));
    change(next);
  };
  const move = (from: number, to: number) => {
    if (busy || from < 0 || to < 0 || to >= files.length || from === to) return;
    const next = [...files];
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
    if (!to && list.current) list.current.scrollTop = 0;
  };
  return (
    <section className="wf-gallery">
      <div className="wf-row">
        <strong>
          {t('wf.batch')} · {files.length} / 50
        </strong>
        <button disabled={busy || files.length >= 50} onClick={add}>
          <Icon name="plus" />
          {t('wf.moreImages')}
        </button>
        {files.length > 1 && (
          <button disabled={busy} onClick={() => setChecked(checked.length === files.length ? [] : files)}>
            {t(checked.length === files.length ? 'wf.deselect' : 'wf.selectAll')}
          </button>
        )}
        {checked.length ? (
          <button disabled={busy} onClick={() => remove(checked)}>
            <Icon name="trash" />
            {t('wf.removeChecked', { count: checked.length })}
          </button>
        ) : (
          <button disabled={busy} onClick={() => remove(files)}>
            {t('wf.clear')}
          </button>
        )}
      </div>
      <div className="wf-tiles" ref={list}>
        {files.map((file, i) => (
          <div
            key={i}
            className="wf-tile"
            data-current={file === current}
            data-target={target === i}
            draggable={!busy && files.length > 1}
            onDragStart={(e) => {
              dragged.current = file;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-layerive-index', String(i));
            }}
            onDragOver={(e) => {
              if (!dragged.current) return;
              e.preventDefault();
              setTarget(i);
            }}
            onDrop={(e) => {
              if (!dragged.current) return;
              e.preventDefault();
              e.stopPropagation();
              move(files.indexOf(dragged.current), i);
              dragged.current = null;
              setTarget(undefined);
            }}
            onDragEnd={() => {
              dragged.current = null;
              setTarget(undefined);
            }}
          >
            <button
              className="wf-tile-main"
              aria-pressed={current === file}
              title={file.name}
              aria-label={t('wf.preview') + ' ' + (i + 1) + ' ' + file.name}
              onClick={() => view(i)}
            >
              <Thumb file={file} />
              <span>{i === 0 ? t('wf.first') : i + 1}</span>
            </button>
            <input
              type="checkbox"
              disabled={busy}
              checked={checked.includes(file)}
              aria-label={t('wf.selectImage', { index: i + 1 })}
              onChange={(e) =>
                setChecked(e.target.checked ? [...checked, file] : checked.filter((f) => f !== file))
              }
            />
            <button
              className="wf-remove"
              title={t('wf.remove') + ' ' + file.name}
              disabled={busy}
              onClick={() => remove([file])}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="wf-row wf-active-file">
        <small title={current.name}>
          {index + 1}. {current.name}
        </small>
        {files.length > 1 && (
          <>
            <button disabled={busy || index === 0} onClick={() => move(index, 0)}>
              {t('wf.makeFirst')}
            </button>
            <button disabled={busy || index === 0} title={t('wf.up')} onClick={() => move(index, index - 1)}>
              <Icon name="left" />
            </button>
            <button
              disabled={busy || index === files.length - 1}
              title={t('wf.down')}
              onClick={() => move(index, index + 1)}
            >
              <Icon name="left" style={{ transform: 'rotate(180deg)' }} />
            </button>
          </>
        )}
      </div>
      {files.length > 1 && <small>{t('wf.firstHint')}</small>}
    </section>
  );
}
