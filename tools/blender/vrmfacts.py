import json
import re
import textwrap
import unicodedata

from glbfile import ModelFileError, expressions_of, is_count, list_at, record_at, records_at

LONGEST_QUOTE = 120
READ_VRM1_VERSIONS = ("1.0", "1.0-beta")
SIDES = ("left", "right")
NEEDED_BONES = ("hips", "spine", "head", *(f"{side}{part}" for side in SIDES for part in ("UpperArm", "LowerArm", "Hand", "UpperLeg", "LowerLeg", "Foot")))
OLD_THUMB_NAMES = {f"{side}Thumb{old}": f"{side}Thumb{new}" for side in SIDES for old, new in (("Proximal", "Metacarpal"), ("Intermediate", "Proximal"))}
OLD_EXPRESSION_NAMES = {"joy": "happy", "sorrow": "sad", "fun": "relaxed", "a": "aa", "i": "ih", "u": "ou", "e": "ee", "o": "oh"}
FACES = ("happy", "angry", "sad", "relaxed", "surprised")
LIPS = ("aa", "ih", "ou", "ee", "oh")
BLINK = "blink"
ALLOWED, FORBIDDEN, UNCLEAR = "allowed", "forbidden", "unclear"
VRM1_CHANGES = {"prohibited": FORBIDDEN, "allowModification": ALLOWED, "allowModificationRedistribution": ALLOWED}
VRM0_CHANGES = {
    "Redistribution_Prohibited": UNCLEAR,
    "CC0": ALLOWED,
    "CC_BY": ALLOWED,
    "CC_BY_NC": ALLOWED,
    "CC_BY_SA": ALLOWED,
    "CC_BY_NC_SA": ALLOWED,
    "CC_BY_ND": FORBIDDEN,
    "CC_BY_NC_ND": FORBIDDEN,
}
PICTURE_FIELDS = ("texture", "thumbnailImage")
TECHNICAL_FIELDS = ("version", "minVersion", "generator")
RIGHTS_NOTES = "KHR_xmp_json_ld"
LINE_WIDTH = 100


def on_one_line(text):
    return "".join(" " if unicodedata.category(letter)[0] == "C" or unicodedata.category(letter) in ("Zl", "Zp") else letter for letter in text).strip()


def plain_text(value):
    if isinstance(value, dict):
        value = "a group of values"
    if isinstance(value, list):
        value = ", ".join("a list" if isinstance(entry, list) else plain_text(entry) for entry in value[:LONGEST_QUOTE])
    if isinstance(value, bool):
        value = "yes" if value else "no"
    text = on_one_line(str(value)[: 2 * LONGEST_QUOTE])
    return f"{text[:LONGEST_QUOTE]}..." if len(text) > LONGEST_QUOTE else text


def whole_text(value):
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, list):
        return ", ".join(entry if isinstance(entry, str) else as_json(entry) for entry in value)
    return as_json(value)


def as_json(value):
    try:
        return json.dumps(value, ensure_ascii=False)
    except RecursionError as error:
        raise ModelFileError("Its licence is nested too deep to be shown in full.") from error


def wrapped(text, indent=""):
    return textwrap.wrap(text, LINE_WIDTH, subsequent_indent=indent, break_long_words=False, break_on_hyphens=False)


def vrm1_of(document):
    return record_at(document, "extensions", "VRMC_vrm")


def vrm0_of(document):
    return record_at(document, "extensions", "VRM")


def vrm_version(document):
    if vrm1_of(document).get("specVersion") in READ_VRM1_VERSIONS and "VRMC_vrm" in list_at(document, "extensionsUsed"):
        return 1
    return 0 if vrm0_of(document) else None


def is_vrm(document):
    return bool(vrm0_of(document) or vrm1_of(document))


def licence_parts(document):
    return [(version, record_at(part, "meta")) for version, part in ((1, vrm1_of(document)), (0, vrm0_of(document))) if part]


def given_fields(record, left_out):
    return [(name, whole_text(value)) for name, value in record.items() if name not in left_out and value not in (None, "", [], {})]


def licence_fields(document, already_told=()):
    fields = given_fields(record_at(document, "asset"), TECHNICAL_FIELDS) + given_fields(record_at(document, "extensions", RIGHTS_NOTES), ())
    for position, (_, meta) in enumerate(licence_parts(document)):
        fields += given_fields(meta, (*PICTURE_FIELDS, *(already_told if position == 0 else ())))
    return fields


def text_or_none(value):
    return value if isinstance(value, str) else None


def changes_allowed_by(version, meta):
    if version == 1:
        return VRM1_CHANGES.get(text_or_none(meta.get("modification")), FORBIDDEN)
    return VRM0_CHANGES.get(text_or_none(meta.get("licenseName")), UNCLEAR)


def changes_allowed(document):
    answers = [changes_allowed_by(version, meta) for version, meta in licence_parts(document)]
    return next((answer for answer in (FORBIDDEN, UNCLEAR) if answer in answers), ALLOWED)


def licence_in_words(document):
    names = {1: "modification", 0: "licenseName"}
    return ", ".join(f"{names[version]}: {on_one_line(whole_text(meta.get(names[version], 'not given')))}" for version, meta in licence_parts(document))


def credit_line(document):
    version, meta = licence_parts(document)[0]
    name_field, makers_field = ("name", "authors") if version == 1 else ("title", "author")
    name = whole_text(meta.get(name_field) or "a character without a name")
    makers = whole_text(meta.get(makers_field) or "an unnamed maker")
    terms = "; ".join(f"{field}: {text}" for field, text in licence_fields(document, already_told=(name_field, makers_field)))
    return f"From {name} by {makers}{'' if makers.endswith('.') else '.'} {terms}".rstrip()


def human_bones(document):
    if vrm_version(document) == 1:
        entries = [(bone, entry.get("node")) for bone, entry in record_at(vrm1_of(document), "humanoid", "humanBones").items() if isinstance(entry, dict)]
    else:
        entries = [(entry.get("bone"), entry.get("node")) for entry in records_at(record_at(vrm0_of(document), "humanoid"), "humanBones")]
        entries = [(OLD_THUMB_NAMES.get(bone, bone), node) for bone, node in entries if isinstance(bone, str)]
    count = len(list_at(document, "nodes"))
    return {bone: node for bone, node in entries if is_count(node) and node < count}


def missing_bones(document):
    bones = human_bones(document)
    return [bone for bone in NEEDED_BONES if bone not in bones]


def bone_in_words(bone):
    return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", bone).lower()


def old_expression_name(group):
    preset = text_or_none(group.get("presetName")) or "unknown"
    name = OLD_EXPRESSION_NAMES.get(preset.lower(), preset.lower())
    return (text_or_none(group.get("name")) or "").lower() if name == "unknown" else name


def working_expressions(document):
    if vrm_version(document) == 1:
        kinds = ("morphTargetBinds", "materialColorBinds", "textureTransformBinds")
        return {name.lower() for name, expression in expressions_of(document) if any(list_at(expression, kind) for kind in kinds)}
    groups = records_at(record_at(vrm0_of(document), "blendShapeMaster"), "blendShapeGroups")
    return {old_expression_name(group) for group in groups if list_at(group, "binds") or list_at(group, "materialValues")}


def expression_count(document):
    if vrm_version(document) == 1:
        return sum(1 for _ in expressions_of(document))
    return len(list_at(record_at(vrm0_of(document), "blendShapeMaster"), "blendShapeGroups"))


def spring_counts(document):
    if vrm_version(document) == 1:
        part = record_at(document, "extensions", "VRMC_springBone")
        springs = records_at(part, "springs")
        return len(springs), sum(len(list_at(spring, "joints")) for spring in springs), len(list_at(part, "colliders"))
    part = record_at(vrm0_of(document), "secondaryAnimation")
    roots = [root for group in records_at(part, "boneGroups") for root in list_at(group, "bones")]
    collider_groups = records_at(part, "colliderGroups")
    totals = objects_from_node_down(document, collider_groups)
    joints = sum(totals[root] for root in roots if is_count(root) and root < len(totals))
    return len(roots), joints, sum(len(list_at(group, "colliders")) for group in collider_groups)


def spring_group_count(document):
    springs = list_at(record_at(document, "extensions", "VRMC_springBone"), "springs")
    return max(len(springs), len(list_at(record_at(vrm0_of(document), "secondaryAnimation"), "boneGroups")))


def loaded_objects(document, node):
    surfaces = len(document["meshes"][node["mesh"]]["primitives"]) if "mesh" in node else 0
    return 1 + (surfaces if surfaces > 1 else 0)


def objects_from_node_down(document, collider_groups):
    nodes = list_at(document, "nodes")
    totals = [loaded_objects(document, node) for node in nodes]
    for group in collider_groups:
        if is_count(group.get("node")) and group["node"] < len(nodes):
            totals[group["node"]] += len(list_at(group, "colliders"))
    for level in reversed(node_levels(document)):
        for index in level:
            totals[index] += sum(totals[child] for child in nodes[index].get("children", []))
    return totals


def node_levels(document):
    nodes = list_at(document, "nodes")
    children = {child for node in nodes for child in node.get("children", [])}
    level = [index for index in range(len(nodes)) if index not in children]
    levels = []
    while level:
        levels.append(level)
        level = [child for index in level for child in nodes[index].get("children", [])]
    return levels
