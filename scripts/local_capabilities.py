"""Inspect installed local rendering tools. Never read credentials or use the network."""

import json
import shutil
import subprocess


def local_capabilities():
    tools = {}
    for name in ("ffmpeg", "ffprobe", "rsvg-convert", "resvg"):
        executable = shutil.which(name)
        item = {"detected": bool(executable), "versionCheckPassed": False}
        if executable:
            try:
                result = subprocess.run(
                    [executable, "-version" if name in ("ffmpeg", "ffprobe") else "--version"],
                    capture_output=True, text=True, timeout=3,
                )
                item["versionCheckPassed"] = result.returncode == 0
                if result.returncode == 0:
                    item["version"] = result.stdout.splitlines()[0][:200] if result.stdout else "Version check succeeded"
            except (OSError, subprocess.SubprocessError, UnicodeError):
                pass
        tools[name] = item
    blockers = []
    if not tools["ffmpeg"]["versionCheckPassed"]:
        blockers.append("A working local FFmpeg encoder is unavailable.")
    if not tools["ffprobe"]["versionCheckPassed"]:
        blockers.append("A working local ffprobe verifier is unavailable.")
    if not any(tools[name]["versionCheckPassed"] for name in ("rsvg-convert", "resvg")):
        blockers.append("A working local SVG rasterizer is unavailable.")
    blockers.append("The MP4 encoding pipeline is not implemented or tested in this build.")
    return {"mode": "local-only", "networkRequests": False, "tools": tools,
            "mp4": {"available": False, "implemented": False, "blockers": blockers}}


if __name__ == "__main__":
    print(json.dumps(local_capabilities(), indent=2))
