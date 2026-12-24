import struct
import tempfile
import zlib
from pathlib import Path

from glbfile import ModelFileError

PNG_START = b"\x89PNG\r\n\x1a\n"
JPEG_START = b"\xff\xd8"
PNG_SIZE_OFFSET = 16
PNG_LEAST_BYTES = 24
PNG_CHUNK_EXTRA_BYTES = 12
PNG_LAST_CHUNK = b"IEND"
JPEG_LAST_BYTES = b"\xff\xd9"
JPEG_FRAMES = frozenset(range(0xC0, 0xD0)) - {0xC4, 0xC8, 0xCC}
JPEG_WITHOUT_LENGTH = frozenset({0x01, *range(0xD0, 0xD9)})
JPEG_SCAN, JPEG_END, JPEG_FILL = 0xDA, 0xD9, 0xFF
MOST_JPEG_SEGMENTS = 64
JPEG_QUALITY = 90
RGBA_CHANNELS = 4
MOST_PIXELS_OPENED = 16384 * 8192
UNSAVED_PICTURE = "A smaller texture could not be saved whole in the temporary folder, which is full or cannot be used."


class PictureError(Exception):
    pass


def picture_kind(data):
    if bytes(data[: len(PNG_START)]) == PNG_START:
        return "PNG"
    return "JPEG" if bytes(data[: len(JPEG_START)]) == JPEG_START else None


def picture_size(data):
    kind = picture_kind(data)
    if kind == "PNG" and len(data) >= PNG_LEAST_BYTES:
        return struct.unpack_from(">II", data, PNG_SIZE_OFFSET)
    return jpeg_size(data) if kind == "JPEG" else None


def jpeg_size(data):
    offset = len(JPEG_START)
    for _ in range(MOST_JPEG_SEGMENTS):
        if offset + 9 > len(data) or data[offset] != JPEG_FILL:
            return None
        marker = data[offset + 1]
        if marker == JPEG_FILL:
            offset += 1
        elif marker in JPEG_WITHOUT_LENGTH:
            offset += 2
        elif marker in (JPEG_SCAN, JPEG_END):
            return None
        elif marker in JPEG_FRAMES:
            height, width = struct.unpack_from(">HH", data, offset + 5)
            return width, height
        else:
            offset += 2 + struct.unpack_from(">H", data, offset + 2)[0]
    return None


def smaller_size(size, largest):
    longest = max(size)
    return tuple(max(1, round(side * largest / longest)) for side in size)


def can_scale_pictures():
    try:
        import bpy
    except ImportError:
        return False
    return hasattr(bpy, "data")


def scaled_picture(data, size):
    import bpy

    before = picture_size(data)
    if before is None or before[0] * before[1] > MOST_PIXELS_OPENED:
        raise PictureError("it is too large to open safely")
    picture = bpy.data.images.new("artybox-texture", 1, 1)
    try:
        picture.pack(data=bytes(data), data_len=len(data))
        picture.source = "FILE"
        picture.colorspace_settings.is_data = True
        if tuple(picture.size) != tuple(before):
            raise PictureError("it is damaged")
        picture.scale(*size)
        if picture.is_float and picture.channels == RGBA_CHANNELS:
            multiply_by_alpha(picture)
        return saved_picture(picture, picture_kind(data))
    except RuntimeError as error:
        raise PictureError("Blender cannot open it") from error
    finally:
        bpy.data.images.remove(picture)


def multiply_by_alpha(picture):
    import numpy

    pixels = numpy.empty(len(picture.pixels), dtype=numpy.float32)
    picture.pixels.foreach_get(pixels)
    rows = pixels.reshape(-1, RGBA_CHANNELS)
    alpha = rows[:, 3:]
    rows[:, :3] *= numpy.where(alpha > 0, alpha, 1)
    picture.pixels.foreach_set(pixels)


def saved_picture(picture, kind):
    try:
        with tempfile.TemporaryDirectory(prefix="artybox-") as folder:
            target = Path(folder) / "picture"
            picture.file_format = kind
            picture.save(filepath=str(target), quality=JPEG_QUALITY)
            data = target.read_bytes()
    except (OSError, RuntimeError) as error:
        raise ModelFileError(UNSAVED_PICTURE) from error
    if not is_whole_picture(data, tuple(picture.size)):
        raise ModelFileError(UNSAVED_PICTURE)
    return data


def is_whole_picture(data, size):
    if picture_size(data) != size:
        return False
    return is_whole_png(data) if picture_kind(data) == "PNG" else data.endswith(JPEG_LAST_BYTES)


def is_whole_png(data):
    offset = len(PNG_START)
    while offset + PNG_CHUNK_EXTRA_BYTES <= len(data):
        length, kind = struct.unpack_from(">I4s", data, offset)
        end = offset + PNG_CHUNK_EXTRA_BYTES + length
        if end > len(data) or zlib.crc32(data[offset + 4 : end - 4]) != struct.unpack_from(">I", data, end - 4)[0]:
            return False
        if kind == PNG_LAST_CHUNK:
            return end == len(data)
        offset = end
    return False
