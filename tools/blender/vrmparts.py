import re
from collections import Counter
from dataclasses import dataclass

from glbfile import ModelFileError, list_at, parents_of, read_numbers, read_rows
from vrmfacts import human_bones, plain_text

TRIANGLES, TRIANGLE_STRIP, TRIANGLE_FAN = 4, 5, 6
HAIR, CLOTHES, BODY, UNSURE = "hair", "clothes", "body", "unsure"
KIND_WORDS = (
    (CLOTHES, ("accessor", "apron", "belt", "boot", "bottoms", "cape", "cloth", "coat", "dress", "glasses", "glove", "hat", "hoodie", "jacket", "jeans", "kimono", "necktie", "onepiece", "pants", "ribbon", "robe", "sandal", "scarf", "shirt", "shoe", "shorts", "skirt", "sleeve", "sneaker", "sock", "stocking", "suit", "sweater", "tops", "trousers", "underwear", "uniform", "vest")),
    (HAIR, ("ahoge", "bangs", "braid", "hair", "ponytail", "twintail")),
    (BODY, ("arm", "body", "brow", "ear", "eye", "face", "foot", "hand", "head", "iris", "leg", "lash", "mouth", "nail", "neck", "skin", "teeth", "tongue", "tooth")),
)
WORD = re.compile(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])")


@dataclass(frozen=True)
class Part:
    number: int
    node: int
    mesh: int
    surface: int
    material_name: str
    node_name: str
    kind: str
    faces: int

    @property
    def name(self):
        return self.material_name or self.node_name or f"part {self.number}"

    @property
    def label(self):
        inside = f" in {plain_text(self.node_name)}" if self.node_name and self.node_name != self.name else ""
        return f"{plain_text(self.name)}{inside}"


def kind_of_name(name):
    words = [word.lower() for word in WORD.findall(name)]
    return next((kind for kind, starts in KIND_WORDS if any(word.startswith(starts) for word in words)), UNSURE)


def kind_of(material_name, node_name):
    kind = kind_of_name(material_name)
    return kind_of_name(node_name) if kind == UNSURE else kind


def text_name(entry):
    name = entry.get("name")
    return name if isinstance(name, str) else ""


def surface_of(document, part):
    return document["meshes"][part.mesh]["primitives"][part.surface]


def corner_count(document, surface):
    source = surface["indices"] if "indices" in surface else surface["attributes"].get("POSITION")
    return 0 if source is None else document["accessors"][source]["count"]


def face_count(document, surface):
    corners = corner_count(document, surface)
    mode = surface.get("mode", TRIANGLES)
    if mode == TRIANGLES:
        return corners // 3
    return max(0, corners - 2) if mode in (TRIANGLE_STRIP, TRIANGLE_FAN) else 0


def parts_of(document):
    parts = []
    for node_index, node in enumerate(list_at(document, "nodes")):
        if "mesh" not in node:
            continue
        mesh = document["meshes"][node["mesh"]]
        node_name = text_name(node) or text_name(mesh)
        for surface_index, surface in enumerate(mesh["primitives"]):
            material_name = text_name(document["materials"][surface["material"]]) if "material" in surface else ""
            parts.append(Part(len(parts) + 1, node_index, node["mesh"], surface_index, material_name, node_name, kind_of(material_name, node_name), face_count(document, surface)))
    return parts


def chosen_parts(parts, choice):
    if re.fullmatch(r"[0-9]{1,9}", choice):
        return [part for part in parts if part.number == int(choice)]
    return [part for part in parts if choice in (part.material_name, part.node_name)]


def triangle_corners(model, surface):
    if surface.get("mode", TRIANGLES) != TRIANGLES:
        raise ModelFileError("One of its surfaces is not made of plain triangles. Export it again with triangles.")
    if "POSITION" not in surface["attributes"]:
        raise ModelFileError("One of its surfaces has no points.")
    accessors = model.json["accessors"]
    points = accessors[surface["attributes"]["POSITION"]]
    if points["type"] != "VEC3":
        raise ModelFileError("The points of one of its surfaces are malformed.")
    if any(accessors[index]["count"] != points["count"] for index in surface["attributes"].values()):
        raise ModelFileError("One of its surfaces has a different number of points in each of its lists.")
    if "indices" not in surface:
        corners = range(points["count"])
    else:
        corners = read_numbers(model, surface["indices"])
        if accessors[surface["indices"]]["type"] != "SCALAR" or any(not isinstance(corner, int) or not 0 <= corner < points["count"] for corner in corners):
            raise ModelFileError("One of its surfaces uses points that are not there.")
    return list(corners[: len(corners) // 3 * 3])


def nearest_bone(document, node, parents, bone_of_node):
    while node is not None and node not in bone_of_node:
        node = parents.get(node)
    return bone_of_node.get(node)


def skin_joints(model, part):
    skin = model.json["nodes"][part.node].get("skin")
    return None if skin is None else model.json["skins"][skin].get("joints", [])


def point_weights(model, part):
    attributes = surface_of(model.json, part)["attributes"]
    joint_count = len(skin_joints(model, part))
    if "JOINTS_0" not in attributes or "WEIGHTS_0" not in attributes:
        raise ModelFileError(f"The part {part.label} has bones but does not say which point follows which.")
    joints = [read_rows(model, attributes[name]) for name in sorted(attributes) if name.startswith("JOINTS_")]
    weights = [read_rows(model, attributes[name]) for name in sorted(attributes) if name.startswith("WEIGHTS_")]
    points = []
    for rows in zip(*joints, *weights):
        numbers = [number for row in rows[: len(joints)] for number in row]
        shares = [share for row in rows[len(joints) :] for share in row]
        pairs = [(joint, share) for joint, share in zip(numbers, shares) if share > 0]
        if any(joint >= joint_count for joint, _ in pairs):
            raise ModelFileError(f"The part {part.label} follows a bone that is not there.")
        total = sum(share for _, share in pairs)
        points.append([(joint, share / total) for joint, share in pairs])
    return points


def bone_shares(model, part, parents=None):
    parents = parents_of(model.json) if parents is None else parents
    bone_of_node = {node: bone for bone, node in human_bones(model.json).items()}
    joints = skin_joints(model, part)
    if joints is None:
        return Counter({nearest_bone(model.json, part.node, parents, bone_of_node): 1.0})
    bones = [nearest_bone(model.json, joint, parents, bone_of_node) for joint in joints]
    points = point_weights(model, part)
    shares = Counter()
    for corner in set(triangle_corners(model, surface_of(model.json, part))):
        for joint, share in points[corner]:
            shares[bones[joint]] += share
    return shares
