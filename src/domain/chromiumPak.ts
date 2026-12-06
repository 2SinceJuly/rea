import type {
  ChromiumPakCodec,
  ChromiumPakEntryMetadata,
  ChromiumPakMetadata,
} from "./formatMetadata/chromiumPakMetadata.js";
import { BinaryReader } from "./binaryContainer.js";
import {
  malformedInput,
  ParseFailureError,
  truncatedInput,
  unrecognizedInput,
} from "./parseFailure.js";

/**
 * Chromium data packs (`.pak`): the resource bundles every Chromium, Electron
 * and CEF application ships next to its executable. The format has no magic
 * number, only a leading u32 version, so it is recognised from the writer's
 * table layout rather than a signature. The layout is defined by Chromium's
 * own loader (`ui/base/resource/data_pack.cc`); the checks below are the ones
 * that loader applies. All integers are little-endian.
 *
 * Version 4 header (9 bytes): u32 version, u32 resource_count, u8 encoding.
 * Version 5 header (12 bytes): u32 version, u8 encoding, 3 pad, u16
 * resource_count, u16 alias_count.
 *
 * The resource table holds `resource_count + 1` `Entry` records (6 bytes:
 * u16 resource_id, u32 file_offset); the extra record's offset is the end of
 * the last resource. Version 5 then stores `alias_count` `Alias` records
 * (4 bytes: u16 resource_id, u16 entry_index), where `entry_index` is a
 * position into the resource table. The first resource's bytes start exactly
 * where the tables end.
 *
 * Nothing here decodes, decompresses or maps resource IDs to grit names.
 */
export const CHROMIUM_PAK_FORMAT = "chromium-pak";

const VERSION_4 = 4;
const VERSION_5 = 5;
const HEADER_V4_BYTES = 9;
const HEADER_V5_BYTES = 12;
const ENTRY_BYTES = 6;
const ALIAS_BYTES = 4;

/** Encoding byte values from Chromium's `DataPack::TextEncodingType`. */
const ENCODINGS = ["utf8", "utf16", "binary"] as const;

/** The six bytes a brotli resource stores before its compressed stream. */
const BROTLI_HEADER_BYTES = 8;

/** gzip: `1f 8b`. */
const gzipMagic = (prefix: Uint8Array): boolean =>
  prefix.length >= 2 && prefix[0] === 0x1f && prefix[1] === 0x8b;

/** Brotli, as grit writes it: `1e 9b` then a six-byte little-endian size. */
const brotliMagic = (prefix: Uint8Array): boolean =>
  prefix.length >= 2 && prefix[0] === 0x1e && prefix[1] === 0x9b;

/** The zstd frame magic, little-endian. */
const zstdMagic = (prefix: Uint8Array): boolean =>
  prefix.length >= 4 &&
  prefix[0] === 0x28 &&
  prefix[1] === 0xb5 &&
  prefix[2] === 0x2f &&
  prefix[3] === 0xfd;

/**
 * The codec Chromium's `resource_bundle.cc` detects from a resource's leading
 * bytes. gzip first, then brotli, then zstd, as that loader orders them.
 */
export const chromiumPakCodec = (prefix: Uint8Array): ChromiumPakCodec =>
  gzipMagic(prefix)
    ? "gzip"
    : brotliMagic(prefix)
      ? "brotli"
      : zstdMagic(prefix)
        ? "zstd"
        : "none";

/**
 * The size a brotli resource declares in the six bytes after its magic, as
 * `GetBrotliDecompressSize` reads it; null unless the leading bytes carry it.
 */
const brotliDeclaredSize = (prefix: Uint8Array): number | null => {
  if (prefix.length < BROTLI_HEADER_BYTES || !brotliMagic(prefix)) return null;
  let size = 0;
  for (let index = 0; index < 6; index += 1)
    size += (prefix[2 + index] ?? 0) * 2 ** (index * 8);
  return size;
};

export interface ChromiumPakHeader {
  readonly version: 4 | 5;
  readonly layout: "v4" | "v5";
  readonly encoding: ChromiumPakMetadata["encoding"];
  readonly resourceCount: number;
  readonly aliasCount: number;
  readonly headerBytes: number;
}

/** Little-endian, range-checked reads over caller-sized bytes. */
const reader = (bytes: Uint8Array): BinaryReader =>
  new BinaryReader(
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    true,
    CHROMIUM_PAK_FORMAT,
  );

/**
 * Decode the fixed header from the file's leading bytes.
 * @throws ParseFailureError when the version is not 4 or 5, the encoding byte
 * is outside Chromium's table, or the header ends early.
 */
export const parseChromiumPakHeader = (
  bytes: Uint8Array,
  fileSize: number,
): ChromiumPakHeader => {
  if (bytes.length < 4)
    throw unrecognizedInput(
      CHROMIUM_PAK_FORMAT,
      "The file is shorter than a four-byte version word.",
      { offset: 0, field: "version" },
    );
  const data = reader(bytes);
  const version = data.u32(0);
  const layout = version === VERSION_4 ? "v4" : "v5";
  const headerBytes = layout === "v4" ? HEADER_V4_BYTES : HEADER_V5_BYTES;
  if (version !== VERSION_4 && version !== VERSION_5)
    throw unrecognizedInput(
      CHROMIUM_PAK_FORMAT,
      `Leading word ${String(version)} is not data-pack version 4 or 5.`,
      { offset: 0, field: "version" },
    );
  if (fileSize < headerBytes || bytes.length < headerBytes)
    throw truncatedInput(
      CHROMIUM_PAK_FORMAT,
      `A version ${String(version)} header needs ${String(headerBytes)} bytes; the file has ${String(fileSize)}.`,
      {
        offset: 0,
        field: "header",
        extent: { availableBytes: fileSize, requiredBytes: headerBytes },
      },
    );
  const encoding = data.u8(layout === "v4" ? 8 : 4);
  const resourceCount = layout === "v4" ? data.u32(4) : data.u16(8);
  const aliasCount = layout === "v5" ? data.u16(10) : 0;
  const name = ENCODINGS[encoding];
  if (name === undefined)
    throw malformedInput(
      CHROMIUM_PAK_FORMAT,
      `Encoding byte ${String(encoding)} is not one Chromium's loader accepts (0 utf8, 1 utf16, 2 binary).`,
      { offset: layout === "v4" ? 8 : 4, field: "encoding" },
    );
  return {
    version: version === VERSION_4 ? VERSION_4 : VERSION_5,
    layout,
    encoding: name,
    resourceCount,
    aliasCount,
    headerBytes,
  };
};

/** The byte length of the header and both index tables. */
export const chromiumPakTableBytes = (header: ChromiumPakHeader): number =>
  header.headerBytes +
  (header.resourceCount + 1) * ENTRY_BYTES +
  header.aliasCount * ALIAS_BYTES;

/**
 * Whether leading bytes carry the writer's table layout: a version 4 or 5
 * header whose first resource offset places the data exactly after the tables,
 * without a signature of another format. A pack with no resources is placed by
 * its sentinel offset instead. This is the recognition test the issue names,
 * and it never reads past `prefix`.
 */
export const hasChromiumPakLayout = (prefix: Uint8Array): boolean => {
  let header: ChromiumPakHeader;
  try {
    header = parseChromiumPakHeader(prefix, prefix.length);
  } catch (cause: unknown) {
    if (cause instanceof ParseFailureError) return false;
    throw cause;
  }
  const tables = chromiumPakTableBytes(header);
  if (tables > prefix.length) return false;
  const data = reader(prefix);
  if (header.resourceCount > 0)
    return data.u32(header.headerBytes + 2) === tables;
  // Without resources the writer still records a sentinel offset at value 0;
  // an empty pack has no trailing bytes beyond its tables, so any nonzero tail
  // is another format.
  const sentinel = data.u32(header.headerBytes + 2);
  return sentinel === 0 || sentinel === tables;
};

export interface ChromiumPakRegion {
  readonly path: string;
  readonly offset: number;
  readonly length: number;
  readonly metadata: ChromiumPakEntryMetadata;
}

export interface ChromiumPakLayout {
  readonly metadata: ChromiumPakMetadata;
  readonly regions: readonly ChromiumPakRegion[];
  readonly limitations: readonly string[];
}

/**
 * Describe each resource and alias as its stored byte range, applying the
 * checks Chromium's loader applies: every entry offset is within the file,
 * offsets do not decrease, and every alias names an existing resource entry.
 *
 * `entries` is the whole resource table including the sentinel; `aliases` is
 * the alias table, empty for version 4. `codecPrefixes` maps a resource table
 * position to the leading bytes read from its stored range, used only to name
 * the codec and, for brotli, its declared size; nothing is decompressed.
 *
 * @throws ParseFailureError when a loader check fails, so a corrupt pack is
 * refused rather than guessed at.
 */
export const parseChromiumPakLayout = (
  header: ChromiumPakHeader,
  entries: Uint8Array,
  aliases: Uint8Array,
  fileSize: number,
  codecPrefixes: ReadonlyMap<number, Uint8Array>,
): ChromiumPakLayout => {
  const count = header.resourceCount;
  const need = (count + 1) * ENTRY_BYTES;
  if (entries.length < need)
    throw truncatedInput(
      CHROMIUM_PAK_FORMAT,
      `The resource table needs ${String(need)} bytes for ${String(count)} entries and their sentinel; ${String(entries.length)} were read.`,
      {
        offset: header.headerBytes,
        field: "resource_table",
        extent: { availableBytes: entries.length, requiredBytes: need },
      },
    );
  const data = reader(entries);
  const entryAt = (index: number): { id: number; offset: number } => ({
    id: data.u16(index * ENTRY_BYTES),
    offset: data.u32(index * ENTRY_BYTES + 2),
  });
  // Every entry, including the sentinel, is within the file.
  for (let index = 0; index <= count; index += 1) {
    const { offset } = entryAt(index);
    if (offset > fileSize)
      throw truncatedInput(
        CHROMIUM_PAK_FORMAT,
        `Resource table entry ${String(index)} points to ${String(offset)}, past the ${String(fileSize)}-byte file.`,
        {
          offset: header.headerBytes + index * ENTRY_BYTES + 2,
          field: "file_offset",
          extent: { availableBytes: fileSize, requiredBytes: offset },
        },
      );
  }
  // Entries are ordered by offset.
  for (let index = 0; index < count; index += 1) {
    if (entryAt(index).offset > entryAt(index + 1).offset)
      throw malformedInput(
        CHROMIUM_PAK_FORMAT,
        `Resource table entry ${String(index)} starts after entry ${String(index + 1)}; offsets must not decrease.`,
        {
          offset: header.headerBytes + index * ENTRY_BYTES + 2,
          field: "file_offset",
        },
      );
  }
  // Every alias resolves to an existing resource table position.
  const aliasBytesNeeded = header.aliasCount * ALIAS_BYTES;
  if (aliases.length < aliasBytesNeeded)
    throw truncatedInput(
      CHROMIUM_PAK_FORMAT,
      `The alias table needs ${String(aliasBytesNeeded)} bytes for ${String(header.aliasCount)} aliases; ${String(aliases.length)} were read.`,
      {
        offset: header.headerBytes + (count + 1) * ENTRY_BYTES,
        field: "alias_table",
        extent: {
          availableBytes: aliases.length,
          requiredBytes: aliasBytesNeeded,
        },
      },
    );
  const aliasData = header.aliasCount === 0 ? undefined : reader(aliases);
  const aliasesByTarget = new Map<number, number[]>();
  if (aliasData !== undefined) {
    for (let index = 0; index < header.aliasCount; index += 1) {
      const aliasId = aliasData.u16(index * ALIAS_BYTES);
      const target = aliasData.u16(index * ALIAS_BYTES + 2);
      if (target >= count)
        throw malformedInput(
          CHROMIUM_PAK_FORMAT,
          `Alias ${String(aliasId)} names resource table position ${String(target)}, past the ${String(count)} resource entries.`,
          {
            offset:
              header.headerBytes +
              (count + 1) * ENTRY_BYTES +
              index * ALIAS_BYTES,
            field: "entry_index",
          },
        );
      const list = aliasesByTarget.get(target);
      if (list === undefined) aliasesByTarget.set(target, [aliasId]);
      else list.push(aliasId);
    }
  }
  const dataOffset = chromiumPakTableBytes(header);
  const regions: ChromiumPakRegion[] = [];
  const limitations: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const { id, offset } = entryAt(index);
    const length = entryAt(index + 1).offset - offset;
    const prefix = codecPrefixes.get(index) ?? new Uint8Array(0);
    const codec = chromiumPakCodec(prefix);
    const declaredSize = codec === "brotli" ? brotliDeclaredSize(prefix) : null;
    const metadata: ChromiumPakEntryMetadata = {
      kind: "chromium-pak-entry",
      role: "resource",
      resource_id: id,
      alias_of: null,
      codec,
      declared_size: declaredSize,
      occupies_table_index: index,
    };
    regions.push({
      path: `resources/${String(id)}.stored`,
      offset,
      length,
      metadata,
    });
    for (const aliasId of aliasesByTarget.get(index) ?? [])
      regions.push({
        path: `aliases/${String(aliasId)}.stored`,
        offset,
        length,
        metadata: {
          ...metadata,
          role: "alias",
          resource_id: aliasId,
          alias_of: id,
        },
      });
  }
  if (count === 0)
    limitations.push(
      "The pack declares no resources, so only its header is reported.",
    );
  return {
    metadata: {
      kind: "chromium-pak",
      version: header.version,
      encoding: header.encoding,
      resource_count: header.resourceCount,
      alias_count: header.aliasCount,
      table: { offset: 0, length: dataOffset },
      data_offset: dataOffset,
      layout: header.layout,
    },
    regions,
    limitations,
  };
};
