import { useEffect, useId, useRef, useState, type ReactNode } from "react";

interface Props {
  label: string;
  icon: ReactNode;
  /** Buttons. Choosing one closes the menu. */
  children: ReactNode;
  /** Stays open while choosing. */
  stay?: boolean;
  /** Shows the label beside the icon. */
  text?: boolean;
}

/** A button that shows more buttons below it. */
export function Menu({ label, icon, children, stay = false, text = false }: Props) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: Event) => {
      if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onOutside);
    document.addEventListener("focusin", onOutside);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      document.removeEventListener("focusin", onOutside);
    };
  }, [open]);

  return (
    <div
      ref={wrapper}
      className="menu"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button
        ref={button}
        className={text ? "quiet" : "quiet icon"}
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {icon}
        {text && ` ${label}`}
      </button>
      {open && (
        <div
          id={id}
          className="menu-items"
          onClick={() => {
            if (stay) return;
            // The chosen button disappears, and dialogs give focus back to what had it before.
            button.current?.focus();
            setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}
