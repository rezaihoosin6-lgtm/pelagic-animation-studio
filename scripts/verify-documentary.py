"""Verify a completed local SVG production. This never certifies or creates MP4."""

import argparse
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(directory):
    root = Path(directory)
    manifest = json.loads((root / "manifest.json").read_text())
    if manifest.get("format") != "pelagic-svg-production" or manifest.get("version") != 1 or manifest.get("state") != "complete":
        raise ValueError("The manifest does not certify a completed SVG production.")
    output = manifest["output"]
    if (output["width"], output["height"], output["fps"]) != (1920, 1080, 30):
        raise ValueError("Unexpected SVG dimensions or frame schedule.")
    count = output["frameCount"]
    if type(count) is not int or not 1 <= count <= 5400 or manifest["framesWritten"] != count:
        raise ValueError("The completed frame count is invalid.")
    if manifest.get("mp4Created") is not False or manifest.get("audioRecorded") is not False:
        raise ValueError("This verifier supports the local, unrecorded SVG pipeline only.")
    if digest((root / "project.json").read_bytes()) != manifest["projectSha256"]:
        raise ValueError("The project snapshot hash does not match.")
    ledger = (root / "frames.jsonl").read_bytes()
    if digest(ledger) != manifest["ledgerSha256"]:
        raise ValueError("The frame ledger hash does not match.")
    entries = ledger.splitlines()
    if len(entries) != count or len(list(root.glob("frame-*.svg"))) != count:
        raise ValueError("The frame sequence is incomplete or contains extra frames.")
    first_hash = last_hash = None
    total_bytes = 0
    for index, line in enumerate(entries):
        entry = json.loads(line)
        expected = f"frame-{index:06d}.svg"
        if entry["index"] != index or entry["file"] != expected:
            raise ValueError("The frame ledger is out of order.")
        if abs(entry["time"] - index / 30) > 1e-9 or entry["timestampUs"] != round(index * 1_000_000 / 30):
            raise ValueError("A frame timestamp does not match the 30 FPS schedule.")
        if entry["durationUs"] != round((index + 1) * 1_000_000 / 30) - entry["timestampUs"]:
            raise ValueError("A frame duration does not match the schedule.")
        data = (root / expected).read_bytes()
        frame_hash = digest(data)
        if len(data) != entry["bytes"] or frame_hash != entry["sha256"]:
            raise ValueError(f"Frame integrity failed: {expected}")
        svg = ET.fromstring(data)
        if svg.tag != "{http://www.w3.org/2000/svg}svg" or any(svg.get(key) != value for key, value in {"width": "1920", "height": "1080", "viewBox": "0 0 1280 720"}.items()):
            raise ValueError(f"Invalid standalone 1080p SVG: {expected}")
        ids = [node.get("id") for node in svg.iter() if node.get("id")]
        if len(ids) != len(set(ids)):
            raise ValueError(f"Duplicate SVG identifiers: {expected}")
        if first_hash is None:
            first_hash = frame_hash
        last_hash = frame_hash
        total_bytes += len(data)
    if abs(output["duration"] - count / 30) > 1e-9:
        raise ValueError("Output duration does not match the frame count.")
    return {"status": "passed", "artifact": "SVG frame sequence", "svgFramesVerified": count,
            "width": 1920, "height": 1080, "scheduledFps": 30, "scheduledDuration": count / 30,
            "svgBytes": total_bytes, "firstAndLastFramesDiffer": first_hash != last_hash,
            "checks": ["completed manifest", "project and ledger SHA-256", "every frame SHA-256 and byte length",
                       "consecutive frame numbers", "30 FPS timestamps and durations", "all frames parsed as standalone SVG XML", "unique SVG identifiers"],
            "mp4": {"status": "blocked", "created": False, "codec": None, "resolution": None,
                    "frameRate": None, "duration": None, "reason": "No local rasterization or encoding pipeline is implemented or verified."}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", help="A completed SVG production directory")
    args = parser.parse_args()
    try:
        print(json.dumps(verify(args.directory), indent=2))
    except (OSError, ValueError, KeyError, TypeError, ET.ParseError) as error:
        parser.exit(1, f"Verification failed: {error}\n")
