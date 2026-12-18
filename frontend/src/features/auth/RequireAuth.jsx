// Route guard: shows the page only to logged-in users. Others are sent to
// /login, and come back to the page they wanted after logging in.
import { Navigate, Outlet, useLocation } from 'react-router';
import { useMe } from './useAuth.js';
import { FullPageSpinner } from '../../components/ui/Spinner.jsx';
import { FullPageError } from '../../components/ui/FullPageError.jsx';

export function RequireAuth() {
  const { data: me, isPending, isError, refetch } = useMe();
  const location = useLocation();

  if (isPending) return <FullPageSpinner />;
  if (isError) return <FullPageError onRetry={refetch} />;
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

// The opposite: login/register pages send logged-in users to the dashboard.
export function RedirectIfAuthenticated() {
  const { data: me, isPending } = useMe();
  if (isPending) return <FullPageSpinner />;
  if (me) return <Navigate to="/" replace />;
  return <Outlet />;
}
