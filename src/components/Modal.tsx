import { X } from 'lucide-react';
import type { ReactNode } from 'react';

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="dialog-huelle" role="presentation" onClick={onClose}>
      <div
        className={`dialog${wide ? ' dialog--breit' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog__kopf">
          <div>
            <h2 className="dialog__titel">{title}</h2>
            {subtitle && <p className="dialog__satz">{subtitle}</p>}
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="Schließen">
            <X />
          </button>
        </div>
        <div className="dialog__inhalt">{children}</div>
      </div>
    </div>
  );
}
