import { describe, expect, it } from "vitest";
import { EMPTY_ENCOUNTER, setImage } from "src/lib/play/encounter";
import { encounterForTable } from "src/lib/play/connection";
import { bumpRevision, mergeEncounter } from "src/lib/play/session";
import { bounded, FITTED, zoomed } from "src/lib/play/pan-zoom";
import { fitWithin, readSharedImage } from "./shared-image";

const MAP = { id: "a".repeat(32), width: 800, height: 600 };
const OLD = { ...MAP, id: "b".repeat(32) };

describe("the image on the shared encounter", () => {
  it("survives somebody else's write crossing it", () => {
    const dm = bumpRevision(setImage(EMPTY_ENCOUNTER, MAP), "dm");
    const player = bumpRevision(bumpRevision(EMPTY_ENCOUNTER, "p"), "p");
    expect(mergeEncounter(player, dm).image).toEqual(MAP);
    expect(mergeEncounter(dm, player).image).toEqual(MAP);
  });

  it("comes down for everyone when the DM stops showing it", () => {
    const shown = setImage(EMPTY_ENCOUNTER, MAP);
    const stopped = setImage(shown, undefined);
    expect(mergeEncounter(shown, stopped).image).toBeUndefined();
  });

  it("isn't brought to a table by somebody joining from another", () => {
    const elsewhere = setImage(setImage(EMPTY_ENCOUNTER, MAP), OLD);
    const room = setImage(EMPTY_ENCOUNTER, MAP);
    expect(
      mergeEncounter(elsewhere, room, { adopt: true, clientId: "p" }).image,
    ).toEqual(MAP);
    expect(
      encounterForTable(
        elsewhere,
        undefined,
        { kind: "host", reopening: false },
        { sharing: "exact", hideDeathSaves: false },
      ).image,
    ).toBeUndefined();
  });

  it("is ignored unless its id is one the sidecar could have given", () => {
    expect(readSharedImage(MAP)).toEqual(MAP);
    expect(readSharedImage({ ...MAP, id: "../../elsewhere" })).toBeUndefined();
    expect(readSharedImage(undefined)).toBeUndefined();
  });
});

describe("fitWithin", () => {
  it("shrinks to the longer side and never enlarges", () => {
    expect(fitWithin(5000, 2500, 2560)).toEqual({ width: 2560, height: 1280 });
    expect(fitWithin(300, 200, 2560)).toEqual({ width: 300, height: 200 });
  });
});

describe("panning and zooming", () => {
  const half = { x: 500, y: 400 };

  it("keeps the point under the cursor where it was", () => {
    const at = { x: 100, y: -50 };
    const view = zoomed(FITTED, 2, at, half);
    // The image point that sat at `at`, mapped through the new view.
    expect(at.x * view.scale + view.x).toBeCloseTo(at.x);
    expect(at.y * view.scale + view.y).toBeCloseTo(at.y);
  });

  it("can't be dragged away or shrunk below the frame", () => {
    expect(bounded({ x: 9999, y: -9999, scale: 2 }, half)).toEqual({
      x: 500,
      y: -400,
      scale: 2,
    });
    expect(zoomed(FITTED, 0.1, { x: 0, y: 0 }, half).scale).toBe(1);
  });
});
