import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { parseArgs } from "util";
import { openSheet } from "src/lib/agent/sheet-client";
import {
  describeChanges,
  lookup,
  planEdits,
  readableSheet,
  SheetEdit,
} from "src/lib/agent/sheet-edits";
import { DEFAULT_LIVE_EDIT_HOST } from "src/lib/hooks/use-settings";
import { CURRENT_SCHEMA_VERSION } from "src/lib/migrations/version";
import { extractSessionCode, isValidSessionCode } from "src/lib/play/session";

export const USAGE = `Read and edit a character sheet through its live session.

  sheet read <uuid|link> [path]
  sheet diff <uuid|link> <edits.json|-> [--out plan.json]
  sheet set  <uuid|link> <edits.json|->
  sheet set  <uuid|link> <path> <json> [--expect <json>]

An edits file is [{"path", "value" | "unset": true, "expect"}]. Replacing a
value requires "expect" (what it holds now); "diff --out" fills it in.
"set" saves an edits file that reverses it, and prints where.

  --allow-unknown <path>  confirm one key the character model doesn't define
                          (repeatable)
  --host <url>            sharing host (default ${DEFAULT_LIVE_EDIT_HOST})
  --name <name>           name shown to the others in the session

Exit codes: 0 done, 1 refused or failed (nothing sent), 2 bad usage,
3 sent but not confirmed.`;

// Not `console`: the launcher mutes it because autobahn logs there.
const print = (text: string) => process.stdout.write(`${text}\n`);
const complain = (text: string) => process.stderr.write(`${text}\n`);

class UsageError extends Error {}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(
      `${what} isn't valid JSON (a string needs its own quotes: '"like this"')`,
    );
  }
}

export function parseEdits(raw: unknown): SheetEdit[] {
  const valid =
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every(
      (e) =>
        e &&
        typeof e === "object" &&
        typeof e.path === "string" &&
        (e.unset === undefined || e.unset === true) &&
        "value" in e !== (e.unset === true) &&
        Object.keys(e).every((k) =>
          ["path", "value", "unset", "expect"].includes(k),
        ),
    );
  if (!valid) {
    throw new UsageError(
      'Edits must be a non-empty array of {"path", "value" or "unset": true, "expect"?}',
    );
  }
  return raw as SheetEdit[];
}

function writeJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}

async function run(argv: string[], undoDir: string): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        out: { type: "string" },
        expect: { type: "string" },
        host: { type: "string", default: DEFAULT_LIVE_EDIT_HOST },
        name: { type: "string", default: "Claude" },
        "allow-unknown": { type: "string", multiple: true, default: [] },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    print(USAGE);
    return 0;
  }
  const [command, id, target, inline, ...extra] = positionals;
  if (!["read", "diff", "set"].includes(command) || !id || extra.length) {
    throw new UsageError("Expected read, diff or set, then a sheet");
  }
  const uuid = extractSessionCode(id);
  if (!isValidSessionCode(uuid)) {
    throw new UsageError(`"${id}" has no character uuid in it`);
  }
  if (inline !== undefined && command !== "set") {
    throw new UsageError(`Too many arguments for ${command}`);
  }
  if (values.expect !== undefined && inline === undefined) {
    throw new UsageError("--expect only goes with set <path> <json>");
  }
  if (values.out !== undefined && command !== "diff") {
    throw new UsageError("--out only goes with diff");
  }

  let requested: SheetEdit[] = [];
  if (command !== "read") {
    if (!target) throw new UsageError(`${command} needs edits`);
    if (inline !== undefined) {
      const edit: SheetEdit = {
        path: target,
        value: parseJson(inline, "The value"),
      };
      if (values.expect !== undefined) {
        edit.expect = parseJson(values.expect, "--expect");
      }
      requested = [edit];
    } else {
      let text;
      try {
        text = readFileSync(target === "-" ? 0 : target, "utf8");
      } catch {
        throw new UsageError(`Can't read an edits file at ${target}`);
      }
      requested = parseEdits(parseJson(text, target));
    }
  }

  const sheet = await openSheet({
    host: values.host!.replace(/\/$/, ""),
    uuid,
    name: values.name!,
  });
  try {
    const before = await sheet.read();

    if (command === "read") {
      const readable = readableSheet(before);
      const found = target
        ? lookup(readable, target)
        : { found: true, value: readable };
      if (!found.found) {
        complain(`Nothing at ${target}`);
        return 1;
      }
      print(JSON.stringify(found.value, null, 2));
      return 0;
    }

    if (before.schemaVersion !== CURRENT_SCHEMA_VERSION) {
      complain(
        `The sheet is on schema ${before.schemaVersion} and this checkout is on ${CURRENT_SCHEMA_VERSION}. Use the checkout that matches the app hosting it.`,
      );
      return 1;
    }

    const plan = planEdits(before, requested, {
      fillExpected: command === "diff",
      allowUnknown: values["allow-unknown"],
    });
    const changes = describeChanges(plan.before, plan.after);
    if (changes.length) print(changes.join("\n"));
    if (plan.errors.length) {
      complain(`Refused:\n  ${plan.errors.join("\n  ")}`);
    }
    if (plan.unknown.length) {
      complain(
        `The character model doesn't define these keys, so the app will ignore them. If they're typos, fix them. If you meant them, repeat with:\n  ${plan.unknown
          .map((path) => `--allow-unknown ${JSON.stringify(path)}`)
          .join(" ")}`,
      );
    }
    if (plan.errors.length || plan.unknown.length) {
      complain("Nothing was sent.");
      return 1;
    }
    if (!plan.actions.length) {
      print("No changes.");
      return 0;
    }

    if (command === "diff") {
      if (values.out) {
        writeJson(values.out, plan.edits);
        print(`Plan written to ${resolve(values.out)}`);
      }
      return 0;
    }

    // Written before sending, so a crash mid-send still leaves a way back.
    const undoFile = resolve(undoDir, `${uuid}-${Date.now()}.json`);
    writeJson(undoFile, plan.undo);
    let missing: string[];
    try {
      missing = await sheet.send(plan);
    } catch (error) {
      complain((error as Error).message);
      missing = plan.edits.map((e) => e.path);
    }
    print(`Undo: sheet set ${uuid} ${undoFile}`);
    if (missing.length) {
      complain(
        `Sent, but couldn't confirm: ${missing.join(", ")}. Read the sheet before trying again.`,
      );
      return 3;
    }
    print("Confirmed on the host's sheet.");
    return 0;
  } finally {
    await sheet.close();
  }
}

export async function main(argv: string[], undoDir: string): Promise<number> {
  try {
    return await run(argv, undoDir);
  } catch (error) {
    complain((error as Error).message);
    if (!(error instanceof UsageError)) return 1;
    complain(`\n${USAGE}`);
    return 2;
  }
}
