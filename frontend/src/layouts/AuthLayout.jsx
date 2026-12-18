import { Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Brand } from '../components/layout/Sidebar.jsx';
import { LanguageMenu } from '../components/layout/LanguageMenu.jsx';

export function AuthLayout() {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col bg-slate-50">
      <header className="flex items-center justify-between px-6 py-4">
        <Brand />
        <LanguageMenu />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-6 pb-16 sm:pt-12">
        <div className="w-full max-w-md">
          <Outlet />
          <p className="mt-8 text-center text-xs text-slate-400">{t('app.tagline')}</p>
        </div>
      </main>
    </div>
  );
}
