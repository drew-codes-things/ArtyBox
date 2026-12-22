import hashlib
import sys
from pathlib import Path

sys.dont_write_bytecode = True

from clips import CLIPS
from vrma import build_clip

ROOT = Path(__file__).resolve().parents[2]
PACK_DIRECTORY = ROOT / "public" / "animations"
PIN_FILE = ROOT / "build" / "bundled-animations.ts"


def pin_source(pins):
    rows = "".join(f'  {{ path: "animations/{name}.vrma", sha256: "{digest}" }},\n' for name, digest in pins)
    return f'import type {{ BundledFile }} from "./bundled-avatars.ts";\n\nexport const BUNDLED_ANIMATIONS: readonly BundledFile[] = [\n{rows}];\n'


def main(arguments):
    output = Path(arguments[0]).resolve() if arguments else PACK_DIRECTORY
    output.mkdir(parents=True, exist_ok=True)
    pins = []
    total = 0
    for name, duration, loops, motion in CLIPS:
        data = build_clip(name, duration, loops, motion)
        (output / f"{name}.vrma").write_bytes(data)
        pins.append((name, hashlib.sha256(data).hexdigest()))
        total += len(data)
    if not arguments:
        PIN_FILE.write_text(pin_source(pins), encoding="utf-8", newline="\n")
    print(f"wrote {len(pins)} clips, {total} bytes, to {output}")


if __name__ == "__main__":
    main(sys.argv[1:])
