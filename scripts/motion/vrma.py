import json
import struct

from pose import solve
from rig import BONES

FRAMES_PER_SECOND = 30
FLOAT = 5126
GLB_MAGIC = 0x46546C67
JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942
COPYRIGHT = "Copyright 2026 ArtyBox. Apache License 2.0."
ROTATION_EPSILON = 1e-6


def sample_times(duration):
    count = round(duration * FRAMES_PER_SECOND)
    return [duration * index / count for index in range(count + 1)]


def continuous(quats):
    result = [quats[0]]
    for quat in quats[1:]:
        previous = result[-1]
        flip = sum(a * b for a, b in zip(previous, quat)) < 0
        result.append(tuple(-c for c in quat) if flip else quat)
    return result


def is_constant(rows):
    return all(abs(a - b) < ROTATION_EPSILON for row in rows for a, b in zip(row, rows[0]))


class Buffer:
    def __init__(self):
        self.data = bytearray()
        self.views = []
        self.accessors = []

    def add(self, rows, kind, bounds=False):
        flat = [value for row in rows for value in row]
        self.views.append({"buffer": 0, "byteOffset": len(self.data), "byteLength": len(flat) * 4})
        self.data += struct.pack(f"<{len(flat)}f", *flat)
        accessor = {"bufferView": len(self.views) - 1, "componentType": FLOAT, "count": len(rows), "type": kind}
        if bounds:
            as_float = [struct.unpack("<f", struct.pack("<f", value))[0] for value in flat]
            accessor["min"] = [min(as_float)]
            accessor["max"] = [max(as_float)]
        self.accessors.append(accessor)
        return len(self.accessors) - 1


def build_nodes():
    index = {name: position for position, (name, _, _) in enumerate(BONES)}
    nodes = [{"name": name, "translation": list(offset)} for name, _, offset in BONES]
    for name, parent, _ in BONES:
        if parent is not None:
            nodes[index[parent]].setdefault("children", []).append(index[name])
    return nodes, index


def pack_glb(document, binary):
    text = json.dumps(document, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    total = 12 + 8 + len(text) + 8 + len(binary)
    return b"".join([
        struct.pack("<III", GLB_MAGIC, 2, total),
        struct.pack("<II", len(text), JSON_CHUNK),
        text,
        struct.pack("<II", len(binary), BIN_CHUNK),
        bytes(binary),
    ])


def build_clip(name, duration, loops, motion):
    times = sample_times(duration)
    frames = [solve(motion(0.0 if loops and position == len(times) - 1 else time)) for position, time in enumerate(times)]
    nodes, index = build_nodes()
    buffer = Buffer()
    full_time = buffer.add([(time,) for time in times], "SCALAR", bounds=True)
    ends_time = buffer.add([(times[0],), (times[-1],)], "SCALAR", bounds=True)
    samplers = []
    channels = []

    def track(bone, path, rows, kind):
        still = is_constant(rows)
        output = buffer.add([rows[0], rows[0]] if still else rows, kind)
        samplers.append({"input": ends_time if still else full_time, "output": output, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": index[bone], "path": path}})

    track("hips", "translation", [position for position, _ in frames], "VEC3")
    for bone, _, _ in BONES:
        track(bone, "rotation", continuous([rotations[bone] for _, rotations in frames]), "VEC4")
    document = {
        "asset": {"version": "2.0", "generator": "artybox motion pack", "copyright": COPYRIGHT},
        "extensionsUsed": ["VRMC_vrm_animation"],
        "extensions": {"VRMC_vrm_animation": {"specVersion": "1.0", "humanoid": {"humanBones": {bone: {"node": position} for bone, position in index.items()}}}},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": nodes,
        "animations": [{"name": name, "samplers": samplers, "channels": channels}],
        "buffers": [{"byteLength": len(buffer.data)}],
        "bufferViews": buffer.views,
        "accessors": buffer.accessors,
    }
    return pack_glb(document, buffer.data)
