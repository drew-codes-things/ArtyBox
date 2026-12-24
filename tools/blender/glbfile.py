import json
import math
import os
import secrets
import stat
import struct
from dataclasses import dataclass
from pathlib import Path

GLB_MAGIC = 0x46546C67
GLB_VERSION = 2
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942
HEADER_BYTES = 12
CHUNK_HEADER_BYTES = 8
ALIGNMENT = 4
BYTES_PER_MB = 1024 * 1024
LARGEST_FILE_BYTES = 1024 * BYTES_PER_MB
LARGEST_JSON_BYTES = 16 * BYTES_PER_MB
LEAST_CLAIM_ALLOWED = BYTES_PER_MB
CLAIMED_BYTES_PER_FILE_BYTE = 16
LARGEST_STRIDE = 252
BYTE, UNSIGNED_BYTE, SHORT, UNSIGNED_SHORT, UNSIGNED_INT, FLOAT = 5120, 5121, 5122, 5123, 5125, 5126
COMPONENTS = {
    BYTE: ("b", 1, 127),
    UNSIGNED_BYTE: ("B", 1, 255),
    SHORT: ("h", 2, 32767),
    UNSIGNED_SHORT: ("H", 2, 65535),
    UNSIGNED_INT: ("I", 4, 4294967295),
    FLOAT: ("f", 4, 1),
}
INDEX_COMPONENTS = (UNSIGNED_BYTE, UNSIGNED_SHORT, UNSIGNED_INT)
SIZES = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
ENTRY_LISTS = ("accessors", "animations", "buffers", "bufferViews", "cameras", "images", "materials", "meshes", "nodes", "samplers", "scenes", "skins", "textures")
KNOWN_EXTENSIONS = frozenset({
    "KHR_materials_emissive_strength",
    "KHR_materials_unlit",
    "KHR_texture_transform",
    "VRM",
    "VRMC_materials_mtoon",
    "VRMC_node_constraint",
    "VRMC_springBone",
    "VRMC_vrm",
    "VRMC_vrm_animation",
})


class ModelFileError(Exception):
    pass


@dataclass
class Model:
    json: dict
    views: list

    def add_view(self, data, **fields):
        self.json.setdefault("bufferViews", []).append({"buffer": 0, "byteLength": len(data), **fields})
        self.views.append(data)
        return len(self.views) - 1

    def add_accessor(self, **fields):
        self.json.setdefault("accessors", []).append(fields)
        return len(self.json["accessors"]) - 1


def is_count(value):
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def record_at(root, *keys):
    for key in keys:
        root = root.get(key) if isinstance(root, dict) else None
    return root if isinstance(root, dict) else {}


def list_at(root, key):
    value = root.get(key) if isinstance(root, dict) else None
    return value if isinstance(value, list) else []


def records_at(root, key):
    return [entry for entry in list_at(root, key) if isinstance(entry, dict)]


def read_model(path):
    return parse_model(read_bytes(path))


def read_bytes(path):
    try:
        facts = os.stat(path)
        if not stat.S_ISREG(facts.st_mode):
            raise ModelFileError("It is not a file.")
        if facts.st_size > LARGEST_FILE_BYTES:
            raise ModelFileError(f"It is larger than {LARGEST_FILE_BYTES // BYTES_PER_MB} MB, so it was not read.")
        with open(path, "rb") as source:
            return source.read(LARGEST_FILE_BYTES + 1)
    except (OSError, ValueError) as error:
        raise ModelFileError(f"It could not be read: {getattr(error, 'strerror', None) or error}.") from error


def parse_model(data):
    document, binary = read_chunks(data)
    check_lists(document)
    views = read_views(document, binary)
    model = Model(document, views)
    check_accessors(model, len(data))
    check_references(document)
    check_node_tree(document)
    return model


def read_chunks(data):
    if len(data) < HEADER_BYTES + CHUNK_HEADER_BYTES:
        raise ModelFileError("It is not a 3D model file: it is too short.")
    magic, version, total = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC or version != GLB_VERSION:
        raise ModelFileError("It is not a 3D model file (glTF 2 binary), whatever its name says.")
    if total != len(data):
        raise ModelFileError(f"It is cut short or damaged: it says it has {total} bytes and has {len(data)}.")
    chunks = []
    offset = HEADER_BYTES
    while offset < len(data):
        if offset + CHUNK_HEADER_BYTES > len(data):
            raise ModelFileError("It is damaged: it ends in the middle of a part.")
        length, kind = struct.unpack_from("<II", data, offset)
        start = offset + CHUNK_HEADER_BYTES
        if length > len(data) - start:
            raise ModelFileError("It is damaged: a part claims more bytes than the file has.")
        chunks.append((kind, memoryview(data)[start : start + length]))
        if len(chunks) > 2:
            raise ModelFileError("It has more parts than a description and its data.")
        offset = start + length
    if chunks[0][0] != JSON_CHUNK or (len(chunks) == 2 and chunks[1][0] != BIN_CHUNK):
        raise ModelFileError("Its parts are not a description followed by its data.")
    return read_description(chunks[0][1]), chunks[1][1] if len(chunks) == 2 else memoryview(b"")


def description_bytes(data):
    return struct.unpack_from("<I", data, HEADER_BYTES)[0]


def read_description(chunk):
    if len(chunk) > LARGEST_JSON_BYTES:
        raise ModelFileError("The description inside it is far too long.")
    try:
        document = json.loads(bytes(chunk).decode("utf-8"), parse_constant=refuse_constant, parse_float=finite_number)
    except (ValueError, RecursionError) as error:
        raise ModelFileError("The description inside it cannot be read.") from error
    if not isinstance(document, dict):
        raise ModelFileError("The description inside it is not a glTF description.")
    return document


def refuse_constant(name):
    raise ValueError(f"{name} is not a number")


def finite_number(text):
    value = float(text)
    if not math.isfinite(value):
        raise ValueError(f"{text} is too large")
    return value


def check_lists(document):
    for key in ENTRY_LISTS:
        entries = document.get(key, [])
        if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries):
            raise ModelFileError(f"Its list of {key} is malformed.")
    for index, mesh in enumerate(list_at(document, "meshes")):
        surfaces = mesh.get("primitives")
        if not isinstance(surfaces, list) or not all(is_surface(surface) for surface in surfaces):
            raise ModelFileError(f"The surfaces of mesh {index} are malformed.")
        if len({len(surface.get("targets", [])) for surface in surfaces}) > 1:
            raise ModelFileError(f"The surfaces of mesh {index} do not have the same face shapes.")
    for key, field in (("nodes", "children"), ("scenes", "nodes"), ("skins", "joints")):
        for index, entry in enumerate(list_at(document, key)):
            if not isinstance(entry.get(field, []), list):
                raise ModelFileError(f"The {field} of {key} entry {index} are not a list.")


def is_surface(surface):
    if not isinstance(surface, dict) or not isinstance(surface.get("attributes"), dict):
        return False
    targets = surface.get("targets", [])
    return isinstance(targets, list) and all(isinstance(target, dict) for target in targets)


def read_views(document, binary):
    buffers = list_at(document, "buffers")
    if any("uri" in entry for entry in buffers + list_at(document, "images")):
        raise ModelFileError("It keeps data or a picture outside its main data. Nothing outside the file is ever opened. Export it as one file with the textures packed in.")
    if len(buffers) > 1 or any(not is_count(entry.get("byteLength")) or entry["byteLength"] > len(binary) for entry in buffers):
        raise ModelFileError("It claims more data than the file has.")
    views = []
    claimed = 0
    for index, view in enumerate(list_at(document, "bufferViews")):
        offset, length, stride = view.get("byteOffset", 0), view.get("byteLength"), view.get("byteStride", ALIGNMENT)
        if view.get("buffer") != 0 or not buffers or not is_count(offset) or not is_count(length) or offset + length > len(binary):
            raise ModelFileError(f"Data block {index} reaches past the end of the file's data.")
        if "extensions" in view:
            raise ModelFileError("Its data is compressed. Turn compression off and export it again.")
        if not is_count(stride) or not 0 < stride <= LARGEST_STRIDE:
            raise ModelFileError(f"Data block {index} has a wrong step size.")
        claimed += length
        if claimed > len(binary):
            raise ModelFileError("Its data blocks claim more bytes than the file has, so they overlap.")
        views.append(binary[offset : offset + length])
    return views


def element_bytes(accessor):
    return COMPONENTS[accessor["componentType"]][1] * SIZES[accessor["type"]]


def check_accessors(model, file_bytes):
    claimed = 0
    allowance = max(LEAST_CLAIM_ALLOWED, file_bytes * CLAIMED_BYTES_PER_FILE_BYTE)
    for index, accessor in enumerate(list_at(model.json, "accessors")):
        kinds = (accessor.get("componentType"), accessor.get("type"))
        if not is_count(kinds[0]) or not isinstance(kinds[1], str) or kinds[0] not in COMPONENTS or kinds[1] not in SIZES or not is_count(accessor.get("count")):
            raise ModelFileError(f"List of numbers {index} is malformed.")
        size = element_bytes(accessor)
        if "bufferView" in accessor:
            stride = view_stride(model, accessor.get("bufferView"), size, index)
            check_reach(model, accessor, index, max(0, accessor["count"] - 1) * stride + (size if accessor["count"] else 0))
        claimed += accessor["count"] * size
        if claimed > allowance:
            raise ModelFileError(f"List of numbers {index} claims {accessor['count']} entries, far more than the file has data for.")
        if "sparse" in accessor:
            check_sparse(model, accessor, index, size)


def view_stride(model, view_index, size, index):
    if not is_count(view_index) or view_index >= len(model.views):
        raise ModelFileError(f"List of numbers {index} names a data block that is not there.")
    return model.json["bufferViews"][view_index].get("byteStride", size)


def check_reach(model, part, index, length):
    offset = part.get("byteOffset", 0)
    if not is_count(offset) or offset + length > len(model.views[part["bufferView"]]):
        raise ModelFileError(f"List of numbers {index} reaches past the end of its data block.")


def check_sparse(model, accessor, index, size):
    sparse = accessor["sparse"] if isinstance(accessor["sparse"], dict) else {}
    count, indices, values = sparse.get("count"), sparse.get("indices"), sparse.get("values")
    if not is_count(count) or not 0 < count <= accessor["count"] or not isinstance(indices, dict) or not isinstance(values, dict):
        raise ModelFileError(f"The changed entries of list {index} are malformed.")
    if indices.get("componentType") not in INDEX_COMPONENTS:
        raise ModelFileError(f"The changed entries of list {index} are not counted in whole numbers.")
    for part, length in ((indices, COMPONENTS[indices["componentType"]][1]), (values, size)):
        view_stride(model, part.get("bufferView"), length, index)
        check_reach(model, part, index, count * length)


def texture_infos(material):
    pending = [("", material)]
    while pending:
        key, value = pending.pop()
        if isinstance(value, list):
            pending.extend((key, entry) for entry in value)
        elif isinstance(value, dict):
            if key.endswith("Texture"):
                yield value
            pending.extend((child, entry) for child, entry in value.items() if child != "extras")


def expressions_of(document):
    expressions = record_at(document, "extensions", "VRMC_vrm", "expressions")
    for group in ("preset", "custom"):
        for name, expression in record_at(expressions, group).items():
            if isinstance(expression, dict):
                yield name, expression


def surfaces_of(document):
    for mesh in list_at(document, "meshes"):
        yield from mesh["primitives"]


def strict_references(document):
    for surface in surfaces_of(document):
        for attributes in (surface["attributes"], *surface.get("targets", [])):
            yield from ((attributes, name, "accessors") for name in attributes)
        yield surface, "indices", "accessors"
        yield surface, "material", "materials"
    for node in list_at(document, "nodes"):
        yield node, "mesh", "meshes"
        yield node, "skin", "skins"
        children = node.get("children", [])
        yield from ((children, position, "nodes") for position in range(len(children)))
    for scene in list_at(document, "scenes"):
        roots = scene.get("nodes", [])
        yield from ((roots, position, "nodes") for position in range(len(roots)))
    for skin in list_at(document, "skins"):
        joints = skin.get("joints", [])
        yield from ((joints, position, "nodes") for position in range(len(joints)))
        yield skin, "inverseBindMatrices", "accessors"
    for animation in list_at(document, "animations"):
        for sampler in records_at(animation, "samplers"):
            yield sampler, "input", "accessors"
            yield sampler, "output", "accessors"
    for image in list_at(document, "images"):
        yield image, "bufferView", "bufferViews"
    for texture in list_at(document, "textures"):
        yield texture, "source", "images"
        yield texture, "sampler", "samplers"
    for material in list_at(document, "materials"):
        yield from ((info, "index", "textures") for info in texture_infos(material))
    vrm0 = record_at(document, "extensions", "VRM")
    for properties in records_at(vrm0, "materialProperties"):
        used = record_at(properties, "textureProperties")
        yield from ((used, name, "textures") for name in used)


def lenient_references(document):
    yield record_at(document, "extensions", "VRM", "meta"), "texture", "textures"
    yield record_at(document, "extensions", "VRMC_vrm", "meta"), "thumbnailImage", "images"
    for _, expression in expressions_of(document):
        for key in ("materialColorBinds", "textureTransformBinds"):
            yield from ((bind, "material", "materials") for bind in records_at(expression, key))


def data_references(document):
    for accessor in list_at(document, "accessors"):
        yield accessor, "bufferView", "bufferViews"
        sparse = record_at(accessor, "sparse")
        for part in ("indices", "values"):
            yield record_at(sparse, part), "bufferView", "bufferViews"


def is_present(holder, key):
    return isinstance(holder, list) or key in holder


def references(document):
    for holder, key, kind in (*strict_references(document), *lenient_references(document), *data_references(document)):
        if is_present(holder, key) and is_count(holder[key]) and holder[key] < len(list_at(document, kind)):
            yield holder, key, kind


def check_references(document):
    for holder, key, kind in strict_references(document):
        if not is_present(holder, key):
            continue
        value = holder[key]
        if not is_count(value) or value >= len(list_at(document, kind)):
            raise ModelFileError(f"It names an entry in its list of {kind} that is not there.")


def parents_of(document):
    parents = {}
    for index, node in enumerate(list_at(document, "nodes")):
        for child in node.get("children", []):
            parents.setdefault(child, index)
    return parents


def check_node_tree(document):
    nodes = list_at(document, "nodes")
    children = [child for node in nodes for child in node.get("children", [])]
    if len(set(children)) != len(children):
        raise ModelFileError("One of its nodes hangs under two others.")
    pending = sorted(set(range(len(nodes))) - set(children))
    reached = 0
    while pending:
        reached += 1
        pending.extend(nodes[pending.pop()].get("children", []))
    if reached != len(nodes):
        raise ModelFileError("Its nodes hang under each other in a loop.")


def unknown_extensions(root):
    found = set()
    pending = [root]
    while pending:
        value = pending.pop()
        if isinstance(value, list):
            pending.extend(value)
        elif isinstance(value, dict):
            if isinstance(value.get("extensions"), dict):
                found.update(set(value["extensions"]) - KNOWN_EXTENSIONS)
            pending.extend(child for key, child in value.items() if key != "extras")
    return sorted(found)


def declared_extensions(document):
    names = [name for key in ("extensionsUsed", "extensionsRequired") for name in list_at(document, key) if isinstance(name, str)]
    return sorted((set(names) - KNOWN_EXTENSIONS) | set(unknown_extensions(document)))


def drop_unused(model, kinds):
    for kind in kinds:
        entries = list_at(model.json, kind)
        found = [(holder, key) for holder, key, named in references(model.json) if named == kind]
        used = sorted({holder[key] for holder, key in found})
        if len(used) == len(entries):
            continue
        new_index = {old: new for new, old in enumerate(used)}
        for holder, key in found:
            holder[key] = new_index[holder[key]]
        if kind == "materials":
            drop_old_material_settings(model.json, used, len(entries))
        if kind == "bufferViews":
            model.views = [model.views[index] for index in used]
        keep_entries(model.json, kind, used)


def drop_old_material_settings(document, used, count):
    vrm0 = record_at(document, "extensions", "VRM")
    if len(list_at(vrm0, "materialProperties")) == count:
        vrm0["materialProperties"] = [vrm0["materialProperties"][index] for index in used]


def keep_entries(document, kind, used):
    document[kind] = [document[kind][index] for index in used]
    if not document[kind]:
        del document[kind]


def tight_bytes(model, part, count, size):
    view = model.views[part["bufferView"]]
    offset = part.get("byteOffset", 0)
    stride = model.json["bufferViews"][part["bufferView"]].get("byteStride", size)
    if stride == size:
        return bytes(view[offset : offset + count * size])
    return b"".join(view[start : start + size] for start in range(offset, offset + count * stride, stride))


def sparse_parts(model, accessor):
    sparse = accessor["sparse"]
    letter, width, _ = COMPONENTS[sparse["indices"]["componentType"]]
    places = struct.unpack(f"<{sparse['count']}{letter}", tight_bytes(model, sparse["indices"], sparse["count"], width))
    if max(places) >= accessor["count"]:
        raise ModelFileError("A list of numbers changes entries that are not there.")
    return places, tight_bytes(model, sparse["values"], sparse["count"], element_bytes(accessor))


def whole_bytes(model, accessor):
    size = element_bytes(accessor)
    count = accessor["count"]
    data = tight_bytes(model, accessor, count, size) if "bufferView" in accessor else bytes(count * size)
    if "sparse" not in accessor:
        return data
    data = bytearray(data)
    places, changed = sparse_parts(model, accessor)
    for position, place in enumerate(places):
        data[place * size : (place + 1) * size] = changed[position * size : (position + 1) * size]
    return bytes(data)


def read_numbers(model, index):
    accessor = model.json["accessors"][index]
    letter, _, largest = COMPONENTS[accessor["componentType"]]
    data = whole_bytes(model, accessor)
    values = struct.unpack(f"<{accessor['count'] * SIZES[accessor['type']]}{letter}", data)
    if accessor.get("normalized") is True and largest != 1:
        return [max(-1.0, value / largest) for value in values]
    return values


def read_rows(model, index):
    values = read_numbers(model, index)
    size = SIZES[model.json["accessors"][index]["type"]]
    return list(zip(*[iter(values)] * size))


def bounds(rows):
    columns = list(zip(*rows))
    return {"min": [min(column) for column in columns], "max": [max(column) for column in columns]}


def add_attribute(model, data, count, fields):
    size = element_bytes(fields)
    step = size + -size % ALIGNMENT
    if step == size:
        view = model.add_view(data)
    else:
        view = model.add_view(b"".join(data[start : start + size].ljust(step, b"\0") for start in range(0, len(data), size)), byteStride=step)
    return model.add_accessor(bufferView=view, count=count, **fields)


def add_selected(model, index, kept):
    accessor = model.json["accessors"][index]
    size = element_bytes(accessor)
    fields = {key: accessor[key] for key in accessor if key not in ("bufferView", "byteOffset", "count", "sparse", "min", "max")}
    if "sparse" in accessor and "bufferView" not in accessor:
        added = add_selected_changes(model, accessor, kept, fields, size)
    else:
        data = whole_bytes(model, accessor)
        added = add_attribute(model, b"".join(data[place * size : (place + 1) * size] for place in kept), len(kept), fields)
    if "min" in accessor or "max" in accessor:
        model.json["accessors"][added].update(bounds(read_rows(model, added)))
    return added


def add_selected_changes(model, accessor, kept, fields, size):
    places, changed = sparse_parts(model, accessor)
    position_of = {place: position for position, place in enumerate(places)}
    pairs = [(new, position_of[old]) for new, old in enumerate(kept) if old in position_of]
    if not pairs:
        return model.add_accessor(count=len(kept), **fields)
    indices = model.add_view(struct.pack(f"<{len(pairs)}I", *(new for new, _ in pairs)))
    values = model.add_view(b"".join(changed[position * size : (position + 1) * size] for _, position in pairs))
    sparse = {"count": len(pairs), "indices": {"bufferView": indices, "componentType": UNSIGNED_INT}, "values": {"bufferView": values}}
    return model.add_accessor(count=len(kept), sparse=sparse, **fields)


def add_indices(model, indices, point_count):
    kind = UNSIGNED_SHORT if point_count <= COMPONENTS[UNSIGNED_SHORT][2] else UNSIGNED_INT
    view = model.add_view(struct.pack(f"<{len(indices)}{COMPONENTS[kind][0]}", *indices))
    return model.add_accessor(bufferView=view, componentType=kind, count=len(indices), type="SCALAR")


def pack_model(model):
    binary = bytearray()
    for view, data in zip(list_at(model.json, "bufferViews"), model.views):
        view.update(byteOffset=len(binary), byteLength=len(data))
        binary += data
        binary += bytes(-len(binary) % ALIGNMENT)
    model.json["buffers"] = [{**(list_at(model.json, "buffers") or [{}])[0], "byteLength": len(binary)}]
    try:
        text = json.dumps(model.json, separators=(",", ":"), allow_nan=False).encode("ascii")
    except (ValueError, RecursionError) as error:
        raise ModelFileError("Its description cannot be written again.") from error
    text += b" " * (-len(text) % ALIGNMENT)
    total = HEADER_BYTES + 2 * CHUNK_HEADER_BYTES + len(text) + len(binary)
    data = b"".join([
        struct.pack("<III", GLB_MAGIC, GLB_VERSION, total),
        struct.pack("<II", len(text), JSON_CHUNK),
        text,
        struct.pack("<II", len(binary), BIN_CHUNK),
        binary,
    ])
    parse_model(data)
    return data


def new_file_problem(source, target, ending):
    target = Path(target)
    if target.suffix.lower() != ending:
        return f"The new file must end in {ending}."
    if os.path.lexists(target):
        is_original = target.exists() and os.path.samefile(source, target)
        return "The new file is the original. The original is never changed: give another name." if is_original else "There is already a file with the new name. Nothing is ever written over: give another name."
    if not target.parent.is_dir():
        return "The folder for the new file is not there."
    return None


def write_new_file(target, data):
    target = Path(target)
    part = target.with_name(f".artybox-{secrets.token_hex(8)}.part")
    try:
        try:
            write_whole(part, data)
            put_in_place(part, target)
        finally:
            part.unlink(missing_ok=True)
    except OSError as error:
        raise ModelFileError(f"The new file could not be written: {error.strerror or error}.") from error


def write_whole(path, data):
    with open(path, "xb") as output:
        output.write(data)
        output.flush()
        os.fsync(output.fileno())
    if not holds(path, memoryview(data)):
        raise ModelFileError("The new file could not be written: the disk did not keep all of it.")


def holds(path, data):
    with open(path, "rb") as written:
        same = all(written.read(BYTES_PER_MB) == data[start : start + BYTES_PER_MB] for start in range(0, len(data), BYTES_PER_MB))
        return same and not written.read(1)


def put_in_place(part, target):
    try:
        os.link(part, target)
    except FileExistsError:
        raise
    except OSError:
        put_in_place_without_links(part, target)


def put_in_place_without_links(part, target):
    with open(target, "xb"):
        pass
    try:
        os.replace(part, target)
    except BaseException:
        os.unlink(target)
        raise
