import { ChildProcess, spawn } from "child_process";
import { connect, createServer } from "net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Drives the real `server/server.js` as its own process, with small limits.

const LIMITS = {
  MAX_MESSAGE_BYTES: 4000,
  IMAGE_MAX_BYTES: 1000,
  IMAGE_TOTAL_BYTES: 2500,
  IMAGE_MAX_DOWNLOADS: 3,
  IMAGES_PER_IP: 3,
  UPLOADS_PER_IP: 40,
  IMAGE_GRACE_MS: 100,
  IMAGE_SWEEP_MS: 50,
};

let server: ChildProcess;
let host: string;

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

beforeAll(async () => {
  const port = await freePort();
  host = `http://localhost:${port}`;
  server = spawn("node", ["server/server.js"], {
    env: { ...process.env, ...LIMITS, PORT: String(port) } as never,
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`${host}/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("the sidecar never came up");
});
afterAll(() => {
  server.kill();
});

const until = async (what: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 60; i++) {
    if (await what()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("timed out");
};

let realms = 0;
// A realm with one session in it, speaking just enough WAMP to be there.
async function table() {
  const realm = `sess${String(++realms).padStart(32, "0")}`;
  await fetch(`${host}/openRealm/${realm}`);
  const socket = new WebSocket(host.replace("http", "ws"), "wamp.2.json");
  const received: unknown[][] = [];
  let closed = false;
  socket.onmessage = (e) => received.push(JSON.parse(String(e.data)));
  socket.onclose = () => (closed = true);
  await new Promise((resolve) => (socket.onopen = resolve));
  socket.send(
    JSON.stringify([1, realm, { roles: { publisher: {}, subscriber: {} } }]),
  );
  await until(() => received.some(([kind]) => kind === 2));
  return { realm, socket, received, isClosed: () => closed };
}

const jpeg = (size: number) => {
  const body = new Uint8Array(size);
  body.set([0xff, 0xd8, 0xff, 0xe0]);
  body.set([0xff, 0xd9], size - 2);
  return body;
};
const upload = (realm: string, body: Uint8Array) =>
  fetch(`${host}/tableImage/${realm}`, { method: "POST", body: body as never });
const download = (id: string, realm?: string, method = "GET") =>
  fetch(`${host}/tableImage/${id}`, {
    method,
    headers: realm ? { "X-Table": realm } : {},
  });

describe("table images", () => {
  it("hands a table's image to whoever can name the table", async () => {
    const { realm, socket } = await table();
    const res = await upload(realm, jpeg(500));
    expect(res.status).toBe(201);
    const { id } = await res.json();

    const got = await download(id, realm);
    expect(got.headers.get("content-type")).toBe("image/jpeg");
    expect((await got.arrayBuffer()).byteLength).toBe(500);
    // A bare link is no use to anyone.
    expect((await download(id)).status).toBe(404);
    expect((await download(id, "sess0")).status).toBe(404);
    socket.close();
  });

  it("keeps one per table, so parts don't add up", async () => {
    const { realm, socket } = await table();
    const first = await (await upload(realm, jpeg(500))).json();
    const second = await (await upload(realm, jpeg(500))).json();
    expect((await download(first.id, realm)).status).toBe(404);
    expect((await download(second.id, realm)).status).toBe(200);
    socket.close();
  });

  it("refuses what isn't a whole picture, or is too big", async () => {
    const { realm, socket } = await table();
    expect((await upload(realm, new Uint8Array(500))).status).toBe(415);
    const trailing = new Uint8Array(600);
    trailing.set(jpeg(500));
    expect((await upload(realm, trailing)).status).toBe(415);
    expect(
      await upload(realm, jpeg(1001)).then(
        (r) => r.status,
        () => 413,
      ),
    ).toBe(413);
    socket.close();
  });

  it("needs somebody at the table, and forgets it once they've gone", async () => {
    expect((await upload("sessnobody", jpeg(500))).status).toBe(404);
    const { realm, socket } = await table();
    const { id } = await (await upload(realm, jpeg(500))).json();
    socket.close();
    await until(async () => (await download(id, realm, "HEAD")).status === 404);
  });

  it("stops at the total, and lets space free up", async () => {
    const tables = await Promise.all([table(), table(), table()]);
    const statuses = [];
    for (const { realm } of tables)
      statuses.push((await upload(realm, jpeg(1000))).status);
    expect(statuses).toEqual([201, 201, 503]);
    await fetch(`${host}/tableImage/${tables[0].realm}`, { method: "DELETE" });
    expect((await upload(tables[2].realm, jpeg(1000))).status).toBe(201);
    for (const { realm, socket } of tables) {
      await fetch(`${host}/tableImage/${realm}`, { method: "DELETE" });
      socket.close();
    }
  });

  it("limits tables per address, reading only the proxy's own entry", async () => {
    const tables = await Promise.all([table(), table(), table(), table()]);
    const from = (realm: string, spoofed: string) =>
      fetch(`${host}/tableImage/${realm}`, {
        method: "POST",
        body: jpeg(100) as never,
        headers: { "X-Forwarded-For": `${spoofed}, 203.0.113.9` },
      });
    const statuses = [];
    for (const [i, { realm }] of tables.entries())
      statuses.push((await from(realm, `198.51.100.${i}`)).status);
    expect(statuses).toEqual([201, 201, 201, 429]);
    tables.forEach(({ socket }) => socket.close());
  });

  it("serves an image only so many times", async () => {
    const { realm, socket } = await table();
    const { id } = await (await upload(realm, jpeg(100))).json();
    const statuses = [];
    for (let i = 0; i < 4; i++)
      statuses.push((await download(id, realm)).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    socket.close();
  });
});

describe("the message size limit", () => {
  const publish = (text: string) =>
    JSON.stringify([16, 7, { acknowledge: true }, "some.topic", [text]]);

  it("passes an ordinary message and hangs up on an oversized one", async () => {
    const { socket, received, isClosed } = await table();
    // The broker only acknowledges a topic somebody is subscribed to.
    socket.send(JSON.stringify([32, 6, {}, "some.topic"]));
    await until(() => received.some(([kind]) => kind === 33));
    socket.send(publish("x".repeat(3000)));
    await until(() => received.some(([kind]) => kind === 17));
    expect(isClosed()).toBe(false);

    socket.send(publish("x".repeat(5000)));
    await until(isClosed);
    expect((await fetch(`${host}/health`)).status).toBe(200);
  });

  it("counts a message sent in fragments as one", async () => {
    // The built-in client never fragments, so these frames are written by hand.
    const { hostname, port } = new URL(host);
    const raw = connect(Number(port), hostname);
    let closed = false;
    raw.on("close", () => (closed = true)).on("error", () => {});
    raw.write(
      [
        "GET / HTTP/1.1",
        "Host: localhost",
        "Upgrade: websocket",
        "Connection: Upgrade",
        "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        "Sec-WebSocket-Version: 13",
        "Sec-WebSocket-Protocol: wamp.2.json",
        "\r\n",
      ].join("\r\n"),
    );
    await new Promise((resolve) => raw.once("data", resolve));
    const fragment = (opcode: number) =>
      Buffer.concat([
        Buffer.from([opcode, 0x80 | 126, 1000 >> 8, 1000 & 0xff, 0, 0, 0, 0]),
        Buffer.alloc(1000, "x"),
      ]);
    raw.write(fragment(1));
    raw.write(fragment(0));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(closed).toBe(false);
    for (let i = 0; i < 3; i++) raw.write(fragment(0));
    await until(() => closed);
  });

  it("doesn't negotiate compression, which would hide the real size", async () => {
    const { socket } = await table();
    expect(socket.extensions).toBe("");
    socket.close();
  });
});
