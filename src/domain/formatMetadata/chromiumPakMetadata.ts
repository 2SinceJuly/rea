import { z } from "zod";
import { byteRange, offset, uint16, uint32 } from "./primitives.js";

/**
 * Chromium data-pack (`.pak`) header facts, version 4 or version 5. Chromium
 * and every Electron/CEF application read these files; the format is defined
 * by Chromium's own loader (`ui/base/resource/data_pack.cc`), not by a magic
 * number. Nothing here decodes or decompresses the resource bytes.
 */
export const chromiumPakMetadataSchema = z.strictObject({
  kind: z.literal("chromium-pak"),
  /** The leading u32 format version: 4 or 5. */
  version: z.union([z.literal(4), z.literal(5)]),
  /** Version 4 places the encoding after the resource count; version 5 before. */
  encoding: z.enum(["utf8", "utf16", "binary"]),
  /** The u16 resource entry count. */
  resource_count: uint16,
  /** The u16 alias entry count; 0 for version 4, which has no alias table. */
  alias_count: uint16,
  /** The header plus both index tables that precede the data. */
  table: byteRange,
  /** Where the first resource's stored bytes begin; equals the table end. */
  data_offset: offset,
  /**
   * The version 4 resource table offset. Version 4 stores the count as a u32
   * and the encoding after it; version 5 orders them differently.
   */
  layout: z.enum(["v4", "v5"]),
});
export type ChromiumPakMetadata = z.infer<typeof chromiumPakMetadataSchema>;

/** The compression Chromium detects from a resource's leading bytes. */
const codecSchema = z.enum(["none", "gzip", "brotli", "zstd"]);

/** One resource or alias row naming a stored byte range. */
export const chromiumPakEntryMetadataSchema = z.strictObject({
  kind: z.literal("chromium-pak-entry"),
  /**
   * `resource` rows carry their own ID; `alias` rows name another resource ID
   * that already has a `resource` row, as Chromium's loader resolves them.
   */
  role: z.enum(["resource", "alias"]),
  /** The resource ID this row is stored under. */
  resource_id: uint16,
  /** For an alias, the ID of the resource it resolves to; null for a resource. */
  alias_of: uint16.nullable(),
  /** Codec Chromium detects from the resource's leading bytes; not applied. */
  codec: codecSchema,
  /** Leading bytes used for a codec that Chromium reads a size from, else null. */
  declared_size: uint32.nullable(),
  /** The table position that backs the stored bytes; shared by aliases. */
  occupies_table_index: uint16,
});
export type ChromiumPakEntryMetadata = z.infer<
  typeof chromiumPakEntryMetadataSchema
>;

/** The codecs a resource's leading bytes can name; detection, not decoding. */
export type ChromiumPakCodec = z.infer<typeof codecSchema>;
