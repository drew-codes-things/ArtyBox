import sys
from pathlib import Path

sys.dont_write_bytecode = True

FILE = ""


def tools_folder():
    here = Path(__file__).resolve().parent
    if (here / "toolrun.py").is_file():
        return here
    import bpy

    return Path(bpy.path.abspath(bpy.data.texts[Path(__file__).name].filepath)).resolve().parent


if str(tools_folder()) not in sys.path:
    sys.path.insert(0, str(tools_folder()))

from glbfile import ModelFileError, parse_model, read_bytes
from toolrun import FINE, REFUSED, ToolParser, file_name, run_tool
from vrmfacts import is_vrm, plain_text
from vrmreport import report_on


def check(options):
    name = plain_text(file_name(options.file))
    try:
        data = read_bytes(options.file)
        model = parse_model(data)
        if not is_vrm(model.json):
            raise ModelFileError("It is a plain 3D model, not a VRM character: it has no VRM part.")
    except ModelFileError as error:
        return [f"{name}: ArtyBox will not open this file.", f"  {error}"], REFUSED
    lines, opens = report_on(name, model, data)
    return lines, FINE if opens else REFUSED


def parser():
    options = ToolParser("check.py", "Says in plain words what a VRM character holds and what ArtyBox does with it. Changes nothing.")
    options.add_argument("file", help="the VRM character")
    return options


if __name__ == "__main__":
    run_tool(parser(), check, [FILE], __file__)
