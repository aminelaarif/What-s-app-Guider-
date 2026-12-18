// The QR code and the steps to scan it.
import { useTranslation } from 'react-i18next';
import { FlaskConical } from 'lucide-react';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { useQr, useSimulateScan } from '../../features/whatsapp/useWhatsApp.js';

export function QrPanel({ businessId, account }) {
  const { t } = useTranslation();
  const { data: qr } = useQr(businessId, account.id, true);
  const simulate = useSimulateScan(businessId);

  return (
    <div className="grid gap-8 md:grid-cols-[1fr_auto] md:items-center">
      <div>
        <h3 className="text-base font-semibold text-slate-900">{t('connections.scanTitle')}</h3>
        <ol className="mt-4 space-y-3">
          {['step1', 'step2', 'step3'].map((step, i) => (
            <li key={step} className="flex gap-3 text-sm text-slate-700">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-700">
                {i + 1}
              </span>
              <span className="pt-0.5">{t(`connections.${step}`)}</span>
            </li>
          ))}
        </ol>
        {qr?.refreshCount && (
          <p className="mt-5 text-xs text-slate-500">
            {t('connections.qrRefresh', { count: qr.refreshCount, max: qr.maxRefreshes })}
          </p>
        )}
      </div>

      <div className="flex flex-col items-center">
        <div className="flex size-64 items-center justify-center rounded-lg border border-slate-200 bg-white p-2">
          {qr?.qrDataUrl ? (
            <img src={qr.qrDataUrl} alt={t('connections.scanTitle')} className="size-full" />
          ) : (
            <div className="flex flex-col items-center gap-2 text-sm text-slate-500">
              <Spinner />
              {t('connections.qrLoading')}
            </div>
          )}
        </div>
        {qr?.isTestMode && (
          <div className="mt-3 flex flex-col items-center gap-2">
            <p className="flex items-center gap-1.5 text-xs text-amber-700">
              <FlaskConical className="size-3.5" aria-hidden />
              {t('connections.testMode')}
            </p>
            <Button size="sm" variant="secondary" loading={simulate.isPending} onClick={() => simulate.mutate(account.id)}>
              {t('connections.simulateScan')}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
