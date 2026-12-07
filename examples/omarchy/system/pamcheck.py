#!/usr/bin/env python3
"""
Checks a password through PAM, for the lock (Lock.tsx): the account's own
stack, as Omarchy's lock asks it, so what PAM says about a wrong password
holds here too: pam_unix's delay before it answers, pam_faillock's count.

  pamcheck.py SERVICE USER    the password, then a NUL, on standard input

Exits 0 when PAM authenticates USER, 1 when it does not, and 2 when PAM could
not be asked at all (no libpam, no such service), so the caller can check by
other means. The password is held only as long as the conversation needs it
and is never written anywhere.
"""

import ctypes
import ctypes.util
import sys
from ctypes import CFUNCTYPE, POINTER, Structure, byref, c_char_p, c_int, c_size_t, c_void_p, cast, sizeof

PAM_SUCCESS = 0
PAM_PROMPT_ECHO_OFF = 1
PAM_PROMPT_ECHO_ON = 2
PAM_BUF_ERR = 5
PAM_CONV_ERR = 19


class Message(Structure):
    _fields_ = [("msg_style", c_int), ("msg", c_char_p)]


class Response(Structure):
    _fields_ = [("resp", c_void_p), ("resp_retcode", c_int)]


Conversation = CFUNCTYPE(c_int, c_int, POINTER(POINTER(Message)), POINTER(POINTER(Response)), c_void_p)


class Conv(Structure):
    _fields_ = [("conv", Conversation), ("appdata_ptr", c_void_p)]


def main():
    if len(sys.argv) != 3:
        return 2
    service, user = sys.argv[1].encode(), sys.argv[2].encode()
    password = sys.stdin.buffer.read(65536).split(b"\0", 1)[0]
    try:
        pam = ctypes.CDLL(ctypes.util.find_library("pam") or "libpam.so.0")
        libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6")
    except OSError:
        return 2
    libc.calloc.restype = c_void_p
    libc.calloc.argtypes = [c_size_t, c_size_t]
    libc.strdup.restype = c_void_p
    libc.strdup.argtypes = [c_char_p]
    libc.free.restype = None
    libc.free.argtypes = [c_void_p]
    pam.pam_start.restype = c_int
    pam.pam_start.argtypes = [c_char_p, c_char_p, POINTER(Conv), POINTER(c_void_p)]
    pam.pam_authenticate.restype = c_int
    pam.pam_authenticate.argtypes = [c_void_p, c_int]
    pam.pam_end.restype = c_int
    pam.pam_end.argtypes = [c_void_p, c_int]

    def converse(count, messages, responses, _data):
        if count <= 0 or count > 64:
            return PAM_CONV_ERR
        # PAM frees what is answered, so the answers are its own allocations.
        replies = libc.calloc(count, sizeof(Response))
        if not replies:
            return PAM_BUF_ERR
        answers = cast(replies, POINTER(Response))
        for index in range(count):
            if messages[index].contents.msg_style in (PAM_PROMPT_ECHO_OFF, PAM_PROMPT_ECHO_ON):
                dup = libc.strdup(password)
                if not dup:
                    for prev in range(index):
                        if answers[prev].resp:
                            libc.free(answers[prev].resp)
                    libc.free(replies)
                    return PAM_BUF_ERR
                answers[index].resp = dup
        responses[0] = answers
        return PAM_SUCCESS

    conversation = Conv(Conversation(converse), None)
    handle = c_void_p()
    status = pam.pam_start(service, user, byref(conversation), byref(handle))
    if status != PAM_SUCCESS:
        return 2
    auth_status = PAM_CONV_ERR
    try:
        auth_status = pam.pam_authenticate(handle, 0)
    finally:
        pam.pam_end(handle, auth_status)
    return 0 if auth_status == PAM_SUCCESS else 1


if __name__ == "__main__":
    sys.exit(main())
