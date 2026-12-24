# ArtyBox add-ons

Add-ons let you bring your own characters, animations, items and outfits into ArtyBox. They are plain files in a folder you choose. ArtyBox reads them in your browser. Nothing is uploaded or sent anywhere, and nothing in the folder is ever run. Arty can offer items and animations too, see [On the server](#on-the-server).

The format is versioned so other tools can write the same folders. The machine-readable description is `docs/addon-manifest.schema.json`. A small working folder is in `examples/addons/`.

## Choosing a folder

Press Add-ons, then Choose add-on folder. Add-ons are off until you do this.

- Browsers with `showDirectoryPicker` open a read-only folder picker. ArtyBox can remember the folder as a permission handle (never the files). Reopen last folder asks the browser for permission again, and Forget folder removes the handle. The files themselves are never stored.
- Other browsers fall back to an `<input webkitdirectory>` picker. Nothing is remembered.
- Hosted mode behaves the same. The folder is read locally in the browser.

## Layout

```
my-addons/
  artybox-addons.json    optional manifest
  Avatars/               .vrm characters
  Animations/            .vrma animations
  Items/                 .glb items
```

Folder names match case-insensitively. The manifest must be UTF-8 text and its file name matches in any case. Files in these folders are listed even without a manifest, with the id taken from the file name (lower case, spaces and odd characters become dashes, a number is added on a clash) and the display name taken from the file name. When a manifest exists, ArtyBox also lists files in these folders that the manifest does not name.

## Manifest, versions 1 and 2

`artybox-addons.json` sits at the root of the folder. The example below needs only version 1. Version 2 adds two things for characters that hold several outfits in one file, described under Outfits and in the version rules, and the optional `change` animation.

```json
{
  "format": "artybox-addons",
  "version": 1,
  "avatars": [{ "id": "arty", "name": "Arty", "file": "Avatars/arty.vrm", "thumbnail": "Avatars/arty.png" }],
  "animations": [{ "id": "wave", "name": "Wave hello", "file": "Animations/wave.vrma" }],
  "items": [
    {
      "id": "top-hat",
      "name": "Top hat",
      "file": "Items/top-hat.glb",
      "attach": { "bone": "head", "position": [0, 0.2, 0], "rotation": [0, 0, 0], "scale": 1 }
    }
  ],
  "outfits": [
    {
      "id": "formal",
      "name": "Formal",
      "avatar": "arty",
      "hideMeshes": ["Hoodie"],
      "showMeshes": ["Jacket"],
      "hideMaterials": [],
      "showMaterials": [],
      "items": ["top-hat"]
    }
  ]
}
```

Every entry needs `id`, `name` and `file` (outfits need `id`, `name` and `avatar`).

- `id`: 1 to 64 characters of lower case letters, digits, `.`, `-` or `_`, starting with a letter or digit. Unique within its list.
- `name`: display name, 1 to 80 characters.
- `file`: path relative to the folder, using `/`. `.vrm` for avatars, `.vrma` for animations, `.glb` for items.
- `thumbnail` (avatars and items, optional): a `.png`, `.jpg` or `.jpeg` path.
- `attach` (items, optional): `bone` is a humanoid bone name such as `head` (default `head`), `position` is metres from the bone (each within 5), `rotation` is radians (each within 2 pi), `scale` is from 0.01 to 10.
- Outfits: `avatar` is an avatar id. `showMeshes`, `hideMeshes`, `showMaterials` and `hideMaterials` list the names of that avatar's meshes or materials to show or hide. `items` lists item ids to attach. All lists are optional. An outfit is dropped if its avatar or any of its items is not available. An item that is missing in the folder may come from the server, see [On the server](#on-the-server).
- `defaultOutfit` (avatars, optional, version 2): the id of an outfit of that avatar. It is worn the moment the character is chosen, so a file that holds every outfit never shows them stacked. A character with a default outfit has no No outfit choice, and a saved setup that names no outfit brings the default back. A default that names no outfit of that avatar is ignored and listed under Skipped as not an outfit of the character; a default whose outfit needs an item that is missing is ignored and listed under Skipped as missing an item. A default that is not a valid id at all (a number, an empty string, or an id with forbidden characters) skips the whole character, like any other malformed field. A version 1 manifest cannot use it.

### Outfit names

Mesh lists match by name. In a version 1 manifest a name matches the mesh name three.js gives the object, which drops the characters `.` `:` `/` `[` `]` and turns spaces into `_`, so `goth.skirt` in Blender becomes `gothskirt` and a piece with several materials becomes a group of meshes with generated names.

In a version 2 manifest a name also matches the glTF node name exactly as written in the modelling tool, and it applies to every mesh under that node. A manifest can use `goth.skirt` and `goth.Body` as they appear in Blender. The three.js name still matches too. `examples/wardrobe/artybox-addons.json` is a version 2 manifest for a single file that holds several outfits.

### Change animations

An outfit or an item in a version 2 manifest may have a `change`: how changing into the outfit, or putting the item on and taking it off, is shown. Without one it switches at once.

```json
"change": { "animation": "spin", "seconds": 2.5, "swapAt": 0.5, "cover": "fade" }
```

- `animation`: the id of an animation in this folder, or `starter:` and the name of a clip that ships with ArtyBox, such as `starter:bow`. Or `move`: a move from words, as described in [gestures.md](gestures.md). One of them, not both, and neither is needed. When the animation is not there, the change plays without it and Skipped says so.
- `seconds`: the length, from 1 to 10 (default 2). The animation is played faster or slower to fit. It is left out when another moving animation started less than 2 seconds before, for example the one of the last change, and then only the cover plays. A move is fitted too, but no joint goes faster than its limit, so a big move in a short change ends a little later.
- `swapAt`: the moment the clothes are swapped, as a share of the length, from 0.25 to 0.75 (default 0.5).
- `cover`: `none` (default), `turn` (the character turns around once and has its back to you about halfway), `fade` (a soft veil hides the character at the swap) or `sparkle` (the veil with glitter).

A `change` with a wrong value skips its outfit or item, like any other malformed field. Unknown fields in it are ignored, except inside `move`, which follows the rules for moves.

All files of an outfit are read before anything changes, and its clothes and items are swapped together, so you never see half an outfit. If an item of it cannot be read or attached, the old outfit stays on, the other files are not waited for and the panel says why. Only a character that arrives in such an outfit wears what there is. An animation that takes over 3 seconds to load is left out.

A change ends at once, in the new outfit, when the character starts to speak, on Stop, Escape or Exit, when the tab is hidden, on portrait mode, in photo mode, or when you make another change. While the character speaks, and with reduced motion, outfits switch at once with no movement and no cover. The outfit a character arrives in and the ones in a saved setup are not animated.

A veil starts at most once a second and never appears or goes in under a quarter of a second, so quick changes stay under three flashes a second.

In the room view none of this plays: every change there is the same soft fade of two seconds, also without a `change`, with reduced motion and while the character speaks. Picks made before the swap in its middle are put on together, later ones wait for the next fade.

The stream output shows the movement, the turn and the swap, but not the veil or the glitter. A turn needs a second before the swap and a second after it, as the default has: a quicker one, or one that is cut short, is faster than the stream follows a body, so viewers of the stream see it in at most three steps a second.

You can edit changes under Moves, Outfit changes: pick an outfit or item, choose the movement, length, swap moment and cover, and press Preview change, which leaves the clothes as they are. Save change keeps it in this browser (`localStorage`, `artybox.changes`), by the ids of the character and the outfit or of the item, so another folder with the same ids gets it too. The folder is never written to. Back to the default uses the manifest again.

For a character served by Arty, a change can use a move, a cover or a starter clip. The animations of its folder are not sent, so they are left out.

## Rules for files

Only these are read: `.vrm`, `.vrma`, `.glb`, `.json` (the manifest) and `.png`, `.jpg` or `.jpeg` thumbnails. Everything else is skipped.

Paths must stay inside the folder. These are refused: `..` or `.` parts, absolute paths, drive letters, UNC paths, URLs, backslashes, empty parts, control characters, hidden direction and zero width characters (U+200B to U+200F, U+202A to U+202E, U+2060 to U+2064, U+2066 to U+2069, U+FEFF) and paths over 240 characters. A manifest path is only used if a file with that path is in the list of files you chose, so a path such as `%2e%2e/x.glb` simply finds nothing.

Path matching: both sides are normalised to Unicode NFC and compared ignoring case. If two files differ only by case, the first in path order is used. Lengths of names and paths count Unicode code points, not UTF-16 units. Names are trimmed, must not be empty or whitespace, and must not hold hidden direction or zero width characters.

A model file may not make ArtyBox fetch anything: all of its data must sit in the file's one binary chunk, so a buffer or image given by any URI, data: URIs included, is refused. A model may use only these extensions: KHR_materials_emissive_strength, KHR_materials_unlit, KHR_texture_transform, VRM (VRM 0.x), VRMC_materials_mtoon, VRMC_node_constraint, VRMC_springBone, VRMC_vrm and VRMC_vrm_animation. The JSON part of a model may be at most 4 MiB (16 MiB on the desktop app), an object in it at most 1024 keys and a primitive or morph target at most 32 attributes. Every list in the file has a length cap, every index must name an entry that exists, extras are accepted only on meshes, primitives, nodes, scenes and the file itself, and may come to at most 128 KiB (512 KiB on the desktop app) counting every copy the loader makes of a node and of each primitive of its mesh, and animation times and values must be 32-bit floats (values may also be normalized integers). The textures a model uses may decode to at most 64 million pixels in all (256 million on the desktop app), counting each image once for every sampler it is used with. Spring bones, expressions and animations have their own caps, which a normal character stays far below. Before a model is parsed, its declared buffer and accessor sizes must fit the file. Every texture must be a PNG or JPEG stored in the file's binary chunk (the normal layout of a .glb or .vrm) and at most 8192 pixels on a side. A texture given as a data: URI, kept in another buffer, or stored as GIF, WebP or BMP is refused, because its size cannot be checked before it is decoded. A model may place at most 2000 mesh nodes, since each one is a separate draw call.

Size limits: avatars 64 MB (the same limit as Load VRM), animations 8 MB, items 32 MB, thumbnails 2 MB, manifest 1 MB. At most 200 entries per kind (writers must not exceed it; a reader reads the first 400 entries of a list, keeps the first 200 valid ones among them and notes the rest as ignored), 2000 files read in total and 5 levels of folders. The root manifest is always read first. The Skipped list shows 200 reasons and one line for the rest. Each file's first bytes must match its type (glTF binary for models, PNG or JPEG for thumbnails).

The Animations list also holds the starter clips that ship with ArtyBox. An animation of yours whose id or name matches one (letters and digits, ignoring case and punctuation) takes its place. Your own animations play once.

An invalid entry never stops the rest. It is skipped, and the Add-ons panel lists it with the reason.

## Version rules

- `version` is the lowest reader version that can show the folder correctly. Writers write the lowest version whose features they use, so a folder that only uses version 1 features says `1` even if a newer tool wrote it.
- A new version is only needed when a new field changes the meaning of existing data and an older reader cannot safely ignore it. A field that only adds something optional does not bump the version.
- A reader refuses a manifest only when its `version` is higher than the reader supports, with a message asking the user to update ArtyBox. Nothing from that manifest is used.
- Version 1 is frozen. Its fields and meanings never change, and a reader still shows a version 1 folder exactly as before: node name matching and `defaultOutfit` apply to version 2 manifests only.
- Version 2 adds `defaultOutfit` and node name matching in outfit lists. Both change what the character looks like when an older reader ignores them (every outfit would show at once), so a manifest that uses either must say `2`.
- `change` is read from version 2 manifests only, since version 1 is frozen. It came later than the rest of version 2 and needs no version of its own: a reader that does not know it switches at once and ends in the same outfit.
- Unknown fields are ignored at every level.
- `format` must be `artybox-addons` and `version` must be a whole number of 1 or more.
- Outfits may name avatars and items found by folder convention as well as manifest entries. An outfit is dropped, with the reason listed, when its avatar or any of its items is not available.

## Regenerating the example

`node scripts/make-example-addons.mjs` rewrites the example items (hat, glasses, hair bow and belt bag) and the wave animation. `npm run check:vrm -- <file>` says in plain words what is wrong with a character, item or animation file. Both are described in [vrm-by-code.md](vrm-by-code.md).

## On the server

Arty can offer items and animations from its own folder. They stand in the Add-ons panel next to the ones from your folder, each with its licence and author. The client code is `src/addons/server.ts` (asking and checking) and `src/addons/served.ts` (what is offered and what is said).

This follows the description of Arty's routes. ArtyBox was tried against small test servers that answer the same way, and not yet against a real Arty.

| Route | Sent | Answer |
|---|---|---|
| `GET /v1/artybox/addons` | nothing | the list of items and animations, the skipped files and the manifest |
| `GET /v1/artybox/addons/{id}` | nothing | the file, `.glb` for an item and `.vrma` for an animation, up to 256 MB |

Both use the same authorisation as the chat route, and ArtyBox adds the header `X-ArtyBox-Own-Page: 1` to both. The header only says that the owner's own page is asking and proves nothing. Answers are private and have `Cache-Control: no-store`. Arty sends no CORS headers, so the page has to come from the same address, or from the ArtyBox desktop window. Released Arty apps add the key only on listed paths: until an app has these two, the server refuses them inside it and the panel says that the key was not accepted.

`GET /v1/artybox/addons`:

```json
{
  "addons": [
    { "id": "top-hat", "name": "Top hat", "kind": "item", "size": 48213, "file": "top-hat.glb", "licence": "CC BY 4.0", "author": "Robin" },
    { "id": "spin", "name": "Spin", "kind": "animation", "size": 91022, "file": "spin.vrma", "licence": "CC0", "author": "Robin" }
  ],
  "skipped": [{ "name": "castle.glb", "reason": "It is larger than 256 MB.", "size": 301989888 }],
  "manifest": null
}
```

- `id` has the same form as an id in a manifest and is used once in the list. `kind` is `item` or `animation`, and `file` must have the matching ending. An entry that breaks a rule is left out and listed with the reason.
- `licence` and `author` are shown under the name. Without a licence the panel says that it is not given.
- `manifest` is the `artybox-addons.json` of the server's folder, or `null`. Only the `attach` of its items is used, matched by `file`, else by `id`. An item it does not name goes on the head.
- At most 200 items and 200 animations are offered.
- `skipped` is listed in the panel under Skipped on the server, with names and reasons.

What ArtyBox does:

- It asks for the list when the Add-ons panel is opened, once per connection, waits at most 10 seconds and reads at most 1 MB. After a failure it asks again the next time the panel is opened. A plain chat server is never asked.
- It fetches a file only when you choose it, and does not keep it: choosing an item again fetches it again. The file goes through the same checks as one from a folder (see Rules for files).
- It loads at most 32 MB for an item and at most 8 MB for an animation, as from a folder. A bigger file is listed as skipped with its size. A file is read in pieces: one that turns out bigger, or that takes longer than 10 minutes, is stopped.
- It reads the first 2000 entries of the list, and says how many more there were.
- A download stops when you untick the item, choose an outfit without it, change the character, press Exit, change the connection or choose another folder.
- An outfit of your folder may name an item that only the server has. The outfit is offered once the server's list is there, and Skipped names it until then. A default outfit needs all its items in the folder. When the connection changes, such an outfit is taken off as a whole, or not put on if it was still loading. If another outfit is loading at that moment, the worn one stays whole until that one is there.
- An item is downloaded once at a time, also when you tick it and choose an outfit with it. The outfit changes when all its files are there.
- The key goes only to the server it belongs to. A redirect is refused, and a change of connection takes off what came from the old server.
- When your folder and the server have an item with the same id, or an animation with the same id, the one from the folder is used and the panel names it.
- An older server answers 404, and the panel says that a newer version of Arty is needed. A missing file, a refused key and a lost connection each get a sentence too.
