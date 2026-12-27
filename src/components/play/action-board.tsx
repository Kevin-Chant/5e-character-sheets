import classNames from "classnames";
import { useState } from "react";
import { FaChevronDown } from "react-icons/fa6";
import { useLoadedCharacter } from "src/lib/hooks/use-character";
import { useRoller } from "src/lib/hooks/use-roller";
import { Spell } from "src/lib/types";
import {
  calculateCustomFormula,
  formatCustomFormulaWithDamage,
  getSpellAttackBonus,
} from "src/lib/formula";
import { ordinal } from "src/lib/utils";
import {
  groupByCost,
  STANDARD_ACTIONS,
  TURN_GROUP_LABELS,
  TURN_GROUP_ORDER,
  TurnAction,
  turnActions,
} from "src/lib/play/turn-actions";
import { PlayTurn } from "src/lib/play/use-turn";
import { ActionRow } from "src/components/display/ability-actions";
import RollButton from "src/components/roll-button";

// Everything the character can do, grouped by action-economy cost rather than
// by sheet section (attacks, spells, pools). Within a group, what you can take
// comes first; the rest collapses under a per-reason header, because a
// hoarder wizard's thirty unprepared spells otherwise bury the board.
export default function ActionBoard({ turn }: { turn: PlayTurn }) {
  const { character } = useLoadedCharacter();
  const groups = groupByCost(turnActions(character));

  return (
    <div className="action-board">
      {TURN_GROUP_ORDER.map((cost) => {
        const actions = groups[cost];
        const standard = STANDARD_ACTIONS[cost] ?? [];
        if (actions.length === 0 && standard.length === 0) return null;
        const ready = actions.filter((action) => action.available);
        const held = new Map<string, TurnAction[]>();
        for (const action of actions) {
          if (action.available) continue;
          const reason = action.unavailableReason ?? "Unavailable";
          held.set(reason, [...(held.get(reason) ?? []), action]);
        }
        return (
          <section key={cost} className={`action-group action-group-${cost}`}>
            <h2 className="action-group-heading">{TURN_GROUP_LABELS[cost]}</h2>
            {ready.map((action) => (
              <BoardRow key={action.key} action={action} turn={turn} />
            ))}
            {standard.length > 0 && (
              <p className="action-standard">{standard.join(" · ")}</p>
            )}
            {[...held.entries()].map(([reason, list]) => (
              <HeldGroup
                key={reason}
                reason={reason}
                actions={list}
                turn={turn}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

// Rows you can't take right now, folded behind their shared reason. Collapsed
// by default: they're reference, not choices.
function HeldGroup({
  reason,
  actions,
  turn,
}: {
  reason: string;
  actions: TurnAction[];
  turn: PlayTurn;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="action-held">
      <button
        type="button"
        className="action-held-toggle"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>
          {reason} · {actions.length}
        </span>
        <FaChevronDown
          className={classNames("action-held-chevron", { open })}
          aria-hidden
        />
      </button>
      {open &&
        actions.map((action) => (
          <BoardRow key={action.key} action={action} turn={turn} />
        ))}
    </div>
  );
}

function BoardRow({ action, turn }: { action: TurnAction; turn: PlayTurn }) {
  const { character } = useLoadedCharacter();

  return (
    <div
      className={classNames("action-row", { unavailable: !action.available })}
    >
      <div className="action-row-main">
        <span className="action-row-name">{action.name}</span>
        {action.kind === "spell" && action.level > 0 && (
          <span className="action-row-badge">{ordinal(action.level)}</span>
        )}
        {action.kind === "attack" && (
          <span className="action-row-detail">
            {formatCustomFormulaWithDamage(action.attack.formula, character)}
          </span>
        )}
        {action.note && <span className="action-row-note">{action.note}</span>}
      </div>
      <div
        className="action-row-control"
        // A spell marks the turn when it's cast, not when its dialog opens.
        onClick={
          action.kind === "spell"
            ? undefined
            : () => turn.markSpent(action.cost)
        }
      >
        <ActionControl action={action} turn={turn} />
      </div>
    </div>
  );
}

function ActionControl({
  action,
  turn,
}: {
  action: TurnAction;
  turn: PlayTurn;
}) {
  const { character } = useLoadedCharacter();

  if (action.kind === "attack") {
    const { attack } = action;
    return (
      <RollButton
        label={attack.name}
        toHit={
          attack.bonus === undefined
            ? undefined
            : calculateCustomFormula(attack.bonus, character)
        }
        save={attack.save}
        damage={attack.formula}
        attack={attack}
      />
    );
  }

  if (action.kind === "spell") {
    return (
      <CastButton
        spell={action.spell}
        level={action.level}
        onCast={() => turn.markSpent(action.cost)}
      />
    );
  }

  return (
    <ActionRow
      index={action.abilityIndex}
      ability={action.ability}
      action={action.action}
    />
  );
}

// Opens the roll dialog, which picks the slot, rolls, and spends it.
function CastButton({
  spell,
  level,
  onCast,
}: {
  spell: Spell;
  level: number;
  onCast: () => void;
}) {
  const { character } = useLoadedCharacter();
  const { openRoller } = useRoller();
  const label = spell.info.title;

  return (
    <button
      type="button"
      className="cast-btn"
      aria-label={`Cast ${label}`}
      onClick={() =>
        openRoller({
          label,
          spec: {
            kind: "attack",
            toHit:
              spell.mechanics?.resolution?.kind === "attack"
                ? getSpellAttackBonus(character, spell.spellcastingClass)
                : undefined,
            spell,
            cast: { level, onCast },
          },
        })
      }
    >
      Cast
    </button>
  );
}
