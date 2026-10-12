import { StrictMode, lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AuthCtx, useAuth } from './authContext.js';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api.js';
import { ToastProvider, ConfirmProvider, Spinner, ErrorBoundary } from './ui/ui.jsx';
import { LoginPage, RegisterPage, InvitePage } from './pages/Auth.jsx';
import HomePage from './pages/Home.jsx';
import './styles.css';

const ProjectPage = lazy(() => import('./workspace/Workspace.jsx'));
const PlayPage = lazy(() => import('./pages/Play.jsx'));


function AuthProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, config: null });
  const refresh = useCallback(async () => {
    try {
      const [me, config] = await Promise.all([api.get('/auth/me'), api.get('/config')]);
      setState({ loading: false, user: me.user, config });
    } catch (e) {
      setState({ loading: false, user: null, config: null, error: e });
    }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const h = () => setState((s) => ({ ...s, user: null }));
    window.addEventListener('ngs:unauthorized', h);
    return () => window.removeEventListener('ngs:unauthorized', h);
  }, []);
  const value = {
    ...state,
    refresh,
    setUser: (user) => setState((s) => ({ ...s, user })),
    logout: async () => {
      await api.post('/auth/logout').catch(() => {});
      setState((s) => ({ ...s, user: null }));
    },
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

function RequireAuth({ children }) {
  const { user, loading, error } = useAuth();
  const loc = useLocation();
  if (loading) return <Spinner />;
  if (error && !user) return <div className="pad"><div className="error-box">⚠ {error.message}</div></div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return children;
}

function NotFound() {
  const nav = useNavigate();
  return (
    <div className="center-page">
      <div className="card narrow">
        <h1>ページが見つかりません</h1>
        <button className="btn btn-primary" onClick={() => nav('/')}>ホームへ戻る</button>
      </div>
    </div>
  );
}

function App() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route path="/play/:slug" element={<PlayPage />} />
        <Route path="/" element={<RequireAuth><HomePage /></RequireAuth>} />
        <Route path="/p/:pid/*" element={<RequireAuth><ProjectPage /></RequireAuth>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ErrorBoundary>
      <ToastProvider>
        <ConfirmProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </ConfirmProvider>
      </ToastProvider>
      </ErrorBoundary>
    </BrowserRouter>
  </StrictMode>,
);
