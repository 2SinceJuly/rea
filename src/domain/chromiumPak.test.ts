import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

import {
  chromiumPakCodec,
  hasChromiumPakLayout,
  parseChromiumPakHeader,
} from "./chromiumPak.js";
import {
  chromiumPak,
  chromiumPakMetadata,
  chromiumPakRows,
} from "./chromiumPak.fixture.js";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const sample = () =>
  chromiumPak({
    resources: [
      { id: 10, bytes: bytes("resources") },
      { id: 30, bytes: bytes("second") },
    ],
    aliases: [
      { id: 20, resourceId: 10 },
      { id: 99, resourceId: 30 },
    ],
  });

describe("Chromium data pack layout", () => {
  it("places the first resource exactly where the tables end", () => {
    const pak = sample();
    const header = parseChromiumPakHeader(pak, pak.length);
    const tableBytes =
      header.headerBytes +
      (header.resourceCount + 1) * 6 +
      header.aliasCount * 4;
    const metadata = chromiumPakMetadata(pak);
    expect(metadata).toMatchObject({
      kind: "chromium-pak",
      version: 5,
      encoding: "binary",
      resource_count: 2,
      alias_count: 2,
      data_offset: tableBytes,
      layout: "v5",
    });
    expect(metadata.table).toEqual({ offset: 0, length: tableBytes });
  });

  it("records each resource and alias as its stored range", () => {
    const pak = sample();
    const rows = chromiumPakRows(pak);
    expect(rows.map((row) => row.path)).toEqual([
      "resources/10.stored",
      "aliases/20.stored",
      "resources/30.stored",
      "aliases/99.stored",
    ]);
    expect(rows[0]).toMatchObject({
      role: "resource",
      resource_id: 10,
      alias_of: null,
      length: 9,
    });
    expect(rows[1]).toMatchObject({
      role: "alias",
      resource_id: 20,
      alias_of: 10,
      length: 9,
    });
    expect(rows[1]?.offset).toBe(rows[0]?.offset);
    expect(rows[3]).toMatchObject({
      role: "alias",
      resource_id: 99,
      alias_of: 30,
    });
  });

  it("names the codec from a resource's leading bytes without decoding", () => {
    const gzip = Buffer.from([0x1f, 0x8b, 0x08, 0x00]);
    const zstd = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00]);
    const brotli = Buffer.from([
      0x1e, 0x9b, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff,
    ]);
    const pak = chromiumPak({
      resources: [
        { id: 1, bytes: gzip },
        { id: 2, bytes: zstd },
        { id: 3, bytes: brotli },
        { id: 4, bytes: bytes("plain") },
      ],
    });
    const rows = chromiumPakRows(pak);
    expect(rows.map((row) => row.codec)).toEqual([
      "gzip",
      "zstd",
      "brotli",
      "none",
    ]);
    expect(rows[2]?.declared_size).toBe(5);
  });

  it("has no magic of its own: codec detection is a prefix test", () => {
    expect(chromiumPakCodec(Buffer.from([0x1f, 0x8b]))).toBe("gzip");
    expect(chromiumPakCodec(Buffer.from([0x1e, 0x9b]))).toBe("brotli");
    expect(chromiumPakCodec(Buffer.from([0x28, 0xb5, 0x2f, 0xfd]))).toBe(
      "zstd",
    );
    expect(chromiumPakCodec(Buffer.from("hello"))).toBe("none");
  });
});

describe("Chromium data pack version 4", () => {
  it("reads a version 4 header with no alias table", () => {
    const pak = chromiumPak({
      version: 4,
      encoding: "utf16",
      resources: [{ id: 5, bytes: bytes("payload") }],
    });
    const header = parseChromiumPakHeader(pak, pak.length);
    expect(header).toMatchObject({
      version: 4,
      layout: "v4",
      encoding: "utf16",
      aliasCount: 0,
    });
    expect(chromiumPakMetadata(pak)).toMatchObject({
      version: 4,
      alias_count: 0,
      layout: "v4",
    });
    expect(chromiumPakRows(pak)).toMatchObject([
      { role: "resource", resource_id: 5, length: 7 },
    ]);
  });
});

describe("Chromium data pack recognition", () => {
  it("accepts a pack by its table layout", () => {
    expect(hasChromiumPakLayout(sample())).toBe(true);
    expect(
      hasChromiumPakLayout(
        chromiumPak({ version: 4, resources: [{ id: 1, bytes: bytes("x") }] }),
      ),
    ).toBe(true);
  });

  it("accepts the 18-byte empty locale pack Chromium ships", () => {
    // A real `af_FEMININE.lproj/locale.pak`: version 5, no resources, no
    // aliases, and a zero sentinel. Every Chromium build ships many of these.
    const empty = Buffer.from("050000000100000000000000000012000000", "hex");
    expect(hasChromiumPakLayout(empty)).toBe(true);
    const header = parseChromiumPakHeader(empty, empty.length);
    const layout = chromiumPakRows(empty);
    expect(header.resourceCount).toBe(0);
    expect(layout).toHaveLength(0);
  });

  it("rejects bytes whose first offset does not equal the table end", () => {
    const pak = sample();
    pak.writeUInt32LE(0, 14); // first resource offset, header 12 + 2
    expect(hasChromiumPakLayout(pak)).toBe(false);
  });

  it("rejects a version that is neither 4 nor 5", () => {
    const pak = sample();
    pak.writeUInt32LE(6, 0);
    expect(hasChromiumPakLayout(pak)).toBe(false);
  });
});

describe("Chromium data pack refuses a pack its loader would refuse", () => {
  it("refuses decreasing resource offsets", () => {
    const pak = sample();
    // Overwrite the first resource offset (12 + 2) to a value past the second.
    const secondOffset = pak.readUInt32LE(12 + 6 + 2);
    pak.writeUInt32LE(secondOffset + 1, 14);
    // Keep the recognition layout intact, then expect the loader check to fail.
    expect(() => chromiumPakRows(pak)).toThrow(/offsets must not decrease/);
  });

  it("refuses an alias that names a missing resource position", () => {
    const pak = sample();
    const aliasBase = 12 + (2 + 1) * 6;
    pak.writeUInt16LE(9, aliasBase + 2);
    expect(() => chromiumPakRows(pak)).toThrow(/past the 2 resource entries/);
  });

  it("refuses an entry that points past the file end", () => {
    const pak = sample();
    // The sentinel offset is at 12 + 2*6.
    pak.writeUInt32LE(pak.length + 8, 12 + 2 * 6 + 2);
    expect(() => chromiumPakRows(pak)).toThrow(/past the .*byte file/);
  });
});

describe("Chromium data pack golden file", () => {
  // A genuine `chrome_100_percent.pak` written by the Electron Framework
  // bundled with Visual Studio Code: 164 resources and 52 aliases.
  it("reads a real Electron pack's structure", async () => {
    const real = await readFile(
      new URL(
        "../../tests/fixtures/chromiumPak/vscode_chrome_100_percent.pak",
        import.meta.url,
      ),
    );
    expect(hasChromiumPakLayout(real)).toBe(true);
    const header = parseChromiumPakHeader(real, real.length);
    expect(header).toMatchObject({
      version: 5,
      resourceCount: 164,
      aliasCount: 52,
    });
    const metadata = chromiumPakMetadata(real);
    expect(metadata.resource_count).toBe(header.resourceCount);
    const rows = chromiumPakRows(real);
    expect(rows).toHaveLength(header.resourceCount + header.aliasCount);
    expect(rows.filter((row) => row.role === "resource")).toHaveLength(164);
    expect(rows.filter((row) => row.role === "alias")).toHaveLength(52);
    for (const row of rows) {
      expect(row.offset).toBeGreaterThanOrEqual(metadata.data_offset);
      expect(row.offset + row.length).toBeLessThanOrEqual(real.length);
    }
  });
});
