import { Navigate, Route, Routes } from 'react-router-dom';
import { TabLayout } from './components/TabLayout';
import { HomePage } from './pages/HomePage';
import { RecordsPage } from './pages/RecordsPage';
import { EveryonePage } from './pages/EveryonePage';
import { SettingsPage } from './pages/SettingsPage';
import { LoginPage } from './pages/LoginPage';

/**
 * 画面遷移(docs/design/画面設計.md 3.)
 * 下部タブ: 計測 / 記録 / みんな / 設定
 */
export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<TabLayout />}>
        <Route index element={<HomePage />} />
        <Route path="records" element={<RecordsPage />} />
        <Route path="everyone" element={<EveryonePage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
