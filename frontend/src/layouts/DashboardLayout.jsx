// The frame around every dashboard page: sidebar (a drawer on small screens),
// top bar, and the page content.
import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Menu as MenuIcon, X } from 'lucide-react';
import { Brand, SidebarNav } from '../components/layout/Sidebar.jsx';
import { BusinessSwitcher } from '../components/layout/BusinessSwitcher.jsx';
import { NumberSwitcher } from '../components/layout/NumberSwitcher.jsx';
import { LanguageMenu } from '../components/layout/LanguageMenu.jsx';
import { UserMenu } from '../components/layout/UserMenu.jsx';
import { useCurrentBusiness } from '../features/businesses/useBusinesses.js';
import { FullPageSpinner } from '../components/ui/Spinner.jsx';
import { FullPageError } from '../components/ui/FullPageError.jsx';
import { BusinessNotFound } from '../pages/NotFoundPage.jsx';
import { cn } from '../components/ui/cn.js';
import { rememberBusiness } from '../pages/RootRedirect.jsx';
import { useBusinessStream } from '../features/realtime/useBusinessStream.js';
import { useOverview } from '../features/overview/useOverview.js';

export function DashboardLayout() {
  const { t } = useTranslation();
  const { businessId, business, role, isPending, error, refetch } = useCurrentBusiness();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  useBusinessStream(business ? businessId : null);
  useUnreadTitle(business ? businessId : null);

  useEffect(() => setDrawerOpen(false), [location.pathname]);
  useEffect(() => {
    if (business?.id) rememberBusiness(business.id);
  }, [business?.id]);

  if (isPending) return <FullPageSpinner />;
  if (error?.status === 404) return <BusinessNotFound />;
  if (error) return <FullPageError onRetry={refetch} />;

  return (
    <div className="min-h-dvh bg-slate-50">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 start-0 z-20 hidden w-64 flex-col border-e border-slate-200 bg-white lg:flex">
        <div className="flex h-14 items-center border-b border-slate-200 px-5">
          <Brand />
        </div>
        <SidebarNav businessId={businessId} />
      </aside>

      {/* Mobile drawer */}
      <div className={cn('fixed inset-0 z-40 lg:hidden', drawerOpen ? '' : 'pointer-events-none')} aria-hidden={!drawerOpen}>
        <div
          className={cn('absolute inset-0 bg-slate-900/40 transition-opacity', drawerOpen ? 'opacity-100' : 'opacity-0')}
          onClick={() => setDrawerOpen(false)}
        />
        <aside
          className={cn(
            'absolute inset-y-0 start-0 flex w-72 flex-col bg-white shadow-xl transition-transform',
            drawerOpen ? 'translate-x-0' : '-translate-x-full rtl:translate-x-full',
          )}
        >
          <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5">
            <Brand />
            <button type="button" onClick={() => setDrawerOpen(false)} className="rounded p-1 text-slate-500 hover:bg-slate-100">
              <X className="size-5" aria-hidden />
              <span className="sr-only">{t('topbar.closeMenu')}</span>
            </button>
          </div>
          <SidebarNav businessId={businessId} onNavigate={() => setDrawerOpen(false)} />
        </aside>
      </div>

      <div className="lg:ps-64">
        <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="-ms-1 rounded p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
          >
            <MenuIcon className="size-5" aria-hidden />
            <span className="sr-only">{t('topbar.openMenu')}</span>
          </button>
          <BusinessSwitcher currentBusiness={business} />
          <NumberSwitcher businessId={businessId} />
          <div className="ms-auto flex items-center gap-1">
            <LanguageMenu />
            <UserMenu businessId={businessId} role={role} />
          </div>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

// "(3) Guider" in the browser tab when messages are waiting.
function useUnreadTitle(businessId) {
  const { t } = useTranslation();
  const { data } = useOverview(businessId, { enabled: Boolean(businessId) });
  const unread = data?.unreadMessages ?? 0;
  useEffect(() => {
    const appName = t('app.name');
    document.title = unread > 0 ? `(${unread}) ${appName}` : appName;
  }, [unread, t]);
}
