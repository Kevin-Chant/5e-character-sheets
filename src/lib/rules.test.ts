import { describe, expect, it } from "vitest";
import {
  OfficialClass,
  Operation,
  StandardDie,
  StatKey,
} from "./data/data-definitions";
import { defaultCharacter } from "./data/default-data";
import {
  availableSpellSlots,
  carryingCapacityLb,
  carryingStrength,
  effectiveSpeeds,
  getPassivePerceptionFormula,
  expendedSpellSlots,
  countAttunedItems,
  describeDeathSave,
  equippedArmorAC,
  formatWeight,
  getHpFormula,
  isPreparedCaster,
  maxSpellLevelForClass,
  officialSpellcastingClasses,
  remainingHitDice,
  resolveDeathSave,
  saveDcFormula,
  totalEquipmentWeightLb,
  totalSpellSlots,
  weightInUnit,
  weightToLb,
  getSpellcastingAbility,
  preparedSpellCount,
  preparedSpellsFor,
  itemAbilityActive,
} from "./rules";
import { AttackTag, Character, EquipmentItem } from "./types";
import { UUID } from "crypto";
import {
  calculateCustomFormula,
  describeSaveEffect,
  formatSaveEffect,
} from "./formula";
import { randomUUID } from "src/lib/browser";

const wizard = (level: number): Character => {
  const c = structuredClone(defaultCharacter);
  const id = randomUUID();
  c.class = [{ id, name: OfficialClass.Wizard, level }];
  c.spellcastingClasses = [{ classId: id }];
  return c;
};

describe("saveDcFormula", () => {
  it("builds 8 + PB + ability, and resolves to the 5e DC", () => {
    const c = wizard(5); // PB +3
    c.stats.wis = 16; // +3
    const formula = saveDcFormula(StatKey.wis);
    expect(formula).toEqual({
      operation: Operation.addition,
      operands: [8, "proficiencyBonus", StatKey.wis],
    });
    expect(calculateCustomFormula(formula, c)).toBe(14);
  });

  it("takes the best of several abilities when the rule lets you choose", () => {
    const c = wizard(5); // PB +3
    c.stats.str = 12; // +1
    c.stats.dex = 18; // +4
    // A Battle Master's maneuver DC is "STR or DEX", so the higher one wins.
    expect(
      calculateCustomFormula(saveDcFormula([StatKey.str, StatKey.dex]), c),
    ).toBe(15);
  });

  it("re-derives on a level-up instead of going stale", () => {
    const c = wizard(4); // PB +2
    c.stats.wis = 16; // +3
    const formula = saveDcFormula(StatKey.wis);
    expect(calculateCustomFormula(formula, c)).toBe(13);
    c.class[0].level = 5; // PB +3
    expect(calculateCustomFormula(formula, c)).toBe(14);
  });
});

describe("formatSaveEffect / describeSaveEffect", () => {
  const character = () => {
    const c = wizard(5); // PB +3
    c.stats.con = 16; // +3
    return c;
  };

  it("renders the DC with its ability, or bare when the ability varies", () => {
    const c = character();
    const dc = saveDcFormula(StatKey.con);
    expect(formatSaveEffect({ dc, stat: StatKey.dex }, c)).toBe("DC 14 DEX");
    expect(formatSaveEffect({ dc }, c)).toBe("DC 14");
  });

  it("describes what a success does, and any advisory note", () => {
    const c = character();
    const dc = saveDcFormula(StatKey.con);
    expect(
      describeSaveEffect({ dc, stat: StatKey.dex, onSuccess: "half" }, c),
    ).toBe("DC 14 DEX saving throw — half damage on a success");
    expect(describeSaveEffect({ dc, onSuccess: "none" }, c)).toBe(
      "DC 14 saving throw — no damage on a success",
    );
    // A save with no damage to scale is all note.
    expect(describeSaveEffect({ dc, note: "Stunned on a failure." }, c)).toBe(
      "DC 14 saving throw — Stunned on a failure.",
    );
  });
});

describe("isPreparedCaster", () => {
  it("is true for prepared casters", () => {
    expect(isPreparedCaster(OfficialClass.Cleric)).toBe(true);
    expect(isPreparedCaster(OfficialClass.Wizard)).toBe(true);
    expect(isPreparedCaster(OfficialClass.Paladin)).toBe(true);
  });

  it("is false for known casters and custom classes", () => {
    expect(isPreparedCaster(OfficialClass.Sorcerer)).toBe(false);
    expect(isPreparedCaster(OfficialClass.Bard)).toBe(false);
    expect(isPreparedCaster(OfficialClass.Warlock)).toBe(false);
    expect(isPreparedCaster("Homebrew Mage")).toBe(false);
  });
});

describe("getHpFormula", () => {
  it("falls back to 0 for a classless (blank) character", () => {
    const c = structuredClone(defaultCharacter);
    c.class = [];
    expect(getHpFormula(c)).toBe(0);
  });

  // Per-level HP features: the formula is rebuilt from scratch on every
  // level-up, so these have to be derived rather than stored as a flat term.
  const sorcerer = (level: number, features: string[]): Character => {
    const c = structuredClone(defaultCharacter);
    c.class = [
      {
        id: randomUUID(),
        name: OfficialClass.Sorcerer,
        subclass: "Draconic Bloodline",
        level,
      },
    ];
    c.stats.con = 10;
    c.features = features.map((title) => ({ title, titleFormulas: [] }));
    c.spells = {};
    c.spellcastingClasses = [];
    return c;
  };

  const maxHpOf = (c: Character) => calculateCustomFormula(getHpFormula(c), c);

  it("adds a hit point per sorcerer level for Draconic Resilience", () => {
    const bare = sorcerer(5, []);
    const c = sorcerer(5, ["Draconic Resilience"]);
    expect(maxHpOf(c)).toBe(maxHpOf(bare) + 5);
  });

  it("keeps scaling as the class levels, not as a frozen number", () => {
    const at = (level: number) =>
      maxHpOf(sorcerer(level, ["Draconic Resilience"]));
    // A d6 hit die averages 4 rounded up, plus the feature's own 1.
    expect(at(6) - at(5)).toBe(4 + 1);
  });

  it("gives Tough twice the levels, and stacks with a racial per-level bonus", () => {
    const bare = sorcerer(4, []);
    const c = sorcerer(4, ["Tough", "Dwarven Toughness"]);
    expect(maxHpOf(c)).toBe(maxHpOf(bare) + 4 * 2 + 4);
  });
});

describe("officialSpellcastingClasses", () => {
  it("keeps only official spellcasting classes", () => {
    const c = wizard(9);
    // The second entry references no class on the sheet, so it's filtered out.
    c.spellcastingClasses = [
      { classId: c.class[0].id },
      { classId: randomUUID() },
    ];
    expect(officialSpellcastingClasses(c)).toEqual([OfficialClass.Wizard]);
  });
});

describe("remainingHitDice", () => {
  it("is total (from the override) minus expended, floored at 0", () => {
    const c = structuredClone(defaultCharacter);
    c.totalHitDice = { d10: 3 };
    c.expendedHitDice = { d10: 1 };
    expect(remainingHitDice(c, StandardDie.d10)).toBe(2);
    c.expendedHitDice = { d10: 5 };
    expect(remainingHitDice(c, StandardDie.d10)).toBe(0);
    expect(remainingHitDice(c, StandardDie.d6)).toBe(0);
  });

  it("derives totals from class levels when no override is set", () => {
    const c = wizard(4); // 4 × d6
    c.totalHitDice = undefined;
    c.expendedHitDice = { d6: 1 };
    expect(remainingHitDice(c, StandardDie.d6)).toBe(3);
  });
});

describe("maxSpellLevelForClass", () => {
  const k = (name: OfficialClass, level: number, subclass?: string) => ({
    id: randomUUID(),
    name,
    level,
    subclass,
  });

  it("full casters follow their own single-class table", () => {
    expect(maxSpellLevelForClass(k(OfficialClass.Wizard, 1))).toBe(1);
    expect(maxSpellLevelForClass(k(OfficialClass.Wizard, 3))).toBe(2);
    expect(maxSpellLevelForClass(k(OfficialClass.Wizard, 17))).toBe(9);
  });

  it("half-casters round up (a single-classed paladin 9 casts 3rd)", () => {
    expect(maxSpellLevelForClass(k(OfficialClass.Paladin, 1))).toBe(0);
    expect(maxSpellLevelForClass(k(OfficialClass.Paladin, 2))).toBe(1);
    expect(maxSpellLevelForClass(k(OfficialClass.Paladin, 4))).toBe(1);
    expect(maxSpellLevelForClass(k(OfficialClass.Paladin, 5))).toBe(2);
    expect(maxSpellLevelForClass(k(OfficialClass.Paladin, 9))).toBe(3);
  });

  it("warlocks gate on their own pact-slot level", () => {
    expect(maxSpellLevelForClass(k(OfficialClass.Warlock, 1))).toBe(1);
    expect(maxSpellLevelForClass(k(OfficialClass.Warlock, 3))).toBe(2);
    expect(maxSpellLevelForClass(k(OfficialClass.Warlock, 11))).toBe(5);
  });

  it("non-casters and subclass casters", () => {
    expect(maxSpellLevelForClass(k(OfficialClass.Fighter, 10))).toBe(0);
    expect(
      maxSpellLevelForClass(k(OfficialClass.Fighter, 3, "Eldritch Knight")),
    ).toBe(1);
    expect(
      maxSpellLevelForClass(k(OfficialClass.Rogue, 3, "Arcane Trickster")),
    ).toBe(1);
    expect(maxSpellLevelForClass(k(OfficialClass.Barbarian, 20))).toBe(0);
  });
});

describe("availableSpellSlots", () => {
  it("is total minus expended, floored at 0", () => {
    const c = wizard(9);
    // A 9th-level wizard has three 3rd-level slots and no 6th-level slots.
    c.spellSlots[3].expended = 1;
    expect(availableSpellSlots(c, 3)).toBe(2);
    expect(availableSpellSlots(c, 6)).toBe(0);
  });

  it("respects a totalOverride", () => {
    const c = wizard(1);
    c.spellSlots[3].totalOverride = 5;
    c.spellSlots[3].expended = 2;
    expect(availableSpellSlots(c, 3)).toBe(3);
  });
});

describe("totalSpellSlots — single-class uses the class's own table (rounds up)", () => {
  const single = (
    name: OfficialClass,
    level: number,
    subclass?: string,
  ): Character => {
    const c = structuredClone(defaultCharacter);
    const id = randomUUID();
    c.class = [{ id, name, level, subclass }];
    c.spellcastingClasses = [{ classId: id }];
    return c;
  };

  it("single-classed paladin 5 has 4/2, not 3/0", () => {
    const p = single(OfficialClass.Paladin, 5);
    expect(totalSpellSlots(p, 1)).toBe(4);
    expect(totalSpellSlots(p, 2)).toBe(2);
  });

  it("single-classed ranger 3 has a first-level slot (ceil(3/2)=2)", () => {
    const r = single(OfficialClass.Ranger, 3);
    expect(totalSpellSlots(r, 1)).toBe(3);
  });

  it("Eldritch Knight 4 gets caster-level-2 slots (ceil(4/3)=2)", () => {
    const ek = single(OfficialClass.Fighter, 4, "Eldritch Knight");
    expect(totalSpellSlots(ek, 1)).toBe(3);
  });

  it("Arcane Trickster 20 has a 4th-level slot (ceil(20/3)=7)", () => {
    const at = single(OfficialClass.Rogue, 20, "Arcane Trickster");
    expect(totalSpellSlots(at, 4)).toBe(1);
  });

  it("multiclassing still rounds contributions down (paladin 5 + ranger 5 = caster 4)", () => {
    const c = structuredClone(defaultCharacter);
    const p = randomUUID();
    const r = randomUUID();
    c.class = [
      { id: p, name: OfficialClass.Paladin, level: 5 },
      { id: r, name: OfficialClass.Ranger, level: 5 },
    ];
    c.spellcastingClasses = [{ classId: p }, { classId: r }];
    // floor(5/2) + floor(5/2) = 4 → 4/3 slots, no 3rd-level slot.
    expect(totalSpellSlots(c, 1)).toBe(4);
    expect(totalSpellSlots(c, 2)).toBe(3);
    expect(totalSpellSlots(c, 3)).toBe(0);
  });
});

const item = (partial: Partial<EquipmentItem>): EquipmentItem => ({
  id: randomUUID(),
  text: { title: "Item", titleFormulas: [] },
  quantity: 1,
  equipped: false,
  ...partial,
});

describe("itemAbilityActive", () => {
  const ability = () => ({
    id: randomUUID(),
    info: { title: "Blast", titleFormulas: [] },
    maxUses: 3,
    recharge: "Dawn",
    expended: 0,
  });

  it("is never active without an ability to grant", () => {
    expect(itemAbilityActive(item({ equipped: true }))).toBe(false);
  });

  it("gates on equipped for equippable items", () => {
    expect(
      itemAbilityActive(
        item({ ability: ability(), equippable: true, equipped: false }),
      ),
    ).toBe(false);
    expect(
      itemAbilityActive(
        item({ ability: ability(), equippable: true, equipped: true }),
      ),
    ).toBe(true);
  });

  it("gates on attunement when the item requires it", () => {
    const worn = {
      ability: ability(),
      equippable: true,
      equipped: true,
    };
    expect(
      itemAbilityActive(item({ ...worn, attunement: { attuned: false } })),
    ).toBe(false);
    expect(
      itemAbilityActive(item({ ...worn, attunement: { attuned: true } })),
    ).toBe(true);
  });

  it("treats a plain carried item's ability as always active", () => {
    expect(itemAbilityActive(item({ ability: ability() }))).toBe(true);
  });
});

describe("countAttunedItems", () => {
  it("counts only items currently attuned", () => {
    expect(
      countAttunedItems([
        item({ attunement: { attuned: true } }),
        item({ attunement: { attuned: false } }),
        item({ attunement: { attuned: true } }),
        item({}),
      ]),
    ).toBe(2);
  });
});

describe("totalEquipmentWeightLb", () => {
  it("sums per-unit weight times quantity, ignoring weightless items", () => {
    expect(
      totalEquipmentWeightLb([
        item({ weight: 3, quantity: 2 }), // 6
        item({ weight: 10 }), // 10 (quantity defaults to 1)
        item({ quantity: 5 }), // no weight → 0
      ]),
    ).toBe(16);
  });
});

describe("carrying capacity", () => {
  it("is Strength score times 15 pounds", () => {
    expect(carryingCapacityLb(15)).toBe(225);
  });
});

describe("equippedArmorAC", () => {
  // DEX 20 → +5 modifier, so full-vs-capped-vs-none is clearly distinguishable.
  const withGear = (...equipment: EquipmentItem[]): Character => {
    const c = structuredClone(defaultCharacter);
    c.stats.dex = 20;
    c.features = [];
    c.equipment = equipment;
    return c;
  };
  const armorItem = (
    armor: EquipmentItem["armor"],
    equipped = true,
  ): EquipmentItem => item({ armor, equipped });
  const shieldItem = (bonus = 2, equipped = true): EquipmentItem =>
    item({ shield: { bonus }, equipped });

  it("falls back to 10 + DEX when no armor is equipped", () => {
    expect(equippedArmorAC(withGear())).toBe(15);
  });

  it("uses full DEX for light armor", () => {
    expect(
      equippedArmorAC(
        withGear(armorItem({ base: 12, category: "light", dex: "full" })),
      ),
    ).toBe(17); // 12 + 5
  });

  it("caps DEX for medium armor", () => {
    expect(
      equippedArmorAC(
        withGear(
          armorItem({ base: 14, category: "medium", dex: "capped", dexCap: 2 }),
        ),
      ),
    ).toBe(16); // 14 + min(5, 2)
  });

  it("raises a standard medium cap to 3 with Medium Armor Master", () => {
    const c = withGear(
      armorItem({ base: 14, category: "medium", dex: "capped", dexCap: 2 }),
    );
    c.features.push({ title: "Medium Armor Master", titleFormulas: [] });
    expect(equippedArmorAC(c)).toBe(17); // 14 + min(5, 3)
  });

  it("leaves a homebrew cap alone even with the feat", () => {
    const c = withGear(
      armorItem({ base: 15, category: "medium", dex: "capped", dexCap: 1 }),
    );
    c.features.push({ title: "Medium Armor Master", titleFormulas: [] });
    expect(equippedArmorAC(c)).toBe(16); // 15 + min(5, 1)
  });

  it("ignores DEX for heavy armor and adds equipped shields", () => {
    expect(
      equippedArmorAC(
        withGear(
          armorItem({ base: 16, category: "heavy", dex: "none" }),
          shieldItem(2),
        ),
      ),
    ).toBe(18); // 16 + 0 + 2
  });

  it("honours a special medium armor that grants full DEX", () => {
    expect(
      equippedArmorAC(
        withGear(armorItem({ base: 13, category: "medium", dex: "full" })),
      ),
    ).toBe(18); // 13 + 5
  });

  it("ignores unequipped armor but still counts equipped shields", () => {
    expect(
      equippedArmorAC(
        withGear(
          armorItem({ base: 18, category: "heavy", dex: "none" }, false),
          shieldItem(2),
        ),
      ),
    ).toBe(17); // unarmored 10 + 5, + shield 2
  });

  it("takes the best AC when multiple armors are somehow equipped", () => {
    expect(
      equippedArmorAC(
        withGear(
          armorItem({ base: 11, category: "light", dex: "full" }), // 16
          armorItem({ base: 16, category: "heavy", dex: "none" }), // 16
          armorItem({ base: 14, category: "medium", dex: "capped" }), // 16
        ),
      ),
    ).toBe(16);
  });
});

describe("equippedArmorAC from features", () => {
  // DEX +4, CON +2, WIS +3
  const withFeatures = (
    titles: string[],
    {
      race = "Human",
      classes = [OfficialClass.Fighter],
      equipment = [],
    }: {
      race?: string;
      classes?: OfficialClass[];
      equipment?: EquipmentItem[];
    } = {},
  ): Character => {
    const c = structuredClone(defaultCharacter);
    Object.assign(c.stats, { dex: 18, con: 14, wis: 16 });
    c.race = { ...c.race, name: race };
    c.class = classes.map((name) => ({ id: randomUUID(), name, level: 1 }));
    c.features = titles.map((title) => ({ title, titleFormulas: [] }));
    c.equipment = equipment;
    return c;
  };
  const shield = () => item({ shield: { bonus: 2 }, equipped: true });
  const leather = () =>
    item({
      armor: { base: 11, category: "light", dex: "full" },
      equipped: true,
    });
  const { Monk, Barbarian, Sorcerer } = OfficialClass;
  const defense = ["Unarmored Defense"];

  it.each([
    ["monk", defense, { classes: [Monk] }, 17],
    ["barbarian", defense, { classes: [Barbarian] }, 16],
    ["draconic", ["Draconic Resilience"], { classes: [Sorcerer] }, 17],
    ["Carapace", ["Carapace"], { race: "Simic Hybrid" }, 17],
    ["Lizardfolk", ["Natural Armor"], { race: "Lizardfolk" }, 17],
    ["Loxodon", ["Natural Armor"], { race: "Loxodon" }, 14],
    ["Tortle", ["Natural Armor"], { race: "Tortle" }, 17],
    ["Warforged", ["Integrated Protection"], { race: "Warforged" }, 15],
  ])("%s, unarmored", (_name, titles, options, ac) => {
    expect(equippedArmorAC(withFeatures(titles, options))).toBe(ac);
  });

  it("drops the monk's option, but not the barbarian's, with a shield", () => {
    const ac = (cls: OfficialClass) =>
      equippedArmorAC(
        withFeatures(defense, { classes: [cls], equipment: [shield()] }),
      );
    expect(ac(Monk)).toBe(16); // 10 + 4 + 2
    expect(ac(Barbarian)).toBe(18); // 10 + 4 + 2 + 2
  });

  it("ignores unarmored options while armor is worn", () => {
    expect(
      equippedArmorAC(
        withFeatures(defense, { classes: [Monk], equipment: [leather()] }),
      ),
    ).toBe(15);
  });

  it("keeps the Warforged bonus in armor", () => {
    expect(
      equippedArmorAC(
        withFeatures(["Integrated Protection"], { equipment: [leather()] }),
      ),
    ).toBe(16);
  });

  it("uses only the first class's Unarmored Defense", () => {
    const ac = (...classes: OfficialClass[]) =>
      equippedArmorAC(withFeatures([...defense, ...defense], { classes }));
    expect(ac(Barbarian, Monk)).toBe(16);
    expect(ac(Monk, Barbarian)).toBe(17);
  });

  it("takes the best option rather than stacking them", () => {
    expect(
      equippedArmorAC(
        withFeatures([...defense, "Natural Armor"], {
          race: "Tortle",
          classes: [Barbarian],
        }),
      ),
    ).toBe(17);
  });
});

describe("features conditional on worn gear", () => {
  const withFeatures = (
    titles: string[],
    equipment: EquipmentItem[] = [],
    klass?: { name: OfficialClass; level: number },
  ): Character => {
    const c = structuredClone(defaultCharacter);
    c.features = titles.map((title) => ({ title, titleFormulas: [] }));
    c.equipment = equipment;
    c.speeds = { walk: 30, climb: 20, fly: 40 };
    if (klass) c.class = [{ id: randomUUID(), ...klass }];
    return c;
  };
  const armor = (category: "light" | "heavy") =>
    item({ armor: { base: 12, category, dex: "none" }, equipped: true });
  const shield = () => item({ shield: { bonus: 2 }, equipped: true });
  const weapon = (tags: AttackTag[], quantity = 1) =>
    item({
      quantity,
      equipped: true,
      weapon: { attack: { id: randomUUID(), name: "w", formula: {}, tags } },
    });
  const bonusOf = (title: string, equipment: EquipmentItem[]) =>
    equippedArmorAC(withFeatures([title], equipment)) -
    equippedArmorAC(withFeatures([], equipment));

  it("Defense needs armor", () => {
    expect(bonusOf("Defense", [])).toBe(0);
    expect(bonusOf("Defense", [shield()])).toBe(0);
    expect(bonusOf("Defense", [armor("light")])).toBe(1);
  });

  it("Soul of the Forge needs heavy armor", () => {
    expect(bonusOf("Soul of the Forge", [armor("light")])).toBe(0);
    expect(bonusOf("Soul of the Forge", [armor("heavy")])).toBe(1);
  });

  it("Dual Wielder needs two melee weapons and no shield", () => {
    const sword = () => weapon(["melee"]);
    expect(bonusOf("Dual Wielder", [sword()])).toBe(0);
    expect(bonusOf("Dual Wielder", [sword(), sword()])).toBe(1);
    expect(bonusOf("Dual Wielder", [weapon(["melee"], 2)])).toBe(1);
    expect(bonusOf("Dual Wielder", [sword(), sword(), shield()])).toBe(0);
    expect(bonusOf("Dual Wielder", [sword(), weapon(["ranged"])])).toBe(0);
    expect(
      bonusOf("Dual Wielder", [sword(), weapon(["melee", "two-handed"])]),
    ).toBe(0);
  });

  it.each([
    [1, 30],
    [2, 40],
    [6, 45],
    [10, 50],
    [14, 55],
    [18, 60],
  ])("Unarmored Movement at monk %i walks %i ft.", (level, walk) => {
    const monk = { name: OfficialClass.Monk, level };
    const speeds = (gear: EquipmentItem[]) =>
      effectiveSpeeds(withFeatures(["Unarmored Movement"], gear, monk));
    expect(speeds([]).walk).toBe(walk);
    expect(speeds([]).fly).toBe(walk + 10);
    expect(speeds([shield()]).walk).toBe(30);
    expect(speeds([armor("light")]).walk).toBe(30);
  });

  it("Fast Movement only minds heavy armor", () => {
    const walk = (gear: EquipmentItem[]) =>
      effectiveSpeeds(withFeatures(["Fast Movement"], gear)).walk;
    expect(walk([armor("light"), shield()])).toBe(40);
    expect(walk([armor("heavy")])).toBe(30);
  });

  it("raises only the modes a feature names, and never adds one", () => {
    expect(effectiveSpeeds(withFeatures(["Aura of Alacrity"]))).toEqual({
      walk: 40,
      climb: 20,
      fly: 40,
    });
    expect(effectiveSpeeds(withFeatures(["Superior Mobility"]))).toEqual({
      walk: 40,
      climb: 30,
      fly: 40,
    });
  });

  it("doubles carrying strength for Powerful and Equine Build", () => {
    const str = defaultCharacter.stats.str;
    expect(carryingStrength(withFeatures([]))).toBe(str);
    expect(carryingStrength(withFeatures(["Powerful Build"]))).toBe(str * 2);
    expect(carryingStrength(withFeatures(["Equine Build"]))).toBe(str * 2);
  });

  it("adds Observant's 5 to passive Perception", () => {
    const passive = (titles: string[]) => {
      const c = withFeatures(titles);
      return calculateCustomFormula(getPassivePerceptionFormula(c), c);
    };
    expect(passive(["Observant"]) - passive([])).toBe(5);
  });
});

describe("weight unit conversion", () => {
  it("round-trips lb → display unit → lb", () => {
    expect(weightToLb(weightInUnit(100, "lb"), "lb")).toBeCloseTo(100);
    expect(weightToLb(weightInUnit(100, "kg"), "kg")).toBeCloseTo(100, 1);
  });

  it("formats in the chosen unit", () => {
    expect(formatWeight(10, "lb")).toBe("10 lb");
    expect(formatWeight(2.2046226218, "kg")).toBe("1 kg");
  });
});

describe("spell slot accounting", () => {
  it("clamps a stored expended count that exceeds the total", () => {
    const c = wizard(9);
    c.spellSlots[3].expended = 3;
    expect(availableSpellSlots(c, 3)).toBe(0);
    c.spellSlots[3].totalOverride = 1;
    expect(expendedSpellSlots(c, 3)).toBe(1);
    expect(availableSpellSlots(c, 3)).toBe(0);
  });

  it("recovers the stored value when the total goes back up", () => {
    const c = wizard(9);
    c.spellSlots[3].expended = 3;
    c.spellSlots[3].totalOverride = 1;
    expect(expendedSpellSlots(c, 3)).toBe(1);
    c.spellSlots[3].totalOverride = undefined;
    expect(expendedSpellSlots(c, 3)).toBe(3);
  });

  it("floors a negative stored value at 0", () => {
    const c = wizard(9);
    c.spellSlots[3].expended = -2;
    expect(expendedSpellSlots(c, 3)).toBe(0);
    expect(availableSpellSlots(c, 3)).toBe(totalSpellSlots(c, 3));
  });
});

describe("preparedSpellCount", () => {
  // A prepared caster of `level` with the given spellcasting stat.
  const caster = (name: OfficialClass, level: number, statValue: number) => {
    const char = structuredClone(defaultCharacter);
    const klass = { id: randomUUID(), name, level };
    char.class = [klass];
    char.spellcastingClasses = [{ classId: klass.id }];
    const stat = getSpellcastingAbility(name);
    char.stats = { ...char.stats, [stat]: statValue };
    return { char, klass };
  };

  it("is ability modifier + level for a full prepared caster", () => {
    const { char, klass } = caster(OfficialClass.Cleric, 5, 16); // WIS +3
    expect(preparedSpellCount(char, klass)).toBe(8);
  });

  it("halves the level for the two half-casters, rounding opposite ways", () => {
    // Paladin 5, CHA 16 (+3): 3 + floor(5/2) = 5.
    const pal = caster(OfficialClass.Paladin, 5, 16);
    expect(preparedSpellCount(pal.char, pal.klass)).toBe(5);
    // Artificer 5, INT 16 (+3): 3 + ceil(5/2) = 6.
    const art = caster(OfficialClass.Artificer, 5, 16);
    expect(preparedSpellCount(art.char, art.klass)).toBe(6);
  });

  it("never drops below 1, even with a penalty to the casting stat", () => {
    const { char, klass } = caster(OfficialClass.Wizard, 1, 6); // INT -2
    expect(preparedSpellCount(char, klass)).toBe(1);
  });

  it("returns null for a class with a fixed repertoire", () => {
    const { char, klass } = caster(OfficialClass.Bard, 5, 16);
    expect(preparedSpellCount(char, klass)).toBeNull();
  });

  it("counts only this class's ticked leveled spells", () => {
    const { char, klass } = caster(OfficialClass.Cleric, 5, 16);
    const other = randomUUID();
    const spell = (prepared: boolean, classId: UUID) => ({
      info: { title: "X", titleFormulas: [] },
      level: 1,
      spellcastingClass: classId,
      prepared,
    });
    char.spells = {
      // Cantrips are always available — never counted.
      0: [spell(true, klass.id)],
      1: [spell(true, klass.id), spell(false, klass.id), spell(true, other)],
      2: [spell(true, klass.id)],
    } as typeof char.spells;
    expect(preparedSpellsFor(char, klass.id)).toBe(2);
  });
});

describe("death saving throws", () => {
  const none = { successes: 0, failures: 0 };

  it("takes a success on 10 or better and a failure below it", () => {
    expect(resolveDeathSave(10, none).verdict).toBe("success");
    expect(resolveDeathSave(9, none).verdict).toBe("failure");
  });

  it("costs two failures on a natural 1", () => {
    expect(resolveDeathSave(1, none).failures).toBe(2);
  });

  it("kills on the third failure, however it was reached", () => {
    expect(resolveDeathSave(5, { successes: 0, failures: 2 }).verdict).toBe(
      "dead",
    );
    // A nat 1 from one failure is two more, so the third lands here too.
    expect(resolveDeathSave(1, { successes: 0, failures: 1 }).verdict).toBe(
      "dead",
    );
  });

  it("stabilises on the third success and wipes the track", () => {
    const result = resolveDeathSave(15, { successes: 2, failures: 1 });
    expect(result.verdict).toBe("stable");
    expect(result).toMatchObject({ successes: 0, failures: 0 });
  });

  it("brings you back up on a natural 20, whatever the track said", () => {
    const result = resolveDeathSave(20, { successes: 0, failures: 2 });
    expect(result.verdict).toBe("revived");
    expect(result.revivedAtHp).toBe(1);
    expect(result).toMatchObject({ successes: 0, failures: 0 });
  });

  it("never counts past three", () => {
    expect(resolveDeathSave(1, { successes: 0, failures: 2 }).failures).toBe(3);
  });

  it("says what happened in the words a table uses", () => {
    expect(describeDeathSave(resolveDeathSave(12, none))).toBe(
      "success (1 of 3)",
    );
    expect(describeDeathSave(resolveDeathSave(20, none))).toBe(
      "natural 20 — conscious at 1 HP",
    );
  });
});
