import { describe, expect, it } from "vitest";

import {
  isPortablePathSegment,
  windowsDestinationPathIssue,
  windowsDestinationPathUnrepresentableSegment,
} from "./portablePathSegment.js";

describe("windowsDestinationPathIssue", () => {
  it.each([
    ["dir\\file.bin", "backslash"],
    ["a\\b:c\t", "backslash"],
    ["a:b", "colon"],
    ["hello.txt:hidden", "colon"],
    ["dir/file:stream\r", "colon"],
    ["Folder/Icon\r", "control"],
    ["Fold\ter/file.txt", "control"],
    ["data/readme.txt", undefined],
  ] as const)("classifies %j as %j", (path, issue) => {
    expect(windowsDestinationPathIssue(path)).toBe(issue);
  });
});

describe("isPortablePathSegment", () => {
  it.each([
    "readme.txt",
    "a.bin",
    ".hidden",
    "my file.bin",
    "console.txt",
    "com10.bin",
    "nul_data",
    "con file.txt",
    "a.con",
    "CONIN$notes.txt",
    "conout$backup",
  ])("accepts portable segment %j", (segment) => {
    expect(isPortablePathSegment(segment)).toBe(true);
  });

  it.each([
    "",
    ".",
    "..",
    "a/b",
    "a\\b",
    "a\0b",
    "a:b",
    "hello.txt:hidden",
    "a\tb",
    "a\rb",
    "a*b",
    "a?b",
    'a"b',
    "a<b",
    "a>b",
    "a|b",
    "CON",
    "con",
    "Con.txt",
    "PRN",
    "AUX.bin",
    "NUL",
    "nul .txt",
    "COM0",
    "com1",
    "COM9.dat",
    "LPT0",
    "lpt9.bin",
    "COM¹.txt",
    "lpt³",
    "CONIN$",
    "ConOut$",
    "CONOUT$.txt",
    "conin$ .log",
    "trailing.",
    "trailing ",
  ])("rejects non-portable segment %j", (segment) => {
    expect(isPortablePathSegment(segment)).toBe(false);
  });
});

describe("windowsDestinationPathUnrepresentableSegment", () => {
  it.each([
    ["dir/name.", "name."],
    ["dir/space ", "space "],
    ["dir/name./file.txt", "name."],
    ["drivers/aux.c", "aux.c"],
    ["docs/con.txt", "con.txt"],
    ["NUL", "NUL"],
    ["dir/sub/dir.", "dir."],
  ] as const)("names the offending segment of %j", (path, segment) => {
    expect(windowsDestinationPathUnrepresentableSegment(path)).toBe(segment);
  });

  it.each([
    "dir/name.txt",
    "My Report/doc.txt",
    "nested/dir/file.txt",
  ])("accepts the portable path %j", (path) => {
    expect(windowsDestinationPathUnrepresentableSegment(path)).toBeUndefined();
  });

  it.each([
    // The other Windows name checks keep their own messages; this helper only
    // decides whether some segment cannot round-trip through Win32.
    "nested/Angled<name>.txt",
    "hello.txt:hidden",
  ])("still reports the non-portable path %j", (path) => {
    expect(windowsDestinationPathUnrepresentableSegment(path)).not.toBeUndefined();
  });
});
