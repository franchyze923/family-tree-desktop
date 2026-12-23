import { ReactNode, useEffect, useRef, useState } from "react";
import { usePhotoUrl } from "../lib/photos";
import { Icon } from "./Icons";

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
  // el.close() fires a "close" event asynchronously; we must not treat that as the user closing.
  const programmatic = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) { programmatic.current = true; el.close(); }
  }, [open]);
  const handleClose = () => {
    if (programmatic.current) { programmatic.current = false; return; }
    onClose();
  };
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} onClose={handleClose} onCancel={(e) => { e.preventDefault(); onClose(); }} aria-label={title}>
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
      <button className="btn link" onClick={onDismiss} aria-label="Dismiss"><Icon name="close" /></button>
    </div>
  );
}


/** A small question mark that shows an explanation on hover or focus, and stays open when clicked. */
export function Hint({ text, label = "What is this for?" }: { text: string; label?: string }) {
  const [pinned, setPinned] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!pinned) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setPinned(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setPinned(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [pinned]);
  return (
    <span ref={ref} className={`hint ${pinned ? "pinned" : ""}`}>
      <button type="button" className="hint-btn" aria-label={label} aria-expanded={pinned} onClick={() => setPinned((p) => !p)}>
        <Icon name="help" size="1.05em" />
      </button>
      <span className="hint-bubble" role="tooltip">{text}</span>
    </span>
  );
}