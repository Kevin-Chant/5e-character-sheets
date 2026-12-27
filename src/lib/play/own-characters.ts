import { Encounter } from "src/lib/play/encounter";
import { LivenessContext, participantLiveness } from "src/lib/play/liveness";

// The characters this client answers for at the table: the open one, plus any
// it has swapped away from and can swap back to. A row whose owner is gone
// counts too, being one of ours from before a reload. A sheet someone else is
// holding never does, even if this browser can open it.
export function ownCharacterUuids(
  encounter: Encounter,
  liveness: LivenessContext,
  openUuid: string | undefined,
  heldUuids: string[],
): string[] {
  const others = encounter.participants.flatMap((p) => {
    if (!p.characterUuid || p.characterUuid === openUuid) return [];
    if (!heldUuids.includes(p.characterUuid)) return [];
    const holder = participantLiveness(p, liveness);
    return holder === "self" || holder === "gone" ? [p.characterUuid] : [];
  });
  return openUuid ? [openUuid, ...others] : others;
}
