import { ChangeEvent, useEffect, useRef, useState } from "react";
import { FaExpand, FaImage } from "react-icons/fa6";
import { useSharedImage } from "src/lib/hooks/use-shared-image";
import { PreparedImage, prepareImage } from "src/lib/play/shared-image";
import ImageViewer from "./image-viewer";

// The picture the DM is showing the table, and for the DM, choosing it.
export default function SharedImagePanel() {
  const { connected, isDm, image, url, state, share, stop } = useSharedImage();
  const [open, setOpen] = useState(false);
  // By image, so a new one shows itself.
  const [foldedId, setFoldedId] = useState<string>();
  if (!connected) return null;
  if (!image)
    return isDm ? <ImageChooser label="Show an image" onShare={share} /> : null;
  const folded = foldedId === image.id;

  return (
    <section className="shared-image" aria-label="Shared image">
      <div className="shared-image-head">
        <span className="play-rail-heading">
          {isDm ? "Your players see" : "Your DM is showing"}
        </span>
        <button
          type="button"
          onClick={() => setFoldedId(folded ? undefined : image.id)}
        >
          {folded ? "Show" : "Hide"}
          {isDm && " here"}
        </button>
        {isDm && (
          <>
            <ImageChooser label="Change" onShare={share} />
            <button type="button" onClick={stop}>
              Stop showing
            </button>
          </>
        )}
      </div>
      {!folded &&
        (url ? (
          <button
            type="button"
            className="shared-image-frame"
            aria-label="Open the image full screen"
            onClick={() => setOpen(true)}
          >
            <img
              src={url}
              width={image.width}
              height={image.height}
              alt="Shared by the DM"
            />
            <FaExpand aria-hidden />
          </button>
        ) : (
          <p className="text-muted">
            {state === "loading"
              ? "Loading the image…"
              : isDm
                ? "The live server no longer has this image. Choose it again to show it."
                : "The image isn't available right now. It comes back when your DM does."}
          </p>
        ))}
      {open && url && <ImageViewer url={url} close={() => setOpen(false)} />}
    </section>
  );
}

// Picking a file only previews it: the wrong map can't be taken back.
function ImageChooser({
  label,
  onShare,
}: {
  label: string;
  onShare: (image: PreparedImage) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PreparedImage & { url: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!picked) return;
    return () => URL.revokeObjectURL(picked.url);
  }, [picked]);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // So choosing the same file again still counts as a change.
    e.target.value = "";
    if (!file) return;
    void attempt(async () => {
      const prepared = await prepareImage(file);
      setPicked({ ...prepared, url: URL.createObjectURL(prepared.blob) });
    });
  };

  return (
    <div className="image-chooser">
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        aria-label="Image to show"
        onChange={pick}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <FaImage aria-hidden /> {busy && !picked ? "Preparing…" : label}
      </button>
      {picked && (
        <div className="image-chooser-preview">
          <img src={picked.url} alt="Preview — not shown to anyone yet" />
          <div className="row">
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={() =>
                attempt(async () => {
                  await onShare(picked);
                  setPicked(undefined);
                })
              }
            >
              {busy ? "Sharing…" : "Show to players"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPicked(undefined)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="image-chooser-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
