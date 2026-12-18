// Small dropdown menu: opens on click, closes on outside click or Escape.
import { useEffect, useRef, useState } from 'react';
import { cn } from './cn.js';

export function Menu({ trigger, children, align = 'end', className }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      {trigger({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div
          role="menu"
          className={cn(
            'absolute z-30 mt-1.5 min-w-56 rounded-lg border border-slate-200 bg-white p-1 shadow-lg',
            align === 'end' ? 'end-0' : 'start-0',
            className,
          )}
          onClick={(e) => e.target.closest('[data-close-menu]') && setOpen(false)}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ icon: Icon, children, active, className, ...props }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-close-menu
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-start text-sm text-slate-700 hover:bg-slate-100',
        active && 'bg-slate-100 font-medium text-slate-900',
        className,
      )}
      {...props}
    >
      {Icon && <Icon className="size-4 shrink-0 text-slate-500" aria-hidden />}
      <span className="flex-1 truncate">{children}</span>
    </button>
  );
}

export function MenuLabel({ children }) {
  return <p className="px-2.5 pt-2 pb-1 text-xs font-medium text-slate-500">{children}</p>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-slate-200" />;
}
