import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui/Badge.jsx';

const TONE = {
  CONNECTED: 'success',
  QR_PENDING: 'warning',
  RECONNECTING: 'warning',
  INITIALIZING: 'info',
  AUTHENTICATING: 'info',
  AUTH_FAILED: 'danger',
  FAILED: 'danger',
};

export function ConnectionStatusBadge({ status }) {
  const { t } = useTranslation();
  const tone = TONE[status] ?? 'neutral';
  return (
    <Badge tone={tone}>
      <span
        className={`size-1.5 rounded-full ${
          { success: 'bg-emerald-500', warning: 'bg-amber-500', info: 'bg-sky-500', danger: 'bg-red-500' }[tone] ?? 'bg-slate-400'
        }`}
        aria-hidden
      />
      {t(`connections.status.${status}`, { defaultValue: status })}
    </Badge>
  );
}
