# Tools for Blender

Three scripts in `tools/blender` help to get a VRM character ready for ArtyBox. They read VRM 0.x and VRM 1.0 themselves, so Blender needs no add-on for it. They need nothing but Blender. They were tried with Blender 4.3 on Linux.

- The original file is never changed. A result is always a new file, and no file is ever written over.
- A character whose licence forbids changed copies is refused. When the licence is not clear, the tool asks you to confirm with `--i-may-change-it` that you have permission. That does not help where the licence says no.
- Nothing is sent anywhere, and a link inside a file is never opened.
- Everything in the file that a tool does not know stays as it is.

While a file is written it has a hidden name such as `.artybox-1a2b.part` beside the new one, and it gets its own name only when it is whole. Such a file may stay behind when the computer stops in the middle, and can be deleted.

Exit codes: 0 when it worked, 1 when a file was refused or something went wrong, 2 when the tool was called wrongly.

## Check a character

```
blender --background --python tools/blender/check.py -- my-character.vrm
```

It says the size, faces, textures and their sizes, materials, missing bones, missing face and lip shapes, spring bones, the licence fields, and what ArtyBox does with the file. It knows ArtyBox's main limits. `npm run check:vrm` looks closer, since it uses ArtyBox's own code and draws the character.

## Make a lighter copy

```
blender --background --python tools/blender/lighter.py -- my-character.vrm lighter.vrm
```

Textures over 1024 pixels are made smaller. Blender saves them in the temporary folder first, so there has to be room in it. Shapes no expression uses, and materials and textures nothing uses, are left out. Faces stay as they are unless you ask.

- `--largest-texture 512` sets another limit, from 16 to 8192.
- `--keep-textures` leaves the textures alone.
- `--keep-unused` leaves nothing out.
- `--faces Hair=50` keeps about half the faces of one part. Give it again for more parts. Use a number or a name from the outfit tool.

Fewer faces means that points are left out. The ones that stay do not move and keep their weights. Points on an open edge, on a texture seam or moved by a face shape always stay, so a part may keep more faces than you asked for. The tool says so. Look at the result before you use it.

When the file uses an extension the tool does not know, nothing is left out and faces cannot be reduced, since the extension may point at any part of the file. A file with compressed data is refused.

## Write clothes or hair as an item

```
blender --background --python tools/blender/outfit.py -- my-character.vrm
blender --background --python tools/blender/outfit.py -- my-character.vrm hair.glb --part 5 --part Hair
```

The first line lists the clothes and hair with a number, a name and the bone they follow. The second writes one part or a set as a `.glb` item. Put it in the `Items` folder of your add-ons and add the line the tool prints to the `items` of `artybox-addons.json`, see [addons.md](addons.md). `--bone head` picks another bone.

- An item in ArtyBox follows one bone. That suits hair, hats and glasses. A shirt or trousers become stiff, and the tool says how much of a part followed other bones. Clothes that have to bend stay in the character's own file, where an outfit shows and hides them with `showMaterials` and `hideMaterials`.
- Swinging hair, face shapes and the toon look of VRM 0.x are not carried over. The toon look of VRM 1.0 is.
- The item fits the character it came from. For a character of the other VRM version it needs a half turn, which the tool prints.
- Everything the character's file says about its name, makers, copyright, licence and conditions is written into the item in full.

## In Blender's text editor

Open one of the three scripts from its folder in the text editor, type the full paths between the quotes of `FILE` and `NEW_FILE` at its top, put options into the brackets of `OPTIONS`, such as `["--faces", "Hair=50"]`, and press Run. The report opens as a text named ArtyBox report. Do not save the script with your paths in it.

## Not part of this: the Unity half

- It would put clothes on a character in Unity without changing the character or its files, and take them off again.
- It would match the bones of the clothes to those of the character, so that clothes bend with the body.
- It would export the dressed character as a new VRM file, under the same licence rules as here.
