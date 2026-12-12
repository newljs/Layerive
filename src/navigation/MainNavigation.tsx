import { useLanguage } from '../i18n';

export type Destination = 'home' | 'workflows' | 'models';
export type LeaveGuard = () => Promise<boolean>;

type Props = {
  current: Destination;
  onNavigate: (to: Destination) => void;
  onData: () => void;
  dataOpen: boolean;
};

export function MainNavigation({ current, onNavigate, onData, dataOpen }: Props) {
  const { t } = useLanguage();
  const items = [
    ['home', 'projects', t('home.navProjects')],
    ['workflows', 'workflows', t('wf.title')],
    ['models', 'models', t('home.navModels')],
  ] as const;
  return (
    <aside className="side-nav">
      <img className="brand-mark" width="44" height="44" src="/icons/icon-192.png?v=2" alt="Layerive" />
      <nav aria-label={t('home.navMain')}>
        {items.map(([to, icon, label]) => (
          <button
            key={to}
            className={'nav-icon nav-' + icon}
            aria-current={current === to ? 'page' : undefined}
            aria-label={label}
            onClick={() => onNavigate(to)}
          />
        ))}
        <button className="nav-icon nav-data" aria-label={t('home.navData')} aria-haspopup="dialog" aria-expanded={dataOpen} onClick={onData} />
      </nav>
    </aside>
  );
}
