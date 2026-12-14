#!/usr/bin/env python3
"""Builds public/send-to-hear.shortcut, the iPhone/iPad share-sheet route into Hear.

iOS has no Web Share Target, so this Apple Shortcut sits in the share sheet
instead. On a Safari page it pulls the article out with Safari Reader (on the
phone, so offline too) and copies { title, url, html } as JSON, prefixed
"hear:", to the clipboard; then it opens
https://hear.satyam.lol/?via=shortcut&url=<the page's link>. Online, Hear
fetches and saves the link; offline it keeps the link for later and the
"Paste a shared article" button opens the copied article at once. Anything
else (a link from another app, or text) is copied as { url, text }.

The article can't travel in the link itself: iOS cuts links opened from
another app to 2,047 characters (and Shortcuts' Open URLs cut far sooner).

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
    """Text with variables: parts are plain strings, variable references, or
    lists of either. Inside text a variable is the bare reference: wrapped in
    an attachment, Shortcuts shows it as "Unknown Variable" and inserts
    nothing."""
    text, attachments = "", {}
    flat = []
    for part in parts:
        flat.extend(part if isinstance(part, list) else [part])
    for part in flat:
        if isinstance(part, str):
            text += part
        else:
            if part.get("WFSerializationType") == "WFTextTokenAttachment":
                part = part["Value"]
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


def shortcut_input():
    """The shared item, for the text fields of Get Article, Get URLs and Get
    Text: they take text with the variable in it, not a bare variable (a bare
    one is dropped on import and the action runs on nothing)."""
    return token_string(ref_input())


def reader_branch():
    """A Safari page: Reader runs on the page already loaded, so this works offline."""
    article, body, html, title, page_url, payload = (new_uuid() for _ in range(6))
    return [
        action("getarticle", WFWebPage=shortcut_input(), UUID=article),
        action("properties.articles", WFContentItemPropertyName="Body",
               WFInput=attachment(ref_output(article, "Article")), UUID=body),
        action("gethtmlfromrichtext", WFMakeFullDocument=False,
               WFInput=attachment(ref_output(body, "Body")), UUID=html),
        action("properties.articles", WFContentItemPropertyName="Title",
               WFInput=attachment(ref_output(article, "Article")), UUID=title),
        action("detect.link", WFInput=shortcut_input(), UUID=page_url),
        action("dictionary", UUID=payload, WFItems=dictionary([
            ("title", ref_output(title, "Title")),
            ("url", ref_output(page_url, "URLs")),
            ("html", ref_output(html, "HTML from Rich Text")),
        ])),
        action("setvariable", WFVariableName="payload", WFInput=attachment(ref_output(payload, "Dictionary"))),
        action("setvariable", WFVariableName="link", WFInput=attachment(ref_output(page_url, "URLs"))),
    ]


def link_or_text_branch():
    """A link from another app, or text: Hear fetches the link, or reads the text."""
    link, text, payload = (new_uuid() for _ in range(3))
    return [
        action("detect.link", WFInput=shortcut_input(), UUID=link),
        action("detect.text", WFInput=shortcut_input(), UUID=text),
        action("dictionary", UUID=payload, WFItems=dictionary([
            ("url", ref_output(link, "URLs")),
            ("text", ref_output(text, "Text")),
        ])),
        action("setvariable", WFVariableName="payload", WFInput=attachment(ref_output(payload, "Dictionary"))),
        action("setvariable", WFVariableName="link", WFInput=attachment(ref_output(link, "URLs"))),
    ]


def build(base):
    page_type, group, copied, encoded, address = (new_uuid() for _ in range(5))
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
        *link_or_text_branch(),
        action("conditional", GroupingIdentifier=group, WFControlFlowMode=2),
        # The whole share, for Hear's Paste button. Kept off other devices.
        action("gettext", UUID=copied, WFTextActionText=token_string("hear:", ref_variable("payload"))),
        action("setclipboard", WFInput=attachment(ref_output(copied, "Text")), WFLocalOnly=True),
        # Then Hear, with the link alone.
        action("urlencode", UUID=encoded, WFEncodeMode="Encode", WFInput=token_string(ref_variable("link"))),
        action("gettext", UUID=address, WFTextActionText=token_string(
            f"{base}?via=shortcut&url=", ref_output(encoded, "URL Encoded Text"))),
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
    args = parser.parse_args()
    workflow = build(args.base if args.base.endswith("/") else f"{args.base}/")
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
