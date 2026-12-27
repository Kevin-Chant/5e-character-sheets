import { UUID } from "crypto";
import { describe, expect, it } from "vitest";
import { defaultCharacter } from "src/lib/data/default-data";
import { Character } from "src/lib/types";
import {
  fileUnder,
  Folders,
  groupByFolder,
  renameFolder,
} from "src/lib/folders";

const id = (n: number) => `${n}-1-1-1-1` as UUID;
const sheet = (n: number, name: string): Character => ({
  ...(defaultCharacter as Character),
  uuid: id(n),
  name,
});

describe("grouping by folder", () => {
  it("sorts folders by name and leaves the unfiled for last", () => {
    const groups = groupByFolder(
      [sheet(1, "Loose"), sheet(2, "Ireena"), sheet(3, "Xanathar")],
      { [id(2)]: "Strahd", [id(3)]: "Dragon Heist" } as Folders,
    );
    expect(
      groups.map((g) => [g.name, g.characters.map((c) => c.name)]),
    ).toEqual([
      ["Dragon Heist", ["Xanathar"]],
      ["Strahd", ["Ireena"]],
      [undefined, ["Loose"]],
    ]);
  });

  it("shows no folder for a sheet that no longer exists", () => {
    expect(groupByFolder([], { [id(9)]: "Gone" } as Folders)).toEqual([]);
  });
});

describe("filing", () => {
  it("reuses a folder whatever the case, and empties one by filing under nothing", () => {
    const filed = fileUnder(
      { [id(1)]: "Strahd" } as Folders,
      [id(2)],
      " strahd ",
    );
    expect(filed).toEqual({ [id(1)]: "Strahd", [id(2)]: "Strahd" });
    expect(fileUnder(filed, [id(1), id(2)])).toEqual({});
  });

  it("renames every member, changes case, and merges onto an existing name", () => {
    const folders = { [id(1)]: "A", [id(2)]: "A", [id(3)]: "B" } as Folders;
    expect(renameFolder(folders, "A", "a")[id(1)]).toBe("a");
    expect(Object.values(renameFolder(folders, "A", "b"))).toEqual([
      "B",
      "B",
      "B",
    ]);
    expect(renameFolder(folders, "A", "  ")).toBe(folders);
  });
});
