# Chromium data packs (`.pak`)

`inspect-artifact` and `extract-artifact` recognize a Chromium data pack under
any file name and report format `chromium-pak`. Chromium, every Electron
application (VS Code, Cursor, Obsidian, GitHub Desktop, Docker Desktop) and
every CEF application ship these packs next to the executable: `resources.pak`
holds built-in WebUI pages, scripts and images; `chrome_100_percent.pak` and
`chrome_200_percent.pak` hold scale-factor assets; and `locales/*.pak` hold
translated strings.

REA reads the plaintext header and index tables offline. It reports the pack
version, the string encoding, the resource and alias counts, and one stored
byte range per resource and alias. It names the codec from each resource's
leading bytes but does not decompress, transcode or interpret the contents, and
it does not map resource IDs to grit names.

```sh
rea inspect-artifact ./resources.pak --json
rea extract-artifact ./resources.pak --json
```

The format has no magic number, only a leading version word, so REA recognizes
it from the writer's table layout: a version 4 or 5 header whose resource table
and first resource offset place the data exactly after the tables. A file whose
bytes carry an executable header is not read as a pack. Unreal Engine `.pak`
files share the extension but not this layout; they are not recognized here.

## Header facts

Root `format_metadata` has kind `chromium-pak`:

| Field            | Meaning                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------- |
| `version`        | `4` or `5`, the leading u32                                                               |
| `encoding`       | `utf8`, `utf16` or `binary`, Chromium's `TextEncodingType`                                |
| `resource_count` | The u16 resource entry count                                                              |
| `alias_count`    | The u16 alias entry count; 0 for version 4, which has no alias table                      |
| `table`          | `offset` and `length` of the header and both index tables; the first resource starts here |
| `data_offset`    | Where the first resource's stored bytes begin; equals the table end                       |
| `layout`         | `v4` or `v5`, which order the encoding, count and alias fields differently                |

## Members

Each resource and each alias is a member named by its ID:

- `resources/<id>.stored` for a resource, with `role: "resource"`.
- `aliases/<id>.stored` for an alias, with `role: "alias"` and `alias_of` set
  to the ID of the resource it resolves to. An alias's bytes are the same stored
  range as its resource.

Each entry's `format_metadata` has kind `chromium-pak-entry`:

| Field                  | Meaning                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `role`                 | `resource` or `alias`                                                                     |
| `resource_id`          | The ID this row is stored under                                                           |
| `alias_of`             | For an alias, the resource ID it resolves to; null for a resource                         |
| `codec`                | `gzip`, `brotli`, `zstd` or `none`, named from the resource's leading bytes; not applied  |
| `declared_size`        | The uncompressed size a brotli header stores, else null                                   |
| `occupies_table_index` | The resource table position backing the stored bytes; shared by an alias and its resource |

REA applies the checks Chromium's own loader applies and refuses a pack that
fails them: an entry offset past the end of the file, offsets that decrease, or
an alias that names a resource table position that does not exist. The stored
bytes are never decompressed.
