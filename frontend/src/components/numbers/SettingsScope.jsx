// The card at the top of every settings page that works per WhatsApp number
// (hours, away, handoff, AI): whose settings these are, buttons to switch
// between numbers, and the switch between shared and own settings.
//
// accountId comes from useScopedSettings: null = the shared settings.
// own / shared: the page's "use own" and "use shared" mutations.
// texts: { shared, usesShared, hasOwn, useSharedDescription }: translation keys.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Layers, Smartphone, Undo2 } from 'lucide-react';
import { Card, CardBody } from '../ui/Card.jsx';
import { Button } from '../ui/Button.jsx';
import { Alert } from '../ui/Alert.jsx';
import { ConfirmDialog } from '../ui/ConfirmDialog.jsx';
import { useWhatsAppAccounts } from '../../features/whatsapp/useWhatsApp.js';
import { errorMessage } from '../../lib/errors.js';
import { NumberPills } from './NumberPills.jsx';

export function SettingsScope({ businessId, accountId, usesShared, canManage, own, shared, texts, children }) {
  const { t } = useTranslation();
  const { data: accounts = [] } = useWhatsAppAccounts(businessId);
  const [confirm, setConfirm] = useState(false);
  const several = accounts.length > 1;
  const account = several ? accounts.find((a) => a.id === accountId) : accounts[0];

  let hint = t(texts.shared);
  if (accountId) hint = t(usesShared ? texts.usesShared : texts.hasOwn);
  else if (account) hint = t('availability.onlyNumberHint');

  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {account ? <Smartphone className="size-5 shrink-0 text-emerald-600" aria-hidden /> : <Layers className="size-5 shrink-0 text-slate-500" aria-hidden />}
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900">
                {account ? t('availability.editingNumber', { label: account.label }) : t('availability.editingShared')}
                {account?.phoneNumber && <> <bdi className="font-normal text-slate-500" dir="ltr">{account.phoneNumber}</bdi></>}
              </p>
              <p className="text-sm text-slate-500">{hint}</p>
            </div>
          </div>
          {accountId && canManage && (usesShared ? (
            <Button size="sm" variant="secondary" loading={own.isPending} onClick={() => own.mutate()}>
              <Copy className="size-4" aria-hidden />{t('availability.useOwn')}
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              <Undo2 className="size-4" aria-hidden />{t('availability.useShared')}
            </Button>
          ))}
        </div>
        {several && <NumberPills businessId={businessId} label={t('availability.scopeLabel')} />}
        {children}
        {(own.error || shared.error) && <Alert tone="error">{errorMessage(t, own.error || shared.error)}</Alert>}
      </CardBody>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => shared.mutate(undefined, { onSuccess: () => setConfirm(false) })}
        loading={shared.isPending}
        title={t('availability.useSharedTitle')}
        description={t(texts.useSharedDescription, { label: account?.label ?? '' })}
        confirmLabel={t('availability.useShared')}
      />
    </Card>
  );
}
