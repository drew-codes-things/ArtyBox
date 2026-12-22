import math

from rig import ANKLE_HEIGHT, BONES, FINGERS, HIP_DROP, HIP_HALF_WIDTH, HIPS_HEIGHT, SEGMENTS, SHIN_LENGTH, SIDES, THIGH_LENGTH, THUMB_SEGMENTS
from vectors import IDENTITY, add, axis_angle, between_frames, conjugate, cross, euler_xyz, length, multiply, rejected, rotate, sub, unit

FINGER_CURL_DEGREES = (65.0, 85.0, 55.0)
THUMB_CURL_DEGREES = (20.0, 30.0, 35.0)
REACH_LIMIT = 0.99995
NEUTRAL_HIPS_DROP = -0.008


def neutral():
    pose = {
        "hips_pos": (0.0, NEUTRAL_HIPS_DROP, 0.0),
        "hips": (0.0, 0.0, 0.0),
        "spine": (0.0, 0.0, 0.0),
        "chest": (0.0, 0.0, 0.0),
        "upperChest": (0.0, 0.0, 0.0),
        "neck": (0.0, 0.0, 0.0),
        "head": (0.0, 0.0, 0.0),
    }
    for side, _ in SIDES:
        pose[f"{side}_shoulder"] = 0.0
        pose[f"{side}_arm"] = (19.0, 10.0)
        pose[f"{side}_bend"] = (0.0, 0.0, 1.0)
        pose[f"{side}_elbow"] = 14.0
        pose[f"{side}_twist"] = 0.0
        pose[f"{side}_wrist"] = (0.0, 0.0, 0.0)
        pose[f"{side}_curl"] = 0.18
        pose[f"{side}_thumb_curl"] = 0.2
        pose[f"{side}_foot"] = (0.0, 0.0, 0.0)
        pose[f"{side}_foot_yaw"] = 0.0
    return pose


def mirrored_vector(vector, sign):
    return (sign * vector[0], vector[1], vector[2])


def arm_direction(raise_degrees, azimuth_degrees, sign):
    raised = math.radians(raise_degrees)
    azimuth = math.radians(azimuth_degrees)
    return mirrored_vector((math.sin(raised) * math.cos(azimuth), -math.cos(raised), math.sin(raised) * math.sin(azimuth)), sign)


def arm_rotations(pose, side, sign):
    upper_direction = arm_direction(*pose[f"{side}_arm"], sign)
    bend = rejected(mirrored_vector(pose[f"{side}_bend"], sign), upper_direction)
    rest_axis = (sign, 0.0, 0.0)
    forward = (0.0, 0.0, 1.0)
    upper = between_frames((rest_axis, forward, cross(rest_axis, forward)), (upper_direction, bend, cross(upper_direction, bend)))
    elbow = axis_angle((0, 1, 0), -sign * pose[f"{side}_elbow"])
    lower = multiply(elbow, axis_angle((1, 0, 0), pose[f"{side}_twist"]))
    wrist_x, wrist_y, wrist_z = pose[f"{side}_wrist"]
    return upper, lower, euler_xyz(wrist_x, sign * wrist_y, sign * wrist_z)


def finger_rotations(pose, side, sign):
    rotations = {}
    curl = pose[f"{side}_curl"]
    for finger in FINGERS:
        for segment, degrees in zip(SEGMENTS, FINGER_CURL_DEGREES):
            rotations[f"{side}{finger}{segment}"] = axis_angle((0, 0, 1), -sign * degrees * curl)
    for segment, degrees in zip(THUMB_SEGMENTS, THUMB_CURL_DEGREES):
        rotations[f"{side}Thumb{segment}"] = axis_angle((0, 1, 0), sign * degrees * pose[f"{side}_thumb_curl"])
    return rotations


def leg_rotations(pose, side, sign, hips_position, hips_rotation):
    hip = add(hips_position, rotate(hips_rotation, (sign * HIP_HALF_WIDTH, -HIP_DROP, 0.0)))
    shift_x, lift, shift_z = pose[f"{side}_foot"]
    ankle = (sign * HIP_HALF_WIDTH + sign * shift_x, ANKLE_HEIGHT + lift, shift_z)
    reach = sub(ankle, hip)
    distance = length(reach)
    if distance > (THIGH_LENGTH + SHIN_LENGTH) * 1.0005:
        raise ValueError(f"the {side} foot cannot reach the floor: {distance:.4f} m from the hip")
    distance = min(distance, (THIGH_LENGTH + SHIN_LENGTH) * REACH_LIMIT)
    inner = (THIGH_LENGTH**2 + SHIN_LENGTH**2 - distance**2) / (2 * THIGH_LENGTH * SHIN_LENGTH)
    flex = 180.0 - math.degrees(math.acos(max(-1.0, min(1.0, inner))))
    knee = axis_angle((1, 0, 0), flex)
    chain = add((0.0, -THIGH_LENGTH, 0.0), rotate(knee, (0.0, -SHIN_LENGTH, 0.0)))
    goal = unit(rotate(conjugate(hips_rotation), reach))
    yaw = axis_angle((0, 1, 0), sign * pose[f"{side}_foot_yaw"])
    hinge = rejected(rotate(multiply(conjugate(hips_rotation), yaw), (1, 0, 0)), goal)
    rest = unit(chain)
    thigh = between_frames((rest, (1.0, 0.0, 0.0), cross(rest, (1, 0, 0))), (goal, hinge, cross(goal, hinge)))
    foot = multiply(conjugate(multiply(hips_rotation, thigh, knee)), yaw)
    return thigh, knee, foot


def solve(pose):
    offset = pose["hips_pos"]
    hips_position = (offset[0], HIPS_HEIGHT + offset[1], offset[2])
    hips_rotation = euler_xyz(*pose["hips"])
    rotations = {name: IDENTITY for name, _, _ in BONES}
    rotations["hips"] = hips_rotation
    for bone in ("spine", "chest", "upperChest", "neck", "head"):
        rotations[bone] = euler_xyz(*pose[bone])
    for side, sign in SIDES:
        rotations[f"{side}Shoulder"] = axis_angle((0, 0, 1), sign * pose[f"{side}_shoulder"])
        upper, lower, hand = arm_rotations(pose, side, sign)
        rotations[f"{side}UpperArm"] = upper
        rotations[f"{side}LowerArm"] = lower
        rotations[f"{side}Hand"] = hand
        rotations.update(finger_rotations(pose, side, sign))
        thigh, knee, foot = leg_rotations(pose, side, sign, hips_position, hips_rotation)
        rotations[f"{side}UpperLeg"] = thigh
        rotations[f"{side}LowerLeg"] = knee
        rotations[f"{side}Foot"] = foot
    return hips_position, rotations
