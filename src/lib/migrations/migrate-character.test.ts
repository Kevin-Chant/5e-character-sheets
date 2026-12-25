import { describe, expect, it } from "vitest";
import { defaultCharacter } from "src/lib/data/default-data";
import { randomUUID } from "src/lib/browser";
import { validateCharacterData } from "src/lib/fields";
import { CURRENT_SCHEMA_VERSION, migrateCharacter } from "./migrate-character";
import { hydrateCharacter } from "./hydrate-character";
import { reconcileCharacterContent } from "./reconcile-content";

describe("migrateCharacter", () => {
  it("upgrades a pre-versioning (v0) character to a schema-valid current one", () => {
    const { schemaVersion: _omit, ...v0 } = structuredClone(defaultCharacter);
    void _omit;

    const migrated = migrateCharacter(v0);

    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    const [valid, errors] = validateCharacterData(migrated);
    expect(errors).toBeFalsy();
    expect(valid).toBe(true);
  });

  it("backfills missing required fields on a truncated but character-shaped save", () => {
    const truncated = {
      uuid: "11111111-1111-1111-1111-111111111111",
      name: "Truncated Tim",
      stats: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    };

    const [valid] = validateCharacterData(migrateCharacter(truncated));
    expect(valid).toBe(true);
  });

  it("is a no-op for a character already at the current version", () => {
    const current = structuredClone(defaultCharacter);
    expect(migrateCharacter(current)).toEqual(current);
  });

  it("v3 parses a legacy race string into a structured race object", () => {
    const {
      speeds: _s,
      senses: _n,
      ...base
    } = structuredClone(defaultCharacter);
    void _s;
    void _n;
    const legacy = {
      ...base,
      schemaVersion: 2,
      race: "Elf (High Elf)",
      speed: 35,
    };
    const migrated = migrateCharacter(legacy);
    expect(migrated.race).toEqual({
      name: "Elf",
      subrace: "High Elf",
      size: "Medium",
    });
    expect(migrated.speeds).toEqual({ walk: 35 });
    expect(migrated.speed).toBeUndefined();
    expect(migrated.senses).toEqual({});
    const [valid] = validateCharacterData(migrated);
    expect(valid).toBe(true);
  });

  it("v4 remaps word-keyed spell buckets to numeric levels", () => {
    const legacy = {
      ...structuredClone(defaultCharacter),
      schemaVersion: 3,
      spells: { cantrips: [{ marker: "c" }], First: [{ marker: "1" }] },
      spellSlots: { First: { expended: 1 }, Third: { expended: 0 } },
    };
    const migrated = migrateCharacter(legacy);
    expect(migrated.spells[0]).toEqual([{ marker: "c" }]);
    expect(migrated.spells[1]).toEqual([{ marker: "1" }]);
    expect(migrated.spells.cantrips).toBeUndefined();
    expect(migrated.spellSlots[1]).toEqual({ expended: 1 });
    expect(migrated.spellSlots[3]).toEqual({ expended: 0 });
  });

  it("v5 gives classes ids and rewrites name-based references to them", () => {
    const legacy = {
      ...structuredClone(defaultCharacter),
      schemaVersion: 4,
      class: [{ name: "Wizard", level: 5 }],
      spellcastingClasses: [{ class: "Wizard", abilityOverride: "int" }],
      spells: {
        0: [
          {
            spellcastingClass: "Wizard",
            info: { title: "Fire Bolt", titleFormulas: [] },
          },
        ],
      },
      limitedUseAbilities: [
        {
          info: { title: "Arcane Recovery", titleFormulas: [] },
          maxUses: "Wizard",
          recharge: "Long Rest",
          expended: 0,
        },
      ],
    };
    const migrated = migrateCharacter(legacy);
    const wizardId = migrated.class[0].id;
    expect(typeof wizardId).toBe("string");
    expect(migrated.spellcastingClasses[0]).toEqual({
      classId: wizardId,
      abilityOverride: "int",
    });
    expect(migrated.spells[0][0].spellcastingClass).toBe(wizardId);
    expect(migrated.limitedUseAbilities[0].maxUses).toEqual({
      classLevel: wizardId,
    });
    const [valid] = validateCharacterData(migrated);
    expect(valid).toBe(true);
  });

  it("v6 gives attacks ids and seeds an empty ammunition list", () => {
    const { ammunition: _drop, ...rest } = structuredClone(defaultCharacter);
    const legacy = {
      ...rest,
      schemaVersion: 5,
      attacks: [
        { name: "Longbow", bonus: 0, formula: {} },
        { name: "Shortsword", bonus: 0, formula: {} },
      ],
    };
    const migrated = migrateCharacter(legacy);
    expect(migrated.ammunition).toEqual([]);
    expect(typeof migrated.attacks[0].id).toBe("string");
    expect(typeof migrated.attacks[1].id).toBe("string");
    expect(migrated.attacks[0].id).not.toBe(migrated.attacks[1].id);
    const [valid] = validateCharacterData(migrated);
    expect(valid).toBe(true);
  });

  it("v7 seeds empty damage modifiers", () => {
    const { damageModifiers: _drop, ...rest } =
      structuredClone(defaultCharacter);
    const legacy = { ...rest, schemaVersion: 6 };
    const migrated = migrateCharacter(legacy);
    expect(migrated.damageModifiers).toEqual({
      resistances: [],
      immunities: [],
      vulnerabilities: [],
    });
    const [valid] = validateCharacterData(migrated);
    expect(valid).toBe(true);
  });

  it("v8 seeds an empty skillBonuses map", () => {
    const base = structuredClone(defaultCharacter);
    const { skillBonuses: _drop, ...proficiencies } = base.proficiencies;
    const legacy = { ...base, schemaVersion: 7, proficiencies };
    const migrated = migrateCharacter(legacy);
    expect(migrated.proficiencies.skillBonuses).toEqual({});
    const [valid] = validateCharacterData(migrated);
    expect(valid).toBe(true);
  });

  it("v9 wraps free-text equipment into structured items", () => {
    const legacy = {
      ...structuredClone(defaultCharacter),
      schemaVersion: 8,
      equipment: [
        { title: "Rope", titleFormulas: [] },
        { title: "Torch", titleFormulas: [], detail: "10", detailFormulas: [] },
      ],
    };
    const migrated = migrateCharacter(legacy);
    expect(migrated.equipment).toHaveLength(2);
    expect(migrated.equipment[0].text).toEqual({
      title: "Rope",
      titleFormulas: [],
    });
    expect(migrated.equipment[0]).toMatchObject({
      quantity: 1,
      equipped: false,
    });
    expect(typeof migrated.equipment[0].id).toBe("string");
    expect(migrated.equipment[1].text.detail).toBe("10");
    expect(migrated.equipment[0].id).not.toBe(migrated.equipment[1].id);
    expect(migrated.equipment[0].attunement).toBeUndefined();
    const [valid] = validateCharacterData(migrated);
    expect(valid).toBe(true);
  });
});

describe("v11 — backfilling weapon tags onto stored attacks", () => {
  const withAttacks = (attacks: unknown[]) => ({
    ...structuredClone(defaultCharacter),
    schemaVersion: 10,
    attacks,
  });

  it("tags an attack whose name matches a weapon preset", () => {
    const migrated = migrateCharacter(
      withAttacks([
        { id: randomUUID(), name: "Longbow", formula: {} },
        { id: randomUUID(), name: "Greatsword", formula: {} },
      ]),
    );
    expect(migrated.attacks[0].tags).toContain("ranged");
    expect(migrated.attacks[1].tags).toEqual(
      expect.arrayContaining(["melee", "heavy", "two-handed"]),
    );
  });

  it("understands the picker's (2H) versatile variant", () => {
    const migrated = migrateCharacter(
      withAttacks([{ id: randomUUID(), name: "Longsword (2H)", formula: {} }]),
    );
    expect(migrated.attacks[0].tags).toContain("two-handed");
  });

  it("leaves an unrecognised attack untagged rather than guessing", () => {
    const migrated = migrateCharacter(
      withAttacks([{ id: randomUUID(), name: "Sword of Bees", formula: {} }]),
    );
    expect(migrated.attacks[0].tags).toBeUndefined();
  });

  it("is idempotent — hand-set tags survive", () => {
    const migrated = migrateCharacter(
      withAttacks([
        { id: randomUUID(), name: "Longbow", formula: {}, tags: ["melee"] },
      ]),
    );
    expect(migrated.attacks[0].tags).toEqual(["melee"]);
  });
});

describe("v12 — inspiration becomes a boolean", () => {
  const atV11 = (inspiration: unknown) => ({
    ...structuredClone(defaultCharacter),
    schemaVersion: 11,
    inspiration,
  });

  it("reads any stored count above zero as holding inspiration", () => {
    expect(migrateCharacter(atV11(1)).inspiration).toBe(true);
    expect(migrateCharacter(atV11(3)).inspiration).toBe(true);
  });

  it("reads zero as not holding it", () => {
    expect(migrateCharacter(atV11(0)).inspiration).toBe(false);
  });

  it("treats a missing or unparseable value as not holding it", () => {
    expect(migrateCharacter(atV11(undefined)).inspiration).toBe(false);
    expect(migrateCharacter(atV11("yes")).inspiration).toBe(false);
  });
});

describe("hydrateCharacter", () => {
  it("accepts a fully current character without reporting a migration", () => {
    // Pre-reconciled: hydrate also backfills catalog-derived pools, which the
    // default template is missing some of.
    const current = structuredClone(defaultCharacter);
    reconcileCharacterContent(current);
    const result = hydrateCharacter(current);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.migrated).toBe(false);
  });

  it("reports migrated=true when an old character is upgraded", () => {
    const { schemaVersion: _omit, ...v0 } = structuredClone(defaultCharacter);
    void _omit;
    const result = hydrateCharacter(v0);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.migrated).toBe(true);
  });

  it.each([null, undefined, 42, "nonsense", {}, { uuid: 123 }])(
    "returns ok:false (never throws) on garbage input %o",
    (garbage) => {
      const result = hydrateCharacter(garbage);
      expect(result.ok).toBe(false);
    },
  );
});

describe("v13 — hit dice drop d20", () => {
  it("strips a d20 from both pools and leaves the real sizes alone", () => {
    const migrated = migrateCharacter({
      ...structuredClone(defaultCharacter),
      schemaVersion: 12,
      totalHitDice: { d10: 3, d20: 1 },
      expendedHitDice: { d10: 1, d20: 2 },
    });

    expect(migrated.totalHitDice).toEqual({ d10: 3 });
    expect(migrated.expendedHitDice).toEqual({ d10: 1 });
  });

  it("leaves a character with no override and no d20 untouched", () => {
    const migrated = migrateCharacter({
      ...structuredClone(defaultCharacter),
      schemaVersion: 12,
      totalHitDice: undefined,
      expendedHitDice: { d8: 2 },
    });

    expect(migrated.totalHitDice).toBeUndefined();
    expect(migrated.expendedHitDice).toEqual({ d8: 2 });
  });
});

describe("v14 — notes backfill", () => {
  it("gives a pre-notes save an empty list and keeps an existing one", () => {
    const absent = migrateCharacter({
      ...structuredClone(defaultCharacter),
      schemaVersion: 13,
      notes: undefined,
    });
    expect(absent.notes).toEqual([]);

    const kept = migrateCharacter({
      ...structuredClone(defaultCharacter),
      schemaVersion: 13,
      notes: [{ title: "Backstory", titleFormulas: [] }],
    });
    expect(kept.notes).toEqual([{ title: "Backstory", titleFormulas: [] }]);
  });
});

describe("v15 — derived Defense and level-effect backfill", () => {
  const v14 = (overrides: object) =>
    migrateCharacter({
      ...structuredClone(defaultCharacter),
      schemaVersion: 14,
      ...overrides,
    });
  const leaf = { equippedArmor: true };
  const add = (...operands: unknown[]) => ({ operation: "addition", operands });
  const defense = [{ title: "Defense", titleFormulas: [] }];

  it("unfolds exactly one Defense +1 from a derived AC formula", () => {
    const acOf = (acFormula: unknown, features: unknown = defense) =>
      v14({ acFormula, features }).acFormula;
    expect(acOf(add(leaf, 1))).toEqual(leaf);
    expect(acOf(add(leaf, 1, 1))).toEqual(add(leaf, 1));
    expect(acOf(add(add(leaf, 1), 2))).toEqual(add(leaf, 2));
    expect(acOf(leaf)).toEqual(leaf);
    // Hand-written totals and sheets without the style are left alone.
    expect(acOf(add(18, 1))).toEqual(add(18, 1));
    expect(acOf(add(leaf, 1), [])).toEqual(add(leaf, 1));
  });

  it("applies effects for levels already passed, but not later ones", () => {
    const wizard = (level: number) =>
      v14({
        class: [{ id: "w", name: "Wizard", level, subclass: "Necromancy" }],
        damageModifiers: {
          resistances: [],
          immunities: [],
          vulnerabilities: [],
        },
      }).damageModifiers.resistances;
    expect(wizard(9)).toEqual([]);
    expect(wizard(10)).toEqual(["Necrotic"]);
  });

  it("doesn't double an initiative bonus already on the sheet", () => {
    const initiativeFormula = add("dex", "int");
    const migrated = v14({
      class: [{ id: "w", name: "Wizard", level: 2, subclass: "War Magic" }],
      initiativeFormula,
    });
    expect(migrated.initiativeFormula).toEqual(initiativeFormula);
  });

  it("runs once, so a grant removed by hand stays removed", () => {
    const rogue = {
      ...structuredClone(defaultCharacter),
      class: [{ id: "r", name: "Rogue", level: 15 }],
    };
    rogue.proficiencies.savingThrows = {};
    expect(migrateCharacter(rogue).proficiencies.savingThrows).toEqual({});
  });
});
