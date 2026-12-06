import {
  parseChromiumPakHeader,
  parseChromiumPakLayout,
} from "./chromiumPak.js";
import type {
  ChromiumPakEntryMetadata,
  ChromiumPakMetadata,
} from "./formatMetadata/chromiumPakMetadata.js";

/**
 * Shapes a version 4 or 5 data pack the way Chromium's `data_pack.py` writer
 * lays it out: header, `resource_count + 1` resource entries, the alias table,
 * then the data. Table positions are assigned in ID order, so aliases can name
 * them by resource. Nothing here is a real Chromium build.
 */
export interface ChromiumPakResource {
  readonly id: number;
  readonly bytes: Uint8Array;
}

export interface ChromiumPakAlias {
  readonly id: number;
  /** The resource ID the alias resolves to; it must be a resource above. */
  readonly resourceId: number;
}

export interface ChromiumPakOptions {
  readonly version?: 4 | 5;
  readonly encoding?: "utf8" | "utf16" | "binary";
  readonly resources: readonly ChromiumPakResource[];
  readonly aliases?: readonly ChromiumPakAlias[];
}

const ENCODING_BYTES = { utf8: 0, utf16: 1, binary: 2 } as const;

/** Build a data pack whose tables point at the stored resource bytes. */
export const chromiumPak = (options: ChromiumPakOptions): Buffer => {
  const version = options.version ?? 5;
  const encoding = ENCODING_BYTES[options.encoding ?? "binary"];
  const resources = [...options.resources].sort((a, b) => a.id - b.id);
  const aliases = [...(options.aliases ?? [])].sort((a, b) => a.id - b.id);
  const headerBytes = version === 4 ? 9 : 12;
  const tableBytes =
    headerBytes + (resources.length + 1) * 6 + aliases.length * 4;
  const positions = new Map(
    resources.map((resource, index) => [resource.id, index] as const),
  );
  const out = Buffer.alloc(tableBytes);
  if (version === 4) {
    out.writeUInt32LE(4, 0);
    out.writeUInt32LE(resources.length, 4);
    out.writeUInt8(encoding, 8);
  } else {
    out.writeUInt32LE(5, 0);
    out.writeUInt8(encoding, 4);
    out.writeUInt16LE(resources.length, 8);
    out.writeUInt16LE(aliases.length, 10);
  }
  let offset = tableBytes;
  resources.forEach((resource, index) => {
    const at = headerBytes + index * 6;
    out.writeUInt16LE(resource.id, at);
    out.writeUInt32LE(offset, at + 2);
    offset += resource.bytes.length;
  });
  // The sentinel names the end of the last resource.
  const sentinel = headerBytes + resources.length * 6;
  out.writeUInt16LE(0, sentinel);
  out.writeUInt32LE(offset, sentinel + 2);
  const aliasBase = headerBytes + (resources.length + 1) * 6;
  aliases.forEach((alias, index) => {
    const position = positions.get(alias.resourceId);
    if (position === undefined)
      throw new Error(
        `alias ${alias.id} names missing resource ${alias.resourceId}`,
      );
    out.writeUInt16LE(alias.id, aliasBase + index * 4);
    out.writeUInt16LE(position, aliasBase + index * 4 + 2);
  });
  return Buffer.concat([out, ...resources.map((resource) => resource.bytes)]);
};

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

export const chromiumPakMetadata = (pak: Buffer): ChromiumPakMetadata => {
  const header = parseChromiumPakHeader(pak, pak.length);
  const entryBytes = (header.resourceCount + 1) * 6;
  const entries = pak.subarray(
    header.headerBytes,
    header.headerBytes + entryBytes,
  );
  const aliases =
    header.aliasCount === 0
      ? new Uint8Array(0)
      : pak.subarray(
          header.headerBytes + entryBytes,
          header.headerBytes + entryBytes + header.aliasCount * 4,
        );
  const codecPrefixes = new Map<number, Uint8Array>();
  resourcesOf(pak, header.resourceCount, entries).forEach((range, index) =>
    codecPrefixes.set(
      index,
      pak.subarray(range.start, Math.min(range.start + 8, range.end)),
    ),
  );
  return parseChromiumPakLayout(
    header,
    entries,
    aliases,
    pak.length,
    codecPrefixes,
  ).metadata;
};

const resourcesOf = (
  _pak: Buffer,
  count: number,
  entries: Uint8Array,
): { start: number; end: number }[] => {
  const view = Buffer.from(
    entries.buffer,
    entries.byteOffset,
    entries.byteLength,
  );
  return Array.from({ length: count }, (_, index) => ({
    start: view.readUInt32LE(index * 6 + 2),
    end: view.readUInt32LE((index + 1) * 6 + 2),
  }));
};

/** One resource or alias row, for assertions. */
export interface ChromiumPakRow extends ChromiumPakEntryMetadata {
  readonly path: string;
  readonly offset: number;
  readonly length: number;
}

export const chromiumPakRows = (pak: Buffer): ChromiumPakRow[] => {
  const header = parseChromiumPakHeader(pak, pak.length);
  const entryBytes = (header.resourceCount + 1) * 6;
  const entries = pak.subarray(
    header.headerBytes,
    header.headerBytes + entryBytes,
  );
  const aliases =
    header.aliasCount === 0
      ? new Uint8Array(0)
      : pak.subarray(
          header.headerBytes + entryBytes,
          header.headerBytes + entryBytes + header.aliasCount * 4,
        );
  const ranges = resourcesOf(pak, header.resourceCount, entries);
  const codecPrefixes = new Map<number, Uint8Array>();
  ranges.forEach((range, index) =>
    codecPrefixes.set(
      index,
      pak.subarray(range.start, Math.min(range.start + 8, range.end)),
    ),
  );
  return parseChromiumPakLayout(
    header,
    entries,
    aliases,
    pak.length,
    codecPrefixes,
  ).regions.map((region) => ({
    ...region.metadata,
    path: region.path,
    offset: region.offset,
    length: region.length,
  }));
};
