import { useEffect, useRef } from "react";
import { UUID } from "crypto";
import { useCharacter } from "src/lib/hooks/use-character";
import { useDatastoreSelector } from "src/lib/hooks/use-datastore-selector";
import { useSharingSessions } from "src/lib/hooks/use-sharing-session";
import { useSettings } from "src/lib/hooks/use-settings";
import { useConfirm } from "src/lib/hooks/confirm/confirm.hooks";
import { backoffDelayMs, RECONNECT_JITTER } from "src/lib/realm/backoff";

// How long a recipient waits between join attempts while the owner isn't
// online yet. The tail rung repeats indefinitely: the owner may show up an
// hour later, and a recipient who has given up has no other way back in.
const JOIN_BACKOFF_MS = [5_000, 15_000, 30_000, 60_000];

// Auto-connects both sides of a shared Google Drive character into one live
// session. Realm = character uuid. "owner" auto-hosts; "recipient" auto-joins,
// retrying until the owner comes online. Renders nothing.
//
// Mounted above the routes: a player at the table is editing this sheet as much
// as one looking at it, and outside the session they'd be a second writer the
// host doesn't know about. For the same reason a joined session stays open when
// another sheet is opened.
export default function DriveLiveSessionBootstrap() {
  const {
    character,
    openSharingSession,
    unsavedChanges,
    persistCharacter,
    refreshFromStorage,
  } = useCharacter();
  const { datastore } = useDatastoreSelector();
  const {
    getRole,
    timesLost,
    joinCharacterSession,
    syncFromHost,
    hostAnswers,
    disconnectRemote,
  } = useSharingSessions();
  const { settings } = useSettings();
  const { show } = useConfirm();

  const uuid = character?.uuid;
  const shareRole = uuid ? datastore?.getShareRole?.(uuid) : undefined;
  const autoEnabled = settings.autoLiveSession;
  const lost = uuid ? timesLost(uuid) : 0;

  // Characters already auto-hosted, so an opt-out isn't undone.
  const handledRef = useRef<Set<string>>(new Set());
  const joinedRef = useRef<Set<UUID>>(new Set());
  // Read inside the async flows below, which outlive the render they began in.
  const live = useRef({ character, unsavedChanges, getRole });
  live.current = { character, unsavedChanges, getRole };

  const seen = useRef({ uuid, lost });
  useEffect(() => {
    const lostWhileOpen =
      seen.current.uuid === uuid && lost > seen.current.lost;
    seen.current = { uuid, lost };
    if (!uuid || !shareRole) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;

    const saveOwnEdits = async () => {
      const { character: open, unsavedChanges: dirty } = live.current;
      if (open?.uuid !== uuid || !dirty) return true;
      return persistCharacter(open);
    };

    const host = async () => {
      if (live.current.getRole(uuid)) return;
      // The recipient may have been saving on their own since we last looked.
      await refreshFromStorage(uuid);
      if (cancelled || !autoEnabled) return;
      if (live.current.getRole(uuid) || handledRef.current.has(uuid)) return;
      handledRef.current.add(uuid);
      // If the sidecar is unreachable we stay solo quietly.
      openSharingSession({ silent: true });
    };

    const join = async () => {
      if (cancelled) return;
      // Written first, so the host picks these up when it answers us.
      const saved = await saveOwnEdits();
      if (cancelled) return;
      try {
        await joinCharacterSession(uuid);
        if (!(await hostAnswers(uuid))) {
          disconnectRemote(uuid);
          throw new Error("Nobody is hosting this character.");
        }
      } catch {
        // Owner isn't online yet (realm not open): work alone, and try again.
        await refreshFromStorage(uuid);
        // Edits made while the attempt was pending were held back from saving.
        await saveOwnEdits();
        if (!cancelled) {
          timer = setTimeout(
            join,
            backoffDelayMs(attempts++, JOIN_BACKOFF_MS, RECONNECT_JITTER),
          );
        }
        return;
      }
      joinedRef.current.add(uuid);
      const sync = () =>
        syncFromHost(uuid).catch((error) =>
          console.warn("Joined, but the host didn't answer", error),
        );
      if (saved) {
        await sync();
        return;
      }
      show({
        title: "Rejoin live session?",
        subtitle:
          "The owner is online. Joining will replace your unsaved local changes with their copy.",
        confirmText: "Rejoin",
        cancelText: "Keep editing solo",
        type: "warning",
        onConfirm: sync,
        onCancel: () => disconnectRemote(uuid),
      });
    };

    if (shareRole === "owner") {
      void host();
    } else if (live.current.getRole(uuid) === "remote") {
      // Kept up with in the background; this covers anything that slipped by.
      void syncFromHost(uuid).catch(() => {});
    } else if (autoEnabled) {
      // The host may have gone before saving our last edits, and we hold them.
      const open = live.current.character;
      if (lostWhileOpen && open) void persistCharacter(open).then(join);
      else void join();
    } else {
      void refreshFromStorage(uuid);
    }

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // Deps intentionally limited (exhaustive-deps is off).
  }, [uuid, shareRole, autoEnabled, lost]);

  // Joined sheets belong to the account they were joined from.
  useEffect(() => {
    const joined = joinedRef.current;
    return () => {
      for (const id of joined) disconnectRemote(id);
      joined.clear();
    };
  }, [datastore, autoEnabled]);

  return null;
}
