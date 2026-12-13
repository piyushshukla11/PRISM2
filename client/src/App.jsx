import { lazy, Suspense, useEffect, useState } from 'react';
import { useAuthStore } from './store/authStore';
import LandingPage from './pages/LandingPage';

// Split the bundle: the dashboard (d3, recharts) and sign-in page load only when needed.
const AuthPage = lazy(() => import('./pages/AuthPage'));
const MainPage = lazy(() => import('./pages/MainPage'));

function Spinner() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas">
      <div className="h-10 w-10 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400" />
    </div>
  );
}

export default function App() {
  const { isAuthenticated, isCheckingSession, checkSession } = useAuthStore();
  const [showLanding, setShowLanding] = useState(true);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  if (showLanding) {
    return <LandingPage onEnter={() => setShowLanding(false)} />;
  }

  if (isCheckingSession) return <Spinner />;

  return <Suspense fallback={<Spinner />}>{isAuthenticated ? <MainPage /> : <AuthPage />}</Suspense>;
}
