import { useCallback } from "react";
import { useCharacter } from "src/lib/hooks/use-character";
import { useDatastore } from "src/lib/hooks/use-datastore";
import { loadPersistedCharacter } from "src/lib/hooks/reducers/actions";

// Opens another of this browser's sheets in place, from the newest copy held.
export function useSwapCharacter() {
  const { character, dispatch } = useCharacter();
  const { characters, peekCharacter } = useDatastore();
  return useCallback(
    (uuid: string) => {
      if (uuid === character?.uuid) return;
      const listed = characters.find((c) => c.uuid === uuid);
      if (!listed) return;
      dispatch(loadPersistedCharacter(peekCharacter(listed.uuid) ?? listed));
    },
    [character?.uuid, characters, peekCharacter, dispatch],
  );
}
