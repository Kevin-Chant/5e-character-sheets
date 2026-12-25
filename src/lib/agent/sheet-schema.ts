import Ajv2019, { ErrorObject, ValidateFunction } from "ajv/dist/2019";
import _ from "lodash";
import schema from "src/schema.json";

// Two passes over the app's generated schema. The loose one is the app's own
// check, which accepts keys it has never heard of; the strict one closes every
// object so a misspelt optional key is reported instead of silently ignored.

// `unevaluatedProperties` (not `additionalProperties`) so the branches of an
// `allOf` can see each other's keys; the branches themselves stay open.
function closeObjects(node: unknown, isAllOfBranch = false): unknown {
  if (Array.isArray(node)) return node.map((entry) => closeObjects(entry));
  if (!_.isPlainObject(node)) return node;
  const source = node as Record<string, unknown>;
  const closed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === "properties" || key === "definitions") {
      closed[key] = Object.fromEntries(
        Object.entries(value as object).map(([k, v]) => [k, closeObjects(v)]),
      );
    } else if (key === "allOf") {
      closed[key] = (value as unknown[]).map((v) => closeObjects(v, true));
    } else {
      closed[key] = closeObjects(value);
    }
  }
  const describesObject = _.isPlainObject(source.properties) || source.allOf;
  if (
    describesObject &&
    !isAllOfBranch &&
    source.additionalProperties === undefined
  ) {
    closed.unevaluatedProperties = false;
  }
  return closed;
}

let validators: { loose: ValidateFunction; strict: ValidateFunction };
function getValidators() {
  if (!validators) {
    const { $schema: _draft07, ...body } = schema as Record<string, unknown>;
    const options = { allErrors: true, strict: false };
    validators = {
      loose: new Ajv2019(options).compile(body),
      strict: new Ajv2019({ ...options, verbose: true }).compile(
        closeObjects(body) as object,
      ),
    };
  }
  return validators;
}

const toPath = (pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~"))
    .join(".");

const describe = (error: ErrorObject) => {
  const allowed = error.params.allowedValues as unknown[] | undefined;
  return `${toPath(error.instancePath) || "(sheet)"} ${error.message}${
    allowed ? ` (${allowed.join(", ")})` : ""
  }`;
};

export function schemaErrors(character: unknown): string[] {
  const { loose } = getValidators();
  if (loose(character)) return [];
  return [...new Set((loose.errors ?? []).map(describe))];
}

// Dot-paths of keys the character model doesn't define.
export function unknownKeys(character: unknown): string[] {
  const { strict } = getValidators();
  if (strict(character)) return [];
  // A union reports each branch's leftovers separately, including keys only a
  // sibling branch defines. The branch that fits best has the fewest.
  const byObject = new Map<string, Map<unknown, string[]>>();
  for (const error of strict.errors ?? []) {
    if (error.keyword !== "unevaluatedProperties") continue;
    const branches = byObject.get(error.instancePath) ?? new Map();
    const keys = branches.get(error.parentSchema) ?? [];
    keys.push(error.params.unevaluatedProperty);
    branches.set(error.parentSchema, keys);
    byObject.set(error.instancePath, branches);
  }
  return [...byObject].flatMap(([pointer, branches]) => {
    const best = [...branches.values()].reduce((a, b) =>
      b.length < a.length ? b : a,
    );
    const parent = toPath(pointer);
    return [...new Set(best)].map((key) => (parent ? `${parent}.${key}` : key));
  });
}
