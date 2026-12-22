SIDES = (("left", 1), ("right", -1))
FINGERS = ("Index", "Middle", "Ring", "Little")
SEGMENTS = ("Proximal", "Intermediate", "Distal")
THUMB_SEGMENTS = ("Metacarpal", "Proximal", "Distal")

HIPS_HEIGHT = 0.93
HIP_HALF_WIDTH = 0.083
HIP_DROP = 0.045
THIGH_LENGTH = 0.385
SHIN_LENGTH = 0.418
ANKLE_HEIGHT = HIPS_HEIGHT - HIP_DROP - THIGH_LENGTH - SHIN_LENGTH


def _build():
    bones = [
        ("hips", None, (0.0, HIPS_HEIGHT, 0.0)),
        ("spine", "hips", (0.0, 0.06, 0.0)),
        ("chest", "spine", (0.0, 0.11, 0.0)),
        ("upperChest", "chest", (0.0, 0.11, 0.0)),
        ("neck", "upperChest", (0.0, 0.13, 0.0)),
        ("head", "neck", (0.0, 0.075, 0.0)),
    ]
    for side, sign in SIDES:
        bones += [
            (f"{side}Shoulder", "upperChest", (sign * 0.025, 0.1, 0.0)),
            (f"{side}UpperArm", f"{side}Shoulder", (sign * 0.1, 0.0, 0.0)),
            (f"{side}LowerArm", f"{side}UpperArm", (sign * 0.23, 0.0, 0.0)),
            (f"{side}Hand", f"{side}LowerArm", (sign * 0.22, 0.0, 0.0)),
            (f"{side}UpperLeg", "hips", (sign * HIP_HALF_WIDTH, -HIP_DROP, 0.0)),
            (f"{side}LowerLeg", f"{side}UpperLeg", (0.0, -THIGH_LENGTH, 0.0)),
            (f"{side}Foot", f"{side}LowerLeg", (0.0, -SHIN_LENGTH, 0.0)),
            (f"{side}Toes", f"{side}Foot", (0.0, -0.06, 0.11)),
        ]
        for row, finger in enumerate(FINGERS):
            parent = f"{side}Hand"
            offset = (sign * 0.07, 0.0, 0.02 - 0.015 * row)
            for segment in SEGMENTS:
                name = f"{side}{finger}{segment}"
                bones.append((name, parent, offset))
                parent, offset = name, (sign * 0.028, 0.0, 0.0)
        parent = f"{side}Hand"
        offset = (sign * 0.02, -0.01, 0.025)
        for segment in THUMB_SEGMENTS:
            name = f"{side}Thumb{segment}"
            bones.append((name, parent, offset))
            parent, offset = name, (sign * 0.022, 0.0, 0.022)
    return bones


BONES = _build()
