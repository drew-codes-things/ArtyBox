from glbfile import expressions_of, is_count, list_at, record_at, records_at
from vrmfacts import vrm0_of


def shape_count(mesh):
    return max((len(surface.get("targets", [])) for surface in mesh["primitives"]), default=0)


def shape_binds(document):
    nodes = list_at(document, "nodes")
    for _, expression in expressions_of(document):
        for bind in records_at(expression, "morphTargetBinds"):
            node = bind.get("node")
            if is_count(node) and node < len(nodes) and "mesh" in nodes[node]:
                yield nodes[node]["mesh"], bind
    for group in records_at(record_at(vrm0_of(document), "blendShapeMaster"), "blendShapeGroups"):
        for bind in records_at(group, "binds"):
            if is_count(bind.get("mesh")):
                yield bind["mesh"], bind


def moved_meshes(document):
    nodes = list_at(document, "nodes")
    moved = set()
    for animation in list_at(document, "animations"):
        for channel in records_at(animation, "channels"):
            target = record_at(channel, "target")
            node = target.get("node")
            if target.get("path") == "weights" and is_count(node) and node < len(nodes):
                moved.add(nodes[node].get("mesh"))
    return moved


def weight_lists(document):
    meshes = list_at(document, "meshes")
    holders = {index: [mesh] for index, mesh in enumerate(meshes)}
    for node in list_at(document, "nodes"):
        if "mesh" in node:
            holders[node["mesh"]].append(node)
    return {index: [holder for holder in found if isinstance(holder.get("weights"), list)] for index, found in holders.items()}


def used_shapes(document):
    moved = moved_meshes(document)
    weighted = weight_lists(document)
    wanted = {}
    for mesh_index, bind in shape_binds(document):
        if is_count(bind.get("index")):
            wanted.setdefault(mesh_index, set()).add(bind["index"])
    used = {}
    for index, mesh in enumerate(list_at(document, "meshes")):
        count = shape_count(mesh)
        positions = set(range(count)) if index in moved else wanted.get(index, set())
        positions = positions | {position for holder in weighted[index] for position, weight in enumerate(holder["weights"]) if weight != 0}
        used[index] = sorted(position for position in positions if position < count)
    return used


def unused_shape_count(document):
    used = used_shapes(document)
    return sum(shape_count(mesh) - len(used[index]) for index, mesh in enumerate(list_at(document, "meshes")))


def picked(entries, kept):
    return [entries[position] for position in kept]


def drop_unused_shapes(document):
    used = used_shapes(document)
    weighted = weight_lists(document)
    dropped = unused_shape_count(document)
    new_positions = {index: {old: new for new, old in enumerate(kept)} for index, kept in used.items()}
    for mesh_index, bind in shape_binds(document):
        if is_count(bind.get("index")):
            bind["index"] = new_positions.get(mesh_index, {}).get(bind["index"], bind["index"])
    for index, mesh in enumerate(list_at(document, "meshes")):
        if len(used[index]) < shape_count(mesh):
            keep_shapes(mesh, weighted[index], used[index])
    return dropped


def keep_shapes(mesh, weighted, kept):
    count = shape_count(mesh)
    for holder in weighted:
        if len(holder["weights"]) == count:
            keep_list(holder, "weights", kept)
    for surface in mesh["primitives"]:
        keep_list(surface, "targets", kept)
    for holder in (mesh, *mesh["primitives"]):
        extras = record_at(holder, "extras")
        if len(list_at(extras, "targetNames")) == count:
            extras["targetNames"] = picked(extras["targetNames"], kept)


def keep_list(holder, key, kept):
    if kept:
        holder[key] = picked(holder[key], kept)
    else:
        holder.pop(key, None)
