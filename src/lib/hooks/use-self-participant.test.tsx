// @vitest-environment jsdom
import { MutableRefObject } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { defaultCharacter } from "src/lib/data/default-data";
import {
  addParticipant,
  EMPTY_ENCOUNTER,
  Encounter,
} from "src/lib/play/encounter";
import { Character } from "src/lib/types";
import {
  characterVitals,
  selfId,
  useSelfParticipant,
  vitalsAdoptions,
} from "./use-self-participant";

const aCharacter = (): Character => {
  const c = structuredClone(defaultCharacter) as Character;
  c.currHp = 40;
  c.tempHp = 0;
  return c;
};

// A tiny world for the hook: the encounter lives in a ref the fake `update`
// writes through, exactly the shape the provider hands it.
function world(initial: Encounter = EMPTY_ENCOUNTER, connected = false) {
  const encounterRef = { current: initial } as MutableRefObject<Encounter>;
  const connectedRef = { current: connected } as MutableRefObject<boolean>;
  const update = (change: (current: Encounter) => Encounter) => {
    encounterRef.current = change(encounterRef.current);
  };
  const dispatch = vi.fn();
  return { encounterRef, connectedRef, update, dispatch };
}

const wiring = (
  w: ReturnType<typeof world>,
  character: Character | undefined,
  holdsDmSeat = false,
) => ({
  character,
  holdsDmSeat,
  clientId: "tab-1",
  update: w.update,
  dispatch: w.dispatch,
  connectedRef: w.connectedRef,
  encounterRef: w.encounterRef,
});

describe("useSelfParticipant", () => {
  it("creates the sheet's own row on first open", () => {
    const w = world();
    const character = aCharacter();
    renderHook(() => useSelfParticipant(wiring(w, character)));

    const row = w.encounterRef.current.participants[0];
    expect(row.id).toBe(selfId(character.uuid));
    expect(row.name).toBe(character.name);
    expect(row.ownerClientId).toBe("tab-1");
    expect(row.initiative).toBe(0);
    // The publish effect also ran: the row carries the sheet's projection.
    expect(row.vitals?.currHp).toBe(40);
  });

  it("claims and renames a row someone else brought, keeping its id", () => {
    const character = aCharacter();
    const brought = addParticipant(EMPTY_ENCOUNTER, {
      id: selfId(character.uuid),
      name: "Old Name",
      characterUuid: character.uuid,
      ownerClientId: "the-dm",
      initiative: 12,
    });
    const w = world(brought);
    renderHook(() => useSelfParticipant(wiring(w, character)));

    const row = w.encounterRef.current.participants[0];
    expect(row.id).toBe(selfId(character.uuid));
    expect(row.ownerClientId).toBe("tab-1");
    expect(row.name).toBe(character.name);
    expect(row.initiative).toBe(12); // seat kept, not re-added
  });

  it("adds no row and publishes nothing while holding the DM seat", () => {
    const w = world();
    renderHook(() => useSelfParticipant(wiring(w, aCharacter(), true)));
    expect(w.encounterRef.current.participants).toEqual([]);
    expect(w.dispatch).not.toHaveBeenCalled();
  });

  it("adopts the room's HP into the sheet on first connected open, instead of publishing over it", () => {
    const character = aCharacter(); // sheet says 40
    const withRow = addParticipant(EMPTY_ENCOUNTER, {
      id: selfId(character.uuid),
      name: character.name,
      characterUuid: character.uuid,
      ownerClientId: "the-dm",
      initiative: 0,
    });
    // The room's copy took damage while the sheet was closed.
    const roomVitals = { currHp: 25, maxHp: 56, ac: 12 };
    const room: Encounter = {
      ...withRow,
      participants: withRow.participants.map((p) => ({
        ...p,
        vitals: roomVitals,
      })),
    };
    const w = world(room, true);
    renderHook(() => useSelfParticipant(wiring(w, character)));

    // The sheet is told the room's number…
    expect(w.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ value: 25 }),
      }),
    );
    // …and the stale 40 was not broadcast in the same pass.
    const row = w.encounterRef.current.participants[0];
    expect(row.vitals?.currHp).toBe(25);
  });

  it("publishes the sheet's vitals when offline — the sheet is the document of record", () => {
    const character = aCharacter();
    const w = world(EMPTY_ENCOUNTER, false);
    renderHook(() => useSelfParticipant(wiring(w, character)));
    expect(w.dispatch).not.toHaveBeenCalled();
    expect(w.encounterRef.current.participants[0].vitals?.currHp).toBe(40);
  });
});

describe("vitalsAdoptions", () => {
  it("adopts differing currHp and tempHp, and nothing when in step", () => {
    const character = aCharacter();
    expect(vitalsAdoptions(character, undefined)).toEqual([]);
    expect(
      vitalsAdoptions(character, { currHp: 40, maxHp: 56, ac: 12 }),
    ).toEqual([]);
    const both = vitalsAdoptions(character, {
      currHp: 12,
      maxHp: 56,
      ac: 12,
      tempHp: 5,
    });
    expect(both.map((a) => a.payload.value)).toEqual([12, 5]);
  });
});

describe("characterVitals", () => {
  it("carries death saves only while they matter", () => {
    const healthy = aCharacter();
    expect(characterVitals(healthy).deathSaves).toBeUndefined();

    const down = aCharacter();
    down.currHp = 0;
    down.deathSaves = { successes: 1, failures: 2 };
    expect(characterVitals(down).deathSaves).toEqual({
      successes: 1,
      failures: 2,
    });
  });
});
