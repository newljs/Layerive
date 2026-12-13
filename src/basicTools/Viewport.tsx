import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { useLanguage } from '../i18n';
import { Glyph } from './Controls';

export default function Viewport({
  children,
  selecting,
  result,
  onResult,
  compare,
  original,
}: {
  children: ReactNode;
  selecting: boolean;
  result: boolean;
  onResult: (next: boolean) => void;
  compare: boolean;
  original: string;
}) {
  const { t } = useLanguage();
  return (
    <ZoomViewport
      modes={
        <>
          {selecting ? (
            <>
              <button aria-pressed={!result} onClick={() => onResult(false)}>
                {t('basic.continue')}
              </button>
              <button aria-pressed={result} onClick={() => onResult(true)}>
                {t('basic.preview')}
              </button>
            </>
          ) : (
            <span>{t('basic.result')}</span>
          )}
        </>
      }
    >
      {children}
      {compare && (
        <div className="bt-original">
          <img src={original} alt={t('basic.originalLabel')} />
          <b>{t('basic.originalLabel')}</b>
        </div>
      )}
    </ZoomViewport>
  );
}

export function ZoomViewport({ children, modes }: { children: ReactNode; modes: ReactNode }) {
  const { t } = useLanguage();
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const center = useRef({ x: 0.5, y: 0.5 });
  function changeZoom(next: number) {
    const el = stage.current!;
    center.current = {
      x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth,
      y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight,
    };
    setZoom(next);
    if (next === 1) setPan(false);
  }
  useLayoutEffect(() => {
    const el = stage.current!;
    el.scrollLeft = el.scrollWidth * center.current.x - el.clientWidth / 2;
    el.scrollTop = el.scrollHeight * center.current.y - el.clientHeight / 2;
  }, [zoom]);
  function zoomButton(label: string, icon: ReactNode, action: () => void, disabled = false) {
    return (
      <button aria-label={label} title={label} disabled={disabled} onClick={action}>
        {icon}
      </button>
    );
  }
  return (
    <>
      <div ref={stage} className="bt-stage">
        <div
          className={'bt-zoom' + (pan ? ' is-pan' : '')}
          style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}
          onPointerDown={(e) => {
            if (pan && e.isPrimary) {
              const el = stage.current!;
              drag.current = { x: el.scrollLeft + e.clientX, y: el.scrollTop + e.clientY };
              e.currentTarget.setPointerCapture(e.pointerId);
            }
          }}
          onPointerMove={(e) => {
            if (drag.current && e.isPrimary)
              stage.current!.scrollTo(drag.current.x - e.clientX, drag.current.y - e.clientY);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          {children}
        </div>
      </div>
      <div className="bt-viewbar">
        <div className="bt-viewmodes">{modes}</div>
        <div className="bt-zoombar">
          {zoomButton(
            t('common.zoomOut'),
            <Icon name="minus" size={15} />,
            () => changeZoom(zoom - 0.5),
            zoom === 1,
          )}
          <button title={t('basic.fit')} onClick={() => changeZoom(1)}>
            {zoom === 1 ? t('basic.fit') : zoom + '×'}
          </button>
          {zoomButton(
            t('common.zoomIn'),
            <Icon name="plus" size={15} />,
            () => changeZoom(zoom + 0.5),
            zoom === 5,
          )}
          <button
            disabled={zoom === 1}
            aria-pressed={pan}
            title={t('basic.pan')}
            aria-label={t('basic.pan')}
            onClick={() => setPan(!pan)}
          >
            <Glyph name="pan" size={16} />
          </button>
        </div>
      </div>
    </>
  );
}
