"""Check text sharpness and offscreen culling on a real headless output.

Run with python3 tests/test-document.py [build/meson/proscenium].
"""

import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time


def check_document(connection, runtime):
    replies = connection.makefile("rb")

    def send(kind, **fields):
        message = json.dumps(dict(type=kind, **fields)) + "\n"
        connection.sendall(message.encode())

    def receive(kind):
        for line in replies:
            message = json.loads(line)
            if message["type"] == "error" or message.get("error"):
                raise RuntimeError(message)
            if message["type"] == kind:
                return message
        raise RuntimeError("Compositor disconnected")

    send("hello", protocol=3, client="test-document")
    assert "typography" in receive("welcome")["features"]
    region = dict(x=50, y=40, width=640, height=400)
    lines = [f"Line {i:04d}    scroll a document without shrinking it" for i in range(1024)]
    props = dict(font="monospace", fontSize=16, color=[1, 1, 1, 1], width=640, lineHeight=1.25)
    send("commit", ops=[
        dict(op="reset"),
        dict(op="create", id=1, type="group", props=dict(**region, clip=True)),
        dict(op="insert", id=1, parent=0),
        dict(op="create", id=2, type="text", props=props),
        dict(op="insert", id=2, parent=1),
    ])

    def show(**changes):
        send("commit", ops=[dict(op="set", id=2, props=changes)])
        # Wait for the commit to be processed, then allow the initial glyph upload.
        send("text-query", id=1, props=dict(text="ready"))
        receive("text-queried")
        time.sleep(0.1)
        send("capture", id=2, region=region)
        reply = receive("captured")
        path = Path(reply["path"])
        assert path.parent == runtime
        pixels = path.read_bytes()
        path.unlink()
        assert len(pixels) == region["width"] * region["height"] * 4
        assert max(pixels[::4]) > 180, "Expected white text on the output"
        return pixels

    # The same visible lines must match a short, independently shaped slice.
    # With this font and pitch each row starts exactly 20 logical pixels lower.
    offsets = [0, 117, 513, 994, 6]
    reference = {i: show(text="\n".join(lines[i:i+24])) for i in offsets}
    assert len(set(reference.values())) == len(offsets), "Scroll samples must be distinct"
    full = "\n".join(lines)
    for i in offsets:
        frame = show(text=full, y=0) if i == 0 else show(y=-20 * i)
        assert frame == reference[i], f"Different pixels starting at line {i}"
    print(f"All {len(offsets)} document views match their short slices")

    # At high magnification keep rendering individual glyphs even when the font
    # reaches the glyph atlas limit. The full document still matches a short view.
    near = show(text="Ax\n" * 24, y=0, originX=0, originY=0, transform=[["scale", 13, 13, 1]])
    assert near == show(text="Ax\n" * 1024), "a tall document lost detail at high zoom"

    # The node, the layout RPC and editing geometry agree, including the baseline.
    style = dict(text="office AV 01237", font="Ubuntu Sans", fontSize=16, lineHeight=1.25,
                 fontVariations="wdth=85,wght=555", fontFeatures="liga=0,kern=0",
                 letterSpacing=0.5, opticalSize=0)
    send("commit", ops=[dict(op="set", id=2, props=dict(
        **style, width=None, x=45, y=45, transform=[], handlers=["measure"], hinting="auto", contrast=1))])
    event = receive("event")
    assert event["name"] == "measure" and event["baseline"] > 0
    send("text-query", id=3, props=style, lines=True)
    basic = receive("text-queried")
    assert "baseline" not in basic and all("baseline" not in line for line in basic["lines"])
    send("text-query", id=4, props=style, lines=True, baselines=True, selection=[2, 4], caret=2)
    query = receive("text-queried")
    assert event["baseline"] == query["baseline"] == query["lines"][0]["baseline"]
    assert query["caret"]["x"] == query["rects"][0]["x"]
    send("measure", requests=[dict(key=1, props=style)])
    measured = receive("measured")["results"][0]
    for key in ("width", "height"):
        assert event[key] == query[key] == measured[key]

    # Compare to explicit settings on this output, independent of the installed font.
    small = show(hinting="slight")
    assert small == show(hinting="auto")
    assert small == show(subpixel=True), "headless outputs have no LCD panel order"
    assert sum(show(contrast=0.65)[::4]) < sum(show(contrast=1.5)[::4])
    zoom = [["scale", 1.37, 1.37, 1]]
    enlarged = show(contrast=1, transform=zoom)
    assert enlarged != small and enlarged == show(transform=zoom, x=45.2)
    tilted = show(transform=[["rotate", 0, 0, 1, 0.24]], hinting="auto")
    assert tilted != enlarged and tilted == show(hinting="none")
    large = show(fontSize=30, transform=[], hinting="auto")
    assert large == show(hinting="none")
    assert large != show(letterSpacing=3)
    print("Typography agrees across measurement, querying, transforms and raster settings")


def main():
    binary = sys.argv[1] if len(sys.argv) > 1 else "build/meson/proscenium"
    with tempfile.TemporaryDirectory(prefix="pt-alt-type-doc-") as folder:
        runtime = Path(folder)
        env = {k: v for k, v in os.environ.items()
               if not k.startswith(("DISPLAY", "WAYLAND_", "PROSCENIUM_", "DBUS_"))}
        env.update(XDG_RUNTIME_DIR=folder, XDG_CONFIG_HOME=folder + "/config",
                   XDG_CACHE_HOME=folder + "/cache", XDG_STATE_HOME=folder + "/state")
        with subprocess.Popen([binary, "--headless", "--size", "800x600", "--no-xwayland",
                               "--no-screen-sharing", "--run-for", "20"], env=env) as proc:
            try:
                address = runtime / f"proscenium-{proc.pid}.sock"
                deadline = time.monotonic() + 8
                while not address.exists():
                    if proc.poll() is not None or time.monotonic() >= deadline:
                        raise RuntimeError("Compositor could not start")
                    time.sleep(0.02)
                with socket.socket(socket.AF_UNIX) as connection:
                    connection.settimeout(6)
                    connection.connect(str(address))
                    check_document(connection, runtime)
            finally:
                proc.terminate()
            assert proc.wait(timeout=5) == 0


if __name__ == "__main__":
    main()
