import copy
import struct

from glbfile import (
    FLOAT,
    Model,
    ModelFileError,
    add_indices,
    add_selected,
    bounds,
    drop_unused,
    list_at,
    unknown_extensions,
)
from restpose import part_at_rest, world_matrices
from vrmfacts import credit_line, human_bones, plain_text
from vrmparts import surface_of

LOOKS = ("materials", "textures", "images", "samplers")
SHARED_LISTS = (*LOOKS, "accessors", "bufferViews", "buffers")
UNUSED_KINDS = (*LOOKS, "accessors", "bufferViews")
CARRIED_ATTRIBUTES = ("TEXCOORD_", "COLOR_")
GENERATOR = "artybox outfit tool"


def add_rows(model, rows):
    view = model.add_view(struct.pack(f"<{3 * len(rows)}f", *(number for row in rows for number in row)))
    return model.add_accessor(bufferView=view, componentType=FLOAT, count=len(rows), type="VEC3")


def item_surface(model, item, part, worlds, origin):
    source = surface_of(model.json, part)
    kept, points, normals, indices = part_at_rest(model, part, worlds, origin)
    attributes = {"POSITION": add_rows(item, points)}
    item.json["accessors"][attributes["POSITION"]].update(rounded_bounds(points))
    if normals:
        attributes["NORMAL"] = add_rows(item, normals)
    for name, index in source["attributes"].items():
        if name.startswith(CARRIED_ATTRIBUTES):
            attributes[name] = add_selected(item, index, kept)
    surface = {"attributes": attributes, "indices": add_indices(item, indices, len(kept))}
    return {**surface, "material": source["material"]} if "material" in source else surface


def rounded_bounds(points):
    return {name: list(struct.unpack("<3f", struct.pack("<3f", *corner))) for name, corner in bounds(points).items()}


def used_extensions(document):
    found = set()
    for material in list_at(document, "materials"):
        pending = [material]
        while pending:
            value = pending.pop()
            if isinstance(value, dict):
                found.update(value["extensions"] if isinstance(value.get("extensions"), dict) else ())
                pending.extend(value.values())
            elif isinstance(value, list):
                pending.extend(value)
    return sorted(found)


def item_model(model, parts, bone):
    document = model.json
    looks = copy.deepcopy({key: document[key] for key in SHARED_LISTS if key in document})
    unknown = unknown_extensions({key: looks.get(key, []) for key in LOOKS})
    if unknown:
        raise ModelFileError(f"Its materials use {plain_text(unknown)}, which ArtyBox does not read.")
    item = Model({"asset": {"version": "2.0", "generator": GENERATOR, "copyright": credit_line(document)}, **looks}, list(model.views))
    worlds = world_matrices(document)
    origin = worlds[human_bones(document)[bone]][12:15]
    meshes = [{"name": part.name, "primitives": [item_surface(model, item, part, worlds, origin)]} for part in parts]
    item.json.update(meshes=meshes, nodes=[{"name": part.name, "mesh": index} for index, part in enumerate(parts)])
    item.json.update(scene=0, scenes=[{"nodes": list(range(len(parts)))}])
    drop_unused(item, UNUSED_KINDS)
    extensions = used_extensions(item.json)
    if extensions:
        item.json["extensionsUsed"] = extensions
    return item
