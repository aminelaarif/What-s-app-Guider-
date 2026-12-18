import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { cn } from './cn.js';

const TONES = {
  error: { cls: 'border-red-200 bg-red-50 text-red-800', Icon: CircleAlert },
  success: { cls: 'border-emerald-200 bg-emerald-50 text-emerald-800', Icon: CircleCheck },
  info: { cls: 'border-sky-200 bg-sky-50 text-sky-800', Icon: Info },
  warning: { cls: 'border-amber-200 bg-amber-50 text-amber-900', Icon: TriangleAlert },
};

export function Alert({ tone = 'info', children, className }) {
  if (!children) return null;
  const { cls, Icon } = TONES[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex gap-2 rounded-md border px-3 py-2 text-sm', cls, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>{children}</div>
    </div>
  );
}
