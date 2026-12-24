import sys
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

from glbfile import (
    add_indices,
    add_selected,
    declared_extensions,
    drop_unused,
    list_at,
    new_file_problem,
    pack_model,
    parse_model,
    read_bytes,
    read_rows,
    surfaces_of,
    write_new_file,
)
from fewerfaces import fewer_faces
from picturefile import PictureError, can_scale_pictures, picture_size, scaled_picture, smaller_size
from toolrun import FINE, Refusal, ToolParser, WrongUse, file_name, run_tool
from vrmfacts import plain_text
from vrmparts import chosen_parts, face_count, parts_of, surface_of, triangle_corners
from vrmreport import counted, in_bytes
from vrmrights import check_rights
from vrmshapes import drop_unused_shapes

LARGEST_TEXTURE = 1024
SMALLEST_TEXTURE_LIMIT, LARGEST_TEXTURE_LIMIT = 16, 8192
REMOVABLE = ("materials", "textures", "images", "samplers")
LEFT_OVER_DATA = ("accessors", "bufferViews")


def texture_limit(text):
    if not text.isascii() or not text.isdigit() or not SMALLEST_TEXTURE_LIMIT <= int(text[:9]) <= LARGEST_TEXTURE_LIMIT:
        raise WrongUse(f"--largest-texture must be a whole number from {SMALLEST_TEXTURE_LIMIT} to {LARGEST_TEXTURE_LIMIT}")
    return int(text)


def face_wish(text):
    name, _, percent = text.rpartition("=")
    if not name or not percent.isascii() or not percent.isdigit() or not 1 <= int(percent[:9]) <= 99:
        raise WrongUse("--faces needs a part and how much of it to keep in percent, such as --faces Hair=50")
    return name, int(percent)


def unused_left_out(model):
    lines = []
    shapes = drop_unused_shapes(model.json)
    before = {kind: len(list_at(model.json, kind)) for kind in REMOVABLE}
    drop_unused(model, REMOVABLE)
    if shapes:
        lines.append(f"Left out {counted(shapes, 'shape')} no expression uses.")
    for kind, word in (("materials", "material"), ("images", "texture")):
        gone = before[kind] - len(list_at(model.json, kind))
        if gone:
            lines.append(f"Left out {counted(gone, word)} nothing uses.")
    return lines


def views_with_numbers(document):
    parts = [part for accessor in list_at(document, "accessors") for part in (accessor, *accessor.get("sparse", {}).values()) if isinstance(part, dict)]
    return {part["bufferView"] for part in parts if "bufferView" in part}


def textures_scaled(model, largest):
    sizes = {}
    for image in list_at(model.json, "images"):
        size = picture_size(model.views[image["bufferView"]]) if "bufferView" in image else None
        if size and max(size) > largest:
            sizes.setdefault(image["bufferView"], (plain_text(image.get("name") or "without a name"), size))
    if sizes and not can_scale_pictures():
        raise Refusal("Making textures smaller needs Blender. Run this tool in Blender, or add --keep-textures.")
    lines = []
    shared = views_with_numbers(model.json)
    for view, (name, size) in sizes.items():
        try:
            if view in shared:
                raise PictureError("its data is shared with something else")
            target = smaller_size(size, largest)
            model.views[view] = scaled_picture(model.views[view], target)
            lines.append(f"Texture {name}: {size[0]} x {size[1]} to {target[0]} x {target[1]} pixels.")
        except PictureError as error:
            lines.append(f"Texture {name} was left as it is: {error}.")
    return lines


def wished_surfaces(document, wishes):
    parts = parts_of(document)
    wished = {}
    for name, percent in wishes:
        chosen = chosen_parts(parts, name)
        if not chosen:
            raise Refusal(f"There is no part called {plain_text(name)}. outfit.py lists the parts.")
        for part in chosen:
            wished[(part.mesh, part.surface)] = (part, percent)
    return list(wished.values())


def points_moved_by_shapes(model, surface):
    moved = set()
    for target in surface.get("targets", []):
        for index in target.values():
            moved.update(place for place, row in enumerate(read_rows(model, index)) if any(row))
    return moved


def reduce_faces(model, part, percent):
    surface = surface_of(model.json, part)
    corners = triangle_corners(model, surface)
    before = face_count(model.json, surface)
    wanted = max(1, before * percent // 100)
    corners = fewer_faces(read_rows(model, surface["attributes"]["POSITION"]), corners, wanted, points_moved_by_shapes(model, surface))
    if not corners:
        raise Refusal(f"The part {part.label} has no faces to keep.")
    kept = sorted(set(corners))
    selected = {}
    for attributes in (surface["attributes"], *surface.get("targets", [])):
        for name, index in attributes.items():
            if index not in selected:
                selected[index] = add_selected(model, index, kept)
            attributes[name] = selected[index]
    place_of = {old: new for new, old in enumerate(kept)}
    surface["indices"] = add_indices(model, [place_of[corner] for corner in corners], len(kept))
    after = len(corners) // 3
    line = f"{part.label}: {before:,} to {after:,} faces."
    return line if after <= wanted else f"{line} Fewer is not possible: edges, seams and points that a face shape moves stay as they are."


def contents(document):
    faces = sum(face_count(document, surface) for surface in surfaces_of(document))
    return f"{faces:,} faces, {counted(len(list_at(document, 'materials')), 'material')}, {counted(len(list_at(document, 'images')), 'texture')}"


def make_lighter(options):
    largest = texture_limit(options.largest_texture)
    wishes = [face_wish(text) for text in options.faces]
    data = read_bytes(options.file)
    model = parse_model(data)
    check_rights(model.json, options.i_may_change_it)
    problem = new_file_problem(options.file, options.new_file, ".vrm")
    if problem:
        raise Refusal(problem)
    before = contents(model.json)
    unknown = declared_extensions(model.json)
    if unknown and wishes:
        raise Refusal(f"The file uses {plain_text(unknown)}, which this tool does not know, so faces cannot be reduced safely.")
    lines = [f"It uses {plain_text(unknown)}, which this tool does not know, so nothing was left out."] if unknown else []
    if not unknown and not options.keep_unused:
        lines += unused_left_out(model)
    lines += [reduce_faces(model, part, percent) for part, percent in wished_surfaces(model.json, wishes)]
    if not options.keep_textures:
        lines += textures_scaled(model, largest)
    if not unknown:
        drop_unused(model, LEFT_OVER_DATA)
    packed = pack_model(model)
    write_new_file(options.new_file, packed)
    return [
        f"Wrote {plain_text(file_name(options.new_file))}. {plain_text(file_name(options.file))} was not changed.",
        *(f"  {line}" for line in lines),
        f"  Before: {in_bytes(len(data))}, {before}",
        f"  After: {in_bytes(len(packed))}, {contents(model.json)}",
    ], FINE


def parser():
    options = ToolParser("lighter.py", "Writes a lighter copy of a VRM character as a new file.")
    options.add_argument("file", help="the VRM character, which is never changed")
    options.add_argument("new_file", help="the new .vrm file, which must not be there yet")
    options.add_argument("--largest-texture", default=str(LARGEST_TEXTURE), metavar="PIXELS", help=f"the longest side a texture may keep ({LARGEST_TEXTURE})")
    options.add_argument("--keep-textures", action="store_true", help="do not make textures smaller")
    options.add_argument("--keep-unused", action="store_true", help="keep shapes, materials and textures nothing uses")
    options.add_argument("--faces", action="append", default=[], metavar="PART=PERCENT", help="keep only this share of the faces of a part, can be given again")
    options.add_argument("--i-may-change-it", action="store_true", help="you have permission although the licence in the file is not clear")
    return options


if __name__ == "__main__":
    run_tool(parser(), make_lighter, [FILE, NEW_FILE, *OPTIONS], __file__)
