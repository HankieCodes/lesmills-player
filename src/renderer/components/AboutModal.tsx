import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useState } from "react";
import { PRODUCT_NAME, THIRD_PARTY_NOTICES, type AboutInfo } from "../../shared/about";

/** The About window: version, copyright, third-party components and the full acknowledgements. */
export function AboutModal({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void window.lmplayer.about().then(
      (next) => {
        if (live) setInfo(next);
      },
      (reason: unknown) => {
        if (live) setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const openAcknowledgements = async () => {
    setOpenError(await window.lmplayer.openAcknowledgements());
  };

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
          <Dialog.Popup className="modal about-modal">
            <div className="modal-header">
              <Dialog.Title>About {PRODUCT_NAME}</Dialog.Title>
              <span className="spacer" />
              <Dialog.Close>Close</Dialog.Close>
            </div>
            <div className="modal-body">
              <div className="about-identity">
                <img className="about-icon" src="icon.png" alt="" />
                <div>
                  <div className="about-name">{info?.name ?? PRODUCT_NAME}</div>
                  <div className="about-version">{info ? `Version ${info.version}` : "Loading…"}</div>
                  <div className="hint">{info?.copyright}</div>
                </div>
              </div>

              {info && (
                <p className="hint about-runtime">
                  Electron {info.electron} · Chromium {info.chromium} · Node {info.node} · {info.platform} {info.arch}
                </p>
              )}

              <h2>Third-party software</h2>
              <div className="about-table">
                {THIRD_PARTY_NOTICES.map((notice) => (
                  <div className="about-row" key={notice.name}>
                    <div>
                      <strong>{notice.name}</strong> {notice.version}
                      <div className="hint">{notice.role}</div>
                    </div>
                    <span className="about-license">{notice.license}</span>
                  </div>
                ))}
              </div>
              <p className="hint">
                Full license texts and copyright notices are in ACKNOWLEDGEMENTS.txt, which ships with the app and is reproduced below.
              </p>

              {error && <p className="hint">Could not load the acknowledgements: {error}</p>}
              {openError && <p className="hint">{openError}</p>}
              {info?.acknowledgements && <pre className="about-acknowledgements">{info.acknowledgements}</pre>}
            </div>
            <div className="modal-footer">
              <button type="button" onClick={() => void openAcknowledgements()}>
                Open ACKNOWLEDGEMENTS.txt
              </button>
              <span className="spacer" />
              <Dialog.Close>Close</Dialog.Close>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
