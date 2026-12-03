import { NavLink } from 'react-router-dom';
import { IconChart, IconSettings, IconTimer, IconUsers } from './icons';

const TABS = [
  { to: '/', label: '計測', end: true, icon: IconTimer },
  { to: '/records', label: '記録', end: false, icon: IconChart },
  { to: '/everyone', label: 'みんな', end: false, icon: IconUsers },
  { to: '/settings', label: '設定', end: false, icon: IconSettings },
] as const;

/**
 * 下部タブ(計測・記録・みんな・設定)。現在地のタブに is-active と aria-current を付ける。
 * 配下の画面(/records/category/... など)でも「記録」が選ばれる。
 * ただし /settings/pin など、タブを出さない画面では AppShell が出さない。
 */
export function TabBar() {
  return (
    <nav className="tabbar" aria-label="メインメニュー">
      {TABS.map(({ to, label, end, icon: Icon }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => (isActive ? 'tab is-active' : 'tab')}>
          <Icon />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
