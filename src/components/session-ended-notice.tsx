import { FaTowerBroadcast, FaXmark } from "react-icons/fa6";
import { useSharingSessions } from "src/lib/hooks/use-sharing-session";

// Says a joined live session ended from the host's side. A banner, not a
// dialog: on a phone this routinely fires during a wifi handover recovery,
// and nothing about it needs to block the sheet.
export default function SessionEndedNotice() {
  const { endedSessionNotices, dismissEndedSession } = useSharingSessions();

  if (endedSessionNotices.length === 0) return null;

  return (
    <>
      {endedSessionNotices.map(({ uuid, name }) => (
        <div key={uuid} className="share-presence-banner" role="alert">
          <FaTowerBroadcast aria-hidden />
          <span>
            The live session{name ? ` for ${name}` : ""} has ended — the host
            closed it or went offline.
          </span>
          <button
            className="share-presence-dismiss"
            aria-label="Dismiss"
            onClick={() => dismissEndedSession(uuid)}
          >
            <FaXmark />
          </button>
        </div>
      ))}
    </>
  );
}
