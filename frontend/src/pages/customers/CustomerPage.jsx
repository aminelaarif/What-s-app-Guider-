// One customer on one WhatsApp number: what the team knows about them, their
// chats and orders, block and spammer mark. The same person on another of the
// business's numbers is a separate customer, with a link to switch.
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Ban, MessagesSquare, OctagonAlert, Smartphone } from 'lucide-react';
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { Input, Select, Textarea } from '../../components/ui/Input.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useCustomer, useUpdateCustomer } from '../../features/customers/useCustomers.js';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { errorMessage } from '../../lib/errors.js';
import { formatDateTime } from '../../lib/relativeTime.js';
import { Avatar } from '../conversations/ConversationList.jsx';
import { customerName, previewText, shortTime } from '../conversations/format.js';
import { KeywordsInput, languagesFor } from '../replies/parts.jsx';

const ORDER_TONES = { new: 'warning', confirmed: 'success', rejected: 'danger' };

export function CustomerPage() {
  const { t } = useTranslation();
  const { customerId } = useParams();
  const { businessId, business } = useCurrentBusiness();
  const query = useCustomer(businessId, customerId);
  return (
    <>
      <Link to={`/b/${businessId}/customers`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="size-4 rtl:-scale-x-100" aria-hidden />{t('nav.customers')}
      </Link>
      {query.error?.status === 404 ? <Alert tone="info">{t('customersPage.notFound')}</Alert>
        : query.error ? <Alert tone="error">{errorMessage(t, query.error)}</Alert>
          : query.isPending || !business ? <div className="flex justify-center p-10"><Spinner /></div>
            : <Customer key={customerId} businessId={businessId} business={business} data={query.data} />}
    </>
  );
}

function Customer({ businessId, business, data }) {
  const { t, i18n } = useTranslation();
  const { customer: c, conversations, orders, onOtherNumbers } = data;
  const { data: accounts = [] } = useWhatsAppAccounts(businessId);
  const label = (id) => accounts.find((a) => a.id === id)?.label ?? '';
  const name = customerName(c, t);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={name} className="size-14 text-lg" />
        <div className="min-w-0 flex-1">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight text-slate-900">
            <bdi className="truncate">{name}</bdi>
            {c.isBlocked && <Badge tone="danger">{t('customersPage.blocked')}</Badge>}
            {c.spam && <Badge tone="warning">{t('spam.tag')}</Badge>}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            <bdi dir="ltr">{c.phoneNumber ?? t('inbox.hiddenNumber')}</bdi>
            {' · '}{t('inbox.customerSince', { date: formatDateTime(c.firstContactAt, i18n.language) })}
          </p>
        </div>
      </div>

      <Card>
        <CardBody className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="flex items-center gap-2 text-slate-900">
            <Smartphone className="size-4 text-emerald-600" aria-hidden />{t('customersPage.writesTo', { label: label(c.accountId) })}
          </span>
          {onOtherNumbers.length > 0 && (
            <span className="flex flex-wrap items-center gap-x-2 text-slate-600">
              {t('customersPage.alsoOn')}
              {onOtherNumbers.map((o) => <Link key={o.customerId} to={`/b/${businessId}/customers/${o.customerId}`} className="font-medium text-emerald-700 hover:underline">{label(o.accountId)}</Link>)}
            </span>
          )}
          {accounts.length > 1 && <span className="w-full text-xs text-slate-500">{t('customersPage.perNumber')}</span>}
        </CardBody>
      </Card>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <Details businessId={businessId} business={business} customer={c} />
          <Protection businessId={businessId} customer={c} name={name} />
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title={t('customersPage.chats')} />
            <List items={conversations} empty={t('customersPage.noChats')}>
              {(x) => (
                <Link to={`/b/${businessId}/conversations/${x.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                  <MessagesSquare className="size-4 shrink-0 text-slate-400" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-700" dir="auto">{previewText(x.lastMessagePreview, t)}</span>
                  <Badge>{t(`inbox.status.${x.status}`)}</Badge>
                  <span className="shrink-0 text-xs text-slate-400">{shortTime(x.lastMessageAt, i18n.language)}</span>
                </Link>
              )}
            </List>
          </Card>
          <Card>
            <CardHeader title={t('nav.orders')} />
            <List items={orders} empty={t('customersPage.noOrders')}>
              {(o) => (
                <div className="flex items-center gap-3 px-5 py-3 text-sm">
                  <span className="shrink-0 font-medium text-slate-900">{t('ordersPage.number', { number: o.number })}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-600" dir="auto">{o.items}</span>
                  <Badge tone={ORDER_TONES[o.status]}>{t(`ordersPage.status.${o.status}`)}</Badge>
                  <span className="shrink-0 text-xs text-slate-400">{shortTime(o.createdAt, i18n.language)}</span>
                </div>
              )}
            </List>
          </Card>
        </div>
      </div>
    </div>
  );
}

function List({ items, empty, children }) {
  if (!items.length) return <p className="px-5 py-4 text-sm text-slate-500">{empty}</p>;
  return <ul className="divide-y divide-slate-100">{items.map((x) => <li key={x.id}>{children(x)}</li>)}</ul>;
}

function Details({ businessId, business, customer: c }) {
  const { t } = useTranslation();
  const save = useUpdateCustomer(businessId, c.id);
  const saved = { displayName: c.displayName ?? '', language: c.language ?? '', tags: c.tags, notes: c.notes ?? '' };
  // Only what was changed here: the rest follows the saved customer (someone
  // else, or the bot for the language, may change it meanwhile).
  const [edits, setEdits] = useState({});
  const form = { ...saved, ...edits };
  const set = (patch) => { setEdits((e) => ({ ...e, ...patch })); if (!save.isPending) save.reset(); };
  const submit = (e) => {
    e.preventDefault();
    save.mutate({ ...edits, ...('language' in edits && { language: edits.language || null }) }, { onSuccess: () => setEdits({}) });
  };
  const errors = save.error?.fieldErrors?.() ?? {};

  return (
    <Card>
      <CardHeader title={t('customersPage.details')} description={t('customersPage.detailsDescription')} />
      <form onSubmit={submit} noValidate>
        <CardBody className="space-y-4">
          <FormField label={t('customersPage.name')} hint={t('customersPage.nameHint', { placeholder: '{{customer_name}}' })} error={errors.displayName}>
            <Input value={form.displayName} maxLength={120} dir="auto" placeholder={c.profileName ?? ''} onChange={(e) => set({ displayName: e.target.value })} />
          </FormField>
          <FormField label={t('customersPage.language')} hint={t('customersPage.languageHint')} error={errors.language}>
            <Select value={form.language} onChange={(e) => set({ language: e.target.value })}>
              <option value="">{t('customersPage.languageUnknown')}</option>
              {languagesFor(business, c.language ? [c.language] : []).map((l) => <option key={l} value={l}>{t(`languages.${l}`)}</option>)}
            </Select>
          </FormField>
          <div>
            <label htmlFor="customer-tags" className="mb-1.5 block text-sm font-medium text-slate-700">{t('customersPage.tags')}</label>
            <KeywordsInput id="customer-tags" value={form.tags} onChange={(tags) => set({ tags: tags.map((x) => x.slice(0, 40)).slice(0, 20) })} placeholder={t('customersPage.tagsPlaceholder')} />
          </div>
          <FormField label={t('customersPage.notes')} hint={t('customersPage.notesHint')} error={errors.notes}>
            <Textarea rows={4} maxLength={4000} dir="auto" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
          </FormField>
        </CardBody>
        <CardFooter>
          {save.isSuccess && <span className="text-sm text-emerald-700">{t('common.saved')}</span>}
          {save.error && <span className="text-sm text-red-700">{errorMessage(t, save.error)}</span>}
          <Button type="submit" loading={save.isPending} disabled={!Object.keys(edits).length}>{save.isPending ? t('common.saving') : t('common.save')}</Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function Protection({ businessId, customer: c, name }) {
  const { t } = useTranslation();
  const save = useUpdateCustomer(businessId, c.id);
  const [confirm, setConfirm] = useState(false);
  return (
    <Card>
      <CardHeader title={t('customersPage.protection')} />
      <CardBody className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-60 text-slate-600">{t(c.isBlocked ? 'customersPage.blockedHint' : 'customersPage.blockHint')}</p>
          {c.isBlocked
            ? <Button size="sm" variant="secondary" loading={save.isPending} onClick={() => save.mutate({ isBlocked: false })}>{t('customersPage.unblock')}</Button>
            : <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}><Ban className="size-4" aria-hidden />{t('customersPage.block')}</Button>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="min-w-0 flex-1 basis-60 text-slate-600">
            {t('customersPage.spamHint')}
            {c.spam?.floodCount > 0 && <span className="block text-xs text-slate-500">{t('spam.times', { count: c.spam.floodCount })}</span>}
          </p>
          <Button size="sm" variant="secondary" disabled={save.isPending} onClick={() => save.mutate({ spam: !c.spam })}>
            <OctagonAlert className="size-4" aria-hidden />{t(c.spam ? 'spam.unmark' : 'spam.mark')}
          </Button>
        </div>
        {save.error && !confirm && <Alert tone="error">{errorMessage(t, save.error)}</Alert>}
      </CardBody>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => save.mutate({ isBlocked: true }, { onSettled: () => setConfirm(false) })}
        loading={save.isPending}
        title={t('customersPage.blockTitle', { name })}
        description={t('customersPage.blockDescription')}
        confirmLabel={t('customersPage.block')}
      />
    </Card>
  );
}
