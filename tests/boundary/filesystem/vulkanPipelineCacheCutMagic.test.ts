import { expect, it } from "vitest";
import { recognizeArtifactFormat } from "../../../src/domain/artifactFormatRecognition.js";
import { classifyArtifactBytesAtPath } from "../../fixtures/artifactClassification.js";
import { inventoryArtifact } from "../../fixtures/artifactInventory.js";
import { createTestTempFile } from "../../fixtures/temporaryDirectory.js";

const SIGNATURE = Uint8Array.of(32, 0, 0, 0, 1, 0, 0, 0);
const HEADER_BYTES = 32;

it.each([4, 5, 6, 7])(
  "reports a Vulkan pipeline cache that ends after %s signature bytes as truncated",
  async (availableBytes) => {
    const bytes = Buffer.from(SIGNATURE.subarray(0, availableBytes));
    expect(classifyArtifactBytesAtPath("cache.bin", bytes).format).toBe(
      "vulkan-pipeline-cache",
    );
    const path = await createTestTempFile(
      "rea-vulkan-cut-magic-",
      "cache.bin",
      bytes,
    );
    await expect(inventoryArtifact(path)).rejects.toMatchObject({
      reason: "truncated",
      parseFailure: {
        kind: "truncated",
        format: "vulkan-pipeline-cache",
        detail: "Vulkan pipeline cache header is cut off",
        offset: 0,
        extent: {
          availableBytes,
          requiredBytes: HEADER_BYTES,
        },
      },
    });
  },
);

it("keeps a magic prefix that continues or diverges unrecognized", () => {
  expect(
    classifyArtifactBytesAtPath("notes.txt", Buffer.from("    notes")).format,
  ).toBe("file");
  const diverged = Buffer.from(SIGNATURE.subarray(0, 4));
  diverged[3] = 1;
  expect(classifyArtifactBytesAtPath("cache.bin", diverged).format).toBe(
    "file",
  );
  const continued = Buffer.alloc(HEADER_BYTES);
  continued.set(SIGNATURE.subarray(0, 4), 0);
  expect(classifyArtifactBytesAtPath("cache.bin", continued).format).toBe(
    "file",
  );
});

it.each([1, 2, 3])(
  "keeps a %s-byte signature prefix unrecognized",
  (prefixBytes) => {
    expect(
      recognizeArtifactFormat({
        prefix: Buffer.from(SIGNATURE.subarray(0, prefixBytes)),
        fileSize: prefixBytes,
        espFlashLayout: false,
      }),
    ).toBeUndefined();
  },
);

it.each([4, 5, 6, 7])(
  "keeps a %s-byte signature prefix of a longer file unrecognized",
  (prefixBytes) => {
    expect(
      recognizeArtifactFormat({
        prefix: Buffer.from(SIGNATURE.subarray(0, prefixBytes)),
        fileSize: 64,
        espFlashLayout: false,
      }),
    ).toBeUndefined();
  },
);
