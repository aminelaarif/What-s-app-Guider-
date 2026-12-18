// WhatsApp-style ticks for replies: clock (waiting), ✓ sent, ✓✓ delivered, blue ✓✓ read.
import { useTranslation } from 'react-i18next';
import { AlertCircle, Check, CheckCheck, Clock } from 'lucide-react';

export function MessageTicks({ status }) {
  const { t } = useTranslation();
  const label = t(`inbox.ticks.${status}`, { defaultValue: status });
  const icon = {
    queued: <Clock className="size-3.5" />,
    sending: <Clock className="size-3.5" />,
    sent: <Check className="size-3.5" />,
    delivered: <CheckCheck className="size-3.5" />,
    read: <CheckCheck className="size-3.5 text-sky-500" />,
    played: <CheckCheck className="size-3.5 text-sky-500" />,
    failed: <AlertCircle className="size-3.5 text-red-600" />,
  }[status];
  if (!icon) return null;
  return (
    <span title={label} className="inline-flex text-slate-400" data-status={status}>
      {icon}
      <span className="sr-only">{label}</span>
    </span>
  );
}
