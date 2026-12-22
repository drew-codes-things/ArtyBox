import math

IDENTITY = (0.0, 0.0, 0.0, 1.0)


def add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def scale(a, k):
    return (a[0] * k, a[1] * k, a[2] * k)


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def length(a):
    return math.sqrt(dot(a, a))


def unit(a):
    size = length(a)
    if size < 1e-9:
        raise ValueError(f"cannot normalise a zero vector {a}")
    return scale(a, 1.0 / size)


def rejected(a, axis):
    return unit(sub(a, scale(axis, dot(a, axis))))


def axis_angle(axis, degrees):
    half = math.radians(degrees) / 2
    s = math.sin(half)
    return (axis[0] * s, axis[1] * s, axis[2] * s, math.cos(half))


def multiply(*quats):
    result = IDENTITY
    for b in quats:
        ax, ay, az, aw = result
        bx, by, bz, bw = b
        result = (
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        )
    return result


def conjugate(q):
    return (-q[0], -q[1], -q[2], q[3])


def rotate(q, v):
    x, y, z, _ = multiply(q, (v[0], v[1], v[2], 0.0), conjugate(q))
    return (x, y, z)


def euler_xyz(x, y, z):
    return multiply(axis_angle((1, 0, 0), x), axis_angle((0, 1, 0), y), axis_angle((0, 0, 1), z))


def from_columns(c0, c1, c2):
    m00, m10, m20 = c0
    m01, m11, m21 = c1
    m02, m12, m22 = c2
    trace = m00 + m11 + m22
    if trace > 0:
        s = math.sqrt(trace + 1.0) * 2
        q = ((m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, s / 4)
    elif m00 > m11 and m00 > m22:
        s = math.sqrt(1.0 + m00 - m11 - m22) * 2
        q = (s / 4, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s)
    elif m11 > m22:
        s = math.sqrt(1.0 + m11 - m00 - m22) * 2
        q = ((m01 + m10) / s, s / 4, (m12 + m21) / s, (m02 - m20) / s)
    else:
        s = math.sqrt(1.0 + m22 - m00 - m11) * 2
        q = ((m02 + m20) / s, (m12 + m21) / s, s / 4, (m10 - m01) / s)
    size = math.sqrt(sum(c * c for c in q))
    return tuple(c / size for c in q)


def between_frames(source, target):
    columns = []
    for axis in ((1, 0, 0), (0, 1, 0), (0, 0, 1)):
        total = (0.0, 0.0, 0.0)
        for from_axis, to_axis in zip(source, target):
            total = add(total, scale(to_axis, dot(from_axis, axis)))
        columns.append(total)
    return from_columns(*columns)
