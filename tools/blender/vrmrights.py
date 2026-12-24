from glbfile import ModelFileError
from toolrun import Refusal
from vrmfacts import FORBIDDEN, UNCLEAR, changes_allowed, is_vrm, licence_in_words, wrapped


def check_rights(document, is_confirmed):
    if not is_vrm(document):
        raise ModelFileError("It is a plain 3D model, not a VRM character: it has no VRM part.")
    answer = changes_allowed(document)
    if answer == FORBIDDEN:
        raise Refusal("\n".join(wrapped(f"The licence in the file forbids changed copies ({licence_in_words(document)}).")))
    if answer == UNCLEAR and not is_confirmed:
        raise Refusal("\n".join(wrapped(f"The licence in the file does not clearly allow changed copies ({licence_in_words(document)}). If you have permission, add --i-may-change-it.")))
