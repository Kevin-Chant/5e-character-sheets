import { useState } from "react";
import classNames from "classnames";
import { FaXmark } from "react-icons/fa6";
import { useCharacter } from "src/lib/hooks/use-character";
import { useDatastore } from "src/lib/hooks/use-datastore";
import { useEncounter } from "src/lib/hooks/use-encounter";
import { loadPersistedCharacter } from "src/lib/hooks/reducers/actions";
import { participantLiveness } from "src/lib/play/liveness";
import { groupByFolder, NO_FOLDER_LABEL } from "src/lib/folders";
import { formatClass } from "src/lib/utils";
import { Character } from "src/lib/types";
import Select from "src/components/select";

// For a player running more than one character: a tab for each of theirs in the
// fight, and the rest of their sheets behind a menu. Swapping never leaves the
// board.
export default function CharacterSwitcher() {
  const { character, dispatch } = useCharacter();
  const { characters, folders, peekCharacter } = useDatastore();
  const {
    encounter,
    inCombat,
    current,
    sessionStatus,
    clientId,
    present,
    quietClients,
  } = useEncounter();

  const [dismissedTurn, setDismissedTurn] = useState<string | undefined>();

  const others = characters.filter((c) => c.uuid !== character?.uuid);
  if (others.length === 0) return null;

  // Only at a live table: with no session, the order holds a row for every
  // sheet this browser has opened.
  const seated =
    sessionStatus === "connected"
      ? encounter.participants.filter((p) =>
          characters.some((c) => c.uuid === p.characterUuid),
        )
      : [];
  const benched = others.filter(
    (c) => !seated.some((p) => p.characterUuid === c.uuid),
  );

  const open = (chosen: Character) => {
    if (chosen.uuid === character?.uuid) return;
    dispatch(loadPersistedCharacter(peekCharacter(chosen.uuid) ?? chosen));
  };

  // One of ours, or left by a tab of ours that has since closed. A sheet we can
  // open but the DM or another player is holding is theirs to act with.
  const holder =
    current &&
    participantLiveness(current, {
      clientId,
      presentIds: present.map((p) => p.clientId),
      quietIds: quietClients,
      connected: sessionStatus === "connected",
    });
  const turn = `${encounter.round}:${current?.id}`;
  const upNow =
    seated.length > 0 &&
    inCombat &&
    turn !== dismissedTurn &&
    (holder === "self" || holder === "gone")
      ? others.find((c) => c.uuid === current?.characterUuid)
      : undefined;

  return (
    <>
      {upNow && (
        <div className="turn-prompt" role="status">
          <span>
            It&apos;s <strong>{upNow.name}</strong>&apos;s turn.
          </span>
          <button
            type="button"
            className="btn-primary"
            onClick={() => open(upNow)}
          >
            Swap to {upNow.name}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Not now"
            title="Not now"
            onClick={() => setDismissedTurn(turn)}
          >
            <FaXmark />
          </button>
        </div>
      )}
      <nav className="character-switcher" aria-label="Your characters">
        {seated.length > 1 &&
          seated.map((row) => {
            const isOpen = row.characterUuid === character?.uuid;
            const acting = inCombat && row.id === current?.id;
            return (
              <button
                key={row.id}
                type="button"
                className={classNames("character-tab", {
                  open: isOpen,
                  acting,
                })}
                aria-pressed={isOpen}
                onClick={() => {
                  const sheet = characters.find(
                    (c) => c.uuid === row.characterUuid,
                  );
                  if (sheet) open(sheet);
                }}
              >
                <span>{row.name}</span>
                {row.vitals && (
                  <span className="character-tab-hp">
                    {row.vitals.currHp}/{row.vitals.maxHp}
                  </span>
                )}
                {acting && <span className="character-tab-turn">turn</span>}
              </button>
            );
          })}
        {benched.length > 0 && (
          <Select
            label="Play another of your characters"
            triggerLabel="Switch character…"
            value=""
            options={groupByFolder(benched, folders).flatMap((group) =>
              group.characters.map((c) => ({
                value: c.uuid,
                label: c.name || "Unnamed",
                hint: formatClass(c.class),
                group: group.name ?? NO_FOLDER_LABEL,
              })),
            )}
            onChange={(uuid) => {
              const chosen = benched.find((c) => c.uuid === uuid);
              if (chosen) open(chosen);
            }}
          />
        )}
      </nav>
    </>
  );
}
