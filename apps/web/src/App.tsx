import { lazy, Suspense } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './data/hooks';
import { AppShell } from './ui';
import LoginPage from './pages/auth/LoginPage';
import PinChangePage from './pages/auth/PinChangePage';
import HomePage from './pages/measure/HomePage';
import StartPage from './pages/measure/StartPage';
import ResumePage from './pages/measure/ResumePage';
import TimerPage from './pages/measure/TimerPage';
import FinishPage from './pages/measure/FinishPage';
import RecordsPage from './pages/records/RecordsPage';
import CategoryPage from './pages/records/CategoryPage';
import TaskDetailPage from './pages/records/TaskDetailPage';
import AnalysisPage from './pages/records/AnalysisPage';
import EveryonePage from './pages/social/EveryonePage';
import SettingsPage from './pages/settings/SettingsPage';
import SyncPage from './pages/settings/SyncPage';

// 開発中だけの部品の一覧(npm run dev で /__ui)。本番のビルドには含まれない
const Gallery = import.meta.env.DEV ? lazy(() => import('./ui/Gallery')) : null;

/**
 * 下部タブを出す画面(PoC で下部タブがある画面)。
 * 計測(/)・記録(/records 配下)・みんな(/everyone 配下)・設定(/settings 本体)。
 * /login /start /resume /timer /finish /settings/pin /sync には出さない。
 */
export function showsTabs(pathname: string): boolean {
  return pathname === '/' || pathname === '/settings' || pathname.startsWith('/records') || pathname.startsWith('/everyone');
}

/** アプリの枠(1つだけ。ページの移動でも作り直さない)。 */
function ShellLayout() {
  const { pathname } = useLocation();
  return (
    <AppShell tabs={showsTabs(pathname)}>
      <Outlet />
    </AppShell>
  );
}

/**
 * ログインが必要な画面の入口。
 * - 確認中は何も出さない。
 * - 未ログインは /login へ。
 * - 仮のPINでログインした状態(mustChangePin)は、PINを変更するまで /settings/pin?forced=1 から先へ進めない。
 */
function RequireAuth() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  if (loading || user === undefined) return null;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePin && pathname !== '/settings/pin') return <Navigate to="/settings/pin?forced=1" replace />;
  return <Outlet />;
}

/**
 * ルート(契約。変更しない)。docs/design/画面設計.md 3. の画面遷移に対応する。
 *   /login(?tab=register) / (ホーム) /start /resume(?task=<taskId>) /timer(?session=<sessionId>)
 *   /finish(?session=<sessionId>) /records /records/category/:categoryId /records/task/:taskId
 *   /records/category/:categoryId/analysis /everyone /everyone/:nickname /settings /settings/pin(?forced=1) /sync
 */
export function App() {
  return (
    <Routes>
      <Route element={<ShellLayout />}>
        <Route path="/login" element={<LoginPage />} />
        {Gallery && (
          <Route
            path="/__ui"
            element={
              <Suspense fallback={null}>
                <Gallery />
              </Suspense>
            }
          />
        )}
        <Route element={<RequireAuth />}>
          <Route index element={<HomePage />} />
          <Route path="start" element={<StartPage />} />
          <Route path="resume" element={<ResumePage />} />
          <Route path="timer" element={<TimerPage />} />
          <Route path="finish" element={<FinishPage />} />
          <Route path="records" element={<RecordsPage />} />
          <Route path="records/category/:categoryId" element={<CategoryPage />} />
          <Route path="records/task/:taskId" element={<TaskDetailPage />} />
          <Route path="records/category/:categoryId/analysis" element={<AnalysisPage />} />
          <Route path="everyone" element={<EveryonePage />} />
          <Route path="everyone/:nickname" element={<EveryonePage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/pin" element={<PinChangePage />} />
          <Route path="sync" element={<SyncPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
