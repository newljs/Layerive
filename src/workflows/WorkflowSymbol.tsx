import type { Kind, Shop } from '../../server/workflows/catalog.mjs';
import { Icon } from '../Icon';
import { icons } from './catalog';

const symbols = {
  white: (
    <>
      <path d="M16 20 34 11l18 9v23l-18 10-18-10Z" fill="currentColor" />
      <path d="m16 20 18 10 18-10-18-9Z" fill="white" opacity=".46" />
      <path d="M34 30v23l18-10V20Z" fill="#152f88" opacity=".23" />
      <path d="m27 15 17 10v8" fill="none" stroke="white" strokeWidth="4" />
      <path d="M12 38v10h10M46 10h10v10" stroke="currentColor" strokeWidth="3" fill="none" />
    </>
  ),
  poster: (
    <>
      <rect
        x="14"
        y="12"
        width="32"
        height="42"
        rx="5"
        fill="currentColor"
        opacity=".28"
        transform="rotate(-13 30 33)"
      />
      <rect x="21" y="10" width="32" height="42" rx="5" fill="currentColor" transform="rotate(7 37 31)" />
      <path d="m29 19 16 2m-17 4 9 1" stroke="white" strokeWidth="3" />
      <path d="m25 43 10-11 5 7 4-3 3 10Z" fill="white" opacity=".85" />
    </>
  ),
  outfit: (
    <>
      <path d="m22 12-14 9 7 13 6-3-1 21h28l-1-21 6 3 7-13-14-9-12 4Z" fill="currentColor" />
      <path d="M26 13q8 13 16 0M25 46h18" fill="none" stroke="white" strokeWidth="3" opacity=".8" />
      <path d="m39 24 2 4 4 2-4 2-2 4-2-4-4-2 4-2Z" fill="white" />
    </>
  ),
  cutout: (
    <>
      <rect
        x="12"
        y="12"
        width="42"
        height="42"
        rx="10"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeDasharray="5 6"
      />
      <circle cx="33" cy="26" r="8" fill="currentColor" />
      <path d="M19 46q1-11 14-11t14 11Z" fill="currentColor" />
      <path d="m49 8 2.4 5.6L57 16l-5.6 2.4L49 24l-2.4-5.6L41 16l5.6-2.4Z" fill="currentColor" />
    </>
  ),
  studio: (
    <>
      <path d="M17 20h5l4-6h14l4 6h6q6 0 6 6v18q0 6-6 6H17q-6 0-6-6V26q0-6 6-6Z" fill="currentColor" />
      <circle cx="33" cy="34" r="11" fill="white" />
      <circle cx="33" cy="34" r="7" fill="currentColor" />
      <circle cx="36" cy="31" r="2.5" fill="white" />
      <path d="M47 26h4" stroke="white" strokeWidth="3" />
    </>
  ),
  scene: (
    <>
      <rect x="11" y="13" width="44" height="39" rx="8" fill="currentColor" opacity=".23" />
      <circle cx="43" cy="24" r="6" fill="currentColor" />
      <path d="m11 42 14-16 20 26H19q-8 0-8-8Z" fill="currentColor" />
      <path d="m27 52 18-18 10 10q0 8-8 8Z" fill="currentColor" opacity=".66" />
    </>
  ),
};

export function WorkflowSymbol({ shop, type }: { shop?: Shop; type: Kind }) {
  return (
    <span className={'wf-symbol ' + (shop || type)} aria-hidden="true">
      {shop ? (
        <svg viewBox="0 0 66 66" strokeLinejoin="round" strokeLinecap="round">
          {symbols[shop]}
        </svg>
      ) : (
        <Icon name={icons[type]} size={24} />
      )}
    </span>
  );
}
