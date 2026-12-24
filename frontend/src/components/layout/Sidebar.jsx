import { NavLink } from 'react-router';
import { useTranslation } from 'react-i18next';
import { MessageCircle } from 'lucide-react';
import { navFor } from './navigation.js';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useOrderCounts } from '../../features/orders/useOrders.js';
import { cn } from '../ui/cn.js';

export function Brand() {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      <div className="flex size-8 items-center justify-center rounded-md bg-emerald-600 text-white">
        <MessageCircle className="size-4.5" aria-hidden />
      </div>
      <span className="text-base font-semibold tracking-tight text-slate-900">{t('app.name')}</span>
    </div>
  );
}

export function SidebarNav({ businessId, onNavigate }) {
  const { t } = useTranslation();
  const { role } = useCurrentBusiness();
  // Orders waiting for a decision, on every number.
  const newOrders = useOrderCounts(businessId).data?.all.new ?? 0;
  return (
    <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label="Main">
      {navFor(role).map((group) => (
        <div key={group.key} className="mb-5 last:mb-0">
          <p className="px-2 pb-1.5 text-xs font-medium tracking-wide text-slate-400 uppercase">
            {t(`nav.groups.${group.key}`)}
          </p>
          <ul className="space-y-0.5">
            {group.items.map(({ key, path, icon: Icon }) => (
              <li key={key}>
                <NavLink
                  to={`/b/${businessId}/${path}`}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors',
                      isActive ? 'bg-emerald-50 font-medium text-emerald-800' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon className={cn('size-4 shrink-0', isActive ? 'text-emerald-700' : 'text-slate-400')} aria-hidden />
                      <span className="truncate">{t(`nav.${key}`)}</span>
                      {key === 'orders' && newOrders > 0 && (
                        <span className="ms-auto flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-semibold text-white">
                          <span className="sr-only">{t('ordersPage.filters.new')}</span>{newOrders}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
