import {
  DamageType,
  DieOperation,
  OfficialClass,
  Operation,
  PB,
  RestType,
  StandardDie,
  StatKey,
} from "src/lib/data/data-definitions";
import {
  atWillAction,
  normalizeTitle,
  spendOneUse,
  spendRollRemind,
  spendsSharedPool,
  SUPERIORITY,
} from "src/lib/mechanics/catalog";
import {
  ActionCost,
  AppliedCondition,
  Effect,
  FeatureMechanics,
  RollKind,
} from "src/lib/mechanics/types";
import { SUBCLASS_ACTION_HOSTS } from "src/lib/builder/subclass-action-hosts";
import { saveDcFormula } from "src/lib/rules";
import { martialArtsDie } from "src/lib/builder/class-features";
import {
  Character,
  CustomFormula,
  EventRecharge,
  IClass,
  LimitedUseAbility,
  SaveEffect,
} from "src/lib/types";

// Limited-use pools each class's features carry (titles match the mechanics
// catalog so actions come with them). Pools are created when the class
// reaches the feature's level; size/recharge are re-derived on every
// level-up, so a hand-edited maximum on one is overwritten on the next
// level-up. Homebrew pools with other titles are untouched.
//
// Numbers are the 2014 SRD progressions; summaries are original paraphrases.

export interface ClassPoolDef {
  title: string;
  detail: string;
  level: number;
  recharge: (level: number) => RestType;
  maxUses: (klass: IClass) => CustomFormula;
  // For mechanics that scale with level (growing die/amount). Wins over the
  // static title-keyed catalog entry; re-derived every level-up like maxUses.
  mechanics?: (klass: IClass) => FeatureMechanics;
  // Save DC for features this pool fuels (monk Ki DC, Battle Master maneuver
  // DC). A formula so it tracks PB/ability changes; re-derived like maxUses.
  save?: SaveEffect;
  // Only granted if the character carries this feature title — for Tasha's
  // optional-feature pools that replace a 2014 feature at the same level.
  requiresFeature?: string;
  // Event recharge a later feature adds (Relentless at 15); return undefined
  // below that level. Re-derived like `maxUses`.
  eventRecharge?: (klass: IClass) => EventRecharge | undefined;
}

// The value from a step table at a given level: the last entry whose threshold
// the level has reached. Works for die sizes (Bardic Inspiration, Superiority)
// and plain counts (Breath Weapon's dice) alike.
const atLevel = <T>(level: number, steps: [number, T][]): T => {
  let value = steps[0][1];
  for (const [at, v] of steps) if (level >= at) value = v;
  return value;
};

const short = () => RestType.shortRest;
const long = () => RestType.longRest;

// Destroy Undead's CR ceiling by cleric level (5th: 1/2, then 1/2/3/4).
const DESTROY_UNDEAD_CR = (level: number): string =>
  atLevel(level, [
    [5, "1/2"],
    [8, "1"],
    [11, "2"],
    [14, "3"],
    [17, "4"],
  ]);

// A die-roll expression as a formula (`count`d`die`).
const dieRoll = (count: number, die: StandardDie): CustomFormula => [
  count,
  die,
  DieOperation.roll,
];

// PHB: d6 → d8 (5th) → d10 (10th) → d12 (15th). Exported so subclass spenders
// (Cutting Words, Combat Inspiration, …) roll the same size the pool grants.
export const bardicInspirationDie = (level: number): StandardDie =>
  atLevel(level, [
    [1, StandardDie.d6],
    [5, StandardDie.d8],
    [10, StandardDie.d10],
    [15, StandardDie.d12],
  ]);

// Shared builder for bard-subclass features that spend one Bardic Inspiration
// die.
const bardicSpender = (opts: {
  title: string;
  detail: string;
  level: number;
  cost: ActionCost;
  costNote?: string;
  note: string;
  // The condition this use puts on a chosen target (see `AbilityAction`).
  applies?: AppliedCondition;
}): ClassPoolDef => ({
  title: opts.title,
  detail: opts.detail,
  level: opts.level,
  recharge: long,
  maxUses: () => 0,
  mechanics: (k) =>
    spendsSharedPool({
      id: slugId(opts.title),
      name: opts.title,
      cost: opts.cost,
      ...(opts.costNote ? { costNote: opts.costNote } : {}),
      pool: "Bardic Inspiration",
      roll: {
        label: "Bardic Inspiration die",
        die: bardicInspirationDie(k.level),
      },
      note: opts.note,
      ...(opts.applies ? { applies: opts.applies } : {}),
    }),
});

const slugId = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const classLevel = (klass: IClass): CustomFormula => ({
  classLevel: klass.id,
});
const atLeastOne = (formula: CustomFormula): CustomFormula => ({
  operation: Operation.maximum,
  operands: [1, formula],
});

// Mystic Arcanum (warlock 11/13/15/17): a single free casting of one known
// spell of levels 6–9, each recovered on a long rest — distinct from Pact
// Magic slots, so each is its own one-use pool with a cast reminder.
function mysticArcanumPools(): ClassPoolDef[] {
  const ordinals: Record<number, string> = {
    6: "6th",
    7: "7th",
    8: "8th",
    9: "9th",
  };
  return [
    [6, 11],
    [7, 13],
    [8, 15],
    [9, 17],
  ].map(([spellLevel, classLevel]) => ({
    title: `Mystic Arcanum (${ordinals[spellLevel]} Level)`,
    detail: `Once per long rest, cast one ${ordinals[spellLevel]}-level warlock spell you've chosen as a Mystic Arcanum without expending a spell slot.`,
    level: classLevel,
    recharge: long,
    maxUses: () => 1,
    mechanics: () => ({
      actions: [
        {
          id: `mystic-arcanum-${spellLevel}`,
          name: "Cast",
          cost: "action",
          effects: [
            { effect: "spendUses", amount: { fixed: 1 } },
            {
              effect: "remind",
              note: `Cast your chosen ${ordinals[spellLevel]}-level Mystic Arcanum spell without a slot.`,
            },
          ],
        },
      ],
    }),
  }));
}

export const CLASS_POOLS: Partial<Record<OfficialClass, ClassPoolDef[]>> = {
  [OfficialClass.Barbarian]: [
    {
      title: "Rage",
      detail:
        "Enter a battle fury as a bonus action: bonus melee damage with STR weapons, resistance to bludgeoning/piercing/slashing, advantage on STR checks and saves.",
      level: 1,
      recharge: long,
      // PHB: 2 → 3 (3rd) → 4 (6th) → 5 (12th) → 6 (17th); unlimited at 20
      // isn't representable as a pool, so it stays 6.
      maxUses: (k) =>
        k.level >= 17
          ? 6
          : k.level >= 12
            ? 5
            : k.level >= 6
              ? 4
              : k.level >= 3
                ? 3
                : 2,
    },
  ],
  [OfficialClass.Bard]: [
    {
      title: "Bardic Inspiration",
      detail:
        "As a bonus action, give a creature other than you within 60 ft. an inspiration die to add to one d20 roll within 10 minutes.",
      level: 1,
      // Font of Inspiration (5th) moves the refresh to short rests.
      recharge: (level) =>
        level >= 5 ? RestType.shortRest : RestType.longRest,
      maxUses: () => atLeastOne(StatKey.cha),
      mechanics: (k) => ({
        actions: [
          spendRollRemind({
            id: "bardic-inspiration",
            name: "Inspire",
            cost: "bonusAction",
            roll: {
              label: "Bardic Inspiration die",
              die: bardicInspirationDie(k.level),
            },
            note: "Give one creature other than you within 60 ft. the die to add to one d20 roll in the next 10 minutes.",
            applies: { name: "Bardic Inspiration", rounds: 100 },
          }),
        ],
      }),
    },
    // At-will (no charges), so `maxUses: 0` renders it as an action-only host.
    {
      title: "Song of Rest",
      detail:
        "Allies who hear you perform during a short rest regain extra hit points.",
      level: 2,
      recharge: short,
      maxUses: () => 0,
      // PHB: d6 → d8 (9th) → d10 (13th) → d12 (17th).
      mechanics: (k) =>
        atWillAction({
          id: "song-of-rest",
          name: "Perform",
          cost: "special",
          costNote: "during a short rest",
          roll: {
            label: "Song of Rest die",
            die: atLevel(k.level, [
              [2, StandardDie.d6],
              [9, StandardDie.d8],
              [13, StandardDie.d10],
              [17, StandardDie.d12],
            ]),
          },
          note: "Each ally who hears the performance and spends at least one hit die to regain HP recovers this much extra.",
        }),
    },
  ],
  [OfficialClass.Cleric]: [
    {
      title: "Channel Divinity",
      detail:
        "Channel divine energy to fuel Turn Undead or your domain's option.",
      level: 2,
      recharge: short,
      maxUses: (k) => (k.level >= 18 ? 3 : k.level >= 6 ? 2 : 1),
      // Overrides the shared catalog entry (paladin still uses it): Turn
      // Undead is a base-class feature every cleric owns, not subclass-keyed.
      mechanics: (k) => ({
        actions: [
          {
            id: "turn-undead",
            name: "Turn Undead",
            cost: "action",
            applies: {
              name: "Turned",
              rounds: 10,
              note: "undead only, on a failed WIS save against your spell save DC; ends if it takes damage",
              multi: true,
            },
            effects: [
              spendOneUse,
              {
                effect: "remind",
                note:
                  "Each undead within 30 ft. that can see or hear you makes a WIS save against your spell save DC or is turned for 1 minute (flees, can't take reactions; ends if it takes damage)." +
                  (k.level >= 5
                    ? ` Destroy Undead: one that fails and has CR ${DESTROY_UNDEAD_CR(k.level)} or lower is destroyed outright.`
                    : ""),
              },
            ],
          },
          {
            id: "channel-divinity-option",
            name: "Use a domain option",
            cost: "action",
            effects: [
              spendOneUse,
              {
                effect: "remind",
                note: "Use one of your domain's Channel Divinity options.",
              },
            ],
          },
        ],
      }),
    },
    {
      title: "Divine Intervention",
      detail:
        "Implore your deity to intervene: succeed on a d100 roll at or under your cleric level (automatic at 20th).",
      level: 10,
      recharge: long,
      maxUses: () => 1,
    },
  ],
  [OfficialClass.Druid]: [
    {
      title: "Wild Shape",
      detail:
        "Transform into a beast you've seen; max CR and movement limits scale with druid level.",
      level: 2,
      recharge: short,
      maxUses: () => 2,
    },
  ],
  [OfficialClass.Fighter]: [
    {
      title: "Second Wind",
      detail: "As a bonus action, regain 1d10 + fighter level hit points.",
      level: 1,
      recharge: short,
      maxUses: () => 1,
    },
    {
      title: "Action Surge",
      detail: "Take one additional action on your turn.",
      level: 2,
      recharge: short,
      maxUses: (k) => (k.level >= 17 ? 2 : 1),
    },
    {
      title: "Indomitable",
      detail: "Reroll a failed saving throw; you must use the new roll.",
      level: 9,
      recharge: long,
      maxUses: (k) => (k.level >= 17 ? 3 : k.level >= 13 ? 2 : 1),
    },
  ],
  [OfficialClass.Monk]: [
    {
      title: "Ki",
      detail:
        "Points fueling Flurry of Blows, Patient Defense, Step of the Wind, and higher monk features.",
      level: 2,
      recharge: short,
      maxUses: classLevel,
      // Ki save DC = 8 + PB + WIS; individual ki features name their own save
      // (Stunning Strike is CON).
      save: {
        dc: saveDcFormula(StatKey.wis),
        note: "Ki save DC. Stunning Strike calls for a CON save.",
      },
    },
    // The reaction itself is free; spending 1 ki to throw the missile back is
    // a separate choice, so this is an at-will host, not a Ki spender.
    {
      title: "Deflect Missiles",
      detail:
        "As a reaction, reduce the damage of a ranged weapon attack that hits you.",
      level: 3,
      recharge: short,
      maxUses: () => 0,
      mechanics: (k) => ({
        actions: [
          {
            id: "deflect-missiles",
            name: "Deflect",
            cost: "reaction",
            effects: [
              {
                effect: "roll",
                label: "Damage reduction",
                amount: {
                  fixed: {
                    operation: Operation.addition,
                    operands: [
                      [1, StandardDie.d10, DieOperation.roll],
                      StatKey.dex,
                      k.level,
                    ],
                  },
                },
              },
              {
                effect: "remind",
                note: "Reduce the damage by this much. If it drops to 0 you can catch the missile, and may spend 1 ki to throw it back as a ranged attack (20/60) with a monk weapon's damage die.",
              },
            ],
          },
        ],
      }),
    },
  ],
  [OfficialClass.Paladin]: [
    {
      title: "Divine Sense",
      detail:
        "As an action, sense celestials, fiends, and undead within 60 ft. until the end of your next turn.",
      level: 1,
      recharge: long,
      maxUses: () => ({
        operation: Operation.maximum,
        operands: [
          1,
          { operation: Operation.addition, operands: [1, StatKey.cha] },
        ],
      }),
    },
    {
      title: "Lay on Hands",
      detail:
        "A pool of healing points: as an action, restore hit points from the pool (or spend 5 to cure a disease or poison).",
      level: 1,
      recharge: long,
      maxUses: (k) => ({
        operation: Operation.multiplication,
        operands: [5, classLevel(k)],
      }),
    },
    {
      title: "Channel Divinity",
      detail: "Channel divine energy to fuel your oath's options.",
      level: 3,
      recharge: short,
      maxUses: () => 1,
    },
    {
      title: "Cleansing Touch",
      detail:
        "As an action, end one spell on yourself or on a willing creature you touch.",
      level: 14,
      recharge: long,
      maxUses: () => ({
        operation: Operation.maximum,
        operands: [1, StatKey.cha],
      }),
    },
  ],
  // Every ranger pool is a Tasha's optional feature — the 2014 ranger has no
  // limited-use resource of its own.
  [OfficialClass.Ranger]: [
    {
      title: "Favored Foe",
      detail:
        "Mark a creature you hit as your favored foe for 1 minute, while you keep concentration.",
      level: 1,
      recharge: long,
      maxUses: () => PB,
      requiresFeature: "Favored Foe",
      // Die: 1d4 → 1d6 (6th) → 1d8 (14th). The spend belongs to the "Mark a
      // foe" action, not the damage rider — RAW only marking spends a use,
      // so later-turn ticks of the damage rider must cost nothing.
      mechanics: (k) => ({
        actions: [
          {
            id: "favored-foe-mark",
            name: "Mark a foe",
            cost: "special",
            costNote: "when you hit a creature with an attack roll",
            applies: { name: "Favored Foe", rounds: 10 },
            effects: [
              spendOneUse,
              {
                effect: "remind",
                note: "The mark lasts 1 minute and needs your concentration. Your first hit against it each turn deals your Favored Foe die extra.",
              },
            ],
          },
        ],
        riders: [
          {
            appliesTo: ["damage"],
            rider: {
              rider: "extraDamage",
              amount: dieRoll(
                1,
                atLevel(k.level, [
                  [1, StandardDie.d4],
                  [6, StandardDie.d6],
                  [14, StandardDie.d8],
                ]),
              ),
              declareAt: "on-hit",
              optional: true,
              oncePerTurn: true,
              note: "The first time you hit your marked foe on each of your turns.",
            },
          },
        ],
      }),
    },
    {
      title: "Tireless",
      detail:
        "As an action, grant yourself temporary hit points equal to 1d8 + your Wisdom modifier.",
      level: 10,
      recharge: long,
      maxUses: () => PB,
      requiresFeature: "Deft Explorer",
      mechanics: () => ({
        actions: [
          {
            id: "tireless",
            name: "Tireless",
            cost: "action",
            effects: [
              spendOneUse,
              {
                effect: "gainTempHp",
                amount: {
                  fixed: {
                    operation: Operation.addition,
                    operands: [
                      [1, StandardDie.d8, DieOperation.roll],
                      StatKey.wis,
                    ],
                  },
                },
              },
            ],
          },
        ],
      }),
    },
    {
      title: "Nature's Veil",
      detail:
        "As a bonus action, become invisible — with whatever you wear and carry — until the end of your next turn.",
      level: 10,
      recharge: long,
      maxUses: () => PB,
      requiresFeature: "Nature's Veil",
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "natures-veil",
            name: "Nature's Veil",
            cost: "bonusAction",
            note: "You are invisible until the end of your next turn.",
          }),
        ],
      }),
    },
  ],
  [OfficialClass.Rogue]: [
    {
      title: "Stroke of Luck",
      detail:
        "Once per short or long rest, turn a missed attack into a hit or a failed ability check into a natural 20.",
      level: 20,
      recharge: short,
      maxUses: () => 1,
    },
  ],
  [OfficialClass.Sorcerer]: [
    {
      title: "Sorcery Points",
      detail:
        "Points fueling Flexible Casting (trade points for spell slots and back) and metamagic.",
      level: 2,
      recharge: long,
      maxUses: classLevel,
    },
  ],
  [OfficialClass.Warlock]: mysticArcanumPools(),
  [OfficialClass.Wizard]: [
    {
      title: "Arcane Recovery",
      detail:
        "Once per day on a short rest, recover expended spell slots with combined levels up to half your wizard level (none 6th or higher).",
      level: 1,
      recharge: long,
      maxUses: () => 1,
    },
  ],
};

// The two Wild Magic tables. Rows state mechanical facts in original wording
// (dice, saves, durations, ranges, spells cast) — never the published prose —
// and the flavour-only rows are named as such rather than described.

const BARBARIAN_WILD_MAGIC_TABLE: Effect = {
  effect: "table",
  label: "Wild Magic",
  die: StandardDie.d8,
  rows: [
    {
      upTo: 1,
      note: "Each creature you choose within 30 ft. makes a Constitution save or takes 1d12 necrotic damage. You gain 1d12 temporary hit points.",
    },
    {
      upTo: 2,
      note: "Teleport up to 30 ft. to an unoccupied space you can see, and again as a bonus action on each of your turns until the rage ends.",
    },
    {
      upTo: 3,
      note: "A spirit appears within 5 ft. of a creature you choose within 30 ft.; at the end of the turn it bursts, and each creature within 5 ft. of it makes a Dexterity save or takes 1d6 force damage. Repeatable as a bonus action each turn until the rage ends.",
    },
    {
      upTo: 4,
      note: "One weapon you hold deals force damage and gains the light and thrown properties (range 20/60) until the rage ends, returning to your hand at the end of the turn if it leaves.",
    },
    {
      upTo: 5,
      note: "Until the rage ends, a creature that hits you with an attack takes 1d6 force damage.",
    },
    {
      upTo: 6,
      note: "Until the rage ends, you and your allies within 10 ft. gain +1 AC.",
    },
    {
      upTo: 7,
      note: "Until the rage ends, the ground within 15 ft. of you is difficult terrain for your enemies.",
    },
    {
      upTo: 8,
      note: "One other creature you choose within 30 ft. makes a Constitution save or takes 1d6 radiant damage and is blinded until the start of your next turn. Repeatable as a bonus action each turn until the rage ends.",
    },
  ],
};

const SORCERER_WILD_MAGIC_TABLE: Effect = {
  effect: "table",
  label: "Wild Magic Surge",
  die: { numFaces: 100 },
  rows: [
    {
      upTo: 2,
      note: "Roll on this table again at the start of each of your turns for 1 minute, ignoring further rolls of this row.",
    },
    {
      upTo: 4,
      note: "For 1 minute you can see any invisible creature you have line of sight to.",
    },
    {
      upTo: 6,
      note: "A modron under the DM's control appears within 5 ft., then vanishes after 1 minute.",
    },
    {
      upTo: 8,
      note: "Cast Fireball as a 3rd-level spell, centred on yourself.",
    },
    { upTo: 10, note: "Cast Magic Missile as a 5th-level spell." },
    {
      upTo: 12,
      note: "Roll a d10: your height changes by that many inches, shrinking on an odd roll and growing on an even one.",
    },
    { upTo: 14, note: "Cast Confusion, centred on yourself." },
    {
      upTo: 16,
      note: "Regain 5 hit points at the start of each of your turns for 1 minute.",
    },
    {
      upTo: 18,
      note: "Flavour only: you grow a beard of feathers until you sneeze.",
    },
    { upTo: 20, note: "Cast Grease, centred on yourself." },
    {
      upTo: 22,
      note: "For 1 minute, creatures have disadvantage on saving throws against your next spell that calls for one.",
    },
    {
      upTo: 24,
      note: "Flavour only: your skin turns bright blue until Remove Curse ends it.",
    },
    {
      upTo: 26,
      note: "An eye opens on your forehead for 1 minute, giving advantage on Perception checks that rely on sight.",
    },
    {
      upTo: 28,
      note: "For 1 minute, spells with a casting time of 1 action take a bonus action instead.",
    },
    {
      upTo: 30,
      note: "Teleport up to 60 ft. to an unoccupied space you can see.",
    },
    {
      upTo: 32,
      note: "You are sent to the Astral Plane until the end of your next turn, then return.",
    },
    {
      upTo: 34,
      note: "The next damaging spell you cast within 1 minute deals maximum damage.",
    },
    {
      upTo: 36,
      note: "Roll a d10: your age changes by that many years, younger on an odd roll (minimum 1) and older on an even one.",
    },
    {
      upTo: 38,
      note: "1d6 flumphs under the DM's control appear within 60 ft., frightened of you, and vanish after 1 minute.",
    },
    { upTo: 40, note: "Regain 2d10 hit points." },
    {
      upTo: 42,
      note: "You become a potted plant until the start of your next turn: incapacitated, and vulnerable to all damage.",
    },
    {
      upTo: 44,
      note: "For 1 minute you can teleport up to 20 ft. as a bonus action on each of your turns.",
    },
    { upTo: 46, note: "Cast Levitate on yourself." },
    {
      upTo: 48,
      note: "A unicorn under the DM's control appears within 5 ft., then vanishes after 1 minute.",
    },
    {
      upTo: 50,
      note: "You can't speak for 1 minute; pink bubbles rise instead when you try.",
    },
    {
      upTo: 52,
      note: "A spectral shield hovers near you for 1 minute, giving +2 AC and immunity to Magic Missile.",
    },
    {
      upTo: 54,
      note: "You are immune to intoxication by alcohol for 5d6 days.",
    },
    {
      upTo: 56,
      note: "Flavour only: your hair falls out and fully regrows within 24 hours.",
    },
    {
      upTo: 58,
      note: "For 1 minute, any flammable object you touch that isn't worn or carried catches fire.",
    },
    { upTo: 60, note: "Regain your lowest-level expended spell slot." },
    { upTo: 62, note: "For 1 minute you must shout to be understood." },
    { upTo: 64, note: "Cast Fog Cloud, centred on yourself." },
    {
      upTo: 66,
      note: "Up to three creatures you choose within 30 ft. take 4d10 lightning damage.",
    },
    {
      upTo: 68,
      note: "You are frightened by the nearest creature until the end of your next turn.",
    },
    {
      upTo: 70,
      note: "Up to three creatures you choose within 30 ft. turn invisible for 1 minute, each until it attacks or casts a spell.",
    },
    { upTo: 72, note: "You gain resistance to all damage for 1 minute." },
    {
      upTo: 74,
      note: "A random creature within 60 ft. is poisoned for 1d4 hours.",
    },
    {
      upTo: 76,
      note: "You shed bright light in a 30-ft. radius for 1 minute; a creature that ends its turn within 5 ft. of you is blinded until the end of its next turn.",
    },
    {
      upTo: 78,
      note: "Cast Polymorph on yourself; failing the save turns you into a sheep for the duration.",
    },
    {
      upTo: 80,
      note: "Flavour only: illusory butterflies and petals drift around you for 1 minute.",
    },
    { upTo: 82, note: "Take one additional action immediately." },
    {
      upTo: 84,
      note: "Each creature within 30 ft. takes 1d10 necrotic damage, and you regain hit points equal to the total dealt.",
    },
    { upTo: 86, note: "Cast Mirror Image." },
    { upTo: 88, note: "Cast Fly on a random creature within 60 ft." },
    {
      upTo: 90,
      note: "You turn invisible and inaudible for 1 minute, ending if you attack or cast a spell.",
    },
    {
      upTo: 92,
      note: "If you die within 1 minute, you return to life at once as though by Reincarnate.",
    },
    { upTo: 94, note: "Your size increases by one category for 1 minute." },
    {
      upTo: 96,
      note: "You and each creature within 30 ft. gain vulnerability to piercing damage for 1 minute.",
    },
    {
      upTo: 98,
      note: "Flavour only: faint ethereal music plays around you for 1 minute.",
    },
    { upTo: 100, note: "Regain all your expended sorcery points." },
  ],
};

const STARRY_FORMS = ["Archer", "Chalice", "Dragon"] as const;
const LUNAR_PHASES = ["Full Moon", "New Moon", "Crescent Moon"] as const;

// College of Spirits' Spirit Tales, rolled with the Bardic Inspiration die —
// so the reachable rows grow with the bard. "N dice" below means N of that
// same die. Paraphrased mechanical facts (TCE, non-SRD), as elsewhere here.
const spiritTalesTable = (die: StandardDie): Effect => ({
  effect: "table",
  label: "Spirit Tale",
  die,
  rows: [
    {
      upTo: 1,
      note: "Clever Animal — for 10 minutes the target adds one die to its Intelligence, Wisdom, and Charisma checks.",
    },
    {
      upTo: 2,
      note: "Renowned Duelist — make a melee spell attack against the target; on a hit it takes 2 dice + your Charisma modifier force damage.",
    },
    {
      upTo: 3,
      note: "Beloved Friends — the target and one creature within 5 ft. of it each gain 1 die + your Charisma modifier temporary hit points.",
    },
    {
      upTo: 4,
      note: "Runaway — the target teleports up to 30 ft., and may bring up to your Charisma modifier of creatures near it.",
    },
    {
      upTo: 5,
      note: "Avenger — for 1 minute, a creature that hits the target with a melee attack takes 1 die of force damage.",
    },
    {
      upTo: 6,
      note: "Traveler — the target gains 1 die + your bard level temporary hit points, and while they last has +10 ft. speed and +1 AC.",
    },
    {
      upTo: 7,
      note: "Beguiler — the target makes a Wisdom save or takes 2 dice of psychic damage and is incapacitated until the end of its next turn.",
    },
    {
      upTo: 8,
      note: "Phantom — the target takes 1 die of necrotic damage and is frightened of you until the end of its next turn, during which you are invisible to it.",
    },
    {
      upTo: 9,
      note: "Brute — each creature within 30 ft. of the target makes a Strength save or takes 3 dice of thunder damage and is knocked prone.",
    },
    {
      upTo: 10,
      note: "Dragon — each creature in a 30-ft. cone makes a Dexterity save, taking 4 dice of fire damage, or half on a success.",
    },
    {
      upTo: 11,
      note: "Angel — the target regains 2 dice + your Charisma modifier hit points, and you end one of blinded, deafened, paralyzed, petrified, or poisoned on it.",
    },
    {
      upTo: 12,
      note: "Mind-Bender — the target makes an Intelligence save or takes 3 dice of psychic damage and is stunned until the end of its next turn.",
    },
  ],
});

// Rune Knight (fighter, Tasha's). Giant's Might and Runic Shield are granted
// at their level (PB uses/long rest); each rune is a separate once-per-short-
// rest invocation gated by `requiresFeature` so only runes you know get a
// pool. Master of Runes (15th) grants a second invocation of each rune.
// Passive check advantages ride as an advisory note rather than auto-applying.
function runeKnightPools(): ClassPoolDef[] {
  // `checkNote` is the passive advantage reminder (omitted for runes whose
  // passive isn't a check advantage, e.g. Fire's tool bonus); `save` appears
  // on runes that force one.
  //
  // The options union is a real fork: most runes invoke on their own (button
  // on the pool), but a rune invoked on a weapon hit is an `onHit` rider in
  // the attack dialog instead, so its damage isn't rolled apart from the
  // attack that caused it.
  const rune = (
    opts: {
      name: string; // e.g. "Cloud" — the pool/feature title is `${name} Rune`
      level: number; // 3, or 7 for Hill/Storm
      detail: string;
      checkNote?: string;
      // Which d20s the passive note rides — skill checks for most runes;
      // Hill's poison advantage is a save.
      checkNoteKinds?: RollKind[];
      save?: boolean;
    } & (
      | {
          cost: ActionCost;
          costNote?: string;
          note: string;
          roll?: { label: string; count?: number; die: StandardDie };
          // The condition the invoke puts on its target (Stone Rune's charm).
          applies?: AppliedCondition;
        }
      | {
          onHit: {
            amount: CustomFormula;
            damageType: DamageType;
            note: string;
            // Condition the hit puts on the target (Fire Rune's restrain).
            applies?: AppliedCondition;
          };
        }
    ),
  ): ClassPoolDef => {
    const title = `${opts.name} Rune`;
    return {
      title,
      detail: opts.detail,
      level: opts.level,
      recharge: short,
      requiresFeature: title,
      // Once between rests; Master of Runes (15th) allows a second invocation.
      maxUses: (k) => (k.level >= 15 ? 2 : 1),
      ...(opts.save
        ? {
            save: {
              dc: saveDcFormula(StatKey.con),
              note: "Rune save DC (8 + PB + CON). The save the target rolls varies by rune.",
            },
          }
        : {}),
      mechanics: () => ({
        riders: [
          ...(opts.checkNote
            ? [
                {
                  appliesTo: opts.checkNoteKinds ?? ["check" as const],
                  rider: {
                    rider: "advantage" as const,
                    note: opts.checkNote,
                  },
                },
              ]
            : []),
          ...("onHit" in opts
            ? [
                {
                  appliesTo: ["damage" as const],
                  rider: {
                    rider: "extraDamage" as const,
                    amount: opts.onHit.amount,
                    damageType: opts.onHit.damageType,
                    declareAt: "on-hit" as const,
                    optional: true,
                    note: opts.onHit.note,
                    ...(opts.onHit.applies
                      ? { applies: opts.onHit.applies }
                      : {}),
                    uses: { pool: title },
                  },
                },
              ]
            : []),
        ],
        ...("onHit" in opts
          ? {
              // Signpost row (remind-only, no spend): the dice and the spend
              // live in the attack dialog's damage section, but the rune
              // needs a row on the play board to be discoverable at all.
              actions: [
                {
                  id: slugId(`invoke-${opts.name}-rune`),
                  name: `Invoke ${opts.name} Rune`,
                  cost: "special" as const,
                  costNote: "on a weapon hit",
                  effects: [
                    {
                      effect: "remind" as const,
                      note: `Invoked from the attack's damage roll: tick ${opts.name} Rune there to add the dice (and spend the use). ${opts.onHit.note}`,
                    },
                  ],
                },
              ],
            }
          : {
              actions: [
                spendRollRemind({
                  id: slugId(`invoke-${opts.name}-rune`),
                  name: `Invoke ${opts.name} Rune`,
                  cost: opts.cost,
                  ...(opts.costNote ? { costNote: opts.costNote } : {}),
                  ...(opts.roll ? { roll: opts.roll } : {}),
                  note: opts.note,
                  ...(opts.applies ? { applies: opts.applies } : {}),
                }),
              ],
            }),
      }),
    };
  };

  return [
    {
      title: "Giant's Might",
      detail:
        "As a bonus action, grow to Large size (Huge at 18th) for 1 minute: advantage on Strength checks and saves, and once per turn on a weapon hit deal extra damage (1d6, rising to 1d8 at 10th and 1d10 at 18th).",
      level: 3,
      recharge: long,
      maxUses: () => PB,
      mechanics: (k) => ({
        riders: [
          {
            appliesTo: ["check", "save"],
            rider: {
              rider: "advantage",
              note: "While enlarged: advantage on Strength checks and Strength saving throws.",
            },
          },
          {
            appliesTo: ["damage"],
            rider: {
              rider: "extraDamage",
              amount: dieRoll(
                1,
                atLevel(k.level, [
                  [3, StandardDie.d6],
                  [10, StandardDie.d8],
                  [18, StandardDie.d10],
                ]),
              ),
              declareAt: "on-hit",
              optional: true,
              oncePerTurn: true,
              note: "While enlarged by Giant's Might, once per turn on a weapon hit.",
            },
          },
        ],
        actions: [
          spendRollRemind({
            id: "giants-might",
            name: "Giant's Might",
            cost: "bonusAction",
            note: "Grow to Large size (Huge at 18th) for 1 minute.",
          }),
        ],
      }),
    },
    {
      title: "Runic Shield",
      detail:
        "As a reaction when a creature you can see within 60 ft. is hit by an attack roll, force the attacker to reroll the d20 and use the new result.",
      level: 7,
      recharge: long,
      maxUses: () => PB,
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "runic-shield",
            name: "Runic Shield",
            cost: "reaction",
            note: "Force the triggering attacker to reroll the d20 and use the new roll.",
          }),
        ],
      }),
    },
    rune({
      name: "Cloud",
      level: 3,
      cost: "reaction",
      checkNote:
        "Advantage on Dexterity (Sleight of Hand) and Charisma (Deception) checks.",
      detail:
        "Passive: advantage on Sleight of Hand and Deception checks. Invoke as a reaction to redirect an attack that hits you or a creature within 30 ft. onto a different creature within 30 ft.",
      note: "Redirect the triggering attack onto a different creature you can see within 30 ft., using the same roll.",
    }),
    rune({
      name: "Fire",
      level: 3,
      save: true,
      detail:
        "Passive: add double your proficiency bonus to ability checks with tools you're proficient with. Invoke on a weapon hit to deal 2d6 fire and restrain the target.",
      // Invoked on a hit, so it rides the attack's damage roll rather than being
      // a button that would make you roll 2d6 apart from the swing.
      onHit: {
        amount: dieRoll(2, StandardDie.d6),
        damageType: DamageType.Fire,
        note: "On a weapon hit. The target must also succeed on a Strength saving throw (the rune DC) or be restrained for 1 minute, taking 2d6 fire at the start of each of its turns (it repeats the save at the end of its turns).",
        applies: {
          name: "Restrained",
          rounds: 10,
          note: "on a failed STR save against the rune DC; 2d6 fire at the start of its turns, repeating the save at the end of them",
        },
      },
    }),
    rune({
      name: "Frost",
      level: 3,
      cost: "bonusAction",
      checkNote:
        "Advantage on Wisdom (Animal Handling) and Charisma (Intimidation) checks.",
      detail:
        "Passive: advantage on Animal Handling and Intimidation checks. Invoke as a bonus action for a boon to Strength and Constitution rolls.",
      note: "For 10 minutes, gain a +2 bonus to ability checks and saving throws using Strength or Constitution.",
    }),
    rune({
      name: "Stone",
      level: 3,
      cost: "reaction",
      save: true,
      checkNote: "Advantage on Wisdom (Insight) checks.",
      detail:
        "Passive: advantage on Insight checks and darkvision to 120 ft. Invoke as a reaction to charm a creature within 30 ft.",
      note: "The triggering creature within 30 ft. must succeed on a Wisdom saving throw or be charmed for 1 minute (it repeats the save at the end of each of its turns, and whenever it takes damage).",
      applies: {
        name: "Charmed",
        rounds: 10,
        note: "on a failed WIS save against the rune DC; repeats the save at the end of its turns and when it takes damage",
      },
    }),
    rune({
      name: "Hill",
      level: 7,
      cost: "bonusAction",
      checkNote:
        "Advantage on saving throws against being poisoned (and resistance to poison damage).",
      checkNoteKinds: ["save"],
      detail:
        "Passive: advantage on saves against poison and resistance to poison damage. Invoke as a bonus action for resistance to physical damage.",
      note: "For 1 minute, gain resistance to bludgeoning, piercing, and slashing damage.",
    }),
    rune({
      name: "Storm",
      level: 7,
      cost: "bonusAction",
      checkNote: "Advantage on Intelligence (Arcana) checks.",
      detail:
        "Passive: advantage on Arcana checks and you can't be surprised while conscious. Invoke as a bonus action to enter a prophetic state.",
      note: "For 1 minute, once on each of your turns you can use your reaction to grant advantage or impose disadvantage on an attack roll, ability check, or saving throw within 60 ft.",
    }),
  ];
}

// Subclass pools, keyed by subclass name. Synced like class pools: created at
// the feature's class level, size/recharge re-derived every level-up.
export const SUBCLASS_POOLS: Record<string, ClassPoolDef[]> = {
  // Wizard traditions
  Divination: [
    {
      title: "Portent",
      detail:
        "After a long rest, roll two d20s (three at 14th level) and record them; replace any attack roll, save, or ability check you or a creature you can see makes with one of these rolls before it's made.",
      level: 2,
      recharge: long,
      maxUses: (k) => (k.level >= 14 ? 3 : 2),
    },
  ],
  Abjuration: [
    {
      title: "Arcane Ward",
      detail:
        "A magical ward with hit points equal to twice your wizard level + your Intelligence modifier. Casting an abjuration spell of 1st level or higher restores it; it absorbs damage until its hit points run out.",
      level: 2,
      recharge: long,
      maxUses: (k) =>
        atLeastOne({
          operation: Operation.addition,
          operands: [
            {
              operation: Operation.multiplication,
              operands: [2, classLevel(k)],
            },
            StatKey.int,
          ],
        }),
      mechanics: () => ({
        actions: [
          {
            id: "arcane-ward-recharge",
            name: "Recharge the ward",
            cost: "free",
            costNote:
              "when you cast an abjuration spell of 1st level or higher — the ward regains twice the spell's level in hit points",
            // The slot was already spent casting the spell; the picker only
            // names the level, so no expendSlot effect here.
            choose: { slotLevel: "toExpend" },
            effects: [
              {
                effect: "restoreUses",
                amount: {
                  byChosenLevel: {
                    1: 2,
                    2: 4,
                    3: 6,
                    4: 8,
                    5: 10,
                    6: 12,
                    7: 14,
                    8: 16,
                    9: 18,
                  },
                },
              },
            ],
          },
        ],
      }),
    },
  ],
  Bladesinging: [
    {
      title: "Bladesong",
      detail:
        "As a bonus action, enter the Bladesong for 1 minute: +INT modifier to AC, +10 ft. speed, advantage on Acrobatics, and a Constitution-save bonus for concentration.",
      level: 2,
      recharge: short,
      maxUses: () => PB,
    },
  ],
  Chronurgy: [
    {
      title: "Chronal Shift",
      detail:
        "As a reaction, force a creature within 30 ft. to reroll an attack, save, or ability check.",
      level: 2,
      recharge: long,
      maxUses: () => 2,
    },
  ],
  Graviturgy: [
    {
      title: "Violent Attraction",
      detail:
        "As a reaction when a creature you can see within 60 ft. is hit by a weapon attack or takes falling damage, add extra damage (1d10 on a hit, or 2d10 for a fall).",
      level: 10,
      recharge: long,
      maxUses: () => ({
        operation: Operation.maximum,
        operands: [1, StatKey.int],
      }),
    },
  ],
  // Bard colleges
  Creation: [
    {
      title: "Performance of Creation",
      detail:
        "As an action, create one nonmagical item you've seen (size scaling with bard level). You can also expend a spell slot to make one instead of using this feature.",
      level: 3,
      recharge: long,
      maxUses: () => 1,
    },
    {
      title: "Animating Performance",
      detail:
        "As an action, animate a Large or smaller nonmagical object as a Dancing Item for 1 hour. You can also expend a 3rd-level+ spell slot to do so.",
      level: 6,
      recharge: long,
      maxUses: () => 1,
    },
  ],
  Glamour: [
    {
      title: "Enthralling Performance",
      detail:
        "After a 1-minute performance, charm up to your Charisma modifier of humanoids who fail a Wisdom save for 1 hour.",
      level: 3,
      recharge: short,
      maxUses: () => 1,
    },
    {
      title: "Mantle of Majesty",
      detail:
        "As a bonus action, cast Command without a slot each turn for 1 minute while charmed creatures obey.",
      level: 6,
      recharge: long,
      maxUses: () => 1,
    },
    {
      title: "Unbreakable Majesty",
      detail:
        "As a bonus action, assume a majestic presence for 1 minute: attackers must succeed on a Charisma save or choose a new target (and take psychic damage on a failure).",
      level: 14,
      recharge: short,
      maxUses: () => 1,
    },
  ],
  // Druid circles
  Dreams: [
    {
      title: "Balm of the Summer Court",
      detail:
        "A pool of d6s equal to your druid level. As a bonus action, spend up to half your druid level (rounded up) of them to heal a creature within 120 ft. and give it temporary hit points.",
      level: 2,
      recharge: long,
      maxUses: (k) => atLeastOne(classLevel(k)),
    },
    {
      title: "Hidden Paths",
      detail:
        "As a bonus action, teleport up to 60 ft. to an unoccupied space you can see, or teleport a willing touched creature up to 30 ft.",
      level: 10,
      recharge: long,
      maxUses: () => ({
        operation: Operation.maximum,
        operands: [1, StatKey.wis],
      }),
    },
  ],
  Shepherd: [
    {
      title: "Spirit Totem",
      detail:
        "As a bonus action, summon an incorporeal Bear, Hawk, or Unicorn spirit in a 30-ft. aura for 1 minute, granting its effect to allies within it.",
      level: 2,
      recharge: short,
      maxUses: () => 1,
    },
    {
      title: "Faithful Summons",
      detail:
        "When you're reduced to 0 HP or incapacitated, four spirit beasts (CR 2 or lower) appear within 20 ft. to defend you for 1 hour, no concentration.",
      level: 14,
      recharge: long,
      maxUses: () => 1,
    },
  ],
  Stars: [
    {
      title: "Starry Form",
      detail:
        "As a bonus action, spend a use of Wild Shape to glow with starlight for 10 minutes in one of three stances. The stance itself rides as a condition on your row at the table, so switching drops the one you were in.",
      level: 2,
      recharge: long,
      // Owns no charges of its own — it drains Wild Shape.
      maxUses: () => 0,
      mechanics: (k) => ({
        actions: STARRY_FORMS.map((form) => ({
          id: `starry-form-${form.toLowerCase()}`,
          name: `Starry Form: ${form}`,
          cost: "bonusAction" as const,
          effects: [
            {
              effect: "spendUses" as const,
              amount: { fixed: 1 },
              pool: "Wild Shape",
            },
            {
              effect: "remind" as const,
              note:
                `Add "Starry Form: ${form}" to your row for 10 minutes.` +
                (k.level >= 10
                  ? " Twinkling Constellations lets you switch stance at the start of each of your turns."
                  : "") +
                (k.level >= 14
                  ? " Full of Stars: resistance to bludgeoning, piercing and slashing while it lasts."
                  : ""),
            },
          ],
        })),
      }),
    },
    {
      title: "Star Map",
      detail:
        "Your star map lets you cast Guiding Bolt without a slot a number of times equal to your proficiency bonus (you also always have Guidance and Guiding Bolt prepared).",
      level: 2,
      recharge: long,
      maxUses: () => PB,
    },
    {
      title: "Cosmic Omen",
      detail:
        "After a long rest, roll a die for Weal (even) or Woe (odd). As a reaction, add or subtract 1d6 on a roll by a creature within 30 ft.",
      level: 6,
      recharge: long,
      maxUses: () => PB,
    },
  ],
  Wildfire: [
    {
      title: "Cauterizing Flames",
      detail:
        "When a creature dies within 30 ft. of you or your wildfire spirit, a spectral flame appears; a creature that starts its turn there or enters the space can be dealt fire damage or healed.",
      level: 10,
      recharge: long,
      maxUses: () => PB,
    },
    {
      title: "Blazing Revival",
      detail:
        "If you drop to 0 HP with your wildfire spirit summoned, you can dismiss it to instead drop to half your hit point maximum.",
      level: 14,
      recharge: long,
      maxUses: () => 1,
    },
  ],
  "Psi Warrior": [
    {
      title: "Psionic Energy",
      detail:
        "A pool of Psionic Energy dice (d6, becoming d8 at 5th, d10 at 11th, d12 at 17th) fueling Protective Field, Psionic Strike, and Telekinetic Movement. Regain all on a long rest, and one as a bonus action once per short rest.",
      level: 3,
      recharge: long,
      // Twice your proficiency bonus.
      maxUses: () => ({
        operation: Operation.multiplication,
        operands: [2, "proficiencyBonus"],
      }),
    },
  ],
  // Another pool-less at-will (see Song of Rest): a free reaction whose only
  // number is a die that grows with druid level.
  Spores: [
    {
      title: "Halo of Spores",
      detail:
        "As a reaction, damage a creature that comes within 10 ft. of you or starts its turn there.",
      level: 2,
      recharge: long,
      maxUses: () => 0,
      // 1d4 → 1d6 (6th) → 1d8 (10th) → 1d10 (14th).
      mechanics: (k) =>
        atWillAction({
          id: "halo-of-spores",
          name: "Halo of Spores",
          cost: "reaction",
          costNote:
            "when a creature comes within 10 ft. or starts its turn there",
          roll: {
            label: "Necrotic damage",
            die: atLevel(k.level, [
              [2, StandardDie.d4],
              [6, StandardDie.d6],
              [10, StandardDie.d8],
              [14, StandardDie.d10],
            ]),
          },
          note: "The target takes this necrotic damage unless it succeeds on a Constitution save against your spell save DC. While Symbiotic Entity is active, roll the damage twice and keep the higher.",
        }),
    },
  ],
  "Arcane Archer": [
    {
      title: "Arcane Shot",
      detail:
        "Once per turn when you fire an arrow as part of the Attack action, apply one of your Arcane Shot options to it.",
      level: 3,
      recharge: short,
      maxUses: () => 2,
      save: {
        dc: saveDcFormula(StatKey.int),
        note: "Arcane Shot save DC. The ability saved against varies by option.",
      },
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "arcane-shot",
            name: "Arcane Shot",
            cost: "free",
            costNote: "once per turn, when you fire an arrow",
            note: "Apply one of your Arcane Shot options to the arrow.",
          }),
        ],
      }),
      // Ever-Ready Shot (15th): roll initiative with none left, regain one.
      eventRecharge: (k) =>
        k.level >= 15
          ? { on: "combatStart", amount: 1, onlyIfEmpty: true }
          : undefined,
    },
  ],
  "Battle Master": [
    {
      title: "Superiority Dice",
      detail:
        "Dice fueling your combat maneuvers, usually spent as part of an attack.",
      level: 3,
      recharge: short,
      maxUses: (k) => (k.level >= 15 ? 6 : k.level >= 7 ? 5 : 4),
      // Maneuver save DC = 8 + PB + STR or DEX, the fighter's choice; the
      // formula takes whichever is higher. Which save the *target* rolls
      // depends on the maneuver (Trip Attack is STR, Menacing is WIS).
      save: {
        dc: saveDcFormula([StatKey.str, StatKey.dex]),
        note: "Maneuver save DC. The ability saved against varies by maneuver.",
      },
      // The die grows d8 → d10 (10th) → d12 (18th).
      mechanics: (k) =>
        SUPERIORITY(
          atLevel(k.level, [
            [3, StandardDie.d8],
            [10, StandardDie.d10],
            [18, StandardDie.d12],
          ]),
        ),
      // Relentless (15th): roll initiative with none left, regain one.
      eventRecharge: (k) =>
        k.level >= 15
          ? { on: "combatStart", amount: 1, onlyIfEmpty: true }
          : undefined,
    },
  ],
  Samurai: [
    {
      title: "Fighting Spirit",
      detail:
        "As a bonus action, gain temporary hit points and advantage on weapon attacks until the end of the turn.",
      level: 3,
      recharge: long,
      maxUses: () => 3,
      // The temp HP grows 5 → 10 (10th) → 15 (15th).
      mechanics: (k) => ({
        actions: [
          {
            id: "fighting-spirit",
            name: "Fighting Spirit",
            cost: "bonusAction",
            effects: [
              { effect: "spendUses", amount: { fixed: 1 } },
              {
                effect: "gainTempHp",
                amount: { fixed: k.level >= 15 ? 15 : k.level >= 10 ? 10 : 5 },
              },
              {
                effect: "remind",
                note: "Advantage on all weapon attack rolls until the end of this turn.",
              },
            ],
          },
        ],
      }),
      // Tireless Spirit (10th): roll initiative with none left, regain one.
      eventRecharge: (k) =>
        k.level >= 10
          ? { on: "combatStart", amount: 1, onlyIfEmpty: true }
          : undefined,
    },
  ],
  "Rune Knight": runeKnightPools(),
  // Both barbarian and sorcerer have a subclass named "Wild Magic", and
  // SUBCLASS_POOLS is keyed by name alone — `requiresFeature` is what keeps
  // each table on the class that owns it.
  //
  // Rows are paraphrased mechanical facts (TCE / PHB, non-SRD), same rule as
  // the rest of this file.
  "Wild Magic": [
    {
      title: "Wild Surge",
      detail:
        "On entering your rage, roll on the Wild Magic table for a random magical effect. Several rows call for a save against your Wild Magic DC (8 + proficiency bonus + Constitution modifier).",
      level: 3,
      recharge: long,
      maxUses: () => 0,
      // The barbarian's other 3rd-level Wild Magic feature — a discriminator
      // that survives this pool replacing the Wild Surge prose row.
      requiresFeature: "Magic Awareness",
      save: {
        dc: saveDcFormula(StatKey.con),
        note: "8 + proficiency bonus + Constitution modifier, for the rows that force a save.",
      },
      mechanics: (k) => ({
        actions: [
          {
            id: "wild-surge",
            name: "Wild Surge",
            cost: "free",
            costNote:
              k.level >= 14
                ? "on entering rage — Controlled Surge lets you roll twice and choose"
                : "on entering rage",
            effects: [BARBARIAN_WILD_MAGIC_TABLE],
          },
          ...(k.level >= 10
            ? [
                {
                  id: "unstable-backlash",
                  name: "Unstable Backlash",
                  cost: "reaction" as const,
                  costNote:
                    "after taking damage or failing a save while raging",
                  effects: [BARBARIAN_WILD_MAGIC_TABLE],
                },
              ]
            : []),
        ],
      }),
    },
    {
      title: "Wild Magic Surge",
      detail:
        "After casting a sorcerer spell of 1st level or higher, the DM may have you roll a d20; on a 1, roll on the Wild Magic Surge table.",
      level: 1,
      recharge: long,
      maxUses: () => 0,
      // The sorcerer's other 1st-level Wild Magic grant, for the same reason.
      requiresFeature: "Tides of Chaos",
      mechanics: (k) => ({
        actions: [
          {
            id: "wild-magic-surge",
            name: "Roll a surge",
            cost: "free",
            costNote:
              k.level >= 14
                ? "when the DM calls for one — Controlled Chaos lets you roll twice and use either"
                : "when the DM calls for one",
            effects: [SORCERER_WILD_MAGIC_TABLE],
          },
        ],
      }),
    },
  ],
  // Banneret's three features all ride *other* features (Second Wind, Action
  // Surge, Indomitable) and own no charges, so they're pool-less hosts: the
  // board is where you look for what you can do, and Rallying Cry has a
  // number worth computing.
  Banneret: [
    {
      title: "Rallying Cry",
      detail:
        "When you use Second Wind, up to three allies within 60 feet each regain hit points equal to your fighter level.",
      level: 3,
      recharge: long,
      maxUses: () => 0,
      mechanics: (k) =>
        atWillAction({
          id: "rallying-cry",
          name: "Rallying Cry",
          cost: "free",
          costNote: "with Second Wind",
          note: `Up to three allies within 60 ft. each regain ${k.level} hit points.`,
        }),
    },
    {
      title: "Inspiring Surge",
      detail:
        "When you use Action Surge, an ally within 60 feet who can see or hear you can use their reaction to make one weapon attack.",
      level: 10,
      recharge: long,
      maxUses: () => 0,
      mechanics: (k) =>
        atWillAction({
          id: "inspiring-surge",
          name: "Inspiring Surge",
          cost: "free",
          costNote: "with Action Surge",
          note: `${k.level >= 18 ? "Two allies" : "One ally"} within 60 ft. who can see or hear you may use a reaction to make one weapon attack.`,
        }),
    },
    {
      title: "Bulwark",
      detail:
        "When you use Indomitable on a failed Intelligence, Wisdom, or Charisma save, an ally who failed the same save can reroll theirs.",
      level: 15,
      recharge: long,
      maxUses: () => 0,
      mechanics: () =>
        atWillAction({
          id: "bulwark",
          name: "Bulwark",
          cost: "free",
          costNote: "with Indomitable",
          note: "One ally within 60 ft. who failed the same Intelligence, Wisdom, or Charisma save may reroll it.",
        }),
    },
  ],
  // Unleash Incarnation and Shadow Martyr are the echo's two real resources;
  // the echo itself stays prose until there's a creature model.
  "Echo Knight": [
    {
      title: "Unleash Incarnation",
      detail:
        "Once per turn on the Attack action, make one extra melee attack from your echo's space.",
      level: 3,
      recharge: long,
      maxUses: () => ({
        operation: Operation.maximum,
        operands: [1, StatKey.con],
      }),
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "unleash-incarnation",
            name: "Unleash Incarnation",
            cost: "free",
            costNote: "once per turn, on the Attack action",
            note: "Make one extra melee attack, originating from your echo's space. Roll it from the Attacks section.",
          }),
        ],
      }),
      // Legion of One (18th): roll initiative with none left, regain one.
      eventRecharge: (k) =>
        k.level >= 18
          ? { on: "combatStart", amount: 1, onlyIfEmpty: true }
          : undefined,
    },
    {
      title: "Shadow Martyr",
      detail:
        "As a reaction, teleport your echo into an attack's path so it is targeted instead.",
      level: 10,
      recharge: short,
      maxUses: () => 1,
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "shadow-martyr",
            name: "Shadow Martyr",
            cost: "reaction",
            costNote: "before the attack roll",
            note: "Teleport your echo within 5 ft. of the attacker's target; the attack targets the echo instead.",
          }),
        ],
      }),
    },
  ],
  // The one random-effect table in the catalog whose rows this repo already
  // states in full (the feature's own prose). The barbarian/sorcerer Wild
  // Magic tables and the Spirit Tales table want the same `table` effect but
  // need their rows verified against the source first.
  Alchemist: [
    {
      title: "Experimental Elixir",
      detail:
        "Elixirs brewed after a long rest, each of a random kind rolled when it is brewed. More can be brewed by expending a spell slot.",
      level: 3,
      recharge: long,
      maxUses: (k) => (k.level >= 15 ? 3 : k.level >= 6 ? 2 : 1),
      mechanics: () => ({
        actions: [
          {
            id: "experimental-elixir",
            name: "Brew an elixir",
            cost: "special",
            costNote: "after a long rest, or for a spell slot",
            effects: [
              spendOneUse,
              {
                effect: "table",
                label: "Elixir",
                die: StandardDie.d6,
                rows: [
                  {
                    upTo: 1,
                    note: "Healing — the drinker regains 2d4 + your Intelligence modifier hit points.",
                  },
                  {
                    upTo: 2,
                    note: "Swiftness — the drinker's walking speed rises by 10 feet for 1 hour.",
                  },
                  {
                    upTo: 3,
                    note: "Resilience — the drinker gains +1 AC for 10 minutes.",
                  },
                  {
                    upTo: 4,
                    note: "Boldness — for 1 minute the drinker adds 1d4 to every attack roll and saving throw.",
                  },
                  {
                    upTo: 5,
                    note: "Flight — the drinker gains a flying speed of 10 feet for 10 minutes.",
                  },
                  {
                    upTo: 6,
                    note: "Transformation — the drinker's body is transformed as if by Alter Self for 10 minutes (they choose which option).",
                  },
                ],
              },
            ],
          },
        ],
      }),
    },
  ],
  // War Magic's Power Surge: a real pool (INT modifier, minimum 1) rather
  // than prose. Counterspell/Dispel Magic successes also grant a charge, which
  // has no trigger to hang off — the restore action is how you record one.
  "War Magic": [
    {
      title: "Power Surge",
      detail:
        "Charges spent one per turn to add force damage equal to half your wizard level to a damaging wizard spell. Regained on a long rest, or by succeeding on a Counterspell or Dispel Magic.",
      level: 6,
      recharge: long,
      maxUses: () => ({
        operation: Operation.maximum,
        operands: [1, StatKey.int],
      }),
      mechanics: (k) => ({
        actions: [
          {
            id: "power-surge",
            name: "Spend a power surge",
            cost: "free",
            costNote: "once per turn, on a damaging wizard spell",
            effects: [
              spendOneUse,
              {
                effect: "remind",
                note: `The spell deals an extra ${Math.floor(k.level / 2)} force damage to one target.`,
              },
            ],
          },
          {
            id: "power-surge-store",
            name: "Store a surge",
            cost: "free",
            costNote: "after a successful Counterspell or Dispel Magic",
            effects: [{ effect: "restoreUses", amount: { fixed: 1 } }],
          },
        ],
      }),
    },
  ],
  // Ascendant Dragon's two "PB per long rest, or spend ki instead" features.
  // No single pool shape covers that, but two actions on one host do: one
  // spends the pool, the other drains Ki by title once the pool is empty.
  "Ascendant Dragon": [
    {
      title: "Breath of the Dragon",
      detail:
        "In place of one Attack-action strike, exhale a cone or line of your ancestry's damage type. Usable your proficiency bonus a day, or for 2 ki after that.",
      level: 3,
      recharge: long,
      maxUses: () => PB,
      save: {
        dc: saveDcFormula(StatKey.wis),
        note: "Dexterity save against your ki save DC; half damage on a success.",
      },
      // 2 Martial Arts dice, 3 at 11th, 4 when widened at 17th.
      mechanics: (k) => {
        const dice = k.level >= 11 ? 3 : 2;
        const die = martialArtsDie(k.level);
        const area =
          k.level >= 17
            ? "20-ft. cone or 30-ft. line (60/90 ft. for 1 extra ki)"
            : "20-ft. cone or 30-ft. line";
        return {
          actions: [
            spendRollRemind({
              id: "breath-of-the-dragon",
              name: "Breath of the Dragon",
              cost: "special",
              costNote: "in place of one Attack-action strike",
              roll: { label: "Breath damage", count: dice, die },
              note: `${area}. Each creature makes a Dexterity save for half.`,
            }),
            {
              id: "breath-of-the-dragon-ki",
              name: "Breath of the Dragon (2 ki)",
              cost: "special",
              costNote: "once your daily uses are gone",
              effects: [
                { effect: "spendUses", amount: { fixed: 2 }, pool: "Ki" },
                {
                  effect: "roll",
                  label: "Breath damage",
                  amount: {
                    fixed: [dice, die, DieOperation.roll] as [
                      number,
                      StandardDie,
                      DieOperation,
                    ],
                  },
                },
                {
                  effect: "remind",
                  note: `${area}. Each creature makes a Dexterity save for half.`,
                },
              ],
            },
          ],
        };
      },
    },
    {
      title: "Wings Unfurled",
      detail:
        "When you use Step of the Wind, manifest spectral wings for a flying speed equal to your walking speed until the end of the turn.",
      level: 6,
      recharge: long,
      maxUses: () => PB,
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "wings-unfurled",
            name: "Wings Unfurled",
            cost: "free",
            costNote: "with Step of the Wind",
            note: "Flying speed equal to your walking speed until the end of this turn.",
          }),
        ],
      }),
    },
    {
      title: "Aspect of the Wyrm",
      detail:
        "A 10-foot aura for 1 minute that either frightens one creature a turn or grants resistance to your ancestry's damage type.",
      level: 11,
      recharge: long,
      maxUses: () => 1,
      save: {
        dc: saveDcFormula(StatKey.wis),
        note: "Wisdom save against your ki save DC, repeatable at the end of each of its turns.",
      },
      mechanics: (k) => ({
        actions: [
          spendRollRemind({
            id: "aspect-of-the-wyrm",
            name: "Aspect of the Wyrm",
            cost: "bonusAction",
            note:
              "Open the aura for 1 minute: frighten one creature in it each turn, or give yourself and allies inside resistance to your ancestry's damage type." +
              (k.level >= 17
                ? " Creatures in the aura also make a Dexterity save, taking 3d10 of your ancestry's damage on a failure."
                : ""),
          }),
          {
            id: "aspect-of-the-wyrm-ki",
            name: "Aspect of the Wyrm (3 ki)",
            cost: "bonusAction",
            costNote: "once your daily use is gone",
            effects: [
              { effect: "spendUses", amount: { fixed: 3 }, pool: "Ki" },
              {
                effect: "remind",
                note: "Open the aura for 1 minute, as above.",
              },
            ],
          },
        ],
      }),
    },
  ],
  Land: [
    {
      title: "Natural Recovery",
      detail:
        "Once per day on a short rest, recover expended spell slots with combined levels up to half your druid level (none 6th or higher).",
      level: 2,
      recharge: long,
      maxUses: () => 1,
    },
  ],
  // College of Lore's Cutting Words is the worked example of a cross-pool
  // spender: it owns no charges (maxUses 0 → an action-only host), and its
  // reaction drains the shared Bardic Inspiration pool by title.
  Lore: [
    bardicSpender({
      title: "Cutting Words",
      detail:
        "As a reaction when a creature within 60 ft. makes an attack roll, ability check, or damage roll, expend a Bardic Inspiration die and subtract it from the roll.",
      level: 3,
      cost: "reaction",
      note: "Subtract the roll from the triggering creature's attack roll, ability check, or damage roll.",
    }),
    bardicSpender({
      title: "Peerless Skill",
      detail:
        "When you make an ability check, expend a Bardic Inspiration die and add it to the roll (you may wait until after you roll).",
      level: 14,
      cost: "special",
      costNote: "as part of an ability check",
      note: "Add the roll to your ability check.",
    }),
  ],
  Eloquence: [
    bardicSpender({
      title: "Unsettling Words",
      detail:
        "As a bonus action, expend a Bardic Inspiration die and subtract it from the next saving throw a creature within 60 ft. makes before your next turn.",
      level: 3,
      cost: "bonusAction",
      note: "Subtract the roll from the target's next saving throw before your next turn.",
      applies: { name: "Unsettling Words", rounds: 1 },
    }),
    {
      title: "Universal Speech",
      detail:
        "As an action, make up to your Charisma modifier of creatures within 60 ft. able to understand you for 1 hour. You can also expend a spell slot instead of a use.",
      level: 6,
      recharge: long,
      maxUses: () => 1,
    },
    {
      title: "Infectious Inspiration",
      detail:
        "As a reaction when a creature within 60 ft. succeeds on a roll using your Bardic Inspiration (or that you can inspire), give another creature a Bardic Inspiration die without expending one.",
      level: 14,
      recharge: long,
      maxUses: () => ({
        operation: Operation.maximum,
        operands: [1, StatKey.cha],
      }),
    },
  ],
  Spirits: [
    {
      title: "Tales from Beyond",
      detail:
        "While holding your Spiritual Focus, expend a Bardic Inspiration die and roll it on the Spirit Tales table; you keep the tale until you bestow its effect (an action, on a creature within 30 ft.) or finish a rest.",
      level: 3,
      recharge: long,
      maxUses: () => 0,
      save: {
        dc: saveDcFormula(StatKey.cha),
        note: "Your spell save DC, for the tales that force a save.",
      },
      // The table is rolled *with* the Bardic Inspiration die, so which rows
      // are reachable grows with the bard — rows 7-12 need a d8 or better.
      mechanics: (k) => ({
        actions: [
          {
            id: "tales-from-beyond",
            name: "Tales from Beyond",
            cost: "bonusAction",
            costNote: "roll now; bestowing the tale is an action",
            effects: [
              {
                effect: "spendUses",
                amount: { fixed: 1 },
                pool: "Bardic Inspiration",
              },
              spiritTalesTable(bardicInspirationDie(k.level)),
            ],
          },
        ],
      }),
    },
    {
      title: "Spirit Session",
      detail:
        "Over a 1-hour ritual with your focus, learn one divination or necromancy spell (up to a level you can cast) until your next long rest; it counts as a bard spell for you.",
      level: 6,
      recharge: long,
      maxUses: () => 1,
    },
  ],
  Whispers: [
    // Psychic Blades is *not* a pool here: it owns no charges, spends someone
    // else's, and lands on a weapon hit — so it's an `extraDamage` rider in
    // `classDamageRiders` (gated on bard + Whispers, like Divine Strike on a
    // domain) plus an ordinary prose row, rather than a charge-less host whose
    // only content was a button rolling damage away from the attack.
    {
      title: "Words of Terror",
      detail:
        "After a 1-minute conversation, a humanoid that fails a Wisdom save is frightened of you (or of someone you name) for 1 hour, or 24 hours if it thinks the threat is real.",
      level: 3,
      recharge: short,
      maxUses: () => 1,
    },
    {
      title: "Mantle of Whispers",
      detail:
        "As a reaction when a humanoid dies within 30 ft., capture its shadow to disguise yourself as it (with surface memories) for 1 hour.",
      level: 6,
      recharge: short,
      maxUses: () => 1,
    },
    {
      title: "Shadow Lore",
      detail:
        "As an action, whisper a shadowy secret; a creature within 30 ft. that fails a Wisdom save obeys your commands for 8 hours as if charmed.",
      level: 14,
      recharge: long,
      maxUses: () => 1,
    },
  ],
  // The switch cost is conditional (free after a long rest, 1 sorcery point
  // mid-day from 6th), so the phase actions stay advisory reminders rather
  // than auto-spending the point.
  "Lunar Sorcery": [
    {
      title: "Lunar Phase",
      detail:
        "The moon phase you embody — full, new, or crescent — chosen after each long rest. The phase rides as a condition on your row at the table, so taking one drops the others.",
      level: 1,
      recharge: long,
      maxUses: () => 0,
      mechanics: (k) => ({
        actions: LUNAR_PHASES.map((phase) => ({
          id: `lunar-phase-${phase.toLowerCase().replace(" ", "-")}`,
          name: `Lunar Phase: ${phase}`,
          cost: k.level >= 6 ? ("bonusAction" as const) : ("special" as const),
          costNote:
            k.level >= 6
              ? "free after a long rest; 1 sorcery point to switch mid-day — spend it from the pool"
              : "chosen after each long rest",
          effects: [
            {
              effect: "remind" as const,
              note: `Add "Lunar Phase: ${phase}" to your row.`,
            },
          ],
        })),
      }),
    },
  ],
  Hexblade: [
    {
      title: "Hexblade's Curse",
      detail:
        "As a bonus action, curse a creature within 30 ft. for 1 minute: +PB damage on your attacks against it, crits on 19–20, and regain CHA mod + warlock level HP when it dies.",
      level: 1,
      recharge: short,
      maxUses: () => 1,
    },
  ],
  Celestial: [
    {
      title: "Healing Light",
      detail:
        "A pool of d6s: as a bonus action, spend dice to heal a creature within 60 ft. by the rolled total.",
      level: 1,
      recharge: long,
      maxUses: (k) => ({
        operation: Operation.addition,
        operands: [1, classLevel(k)],
      }),
    },
  ],
  // The two paladin capstones that recharge early by burning a 5th-level
  // slot: the second action is how that's recorded.
  Glory: [
    {
      title: "Living Legend",
      detail:
        "For 1 minute: advantage on Charisma checks, once per turn turn a missed weapon attack into a hit, and reroll one failed saving throw.",
      level: 20,
      recharge: long,
      maxUses: () => 1,
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "living-legend",
            name: "Living Legend",
            cost: "bonusAction",
            note: "For 1 minute: advantage on CHA checks, one missed weapon attack per turn becomes a hit, and you may reroll one failed save.",
          }),
          {
            id: "living-legend-slot",
            name: "Restore with a 5th-level slot",
            cost: "free",
            costNote:
              "expend a 5th-level spell slot to use Living Legend again",
            effects: [
              { effect: "expendSlot", level: 5 },
              { effect: "restoreUses", amount: { fixed: 1 } },
            ],
          },
        ],
      }),
    },
  ],
  Watchers: [
    {
      title: "Mortal Bulwark",
      detail:
        "For 1 minute: truesight to 120 ft., advantage against attacks by extraplanar creatures, and your hits can banish them on a failed Charisma save.",
      level: 20,
      recharge: long,
      maxUses: () => 1,
      save: {
        dc: saveDcFormula(StatKey.cha),
        note: "Charisma save when you hit an extraplanar creature, or it is banished to its home plane.",
      },
      mechanics: () => ({
        actions: [
          spendRollRemind({
            id: "mortal-bulwark",
            name: "Mortal Bulwark",
            cost: "bonusAction",
            note: "For 1 minute: truesight to 120 ft., advantage on saves against extraplanar attackers, and hitting an extraplanar creature can banish it.",
          }),
          {
            id: "mortal-bulwark-slot",
            name: "Restore with a 5th-level slot",
            cost: "free",
            costNote:
              "expend a 5th-level spell slot to use Mortal Bulwark again",
            effects: [
              { effect: "expendSlot", level: 5 },
              { effect: "restoreUses", amount: { fixed: 1 } },
            ],
          },
        ],
      }),
    },
  ],
};

// Racial pools, keyed by the trait title the race data grants. Use count and
// recharge are created once (no re-derive); `mechanics` is keyed off *total
// character level* (racial features scale on character, not class, level)
// and is re-derived on level-up so scaling dice stay current.
export const RACE_POOLS: Record<
  string,
  {
    detail: string;
    recharge: RestType;
    maxUses: CustomFormula;
    // Total character level the pool first appears at. Omitted means level 1.
    minLevel?: number;
    mechanics?: (totalLevel: number) => FeatureMechanics;
    save?: SaveEffect;
  }
> = {
  "breath weapon": {
    detail:
      "Exhale your draconic ancestry's breath: DC 8 + CON mod + PB, damage scaling with character level, half on a successful save.",
    recharge: RestType.shortRest,
    maxUses: 1,
    // Ancestry decides DEX (line/cone) vs. CON (poison); the sheet doesn't
    // model ancestry, so the ability is left to vary.
    save: {
      dc: saveDcFormula(StatKey.con),
      onSuccess: "half",
      note: "The ability saved against follows your draconic ancestry (usually DEX; CON for poison).",
    },
    // 2d6 → 3d6 (6th) → 4d6 (11th) → 5d6 (16th) by character level.
    mechanics: (level) => ({
      actions: [
        spendRollRemind({
          id: "breath-weapon",
          name: "Breath Weapon",
          cost: "action",
          roll: {
            label: "Breath Weapon damage",
            count: atLevel(level, [
              [1, 2],
              [6, 3],
              [11, 4],
              [16, 5],
            ]),
            die: StandardDie.d6,
          },
          note: "DC 8 + CON mod + PB; each creature in the area makes a save (Dexterity or Constitution per your ancestry), taking half on a success.",
        }),
      ],
    }),
  },
  "relentless endurance": {
    detail: "When reduced to 0 hit points but not killed, drop to 1 instead.",
    recharge: RestType.longRest,
    maxUses: 1,
  },
  "stone's endurance": {
    detail:
      "When you take damage, use your reaction to reduce it by 1d12 + CON modifier.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "healing hands": {
    detail:
      "As an action, touch a creature to heal it a number of hit points equal to your level.",
    recharge: RestType.longRest,
    maxUses: 1,
  },
  "radiant soul": {
    detail:
      "As an action, sprout wings for 1 minute: a 30-foot fly speed and extra radiant damage equal to your level on one attack or spell each turn.",
    recharge: RestType.longRest,
    maxUses: 1,
    minLevel: 3,
  },
  "radiant consumption": {
    detail:
      "As an action, unleash searing light for 1 minute: nearby creatures (and you) take radiant damage each turn, and one attack or spell each turn deals extra radiant damage equal to your level.",
    recharge: RestType.longRest,
    maxUses: 1,
    minLevel: 3,
  },
  "necrotic shroud": {
    detail:
      "As an action, manifest skeletal wings for 1 minute: nearby foes must save against fright, and one attack or spell each turn deals extra necrotic damage equal to your level.",
    recharge: RestType.longRest,
    maxUses: 1,
    minLevel: 3,
  },
  "hidden step": {
    detail:
      "As a bonus action, turn invisible until the start of your next turn or until you attack, cast a spell, or force a save.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "hungry jaws": {
    detail:
      "As a bonus action, make a special bite attack; on a hit you gain temporary hit points equal to your CON modifier.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "fury of the small": {
    detail:
      "When you damage a creature larger than you, deal extra damage equal to your level.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "saving face": {
    detail:
      "After missing an attack, save, or check, add a bonus (up to +5) equal to the number of allies you can see within 30 feet.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "grovel, cower, and beg": {
    detail:
      "As an action, cower to distract foes: allies gain advantage on attacks against enemies within 10 feet of you until the end of your turn.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "daunting roar": {
    detail:
      "As a bonus action, roar: nearby creatures of your choice must succeed on a Wisdom save or be frightened until the end of your next turn.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "rabbit hop": {
    detail:
      "As a bonus action, jump five times your proficiency bonus in feet without provoking opportunity attacks.",
    recharge: RestType.longRest,
    maxUses: PB,
  },
  shifting: {
    detail:
      "As a bonus action, shift for 1 minute: temporary hit points equal to twice your proficiency bonus, plus your shifter type's benefit.",
    recharge: RestType.longRest,
    maxUses: PB,
  },
  "fey step": {
    detail:
      "As a bonus action, teleport up to 30 feet to a space you can see. From 3rd level your season adds an extra effect.",
    recharge: RestType.shortRest,
    maxUses: 1,
  },
  "blessing of the raven queen": {
    detail:
      "As a bonus action, teleport up to 30 feet to a space you can see. From 3rd level you also gain resistance to all damage until the start of your next turn.",
    recharge: RestType.longRest,
    maxUses: 1,
  },
};

// Racial innate spellcasting, keyed by the trait title that grants it. Each
// entry becomes its own limited-use ability once the character reaches its
// `minLevel`: at-will cantrips (maxUses 0) or once-per-rest spells. Racial
// spells have no spellcasting class, so they don't live in the spell list.
interface InnateSpell {
  name: string;
  minLevel: number;
  atWill?: boolean;
  // Long rest unless stated (a firbolg's magic comes back on a short rest).
  recharge?: RestType;
  note: string;
}

export const RACE_INNATE_SPELLS: Record<string, InnateSpell[]> = {
  "drow magic": [
    {
      name: "Dancing Lights",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Charisma): create up to four torch-bright lights, or a vaguely humanoid glow, for 1 minute.",
    },
    {
      name: "Faerie Fire",
      minLevel: 3,
      note: "Cast Faerie Fire once per long rest without a spell slot (Charisma).",
    },
    {
      name: "Darkness",
      minLevel: 5,
      note: "Cast Darkness once per long rest without a spell slot (Charisma).",
    },
  ],
  "natural illusionist": [
    {
      name: "Minor Illusion",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Intelligence): create a sound or an image for 1 minute.",
    },
  ],
  "infernal legacy": [
    {
      name: "Thaumaturgy",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Charisma): a minor wonder — a booming voice, flickering flames, tremors, and the like — for up to 1 minute.",
    },
    {
      name: "Hellish Rebuke",
      minLevel: 3,
      note: "Cast Hellish Rebuke as a 2nd-level spell once per long rest without a spell slot (Charisma).",
    },
    {
      name: "Darkness",
      minLevel: 5,
      note: "Cast Darkness once per long rest without a spell slot (Charisma).",
    },
  ],
  "light bearer": [
    {
      name: "Light",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Charisma): make an object shed bright light in a 20-foot radius for 1 hour.",
    },
  ],
  "firbolg magic": [
    {
      name: "Detect Magic",
      minLevel: 1,
      recharge: RestType.shortRest,
      note: "Cast Detect Magic once per short or long rest without a spell slot (Wisdom).",
    },
    {
      name: "Disguise Self",
      minLevel: 1,
      recharge: RestType.shortRest,
      note: "Cast Disguise Self once per short or long rest without a spell slot (Wisdom). You can seem up to 3 feet shorter than normal.",
    },
  ],
  "control air and water": [
    {
      name: "Fog Cloud",
      minLevel: 1,
      note: "Cast Fog Cloud once per long rest without a spell slot (Charisma).",
    },
    {
      name: "Gust of Wind",
      minLevel: 3,
      note: "Cast Gust of Wind once per long rest without a spell slot (Charisma).",
    },
    {
      name: "Wall of Water",
      minLevel: 5,
      note: "Cast Wall of Water once per long rest without a spell slot (Charisma).",
    },
  ],
  // Yuan-ti Pureblood's trait is titled just "Innate Spellcasting".
  "innate spellcasting": [
    {
      name: "Poison Spray",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Charisma): a puff of poison gas, CON save or take poison damage.",
    },
    {
      name: "Animal Friendship",
      minLevel: 1,
      atWill: true,
      note: "Cast at will, targeting snakes only, without a spell slot (Charisma).",
    },
    {
      name: "Suggestion",
      minLevel: 3,
      note: "Cast Suggestion once per long rest without a spell slot (Charisma).",
    },
  ],
  "mingle with the wind": [
    {
      name: "Levitate",
      minLevel: 1,
      note: "Cast Levitate on yourself once per long rest without a spell slot or material components (Constitution).",
    },
  ],
  "merge with stone": [
    {
      name: "Pass Without Trace",
      minLevel: 1,
      note: "Cast Pass Without Trace once per long rest without a spell slot or material components (Constitution).",
    },
  ],
  "reach to the blaze": [
    {
      name: "Produce Flame",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Constitution): a flame in your hand for light or a thrown attack.",
    },
    {
      name: "Burning Hands",
      minLevel: 3,
      note: "Cast Burning Hands once per long rest without a spell slot (Constitution).",
    },
  ],
  "call to the wave": [
    {
      name: "Shape Water",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Constitution): move or reshape a small body of water.",
    },
    {
      name: "Create or Destroy Water",
      minLevel: 3,
      note: "Cast Create or Destroy Water as a 2nd-level spell once per long rest without a spell slot (Constitution).",
    },
  ],
  "githyanki psionics": [
    {
      name: "Mage Hand",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Intelligence): the hand is invisible. No components needed.",
    },
    {
      name: "Jump",
      minLevel: 3,
      note: "Cast Jump once per long rest without a spell slot or components (Intelligence).",
    },
    {
      name: "Misty Step",
      minLevel: 5,
      note: "Cast Misty Step once per long rest without a spell slot or components (Intelligence).",
    },
  ],
  "githzerai psionics": [
    {
      name: "Mage Hand",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Wisdom): the hand is invisible. No components needed.",
    },
    {
      name: "Shield",
      minLevel: 3,
      note: "Cast Shield once per long rest without a spell slot or components (Wisdom).",
    },
    {
      name: "Detect Thoughts",
      minLevel: 5,
      note: "Cast Detect Thoughts once per long rest without a spell slot or components (Wisdom).",
    },
  ],
  "fairy magic": [
    {
      name: "Druidcraft",
      minLevel: 1,
      atWill: true,
      note: "At-will cantrip (Int, Wis, or Cha — chosen with the race): small nature-themed sensory wonders.",
    },
    {
      name: "Faerie Fire",
      minLevel: 3,
      note: "Cast Faerie Fire once per long rest without a spell slot (your chosen ability).",
    },
    {
      name: "Enlarge/Reduce",
      minLevel: 5,
      note: "Cast Enlarge/Reduce once per long rest without a spell slot (your chosen ability).",
    },
  ],
  "duergar magic": [
    {
      name: "Enlarge/Reduce",
      minLevel: 3,
      note: "Cast Enlarge/Reduce (enlarge only) on yourself once per long rest without a spell slot or material components (Intelligence). Not castable in direct sunlight.",
    },
    {
      name: "Invisibility",
      minLevel: 5,
      note: "Cast Invisibility on yourself once per long rest without a spell slot or material components (Intelligence). Not castable in direct sunlight.",
    },
  ],
};

const findPool = (
  char: Character,
  title: string,
): LimitedUseAbility | undefined =>
  char.limitedUseAbilities.find(
    (a) => normalizeTitle(a.info.title) === normalizeTitle(title),
  );

// Create/refresh the pools `klass` should have at its current level.
export function syncClassPools(char: Character, klass: IClass): void {
  // Pre-migration saves may lack the list entirely.
  char.limitedUseAbilities ??= [];
  const oc = Object.values(OfficialClass).find((c) => c === klass.name);
  const pools = [
    ...((oc && CLASS_POOLS[oc]) ?? []),
    ...((klass.subclass && SUBCLASS_POOLS[klass.subclass]) || []),
    ...((klass.subclass && SUBCLASS_ACTION_HOSTS[klass.subclass]) || []),
  ];
  const features = new Set(
    (char.features ?? []).map((f) => normalizeTitle(f.title)),
  );
  for (const pool of pools) {
    if (klass.level < pool.level) continue;
    if (
      pool.requiresFeature &&
      !features.has(normalizeTitle(pool.requiresFeature))
    )
      continue;
    const maxUses = pool.maxUses(klass);
    const recharge = pool.recharge(klass.level);
    // Level-computed mechanics (scaling die/amount) are re-derived like maxUses.
    const mechanics = pool.mechanics?.(klass);
    const eventRecharge = pool.eventRecharge?.(klass);
    const existing = findPool(char, pool.title);
    if (existing) {
      existing.maxUses = maxUses;
      existing.recharge = recharge;
      if (mechanics) existing.mechanics = mechanics;
      if (eventRecharge) existing.eventRecharge = eventRecharge;
      else delete existing.eventRecharge;
      // Backfill for pools granted before save DCs existed.
      if (pool.save && !existing.save) existing.save = pool.save;
    } else {
      char.limitedUseAbilities.push({
        info: {
          title: pool.title,
          titleFormulas: [],
          detail: pool.detail,
          detailFormulas: [],
        },
        maxUses,
        recharge,
        expended: 0,
        ...(mechanics ? { mechanics } : {}),
        ...(eventRecharge ? { eventRecharge } : {}),
        ...(pool.save ? { save: pool.save } : {}),
      });
    }
  }
}

// Create/refresh the racial pools matching any of the given trait titles.
// Use count/recharge are created once (a hand-edit sticks); the level-scaled
// `mechanics` block is re-derived every call. On level-up, pass the
// character's existing pool titles so matching ones refresh in place.
export function syncRacePools(char: Character, traitTitles: string[]): void {
  char.limitedUseAbilities ??= [];
  const totalLevel = char.class.reduce((sum, k) => sum + k.level, 0);
  for (const title of traitTitles) {
    const def = RACE_POOLS[normalizeTitle(title)];
    if (!def) continue;
    // Level-gated pools (an aasimar's 3rd-level transformation) appear on the
    // level-up that reaches them, exactly as innate-spell tiers below do.
    if (totalLevel < (def.minLevel ?? 1)) continue;
    const mechanics = def.mechanics?.(totalLevel);
    const existing = findPool(char, title);
    if (existing) {
      if (mechanics) existing.mechanics = mechanics;
      // Backfill for pools granted before racial save DCs existed; a
      // hand-edited one is left alone, like the use count.
      if (def.save && !existing.save) existing.save = def.save;
      continue;
    }
    char.limitedUseAbilities.push({
      info: {
        title: title.trim(),
        titleFormulas: [],
        detail: def.detail,
        detailFormulas: [],
      },
      maxUses: def.maxUses,
      recharge: def.recharge,
      expended: 0,
      ...(mechanics ? { mechanics } : {}),
      ...(def.save ? { save: def.save } : {}),
    });
  }

  // Racial innate spellcasting: each spell whose minLevel the character has
  // reached becomes its own limited-use ability (at-will cantrips as maxUses-0
  // hosts, the rest once per long rest). New tiers appear as the character
  // levels because `applyClassLevel` passes race feature titles here too.
  for (const title of traitTitles) {
    const innate = RACE_INNATE_SPELLS[normalizeTitle(title)];
    if (!innate) continue;
    for (const spell of innate) {
      if (totalLevel < spell.minLevel) continue;
      if (findPool(char, spell.name)) continue;
      char.limitedUseAbilities.push({
        info: {
          title: spell.name,
          titleFormulas: [],
          detail: spell.note,
          detailFormulas: [],
        },
        maxUses: spell.atWill ? 0 : 1,
        recharge: spell.recharge ?? RestType.longRest,
        expended: 0,
      });
    }
  }
}

// Every pool title a class can be granted, at any level (including its
// subclasses'). Used to keep pool-backed features out of the prose feature
// list — they already appear on the sheet as limited-use pools with their own
// descriptions, so listing them twice just doubles them.
export function poolTitlesFor(className: string): string[] {
  const oc = Object.values(OfficialClass).find((c) => c === className);
  const own = (oc && CLASS_POOLS[oc]) ?? [];
  const sub = Object.values(SUBCLASS_POOLS).flat();
  const hosts = Object.values(SUBCLASS_ACTION_HOSTS).flat();
  return [...own, ...sub, ...hosts].map((p) => p.title);
}
