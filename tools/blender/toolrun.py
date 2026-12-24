import argparse
import os
import sys
import traceback
from pathlib import Path

from glbfile import ModelFileError

FINE, REFUSED, WRONG_USE = 0, 1, 2
ARGUMENTS_START = "--"
REPORT_NAME = "ArtyBox report"


class WrongUse(Exception):
    pass


class Refusal(Exception):
    pass


class ToolParser(argparse.ArgumentParser):
    def __init__(self, tool, description):
        super().__init__(prog=f"blender --background --python {tool} --", description=description, add_help=False, allow_abbrev=False)
        self.add_argument("--help", action="store_true", help="show this text")

    def error(self, message):
        raise WrongUse(message)


def is_from_text_editor(script):
    return not Path(script).is_file()


def given_arguments(typed, script):
    if is_from_text_editor(script):
        return [part for part in typed if part]
    if ARGUMENTS_START in sys.argv:
        return sys.argv[sys.argv.index(ARGUMENTS_START) + 1 :]
    return sys.argv[1:]


def outcome(parser, work, arguments):
    if "--help" in arguments:
        return parser.format_help().splitlines(), FINE
    try:
        return work(parser.parse_args(arguments))
    except WrongUse as error:
        return [f"{error}", *parser.format_usage().splitlines()], WRONG_USE
    except (Refusal, ModelFileError) as error:
        return [f"{error}", "Nothing was written."], REFUSED
    except MemoryError:
        return ["The file needs more memory than this computer has free.", "Nothing was written."], REFUSED


def outcome_or_mistake(parser, work, arguments):
    try:
        return outcome(parser, work, arguments)
    except Exception:
        traceback.print_exc()
        return ["The tool stopped because of a mistake in it."], REFUSED


def run_tool(parser, work, typed, script):
    lines, code = outcome_or_mistake(parser, work, given_arguments(typed, script))
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="backslashreplace")
    print("\n".join(lines))
    if is_from_text_editor(script):
        show_in_blender(lines)
        return
    sys.stdout.flush()
    sys.exit(code)


def show_in_blender(lines):
    import bpy

    report = bpy.data.texts.get(REPORT_NAME) or bpy.data.texts.new(REPORT_NAME)
    report.clear()
    report.write("\n".join(lines) + "\n")


def file_name(path):
    return os.path.basename(os.path.normpath(path))
