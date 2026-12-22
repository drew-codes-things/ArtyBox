import math

from pose import neutral


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * x * (x * (x * 6 - 15) + 10)


def mix(a, b, amount):
    if isinstance(a, tuple):
        return tuple(mix(x, y, amount) for x, y in zip(a, b))
    return a + (b - a) * amount


def shaped(changes):
    pose = neutral()
    for name, value in changes.items():
        if name not in pose:
            raise KeyError(name)
        pose[name] = value
    return pose


def keyframes(keys):
    poses = [(at, shaped(changes)) for at, changes in keys]

    def sample(t):
        if t <= poses[0][0]:
            return dict(poses[0][1])
        for (start, before), (end, after) in zip(poses, poses[1:]):
            if t <= end:
                amount = ease((t - start) / (end - start))
                return {name: mix(before[name], after[name], amount) for name in before}
        return dict(poses[-1][1])

    return sample


def bump(t, start, end):
    if t <= start or t >= end:
        return 0.0
    return math.sin(math.pi * (t - start) / (end - start)) ** 2


def envelope(t, start, end, ramp):
    return ease((t - start) / ramp) * ease((end - t) / ramp)


def wave(t, period, phase=0.0):
    return math.sin(2 * math.pi * (t / period + phase))


def nudge(pose, name, amounts):
    current = pose[name]
    if isinstance(current, tuple):
        pose[name] = tuple(value + extra for value, extra in zip(current, amounts))
    else:
        pose[name] = current + amounts
