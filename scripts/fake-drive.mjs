import { randomUUID } from "node:crypto";

// An in-memory Google Drive that several browser contexts share, for smoke
// scenarios about two accounts writing one document. Stands in for the two
// Google scripts and the upload endpoint; covers only what
// `src/lib/google-drive.ts` calls. Not a permissions model: every account can
// open every file by id, and the listings are what differ.

const SCOPES =
  "https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/drive.file";

export function createFakeDrive({ latency = 120 } = {}) {
  const files = new Map();
  const writes = [];
  const pause = () => new Promise((resolve) => setTimeout(resolve, latency));

  const addFile = (file) => {
    const id = randomUUID();
    files.set(id, {
      id,
      appProperties: {},
      content: "",
      headRevisionId: randomUUID(),
      ...file,
    });
    return id;
  };
  const write = (id, content, by) => {
    const file = files.get(id);
    file.content = content;
    file.headRevisionId = randomUUID();
    writes.push({ id, by });
    return file.headRevisionId;
  };

  const ops = {
    list: (user, { spaces }) => ({
      result: {
        files: [...files.values()].filter(
          (f) =>
            f.owner === user &&
            !f.trashed &&
            !!f.appData === (spaces === "appDataFolder"),
        ),
      },
    }),
    get: (_user, { fileId, alt }) => {
      const file = files.get(fileId);
      if (!file) throw { status: 404 };
      return alt === "media" ? { body: file.content } : { result: file };
    },
    create: (user, _params, body) => ({
      result: {
        id: addFile({
          owner: user,
          name: body.name,
          appData: !!body.parents?.includes("appDataFolder"),
          appProperties: body.appProperties ?? {},
        }),
      },
    }),
    update: (_user, { fileId, resource }) => {
      const file = files.get(fileId);
      const { appProperties, ...rest } = resource;
      Object.assign(file, rest);
      for (const [key, value] of Object.entries(appProperties ?? {})) {
        if (value === null) delete file.appProperties[key];
        else file.appProperties[key] = value;
      }
      return { result: {} };
    },
    delete: (_user, { fileId }) => {
      files.delete(fileId);
      return { result: {} };
    },
    about: (user) => ({ result: { user: { emailAddress: user } } }),
  };

  return {
    writes,
    // A document `owner` promoted and `recipients` imported.
    share(character, owner, recipients) {
      const id = addFile({
        owner,
        name: `${character.name}.5echar`,
        appProperties: {
          fiveECharacter: "true",
          fiveECharacterUuid: character.uuid,
        },
        content: JSON.stringify(character),
      });
      for (const user of recipients) {
        let index = [...files.values()].find(
          (f) =>
            f.owner === user && f.name === "imported-shared-characters.json",
        );
        if (!index) {
          index = files.get(
            addFile({
              owner: user,
              appData: true,
              name: "imported-shared-characters.json",
              content: "{}",
            }),
          );
        }
        index.content = JSON.stringify({
          ...JSON.parse(index.content),
          [character.uuid]: { fileId: id, name: `${character.name}.5echar` },
        });
      }
      return id;
    },
    read: (id) => JSON.parse(files.get(id).content),
    // Signs a browser context in as `user`, before its first page loads.
    async install(context, user) {
      await context.exposeFunction("__drive", async (op, args) => {
        await pause();
        try {
          return { ok: ops[op](user, ...args) };
        } catch (error) {
          return { error };
        }
      });
      const script = (body) => ({
        contentType: "application/javascript",
        body,
      });
      await context.route("https://apis.google.com/js/api.js", (route) =>
        route.fulfill(
          script(`
            const call = (op) => async (...args) => {
              const { ok, error } = await window.__drive(op, args);
              if (error) throw error;
              return ok;
            };
            let token = null;
            window.gapi = {
              load: (_name, done) => done(),
              client: {
                init: async () => {},
                getToken: () => token,
                setToken: (next) => { token = next; },
                drive: {
                  files: {
                    list: call("list"), get: call("get"),
                    create: call("create"), update: call("update"),
                    delete: call("delete"),
                  },
                  about: { get: call("about") },
                },
              },
            };`),
        ),
      );
      await context.route("https://accounts.google.com/gsi/client", (route) =>
        route.fulfill(
          script(
            `window.google = { accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken() {} }) } } };`,
          ),
        ),
      );
      await context.route(
        /googleapis\.com\/upload\/drive\/v3\/files\//,
        async (route) => {
          const request = route.request();
          const headers = {
            "access-control-allow-origin": "*",
            "access-control-allow-headers": "*",
            "access-control-allow-methods": "*",
          };
          if (request.method() === "OPTIONS") {
            await route.fulfill({ status: 204, headers });
            return;
          }
          await pause();
          const id = new URL(request.url()).pathname.split("/").pop();
          const headRevisionId = write(id, request.postData(), user);
          await pause();
          await route.fulfill({ headers, json: { headRevisionId } });
        },
      );
      await context.addInitScript((scope) => {
        localStorage.setItem("dndcharactersheets_lastDatastore", '"drive"');
        localStorage.setItem(
          "googleDriveToken",
          JSON.stringify({
            accessToken: "fake",
            expiresAt: Date.now() + 3_600_000,
            scope,
          }),
        );
      }, SCOPES);
    },
  };
}
