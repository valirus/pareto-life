import { useEffect, useId, useRef, useState } from "react";

interface Props {
  label: string;
  text: string;
}

export default function InfoBubble({ label, text }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement null |>(null);
  const tipId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span className="info-bubble" ref={wrapRef}>
      <button
        type="button"
        className={`info-bubble__btn${open ? " is-open" : ""}`}
        aria-label={`Qué es ${label}`}
        aria-expanded={open}
        aria-controls={tipId}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        ?
      </button>
      {open && (
        <span id={tipId} role="tooltip" className="info-bubble__pop">
          <strong>{label}</strong>
          <span>{text}</span>
        </span>
      )}
    </span>
  );
}
