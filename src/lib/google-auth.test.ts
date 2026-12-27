// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeLastDriveAccount } from "src/lib/last-drive-account";

const TOKEN_KEY = "googleDriveToken";
const MINUTE = 60_000;

let client: {
  callback: (r: object) => void;
  error_callback: (e: object) => void;
};
const request = vi.fn();
let token: { access_token: string } | null;

const store = (accessToken: string, minutes: number, scope: string) =>
  localStorage.setItem(
    TOKEN_KEY,
    JSON.stringify({
      accessToken,
      expiresAt: Date.now() + minutes * MINUTE,
      scope,
    }),
  );

// Each test loads the module afresh; the last one's listener has to go with it.
let unlisten = () => {};

// Signed in with a token that has an hour left.
async function signedIn() {
  vi.resetModules();
  const listen = vi.spyOn(window, "addEventListener");
  const auth = await import("src/lib/google-auth");
  const added = listen.mock.calls.filter(([type]) => type === "storage");
  unlisten = () =>
    added.forEach(([type, fn]) => window.removeEventListener(type, fn));
  store("first", 60, auth.SCOPES);
  expect(await auth.ensureDriveToken()).toBe(true);
  return auth;
}

describe("renewing the Drive token", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    request.mockReset();
    token = null;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      queueMicrotask(() => (node as HTMLScriptElement).onload?.({} as Event));
      return node;
    });
    vi.stubGlobal("gapi", {
      load: (_: string, done: () => void) => done(),
      client: {
        init: async () => {},
        getToken: () => token,
        setToken: (next: typeof token) => (token = next),
      },
    });
    vi.stubGlobal("google", {
      accounts: {
        oauth2: {
          initTokenClient: (config: typeof client) => {
            client = config;
            return { requestAccessToken: request };
          },
        },
      },
    });
  });
  afterEach(() => {
    unlisten();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("names the account it's renewing", async () => {
    writeLastDriveAccount("player@example.com");
    await signedIn();
    await vi.advanceTimersByTimeAsync(56 * MINUTE);
    expect(request).toHaveBeenCalledWith({
      prompt: "",
      login_hint: "player@example.com",
    });
  });

  it("rides the next click when the window is blocked, staying signed in meanwhile", async () => {
    const auth = await signedIn();
    await vi.advanceTimersByTimeAsync(56 * MINUTE);
    client.error_callback({ type: "popup_failed_to_open" });
    await vi.advanceTimersByTimeAsync(0);
    expect(auth.getDriveAuthStatus()).toBe("ready");
    expect(request).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new MouseEvent("click"));
    expect(request).toHaveBeenCalledTimes(2);
    client.callback({
      access_token: "second",
      expires_in: 3600,
      scope: auth.SCOPES,
    });
    expect(token?.access_token).toBe("second");

    // Once is enough.
    document.dispatchEvent(new MouseEvent("click"));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("doesn't reopen on every click a window the person closed", async () => {
    await signedIn();
    await vi.advanceTimersByTimeAsync(56 * MINUTE);
    client.error_callback({ type: "popup_closed" });
    await vi.advanceTimersByTimeAsync(0);
    document.dispatchEvent(new MouseEvent("click"));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("takes up a token another tab renewed", async () => {
    const auth = await signedIn();
    await vi.advanceTimersByTimeAsync(50 * MINUTE);
    store("from next door", 60, auth.SCOPES);
    window.dispatchEvent(
      new StorageEvent("storage", { key: TOKEN_KEY, newValue: "changed" }),
    );
    expect(token?.access_token).toBe("from next door");
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(request).not.toHaveBeenCalled();
  });
});
