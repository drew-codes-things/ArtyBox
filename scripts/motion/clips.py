from pose import NEUTRAL_HIPS_DROP
from timing import bump, ease, envelope, keyframes, nudge, shaped, wave

DOWN = NEUTRAL_HIPS_DROP


def both(**changes):
    return {f"{side}_{name}": value for side in ("left", "right") for name, value in changes.items()}


def right(**changes):
    return {f"right_{name}": value for name, value in changes.items()}


def left(**changes):
    return {f"left_{name}": value for name, value in changes.items()}


def breathing(pose, t, period, strength=1.0):
    breath = wave(t, period) * strength
    nudge(pose, "spine", (0.8 * breath, 0, 0))
    nudge(pose, "chest", (-1.6 * breath, 0, 0))
    nudge(pose, "neck", (0.6 * breath, 0, 0))
    for side in ("left", "right"):
        nudge(pose, f"{side}_shoulder", 1.2 * breath)
        nudge(pose, f"{side}_arm", (0.8 * breath, 0))


def idle_breathe(t):
    pose = shaped({})
    breathing(pose, t, 4.0)
    nudge(pose, "head", (1.0 * wave(t, 8.0), 2.0 * wave(t, 8.0, 0.25), 0))
    nudge(pose, "hips_pos", (0, -0.002 + 0.002 * wave(t, 4.0), 0))
    return pose


def idle_shift(t):
    pose = shaped({})
    side = wave(t, 10.0)
    breathing(pose, t, 5.0, 0.7)
    nudge(pose, "hips_pos", (0.032 * side, -0.006 - 0.002 * wave(t, 5.0, 0.25), 0))
    nudge(pose, "hips", (0, 0, -2.2 * side))
    nudge(pose, "spine", (0, 0, 1.4 * side))
    nudge(pose, "chest", (0, 0, 0.9 * side))
    nudge(pose, "head", (0, 3.0 * wave(t, 10.0, 0.15), -0.8 * side))
    nudge(pose, "left_arm", (1.5 * side, 3.0 * side))
    nudge(pose, "right_arm", (-1.5 * side, -3.0 * side))
    return pose


LOOK = keyframes([
    (0.0, {}),
    (1.6, {"head": (-2.0, 24.0, 0.0), "neck": (0.0, 9.0, 0.0), "chest": (0.0, 3.0, 0.0)}),
    (3.4, {"head": (-3.0, 26.0, 2.0), "neck": (0.0, 9.0, 0.0), "chest": (0.0, 3.0, 0.0)}),
    (5.4, {"head": (-4.0, -22.0, -2.0), "neck": (0.0, -8.0, 0.0), "chest": (0.0, -3.0, 0.0)}),
    (7.2, {"head": (6.0, -12.0, -1.0), "neck": (2.0, -4.0, 0.0)}),
    (9.0, {}),
])


def idle_look(t):
    pose = LOOK(t)
    breathing(pose, t, 4.5, 0.8)
    return pose


GREET_UP = {**right(arm=(88.0, 22.0), bend=(0.0, 1.0, 0.15), elbow=98.0, twist=34.0, curl=0.04, thumb_curl=0.0, shoulder=8.0), "head": (0.0, -5.0, -5.0), "chest": (0.0, -4.0, 2.0)}
GREET = keyframes([(0.0, {}), (0.8, GREET_UP), (2.4, GREET_UP), (3.4, {})])


def greet(t):
    pose = GREET(t)
    swing = wave(t - 0.8, 0.55) * envelope(t, 0.7, 2.5, 0.35)
    nudge(pose, "right_elbow", 20.0 * swing)
    nudge(pose, "right_wrist", (0, 0, 6.0 * swing))
    return pose


BOWED = {"hips": (16.0, 0.0, 0.0), "hips_pos": (0.0, DOWN - 0.012, -0.055), "spine": (13.0, 0.0, 0.0), "chest": (9.0, 0.0, 0.0), "upperChest": (4.0, 0.0, 0.0), "neck": (4.0, 0.0, 0.0), "head": (7.0, 0.0, 0.0), **both(arm=(22.0, 62.0), elbow=10.0)}
BOW = keyframes([(0.0, {}), (1.2, BOWED), (2.0, BOWED), (3.4, {})])

THUMB_OUT = {**right(arm=(50.0, 65.0), bend=(-0.26, 0.8, 0.97), elbow=96.0, twist=-27.0, curl=1.0, thumb_curl=-0.6), "head": (3.0, -6.0, -6.0), "chest": (1.0, -5.0, 0.0)}
THUMBS = keyframes([(0.0, {}), (0.75, THUMB_OUT), (2.1, THUMB_OUT), (3.1, {})])


def thumbs_up(t):
    pose = THUMBS(t)
    nudge(pose, "head", (7.0 * bump(t, 0.9, 1.5), 0, 0))
    nudge(pose, "right_arm", (5.0 * bump(t, 0.8, 1.3), 0))
    return pose


CLAP_READY = {**both(arm=(34.0, 66.0), bend=(-0.63, 0.45, 0.7), elbow=80.0, twist=-36.0, wrist=(0.0, -30.0, 0.0), curl=0.05, thumb_curl=0.1), "head": (4.0, 0.0, 3.0), "chest": (3.0, 0.0, 0.0)}
CLAP = keyframes([(0.0, {}), (0.7, CLAP_READY), (2.7, CLAP_READY), (3.6, {})])
CLAP_OPENING = 16.0


def clap(t):
    pose = CLAP(t)
    active = envelope(t, 0.5, 2.9, 0.25)
    apart = (0.5 + 0.5 * wave(t - 0.7, 0.5, 0.25)) * active
    for side in ("left", "right"):
        nudge(pose, f"{side}_arm", (0, -CLAP_OPENING * apart))
        nudge(pose, f"{side}_elbow", -6.0 * apart)
    nudge(pose, "head", (0, 0, 2.5 * wave(t - 0.7, 1.0) * active))
    return pose


AMUSED = {
    **right(arm=(39.0, 54.0), bend=(-0.89, 0.82, 0.9), elbow=116.0, twist=3.0, curl=0.35),
    **left(arm=(20.0, 68.0), bend=(-0.27, 0.16, 0.14), elbow=48.0, twist=-26.0, curl=0.3),
    "head": (-4.0, 0.0, 6.0), "chest": (-4.0, 0.0, 0.0), "spine": (-2.0, 0.0, 0.0),
}
LAUGH_SHAKE = 0.72
LAUGH = keyframes([(0.0, {}), (0.7, AMUSED), (2.6, AMUSED), (3.6, {})])


def laugh(t):
    pose = LAUGH(t)
    shaking = envelope(t, 0.4, 2.9, 0.4)
    jolt = wave(t, LAUGH_SHAKE) * shaking
    lean = wave(t - 0.4, 1.6) * shaking
    nudge(pose, "spine", (5.0 * lean, 0, 0))
    nudge(pose, "chest", (4.5 * jolt + 5.0 * lean, 0, 0))
    nudge(pose, "upperChest", (2.0 * jolt, 0, 0))
    nudge(pose, "head", (2.6 * wave(t, LAUGH_SHAKE, -0.12) * shaking + 1.5 * lean, 0, 4.0 * wave(t, 1.6) * shaking))
    for side in ("left", "right"):
        nudge(pose, f"{side}_shoulder", 7.0 * (0.5 + 0.5 * jolt) * shaking)
    nudge(pose, "hips_pos", (0, -0.01 * (0.5 + 0.5 * jolt) * shaking, -0.012 * max(0.0, lean)))
    return pose


PONDER = {
    **right(arm=(36.0, 86.0), bend=(-0.45, 0.66, 0.57), elbow=127.0, twist=51.0, curl=0.55, thumb_curl=0.0),
    **left(arm=(31.0, 70.0), bend=(-1.0, 0.05, 0.45), elbow=84.0, twist=-80.0, curl=0.3),
    "head": (2.0, 7.0, 9.0), "neck": (2.0, 0.0, 2.0), "chest": (2.0, 0.0, 0.0),
}
THINK = keyframes([(0.0, {}), (1.1, PONDER), (3.7, PONDER), (4.8, {})])


def think(t):
    pose = THINK(t)
    musing = envelope(t, 1.1, 3.8, 0.6)
    nudge(pose, "head", (-4.0 * musing * bump(t, 1.6, 3.6), 6.0 * wave(t, 3.2) * musing, 0))
    nudge(pose, "right_curl", 0.15 * bump(t, 2.0, 2.6))
    nudge(pose, "right_arm", (12.0 * (bump(t, 0.1, 1.3) + bump(t, 3.5, 4.7)), 0))
    nudge(pose, "left_arm", (7.0 * (bump(t, 0.1, 1.6) + bump(t, 3.3, 4.7)), 0))
    return pose


UNSURE = {**both(arm=(30.0, 24.0), bend=(0.75, 0.15, 0.65), elbow=82.0, twist=-80.0, curl=0.08, thumb_curl=0.0, shoulder=16.0), "head": (3.0, 0.0, 10.0), "neck": (0.0, 0.0, 3.0)}
SHRUG = keyframes([(0.0, {}), (0.75, UNSURE), (1.7, UNSURE), (2.8, {})])

REACH_UP = {**both(arm=(151.0, 8.0), bend=(-0.2, 0.0, 1.0), elbow=16.0, twist=-80.0, curl=0.0, shoulder=14.0), "spine": (-4.0, 0.0, 0.0), "chest": (-6.0, 0.0, 0.0), "head": (-9.0, 0.0, 0.0)}
STRETCH = keyframes([(0.0, {}), (1.7, REACH_UP), (3.6, REACH_UP), (5.4, {})])


def stretch(t):
    pose = STRETCH(t)
    held = envelope(t, 1.6, 3.7, 0.5)
    lean = wave(t - 1.6, 2.0) * held
    nudge(pose, "spine", (0, 0, 5.0 * lean))
    nudge(pose, "chest", (-2.0 * held * bump(t, 1.8, 3.4), 0, 5.0 * lean))
    return pose


SEATED = {
    "hips_pos": (0.0, -0.27, -0.19), "hips": (-4.0, 0.0, 0.0), "spine": (5.0, 0.0, 0.0), "chest": (2.0, 0.0, 0.0),
    **both(arm=(32.0, 74.0), bend=(-0.2, 0.55, 0.8), elbow=34.0, twist=69.0, curl=0.2),
}
SIT = keyframes([(0.0, {}), (1.9, SEATED), (4.3, SEATED), (6.2, {})])


def sit_stand(t):
    pose = SIT(t)
    lean = bump(t, 0.1, 1.9) + bump(t, 4.3, 6.0)
    nudge(pose, "hips", (17.0 * lean, 0, 0))
    nudge(pose, "spine", (8.0 * lean, 0, 0))
    nudge(pose, "head", (-10.0 * lean, 7.0 * wave(t - 2.0, 2.4) * envelope(t, 2.0, 4.4, 0.6), 0))
    for side in ("left", "right"):
        nudge(pose, f"{side}_arm", (12.0 * lean, 0))
    return pose


def dance_sway(t):
    pose = shaped({**both(arm=(42.0, 38.0), bend=(-0.15, 0.55, 0.8), elbow=72.0, twist=75.0, curl=0.3)})
    side = wave(t, 2.0)
    dip = 0.5 - 0.5 * wave(t, 1.0, 0.25)
    nudge(pose, "hips_pos", (0.055 * side, -0.016 - 0.03 * dip, 0))
    nudge(pose, "hips", (0, 6.0 * wave(t, 4.0), -4.0 * side))
    nudge(pose, "spine", (0, 0, 3.0 * side))
    nudge(pose, "chest", (0, -4.0 * wave(t, 4.0), 3.0 * side))
    nudge(pose, "head", (3.0 * dip, 5.0 * wave(t, 4.0, 0.1), -5.0 * wave(t, 2.0, -0.08)))
    for name, lean in (("left", 1.0), ("right", -1.0)):
        swing = wave(t, 2.0, 0.08) * lean
        nudge(pose, f"{name}_arm", (13.0 * swing, 20.0 * swing))
        nudge(pose, f"{name}_elbow", 14.0 * wave(t, 1.0, 0.0))
    return pose


def step_window(t, start):
    beat = (t - start) % 2.0
    return bump(beat, 0.0, 0.8)


def dance_step(t):
    pose = shaped({**both(arm=(36.0, 58.0), bend=(-0.3, 0.7, 0.55), elbow=92.0, twist=-80.0, curl=0.75, thumb_curl=0.3)})
    lifted_left = step_window(t, 0.1)
    lifted_right = step_window(t, 1.1)
    weight = wave(t, 2.0, 0.55)
    nudge(pose, "left_foot", (0, 0.09 * lifted_left, 0.035 * lifted_left))
    nudge(pose, "right_foot", (0, 0.09 * lifted_right, 0.035 * lifted_right))
    nudge(pose, "hips_pos", (0.038 * weight, -0.022 - 0.014 * (0.5 + 0.5 * wave(t, 1.0, 0.15)), 0))
    nudge(pose, "hips", (0, 0, 2.5 * weight))
    nudge(pose, "spine", (3.0, 6.0 * wave(t, 2.0), -2.0 * weight))
    nudge(pose, "chest", (0, 5.0 * wave(t, 2.0), 0))
    nudge(pose, "head", (4.0 * wave(t, 1.0, 0.2), -4.0 * wave(t, 2.0), 0))
    reach_left = bump((t - 1.1) % 2.0, 0.0, 0.9)
    reach_right = bump((t - 0.1) % 2.0, 0.0, 0.9)
    for name, reach in (("left", reach_left), ("right", reach_right)):
        nudge(pose, f"{name}_arm", (62.0 * reach, -14.0 * reach))
        nudge(pose, f"{name}_elbow", -55.0 * reach)
        nudge(pose, f"{name}_curl", -0.6 * reach)
    return pose


def dance_twist(t):
    pose = shaped({**both(arm=(52.0, 30.0), bend=(-0.55, 0.3, 0.8), elbow=96.0, twist=-80.0, curl=0.45)})
    turn = wave(t, 1.6)
    dip = 0.5 - 0.5 * wave(t, 0.8, 0.25)
    lift = 0.5 - 0.5 * wave(t, 6.4, 0.25)
    nudge(pose, "hips_pos", (0.02 * wave(t, 3.2), -0.03 - 0.035 * dip, 0))
    nudge(pose, "hips", (0, 17.0 * turn, 0))
    nudge(pose, "spine", (4.0 * dip, -9.0 * turn, 0))
    nudge(pose, "chest", (0, -12.0 * turn, 0))
    nudge(pose, "head", (-3.0 * dip, 6.0 * turn, 4.0 * wave(t, 3.2)))
    for name, lean in (("left", 1.0), ("right", -1.0)):
        nudge(pose, f"{name}_arm", (44.0 * ease(lift), 14.0 * turn * lean))
        nudge(pose, f"{name}_elbow", -26.0 * ease(lift) + 8.0 * wave(t, 0.8))
    return pose


def shrug(t):
    return SHRUG(t)


def bow(t):
    return BOW(t)


CLIPS = (
    ("idle-breathe", 8.0, True, idle_breathe),
    ("idle-shift", 10.0, True, idle_shift),
    ("idle-look", 9.0, True, idle_look),
    ("wave", 3.4, False, greet),
    ("bow", 3.4, False, bow),
    ("thumbs-up", 3.1, False, thumbs_up),
    ("clap", 3.6, False, clap),
    ("laugh", 3.6, False, laugh),
    ("think", 4.8, False, think),
    ("shrug", 2.8, False, shrug),
    ("stretch", 5.4, False, stretch),
    ("sit-stand", 6.2, False, sit_stand),
    ("dance-sway", 8.0, True, dance_sway),
    ("dance-step", 8.0, True, dance_step),
    ("dance-twist", 6.4, True, dance_twist),
)
