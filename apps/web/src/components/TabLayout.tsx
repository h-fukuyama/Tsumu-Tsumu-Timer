import { NavLink, Outlet } from 'react-router-dom';

const TABS = [
  { to: '/', label: '計測', end: true },
  { to: '/records', label: '記録', end: false },
  { to: '/everyone', label: 'みんな', end: false },
  { to: '/settings', label: '設定', end: false },
] as const;

/** 下部タブつきの共通レイアウト */
export function TabLayout() {
  return (
    <div className="app">
      <main className="app-main">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="メインメニュー">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => (isActive ? 'tab active' : 'tab')}>
            {t.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
