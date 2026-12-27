import { FormEvent, ReactNode, useState } from "react";
import classNames from "classnames";
import { FaChevronDown, FaPen } from "react-icons/fa6";
import { useDatastore } from "src/lib/hooks/use-datastore";
import { groupByFolder, NO_FOLDER_LABEL } from "src/lib/folders";
import { readLocalStorage, writeLocalStorage } from "src/lib/local-storage";
import { Character } from "src/lib/types";

const COLLAPSED_KEY = "collapsedFolders";

// The stored characters under collapsible folder headings, each group drawn by
// `children`. With nothing filed there are no headings at all.
export default function FolderGroups({
  characters,
  pinned,
  renamable,
  children,
}: {
  characters: Character[];
  // Stays visible in a collapsed folder: the open sheet, a ticked one.
  pinned?: (character: Character) => boolean;
  renamable?: boolean;
  children: (characters: Character[]) => ReactNode;
}) {
  const { folders } = useDatastore();
  const [collapsed, setCollapsed] = useState<string[]>(() =>
    readLocalStorage(COLLAPSED_KEY, []),
  );
  const toggle = (key: string) => {
    const next = collapsed.includes(key)
      ? collapsed.filter((k) => k !== key)
      : [...collapsed, key];
    setCollapsed(next);
    writeLocalStorage(COLLAPSED_KEY, next);
  };

  const groups = groupByFolder(characters, folders);
  if (!groups.some((group) => group.name)) return <>{children(characters)}</>;

  return (
    <>
      {groups.map((group) => {
        const key = group.name ?? "";
        const open = !collapsed.includes(key);
        const shown = open
          ? group.characters
          : group.characters.filter((c) => pinned?.(c));
        return (
          <section key={key} className="folder">
            <div className="folder-head">
              <button
                type="button"
                className={classNames("folder-toggle", { closed: !open })}
                aria-expanded={open}
                onClick={() => toggle(key)}
              >
                <FaChevronDown />
                <span className="folder-name">
                  {group.name ?? NO_FOLDER_LABEL}
                </span>
                <span className="text-muted">{group.characters.length}</span>
              </button>
              {renamable && group.name && <RenameFolder name={group.name} />}
            </div>
            {shown.length > 0 && children(shown)}
          </section>
        );
      })}
    </>
  );
}

function RenameFolder({ name }: { name: string }) {
  const { renameFolder } = useDatastore();
  const [draft, setDraft] = useState<string | undefined>();
  if (draft === undefined) {
    return (
      <button
        type="button"
        className="icon-btn"
        aria-label={`Rename ${name}`}
        title="Rename this folder"
        onClick={() => setDraft(name)}
      >
        <FaPen />
      </button>
    );
  }
  return (
    <form
      className="folder-form"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        setDraft(undefined);
        if (draft.trim() !== name) renameFolder(name, draft);
      }}
    >
      <input
        type="text"
        aria-label={`New name for ${name}`}
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button type="submit" disabled={!draft.trim()}>
        Rename
      </button>
      <button type="button" onClick={() => setDraft(undefined)}>
        Cancel
      </button>
    </form>
  );
}
