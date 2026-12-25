import _ from "lodash";
import { FIELD } from "src/lib/data/data-definitions";
import { schemaErrors, unknownKeys } from "src/lib/agent/sheet-schema";
import { Action, updateData } from "src/lib/hooks/reducers/actions";
import reducer from "src/lib/hooks/reducers/reducer";
import { Character } from "src/lib/types";

// Turns a batch of path edits into reducer actions, checking everything the
// receiving browser doesn't: that paths exist, that the old value is still
// what the author saw, and that the result fits the character schema.

export interface SheetEdit {
  path: string;
  value?: unknown;
  // Remove an optional key. Array items are removed by rewriting the array.
  unset?: boolean;
  // The value being replaced. Required by `planEdits` to overwrite anything,
  // unless `fillExpected` is set.
  expect?: unknown;
}

export interface SheetPlan {
  // Problems that can't be confirmed away.
  errors: string[];
  // Keys the model doesn't define and the caller hasn't confirmed.
  unknown: string[];
  // The edits with `expect` filled in from the sheet.
  edits: SheetEdit[];
  // Reverses the batch when sent as edits of its own.
  undo: SheetEdit[];
  actions: Action[];
  before: Character;
  after: Character;
}

export interface PlanOptions {
  fillExpected?: boolean;
  allowUnknown?: string[];
}

// Session codes are credentials for the table, not sheet content.
const OFF_LIMITS: string[] = [FIELD.playSessions];

const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value));

type Lookup = { found: boolean; value?: unknown };

export function lookup(root: unknown, path: string): Lookup {
  let value = root;
  for (const key of path.split(".")) {
    if (
      value === null ||
      typeof value !== "object" ||
      !Object.prototype.hasOwnProperty.call(value, key)
    ) {
      return { found: false };
    }
    value = (value as Record<string, unknown>)[key];
  }
  return { found: true, value };
}

export function readableSheet(character: Character): Partial<Character> {
  const copy: Partial<Character> = { ...character };
  delete copy.playSessions;
  return copy;
}

const show = (value: unknown) => {
  const text = JSON.stringify(value) ?? "(absent)";
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
};

function pathProblem(sheet: Character, edit: SheetEdit): string | undefined {
  const keys = edit.path.split(".");
  const [root] = keys;
  const last = keys[keys.length - 1];
  if (OFF_LIMITS.includes(root)) return `${root} can't be read or edited here`;
  if (!Object.prototype.hasOwnProperty.call(FIELD, root)) {
    return `"${root}" isn't an editable field. Fields: ${Object.keys(FIELD)
      .filter((f) => !OFF_LIMITS.includes(f))
      .join(", ")}`;
  }
  if (keys.length === 1) return undefined;
  const parentPath = keys.slice(0, -1).join(".");
  const parent = lookup(sheet, parentPath);
  if (
    !parent.found ||
    parent.value === null ||
    typeof parent.value !== "object"
  ) {
    return `${parentPath} doesn't exist; set it as a whole object instead`;
  }
  if (Array.isArray(parent.value)) {
    if (!/^(0|[1-9]\d*)$/.test(last) || Number(last) > parent.value.length) {
      return `${parentPath} has ${parent.value.length} items, so "${last}" isn't a valid index`;
    }
    if (edit.unset) {
      return `can't unset an array item; set ${parentPath} to the shorter array`;
    }
    return undefined;
  }
  // `setFieldValue` runs the last key through parseInt.
  const parsed = parseInt(last);
  if (last === "__proto__" || (!isNaN(parsed) && String(parsed) !== last)) {
    return `"${last}" can't be used as a key; set ${parentPath} instead`;
  }
  return undefined;
}

function inverse(sheet: Character, edit: SheetEdit): SheetEdit {
  const { path } = edit;
  const old = lookup(sheet, path);
  if (old.found) {
    return edit.unset
      ? { path, value: old.value }
      : { path, value: old.value, expect: edit.value };
  }
  const parentPath = path.split(".").slice(0, -1).join(".");
  const parent = parentPath ? lookup(sheet, parentPath).value : undefined;
  if (Array.isArray(parent)) {
    return {
      path: parentPath,
      value: parent,
      expect: [...parent, edit.value],
    };
  }
  return { path, unset: true, expect: edit.value };
}

function withoutKeys(character: Character, paths: string[]): Character {
  const copy = structuredClone(character);
  for (const path of paths) {
    const parentPath = path.split(".").slice(0, -1).join(".");
    const parent = parentPath ? lookup(copy, parentPath).value : copy;
    if (_.isPlainObject(parent)) {
      delete (parent as Record<string, unknown>)[path.split(".").pop()!];
    }
  }
  return copy;
}

export function planEdits(
  before: Character,
  requested: SheetEdit[],
  options: PlanOptions = {},
): SheetPlan {
  const errors: string[] = [];
  const edits: SheetEdit[] = [];
  const undo: SheetEdit[] = [];
  const actions: Action[] = [];
  let after = before;

  for (const edit of requested) {
    const { path } = edit;
    const problem = pathProblem(after, edit);
    if (problem) {
      errors.push(`${path}: ${problem}`);
      continue;
    }
    const current = lookup(after, path);
    const hasExpect = "expect" in edit;
    if (
      hasExpect &&
      !(current.found && _.isEqual(current.value, edit.expect))
    ) {
      errors.push(
        `${path}: expected ${show(edit.expect)} but the sheet has ${show(current.value)}`,
      );
      continue;
    }
    if (!hasExpect && current.found && !options.fillExpected) {
      errors.push(
        `${path}: already holds ${show(current.value)}; pass that as "expect" to replace it`,
      );
      continue;
    }
    if (edit.unset && !current.found) {
      errors.push(`${path}: nothing there to unset`);
      continue;
    }
    if (!edit.unset && current.found && _.isEqual(current.value, edit.value)) {
      continue;
    }
    const [root, ...rest] = path.split(".");
    const action = updateData(
      root as FIELD,
      { value: edit.unset ? undefined : edit.value },
      rest.length ? rest.join(".") : undefined,
    );
    edits.push(current.found ? { ...edit, expect: current.value } : edit);
    undo.unshift(inverse(after, edit));
    actions.push(action);
    after = wire(reducer(after, action)!);
  }

  // Only what this batch introduced: a sheet with an old blemish stays editable.
  const alreadyWrong = new Set(schemaErrors(before));
  errors.push(...schemaErrors(after).filter((e) => !alreadyWrong.has(e)));
  const confirmed = [...unknownKeys(before), ...(options.allowUnknown ?? [])];
  const unknown = unknownKeys(withoutKeys(after, confirmed));

  return { errors, unknown, edits, undo, actions, before, after };
}

// One line per changed leaf.
export function describeChanges(
  before: unknown,
  after: unknown,
  path = "",
): string[] {
  if (_.isEqual(before, after)) return [];
  const bothObjects = _.isPlainObject(before) && _.isPlainObject(after);
  const bothArrays = Array.isArray(before) && Array.isArray(after);
  if (!bothObjects && !bothArrays) {
    return [`${path}: ${show(before)} → ${show(after)}`];
  }
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
    describeChanges(a[key], b[key], path ? `${path}.${key}` : key),
  );
}

// Paths from the plan whose value on `sheet` isn't the planned one.
export function notLanded(sheet: Character, plan: SheetPlan): string[] {
  return [...new Set(plan.edits.map((e) => e.path))].filter(
    (path) => !_.isEqual(lookup(sheet, path), lookup(plan.after, path)),
  );
}
