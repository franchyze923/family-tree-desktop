import { ReactNode, useEffect, useRef } from "react";
import { usePhotoUrl } from "../lib/photos";

export function Avatar({ sex, name, size, mediaId }: { sex: string; name: string; size?: "lg"; mediaId?: number | null }) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  const url = usePhotoUrl(mediaId ?? null, "thumb");
  return (
    <span className={`avatar ${sex} ${size ?? ""} ${url ? "has-photo" : ""}`} aria-hidden="true">
      {url ? <img src={url} alt="" /> : initial}
    </span>
  );
}

/** Native <dialog>, opened as a modal while `open` is true. */
export function Dialog({ open, title, onClose, children, footer, wide }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} onClose={onClose} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-label={title}>
      {open && (
        <>
          <div className="dialog-head"><h2>{title}</h2></div>
          <div className="dialog-body">{children}</div>
          {footer && <div className="dialog-foot">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

export interface ToastState { text: string; kind: "info" | "error"; action?: { label: string; run: () => void } }

export function Toast({ toast, onDismiss }: { toast: ToastState | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onDismiss, toast.action ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast, onDismiss]);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.kind}`} role="status">
      <span>{toast.text}</span>
      {toast.action && <button className="btn link" onClick={() => { toast.action!.run(); onDismiss(); }}>{toast.action.label}</button>}
      <button className="btn link" onClick={onDismiss} aria-label="Dismiss">✕</button>
    </div>
  );
}
