import math

from glbfile import ModelFileError, SIZES, list_at, parents_of, read_rows
from vrmparts import point_weights, skin_joints, surface_of, triangle_corners

IDENTITY = (1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0)
PLACE_FIELDS = (("translation", (0.0, 0.0, 0.0)), ("rotation", (0.0, 0.0, 0.0, 1.0)), ("scale", (1.0, 1.0, 1.0)))


def numbers_in(node, field, usual):
    value = node.get(field, usual)
    if not isinstance(value, (list, tuple)) or len(value) != len(usual) or any(isinstance(number, bool) or not isinstance(number, (int, float)) for number in value):
        raise ModelFileError("The place, turn or size of one of its nodes is malformed.")
    return [float(number) for number in value]


def local_matrix(node):
    if "matrix" in node:
        return tuple(numbers_in(node, "matrix", IDENTITY))
    (tx, ty, tz), (x, y, z, w), (sx, sy, sz) = (numbers_in(node, field, usual) for field, usual in PLACE_FIELDS)
    return (
        (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0.0,
        2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0.0,
        2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0.0,
        tx, ty, tz, 1.0,
    )


def multiplied(first, second):
    return tuple(sum(first[row + 4 * inner] * second[4 * column + inner] for inner in range(4)) for column in range(4) for row in range(4))


def world_matrices(document):
    nodes = list_at(document, "nodes")
    parents = parents_of(document)
    worlds = {}
    pending = [index for index in range(len(nodes)) if index not in parents]
    while pending:
        index = pending.pop()
        local = local_matrix(nodes[index])
        worlds[index] = multiplied(worlds[parents[index]], local) if index in parents else local
        pending.extend(nodes[index].get("children", []))
    return worlds


def moved_point(matrix, point):
    x, y, z = point
    return tuple(matrix[row] * x + matrix[4 + row] * y + matrix[8 + row] * z + matrix[12 + row] for row in range(3))


def normal_matrix(m):
    return (
        m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
        m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9],
        m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4],
    )


def turned_normal(matrix, normal, side):
    turn = normal_matrix(matrix)
    x, y, z = normal
    turned = [side * (turn[row] * x + turn[3 + row] * y + turn[6 + row] * z) for row in range(3)]
    length = math.sqrt(sum(part * part for part in turned))
    return tuple(part / length for part in turned) if length > 0 else (0.0, 1.0, 0.0)


def is_mirrored(matrix):
    turn = normal_matrix(matrix)
    return matrix[0] * turn[0] + matrix[1] * turn[1] + matrix[2] * turn[2] < 0


def inverse_binds(model, skin, joint_count):
    if "inverseBindMatrices" not in skin:
        return [IDENTITY] * joint_count
    rows = read_rows(model, skin["inverseBindMatrices"])
    if len(rows) < joint_count or any(len(row) != SIZES["MAT4"] for row in rows[:1]):
        raise ModelFileError("The bones of one of its skins are malformed.")
    return rows


def point_matrices(model, part, worlds, corners):
    joints = skin_joints(model, part)
    if joints is None:
        return dict.fromkeys(corners, worlds[part.node])
    skin = model.json["skins"][model.json["nodes"][part.node]["skin"]]
    binds = inverse_binds(model, skin, len(joints))
    moves = [multiplied(worlds[joint], bind) for joint, bind in zip(joints, binds)]
    weights = point_weights(model, part)
    return {corner: blended(moves, weights[corner]) for corner in corners}


def blended(moves, shares):
    if not shares:
        raise ModelFileError("Some points of a part follow no bone. Fix the weights and export again.")
    return tuple(sum(moves[joint][place] * share for joint, share in shares) for place in range(16))


def part_at_rest(model, part, worlds, origin):
    attributes = surface_of(model.json, part)["attributes"]
    corners = triangle_corners(model, surface_of(model.json, part))
    kept = sorted(set(corners))
    if not kept:
        raise ModelFileError(f"The part {part.label} has no faces.")
    matrices = point_matrices(model, part, worlds, kept)
    side = -1 if is_mirrored(matrices[kept[0]]) else 1
    points = read_rows(model, attributes["POSITION"])
    placed = [tuple(value - start for value, start in zip(moved_point(matrices[corner], points[corner]), origin)) for corner in kept]
    normals = None
    if "NORMAL" in attributes and model.json["accessors"][attributes["NORMAL"]]["type"] == "VEC3":
        rows = read_rows(model, attributes["NORMAL"])
        normals = [turned_normal(matrices[corner], rows[corner], side) for corner in kept]
    place_of = {old: new for new, old in enumerate(kept)}
    indices = [place_of[corner] for corner in corners]
    if side < 0:
        indices = [corner for first, second, third in zip(*[iter(indices)] * 3) for corner in (first, third, second)]
    return kept, placed, normals, indices
