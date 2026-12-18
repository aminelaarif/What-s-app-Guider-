// "/" → the first business's overview, or the login page.
import { Navigate } from 'react-router';
import { useMe } from '../features/auth/useAuth.js';
import { FullPageSpinner } from '../components/ui/Spinner.jsx';
import { FullPageError } from '../components/ui/FullPageError.jsx';

const LAST_BUSINESS_KEY = 'last-business-id';

export function rememberBusiness(id) {
  localStorage.setItem(LAST_BUSINESS_KEY, id);
}

export function RootRedirect() {
  const { data: me, isPending, isError, refetch } = useMe();
  if (isPending) return <FullPageSpinner />;
  if (isError) return <FullPageError onRetry={refetch} />;
  if (!me) return <Navigate to="/login" replace />;

  const ids = me.memberships.map((m) => m.business.id);
  const last = localStorage.getItem(LAST_BUSINESS_KEY);
  const target = ids.includes(last) ? last : ids[0];
  // Every account has a business (created at sign-up), but stay safe.
  if (!target) return <Navigate to="/status" replace />;
  return <Navigate to={`/b/${target}/overview`} replace />;
}
