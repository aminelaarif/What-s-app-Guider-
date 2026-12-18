import { cn } from './cn.js';

export const controlClasses =
  'block w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-xs placeholder:text-slate-400 ' +
  'focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 ' +
  'disabled:bg-slate-50 disabled:text-slate-500 aria-[invalid=true]:border-red-500';

export function Input({ className, ...props }) {
  return <input className={cn(controlClasses, 'h-10', className)} {...props} />;
}

export function Select({ className, children, ...props }) {
  return (
    <select className={cn(controlClasses, 'h-10 pe-8', className)} {...props}>
      {children}
    </select>
  );
}

export function Textarea({ className, ...props }) {
  return <textarea className={cn(controlClasses, 'py-2', className)} rows={3} {...props} />;
}
