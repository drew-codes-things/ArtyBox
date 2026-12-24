import heapq
import math
from collections import Counter

LEAST_TURN_KEPT = 0.2
SMALLEST_DOUBLE_AREA = 1e-14
SHARED_NEIGHBOURS = 2


def crossed(first, second):
    return (first[1] * second[2] - first[2] * second[1], first[2] * second[0] - first[0] * second[2], first[0] * second[1] - first[1] * second[0])


def dotted(first, second):
    return first[0] * second[0] + first[1] * second[1] + first[2] * second[2]


def between(start, end):
    return (end[0] - start[0], end[1] - start[1], end[2] - start[2])


def direction(points, face):
    first, second, third = (points[corner] for corner in face)
    across = crossed(between(first, second), between(first, third))
    length = math.sqrt(dotted(across, across))
    return None if length < SMALLEST_DOUBLE_AREA else tuple(part / length for part in across)


def flatness_of(points, face):
    normal = direction(points, face)
    if normal is None:
        return (0.0,) * 10
    a, b, c = normal
    d = -dotted(normal, points[face[0]])
    return (a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d)


def distance_from(flatness, point):
    x, y, z = point
    aa, ab, ac, ad, bb, bc, bd, cc, cd, dd = flatness
    return aa * x * x + bb * y * y + cc * z * z + dd + 2 * (ab * x * y + ac * x * z + bc * y * z + ad * x + bd * y + cd * z)


def sides_of(face):
    return ((face[0], face[1]), (face[1], face[2]), (face[2], face[0]))


class Surface:
    def __init__(self, points, corners, fixed):
        self.points = points
        self.faces = [face for face in zip(*[iter(corners)] * 3) if len(set(face)) == 3]
        self.alive = [True] * len(self.faces)
        self.count = len(self.faces)
        self.faces_at = {}
        for index, face in enumerate(self.faces):
            for corner in face:
                self.faces_at.setdefault(corner, set()).add(index)
        uses = Counter(tuple(sorted(side)) for face in self.faces for side in sides_of(face))
        self.fixed = set(fixed) | {corner for side, count in uses.items() if count != 2 for corner in side}
        self.flatness = {corner: self.summed_flatness(faces) for corner, faces in self.faces_at.items()}
        self.queue = []
        for first, second in uses:
            self.offer(first, second)
            self.offer(second, first)
        heapq.heapify(self.queue)

    def summed_flatness(self, faces):
        return tuple(sum(parts) for parts in zip(*(flatness_of(self.points, self.faces[index]) for index in faces)))

    def offer(self, gone, kept):
        if gone not in self.fixed:
            heapq.heappush(self.queue, (*self.cost(gone, kept), gone, kept))

    def cost(self, gone, kept):
        flatness = tuple(map(sum, zip(self.flatness[gone], self.flatness[kept])))
        return max(0.0, distance_from(flatness, self.points[kept])), math.dist(self.points[gone], self.points[kept])

    def neighbours(self, corner):
        return {other for index in self.faces_at[corner] for other in self.faces[index]} - {corner}

    def can_join(self, gone, kept):
        if len(self.neighbours(gone) & self.neighbours(kept)) != SHARED_NEIGHBOURS:
            return False
        return all(self.keeps_direction(self.faces[index], gone, kept) for index in self.faces_at[gone] if kept not in self.faces[index])

    def keeps_direction(self, face, gone, kept):
        before = direction(self.points, face)
        after = direction(self.points, tuple(kept if corner == gone else corner for corner in face))
        return after is not None and (before is None or dotted(before, after) > LEAST_TURN_KEPT)

    def join(self, gone, kept):
        for index in list(self.faces_at[gone]):
            face = self.faces[index]
            if kept in face:
                self.alive[index] = False
                self.count -= 1
                for corner in face:
                    self.faces_at[corner].discard(index)
            else:
                self.faces[index] = tuple(kept if corner == gone else corner for corner in face)
                self.faces_at[kept].add(index)
        self.flatness[kept] = tuple(map(sum, zip(self.flatness[gone], self.flatness[kept])))
        self.faces_at[gone] = set()
        for other in self.neighbours(kept):
            self.offer(kept, other)
            self.offer(other, kept)

    def reduce(self, wanted):
        while self.count > wanted and self.queue:
            flatness, length, gone, kept = heapq.heappop(self.queue)
            is_joined = kept in self.faces_at and gone in self.neighbours(kept)
            if is_joined and self.cost(gone, kept) == (flatness, length) and self.can_join(gone, kept):
                self.join(gone, kept)

    def corners(self):
        return [corner for face, alive in zip(self.faces, self.alive) if alive for corner in face]


def fewer_faces(points, corners, wanted, fixed=()):
    surface = Surface(points, corners, fixed)
    surface.reduce(wanted)
    return surface.corners()
