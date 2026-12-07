#!/usr/bin/env python3
"""
Polkit Authentication Agent (org.freedesktop.PolicyKit1.AuthenticationAgent)
for the Omarchy world, speaking line-delimited JSON with system/polkit.ts:

  out  {"t": "ready", "session": "10"}
       {"t": "taken", "error": "..."}
       {"t": "begin", "cookie": "...", "actionId": "...", "message": "...", "user": "sho", "agent": ""}
       {"t": "request", "cookie": "...", "prompt": "Password: ", "echo": false}
       {"t": "info", "cookie": "...", "text": "..."}
       {"t": "error", "cookie": "...", "text": "..."}
       {"t": "failed", "cookie": "..."}
       {"t": "done", "cookie": "...", "ok": true}
  in   {"t": "respond", "cookie": "...", "response": "..."}
       {"t": "cancel", "cookie": "..."}

Terminates cleanly (unregistering from PolicyKit Authority) on stdin EOF,
parent death (PR_SET_PDEATHSIG), SIGTERM, or SIGINT. Never logs secrets.
"""

import ctypes
import json
import os
import pwd
import signal
import subprocess
import sys

import gi

gi.require_version("Gio", "2.0")
gi.require_version("GLib", "2.0")
gi.require_version("Polkit", "1.0")
gi.require_version("PolkitAgent", "1.0")
from gi.repository import Gio, GLib, Polkit, PolkitAgent  # noqa: E402

OBJECT_PATH = "/org/omarchy/PolicyKit1/AuthenticationAgent"
AUTHORITY_NAME = "org.freedesktop.PolicyKit1"
AUTHORITY_PATH = "/org/freedesktop/PolicyKit1/Authority"
AUTHORITY_IFACE = "org.freedesktop.PolicyKit1.Authority"
REQUESTER_SCRIPT = "/usr/share/omarchy/shell/plugins/polkit/requester.py"
MAX_PENDING = 1 << 16

AGENT_XML = """
<node>
  <interface name="org.freedesktop.PolicyKit1.AuthenticationAgent">
    <method name="BeginAuthentication">
      <arg name="action_id" type="s" direction="in"/>
      <arg name="message" type="s" direction="in"/>
      <arg name="icon_name" type="s" direction="in"/>
      <arg name="details" type="a{ss}" direction="in"/>
      <arg name="cookie" type="s" direction="in"/>
      <arg name="identities" type="a(sa{sv})" direction="in"/>
    </method>
    <method name="CancelAuthentication">
      <arg name="cookie" type="s" direction="in"/>
    </method>
  </interface>
</node>
"""

loop = GLib.MainLoop()
bus = None
session_id = ""
registered = False
pending_buf = b""
active_requests = {}


def send(msg):
    try:
        sys.stdout.write(json.dumps(msg, separators=(",", ":")) + "\n")
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        quit_cleanly()


def unregister():
    global registered
    if not registered or bus is None or not session_id:
        return
    registered = False
    try:
        bus.call_sync(
            AUTHORITY_NAME,
            AUTHORITY_PATH,
            AUTHORITY_IFACE,
            "UnregisterAuthenticationAgent",
            GLib.Variant("((sa{sv})s)", (("unix-session", {"session-id": GLib.Variant("s", session_id)}), OBJECT_PATH)),
            None,
            Gio.DBusCallFlags.NONE,
            1500,
            None,
        )
    except Exception:
        pass


def quit_cleanly():
    for req in list(active_requests.values()):
        req["cancelled"] = True
        sess = req.get("session")
        if sess is not None:
            try:
                sess.cancel()
            except Exception:
                pass
    unregister()
    if loop.is_running():
        loop.quit()
    else:
        os._exit(0)


def resolve_session_id(conn):
    env_sid = os.environ.get("XDG_SESSION_ID", "").strip()
    if env_sid:
        return env_sid
    try:
        proxy = Gio.DBusProxy.new_sync(
            conn,
            Gio.DBusProxyFlags.NONE,
            None,
            "org.freedesktop.login1",
            "/org/freedesktop/login1/user/self",
            "org.freedesktop.login1.User",
            None,
        )
        prop = proxy.get_cached_property("Display")
        if prop is not None:
            sid = prop.unpack()[0]
            if sid:
                return str(sid)
    except Exception:
        pass
    return ""


def pick_uid(identities):
    my_uid = os.getuid()
    uids = []
    for kind, props in identities:
        if kind == "unix-user" and "uid" in props:
            try:
                uids.append(int(props["uid"]))
            except (TypeError, ValueError):
                pass
    if my_uid in uids:
        return my_uid
    return uids[0] if uids else my_uid


def username_for(uid):
    try:
        return pwd.getpwuid(uid).pw_name
    except KeyError:
        return str(uid)


def lookup_requester(message):
    import re
    if not os.path.exists(REQUESTER_SCRIPT):
        return ""
    m = re.match(r"^Authentication is (?:needed|required) to run [`']([\s\S]+)[`'] as (?:the super user|user )", str(message or ""), re.I)
    if not m:
        return ""
    try:
        out = subprocess.run(
            ["python3", REQUESTER_SCRIPT, m.group(1)],
            capture_output=True,
            text=True,
            timeout=0.5,
            check=False,
        ).stdout.strip()
        parts = out.split("\t")
        if len(parts) >= 2 and parts[1].strip():
            return parts[1].strip()
    except Exception:
        pass
    return ""


def start_polkit_session(req):
    uid = req["uid"]
    cookie = req["cookie"]
    identity = Polkit.UnixUser.new(uid)
    session = PolkitAgent.Session.new(identity, cookie)
    req["session"] = session

    def on_request(_sess, prompt, echo_on):
        send({"t": "request", "cookie": cookie, "prompt": str(prompt or "Password: "), "echo": bool(echo_on)})

    def on_info(_sess, text):
        if text:
            send({"t": "info", "cookie": cookie, "text": str(text)})

    def on_error(_sess, text):
        if text:
            send({"t": "error", "cookie": cookie, "text": str(text)})

    def on_completed(_sess, gained):
        req["session"] = None
        if gained:
            active_requests.pop(cookie, None)
            req["invocation"].return_value(None)
            send({"t": "done", "cookie": cookie, "ok": True})
            return
        if req["cancelled"]:
            active_requests.pop(cookie, None)
            try:
                req["invocation"].return_dbus_error(
                    "org.freedesktop.PolicyKit1.Error.Cancelled",
                    "Authentication dialog was dismissed by the user",
                )
            except Exception:
                pass
            send({"t": "done", "cookie": cookie, "ok": False})
            return
        req["attempts"] += 1
        send({"t": "failed", "cookie": cookie})
        if req["attempts"] < 5:
            GLib.idle_add(lambda: (not req["cancelled"] and cookie in active_requests and start_polkit_session(req)) or False)
        else:
            active_requests.pop(cookie, None)
            try:
                req["invocation"].return_dbus_error(
                    "org.freedesktop.PolicyKit1.Error.Cancelled",
                    "Maximum authentication attempts exceeded",
                )
            except Exception:
                pass
            send({"t": "done", "cookie": cookie, "ok": False})

    session.connect("request", on_request)
    session.connect("show-info", on_info)
    session.connect("show-error", on_error)
    session.connect("completed", on_completed)
    session.initiate()


def on_call(_conn, _sender, _path, _iface, method, params, invocation):
    if method == "BeginAuthentication":
        action_id, message, _icon_name, _details, cookie, identities = params.unpack()
        uid = pick_uid(identities)
        agent = lookup_requester(message)
        req = {
            "cookie": cookie,
            "uid": uid,
            "invocation": invocation,
            "cancelled": False,
            "attempts": 0,
            "session": None,
        }
        active_requests[cookie] = req
        send(
            {
                "t": "begin",
                "cookie": cookie,
                "actionId": str(action_id),
                "message": str(message),
                "user": username_for(uid),
                "agent": agent,
            }
        )
        start_polkit_session(req)
    elif method == "CancelAuthentication":
        (cookie,) = params.unpack()
        invocation.return_value(None)
        req = active_requests.get(cookie)
        if req is not None:
            req["cancelled"] = True
            sess = req.get("session")
            if sess is not None:
                sess.cancel()


def handle_input(line):
    try:
        msg = json.loads(line)
    except ValueError:
        return
    if not isinstance(msg, dict):
        return
    kind = msg.get("t")
    cookie = msg.get("cookie")
    req = active_requests.get(cookie)
    if req is None:
        return
    sess = req.get("session")
    if kind == "respond" and sess is not None:
        sess.response(str(msg.get("response", "")))
    elif kind == "cancel":
        req["cancelled"] = True
        if sess is not None:
            sess.cancel()
        else:
            active_requests.pop(cookie, None)
            try:
                req["invocation"].return_dbus_error(
                    "org.freedesktop.PolicyKit1.Error.Cancelled",
                    "Authentication dialog was dismissed by the user",
                )
            except Exception:
                pass
            send({"t": "done", "cookie": cookie, "ok": False})


def on_stdin(fd, condition):
    global pending_buf
    try:
        chunk = os.read(fd, 65536) if condition & GLib.IO_IN else b""
    except BlockingIOError:
        return True
    except OSError:
        chunk = b""
    if not chunk:
        quit_cleanly()
        return False
    pending_buf += chunk
    if b"\n" not in pending_buf:
        if len(pending_buf) > MAX_PENDING:
            pending_buf = b""
        return True
    *lines, pending_buf = pending_buf.split(b"\n")
    if len(pending_buf) > MAX_PENDING:
        pending_buf = b""
    for line in lines:
        if line:
            handle_input(line)
    return True


def main():
    global bus, session_id, registered
    try:
        ctypes.CDLL("libc.so.6", use_errno=True).prctl(1, signal.SIGTERM)
    except Exception:
        pass
    signal.signal(signal.SIGTERM, lambda *_: quit_cleanly())
    signal.signal(signal.SIGINT, lambda *_: quit_cleanly())

    try:
        bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
    except Exception as exc:
        send({"t": "taken", "error": str(exc)})
        return

    session_id = resolve_session_id(bus)
    if not session_id:
        send({"t": "taken", "error": "No logind session id found"})
        return

    node = Gio.DBusNodeInfo.new_for_xml(AGENT_XML)
    bus.register_object(OBJECT_PATH, node.interfaces[0], on_call, None, None)

    locale = os.environ.get("LC_ALL") or os.environ.get("LANG") or "en_US.UTF-8"
    try:
        bus.call_sync(
            AUTHORITY_NAME,
            AUTHORITY_PATH,
            AUTHORITY_IFACE,
            "RegisterAuthenticationAgent",
            GLib.Variant("((sa{sv})ss)", (("unix-session", {"session-id": GLib.Variant("s", session_id)}), locale, OBJECT_PATH)),
            None,
            Gio.DBusCallFlags.NONE,
            3000,
            None,
        )
        registered = True
        send({"t": "ready", "session": session_id})
    except Exception as exc:
        send({"t": "taken", "error": str(exc)})
        return

    fd = sys.stdin.fileno()
    os.set_blocking(fd, False)
    watch = GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR
    try:
        gi.require_version("GLibUnix", "2.0")
        from gi.repository import GLibUnix

        GLibUnix.fd_add_full(GLib.PRIORITY_DEFAULT, fd, watch, on_stdin)
    except (ImportError, ValueError):
        GLib.unix_fd_add_full(GLib.PRIORITY_DEFAULT, fd, watch, on_stdin)
    loop.run()


if __name__ == "__main__":
    main()
