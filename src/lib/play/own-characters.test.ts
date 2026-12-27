import { describe, expect, it } from "vitest";
import {
  addParticipant,
  EMPTY_ENCOUNTER,
  Encounter,
} from "src/lib/play/encounter";
import { randomUUID } from "src/lib/browser";
import { ownCharacterUuids } from "./own-characters";

const [ari, bex, npc, ally] = Array.from({ length: 4 }, () => randomUUID());

const table = (rows: [string, string][]): Encounter =>
  rows.reduce(
    (e, [uuid, ownerClientId]) =>
      addParticipant(e, {
        id: `self:${uuid}`,
        name: uuid,
        characterUuid: uuid as typeof ari,
        ownerClientId,
        initiative: 0,
      }),
    EMPTY_ENCOUNTER,
  );

const LIVE = {
  clientId: "me",
  presentIds: ["me", "dm", "friend"],
  quietIds: [],
  connected: true,
};

describe("ownCharacterUuids", () => {
  it("answers for sheets swapped away from, not ones somebody else holds", () => {
    const encounter = table([
      [ari, "me"],
      [bex, "me"],
      [npc, "dm"],
      [ally, "friend"],
    ]);
    // A shared sheet can be openable here and still be another player's.
    expect(ownCharacterUuids(encounter, LIVE, ari, [ari, bex, npc])).toEqual([
      ari,
      bex,
    ]);
  });

  it("keeps a sheet left behind by a tab that has since closed", () => {
    const encounter = table([
      [ari, "me"],
      [bex, "me-before-reload"],
    ]);
    expect(ownCharacterUuids(encounter, LIVE, ari, [ari, bex])).toEqual([
      ari,
      bex,
    ]);
  });

  it("leaves out a row this browser has no sheet for", () => {
    const encounter = table([
      [ari, "me"],
      [ally, "long-gone"],
    ]);
    expect(ownCharacterUuids(encounter, LIVE, ari, [ari])).toEqual([ari]);
  });
});
