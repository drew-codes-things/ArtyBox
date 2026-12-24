import json
import sys
from collections import Counter
from pathlib import Path

sys.dont_write_bytecode = True

FILE = ""
NEW_FILE = ""
OPTIONS = []


def tools_folder():
    here = Path(__file__).resolve().parent
    if (here / "toolrun.py").is_file():
        return here
    import bpy

    return Path(bpy.path.abspath(bpy.data.texts[Path(__file__).name].filepath)).resolve().parent


if str(tools_folder()) not in sys.path:
    sys.path.insert(0, str(tools_folder()))

from glbfile import ModelFileError, new_file_problem, pack_model, parents_of, read_model, write_new_file
from outfititem import item_model
from toolrun import FINE, Refusal, ToolParser, WrongUse, file_name, run_tool
from vrmfacts import bone_in_words, human_bones, is_vrm, plain_text, vrm_version
from vrmparts import CLOTHES, HAIR, UNSURE, bone_shares, chosen_parts, parts_of
from vrmreport import counted, in_bytes
from vrmrights import check_rights

HEADINGS = ((CLOTHES, "Clothes"), (HAIR, "Hair"), (UNSURE, "Not sure what these are"))
STIFF_BELOW = 0.95
LARGEST_ITEM_BYTES = 32 * 1024 * 1024
LONGEST_NAME = 80
LONGEST_ID = 60
OTHER_VRM = {1: "VRM 0.x", 0: "VRM 1.0", None: "other VRM"}


def follows(shares):
    if not shares or not any(shares.values()):
        return "follows no bone"
    bone, share = shares.most_common(1)[0]
    if bone is None:
        return "follows no bone ArtyBox knows"
    percent = int(100 * share / sum(shares.values()))
    return f"follows the {bone_in_words(bone)}" + ("" if percent >= 100 * STIFF_BELOW else f" ({percent} percent) and other bones")


def part_line(model, part, parents):
    try:
        following = follows(bone_shares(model, part, parents))
    except ModelFileError as error:
        following = f"cannot be written: {error}"
    return f"    {part.number}. {part.label}: {counted(part.faces, 'face')}, {following}"


def list_parts(options):
    model = read_model(options.file)
    if not is_vrm(model.json):
        raise ModelFileError("It is a plain 3D model, not a VRM character: it has no VRM part.")
    parts = parts_of(model.json)
    parents = parents_of(model.json)
    lines = [f"{plain_text(file_name(options.file))}: parts to wear"]
    for kind, heading in HEADINGS:
        lines += [f"  {heading}:", *([part_line(model, part, parents) for part in parts if part.kind == kind] or ["    none"])]
    return [*lines, "To write some of them, give a new .glb file and --part with a number or a name."], FINE


def picked_parts(document, choices):
    parts = parts_of(document)
    picked = []
    for choice in choices:
        chosen = chosen_parts(parts, choice)
        if not chosen:
            raise Refusal(f"There is no part called {plain_text(choice)}. Run the tool without a new file to see the list.")
        picked += [part for part in chosen if part not in picked]
    return picked


def chosen_bone(document, shares, wanted):
    bones = human_bones(document)
    if wanted is not None:
        if wanted not in bones:
            raise Refusal(f"The character has no bone called {plain_text(wanted)}. It has {', '.join(sorted(bones))}.")
        return wanted
    known = Counter({bone: share for bone, share in shares.items() if bone is not None})
    if not known:
        raise Refusal("These parts follow no bone ArtyBox knows. Name one with --bone, such as --bone head.")
    return known.most_common(1)[0][0]


def item_id(name):
    letters = "".join(letter if letter.isascii() and (letter.isalnum() or letter in "._-") else "-" for letter in name.lower())
    return letters.strip("._-")[:LONGEST_ID] or "item"


def manifest_entry(target, bone):
    name = plain_text(Path(target).stem)[:LONGEST_NAME]
    attach = {"bone": bone, "position": [0, 0, 0], "rotation": [0, 0, 0], "scale": 1}
    return json.dumps({"id": item_id(name), "name": name or "Item", "file": f"Items/{file_name(target)}", "attach": attach}, ensure_ascii=False)


def write_parts(options):
    model = read_model(options.file)
    check_rights(model.json, options.i_may_change_it)
    problem = new_file_problem(options.file, options.new_file, ".glb")
    if problem:
        raise Refusal(problem)
    picked = picked_parts(model.json, options.part)
    parents = parents_of(model.json)
    shares = sum((bone_shares(model, part, parents) for part in picked), Counter())
    bone = chosen_bone(model.json, shares, options.bone)
    packed = pack_model(item_model(model, picked, bone))
    if len(packed) > LARGEST_ITEM_BYTES:
        raise Refusal(f"The parts come to {in_bytes(len(packed))}, and ArtyBox takes items up to {in_bytes(LARGEST_ITEM_BYTES)}. Make a lighter copy of the character first and take the parts from that.")
    write_new_file(options.new_file, packed)
    percent = int(100 * shares[bone] / sum(shares.values()))
    lines = [
        f"Wrote {plain_text(file_name(options.new_file))}, {in_bytes(len(packed))}. {plain_text(file_name(options.file))} was not changed.",
        *(f"  {part.label}: {counted(part.faces, 'face')}" for part in picked),
        f"  In ArtyBox an item follows one bone. This one follows the {bone_in_words(bone)}.",
    ]
    if percent < 100 * STIFF_BELOW:
        lines.append(f"  Only {percent} percent of it followed that bone before, so it will be stiff where the character bends.")
    return [
        *lines,
        "Put the file in the Items folder and add this to the items in artybox-addons.json:",
        f"  {manifest_entry(options.new_file, bone)}",
        f"On a {OTHER_VRM[vrm_version(model.json)]} character it faces backwards: use the rotation [0, 3.14159, 0] there.",
    ], FINE


def outfit(options):
    if options.new_file is None:
        if options.part or options.bone:
            raise WrongUse("Give a new .glb file to write the parts to.")
        return list_parts(options)
    if not options.part:
        raise WrongUse("Say which parts to write with --part.")
    return write_parts(options)


def parser():
    options = ToolParser("outfit.py", "Lists the clothes and hair of a VRM character, or writes some of them as an item for ArtyBox.")
    options.add_argument("file", help="the VRM character, which is never changed")
    options.add_argument("new_file", nargs="?", help="the new .glb file, which must not be there yet")
    options.add_argument("--part", action="append", default=[], metavar="PART", help="the number or name of a part, can be given again")
    options.add_argument("--bone", help="the bone the item follows, such as head")
    options.add_argument("--i-may-change-it", action="store_true", help="you have permission although the licence in the file is not clear")
    return options


if __name__ == "__main__":
    run_tool(parser(), outfit, [FILE, NEW_FILE, *OPTIONS], __file__)
