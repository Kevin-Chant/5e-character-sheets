import { createRouter } from "nightlife-rabbit";
// Internal module, not the public surface — nightlife-rabbit exports no way to
// reach Realm, and the patch below is on its prototype.
import Realm from "nightlife-rabbit/lib/realm.js";
import { createServer } from "http";
import { createRequire } from "module";
import { randomBytes } from "crypto";

// Patches nightlife-rabbit's `Realm.cleanup`: the stock version unregisters
// every procedure in the realm on behalf of the departing session, and
// `unregister` throws for a procedure owned by someone else — aborting
// cleanup mid-loop and skipping the chained `removeSession`. That leaks the
// leaver's procedures/subscriptions/session entry whenever a realm holds
// registrations from two sessions (every client registers a liveness-ping
// procedure named after itself). This version drops only the procedures this
// session owns, always cleans its subscriptions, and never throws.
Realm.prototype.cleanup = function (session) {
  for (const uri of Object.keys(this.procedures)) {
    if (this.procedures[uri].callee === session) {
      delete this.procedures[uri];
    }
  }
  for (const key of Object.keys(this.topics)) {
    const topic = this.topics[key];
    topic.removeSession(session);
    if (topic.sessions.length === 0) {
      delete this.topics[key];
    }
  }
  return this;
};

let router;

const limit = (name, fallback) => Number(process.env[name] ?? fallback);

// --- WAMP message size -------------------------------------------------------

// Largest sheets run to tens of KB. nightlife-rabbit's `ws` predates
// `maxPayload`: it allocates whatever length a frame claims, so the check goes
// in front of that allocation.
const MAX_MESSAGE_BYTES = limit("MAX_MESSAGE_BYTES", 1024 * 1024);
// What holding one fragment costs beyond its bytes, so a flood of empty ones
// still adds up.
const FRAGMENT_OVERHEAD = 128;

const requireFromRouter = createRequire(
  createRequire(import.meta.url).resolve("nightlife-rabbit"),
);
const Receiver = requireFromRouter("ws/lib/Receiver.js");
const expectData = Receiver.prototype.expectData;
Receiver.prototype.expectData = function (length, handler) {
  let size = length;
  // Control frames may arrive between fragments and aren't part of them.
  if (this.state.fragmentedOperation && this.state.opcode < 3) {
    size += (this.fragmentBytes ?? 0) + FRAGMENT_OVERHEAD;
    this.fragmentBytes = this.state.lastFragment ? 0 : size;
  }
  if (size > MAX_MESSAGE_BYTES) {
    // `ws` would wait 30s for a goodbye. Drop whatever is sent meanwhile, and
    // allow just long enough for the reason to go out.
    this.add = () => {};
    this.error("message too big", 1009);
    setTimeout(() => this.hangUp?.(), 500);
    return;
  }
  expectData.call(this, length, handler);
};

// --- Table images ------------------------------------------------------------
// The picture a DM is showing, relayed over plain HTTP. Held in memory only,
// one per table, and gone soon after the table empties. There are no accounts,
// so what keeps this from being a file host is that nothing here lasts, adds
// up, or can be linked to: a download has to name its table in a header.

const IMAGES_ENABLED = process.env.TABLE_IMAGES !== "off";
const IMAGE_MAX_BYTES = limit("IMAGE_MAX_BYTES", 2 * 1024 * 1024);
// The box has ~414 MB usable for everything.
const IMAGE_TOTAL_BYTES = limit("IMAGE_TOTAL_BYTES", 64 * 1024 * 1024);
const IMAGE_MAX_DOWNLOADS = limit("IMAGE_MAX_DOWNLOADS", 100);
// The plan includes 1 TB a month.
const IMAGE_DAILY_BYTES = limit("IMAGE_DAILY_BYTES", 10 * 1024 ** 3);
const IMAGES_PER_IP = limit("IMAGES_PER_IP", 4);
const UPLOADS_PER_IP = limit("UPLOADS_PER_IP", 30);
const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
// Outlasts a dropped connection or a reload.
const IMAGE_GRACE_MS = limit("IMAGE_GRACE_MS", 5 * 60 * 1000);
const IMAGE_SWEEP_MS = limit("IMAGE_SWEEP_MS", 60 * 1000);

// realm name -> { id, realm, type, body, ip, downloads, emptySince }
const images = new Map();
// Bytes promised to uploads still arriving.
let reservedBytes = 0;
// ip -> times of recent uploads
const recentUploads = new Map();
let day = { date: "", bytes: 0 };

const heldBytes = () =>
  [...images.values()].reduce((sum, image) => sum + image.body.length, 0);

function spendDaily(bytes) {
  const date = new Date().toISOString().slice(0, 10);
  if (day.date !== date) day = { date, bytes: 0 };
  if (day.bytes + bytes > IMAGE_DAILY_BYTES) return false;
  day.bytes += bytes;
  return true;
}

// Caddy appends the address it saw, so only the last entry is trustworthy, and
// only when the request really came through it.
function clientIp(req) {
  const direct = req.socket.remoteAddress ?? "";
  const local = /^(::1|(::ffff:)?127\.)/.test(direct);
  const forwarded = req.headers["x-forwarded-for"];
  const ip =
    local && forwarded ? String(forwarded).split(",").pop().trim() : direct;
  // One IPv6 customer holds a whole /64.
  return ip.includes(":") && !ip.includes(".")
    ? ip.split(":").slice(0, 4).join(":")
    : ip;
}

function mayUpload(ip, now) {
  const recent = (recentUploads.get(ip) ?? []).filter(
    (at) => now - at < UPLOAD_WINDOW_MS,
  );
  if (recent.length >= UPLOADS_PER_IP) return false;
  recentUploads.set(ip, [...recent, now]);
  return true;
}

// The two formats the client re-encodes to. Both state where they end, which
// rules out a payload tacked on behind a real picture.
function imageType(body) {
  if (body.length < 16) return undefined;
  if (
    body.toString("latin1", 0, 4) === "RIFF" &&
    body.toString("latin1", 8, 12) === "WEBP" &&
    body.readUInt32LE(4) + 8 === body.length
  )
    return "image/webp";
  if (
    body.readUInt32BE(0) >>> 8 === 0xffd8ff &&
    body.readUInt16BE(body.length - 2) === 0xffd9
  )
    return "image/jpeg";
  return undefined;
}

const IMAGE_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

function answer(res, status, body) {
  res.writeHead(status, {
    ...IMAGE_HEADERS,
    ...(body ? { "Content-Type": "application/json" } : {}),
  });
  res.end(body && JSON.stringify(body));
}

async function handleImage(req, res, name) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      ...IMAGE_HEADERS,
      "Access-Control-Allow-Methods": "GET, HEAD, POST, DELETE",
      "Access-Control-Allow-Headers": "Content-Type, X-Table",
      "Access-Control-Max-Age": "86400",
    });
    return res.end();
  }
  if (!IMAGES_ENABLED) {
    req.resume();
    return answer(res, 503);
  }
  if (req.method === "POST") return receiveImage(req, res, name);
  if (req.method === "DELETE") {
    images.delete(name);
    return answer(res, 204);
  }
  if (req.method !== "GET" && req.method !== "HEAD") return answer(res, 405);

  const image = images.get(String(req.headers["x-table"]));
  if (!image || image.id !== name) return answer(res, 404);
  if (req.method === "HEAD") return answer(res, 200);
  if (image.downloads >= IMAGE_MAX_DOWNLOADS || !spendDaily(image.body.length))
    return answer(res, 429);
  image.downloads += 1;
  res.writeHead(200, {
    ...IMAGE_HEADERS,
    "Content-Type": image.type,
    "Content-Length": image.body.length,
  });
  res.end(image.body);
}

async function receiveImage(req, res, name) {
  const refuse = (status) => {
    req.resume();
    answer(res, status);
  };
  const length = Number(req.headers["content-length"]);
  if (!Number.isInteger(length) || length <= 0 || length > IMAGE_MAX_BYTES) {
    res.setHeader("Connection", "close");
    answer(res, length > IMAGE_MAX_BYTES ? 413 : 411);
    return req.destroy();
  }
  if (!lookupRealm(name)?.sessions.length) return refuse(404);
  const ip = clientIp(req);
  const othersFromIp = [...images.values()].filter(
    (image) => image.ip === ip && image.realm !== name,
  ).length;
  if (othersFromIp >= IMAGES_PER_IP || !mayUpload(ip, Date.now()))
    return refuse(429);
  if (heldBytes() + reservedBytes + length > IMAGE_TOTAL_BYTES)
    return refuse(503);
  if (!spendDaily(length)) return refuse(503);

  reservedBytes += length;
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const type = imageType(body);
    if (!type) return answer(res, 415);
    const id = randomBytes(16).toString("hex");
    images.set(name, { id, realm: name, type, body, ip, downloads: 0 });
    answer(res, 201, { id });
  } catch {
    // The uploader went away.
  } finally {
    reservedBytes -= length;
  }
}

function sweepImages(now) {
  for (const [name, image] of images) {
    if (lookupRealm(name)?.sessions.length) image.emptySince = undefined;
    else if (image.emptySince === undefined) image.emptySince = now;
    else if (now - image.emptySince >= IMAGE_GRACE_MS) images.delete(name);
  }
  for (const [ip, times] of recentUploads)
    if (times.every((at) => now - at >= UPLOAD_WINDOW_MS))
      recentUploads.delete(ip);
}

// Speaks plain HTTP/WS; terminate TLS in front of it (reverse proxy/CDN) for
// wss:// from an HTTPS page.
//
// openRealm/closeRealm/realm are unauthenticated GETs — the uuid/session code
// is the authentication (no accounts). There's a lookup-by-name route but
// deliberately no list route, since enumerating realms would hand out every
// live session code at once.
const transport = createServer((req, res) => {
  const path = req.url || "/";
  // Liveness probe, fetched cross-origin by the SPA and by deploy/alarm checks.
  if (path === "/health") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(
      JSON.stringify({
        status: "ok",
        uptime: Math.floor(process.uptime()),
      }),
    );
    return;
  }
  const pathSegments = path.split("/").splice(1);
  if (pathSegments[0] === "tableImage" && pathSegments.length === 2) {
    void handleImage(req, res, pathSegments[1]);
    return;
  }
  let status = 200;
  let statusMessage = "";
  // Separates "realm doesn't exist" from "sidecar unreachable" — `openRealm`
  // creates the realm it's asked about, so it can't be used to check.
  if (pathSegments[0] === "realm" && pathSegments.length === 2) {
    const realm = lookupRealm(pathSegments[1]);
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    });
    // A missing realm is an answer, not an error (avoid 404).
    res.end(
      JSON.stringify({
        exists: !!realm,
        sessions: realm ? realm.sessions.length : 0,
      }),
    );
    return;
  }
  if (pathSegments.length !== 2) {
    status = 404;
    statusMessage = "Content not found";
  } else {
    switch (pathSegments[0]) {
      case "openRealm":
        try {
          router.createRealm(pathSegments[1]);
        } catch {
          // No-op: realm already exists.
        }
        break;
      case "closeRealm":
        try {
          const realm = router.realm(pathSegments[1]);
          if (realm) {
            realm.close(1008, "wamp.error.system_shutdown");
          }
        } catch {
          // No-op
        }
        status = 204;
        break;
      default:
        // Not an API route
        status = 404;
        statusMessage = "Content not found";
        break;
    }
  }
  res.writeHead(status, statusMessage, {
    "Access-Control-Allow-Origin": "*",
  });
  res.end();
});

// Bounds how long a trickled upload can hold its reservation.
transport.requestTimeout = 60 * 1000;

// `router.realm(uri)` throws for an unknown realm, so read the store
// directly. `hasOwnProperty`, not a truthiness check, since the name comes
// off the URL and `__proto__` would otherwise resolve to something.
function lookupRealm(name) {
  if (!/^[a-z0-9.]{1,128}$/i.test(name)) return undefined;
  if (!Object.prototype.hasOwnProperty.call(router.realms, name)) {
    return undefined;
  }
  return router.realms[name];
}

// How long an unoccupied realm stays open before being swept, and how often
// we check. Twelve hours so a table that goes quiet overnight is still there
// the next day.
const REALM_TTL_MS = 12 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 30 * 60 * 1000;

// When each empty realm went quiet. Absent means "occupied, or not seen yet".
const idleSince = new Map();

function sweepIdleRealms(now) {
  for (const name of Object.keys(router.realms)) {
    const realm = router.realms[name];
    if (realm.sessions.length > 0) {
      idleSince.delete(name);
      continue;
    }
    const since = idleSince.get(name);
    if (since === undefined) {
      // First sweep that saw it empty — start the clock rather than closing
      // immediately.
      idleSince.set(name, now);
      continue;
    }
    if (now - since < REALM_TTL_MS) continue;
    // Closing only ends the sessions; delete from the store to actually
    // reclaim the name.
    try {
      realm.close(1008, "wamp.error.system_shutdown");
    } catch {
      // A realm that objects to being closed is still one we want gone.
    }
    delete router.realms[name];
    idleSince.delete(name);
  }
}

const PORT = process.env.PORT ? Number(process.env.PORT) : 9000;

router = createRouter({
  httpServer: transport,
  port: PORT,
  path: "/",
  autoCreateRealms: false,
});

router.on("connection", (socket) => {
  socket._receiver.hangUp = () => socket._socket?.destroy();
});

// Read per connection. A compressed message is small until it's inflated, which
// is after the size check.
router.options = Object.create(router.options, {
  perMessageDeflate: { value: false },
});

setInterval(() => sweepIdleRealms(Date.now()), SWEEP_EVERY_MS);
setInterval(() => sweepImages(Date.now()), IMAGE_SWEEP_MS);

console.log(`Live-edit sidecar listening on port ${PORT}`);
