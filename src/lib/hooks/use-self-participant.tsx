import { MutableRefObject, useEffect, useRef } from "react";
import { UUID } from "crypto";
import { FIELD } from "src/lib/data/data-definitions";
import { charPath, updateAt } from "src/lib/cursor";
import { UpdateAction } from "src/lib/hooks/reducers/actions";
import { calculateCustomFormula } from "src/lib/formula";
import { getOptionalInitializer } from "src/lib/rules";
import {
  addParticipant,
  claimParticipant,
  Encounter,
  ParticipantVitals,
  renameParticipant,
  setVitals,
} from "src/lib/play/encounter";
import { Character, Dispatch } from "src/lib/types";

// The open sheet's own row at the table: creating/claiming/renaming it, and
// keeping the projection the party sees in step with the sheet. Split from
// `use-encounter` so these decisions are testable apart from the provider.

// A participant id derived from the character, so the same sheet is the same
// row regardless of who put it in the order (player or DM).
export function selfId(uuid: UUID): string {
  return `self:${uuid}`;
}

// The projection the rest of the party sees. Computed from a whole character
// rather than read off one, since a DM-brought sheet is never opened here.
export function characterVitals(character: Character): ParticipantVitals {
  const maxHp =
    character.maxHp ??
    getOptionalInitializer(FIELD.maxHp, undefined, character);
  // Death saves ride along only while they matter (down, or pips marked).
  // Hiding them from the party is `hideDeathSaves`'s job at render time.
  const dying =
    character.currHp <= 0 ||
    character.deathSaves.successes > 0 ||
    character.deathSaves.failures > 0;
  return {
    currHp: character.currHp,
    maxHp: maxHp ? calculateCustomFormula(maxHp, character) : 0,
    ac: calculateCustomFormula(character.acFormula, character),
    tempHp: character.tempHp,
    ...(dying
      ? {
          deathSaves: {
            successes: character.deathSaves.successes,
            failures: character.deathSaves.failures,
          },
        }
      : {}),
  };
}

// The row -> sheet half of first-open reconciliation: which sheet fields the
// row's vitals should overwrite. Only currHp/tempHp — max HP and AC derive
// from the sheet's own formulas.
export function vitalsAdoptions(
  character: Character,
  vitals: ParticipantVitals | undefined,
): UpdateAction[] {
  if (!vitals) return [];
  const updates: UpdateAction[] = [];
  if (vitals.currHp !== character.currHp) {
    updates.push(updateAt(charPath(FIELD.currHp), vitals.currHp));
  }
  if (vitals.tempHp !== undefined && vitals.tempHp !== character.tempHp) {
    updates.push(updateAt(charPath(FIELD.tempHp), vitals.tempHp));
  }
  return updates;
}

interface SelfParticipantWiring {
  character: Character | undefined;
  holdsDmSeat: boolean;
  clientId: string;
  update: (change: (current: Encounter) => Encounter) => void;
  dispatch: Dispatch;
  // Read synchronously at effect time, not via deps — both change outside
  // React's knowledge (session callbacks).
  connectedRef: MutableRefObject<boolean>;
  encounterRef: MutableRefObject<Encounter>;
}

export function useSelfParticipant({
  character,
  holdsDmSeat,
  clientId,
  update,
  dispatch,
  connectedRef,
  encounterRef,
}: SelfParticipantWiring) {
  const uuid = character?.uuid;
  const name = character?.name;

  // Keeps a participant in step with the open character: created on first
  // open, renamed if the character is. Every other participant is
  // hand-typed and player-owned.
  useEffect(() => {
    if (!uuid || holdsDmSeat) return;
    update((current) => {
      const existing = current.participants.find(
        (p) => p.characterUuid === uuid,
      );
      if (!existing) {
        return addParticipant(current, {
          id: selfId(uuid),
          name: name || "You",
          characterUuid: uuid,
          ownerClientId: clientId,
          ...(connectedRef.current ? {} : { openedOffline: true }),
          initiative: 0,
        });
      }
      // Opening a sheet someone else put in the order takes ownership: a
      // DM-brought character is a static projection, the open sheet is live.
      const owned = claimParticipant(current, existing.id, clientId);
      return name ? renameParticipant(owned, existing.id, name) : owned;
    });
  }, [uuid, name, clientId, holdsDmSeat, update]);

  // Publishes the projection the party sees (`setVitals`/`update` both
  // no-op on an unchanged result, so this doesn't broadcast every render).
  //
  // On first opening a character at a live, connected table, adopts the
  // row's HP into the sheet instead (row -> sheet) rather than the reverse:
  // a DM oversight write only reaches a closed sheet via the row, and
  // publishing the sheet's stale number first would silently revert it.
  // Skipped while offline, where the sheet is the document of record.
  const adoptedVitalsForRef = useRef<UUID | undefined>();
  useEffect(() => {
    if (!character || !uuid || holdsDmSeat) return;
    if (adoptedVitalsForRef.current !== uuid) {
      adoptedVitalsForRef.current = uuid;
      const vitals = connectedRef.current
        ? encounterRef.current.participants.find(
            (p) => p.characterUuid === uuid,
          )?.vitals
        : undefined;
      const adoptions = vitalsAdoptions(character, vitals);
      if (adoptions.length > 0) {
        adoptions.forEach((action) => dispatch(action));
        // Re-renders with the reconciled sheet next; publishing now would
        // broadcast the number being replaced.
        return;
      }
    }
    update((current) => {
      const mine = current.participants.find((p) => p.characterUuid === uuid);
      if (!mine) return current;
      return setVitals(current, mine.id, characterVitals(character));
    });
  }, [character, uuid, holdsDmSeat, update]);
}
