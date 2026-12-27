import { SharedImage } from "src/lib/play/encounter";
import { realmForSession } from "src/lib/play/session";

// Getting the DM's picture to the table: shrunk here, relayed over plain HTTP
// by the sidecar (which holds it only while the table is occupied), and kept in
// this browser so the DM can put it back when the sidecar forgets it.

const MAX_SIDE = 2560;
// Under the sidecar's own 2 MiB limit.
const TARGET_BYTES = 1_900_000;

export function fitWithin(
  width: number,
  height: number,
  max: number,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// An encounter arrives from peers, and `id` ends up in a URL.
export function readSharedImage(raw: unknown): SharedImage | undefined {
  const image = raw as SharedImage | undefined;
  return typeof image?.id === "string" &&
    /^[0-9a-f]{32}$/.test(image.id) &&
    image.width > 0 &&
    image.height > 0
    ? image
    : undefined;
}

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
}

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

// Re-encoding also drops whatever the file carried besides its pixels, such as
// where a photo was taken.
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That file couldn't be opened as an image.");
  });
  try {
    for (const [side, quality] of [
      [MAX_SIDE, 0.85],
      [MAX_SIDE, 0.7],
      [2048, 0.7],
      [1600, 0.6],
      [1200, 0.5],
    ]) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, side);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d")!;
      // JPEG has no transparency and would turn it black.
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      let blob = await encode(canvas, "image/webp", quality);
      // Safari can't write WebP and hands back a PNG instead.
      if (blob?.type !== "image/webp")
        blob = await encode(canvas, "image/jpeg", quality);
      if (blob && blob.size <= TARGET_BYTES) return { blob, width, height };
    }
  } finally {
    bitmap.close();
  }
  throw new Error("That image is too detailed to share. Try a smaller one.");
}

const UPLOAD_ERRORS: Record<number, string> = {
  404: "The live server doesn't recognise this table. Try rejoining it.",
  413: "That image is too big to share.",
  415: "That file couldn't be shared as an image.",
  429: "Too many images shared from here just now. Try again in a few minutes.",
  503: "The live server has no room for images right now. Try again later.",
};

const imageUrl = (host: string, name: string) => `${host}/tableImage/${name}`;

export async function uploadImage(
  host: string,
  code: string,
  { blob, width, height }: PreparedImage,
): Promise<SharedImage> {
  const res = await fetch(imageUrl(host, realmForSession(code)), {
    method: "POST",
    headers: { "Content-Type": blob.type },
    body: blob,
  }).catch(() => {
    throw new Error("Couldn't reach the live server.");
  });
  if (!res.ok)
    throw new Error(
      UPLOAD_ERRORS[res.status] ?? "The live server refused that image.",
    );
  const { id } = await res.json();
  return { id, width, height };
}

// Undefined when the sidecar no longer has it; rejects when it couldn't be asked.
export async function downloadImage(
  host: string,
  code: string,
  id: string,
): Promise<Blob | undefined> {
  const res = await fetch(imageUrl(host, id), {
    headers: { "X-Table": realmForSession(code) },
  });
  return res.ok ? res.blob() : undefined;
}

export async function hostHasImage(
  host: string,
  code: string,
  id: string,
): Promise<boolean> {
  const res = await fetch(imageUrl(host, id), {
    method: "HEAD",
    headers: { "X-Table": realmForSession(code) },
  });
  return res.status !== 404;
}

export function deleteImage(host: string, code: string): void {
  void fetch(imageUrl(host, realmForSession(code)), {
    method: "DELETE",
  }).catch(() => {});
}

// --- The DM's own copy -------------------------------------------------------

const CACHE = "shared-images";
const KEPT_TABLES = 10;
// `caches` is missing outside a secure context; then the copy lasts the tab.
const inMemory = new Map<string, { id: string; blob: Blob }>();

const cacheKey = (code: string) => `/shared-image/${code}`;

export async function keepCopy(
  code: string,
  id: string,
  blob: Blob,
): Promise<void> {
  inMemory.set(code, { id, blob });
  try {
    const cache = await caches.open(CACHE);
    // Re-added at the end, so the front is the table longest untouched.
    await cache.delete(cacheKey(code));
    await cache.put(
      cacheKey(code),
      new Response(blob, {
        headers: { "Content-Type": blob.type, "X-Image-Id": id },
      }),
    );
    const keys = await cache.keys();
    await Promise.all(
      keys.slice(0, -KEPT_TABLES).map((key) => cache.delete(key)),
    );
  } catch {
    // Still in memory.
  }
}

export async function ownCopy(
  code: string,
  id: string,
): Promise<Blob | undefined> {
  const held = inMemory.get(code);
  if (held?.id === id) return held.blob;
  try {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(cacheKey(code));
    return kept?.headers.get("X-Image-Id") === id ? kept.blob() : undefined;
  } catch {
    return undefined;
  }
}
