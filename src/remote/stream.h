/*
 * Remote access transport: a thread that serves the remote viewer page over
 * HTTP and HTTPS on one port, streams the frames it is given as H.264 over a
 * WebSocket to every viewer, and hands viewers' input back. It encodes with
 * the first of the GPU's H.264 encoders libavcodec can open (VA-API, NVENC,
 * V4L2 memory-to-memory), else with x264 tuned for zero latency;
 * PROSCENIUM_REMOTE_ENCODER names one to use instead.
 *
 * Like screencast.c it never touches GL or the scene: the owner captures pixels
 * and pushes them, and reads viewer events behind an eventfd. With no viewer
 * nothing is encoded. A viewer whose connection falls behind skips frames until
 * the next keyframe instead of queueing them, so latency stays bounded.
 *
 * Browsers decode with WebCodecs, which they offer only on secure origins: a
 * viewer on another machine opens the https:// address, whose certificate the
 * thread makes itself on first use and keeps under $XDG_STATE_HOME/proscenium.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define STREAM_MAX_OUTPUTS 16
#define STREAM_HW_SLOTS 4
#define STREAM_MAX_PEERS 16

struct stream_peer {
    uint32_t id;
    char name[32];
    char color[16];
    char posture[20];
    char touch_mode[12];
    double x, y; /* normalized 0..1 across streamed output */
    bool has_cursor;
    bool pressing;
    bool is_controller;
    bool compact;
    bool keyboard_open;
    int keyboard_height;
    int fold_split_y;
};

struct stream_options {
    /* Address to listen on: NULL or "" for every interface. */
    const char *address;
    int port;
    /* Target bit rate in kilobits a second, and the most frames a second. */
    int bitrate;
    int fps;
    /* Optional shared token required for HTTP API and WebSocket access. */
    const char *token;
    /* Optional comma-separated allowed Origin headers; NULL or "" allows any. */
    const char *origins;
    /* Optional PEM certificate and private key paths overriding the generated self-signed cert. */
    const char *cert_path;
    const char *key_path;
    /* Optional DRM render node matching the compositor's EGL GPU (e.g. /dev/dri/renderD128). */
    const char *drm_node;
};

struct stream_output_info {
    char name[64];
    int width, height;
    double scale;
    bool resizable;
};

enum stream_event_type {
    /* The number of active (unpaused) viewers changed to `viewers`. */
    STREAM_EVENT_VIEWERS,
    /* A viewer moved the pointer to (x, y), each 0..1 across the frame. */
    STREAM_EVENT_MOTION,
    /* A viewer pressed or released pointer button `code` (evdev). */
    STREAM_EVENT_BUTTON,
    /* A viewer scrolled (dx, dy): wheel notches if `discrete`, else pixels. */
    STREAM_EVENT_SCROLL,
    /* A viewer pressed or released key `code` (evdev). */
    STREAM_EVENT_KEY,
    /* A viewer lost focus or left: release whatever it holds. */
    STREAM_EVENT_RELEASE,
    /* A swipe of `fingers` begins, moves by (dx, dy), ends, or is cancelled, by `phase`. */
    STREAM_EVENT_SWIPE,
    /* A pinch likewise: its centre moves by (dx, dy), `scale` since it began, `rotation` degrees since the last. */
    STREAM_EVENT_PINCH,
    /* A viewer sent UTF-8 text (e.g. mobile keyboard / IME commit); owner frees via stream_event_finish. */
    STREAM_EVENT_TEXT,
    /* A viewer requested an output resize to logical (`width` x `height`) at `scale`. */
    STREAM_EVENT_RESIZE,
    /* Aggregate active-viewer stream cap changed: `max_width`, `max_height`, `fps`, `bitrate`. */
    STREAM_EVENT_QUALITY,
    /* A viewer asked to switch the streamed output to `name`. */
    STREAM_EVENT_OUTPUT,
    /* A viewer pushed clipboard UTF-8 text; owner frees via stream_event_finish. */
    STREAM_EVENT_CLIPBOARD,
    /* A viewer touched/moved/lifted touch contact `touch_id` at normalized (x, y). */
    STREAM_EVENT_TOUCH,
    /* Connected multiplayer remote peers (presence, cursor, press state) changed; freed by stream_event_finish. */
    STREAM_EVENT_PEERS,
};

enum stream_phase { STREAM_BEGIN, STREAM_UPDATE, STREAM_END, STREAM_CANCEL };

struct stream_event {
    enum stream_event_type type;
    int viewers;
    double x, y, dx, dy;
    uint32_t code;
    bool pressed, discrete;
    enum stream_phase phase;
    uint32_t fingers;
    int32_t touch_id;
    uint32_t dt_ms;
    double scale, rotation;
    int width, height, max_width, max_height, fps, bitrate;
    char *text;
    size_t text_length;
    char name[64];
    struct stream_peer *peers;
    int peer_count;
};

enum stream_format {
    /* Bytes R, G, B, A, rows packed. */
    STREAM_RGBA,
    /* Planar 4:2:0, limited-range BT.709: Y, then U, then V, rows packed. */
    STREAM_I420,
};

/* Bytes in a WIDTH x HEIGHT frame of FORMAT. */
static inline size_t stream_frame_size(enum stream_format format, int width, int height) {
    size_t pixels = (size_t)width * height;
    return format == STREAM_I420 ? pixels * 3 / 2 : pixels * 4;
}

struct stream;

/* Listen, then start the thread. NULL, with the reason logged, when the port cannot be bound. */
struct stream *stream_create(const struct stream_options *options);
void stream_destroy(struct stream *stream);

/* Readable while events wait; drain with stream_next_event and release payloads with stream_event_finish. */
int stream_get_fd(struct stream *stream);
bool stream_next_event(struct stream *stream, struct stream_event *event);
void stream_event_finish(struct stream_event *event);

/*
 * Stream the frame in *PIXELS: WIDTH x HEIGHT of FORMAT, top row first, both sides
 * even, in a malloc'd buffer, which the thread takes, leaving in *PIXELS a buffer
 * of the same size for the next frame. A frame not yet encoded when the next
 * arrives is dropped for it. AT is the moment the frame shows (now_seconds' clock):
 * viewers are told how long before its packet that was.
 */
void stream_push_frame(struct stream *stream, uint8_t **pixels, enum stream_format format,
                       int width, int height, double at);

struct stream_hw_plane {
    int fd;
    uint32_t format;
    uint64_t modifier;
    int width, height;
    int offset, pitch;
};

struct stream_hw_slot_desc {
    struct stream_hw_plane y;
    struct stream_hw_plane uv;
};

/*
 * Allocate a VA-API NV12 surface pool matching WIDTH x HEIGHT and export
 * per-slot DMA-BUF plane descriptors (dup'd fds owned by caller) for direct
 * GLES3 rendering. Returns false when VA-API zero-copy is unavailable.
 */
bool stream_hw_configure(struct stream *stream, int width, int height, uint64_t *pool_id,
                         struct stream_hw_slot_desc slots[STREAM_HW_SLOTS]);

/*
 * Hand a GPU-rendered zero-copy slot to the encoder thread. Returns true when
 * accepted (slot remains owned by stream until its bit clears in
 * stream_hw_in_use_mask); returns false if pool_id is stale.
 */
bool stream_push_hw_frame(struct stream *stream, uint64_t pool_id, int slot_index, int width,
                          int height, double at);

/* Bitmask of slots in POOL_ID currently owned by the stream/encoder thread. */
uint32_t stream_hw_in_use_mask(struct stream *stream, uint64_t pool_id);

/* The pointer's shape as a CSS cursor name, which viewers show over the stream. */
void stream_set_cursor(struct stream *stream, const char *name);

/* Current focused input target hint ("none", "text", or "terminal") for mobile smart keyboard. */
void stream_set_input_kind(struct stream *stream, const char *kind);

/* Transient remote touch feedback ("drag-start" / "drag-end"). */
void stream_set_touch_feedback(struct stream *stream, const char *kind);

/* Publish the current outputs and active output name for /api/info, config, and output switching. */
void stream_set_outputs(struct stream *stream, const struct stream_output_info *outputs, int count,
                        const char *active);

/* Push compositor clipboard UTF-8 text to connected remote viewers. */
void stream_set_clipboard(struct stream *stream, const char *text, size_t length);

/* Bytes a name of the viewer page holds, with its terminator. */
#define STREAM_NAME_BYTES 64

/* A square PNG the viewer page shows as its icon: malloc'd bytes, and its side in pixels. */
struct stream_icon {
    uint8_t *data;
    size_t length;
    int size;
};

/*
 * What the viewer page calls itself: NAME in its title, its web manifest and its own
 * cards, SHORT_NAME under an installed app's icon, and COUNT of ICONS, at most two with
 * the smaller first, as its favicon and app icons; one serves as both. The stream takes
 * the icons' bytes. A NULL NAME is "Proscenium Remote" again, and no icons are Proscenium's.
 */
void stream_set_identity(struct stream *stream, const char *name, const char *short_name,
                         const struct stream_icon *icons, int count);

/* The URL viewers on this machine open, for the log. */
const char *stream_local_url(struct stream *stream);
