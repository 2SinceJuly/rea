/**
 * Rock Ridge (IEEE P1282, "RRIP") alternate names in the System Use Area of
 * ISO 9660 directory records. The System Use Sharing Protocol (SUSP, IEEE
 * P1281) frames that area as entries `[signature, length, version, data]`.
 * Only the entries this reader acts on are decoded: SP (the area's opening
 * declaration), CE (a continuation area elsewhere in the image), ST (the
 * terminator) and RRIP's NM (alternate name). Every other entry is stepped
 * over by its own length, so a disc that also writes RRIP extensions keeps
 * listing. A malformed area is a limitation of that name, not a damaged image.
 */
import { isStrictUtf8 } from "../strictUtf8.js";

const SUSP_ENTRY_HEADER_BYTES = 4;
const SUSP_SP_BYTES = 7;
const CE_DATA_BYTES = 24;

export type Iso9660SuspLimitation =
  | {
      /** An entry's length runs past the bytes the area holds. */
      readonly kind: "overrun";
      readonly offset: number;
    }
  | {
      /** An `NM` carrying `.`, `..` or root alt-name flags, which name no file. */
      readonly kind: "unnamedAlternate";
      readonly offset: number;
    }
  | {
      /** The `NM` bytes are not UTF-8 text. */
      readonly kind: "alternateNotUtf8";
      readonly offset: number;
    }
  | {
      /** A `CE` names further entries that this reader does not follow. */
      readonly kind: "continuationNotFollowed";
      readonly offset: number;
    };

/** One System Use Area's entries. */
export interface Iso9660SuspArea {
  /** SUSP alternate-name bytes, joined in entry order. */
  readonly nameBytes: Buffer;
  /** Whether any `NM` entry was read. */
  readonly named: boolean;
  readonly limitations: readonly Iso9660SuspLimitation[];
}

/**
 * Whether a `.` record's area opens with `SP`, the SUSP declaration that the
 * area follows the protocol. A disc that does not write `SP` gets no
 * alternate names: following one without it would misread plain system-use
 * bytes.
 */
export const suspDeclared = (area: Buffer): boolean =>
  area.length >= SUSP_SP_BYTES &&
  area[0] === 0x53 && // S
  area[1] === 0x50 && // P
  area[2] === SUSP_SP_BYTES &&
  area[4] === 0xbe &&
  area[5] === 0xef;

/**
 * Whether an area carries Rock Ridge entries, which do not need the `SP`
 * declaration of the root record: `NM`, `PX`, `CL`, `PL`, `RE` or `TF`.
 */
export const suspRockRidge = (area: Buffer): boolean =>
  area.length >= SUSP_ENTRY_HEADER_BYTES &&
  ROCK_RIDGE_SIGNATURES.has(area.toString("latin1", 0, 2));

const ROCK_RIDGE_SIGNATURES = new Set([
  "NM",
  "PX",
  "CL",
  "PL",
  "RE",
  "TF",
  "SL",
  "PN",
  "RR",
  "SF",
]);

const readU32LE = (bytes: Buffer, at: number): number | undefined =>
  at + 4 > bytes.length
    ? undefined
    : (bytes[at]! |
        (bytes[at + 1]! << 8) |
        (bytes[at + 2]! << 16) |
        (bytes[at + 3]! << 24)) >>>
      0;

/**
 * Parse one area's entries. A `CE` continuation is reported, not followed:
 * the entries it names live in another image area.
 */
export const parseSuspArea = (
  bytes: Buffer,
  offset: number,
): Iso9660SuspArea => {
  const nameParts: Buffer[] = [];
  const limitations: Iso9660SuspLimitation[] = [];
  let named = false;
  let at = 0;
  while (at < bytes.length) {
    // Zero bytes pad the rest of the record once the entries have ended.
    if (bytes[at] === 0) break;
    if (at + SUSP_ENTRY_HEADER_BYTES > bytes.length) {
      limitations.push({ kind: "overrun", offset: offset + at });
      break;
    }
    const signature = bytes.toString("latin1", at, at + 2);
    const length = bytes[at + 2]!;
    if (length < SUSP_ENTRY_HEADER_BYTES || at + length > bytes.length) {
      limitations.push({ kind: "overrun", offset: offset + at });
      break;
    }
    const data = bytes.subarray(at + SUSP_ENTRY_HEADER_BYTES, at + length);
    // `ST` ends the entries; zero bytes fill the rest of the record either
    // way, and a writer may omit `ST` entirely, which SUSP permits.
    if (signature === "ST") break;
    if (signature === "CE") {
      if (
        data.length < CE_DATA_BYTES ||
        readU32LE(data, 0) === undefined ||
        readU32LE(data, 8) === undefined ||
        (readU32LE(data, 16) ?? 0) < SUSP_ENTRY_HEADER_BYTES
      )
        limitations.push({ kind: "overrun", offset: offset + at });
      else
        // The continuation area is elsewhere in the image; this reader reads
        // only the record's own area.
        limitations.push({ kind: "continuationNotFollowed", offset: offset + at });
    } else if (signature === "NM") {
      const flags = data[0] ?? 0;
      if ((flags & 0x06) !== 0) {
        // 0x02 is `.` and 0x04 is `..`: they name no listed member.
        limitations.push({ kind: "unnamedAlternate", offset: offset + at });
      } else {
        nameParts.push(data.subarray(1));
        named = true;
      }
    }
    at += length;
  }
  return {
    nameBytes: Buffer.concat(nameParts),
    named,
    limitations,
  };
};

/**
 * The alternate name the entries declare, or `undefined`. Names split across
 * `NM` entries are joined in the order the entries appear.
 */
export const suspAlternateName = (
  area: Iso9660SuspArea,
  offset: number,
): {
  readonly name: string | undefined;
  readonly limitations: readonly Iso9660SuspLimitation[];
} => {
  if (!area.named) return { name: undefined, limitations: [] };
  if (area.nameBytes.length === 0 || !isStrictUtf8(area.nameBytes))
    return {
      name: undefined,
      limitations: [{ kind: "alternateNotUtf8", offset }],
    };
  return { name: area.nameBytes.toString("utf8"), limitations: [] };
};
