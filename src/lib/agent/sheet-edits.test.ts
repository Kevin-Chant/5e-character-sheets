import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { parseEdits } from "src/lib/agent/cli";
import {
  describeChanges,
  notLanded,
  planEdits,
  readableSheet,
} from "src/lib/agent/sheet-edits";
import { schemaErrors, unknownKeys } from "src/lib/agent/sheet-schema";
import { migrateCharacter } from "src/lib/migrations/migrate-character";
import { Character } from "src/lib/types";

const load = (name: string): Character =>
  JSON.parse(
    JSON.stringify(
      migrateCharacter(
        JSON.parse(readFileSync(`src/lib/fixtures/${name}.json`, "utf8")),
      ),
    ),
  );
const fighter = load("martial-fighter");
const fill = { fillExpected: true };

describe("schema passes", () => {
  it.each([
    "empty-level-1",
    "full-caster-wizard",
    "long-spellbook-wizard",
    "martial-fighter",
    "multiclass",
  ])("finds nothing wrong with %s", (name) => {
    expect(schemaErrors(load(name))).toEqual([]);
    expect(unknownKeys(load(name))).toEqual([]);
  });

  it("names an unknown key without blaming its union siblings", () => {
    const sheet = structuredClone(fighter) as any;
    sheet.features[0].colour = "red";
    sheet.equipment[0].weigth = 3;
    expect(unknownKeys(sheet).sort()).toEqual([
      "equipment.0.weigth",
      "features.0.colour",
    ]);
  });

  it("accepts every rider shape and still spots a stray key in one", () => {
    const sheet = structuredClone(fighter) as any;
    const rider = { rider: "minimumDie", value: 10 };
    sheet.limitedUseAbilities = [
      {
        info: { title: "Homebrew", titleFormulas: [] },
        maxUses: 1,
        recharge: "Dawn",
        expended: 0,
        mechanics: { riders: [{ appliesTo: ["check"], rider }] },
      },
    ];
    expect(schemaErrors(sheet)).toEqual([]);
    expect(unknownKeys(sheet)).toEqual([]);
    sheet.limitedUseAbilities[0].mechanics.riders[0].rider.valeu = 1;
    expect(unknownKeys(sheet)).toEqual([
      "limitedUseAbilities.0.mechanics.riders.0.rider.valeu",
    ]);
  });
});

describe("planEdits", () => {
  it("refuses to replace a value without the one it replaces", () => {
    const edit = { path: "currHp", value: 3 };
    expect(planEdits(fighter, [edit]).errors[0]).toMatch(/already holds/);
    expect(planEdits(fighter, [{ ...edit, expect: -99 }]).errors[0]).toMatch(
      /expected -99/,
    );
    const plan = planEdits(fighter, [{ ...edit, expect: fighter.currHp }]);
    expect(plan.errors).toEqual([]);
    expect(plan.after.currHp).toBe(3);
  });

  it("produces a plan that can be sent as written", () => {
    const { edits } = planEdits(fighter, [{ path: "currHp", value: 3 }], fill);
    expect(planEdits(fighter, edits).errors).toEqual([]);
  });

  it.each([
    ["uuid", "x"],
    ["schemaVersion", 1],
    ["playSessions", []],
    ["attacks.99.name", "x"],
    ["attacks.99", {}],
    ["attacks.first", {}],
    ["attunementSlots.operands", []],
    ["stats.__proto__", {}],
  ])("refuses the path %s", (path, value) => {
    const plan = planEdits(fighter, [{ path, value }], fill);
    expect(plan.errors).not.toEqual([]);
    expect(plan.actions).toEqual([]);
  });

  it("refuses a value of the wrong type, confirmed or not", () => {
    const plan = planEdits(fighter, [{ path: "currHp", value: "lots" }], {
      ...fill,
      allowUnknown: ["currHp"],
    });
    expect(plan.errors).toEqual(["currHp must be number"]);
  });

  it("holds an unknown key until that exact path is confirmed", () => {
    const edits = [{ path: "equipment.0.weigth", value: 3 }];
    const plan = (allowUnknown: string[]) =>
      planEdits(fighter, edits, { allowUnknown }).unknown;
    expect(plan([])).toEqual(["equipment.0.weigth"]);
    expect(plan(["equipment.0.other"])).toEqual(["equipment.0.weigth"]);
    expect(plan(["equipment.0.weigth"])).toEqual([]);
  });

  it("doesn't hold an edit to blame for a key already on the sheet", () => {
    const sheet = structuredClone(fighter) as any;
    sheet.homebrew = true;
    expect(
      planEdits(sheet, [{ path: "currHp", value: 3 }], fill).unknown,
    ).toEqual([]);
  });

  it("undoes a mixed batch exactly", () => {
    const { attacks } = fighter;
    const added = { ...attacks[0], id: "33333333-3333-4333-8333-333333333333" };
    const plan = planEdits(
      fighter,
      [
        { path: "currHp", value: 3 },
        { path: "currHp", value: 4 },
        { path: "pbOverride", value: 5 },
        { path: `attacks.${attacks.length}`, value: added },
        { path: `attacks.${attacks.length}.name`, value: "Backup" },
        { path: "attacks.0.name", value: "Renamed" },
      ],
      fill,
    );
    expect(plan.errors).toEqual([]);
    const undone = planEdits(plan.after, plan.undo);
    expect(undone.errors).toEqual([]);
    expect(undone.after).toEqual(fighter);
    const redone = planEdits(undone.after, undone.undo);
    expect(redone.errors).toEqual([]);
    expect(redone.after).toEqual(plan.after);
  });
});

describe("reporting", () => {
  it("lists only the leaves that changed", () => {
    const plan = planEdits(
      fighter,
      [{ path: "stats", value: { ...fighter.stats, str: 20 } }],
      fill,
    );
    expect(describeChanges(plan.before, plan.after)).toEqual([
      `stats.str: ${fighter.stats.str} → 20`,
    ]);
    expect(notLanded(plan.after, plan)).toEqual([]);
    expect(notLanded(plan.before, plan)).toEqual(["stats"]);
  });

  it("leaves session codes out of a read", () => {
    const sheet = { ...fighter, playSessions: [] };
    expect(readableSheet(sheet)).not.toHaveProperty("playSessions");
  });

  it("rejects malformed edits files", () => {
    expect(() => parseEdits([{ path: "currHp" }])).toThrow();
    expect(() => parseEdits([{ path: "exp", value: 1, exepct: 2 }])).toThrow();
    expect(() => parseEdits([])).toThrow();
    expect(parseEdits([{ path: "exp", unset: true }])).toHaveLength(1);
  });
});

// Vitest resolves imports differently from the plain-Node launcher, so a CJS
// import that works in every other test can still break the script.
it("loads through scripts/sheet.mjs", () => {
  const help = execFileSync("node", ["scripts/sheet.mjs", "--help"]);
  expect(help.toString()).toContain("sheet read");
}, 20_000);
