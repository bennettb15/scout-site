import { useEffect, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CheckCircle2, Flag, Search } from "lucide-react";
import { galleryPhotoStatus } from "../lib/galleryData";
import "../GalleryPage.css";

const statusBadges = {
  pending: { label: "Pending Review", Icon: Search },
  resolved: { label: "Resolved", Icon: CheckCircle2 },
  flagged: { label: "Flagged", Icon: Flag },
};

export function PhotoStatusBadge({ status }) {
  const badge = statusBadges[status];
  if (!badge) return null;
  const { Icon, label } = badge;
  return (
    <span className={`gallery-photo-status ${status}`} title={label} role="img" aria-label={label}>
      <Icon size={14} aria-hidden="true" /><span>{label}</span>
    </span>
  );
}

export function FlagReason({ status, reason }) {
  if (!statusBadges[status] || !reason) return null;
  return <p className={`photo-flag-reason ${status}`}>{reason}</p>;
}

const longDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "long", day: "numeric", year: "numeric",
});

export function PhotoViewer({ photos, index, onIndexChange, onClose, children }) {
  const closeButton = useRef(null);
  const opener = useRef(null);
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, []);
  const photo = photos[index];
  if (!photo) return null;
  const label = photo.displayName || "Property photo";
  const captured = new Date(photo.capturedAt || "");
  const status = photo.badge ?? galleryPhotoStatus(photo);
  function move(step) {
    onIndexChange((index + step + photos.length) % photos.length);
  }
  function handleKey(event) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  }
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="gallery-lightbox">
          <Dialog.Content className="gallery-lightbox-inner" aria-describedby={undefined}
            onKeyDown={handleKey}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              opener.current = document.activeElement;
              closeButton.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              opener.current?.focus({ preventScroll: true });
            }}>
            <div className="gallery-lightbox-toolbar">
              <span aria-live="polite">{index + 1} of {photos.length}</span>
              {children}
              <Dialog.Close ref={closeButton} aria-label="Close photo viewer">Close ×</Dialog.Close>
            </div>
            {photo.previewUrl ? (
              <div className="gallery-lightbox-media">
                <img src={photo.previewUrl} alt={label} />
                <PhotoStatusBadge status={status} />
              </div>
            ) : <p>Preview unavailable for this photo.</p>}
            <FlagReason status={status} reason={photo.flagReason} />
            <div className="gallery-lightbox-footer">
              <button type="button" onClick={() => move(-1)} disabled={photos.length < 2}>← Previous</button>
              <div>
                <Dialog.Title asChild><strong>{label}</strong></Dialog.Title>
                <span>{Number.isNaN(captured.getTime()) ? "Undated" : longDate.format(captured)}</span>
              </div>
              <button type="button" onClick={() => move(1)} disabled={photos.length < 2}>Next →</button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
