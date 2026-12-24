# Example wardrobe manifest

A manifest for one .vrm that holds several outfits at once, the layout you get when every outfit is modelled into a single file in Blender. It uses format version 2.

- Outfit lists use the node names exactly as they appear in Blender and in the glTF file, such as `goth.skirt` or `goth.Body`. A name that belongs to a group of meshes (a body split by material, for example) hides or shows every mesh under it.
- `defaultOutfit` on the avatar says which outfit is worn when the character is chosen, so the outfits are never shown stacked. A character with a default outfit has no "No outfit" choice.
- `change` on an outfit says how changing into it is shown. Casual uses a clip that ships with ArtyBox behind a fade; Goth uses a move from words while the character turns around once. Leave `change` out and the outfit switches at once.
- Each outfit hides the pieces of the other outfits. Nothing hidden here is deleted from the file.

No character is included. Copy this manifest next to your own `Avatars/wardrobe.vrm` and change the ids and names to match your file. The format is described in `docs/addons.md`.
