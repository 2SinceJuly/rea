import type { ChromiumPakMetadata } from "../domain/formatMetadata/chromiumPakMetadata.js";
import { BinaryReader } from "../domain/binaryContainer.js";
import {
  CHROMIUM_PAK_FORMAT,
  chromiumPakTableBytes,
  parseChromiumPakHeader,
  parseChromiumPakLayout,
} from "../domain/chromiumPak.js";
import type { StableRegularFileDescriptor } from "../filesystem/RegularFile.js";
import {
  artifactParseFailure,
  malformedArtifact,
  type ArtifactReaderFailure,
} from "../resources/index.js";
import { createExactArtifactRead } from "./ArtifactFileRange.js";
import {
  PositionalArtifactReader,
  positionalRegionEntry,
  type PositionalArtifactEntries,
  type PositionalArtifactEntry,
} from "./PositionalArtifactReader.js";

/** The bytes Chromium reads to name a resource's codec and brotli size. */
const CODEC_PREFIX_BYTES = 8;

/** Stored bytes of a resource or alias, which REA does not decode. */
const OPAQUE_ENTRY =
  "Stored bytes as found in the pack. REA does not decompress, transcode or interpret them; the codec is named from the leading bytes only.";

/**
 * Chromium data pack (`.pak`): version 4 or 5 header facts and one stored byte
 * range per resource and alias. Nothing is decompressed; the codec is named
 * from each resource's leading bytes, as Chromium's own loader detects it.
 */
export class ChromiumPakArtifactReader extends PositionalArtifactReader<ChromiumPakMetadata> {
  override readonly format = "chromium-pak" as const;

  constructor(path: string, admitted?: StableRegularFileDescriptor) {
    super(path, "Chromium data pack", admitted);
  }

  formatMetadata(): ChromiumPakMetadata | undefined {
    return this.snapshotMetadata(structuredClone);
  }

  protected override entryEndedEarly(
    entry: PositionalArtifactEntry,
  ): ArtifactReaderFailure {
    return malformedArtifact(
      CHROMIUM_PAK_FORMAT,
      `Chromium data pack region ended early: ${entry.path}`,
    );
  }

  protected override async prepareEntries(
    signal?: AbortSignal,
  ): Promise<PositionalArtifactEntries<ChromiumPakMetadata>> {
    const { handle, initial } = await this.verifyCarrier(signal);
    const fileSize = initial.size;
    const read = createExactArtifactRead(
      CHROMIUM_PAK_FORMAT,
      handle,
      fileSize,
      signal,
    );
    let layout;
    try {
      const header = parseChromiumPakHeader(
        await read(0, Math.min(12, fileSize)),
        fileSize,
      );
      const tableBytes = chromiumPakTableBytes(header);
      if (tableBytes > fileSize)
        throw malformedArtifact(
          CHROMIUM_PAK_FORMAT,
          `The header and index tables need ${String(tableBytes)} bytes; the file has ${String(fileSize)}.`,
        );
      const entryBytes = (header.resourceCount + 1) * 6;
      const entries = await read(header.headerBytes, entryBytes);
      const aliases =
        header.aliasCount === 0
          ? new Uint8Array(0)
          : await read(header.headerBytes + entryBytes, header.aliasCount * 4);
      // Read each resource's leading bytes so the codec can be named. These
      // reads are bounded by the stored range, so nothing past the file end.
      const codecPrefixes = new Map<number, Uint8Array>();
      const data = new BinaryReader(
        Buffer.from(entries.buffer, entries.byteOffset, entries.byteLength),
        true,
        CHROMIUM_PAK_FORMAT,
      );
      for (let index = 0; index < header.resourceCount; index += 1) {
        const start = data.u32(index * 6 + 2);
        const end = data.u32((index + 1) * 6 + 2);
        if (end > start)
          codecPrefixes.set(
            index,
            await read(start, Math.min(CODEC_PREFIX_BYTES, end - start)),
          );
        this.assertOpen(signal);
      }
      layout = parseChromiumPakLayout(
        header,
        entries,
        aliases,
        fileSize,
        codecPrefixes,
      );
    } catch (cause: unknown) {
      throw artifactParseFailure(cause, signal);
    }
    return {
      entries: layout.regions.map((region) =>
        positionalRegionEntry(region, "chromium-pak", region.metadata, [
          OPAQUE_ENTRY,
        ]),
      ),
      coverage: {
        status: layout.limitations.length === 0 ? "complete" : "unknown",
        limitations: [...layout.limitations],
      },
      formatMetadata: layout.metadata,
    };
  }
}
