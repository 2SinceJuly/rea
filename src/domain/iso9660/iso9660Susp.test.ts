import { expect, it } from "vitest";

import { parseSuspArea, suspDeclared, suspRockRidge } from "./iso9660Susp.js";

const nm = (name: string, flags = 0): Buffer => {
  const bytes = Buffer.from(name, "latin1");
  const entry = Buffer.alloc(5 + bytes.length);
  entry.write("NM", 0, "latin1");
  entry[2] = 5 + bytes.length;
  entry[3] = 1;
  entry[4] = flags;
  bytes.copy(entry, 5);
  return entry;
};

const ST = Buffer.from([0x53, 0x54, 4, 1]);

it("joins NM entries split across a name", () => {
  const area = parseSuspArea(Buffer.concat([nm("installer-"), nm("notes.txt"), ST]), 0);
  expect(area).toMatchObject({ named: true, limitations: [] });
  expect(area.nameBytes.toString()).toBe("installer-notes.txt");
});

it("opens an alternate name with only its NM entry, without SP", () => {
  const area = Buffer.concat([nm("long name.txt"), ST]);
  expect(suspRockRidge(area)).toBe(true);
  expect(suspDeclared(area)).toBe(false);
});

it("reports an overrunning entry and stops there", () => {
  // The NM entry declares 13 bytes but only 6 are present.
  const truncated = nm("name!").subarray(0, 6);
  const area = parseSuspArea(Buffer.concat([truncated]), 100);
  expect(area.limitations).toEqual([{ kind: "overrun", offset: 100 }]);
  expect(area.named).toBe(false);
});

it("reports . and .. alternate names as naming no member", () => {
  const area = parseSuspArea(Buffer.concat([nm("x", 0x02), ST]), 7);
  expect(area).toMatchObject({ named: false });
  expect(area.limitations).toEqual([{ kind: "unnamedAlternate", offset: 7 }]);
});
