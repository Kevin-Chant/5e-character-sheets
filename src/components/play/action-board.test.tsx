// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithCharacter } from "src/lib/fixtures/render-with-character";
import { defaultCharacter } from "src/lib/data/default-data";
import { LEVELED_SPELL_LEVELS } from "src/lib/data/data-definitions";
import srdSpells from "src/lib/data/srd-spells.json";
import { RollerProvider } from "src/lib/hooks/use-roller";
import { Character, Spell } from "src/lib/types";
import RollModal from "src/components/roll-modal";
import { availableSpellSlots } from "src/lib/rules";
import ActionBoard from "./action-board";
import { usePlayTurn } from "src/lib/play/use-turn";

// turn-actions.test.ts covers the projection; this covers that controls reach
// the real reducer and mark the turn.

function text(title: string) {
  return { title, titleFormulas: [] };
}

function characterWithSpells(): Character {
  const character = structuredClone(defaultCharacter) as Character;
  character.attacks = [];
  character.limitedUseAbilities = [];
  character.spells = {
    1: [
      {
        spellcastingClass: character.class[0].id,
        info: text("Bless"),
        prepared: true,
        castingTime: "1 action",
      },
      {
        spellcastingClass: character.class[0].id,
        info: text("Healing Word"),
        prepared: true,
        castingTime: "1 bonus action",
      },
    ],
  } as Character["spells"];
  character.spellSlots[1] = { totalOverride: 3, expended: 0 };
  return character;
}

// Overrides pin every slot a test counts; the default character is high-level.
function withHealingWord(character: Character): Character {
  // The catalog stamps the caster's class in at import.
  character.spells[1]![1].mechanics = JSON.parse(
    JSON.stringify(
      srdSpells.find((s) => s.name === "Healing Word")!.mechanics,
    ).replace("@caster", character.class[0].id),
  ) as Spell["mechanics"];
  LEVELED_SPELL_LEVELS.filter((level) => level > 1).forEach((level) => {
    character.spellSlots[level] = {
      totalOverride: level === 2 ? 1 : 0,
      expended: 0,
    };
  });
  return character;
}

function BoardHarness() {
  const turn = usePlayTurn();
  return (
    <RollerProvider>
      <RollModal />
      <span data-testid="action-spent">{String(turn.spent.action)}</span>
      <ActionBoard turn={turn} />
    </RollerProvider>
  );
}

describe("the action board", () => {
  it("files a spell under the group its casting time names", () => {
    renderWithCharacter(<BoardHarness />, {
      character: characterWithSpells(),
      editMode: false,
    });
    const action = screen.getByRole("heading", { name: "Action" });
    const bonus = screen.getByRole("heading", { name: "Bonus Action" });
    expect(
      within(action.parentElement as HTMLElement).getByText("Bless"),
    ).toBeTruthy();
    expect(
      within(bonus.parentElement as HTMLElement).getByText("Healing Word"),
    ).toBeTruthy();
  });

  it("folds unavailable spells behind a per-reason toggle, available first", async () => {
    const character = characterWithSpells();
    character.spells[1]!.push(
      {
        spellcastingClass: character.class[0].id,
        info: text("Heroism"),
        prepared: false,
        castingTime: "1 action",
      },
      {
        spellcastingClass: character.class[0].id,
        info: text("Command"),
        prepared: false,
        castingTime: "1 action",
      },
    );
    renderWithCharacter(<BoardHarness />, { character, editMode: false });

    // Collapsed by default: the header counts them, the rows aren't drawn.
    expect(screen.queryByText("Heroism")).toBeNull();
    const toggle = screen.getByRole("button", { name: /Not prepared · 2/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle);
    expect(screen.getByText("Heroism")).toBeInTheDocument();
    expect(screen.getByText("Command")).toBeInTheDocument();

    // Available rows precede the fold in the DOM.
    const bless = screen.getByText("Bless");
    expect(
      toggle.compareDocumentPosition(bless) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
  });

  const castFromBoard = (name: string) =>
    userEvent.click(screen.getByRole("button", { name: `Cast ${name}` }));
  const press = (name: string | RegExp) =>
    userEvent.click(screen.getByRole("button", { name }));

  it("gives a spell one button, and spends nothing until the dialog casts", async () => {
    const harness = renderWithCharacter(<BoardHarness />, {
      character: characterWithSpells(),
      editMode: false,
    });
    expect(screen.queryByRole("button", { name: "Roll Bless" })).toBeNull();
    await castFromBoard("Bless");
    expect(availableSpellSlots(harness.character, 1)).toBe(3);
    expect(screen.getByTestId("action-spent").textContent).toBe("false");

    await press("Cast");
    expect(availableSpellSlots(harness.character, 1)).toBe(2);
    expect(screen.getByTestId("action-spent").textContent).toBe("true");
  });

  it("upcasts from the dialog, paying once however often it's rolled", async () => {
    const character = withHealingWord(characterWithSpells());
    const harness = renderWithCharacter(<BoardHarness />, {
      character,
      editMode: false,
    });
    await castFromBoard("Healing Word");
    expect(document.querySelector(".roll-formula")).not.toHaveTextContent(
      /1d4.*1d4/,
    );
    await press(/^2nd/);
    expect(document.querySelector(".roll-formula")).toHaveTextContent(
      /1d4.*1d4/,
    );
    await press("Roll Healing");
    await press("Roll Healing");
    expect(availableSpellSlots(harness.character, 1)).toBe(3);
    expect(availableSpellSlots(harness.character, 2)).toBe(0);
    // The level it went out at holds, though that slot is now gone.
    expect(document.querySelector(".roll-formula")).toHaveTextContent(
      /1d4.*1d4/,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/2nd-level slot/);
  });

  it("casts without a slot when asked to", async () => {
    const harness = renderWithCharacter(<BoardHarness />, {
      character: withHealingWord(characterWithSpells()),
      editMode: false,
    });
    await castFromBoard("Healing Word");
    await press(/^No slot/);
    await press("Roll Healing");
    expect(availableSpellSlots(harness.character, 1)).toBe(3);
    expect(availableSpellSlots(harness.character, 2)).toBe(1);
  });

  it("spends a warlock's pact slot", async () => {
    const character = withHealingWord(characterWithSpells());
    character.spellSlots[1] = { totalOverride: 0, expended: 0 };
    character.spellSlots[2] = { totalOverride: 0, expended: 0 };
    character.pactSlots = { totalOverride: 2, levelOverride: 3, expended: 0 };
    const harness = renderWithCharacter(<BoardHarness />, {
      character,
      editMode: false,
    });
    await castFromBoard("Healing Word");
    await press(/^3rd.*pact/);
    await press("Roll Healing");
    expect(harness.character.pactSlots?.expended).toBe(1);
  });
});
