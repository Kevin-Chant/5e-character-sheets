// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LiveSessionsSettings from "./live-sessions-settings";

// The one surface that can end a session for a character that isn't open;
// the session machinery itself is mocked.

let liveSessions: { uuid: string; role: "host" | "remote" }[] = [];
const teardownSession = vi.fn(async () => false);
const disconnectRemote = vi.fn();

vi.mock("src/lib/hooks/use-sharing-session", () => ({
  useSharingSessions: () => ({
    liveSessions,
    teardownSession,
    disconnectRemote,
  }),
}));
vi.mock("src/lib/hooks/use-datastore", () => ({
  useDatastore: () => ({
    characters: [{ uuid: "aaa-1", name: "Vaelith Ashmourn" }],
  }),
}));
vi.mock("src/lib/hooks/use-character", () => ({
  useCharacter: () => ({ character: undefined }),
}));

beforeEach(() => {
  liveSessions = [];
  teardownSession.mockClear();
  teardownSession.mockResolvedValue(false);
  disconnectRemote.mockClear();
});

describe("LiveSessionsSettings", () => {
  it("renders nothing when this browser holds no sessions", () => {
    const { container } = render(<LiveSessionsSettings />);
    expect(container).toBeEmptyDOMElement();
  });

  it("ends a hosted background session by its character's name", async () => {
    liveSessions = [{ uuid: "aaa-1", role: "host" }];
    render(<LiveSessionsSettings />);
    expect(screen.getByText("Vaelith Ashmourn")).toBeInTheDocument();
    expect(screen.getByText(/hosting/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "End session" }));
    expect(teardownSession).toHaveBeenCalledWith("aaa-1");
  });

  it("leaves a joined session without touching the host's realm", async () => {
    liveSessions = [{ uuid: "bbb-2", role: "remote" }];
    render(<LiveSessionsSettings />);
    expect(screen.getByText("A shared character")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(disconnectRemote).toHaveBeenCalledWith("bbb-2");
    expect(teardownSession).not.toHaveBeenCalled();
  });

  it("says so when the server refuses to close a hosted realm", async () => {
    liveSessions = [{ uuid: "aaa-1", role: "host" }];
    teardownSession.mockResolvedValue(true);
    render(<LiveSessionsSettings />);
    await userEvent.click(screen.getByRole("button", { name: "End session" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Vaelith Ashmourn/,
    );
  });
});
