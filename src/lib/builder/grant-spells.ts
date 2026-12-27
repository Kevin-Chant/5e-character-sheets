import { randomUUID } from "src/lib/browser";
import { Character, IClass, Spell } from "src/lib/types";
import { getCatalogSpell } from "src/lib/spells/spell-catalog";
import { buildSpellFromCatalog } from "src/lib/spells/spell-adapter";
import { isPreparedCaster } from "src/lib/rules";
import { optionSpellIndicesAt } from "src/lib/builder/chosen-options";
import {
  getSubclassByName,
  subclassSpellIndicesAt,
} from "src/lib/builder/subclasses";
import { FEATS } from "src/lib/data/feats";

const nameKey = (name: string) => name.trim().toLowerCase();

/**
 * Push a catalog spell (by index) into the right `character.spells` bucket,
 * attributed to `className` when the character has it.
 *
 * Own module to avoid `level-grants.ts` and the level-up wizard importing
 * each other.
 */
export function addCatalogSpell(
  char: Character,
  index: string,
  className: string,
  alwaysPrepared = false,
): void {
  const entry = getCatalogSpell(index);
  if (!entry) return;
  // Spells reference classes by id, not name; fall back to the first class.
  const classId =
    char.class.find((c) => c.name === className)?.id ??
    char.class[0]?.id ??
    randomUUID();
  const spell: Spell = buildSpellFromCatalog(entry, classId);
  // Only a prepared caster has an allowance for this to sit outside; for a
  // known caster an expanded list is still a list of spells to learn.
  if (alwaysPrepared && entry.level > 0 && isPreparedCaster(className)) {
    spell.alwaysPrepared = true;
    spell.prepared = true;
  }
  const bucket = (char.spells[entry.level as keyof typeof char.spells] ??= []);
  bucket.push(spell);
}

/**
 * Like `addCatalogSpell`, but a no-op if the spell is already in its bucket.
 * For sub-choice spell grants (a Land druid's terrain spells) that are
 * re-evaluated on every level-up.
 */
export function addCatalogSpellOnce(
  char: Character,
  index: string,
  className: string,
  alwaysPrepared = false,
): void {
  const entry = getCatalogSpell(index);
  if (!entry) return;
  const bucket = char.spells[entry.level as keyof typeof char.spells] ?? [];
  // A prepared caster is owed the spell as this class's own, so another class
  // already having it doesn't count.
  const classId = isPreparedCaster(className)
    ? char.class.find((c) => c.name === className)?.id
    : undefined;
  const existing = bucket.find(
    (s) =>
      nameKey(s.info.title) === nameKey(entry.name) &&
      (!classId || s.spellcastingClass === classId),
  );
  if (existing) return;
  addCatalogSpell(char, index, className, alwaysPrepared);
}

// Names of the leveled spells a prepared caster always has ready, as far as the
// sheet records why: subclass, a sub-choice (a Land druid's terrain), or a feat.
export function alwaysPreparedNames(
  char: Character,
  klass: IClass,
): Set<string> {
  if (!isPreparedCaster(klass.name)) return new Set();
  const classIndex = klass.name.toLowerCase();
  const features = new Set(char.features.map((f) => nameKey(f.title)));
  const indices = [
    ...(getSubclassByName(classIndex, klass.subclass)?.grants?.spellIndices ??
      []),
    ...subclassSpellIndicesAt(classIndex, klass.subclass, klass.level),
    ...optionSpellIndicesAt(char.chosenOptions ?? [], klass.name, klass.level),
    ...FEATS.filter((feat) => features.has(nameKey(feat.name))).flatMap(
      (feat) => feat.grants?.fixedSpells ?? [],
    ),
  ];
  return new Set(
    indices.flatMap((index) => {
      const entry = getCatalogSpell(index);
      return entry && entry.level > 0 ? [nameKey(entry.name)] : [];
    }),
  );
}

// Marks those spells wherever they already sit on the sheet, however they got
// there. An explicit `false` is the player's own answer and is left alone.
// Returns whether anything changed.
export function markAlwaysPrepared(char: Character): boolean {
  let changed = false;
  for (const klass of char.class) {
    const names = alwaysPreparedNames(char, klass);
    if (names.size === 0) continue;
    for (const [level, spells] of Object.entries(char.spells)) {
      if (Number(level) === 0) continue;
      for (const spell of spells ?? []) {
        if (
          spell.alwaysPrepared !== undefined ||
          spell.spellcastingClass !== klass.id ||
          !names.has(nameKey(spell.info.title))
        )
          continue;
        spell.alwaysPrepared = true;
        spell.prepared = true;
        changed = true;
      }
    }
  }
  return changed;
}
