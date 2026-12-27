// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { UUID } from "crypto";
import React, { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CharacterPicker from "src/components/character-picker";
import { defaultCharacter } from "src/lib/data/default-data";
import { fileUnder, Folders, renameFolder } from "src/lib/folders";
import { chooseOption } from "src/lib/fixtures/select-testing";
import { DatastoreContext } from "src/lib/hooks/use-datastore";
import { Character } from "src/lib/types";

function makeCharacter(uuid: string, name: string): Character {
  return { ...structuredClone(defaultCharacter), uuid: uuid as UUID, name };
}

// The other contexts the picker touches all have benign defaults.
function renderPicker({
  characters,
  unsynced = new Set<UUID>(),
  characterLoading = false,
}: {
  characters: Character[];
  unsynced?: Set<UUID>;
  characterLoading?: boolean;
}) {
  function Harness() {
    const [folders, setFolders] = useState<Folders>({});
    return (
      <DatastoreContext.Provider
        value={
          {
            characters,
            unsynced,
            characterLoading,
            save: vi.fn(),
            folders,
            moveToFolder: (uuids: UUID[], name?: string) =>
              setFolders((f) => fileUnder(f, uuids, name)),
            renameFolder: (from: string, to: string) =>
              setFolders((f) => renameFolder(f, from, to)),
          } as never
        }
      >
        <CharacterPicker />
      </DatastoreContext.Provider>
    );
  }
  render(<Harness />);
}

describe("CharacterPicker", () => {
  it("marks an unsynced entry, and only that entry", () => {
    const saved = makeCharacter("1-1-1-1-1", "Saved");
    const staged = makeCharacter("2-2-2-2-2", "Staged");
    renderPicker({
      characters: [saved, staged],
      unsynced: new Set([staged.uuid]),
    });

    expect(screen.getByText("Saved")).toBeTruthy();
    const badges = screen.getAllByTitle(
      "Still saving to storage — the sheet is safe to open",
    );
    expect(badges).toHaveLength(1);
    expect(badges[0].closest("button")?.textContent).toContain("Staged");
  });

  it("shows no badge when everything is synced", () => {
    renderPicker({ characters: [makeCharacter("1-1-1-1-1", "Saved")] });
    expect(
      screen.queryByTitle(
        "Still saving to storage — the sheet is safe to open",
      ),
    ).toBeNull();
  });

  describe("folders", () => {
    beforeEach(() => window.localStorage.clear());

    it("files several sheets at once, then folds and renames the folder", async () => {
      const user = userEvent.setup();
      renderPicker({
        characters: [
          makeCharacter("1-1-1-1-1", "Ireena"),
          makeCharacter("2-2-2-2-2", "Ismark"),
          makeCharacter("3-3-3-3-3", "Xanathar"),
        ],
      });
      expect(screen.queryByText("No folder")).toBeNull();

      await user.click(screen.getByRole("button", { name: "Organize" }));
      await user.click(screen.getByText("Ireena"));
      await user.click(screen.getByText("Ismark"));
      await chooseOption("Move the selected sheets to", "New folder…", user);
      await user.type(
        screen.getByLabelText("New folder name"),
        "Strahd{Enter}",
      );

      const section = () =>
        screen
          .getByRole("button", { name: /^Strahd/ })
          .closest("section") as HTMLElement;
      expect(within(section()).getByText("Ireena")).toBeInTheDocument();
      expect(within(section()).queryByText("Xanathar")).toBeNull();

      await user.click(screen.getByRole("button", { name: /^Strahd/ }));
      expect(screen.queryByText("Ismark")).toBeNull();
      expect(screen.getByText("Xanathar")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /^Strahd/ }));

      await user.click(screen.getByLabelText("Rename Strahd"));
      const input = screen.getByLabelText("New name for Strahd");
      await user.clear(input);
      await user.type(input, "Barovia{Enter}");
      expect(
        screen.getByRole("button", { name: /^Barovia/ }),
      ).toBeInTheDocument();
    });
  });
});
