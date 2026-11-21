import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState } from "react";
import { cleanVideoLabel } from "../../shared/workspace";

interface LabelModalProps {
  /** Current text in the tile badge. */
  label: string;
  onClose: () => void;
  onSave: (label: string) => void;
}

/** Small custom-label prompt; the Save button rejects blank input. Base UI owns focus and Escape. */
export function LabelModal({ label, onClose, onSave }: LabelModalProps) {
  const [value, setValue] = useState(label);
  const inputRef = useRef<HTMLInputElement>(null);
  const clean = cleanVideoLabel(value);

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="modal-backdrop" />
        <Dialog.Viewport className="modal-viewport">
          <Dialog.Popup className="modal label-modal" initialFocus={inputRef}>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (clean.length > 0) onSave(clean);
              }}
            >
              <div className="modal-header">
                <Dialog.Title>Video label</Dialog.Title>
                <span className="spacer" />
                <Dialog.Close title="Close without saving">Close</Dialog.Close>
              </div>
              <div className="modal-body">
                <label className="field">
                  Label
                  <input
                    ref={inputRef}
                    value={value}
                    maxLength={80}
                    onChange={(event) => setValue(event.target.value)}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </label>
                <Dialog.Description className="hint">Up to 80 characters. Shown on the tile and as the choreography table column header.</Dialog.Description>
              </div>
              <div className="modal-footer">
                <span className="spacer" />
                <Dialog.Close>Cancel</Dialog.Close>
                <button type="submit" className="primary" disabled={clean.length === 0}>
                  Save
                </button>
              </div>
            </form>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
