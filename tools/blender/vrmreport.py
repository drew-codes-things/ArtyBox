from glbfile import BYTES_PER_MB, declared_extensions, description_bytes, list_at, surfaces_of
from picturefile import picture_kind, picture_size
from vrmfacts import (
    ALLOWED,
    BLINK,
    FACES,
    FORBIDDEN,
    LIPS,
    bone_in_words,
    changes_allowed,
    expression_count,
    licence_fields,
    missing_bones,
    node_levels,
    on_one_line,
    plain_text,
    spring_counts,
    spring_group_count,
    vrm_version,
    working_expressions,
    wrapped,
)
from vrmparts import CLOTHES, HAIR, face_count, parts_of
from vrmshapes import unused_shape_count

BYTES_PER_KB = 1024
BROWSER, DESKTOP = "browser", "desktop"
LARGEST_TEXTURE_SIDE = 8192
CONTINUED = " " * 6
LIMITS = {
    "file bytes": (64 * BYTES_PER_MB, 256 * BYTES_PER_MB),
    "description bytes": (4 * BYTES_PER_MB, 16 * BYTES_PER_MB),
    "texture pixels": (64 * 1024 * 1024, 256 * 1024 * 1024),
    "materials": (256, 1024),
    "nodes": (4096, 16384),
    "levels of nodes": (256, 256),
    "nodes with a mesh": (2000, 8000),
    "face shapes in one mesh": (512, 512),
    "expressions": (256, 256),
    "springs": (256, 256),
    "spring bone joints": (1024, 1024),
    "spring bone colliders": (256, 256),
}
LISTS_WITHOUT_EXTRAS = ("images", "textures", "samplers", "materials", "cameras", "skins", "animations", "accessors", "bufferViews", "buffers")
MOST_TEXTURES_LISTED = 60
CHANGE_WORDS = {ALLOWED: "allows changed copies", FORBIDDEN: "forbids changed copies, so the other tools refuse this file"}
UNCLEAR_WORDS = "does not clearly allow changed copies, so the other tools ask you to confirm that you may"


def in_bytes(count):
    return f"{count / BYTES_PER_MB:.1f} MB" if count >= BYTES_PER_MB else f"{count / BYTES_PER_KB:.0f} KB"


def counted(count, word):
    return f"{count:,} {word}{'' if count == 1 else 's'}"


def pictures_of(model):
    pictures = []
    for index, image in enumerate(list_at(model.json, "images")):
        data = model.views[image["bufferView"]] if "bufferView" in image else b""
        name = image.get("name") if isinstance(image.get("name"), str) and image["name"] else f"number {index + 1}"
        pictures.append({"name": plain_text(name), "kind": picture_kind(data), "size": picture_size(data), "bytes": len(data)})
    return pictures


def decoded_pixels(model, pictures):
    uploads = {(texture["source"], texture.get("sampler")) for texture in list_at(model.json, "textures") if "source" in texture}
    sizes = [pictures[source]["size"] for source, _ in uploads]
    return sum(size[0] * size[1] for size in sizes if size)


def amounts(model, sizes, pictures):
    document = model.json
    _, joints, colliders = spring_counts(document)
    return {
        **sizes,
        "texture pixels": decoded_pixels(model, pictures),
        "materials": len(list_at(document, "materials")),
        "nodes": len(list_at(document, "nodes")),
        "levels of nodes": len(node_levels(document)),
        "nodes with a mesh": sum("mesh" in node for node in list_at(document, "nodes")),
        "face shapes in one mesh": max((len(surface.get("targets", [])) for surface in surfaces_of(document)), default=0),
        "expressions": expression_count(document),
        "springs": spring_group_count(document),
        "spring bone joints": joints,
        "spring bone colliders": colliders,
    }


def carries_extras(root):
    pending = [root]
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            if "extras" in value:
                return True
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
    return False


def refusals(model, pictures):
    found = [f"It uses the extra feature {plain_text(name)}, which ArtyBox does not read. Turn it off and export again." for name in declared_extensions(model.json)]
    if vrm_version(model.json) is None:
        found.append("Its VRM part does not give a version ArtyBox reads. Export it again as VRM 1.0.")
    missing = missing_bones(model.json)
    if missing:
        found.append(f"Bones it needs are missing: {', '.join(bone_in_words(bone) for bone in missing)}. Assign them and export again.")
    for kind in LISTS_WITHOUT_EXTRAS:
        if carries_extras(list_at(model.json, kind)):
            found.append(f"Its {kind} carry extra values (extras), which ArtyBox does not take there. Export it again without custom properties.")
    for picture in pictures:
        if picture["size"] is None:
            found.append(f"The texture {picture['name']} is not a PNG or JPEG picture that can be read.")
        elif max(picture["size"]) > LARGEST_TEXTURE_SIDE:
            found.append(f"The texture {picture['name']} is larger than {LARGEST_TEXTURE_SIDE} pixels on a side.")
    return found


def limit_findings(model, sizes, pictures):
    findings = {BROWSER: [], DESKTOP: []}
    for name, amount in amounts(model, sizes, pictures).items():
        for place, limit in zip((BROWSER, DESKTOP), LIMITS[name]):
            if amount > limit:
                findings[place].append(f"It has {amount:,} {name}, and ArtyBox takes {limit:,} ({'in the browser' if place == BROWSER else 'also in the desktop app'}).")
    return findings


def verdict(model, sizes, pictures):
    refused = refusals(model, pictures)
    limits = limit_findings(model, sizes, pictures)
    if refused or limits[DESKTOP]:
        return ["ArtyBox will not open this file:", *refused, *limits[DESKTOP]], False
    if limits[BROWSER]:
        return ["Only the desktop app opens this file. In the browser it is too heavy:", *limits[BROWSER], "A lighter copy may fit."], True
    return ["Nothing was found that keeps ArtyBox from opening this file."], True


def expression_lines(document):
    working = working_expressions(document)
    faces = [name for name in FACES if name not in working]
    lips = [name for name in LIPS if name not in working]
    lines = [f"Face shapes missing: {', '.join(faces) or 'none'}", f"Lip shapes missing: {', '.join(lips) or 'none'}", f"Blink: {'yes' if BLINK in working else 'missing'}"]
    return lines, faces, lips, BLINK in working


def behaviour_lines(faces, lips, blinks):
    lines = []
    if len(faces) == len(FACES):
        lines.append("The face stays the same whatever the character feels.")
    elif faces:
        lines.append("For a missing face shape ArtyBox uses the nearest one, or keeps the plain face.")
    if len(lips) == len(LIPS):
        lines.append("The mouth does not move while the character speaks.")
    elif lips:
        lines.append("For a missing lip shape ArtyBox uses the nearest one.")
    if not blinks:
        lines.append("The character does not blink.")
    return lines


def texture_lines(pictures):
    lines = [f"Textures: {len(pictures)}, {in_bytes(sum(picture['bytes'] for picture in pictures))}"]
    for picture in pictures[:MOST_TEXTURES_LISTED]:
        size = f"{picture['size'][0]} x {picture['size'][1]} pixels" if picture["size"] else "size not readable"
        lines.append(f"  {picture['name']}: {size}, {in_bytes(picture['bytes'])}")
    if len(pictures) > MOST_TEXTURES_LISTED:
        lines.append(f"  and {len(pictures) - MOST_TEXTURES_LISTED} more")
    return lines


def content_lines(model, byte_count, pictures):
    document = model.json
    parts = parts_of(document)
    materials = len(list_at(document, "materials"))
    used = len({surface["material"] for surface in surfaces_of(document) if "material" in surface})
    unused_shapes = unused_shape_count(document)
    springs, joints, colliders = spring_counts(document)
    missing = missing_bones(document)
    return [
        f"Size: {in_bytes(byte_count)}",
        f"Faces: {sum(face_count(document, surface) for surface in surfaces_of(document)):,}",
        *texture_lines(pictures),
        f"Materials: {materials}{f', {materials - used} not used by any part' if used < materials else ''}",
        f"Parts to wear: {counted(sum(part.kind == CLOTHES for part in parts), 'piece')} of clothing, {sum(part.kind == HAIR for part in parts)} of hair",
        f"Bones missing: {', '.join(bone_in_words(bone) for bone in missing) or 'none'}",
        *([f"Shapes no expression uses: {unused_shapes}"] if unused_shapes else []),
        f"Spring bones: {counted(springs, 'chain')}, {counted(joints, 'joint')}, {counted(colliders, 'collider')}",
    ]


def licence_lines(document):
    lines = ["Licence, as the file gives it:"]
    lines += [line for name, value in licence_fields(document) for line in wrapped(f"  {on_one_line(name)}: {on_one_line(value)}", CONTINUED)] or ["  nothing is given"]
    return [*lines, f"  In short: it {CHANGE_WORDS.get(changes_allowed(document), UNCLEAR_WORDS)}."]


def report_on(name, model, data):
    document = model.json
    pictures = pictures_of(model)
    judged, opens = verdict(model, {"file bytes": len(data), "description bytes": description_bytes(data)}, pictures)
    shapes, faces, lips, blinks = expression_lines(document)
    version = {1: "VRM 1.0", 0: "VRM 0.x", None: "VRM of an unknown version"}[vrm_version(document)]
    body = [*content_lines(model, len(data), pictures), *shapes, *licence_lines(document), "What ArtyBox does with it:"]
    body += [f"  {line}" for line in [*judged, *(behaviour_lines(faces, lips, blinks) if opens else [])]]
    return [f"{name}: {version}", *(f"  {line}" for line in body)], opens
