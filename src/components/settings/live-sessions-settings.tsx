import { UUID } from "crypto";
import { useState } from "react";
import { useCharacter } from "src/lib/hooks/use-character";
import { useDatastore } from "src/lib/hooks/use-datastore";
import {
  SessionRole,
  useSharingSessions,
} from "src/lib/hooks/use-sharing-session";
import SettingsSection from "./settings-section";

// Every live co-editing session this browser holds, open sheet or not. A
// hosted session outlives the sheet that opened it, so this is the one place
// to end one for a character you're not looking at.
export default function LiveSessionsSettings() {
  const { liveSessions, teardownSession, disconnectRemote } =
    useSharingSessions();
  const { characters } = useDatastore();
  const { character } = useCharacter();
  const [failedUuid, setFailedUuid] = useState<UUID | undefined>();

  if (liveSessions.length === 0) return null;

  const nameOf = (uuid: UUID) =>
    characters.find((entry) => entry.uuid === uuid)?.name ||
    (character?.uuid === uuid ? character.name : "") ||
    "A shared character";

  const end = async (uuid: UUID, role: SessionRole) => {
    setFailedUuid(undefined);
    if (role === "host") {
      const failed = await teardownSession(uuid);
      if (failed) setFailedUuid(uuid);
    } else {
      disconnectRemote(uuid);
    }
  };

  return (
    <SettingsSection
      title="Live sessions"
      description="Co-editing sessions this browser is part of right now, including characters you don't have open. Ending one you host disconnects everyone in it; leaving one you joined only affects you."
    >
      <ul className="live-session-list">
        {liveSessions.map(({ uuid, role }) => (
          <li key={uuid} className="row space-between">
            <span>
              {nameOf(uuid)}{" "}
              <span className="text-muted">
                {role === "host" ? "hosting" : "joined"}
                {character?.uuid === uuid ? " · open now" : ""}
              </span>
            </span>
            <button
              className="btn-secondary"
              onClick={() => void end(uuid, role)}
            >
              {role === "host" ? "End session" : "Leave"}
            </button>
          </li>
        ))}
      </ul>
      {failedUuid && (
        <p className="font-small text-error" role="alert">
          Couldn&apos;t close the session for {nameOf(failedUuid)} — please try
          again.
        </p>
      )}
    </SettingsSection>
  );
}
