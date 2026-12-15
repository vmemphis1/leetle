import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export interface ToastItem {
  id: number;
  message: string;
  tone?: 'info' | 'success' | 'warn';
}

interface ToastHostProps {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
  suppressed: boolean;
}

export function ToastHost({ toasts, onDismiss, suppressed }: ToastHostProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const announcedRef = useRef(new Set<number>());

  const visibleToasts = suppressed ? [] : toasts;

  useEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    if (visibleToasts.length > 0) {
      try {
        if (!el.matches(':popover-open')) {
          el.showPopover?.();
        }
      } catch {
        // Fallback when popover polyfill is loading
      }
    } else {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover?.();
        }
      } catch {
        // Ignore
      }
    }
  }, [visibleToasts.length]);

  useEffect(() => {
    const doc = document as Document & { ariaNotify?: (msg: string) => void };
    for (const t of visibleToasts) {
      if (!announcedRef.current.has(t.id)) {
        announcedRef.current.add(t.id);
        doc.ariaNotify?.(t.message);
      }
    }
  }, [visibleToasts]);

  // Auto-dismiss oldest toast unless keyboard focus is currently inside the toast region
  useEffect(() => {
    if (visibleToasts.length === 0) return;
    const oldest = visibleToasts[0];
    const timer = window.setTimeout(() => {
      if (popoverRef.current?.contains(document.activeElement)) return;
      onDismiss(oldest.id);
    }, 3600);
    return () => window.clearTimeout(timer);
  }, [visibleToasts, onDismiss]);

  return (
    <>
      <div
        ref={popoverRef}
        id="leetle-toast-stack"
        role="region"
        aria-label="Notifications"
        className="toast-stack"
        {...({ popover: 'manual' } as Record<string, string>)}
      >
        {visibleToasts.map((toast) => (
          <div key={toast.id} className={`toast toast--${toast.tone ?? 'info'}`}>
            <span className="toast__text">{toast.message}</span>
            <button
              type="button"
              className="toast__close"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      {/* Fallback live region for browsers without ariaNotify() */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {visibleToasts.at(-1)?.message ?? ''}
      </div>
    </>
  );
}
