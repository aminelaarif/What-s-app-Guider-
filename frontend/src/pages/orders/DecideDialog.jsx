// Confirm or reject an order. Shows the message the customer is about to get.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/Modal.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { Textarea } from '../../components/ui/Input.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useDecideOrder, useOrderMessage } from '../../features/orders/useOrders.js';
import { fillTemplate } from '../../lib/template.js';
import { errorMessage } from '../../lib/errors.js';
import { Bubble } from '../replies/parts.jsx';

export function DecideDialog({ businessId, order, status, onClose }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const message = useOrderMessage(businessId, order.id, status);
  const decide = useDecideOrder(businessId);
  const rejecting = status === 'rejected';
  const error = decide.error || message.error;

  const submit = (e) => {
    e.preventDefault();
    decide.mutate({ orderId: order.id, status, reason: reason.trim() }, { onSuccess: onClose });
  };

  return (
    <Modal open onClose={onClose} title={t(`ordersPage.dialog.${status}`, { number: order.number })}>
      <form onSubmit={submit} className="space-y-4">
        {rejecting && (
          <FormField label={t('ordersPage.reason')} optional={t('common.optional')} hint={t('ordersPage.reasonHint')}>
            <Textarea rows={2} maxLength={500} dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
        )}
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">{t('ordersPage.customerGets')}</p>
          {message.isPending ? <Spinner /> : message.data && <Bubble text={fillTemplate(message.data.text, { reason })} language={message.data.language} />}
        </div>
        {error && <Alert tone="error">{errorMessage(t, error)}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant={rejecting ? 'danger' : 'primary'} loading={decide.isPending} disabled={!message.data}>
            {t(rejecting ? 'ordersPage.rejectAndSend' : 'ordersPage.confirmAndSend')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
