import { UUID } from "crypto";
import { Character } from "src/lib/types";

// How one person files their sheets: character uuid → folder name. Kept beside
// the characters rather than on them, because a shared sheet has several
// owners' worth of filing and none of it is the character's business. A folder
// exists for as long as something is in it.
export type Folders = Record<UUID, string>;

export const NO_FOLDER_LABEL = "No folder";

export interface FolderGroup {
  // Absent for the sheets that aren't in one.
  name?: string;
  characters: Character[];
}

const byName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

// Named folders alphabetically, then whatever is unfiled.
export function groupByFolder(
  characters: Character[],
  folders: Folders,
): FolderGroup[] {
  const named = new Map<string, Character[]>();
  const unfiled: Character[] = [];
  for (const character of characters) {
    const name = folders[character.uuid];
    if (!name) unfiled.push(character);
    else named.set(name, [...(named.get(name) ?? []), character]);
  }
  const groups: FolderGroup[] = Array.from(named.keys())
    .sort(byName)
    .map((name) => ({ name, characters: named.get(name)! }));
  return unfiled.length > 0 ? [...groups, { characters: unfiled }] : groups;
}

export function folderNames(
  characters: Character[],
  folders: Folders,
): string[] {
  return groupByFolder(characters, folders).flatMap((g) => g.name ?? []);
}

// The folder a game is attached to, if it still holds anything. One that was
// emptied or renamed elsewhere counts as none, rather than hiding every sheet.
export function attachedFolder(
  characters: Character[],
  folders: Folders,
  name?: string,
): string | undefined {
  return name && characters.some((c) => folders[c.uuid] === name)
    ? name
    : undefined;
}

// "strahd" and "Strahd" are one folder, spelled the way it was first typed.
function canonicalName(folders: Folders, name: string): string {
  const wanted = name.trim();
  return (
    Object.values(folders).find((existing) => byName(existing, wanted) === 0) ??
    wanted
  );
}

// An absent or blank name takes the sheets out of whatever they were in.
export function fileUnder(
  folders: Folders,
  uuids: UUID[],
  name?: string,
): Folders {
  const next = { ...folders };
  const target = name ? canonicalName(folders, name) : "";
  for (const uuid of uuids) {
    if (target) next[uuid] = target;
    else delete next[uuid];
  }
  return next;
}

// Renaming onto another folder's name merges the two.
export function renameFolder(
  folders: Folders,
  from: string,
  to: string,
): Folders {
  if (!to.trim()) return folders;
  const others = Object.fromEntries(
    Object.entries(folders).filter(([, name]) => name !== from),
  ) as Folders;
  const members = (Object.keys(folders) as UUID[]).filter(
    (uuid) => folders[uuid] === from,
  );
  return fileUnder(others, members, to);
}
