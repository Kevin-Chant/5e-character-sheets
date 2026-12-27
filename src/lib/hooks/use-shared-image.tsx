import { useCallback, useEffect, useState } from "react";
import { useEncounter } from "src/lib/hooks/use-encounter";
import { useSettings } from "src/lib/hooks/use-settings";
import {
  deleteImage,
  downloadImage,
  hostHasImage,
  keepCopy,
  ownCopy,
  PreparedImage,
  readSharedImage,
  uploadImage,
} from "src/lib/play/shared-image";

const RETRY_MS = 5000;
// Lets the room's answer land first: it may already hold a newer image.
const SETTLE_MS = 2000;

export type ImageState = "loading" | "ready" | "missing";

// The table's current image as something an <img> can show. Mount once: the
// DM's copy of this is also what restores an image the sidecar has lost.
export function useSharedImage() {
  const { encounter, sessionStatus, sessionCode, isDm, showImage } =
    useEncounter();
  const {
    settings: { liveEditHost: host },
  } = useSettings();
  const code = sessionStatus === "connected" ? sessionCode : undefined;
  const image = readSharedImage(encounter.image);
  const id = image?.id;
  const [loaded, setLoaded] = useState<{ id: string; url: string }>();
  const [missingId, setMissingId] = useState<string>();

  useEffect(() => {
    if (!code || !id) return;
    let stale = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const blob =
          (await ownCopy(code, id)) ?? (await downloadImage(host, code, id));
        if (stale) return;
        if (blob) setLoaded({ id, url: URL.createObjectURL(blob) });
        else setMissingId(id);
      } catch {
        if (!stale) timer = setTimeout(load, RETRY_MS);
      }
    };
    void load();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [code, id, host]);

  useEffect(() => {
    if (!loaded) return;
    return () => URL.revokeObjectURL(loaded.url);
  }, [loaded]);

  useEffect(() => {
    if (!isDm || !code || !image) return;
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        if (await hostHasImage(host, code, image.id)) return;
        const blob = await ownCopy(code, image.id);
        if (!blob || stale) return;
        const restored = await uploadImage(host, code, { ...image, blob });
        await keepCopy(code, restored.id, blob);
        if (!stale) showImage(restored);
      } catch {
        // Asked again on the next connection.
      }
    }, SETTLE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [isDm, code, id, host]);

  const share = useCallback(
    async (prepared: PreparedImage) => {
      if (!code) return;
      const shared = await uploadImage(host, code, prepared);
      await keepCopy(code, shared.id, prepared.blob);
      showImage(shared);
    },
    [code, host, showImage],
  );
  const stop = useCallback(() => {
    showImage(undefined);
    if (code) deleteImage(host, code);
  }, [code, host, showImage]);

  const state: ImageState =
    loaded && loaded.id === id
      ? "ready"
      : missingId === id
        ? "missing"
        : "loading";
  return {
    connected: !!code,
    isDm,
    image: code ? image : undefined,
    url: state === "ready" ? loaded?.url : undefined,
    state,
    share,
    stop,
  };
}
