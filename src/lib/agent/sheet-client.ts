import { randomUUID, UUID } from "crypto";
import {
  SessionEvent,
  SharingMessage,
  TOPIC_FOR,
} from "src/lib/hooks/use-sharing-session";
import { notLanded, SheetPlan } from "src/lib/agent/sheet-edits";
import { createRealm } from "src/lib/realm/realm";
import { realmForCharacter } from "src/lib/session-codes";
import { Character } from "src/lib/types";

// A headless joiner of a character-sharing session. The hosting browser owns
// the sheet and does the saving, exactly as with a human joiner.

// A host serving a sheet it isn't looking at may read it from Drive first.
const SYNC_TIMEOUT_MS = 15_000;
const CONFIRM_FOR_MS = 10_000;
const CONFIRM_EVERY_MS = 250;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openSheet(options: {
  host: string;
  uuid: string;
  name: string;
}) {
  const uuid = options.uuid as UUID;
  const clientId = randomUUID();
  const realm = createRealm<SharingMessage["kind"]>({
    clientId,
    liveEditHost: options.host,
    topics: TOPIC_FOR,
    onMessage: () => {},
  });
  const publish = realm.publish as (message: SharingMessage) => void;

  const joined = await realm.connect(realmForCharacter(uuid));
  if (!joined.ok) {
    throw new Error(
      `Couldn't join a live session for ${uuid} on ${options.host}. The sheet has to be open in a browser with "Start live session" on, using the same sharing host.`,
    );
  }
  publish({
    kind: "presence",
    clientId,
    name: options.name,
    color: "#d97757",
    field: null,
  });

  const read = async (): Promise<Character> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let sheet: Character | undefined;
    try {
      sheet = (await Promise.race([
        realm.call(SessionEvent.FULL_SYNC),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("timed out")),
            SYNC_TIMEOUT_MS,
          );
        }),
      ])) as Character | undefined;
    } catch {
      throw new Error(
        "The session is open but no browser answered for the sheet. Its host tab may be closed or asleep.",
      );
    } finally {
      clearTimeout(timer);
    }
    if (sheet?.uuid !== uuid) {
      throw new Error("The host didn't return the sheet that was asked for.");
    }
    return sheet;
  };

  return {
    read,
    // Publishes the plan and re-reads until the host has it. Returns the paths
    // that never showed the planned value.
    send: async (plan: SheetPlan): Promise<string[]> => {
      for (const action of plan.actions) {
        publish({
          kind: "dispatch",
          clientId,
          uuid,
          action,
          dirtyAction: true,
        });
      }
      const deadline = Date.now() + CONFIRM_FOR_MS;
      for (;;) {
        const missing = notLanded(await read(), plan);
        if (!missing.length || Date.now() > deadline) return missing;
        await sleep(CONFIRM_EVERY_MS);
      }
    },
    close: async () => {
      await realm.farewell({ kind: "leave", clientId });
      realm.close();
      realm.dispose();
    },
  };
}
