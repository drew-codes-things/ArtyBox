# Characters and items made by code

The scripts here make a test figure, its textures and a few items to wear. The test figure is a made-up shape for trying things out: tubes, a ball for a head and a drawn face. It stands for nobody. No picture or model comes from elsewhere, so everything belongs to this repository.

## Check a file

```
npm run check:vrm -- my-character.vrm
```

It says in plain words what is wrong and what to do about it. A **problem** needs fixing. A **note** is worth knowing. The command ends with code 0 when there is no problem, 1 when there is one and 2 when it was called wrongly or a picture could not be saved.

It looks at:

- structure: the file is whole, the app's model guard lets it in and the app reads its VRM version
- bones: all fifteen needed bones are there, joined up, the right way round, and every point of the clothes follows one
- materials: textures have a place on the model, and colour and surface pictures are not mixed up
- licence: the name, the maker, the licence and what it allows
- cost: size, textures, parts, hair and cloth movement
- addresses: nothing points outside the file
- picture: it draws the model from the front and the side and checks that something shows. It stops at a model that takes too long to draw, and says so under cost

It reads `.vrm`, `.glb` (items) and `.vrma` (movements, which have no picture). An item is tried on the test figure, on the bone its folder's `artybox-addons.json` names, or on the head, and must be seen from both sides.

- `--part Jacket` also checks that one part of a character is seen. Use the name from your modelling tool.
- `--pictures <folder>` saves the pictures as PNG files. It never replaces a file. A second file with the same name gets `-2` in the names of its pictures.
- `--made` also checks every file the scripts make. With no file at all it checks only those.

The pictures are simple: plain light, no outlines, no JPEG or 16-bit textures (those parts are drawn in their plain colour). They show whether something is there, not how it will look in the app. The licence check reads what the file says. It cannot know whether that is true.

## Make the test figure

```
node scripts/make-test-figure.mjs ../my-test-figure 7
```

This writes a complete add-on folder: the figure with its jacket, four items and two outfits, No jacket and Dressed up. Choose it with Add-ons in ArtyBox. The folder must be new or empty. The number is the seed, 1 if left out: the same seed gives the same result.

An item follows one bone, which suits a hat or a bag. A jacket has to bend at the shoulders and elbows, so it is part of the figure's own file, bound to seven bones, and an outfit takes it off.

## Change or add something

- `scripts/textures.mjs` draws skin, weaves (plain, twill, knit), patterns (stripes, checks, dots) and the face. Colours are mixed as light and stored as sRGB. The surface pictures for cloth hold directions, not colours, and are not marked as sRGB.
- `scripts/accessories.mjs` holds the items. Add an entry with an id, a bone, a place in metres from that bone and its parts, then add it to `examples/addons/artybox-addons.json`.
- `scripts/jacket.mjs` holds the jacket and its weights.
- `node scripts/make-example-addons.mjs` writes the example items again.

Then run `npm run check:vrm` and `npm test`. The tests check every made file the same way.

The places fit the test figure. On another character, change `position` and `scale` in the manifest.
