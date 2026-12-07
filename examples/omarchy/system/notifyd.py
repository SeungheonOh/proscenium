#!/usr/bin/env python3
"""
The desktop's notification server (Desktop Notifications spec 1.2) for the
Omarchy world, which runs in node with no D-Bus of its own. This owns
org.freedesktop.Notifications on the session bus and speaks line-delimited JSON
with the world over stdio (notifications.ts starts and supervises it):

  out  {"t": "ready"}                       the name is ours
       {"t": "taken", "owner": "mako"}      another server has it; we wait in the queue
       {"t": "notify", "id": 7, ...}         Notify, its hints read (see notify() below)
       {"t": "close", "id": 7}               an application's CloseNotification
  in   {"t": "closed", "id": 7, "reason": 2}  the card went: 1 expired, 2 dismissed, 3 closed, 4 other
       {"t": "action", "id": 7, "key": "default"}

It ends when its input does (the world went), when the world's process dies
(PR_SET_PDEATHSIG), or when a newer copy of itself takes the name over on a
reload (--replace); it never takes the name from anyone else.
"""

import ctypes
import json
import os
import shutil
import signal
import struct
import sys
import zlib

import gi

gi.require_version("Gio", "2.0")
gi.require_version("GLib", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

NAME = "org.freedesktop.Notifications"
PATH = "/org/freedesktop/Notifications"

INTERFACE = """
<node>
  <interface name="org.freedesktop.Notifications">
    <method name="GetCapabilities"><arg direction="out" type="as"/></method>
    <method name="Notify">
      <arg direction="in" type="s"/><arg direction="in" type="u"/><arg direction="in" type="s"/>
      <arg direction="in" type="s"/><arg direction="in" type="s"/><arg direction="in" type="as"/>
      <arg direction="in" type="a{sv}"/><arg direction="in" type="i"/>
      <arg direction="out" type="u"/>
    </method>
    <method name="CloseNotification"><arg direction="in" type="u"/></method>
    <method name="GetServerInformation">
      <arg direction="out" type="s"/><arg direction="out" type="s"/>
      <arg direction="out" type="s"/><arg direction="out" type="s"/>
    </method>
    <signal name="NotificationClosed"><arg type="u"/><arg type="u"/></signal>
    <signal name="ActionInvoked"><arg type="u"/><arg type="s"/></signal>
  </interface>
</node>
"""

# What the cards do: body markup is read (b, i, u and links' text kept, the rest
# shown as text), actions are buttons, an icon is drawn as given, and what is
# dismissed stays in the control centre's list.
CAPABILITIES = ["actions", "body", "body-markup", "icon-static", "persistence"]

# A sender's strings are bounded before they cross: nobody reads a megabyte body.
MAX_TEXT = 4096
MAX_ACTIONS = 12
MAX_PENDING = 1 << 20

args = sys.argv[1:]


def option(flag, default=None):
    return args[args.index(flag) + 1] if flag in args and args.index(flag) + 1 < len(args) else default


images = option("--images") or os.path.join(os.environ.get("XDG_RUNTIME_DIR", "/tmp"), "omarchy-notifications")
next_id = max(1, int(option("--first-id", "1")))
replace = "--replace" in args

# Notifications on screen, by id, with their synchronous tag: (app, tag) -> id.
live = set(int(each) for each in (option("--live", "") or "").split(",") if each)
tags = {}
loop = GLib.MainLoop()
connection = None


def send(message):
    try:
        sys.stdout.write(json.dumps(message, separators=(",", ":")) + "\n")
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        quit_cleanly(True)


def quit_cleanly(remove_images):
    if remove_images:
        shutil.rmtree(images, ignore_errors=True)
    if loop.is_running():
        loop.quit()
    else:
        os._exit(0)


def text(value):
    return str(value or "")[:MAX_TEXT]


def png(width, height, rowstride, alpha, bits, channels, data):
    """The spec's raw image as a PNG file's bytes; None for what it cannot be."""
    if bits != 8 or channels not in (3, 4) or width <= 0 or height <= 0 or width * height > 4096 * 4096:
        return None
    span = width * channels
    if rowstride < span or len(data) < rowstride * (height - 1) + span:
        return None
    raw = b"".join(b"\0" + data[row * rowstride : row * rowstride + span] for row in range(height))

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 6 if channels == 4 else 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")


written = 0


def image_file(hint, notification):
    """The image-data hint, written where the world can draw it from."""
    global written
    try:
        width, height, rowstride, alpha = (hint.get_child_value(i).unpack() for i in range(4))
        bits, channels = hint.get_child_value(4).unpack(), hint.get_child_value(5).unpack()
        data = hint.get_child_value(6).get_data_as_bytes().get_data()
        encoded = png(width, height, rowstride, alpha, bits, channels, data)
        if not encoded:
            return None
        os.makedirs(images, mode=0o700, exist_ok=True)
        written += 1
        path = os.path.join(images, "%d-%d.png" % (notification, written))
        with open(path, "wb") as out:
            out.write(encoded)
        return path
    except Exception:
        return None


def local_path(value):
    """A file the sender named, as a path; a theme icon name stays a name."""
    value = text(value)
    if value.startswith("file://"):
        try:
            value = GLib.filename_from_uri(value)[0]
        except GLib.Error:
            return ""
    return value


def cleanup_images(number):
    """Remove temporary PNGs created for notification NUMBER."""
    if not os.path.isdir(images):
        return
    prefix = "%d-" % number
    for name in os.listdir(images):
        if name.startswith(prefix):
            try:
                os.unlink(os.path.join(images, name))
            except OSError:
                pass


def notify(app, replaces, icon, summary, body, actions, hints, timeout):
    global next_id
    hint = lambda *names: next((hints[n] for n in names if n in hints), None)  # noqa: E731
    tag = hint("x-canonical-private-synchronous", "x-dunst-stack-tag", "synchronous", "private-synchronous")
    tag = (app, str(tag)) if tag is not None else None
    # replaces_id 0 is a new one; a synchronous tag replaces what it named last
    # (volume and brightness feedback, a download's progress).
    if replaces == 0 and tag and tags.get(tag) in live:
        replaces = tags[tag]
    if replaces:
        number = replaces
        cleanup_images(number)
    else:
        number = next_id
        next_id += 1
    live.add(number)
    if tag:
        tags[tag] = number

    image = None
    raw = hint("image-data", "image_data", "icon_data")
    if raw is not None:
        image = image_file(raw, number)
    path = hint("image-path", "image_path")
    if image is None and path:
        image = local_path(path)
    urgency = hint("urgency")
    value = hint("value")
    pairs = [(text(actions[i]), text(actions[i + 1])) for i in range(0, min(len(actions), MAX_ACTIONS * 2) - 1, 2)]
    send(
        {
            "t": "notify",
            "id": number,
            "replaced": bool(replaces),
            "app": text(app),
            "icon": local_path(icon),
            "summary": text(summary),
            "body": text(body),
            "actions": [list(pair) for pair in pairs],
            "urgency": int(urgency) if isinstance(urgency, int) and 0 <= urgency <= 2 else 1,
            "timeout": int(timeout),
            "category": text(hint("category")),
            "desktop": text(hint("desktop-entry")),
            "image": image,
            "transient": bool(hint("transient")),
            "resident": bool(hint("resident")),
            "value": int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else None,
            "glyph": text(hint("omarchy-glyph"))[:8],
        }
    )
    return number


def on_call(conn, sender, path, interface, method, parameters, invocation):
    try:
        if method == "GetCapabilities":
            invocation.return_value(GLib.Variant("(as)", (CAPABILITIES,)))
        elif method == "GetServerInformation":
            invocation.return_value(GLib.Variant("(ssss)", ("Omarchy", "proscenium", "1.0", "1.2")))
        elif method == "Notify":
            app, replaces, icon, summary, body, actions = (parameters.get_child_value(i).unpack() for i in range(6))
            hints_variant = parameters.get_child_value(6)
            hints = {}
            for i in range(hints_variant.n_children()):
                entry = hints_variant.get_child_value(i)
                key = entry.get_child_value(0).get_string()
                value = entry.get_child_value(1).get_variant()
                # Pictures stay variants: unpacking megabytes of pixels into a list is slow.
                hints[key] = value if key in ("image-data", "image_data", "icon_data") else value.unpack()
            timeout = parameters.get_child_value(7).get_int32()
            invocation.return_value(GLib.Variant("(u)", (notify(app, replaces, icon, summary, body, actions, hints, timeout),)))
        elif method == "CloseNotification":
            number = parameters.get_child_value(0).get_uint32()
            if number in live:
                send({"t": "close", "id": number})
            invocation.return_value(None)
        else:
            invocation.return_dbus_error("org.freedesktop.DBus.Error.UnknownMethod", method)
    except Exception as error:  # a malformed call must not take the server down
        invocation.return_dbus_error("org.freedesktop.DBus.Error.Failed", str(error))


def emit(signal_name, signature, values):
    if connection is None:
        return
    try:
        connection.emit_signal(None, PATH, NAME, signal_name, GLib.Variant(signature, values))
    except GLib.Error:
        pass


pending = b""


def on_input(fd, condition):
    global pending
    try:
        chunk = os.read(fd, 65536) if condition & GLib.IO_IN else b""
    except BlockingIOError:
        return True
    except OSError:
        chunk = b""
    if not chunk:
        # The world is gone: the name goes with this process, and so do the pictures.
        quit_cleanly(True)
        return False
    pending += chunk
    if b"\n" not in pending:
        if len(pending) > MAX_PENDING:
            pending = b""
        return True
    *lines, pending = pending.split(b"\n")
    if len(pending) > MAX_PENDING:
        pending = b""
    for line in lines:
        handle(line)
    return True


def handle(line):
    try:
        message = json.loads(line)
    except ValueError:
        return
    if not isinstance(message, dict):
        return
    kind = message.get("t")
    try:
        number = int(message.get("id", 0))
        reason = int(message.get("reason", 4))
    except (TypeError, ValueError):
        return
    if kind == "closed" and number in live:
        live.discard(number)
        for key in [k for k, v in tags.items() if v == number]:
            tags.pop(key, None)
        emit("NotificationClosed", "(uu)", (number, reason if 1 <= reason <= 4 else 4))
        cleanup_images(number)
    elif kind == "action" and number in live:
        emit("ActionInvoked", "(us)", (number, str(message.get("key", ""))))


def owner_name(conn):
    """Who has the name, for the log: the process behind its connection."""
    try:
        unique = conn.call_sync(
            "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetNameOwner",
            GLib.Variant("(s)", (NAME,)), GLib.VariantType("(s)"), Gio.DBusCallFlags.NONE, 1000, None,
        ).unpack()[0]
        pid = conn.call_sync(
            "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "GetConnectionUnixProcessID",
            GLib.Variant("(s)", (unique,)), GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 1000, None,
        ).unpack()[0]
        with open("/proc/%d/comm" % pid) as comm:
            return comm.read().strip()
    except Exception:
        return "another server"


def main():
    global connection
    # Gone with the world's process, even if it dies without closing our input.
    try:
        ctypes.CDLL("libc.so.6", use_errno=True).prctl(1, signal.SIGTERM)
    except Exception:
        pass
    signal.signal(signal.SIGTERM, lambda *_: quit_cleanly(False))
    signal.signal(signal.SIGINT, lambda *_: quit_cleanly(False))

    connection = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    node = Gio.DBusNodeInfo.new_for_xml(INTERFACE)
    connection.register_object(PATH, node.interfaces[0], on_call, None, None)

    def name_signal(conn, sender, path, interface, signal_name, parameters):
        if parameters.unpack()[0] != NAME:
            return
        if signal_name == "NameAcquired":
            send({"t": "ready"})
        elif signal_name == "NameLost":
            # A newer copy of ours took over (a reload): it keeps the pictures.
            quit_cleanly(False)

    for signal_name in ("NameAcquired", "NameLost"):
        connection.signal_subscribe(
            "org.freedesktop.DBus", "org.freedesktop.DBus", signal_name, "/org/freedesktop/DBus", None,
            Gio.DBusSignalFlags.NONE, name_signal,
        )

    # Others may take it from us (a newer copy of ours does); we take it only from ourselves.
    flags = 0x1 | (0x2 if replace else 0)
    reply = connection.call_sync(
        "org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "RequestName",
        GLib.Variant("(su)", (NAME, flags)), GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 5000, None,
    ).unpack()[0]
    # 2: queued behind a server that does not let go. We get it if that one quits.
    if reply == 2:
        send({"t": "taken", "owner": owner_name(connection)})

    fd = sys.stdin.fileno()
    os.set_blocking(fd, False)
    watch = GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR
    try:
        gi.require_version("GLibUnix", "2.0")
        from gi.repository import GLibUnix

        GLibUnix.fd_add_full(GLib.PRIORITY_DEFAULT, fd, watch, on_input)
    except (ImportError, ValueError):
        GLib.unix_fd_add_full(GLib.PRIORITY_DEFAULT, fd, watch, on_input)
    loop.run()


if __name__ == "__main__":
    main()
