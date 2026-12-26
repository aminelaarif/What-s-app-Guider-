// Automated replies (M10): how the bot picks what to answer (the AI in n8n
// reads the message and picks one of your replies), with a link to each kind
// of reply, and the "Test a message" tool.
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CircleHelp, Hand, ListOrdered, Moon, Sparkles, Tag } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { NumberPills } from '../../components/numbers/NumberPills.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useChatMenu } from '../../features/menus/useChatMenu.js';
import { useReplyItems } from '../../features/replies/useReplies.js';
import { useNumberScope } from './parts.jsx';
import { TestMatchCard } from './TestMatchCard.jsx';

export function AutomatedRepliesPage() {
  const { t } = useTranslation();
  const { business, businessId, canManage } = useCurrentBusiness();
  const { selected } = useNumberScope(businessId);
  const faqs = useReplyItems(businessId, 'faqs');
  const rules = useReplyItems(businessId, 'keyword-rules');
  const menu = useChatMenu(businessId, selected);
  if (!business) return <div className="flex justify-center p-10"><Spinner /></div>;

  // What answers on the number picked (all-numbers items + its own), switched on.
  const active = (items) => (items ?? []).filter((i) => i.isEnabled && (!selected || !i.accountId || i.accountId === selected)).length;
  // "All numbers": on if any number has it on (a number can have its own menu).
  const menuOn = selected ? menu.data?.settings.enabled : menu.data?.numbers?.length ? menu.data.numbers.some((n) => n.enabled) : menu.data?.settings.enabled;
  const steps = [
    { key: 'welcome', icon: Hand, to: 'welcome-messages' },
    { key: 'menu', icon: ListOrdered, to: 'menus', on: menuOn },
    { key: 'ai', icon: Sparkles, to: 'ai-assistant' },
    { key: 'keyword', icon: Tag, to: 'keyword-rules', count: rules.data && active(rules.data) },
    { key: 'faq', icon: CircleHelp, to: 'faqs', count: faqs.data && active(faqs.data) },
    { key: 'away', icon: Moon, to: 'away-messages' },
  ];

  return (
    <>
      <PageHeader title={t('nav.automatedReplies')} description={t('replies.overview.subtitle')} />
      <div className="space-y-6">
        {!business.automationEnabled && (
          <Alert tone="warning">
            {t('welcome.automationOff')}{' '}
            <Link to={`/b/${businessId}/settings`} className="font-medium underline">{t('nav.settings')}</Link>
          </Alert>
        )}
        <NumberPills businessId={businessId} label={t('replies.numberFilter')} />
        <Card>
          <CardHeader title={t('replies.overview.orderTitle')} description={t('replies.overview.orderDescription')} />
          <ol className="divide-y divide-slate-100">
            {steps.map((s, i) => (
              <li key={s.key}>
                <Link to={`/b/${businessId}/${s.to}`} className="flex items-start gap-3 px-5 py-4 hover:bg-slate-50">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-sm font-semibold text-emerald-700">{i + 1}</span>
                  <s.icon className="mt-1 size-4 shrink-0 text-slate-400" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                      {t(`replies.overview.steps.${s.key}.title`)}
                      {s.on !== undefined && <Badge tone={s.on ? 'success' : 'neutral'}>{t(s.on ? 'ordersPage.on' : 'ordersPage.off')}</Badge>}
                      {s.count !== undefined && <Badge tone={s.count ? 'success' : 'neutral'}>{t('replies.overview.activeCount', { count: s.count })}</Badge>}
                    </span>
                    <span className="mt-0.5 block text-sm text-slate-500">{t(`replies.overview.steps.${s.key}.description`)}</span>
                  </span>
                  <ArrowRight className="mt-1 size-4 shrink-0 text-slate-300 rtl:rotate-180" aria-hidden />
                </Link>
              </li>
            ))}
          </ol>
        </Card>
        {canManage ? <TestMatchCard businessId={businessId} business={business} /> : <Alert tone="info">{t('replies.test.ownersOnly')}</Alert>}
      </div>
    </>
  );
}
