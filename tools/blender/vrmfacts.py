import re
import unicodedata

from glbfile import expressions_of, is_count, list_at, record_at, records_at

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


def plain_text(value):
    if isinstance(value, dict):
        value = "a group of values"
    if isinstance(value, list):
        value = ", ".join("a list" if isinstance(entry, list) else plain_text(entry) for entry in value[:LONGEST_QUOTE])
    if isinstance(value, bool):
        value = "yes" if value else "no"
    text = "".join(" " if unicodedata.category(letter)[0] == "C" or unicodedata.category(letter) in ("Zl", "Zp") else letter for letter in str(value)[: 2 * LONGEST_QUOTE]).strip()
    return f"{text[:LONGEST_QUOTE]}..." if len(text) > LONGEST_QUOTE else text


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


def licence_fields(document):
    fields = [("copyright", record_at(document, "asset").get("copyright"))]
    for _, meta in licence_parts(document):
        fields += [(name, value) for name, value in meta.items() if name not in PICTURE_FIELDS]
    return [(plain_text(name), plain_text(value)) for name, value in fields if value not in (None, "", [])]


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
    return ", ".join(f"{names[version]}: {plain_text(meta.get(names[version], 'not given'))}" for version, meta in licence_parts(document))


def credit_line(document):
    version, meta = licence_parts(document)[0]
    makers = meta.get("authors") if version == 1 else meta.get("author")
    name = meta.get("name") if version == 1 else meta.get("title")
    return f"From {plain_text(name or 'a character without a name')} by {plain_text(makers or 'an unnamed maker').rstrip('.')}. {licence_in_words(document)}."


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
    return len(roots), nodes_under(document, roots), sum(len(list_at(group, "colliders")) for group in records_at(part, "colliderGroups"))


def nodes_under(document, roots):
    nodes = list_at(document, "nodes")
    pending = [root for root in roots if is_count(root) and root < len(nodes)]
    reached = set()
    while pending:
        index = pending.pop()
        if index in reached:
            continue
        reached.add(index)
        pending.extend(nodes[index].get("children", []))
    return len(reached)
