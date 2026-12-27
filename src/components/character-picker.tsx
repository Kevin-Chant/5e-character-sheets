import { FormEvent, useState } from "react";
import classNames from "classnames";
import { UUID } from "crypto";
import { sum } from "lodash";
import {
  FaCloudArrowUp,
  FaFolder,
  FaPlus,
  FaRotateRight,
  FaTowerBroadcast,
  FaTriangleExclamation,
} from "react-icons/fa6";
import DriveAccountNotice from "src/components/drive-account-notice";
import FolderGroups from "src/components/folder-groups";
import Select from "src/components/select";
import ShareRoleBadge from "src/components/share-role-badge";
import Spinner from "src/components/spinner";
import { loadPersistedCharacter } from "src/lib/hooks/reducers/actions";
import { useCharacter } from "src/lib/hooks/use-character";
import { useCharacterBuilder } from "src/lib/hooks/use-character-builder";
import { useDatastore } from "src/lib/hooks/use-datastore";
import { useSharingSessions } from "src/lib/hooks/use-sharing-session";
import { groupByFolder, NO_FOLDER_LABEL } from "src/lib/folders";
import { formatClass } from "src/lib/utils";

// Landing gallery shown when a datastore is selected but no character is open.
// Previews each saved character as a card and offers a "create" affordance.
export default function CharacterPicker() {
  const { characters, characterLoading, unsynced, loadError, refresh } =
    useDatastore();
  const { dispatch } = useCharacter();
  const { getRole } = useSharingSessions();
  const { openBuilder } = useCharacterBuilder();
  const [organizing, setOrganizing] = useState(false);
  const [selected, setSelected] = useState<UUID[]>([]);

  const toggleSelected = (uuid: UUID) =>
    setSelected((current) =>
      current.includes(uuid)
        ? current.filter((u) => u !== uuid)
        : [...current, uuid],
    );

  return (
    <div className="character-picker">
      <div className="character-picker-header">
        <h1>Your characters</h1>
        {characterLoading && <Spinner />}
        {characters.length > 0 && (
          <button
            type="button"
            className="organize-toggle"
            aria-pressed={organizing}
            onClick={() => {
              setOrganizing(!organizing);
              setSelected([]);
            }}
          >
            <FaFolder /> {organizing ? "Done" : "Organize"}
          </button>
        )}
      </div>

      {organizing && (
        <FilingBar selected={selected} onFiled={() => setSelected([])} />
      )}

      <DriveAccountNotice />

      {/* Distinguish a failed fetch from a genuinely empty list. */}
      {loadError && (
        <div className="character-picker-error">
          <FaTriangleExclamation />
          <p>
            Couldn&apos;t load your characters. They&apos;re still in storage —
            this is a connection problem, not a missing sheet.
          </p>
          <button onClick={refresh}>
            <FaRotateRight /> Try again
          </button>
        </div>
      )}

      {characters.length === 0 && !characterLoading && !loadError && (
        <p className="text-muted character-picker-empty">
          No characters yet. Get started by creating a new sheet:
        </p>
      )}

      <FolderGroups
        characters={characters}
        pinned={(char) => selected.includes(char.uuid)}
        renamable={organizing}
      >
        {(group) => (
          <div className="option-grid">
            {group.map((char) => {
              const totalLevel = sum(char.class.map((klass) => klass.level));
              return (
                <button
                  key={char.uuid}
                  id={char.uuid}
                  className={classNames("option-card character-card", {
                    chosen: selected.includes(char.uuid),
                  })}
                  aria-pressed={
                    organizing ? selected.includes(char.uuid) : undefined
                  }
                  onClick={() =>
                    organizing
                      ? toggleSelected(char.uuid)
                      : dispatch(loadPersistedCharacter(char))
                  }
                >
                  <h2 className="character-card-name">
                    {getRole(char.uuid) === "host" && (
                      <FaTowerBroadcast
                        className="character-card-badge"
                        title="Live sharing session in progress"
                      />
                    )}
                    {unsynced.has(char.uuid) && (
                      <FaCloudArrowUp
                        className="character-card-badge unsynced-badge"
                        title="Still saving to storage — the sheet is safe to open"
                      />
                    )}
                    <ShareRoleBadge
                      uuid={char.uuid}
                      className="character-card-badge"
                    />
                    {char.name}
                  </h2>
                  <p className="text-muted">
                    Level {totalLevel} · {char.race.name}
                  </p>
                  <p className="text-muted">{formatClass(char.class)}</p>
                </button>
              );
            })}
          </div>
        )}
      </FolderGroups>

      <div className="option-grid">
        {/* Withheld while the store is unreadable — a new character would be
            written into a backend we just failed to read. */}
        {!loadError && !organizing && (
          <button className="option-card create-card" onClick={openBuilder}>
            <span className="option-card-icon">
              <FaPlus />
            </span>
            <span>Create new character</span>
          </button>
        )}
      </div>
    </div>
  );
}

const NEW_FOLDER = "new";
const UNFILE = "none";
const EXISTING = "folder:";

// Where the ticked sheets go. Choosing a destination files them at once.
function FilingBar({
  selected,
  onFiled,
}: {
  selected: UUID[];
  onFiled: () => void;
}) {
  const { characters, folders, moveToFolder } = useDatastore();
  const [newName, setNewName] = useState<string | undefined>();
  const names = groupByFolder(characters, folders).flatMap((g) => g.name ?? []);

  const file = (name?: string) => {
    moveToFolder(selected, name);
    setNewName(undefined);
    onFiled();
  };

  return (
    <div className="filing-bar">
      <span>
        {selected.length === 0
          ? "Pick the sheets to file together."
          : `${selected.length} selected`}
      </span>
      {newName === undefined ? (
        <Select
          label="Move the selected sheets to"
          triggerLabel="Move to…"
          value=""
          disabled={selected.length === 0}
          options={[
            { value: NEW_FOLDER, label: "New folder…" },
            ...names.map((name) => ({ value: EXISTING + name, label: name })),
            ...(selected.some((uuid) => folders[uuid])
              ? [{ value: UNFILE, label: NO_FOLDER_LABEL }]
              : []),
          ]}
          onChange={(value) => {
            if (value === NEW_FOLDER) setNewName("");
            else if (value === UNFILE) file();
            else if (value) file(value.slice(EXISTING.length));
          }}
        />
      ) : (
        <form
          className="folder-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (newName.trim() && selected.length > 0) file(newName);
          }}
        >
          <input
            type="text"
            aria-label="New folder name"
            placeholder="Thursday game"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={!newName.trim() || selected.length === 0}
          >
            Move
          </button>
          <button type="button" onClick={() => setNewName(undefined)}>
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}
