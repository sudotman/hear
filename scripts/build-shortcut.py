#!/usr/bin/env python3
"""Builds public/send-to-hear.shortcut, the iPhone/iPad share-sheet route into Hear.

iOS has no Web Share Target, so this Apple Shortcut sits in the share sheet
instead. On a Safari page it pulls the article out with Safari Reader, on the
phone and offline, zips { title, url, html } as JSON, base64-encodes it and
opens https://hear.satyam.lol/#hear=<payload>. Anything else (a link
from another app, or text) is sent as { url, text }. inbox.js reads both.

Usage (macOS): python3 scripts/build-shortcut.py [--base https://hear.satyam.lol/]
Writes an unsigned plist, then signs it with `shortcuts sign --mode anyone`.
"""
import argparse
import plistlib
import subprocess
import tempfile
import uuid
from pathlib import Path

OBJECT = "￼"


def ref_output(output_uuid, name):
    return {"OutputUUID": output_uuid, "Type": "ActionOutput", "OutputName": name}


def ref_input():
    return {"Type": "ExtensionInput"}


def ref_variable(name):
    return {"Type": "Variable", "VariableName": name}


def attachment(value):
    return {"Value": value, "WFSerializationType": "WFTextTokenAttachment"}


def token_string(*parts):
    """Text with variables: parts are plain strings or attachment dicts."""
    text, attachments = "", {}
    for part in parts:
        if isinstance(part, str):
            text += part
        else:
            attachments[f"{{{len(text)}, 1}}"] = part
            text += OBJECT
    return {"Value": {"string": text, "attachmentsByRange": attachments}, "WFSerializationType": "WFTextTokenString"}


def action(identifier, **parameters):
    return {"WFWorkflowActionIdentifier": f"is.workflow.actions.{identifier}", "WFWorkflowActionParameters": parameters}


def new_uuid():
    return str(uuid.uuid4()).upper()


def dictionary(fields):
    items = [
        {"WFItemType": 0, "WFKey": token_string(key), "WFValue": token_string(value)}
        for key, value in fields
    ]
    return {"Value": {"WFDictionaryFieldValueItems": items}, "WFSerializationType": "WFDictionaryFieldValue"}


def reader_branch(test=False):
    """A Safari page: Reader runs on the page already loaded, so this works offline."""
    article, body, html, title, page_url, payload, link = (new_uuid() for _ in range(7))
    # `shortcuts run` passes a file, not a page: the test reads its link.
    source = [action("detect.link", WFInput=attachment(ref_input()), UUID=link)] if test else []
    return source + [
        action("getarticle", WFWebPage=attachment(ref_output(link, "URLs") if test else ref_input()), UUID=article),
        action("properties.articles", WFContentItemPropertyName="Body",
               WFInput=attachment(ref_output(article, "Article")), UUID=body),
        action("gethtmlfromrichtext", WFMakeFullDocument=False,
               WFInput=attachment(ref_output(body, "Body")), UUID=html),
        action("properties.articles", WFContentItemPropertyName="Title",
               WFInput=attachment(ref_output(article, "Article")), UUID=title),
        action("detect.link", WFInput=attachment(ref_input()), UUID=page_url),
        action("dictionary", UUID=payload, WFItems=dictionary([
            ("title", [attachment(ref_output(title, "Title"))]),
            ("url", [attachment(ref_output(page_url, "URLs"))]),
            ("html", [attachment(ref_output(html, "HTML from Rich Text"))]),
        ])),
        action("setvariable", WFVariableName="payload", WFInput=attachment(ref_output(payload, "Dictionary"))),
    ]


def link_or_text_branch():
    """A link from another app, or text: Hear fetches the link, or reads the text."""
    link, text, payload = (new_uuid() for _ in range(3))
    return [
        action("detect.link", WFInput=attachment(ref_input()), UUID=link),
        action("detect.text", WFInput=attachment(ref_input()), UUID=text),
        action("dictionary", UUID=payload, WFItems=dictionary([
            ("url", [attachment(ref_output(link, "URLs"))]),
            ("text", [attachment(ref_output(text, "Text"))]),
        ])),
        action("setvariable", WFVariableName="payload", WFInput=attachment(ref_output(payload, "Dictionary"))),
    ]


def build(base, test=False, archive_name="share.json", diagnose=False):
    """`test`: the Mac's `shortcuts run` can't pass a Safari page, so both
    branches run Reader (on a link, online) and the result is output instead
    of opened."""
    page_type, group = new_uuid(), new_uuid()
    payload_text, named, archive, encoded, clip, address = (new_uuid() for _ in range(6))
    actions = [
        action("getitemtype", WFInput=attachment(ref_input()), UUID=page_type),
        action(
            "conditional",
            GroupingIdentifier=group,
            WFControlFlowMode=0,
            WFCondition=99,  # contains
            WFConditionalActionString="Safari",
            WFInput={"Type": "Variable", "Variable": attachment(ref_output(page_type, "Type"))},
        ),
        *reader_branch(),
        action("conditional", GroupingIdentifier=group, WFControlFlowMode=1),
        *(reader_branch(test) if test == "reader" else link_or_text_branch()),
        action("conditional", GroupingIdentifier=group, WFControlFlowMode=2),
        action("gettext", UUID=payload_text, WFTextActionText=token_string(attachment(ref_variable("payload")))),
        *([action("setitemname", UUID=named, WFName=archive_name, WFInput=attachment(ref_output(payload_text, "Text")))]
          if archive_name else []),
        action("makezip", UUID=archive, WFZIPName="share", WFArchiveFormat="zip",
               WFInput=attachment(ref_output(named, "Renamed Item") if archive_name else ref_output(payload_text, "Text"))),
        action("base64encode", UUID=encoded, WFEncodeMode="Encode", WFBase64LineBreakMode="None",
               WFInput=attachment(ref_output(archive, "Archive"))),
    ]
    if diagnose:
        report = new_uuid()
        actions.append(action("gettext", UUID=report, WFTextActionText=token_string(
            "TYPE=", attachment(ref_output(page_type, "Type")),
            " | DICT=", attachment(ref_variable("payload")),
            " | TEXT=", attachment(ref_output(payload_text, "Text")),
        )))
        actions.append(action("setclipboard", WFInput=attachment(ref_output(report, "Text"))))
    elif test:
        actions.append(action("setclipboard", WFInput=attachment(ref_output(encoded, "Base64 Encoded"))))
        actions.append(action("output", WFOutput=token_string(attachment(ref_output(encoded, "Base64 Encoded")))))
    else:
        # No clipboard copy: on recent systems every clipboard write asks
        # permission.
        actions += [
            action("gettext", UUID=address, WFTextActionText=token_string(f"{base}#hear=", attachment(ref_output(encoded, "Base64 Encoded")))),
            action("openurl", WFInput=attachment(ref_output(address, "Text"))),
        ]

    return {
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowClientVersion": "4046.0.2.2",
        "WFWorkflowIcon": {"WFWorkflowIconStartColor": -615917313, "WFWorkflowIconGlyphNumber": 61440},
        "WFWorkflowTypes": ["ActionExtension"],
        "WFWorkflowInputContentItemClasses": [
            "WFSafariWebPageContentItem",
            "WFArticleContentItem",
            "WFURLContentItem",
            "WFStringContentItem",
            "WFRichTextContentItem",
        ],
        "WFWorkflowNoInputBehavior": {"Name": "WFWorkflowNoInputBehaviorGetClipboard", "Parameters": {}},
        "WFWorkflowHasShortcutInputVariables": True,
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowImportQuestions": [],
        "WFQuickActionSurfaces": [],
        "WFWorkflowActions": actions,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="https://hear.satyam.lol/")
    parser.add_argument("--output", default=str(Path(__file__).resolve().parent.parent / "public" / "send-to-hear.shortcut"))
    parser.add_argument("--unsigned", action="store_true", help="write the plist without signing")
    parser.add_argument("--test", choices=["title", "reader", "text"], help="build a Mac test variant (see build())")
    parser.add_argument("--archive-name", default="share.json", help="file name inside the zip; empty to zip the text as is")
    parser.add_argument("--diagnose", action="store_true", help="test only: leave intermediate values on the clipboard")
    args = parser.parse_args()
    workflow = build(args.base if args.base.endswith("/") else f"{args.base}/", test=args.test,
                     archive_name=args.archive_name, diagnose=args.diagnose)
    if args.test:
        # Leave a marker on the clipboard after every step, so a run that stops
        # early shows where (pbpaste), and declare text output for `-o`.
        marked = []
        for index, step in enumerate(workflow["WFWorkflowActions"]):
            marked.append(step)
            if step["WFWorkflowActionIdentifier"].endswith(("conditional", "setclipboard", "output")):
                continue
            marker = new_uuid()
            marked.append(action("gettext", UUID=marker, WFTextActionText=token_string(f"hear-check step {index} {step['WFWorkflowActionIdentifier']}")))
            marked.append(action("setclipboard", WFInput=attachment(ref_output(marker, "Text"))))
        workflow["WFWorkflowActions"] = marked
        workflow["WFWorkflowOutputContentItemClasses"] = ["WFStringContentItem"]
    if args.test == "title":
        # Smallest check: Reader and article details alone.
        link, article, title = new_uuid(), new_uuid(), new_uuid()
        workflow["WFWorkflowActions"] = [
            action("detect.link", WFInput=attachment(ref_input()), UUID=link),
            action("getarticle", WFWebPage=attachment(ref_output(link, "URLs")), UUID=article),
            action("properties.articles", WFContentItemPropertyName="Title",
                   WFInput=attachment(ref_output(article, "Article")), UUID=title),
            action("output", WFOutput=token_string(attachment(ref_output(title, "Title")))),
        ]
    if args.unsigned:
        Path(args.output).write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
        return
    with tempfile.TemporaryDirectory() as directory:
        unsigned = Path(directory) / "Send to Hear.shortcut"
        unsigned.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
        subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", str(unsigned), "--output", args.output], check=True)
    print(f"wrote {args.output}")


if __name__ == "__main__":
    main()
