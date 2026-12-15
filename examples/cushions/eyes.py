"""Local tracking. Send the temple pivot, capture time and nominal lens scale."""
import json
import math
import os
import select
import signal
import subprocess
import sys
import time
from contextlib import contextmanager

os.environ["OPENCV_LOG_LEVEL"] = "ERROR"
import cv2 as cv
import mediapipe as mp
import numpy as np

# The midpoint of the temples (landmarks 234 and 454) in MediaPipe's
# canonical face, in centimetres. A head turning about this point moves
# the eyes several cm while the pivot stays still.
PIVOT = np.array([0.0, 0.67, -2.44, 1.0])


def head_position(transform, focal_scale):
    x, y, z, _ = transform @ PIVOT
    # The rigid pivot follows the hinge arc. Room adds the eye offset
    # after camera calibration, in the frame of the stationary viewer.
    return np.array([-x, y, -z * focal_scale])


def lens_scale(width, height, diagonal):
    # Face Geometry assumes a 63-degree vertical field. Convert the lens's
    # diagonal field to a focal length in the same pixel coordinates.
    if not 0 < diagonal < 180:
        return 1.0
    return (math.hypot(width, height) / height *
            math.tan(math.radians(63 / 2)) / math.tan(math.radians(diagonal / 2)))


@contextmanager
def camera_cadence(device):
    # Some UVC cameras silently lengthen exposures past the frame interval
    # in low light. Keep auto exposure, but bound it to the requested rate.
    control = "exposure_dynamic_framerate"
    cmd = ["v4l2-ctl", "-d", device]
    changed = False
    if os.getenv("ROOM_CAMERA_FIXED_FPS") == "1":
        try:
            value = subprocess.check_output([*cmd, "-C", control], stderr=subprocess.DEVNULL,
                                            text=True, timeout=1)
            if value.strip().endswith(": 1"):
                subprocess.run([*cmd, "-c", control + "=0"], check=True, timeout=1)
                changed = True
        except (OSError, subprocess.SubprocessError):
            pass  # Optional on devices that do not implement this control.
    try:
        yield
    finally:
        if changed:
            try:
                subprocess.run([*cmd, "-c", control + "=1"], timeout=1)
            except (OSError, subprocess.SubprocessError):
                pass  # The camera may already be unplugged.


def track(camera, detector):
    anchor = None
    last = 0
    diagonal = float(os.getenv("ROOM_CAMERA_DFOV", "0"))
    while not select.select([sys.stdin], [], [], 0)[0]:
        ok, frame = camera.read()
        if not ok:
            return
        now = time.monotonic()
        # V4L2 can expose the kernel buffer timestamp. Some drivers return
        # zero or wall time instead, so fall back to the time of the read.
        captured = camera.get(cv.CAP_PROP_POS_MSEC) / 1000
        if not now - .25 <= captured <= now:
            captured = now
        rgb = cv.cvtColor(frame, cv.COLOR_BGR2RGB)
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
        result = detector.detect_for_video(image, int(now * 1000))
        if not result.facial_transformation_matrixes:
            continue
        pose = result.facial_transformation_matrixes[0]
        lens = lens_scale(frame.shape[1], frame.shape[0], diagonal)
        position = head_position(pose, lens)
        if not np.isfinite(position).all() or position[2] < 8:
            continue

        # Leave a small margin for noise and the error of rotating about a
        # slightly different pivot. Slide the margin with the head instead
        # of jumping by its full width each time the head crosses it.
        facing = pose[:3, 2]
        if anchor is None or now - last > .28:
            anchor, direction = position, facing
        else:
            turn = np.linalg.norm(facing - direction)
            delta = position - anchor
            distance = math.hypot(delta[0], delta[1], .4 * delta[2])
            margin = .06 + 2.0 * turn
            if distance > margin:
                fraction = 1 - margin / distance
                anchor = anchor + fraction * delta
                direction = direction + fraction * (facing - direction)
        last = now
        print(json.dumps([*anchor.tolist(), captured, lens]))


def main(device, model):
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    cv.setNumThreads(1)
    vision = mp.tasks.vision
    options = vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=model),
        running_mode=vision.RunningMode.VIDEO,
        num_faces=1,
        output_facial_transformation_matrixes=True,
    )
    with vision.FaceLandmarker.create_from_options(options) as detector:
        while True:
            camera = cv.VideoCapture(device, cv.CAP_V4L2)
            try:
                if camera.isOpened():
                    camera.set(cv.CAP_PROP_FRAME_WIDTH, 640)
                    camera.set(cv.CAP_PROP_FRAME_HEIGHT, 360)
                    # Keep one buffer queued while OpenCV owns the other.
                    camera.set(cv.CAP_PROP_BUFFERSIZE, 2)
                    with camera_cadence(device):
                        track(camera, detector)
            finally:
                camera.release()
            # The pipe closes on a stage exit, even if it was unexpected.
            if select.select([sys.stdin], [], [], 3)[0]:
                break


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except BrokenPipeError:
        pass
