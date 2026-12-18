import { cn } from './cn.js';

export function Card({ className, children }) {
  return <section className={cn('rounded-lg border border-slate-200 bg-white', className)}>{children}</section>;
}

export function CardHeader({ title, description, actions }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
      </div>
      {actions}
    </div>
  );
}

export function CardBody({ className, children }) {
  return <div className={cn('px-5 py-5', className)}>{children}</div>;
}

export function CardFooter({ children }) {
  return (
    <div className="flex items-center justify-end gap-3 rounded-b-lg border-t border-slate-200 bg-slate-50 px-5 py-3">
      {children}
    </div>
  );
}
