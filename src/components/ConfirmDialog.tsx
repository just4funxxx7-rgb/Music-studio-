import React from 'react';
import { Loader2 } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md space-y-5 rounded-xl border border-[#2c3340] bg-[#14171d] p-6 shadow-2xl">
        <div className="space-y-2">
          <h2 id="confirm-dialog-title" className="text-base font-semibold text-[#f2f1ed]">
            {title}
          </h2>
          <p className="text-sm leading-relaxed text-[#a8b0bf]">{description}</p>
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-[#2c3340] bg-[#1b1f27] px-4 py-2 text-xs font-medium text-[#d5dbe6] transition-colors hover:border-[#4b5567] hover:text-[#f2f1ed] disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
              destructive
                ? 'bg-[#d9534f] text-white hover:bg-[#e16460]'
                : 'bg-[#e59a2b] text-[#0d0f12] hover:bg-[#f0ab42]'
            }`}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
