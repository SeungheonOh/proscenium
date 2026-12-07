/*
 * Remote access: one output streamed as H.264 to browsers, and their pointer
 * and keyboard driving the seat as if they were plugged in.
 *
 * stream.c serves viewers and encodes on a thread of its own. Here frames are
 * taken from the output itself: right after the renderer draws a frame, while
 * someone watches and at most PROSCENIUM_REMOTE_FPS (60) times a second, the
 * GPU scales a copy of the output buffer to the stream's size and starts
 * reading it into a pixel buffer behind a fence (a "tap" on the display). The
 * compositor's loop collects the pixels once the fence passes, so it never
 * waits on the GPU or draws the scene twice, and a still output sends nothing.
 * Software cursors go over the buffer after the tap, so the stream has none:
 * viewers draw the pointer themselves, in the shape it has here, and it moves
 * without waiting for a frame. Contexts without GLES 3, and rotated outputs,
 * fall back to reading the output back from the display list.
 *
 * Viewers' input arrives as events and plays through a pointer and a keyboard
 * of the remote's own, attached like any other device, so shortcuts, bindings,
 * gestures on the scene and clients all see it as they see local input.
 */
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl3.h>
#include <GLES2/gl2ext.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/input-event-codes.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>
#include <wlr/backend/headless.h>
#include <wlr/interfaces/wlr_keyboard.h>
#include <wlr/interfaces/wlr_pointer.h>
#include <wlr/interfaces/wlr_touch.h>
#include <wlr/render/egl.h>
#include <wlr/render/gles2.h>
#include <wlr/types/wlr_cursor.h>
#include <wlr/types/wlr_output.h>
#include <wlr/types/wlr_xcursor_manager.h>
#include <wlr/util/log.h>
#include <xkbcommon/xkbcommon.h>

#include "stage/display.h"
#include "render/gl.h"
#include "stage/link.h"
#include "compositor/input.h"
#include "stage/stage.h"
#include "remote/stream.h"

#ifndef DRM_FORMAT_MOD_INVALID
#define DRM_FORMAT_MOD_INVALID ((1ULL << 56) - 1)
#endif

/* Largest stream; larger outputs are scaled down to fit. */
#define REMOTE_WIDTH 2560
#define REMOTE_HEIGHT 1600
/* Logical pixels a wheel notch scrolls, as libinput reports them. */
#define NOTCH 15.0
/* evdev codes: buttons from BTN_LEFT, keys below KEY_MAX. */
#define BUTTON_BASE 0x110
#define BUTTON_COUNT 8
#define KEY_COUNT 0x300
#define TOUCH_COUNT 16
/* Readbacks / zero-copy DMA-BUF surfaces in flight at once. */
#define SLOTS STREAM_HW_SLOTS
/* How often to look whether a readback finished. */
#define COLLECT_MS 1
/* The largest icon file a director may give the viewer page, and the sides its square may have. */
#define ICON_FILE_LIMIT (1 << 20)
#define ICON_SIDE_MIN 32
#define ICON_SIDE_MAX 1024

enum slot_state { SLOT_FREE, SLOT_FILLING, SLOT_FLIGHT, SLOT_ENCODING };

struct slot {
    enum slot_state state;
    GLuint buffer;
    GLsync fence;
    int width, height;
    size_t capacity;
    /* STREAM_I420, converted on the GPU, or STREAM_RGBA where the shader would not build. */
    enum stream_format format;
    bool is_hw;
    uint64_t hw_pool_id;
    /* Taps fill slots in order; the oldest in flight is collected first. */
    uint64_t sequence;
    /* The moment of motion the frame shows, on the monotonic clock. */
    double time;
};

struct hw_gl_slot {
    EGLImageKHR y_img, uv_img;
    GLuint y_tex, uv_tex;
    GLuint y_fbo, uv_fbo;
};

/* What the tap shares between the thread that draws and the compositor's loop. */
struct tap {
    struct stream *stream;
    EGLDisplay egl_display;
    pthread_mutex_t lock;
    /* Under the lock. */
    bool enabled;
    int width, height;
    double interval, last, next_due;
    /* A frame was drawn but not taken, as it came too soon or no slot was free. */
    bool missed;
    /* The context has no GLES 3: the compositor's loop reads frames back itself. */
    bool unsupported;
    struct slot slots[SLOTS];
    uint64_t sequence;
    /* Zero-copy DMA-BUF pool handoff from main thread -> render thread. */
    uint64_t hw_active_pool_id;
    uint64_t hw_pending_pool_id;
    bool hw_pending_valid;
    bool hw_import_failed;
    struct stream_hw_slot_desc hw_pending_slots[SLOTS];
    /* The drawing thread's own: the frame scaled to the stream's size, the same in I420
     * planes, and the programs that convert it (I420 PBO fallback or NV12 DMA-BUF zero-copy). */
    bool checked, shader_failed, nv12_shader_failed;
    struct render_target *target, *planes;
    GLuint program, vao;
    GLint source_uniform, size_uniform;
    GLuint nv12_y_program, nv12_uv_program;
    GLint nv12_y_source, nv12_uv_source;
    bool hw_egl_checked;
    PFNEGLCREATEIMAGEKHRPROC egl_create_image;
    PFNEGLDESTROYIMAGEKHRPROC egl_destroy_image;
    PFNGLEGLIMAGETARGETTEXTURE2DOESPROC gl_egl_image_target_tex;
    uint64_t hw_gl_pool_id;
    int hw_gl_width, hw_gl_height;
    bool hw_gl_ready;
    struct hw_gl_slot hw_gl[SLOTS];
};

struct remote {
    struct server *server;
    struct stream *stream;
    struct wl_event_source *readable, *timer, *collector;
    int viewers;
    int base_fps, max_width, max_height;
    double interval;
    /* PROSCENIUM_REMOTE_OUTPUT, or the first output. */
    char wanted[64];
    /* The streamed output, and the one tapped, which differ while it changes. */
    struct output *output, *tapped;
    /* The stream's size for the output now. */
    int width, height;
    int hw_configured_width, hw_configured_height;
    /* Pixels for the next frame pushed; the stream trades them for a buffer of the same size. */
    uint8_t *pixels;
    size_t pixels_size;
    /* The fallback: a change to read back from the display list, and when the last was. */
    bool dirty;
    double submitted_at;
    struct display_targets targets;
    struct tap tap;
    struct wlr_pointer pointer;
    struct wlr_keyboard keyboard;
    struct wlr_touch touch;
    bool buttons[BUTTON_COUNT];
    bool keys[KEY_COUNT];
    bool touches[TOUCH_COUNT];
    uint32_t scroll_time_msec;
    uint32_t touch_time_msec;
    struct {
        bool valid;
        uint32_t code;
        bool shift;
    } ascii_map[128];
    bool ascii_ready;
    /* The swipe or pinch a viewer is making, so one that leaves can be cancelled. */
    enum stream_event_type gesture;
    bool gesturing;
    bool scrolling_v, scrolling_h;
    char cursor[32];
    char input_kind[16];
    struct stream_peer peers[STREAM_MAX_PEERS];
    int peer_count;
};

static const struct wlr_pointer_impl pointer_impl = {.name = "proscenium-remote-pointer"};
static const struct wlr_keyboard_impl keyboard_impl = {.name = "proscenium-remote-keyboard"};
static const struct wlr_touch_impl touch_impl = {.name = "proscenium-remote-touch"};

static uint32_t time_msec(void) {
    return (uint32_t)(int64_t)(now_seconds() * 1000);
}

/* Reconstruct browser hardware event intervals so TCP bursts never collapse timestamps to dt=0. */
static uint32_t step_event_time(uint32_t *clock, uint32_t dt_ms) {
    uint32_t now = time_msec();
    if (*clock == 0 || dt_ms == 0 || dt_ms >= 250) {
        *clock = now;
        return now;
    }
    uint32_t next = *clock + dt_ms;
    if ((int32_t)(next - now) > 120 || (int32_t)(now - next) > 120) next = now;
    *clock = next;
    return next;
}

/* The tap, on the thread that draws. */

static bool has_gles3(void) {
    const char *version = (const char *)glGetString(GL_VERSION);
    int major = 0;
    return version && sscanf(version, "OpenGL ES %d", &major) == 1 && major >= 3;
}

/*
 * The frame, scaled to WIDTH x HEIGHT (multiples of 8 and 4), as I420: the Y plane, then
 * U, then V, rows packed, written four bytes a texel into a WIDTH/4 x HEIGHT*3/2 target,
 * so reading it back gives the encoder's input as is. Limited-range BT.709, chroma
 * averaged over each 2x2 block.
 */
static const char vertex_source[] =
    "#version 300 es\n"
    "void main() {\n"
    "    vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));\n"
    "    gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);\n"
    "}\n";

static const char fragment_source[] =
    "#version 300 es\n"
    "precision highp float;\n"
    "precision highp int;\n"
    "uniform sampler2D source;\n"
    "uniform ivec2 size;\n"
    "out vec4 color;\n"
    "const vec3 toY = vec3(0.1826, 0.6142, 0.0620);\n"
    "const vec3 toU = vec3(-0.1006, -0.3386, 0.4392);\n"
    "const vec3 toV = vec3(0.4392, -0.3989, -0.0403);\n"
    "float luma(int x, int y) { return dot(texelFetch(source, ivec2(x, y), 0).rgb, toY) + 16.0 / 255.0; }\n"
    "float chroma(int x, int y, vec3 k) {\n"
    "    ivec2 p = ivec2(2 * x, 2 * y);\n"
    "    vec3 c = texelFetch(source, p, 0).rgb + texelFetch(source, p + ivec2(1, 0), 0).rgb +\n"
    "             texelFetch(source, p + ivec2(0, 1), 0).rgb + texelFetch(source, p + ivec2(1, 1), 0).rgb;\n"
    "    return dot(c * 0.25, k) + 128.0 / 255.0;\n"
    "}\n"
    "void main() {\n"
    "    ivec2 p = ivec2(gl_FragCoord.xy);\n"
    "    int w = size.x, h = size.y;\n"
    "    if (p.y < h) {\n"
    "        int x = p.x * 4;\n"
    "        color = vec4(luma(x, p.y), luma(x + 1, p.y), luma(x + 2, p.y), luma(x + 3, p.y));\n"
    "        return;\n"
    "    }\n"
    "    int quarter = h / 4;\n"
    "    int plane = (p.y - h) / quarter;\n"
    "    int r = p.y - h - plane * quarter;\n"
    "    bool v = plane > 0;\n"
    "    int span = w / 8;\n"
    "    int row = 2 * r + (p.x >= span ? 1 : 0);\n"
    "    int x = (p.x % span) * 4;\n"
    /* An arithmetic select: some drivers (virgl) miscompile a ternary between constants. */
    "    vec3 k = mix(toU, toV, float(v));\n"
    "    color = vec4(chroma(x, row, k), chroma(x + 1, row, k), chroma(x + 2, row, k),\n"
    "                 chroma(x + 3, row, k));\n"
    "}\n";

static const char nv12_y_fragment_source[] =
    "#version 300 es\n"
    "precision highp float;\n"
    "uniform sampler2D source;\n"
    "out vec4 color;\n"
    "const vec3 toY = vec3(0.1826, 0.6142, 0.0620);\n"
    "void main() {\n"
    "    ivec2 p = ivec2(gl_FragCoord.xy);\n"
    "    float y = dot(texelFetch(source, p, 0).rgb, toY) + 16.0 / 255.0;\n"
    "    color = vec4(y, 0.0, 0.0, 1.0);\n"
    "}\n";

static const char nv12_uv_fragment_source[] =
    "#version 300 es\n"
    "precision highp float;\n"
    "uniform sampler2D source;\n"
    "out vec4 color;\n"
    "const vec3 toU = vec3(-0.1006, -0.3386, 0.4392);\n"
    "const vec3 toV = vec3(0.4392, -0.3989, -0.0403);\n"
    "void main() {\n"
    "    ivec2 p = ivec2(gl_FragCoord.xy) * 2;\n"
    "    vec3 c = (texelFetch(source, p, 0).rgb +\n"
    "              texelFetch(source, p + ivec2(1, 0), 0).rgb +\n"
    "              texelFetch(source, p + ivec2(0, 1), 0).rgb +\n"
    "              texelFetch(source, p + ivec2(1, 1), 0).rgb) * 0.25;\n"
    "    color = vec4(dot(c, toU) + 128.0 / 255.0, dot(c, toV) + 128.0 / 255.0, 0.0, 1.0);\n"
    "}\n";

static GLuint compile(GLenum type, const char *source) {
    GLuint shader = glCreateShader(type);
    glShaderSource(shader, 1, &source, NULL);
    glCompileShader(shader);
    GLint ok = 0;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
    if (!ok) {
        char log[512] = "";
        glGetShaderInfoLog(shader, sizeof log, NULL, log);
        wlr_log(WLR_ERROR, "remote: the YUV shader does not build: %s", log);
        glDeleteShader(shader);
        return 0;
    }
    return shader;
}

static GLuint link_program(GLuint vertex, const char *frag_src) {
    GLuint fragment = compile(GL_FRAGMENT_SHADER, frag_src);
    if (!fragment) return 0;
    GLuint program = glCreateProgram();
    glAttachShader(program, vertex);
    glAttachShader(program, fragment);
    glLinkProgram(program);
    glDeleteShader(fragment);
    GLint ok = 0;
    glGetProgramiv(program, GL_LINK_STATUS, &ok);
    if (!ok) {
        glDeleteProgram(program);
        return 0;
    }
    return program;
}

static bool build_program(struct tap *tap) {
    if (tap->program) return true;
    if (tap->shader_failed) return false;
    GLuint vertex = compile(GL_VERTEX_SHADER, vertex_source);
    if (vertex) {
        tap->program = link_program(vertex, fragment_source);
        if (tap->program) {
            tap->source_uniform = glGetUniformLocation(tap->program, "source");
            tap->size_uniform = glGetUniformLocation(tap->program, "size");
            if (!tap->vao) glGenVertexArrays(1, &tap->vao);
        } else {
            wlr_log(WLR_ERROR, "remote: the I420 shader does not link");
        }
        glDeleteShader(vertex);
    }
    tap->shader_failed = !tap->program;
    if (tap->shader_failed) wlr_log(WLR_INFO, "remote: converting frames on the CPU instead");
    return tap->program;
}

static bool build_nv12_programs(struct tap *tap) {
    if (tap->nv12_y_program && tap->nv12_uv_program) return true;
    if (tap->nv12_shader_failed) return false;
    GLuint vertex = compile(GL_VERTEX_SHADER, vertex_source);
    if (vertex) {
        tap->nv12_y_program = link_program(vertex, nv12_y_fragment_source);
        tap->nv12_uv_program =
            tap->nv12_y_program ? link_program(vertex, nv12_uv_fragment_source) : 0;
        glDeleteShader(vertex);
    }
    if (tap->nv12_y_program && tap->nv12_uv_program) {
        tap->nv12_y_source = glGetUniformLocation(tap->nv12_y_program, "source");
        tap->nv12_uv_source = glGetUniformLocation(tap->nv12_uv_program, "source");
        if (!tap->vao) glGenVertexArrays(1, &tap->vao);
        return true;
    }
    if (tap->nv12_y_program) glDeleteProgram(tap->nv12_y_program);
    if (tap->nv12_uv_program) glDeleteProgram(tap->nv12_uv_program);
    tap->nv12_y_program = tap->nv12_uv_program = 0;
    tap->nv12_shader_failed = true;
    return false;
}

static void close_pending_hw_fds_locked(struct tap *tap) {
    if (!tap->hw_pending_valid) return;
    for (int i = 0; i < SLOTS; i++) {
        if (tap->hw_pending_slots[i].y.fd >= 0) close(tap->hw_pending_slots[i].y.fd);
        if (tap->hw_pending_slots[i].uv.fd >= 0) close(tap->hw_pending_slots[i].uv.fd);
        tap->hw_pending_slots[i].y.fd = tap->hw_pending_slots[i].uv.fd = -1;
    }
    tap->hw_pending_valid = false;
}

static void destroy_hw_gl_slots(struct tap *tap) {
    EGLDisplay dpy = tap->egl_display != EGL_NO_DISPLAY ? tap->egl_display : eglGetCurrentDisplay();
    for (int i = 0; i < SLOTS; i++) {
        struct hw_gl_slot *s = &tap->hw_gl[i];
        if (s->y_fbo) glDeleteFramebuffers(1, &s->y_fbo);
        if (s->uv_fbo) glDeleteFramebuffers(1, &s->uv_fbo);
        if (s->y_tex) glDeleteTextures(1, &s->y_tex);
        if (s->uv_tex) glDeleteTextures(1, &s->uv_tex);
        if (tap->egl_destroy_image && dpy != EGL_NO_DISPLAY) {
            if (s->y_img != EGL_NO_IMAGE_KHR && s->y_img != NULL)
                tap->egl_destroy_image(dpy, s->y_img);
            if (s->uv_img != EGL_NO_IMAGE_KHR && s->uv_img != NULL)
                tap->egl_destroy_image(dpy, s->uv_img);
        }
        *s = (struct hw_gl_slot){0};
    }
    tap->hw_gl_ready = false;
    tap->hw_gl_pool_id = 0;
    tap->hw_gl_width = tap->hw_gl_height = 0;
}

static bool import_dmabuf_plane(struct tap *tap, EGLDisplay dpy,
                                const struct stream_hw_plane *plane, EGLImageKHR *out_img,
                                GLuint *out_tex, GLuint *out_fbo) {
    EGLImageKHR img = EGL_NO_IMAGE_KHR;
    for (int with_mod = (plane->modifier != DRM_FORMAT_MOD_INVALID ? 1 : 0); with_mod >= 0;
         with_mod--) {
        EGLint attrs[20];
        int n = 0;
        attrs[n++] = EGL_WIDTH;
        attrs[n++] = plane->width;
        attrs[n++] = EGL_HEIGHT;
        attrs[n++] = plane->height;
        attrs[n++] = EGL_LINUX_DRM_FOURCC_EXT;
        attrs[n++] = (EGLint)plane->format;
        attrs[n++] = EGL_DMA_BUF_PLANE0_FD_EXT;
        attrs[n++] = plane->fd;
        attrs[n++] = EGL_DMA_BUF_PLANE0_OFFSET_EXT;
        attrs[n++] = plane->offset;
        attrs[n++] = EGL_DMA_BUF_PLANE0_PITCH_EXT;
        attrs[n++] = plane->pitch;
        if (with_mod) {
            attrs[n++] = EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT;
            attrs[n++] = (EGLint)(plane->modifier & 0xffffffffu);
            attrs[n++] = EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT;
            attrs[n++] = (EGLint)(plane->modifier >> 32);
        }
        attrs[n++] = EGL_NONE;
        img = tap->egl_create_image(dpy, EGL_NO_CONTEXT, EGL_LINUX_DMA_BUF_EXT, NULL, attrs);
        if (img != EGL_NO_IMAGE_KHR && img != NULL) break;
    }
    if (img == EGL_NO_IMAGE_KHR || img == NULL) return false;

    GLuint tex = 0, fbo = 0;
    glGenTextures(1, &tex);
    glBindTexture(GL_TEXTURE_2D, tex);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    tap->gl_egl_image_target_tex(GL_TEXTURE_2D, img);

    glGenFramebuffers(1, &fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, tex, 0);
    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        glDeleteFramebuffers(1, &fbo);
        glDeleteTextures(1, &tex);
        tap->egl_destroy_image(dpy, img);
        return false;
    }
    *out_img = img;
    *out_tex = tex;
    *out_fbo = fbo;
    return true;
}

static void sync_hw_gl_pool(struct tap *tap) {
    uint64_t pool_id = 0;
    struct stream_hw_slot_desc descs[SLOTS];
    bool have_pending = false;
    pthread_mutex_lock(&tap->lock);
    if (tap->hw_pending_valid) {
        bool hw_in_flight = false;
        for (int i = 0; i < SLOTS; i++) {
            if (tap->slots[i].state == SLOT_FLIGHT && tap->slots[i].is_hw) hw_in_flight = true;
        }
        if (!hw_in_flight) {
            pool_id = tap->hw_pending_pool_id;
            memcpy(descs, tap->hw_pending_slots, sizeof descs);
            for (int i = 0; i < SLOTS; i++) {
                tap->hw_pending_slots[i].y.fd = tap->hw_pending_slots[i].uv.fd = -1;
            }
            tap->hw_pending_valid = false;
            have_pending = true;
        }
    }
    pthread_mutex_unlock(&tap->lock);
    if (!have_pending) return;

    if (!tap->hw_egl_checked) {
        tap->hw_egl_checked = true;
        tap->egl_create_image = (PFNEGLCREATEIMAGEKHRPROC)eglGetProcAddress("eglCreateImageKHR");
        tap->egl_destroy_image =
            (PFNEGLDESTROYIMAGEKHRPROC)eglGetProcAddress("eglDestroyImageKHR");
        tap->gl_egl_image_target_tex =
            (PFNGLEGLIMAGETARGETTEXTURE2DOESPROC)eglGetProcAddress("glEGLImageTargetTexture2DOES");
    }

    destroy_hw_gl_slots(tap);
    EGLDisplay dpy = tap->egl_display != EGL_NO_DISPLAY ? tap->egl_display : eglGetCurrentDisplay();
    bool ok = dpy != EGL_NO_DISPLAY && tap->egl_create_image && tap->egl_destroy_image &&
              tap->gl_egl_image_target_tex && build_nv12_programs(tap);

    if (ok) {
        struct gl_binding saved;
        gl_save_binding(&saved);
        GLint active = 0, tex_binding = 0;
        glGetIntegerv(GL_ACTIVE_TEXTURE, &active);
        glActiveTexture(GL_TEXTURE0);
        glGetIntegerv(GL_TEXTURE_BINDING_2D, &tex_binding);

        for (int i = 0; i < SLOTS && ok; i++) {
            ok = import_dmabuf_plane(tap, dpy, &descs[i].y, &tap->hw_gl[i].y_img,
                                     &tap->hw_gl[i].y_tex, &tap->hw_gl[i].y_fbo) &&
                 import_dmabuf_plane(tap, dpy, &descs[i].uv, &tap->hw_gl[i].uv_img,
                                     &tap->hw_gl[i].uv_tex, &tap->hw_gl[i].uv_fbo);
        }

        glBindTexture(GL_TEXTURE_2D, (GLuint)tex_binding);
        glActiveTexture((GLenum)active);
        gl_restore_binding(&saved);
    }

    for (int i = 0; i < SLOTS; i++) {
        if (descs[i].y.fd >= 0) close(descs[i].y.fd);
        if (descs[i].uv.fd >= 0) close(descs[i].uv.fd);
    }

    if (ok) {
        tap->hw_gl_pool_id = pool_id;
        tap->hw_gl_width = descs[0].y.width;
        tap->hw_gl_height = descs[0].y.height;
        tap->hw_gl_ready = true;
    } else {
        destroy_hw_gl_slots(tap);
        pthread_mutex_lock(&tap->lock);
        tap->hw_import_failed = true;
        tap->hw_active_pool_id = 0;
        pthread_mutex_unlock(&tap->lock);
        wlr_log(WLR_INFO, "remote: DMA-BUF EGL import unavailable; using PBO readback");
    }
}

static void reclaim_encoding_slots(struct tap *tap) {
    uint64_t pool_id = 0;
    bool any = false;
    pthread_mutex_lock(&tap->lock);
    for (int i = 0; i < SLOTS; i++) {
        if (tap->slots[i].state == SLOT_ENCODING) {
            any = true;
            if (tap->slots[i].hw_pool_id) pool_id = tap->slots[i].hw_pool_id;
        }
    }
    uint64_t active_pool = tap->hw_active_pool_id;
    pthread_mutex_unlock(&tap->lock);
    if (!any) return;
    uint32_t busy = pool_id ? stream_hw_in_use_mask(tap->stream, pool_id) : 0;
    pthread_mutex_lock(&tap->lock);
    for (int i = 0; i < SLOTS; i++) {
        struct slot *s = &tap->slots[i];
        if (s->state != SLOT_ENCODING) continue;
        if (s->hw_pool_id != active_pool || s->hw_pool_id != pool_id || !(busy & (1u << i))) {
            s->state = SLOT_FREE;
            s->is_hw = false;
            s->hw_pool_id = 0;
        }
    }
    pthread_mutex_unlock(&tap->lock);
}

static struct render_target *fitted(struct render_target **slot, int width, int height) {
    if (*slot && (*slot)->width == width && (*slot)->height == height) return *slot;
    render_target_destroy(*slot);
    *slot = render_target_create(width, height, false);
    if (*slot) {
        glBindTexture(GL_TEXTURE_2D, (*slot)->texture);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        glBindTexture(GL_TEXTURE_2D, 0);
    }
    return *slot;
}

/* Draw TAP's target into its I420 planes, leaving the renderer's state as it was. */
static bool convert(struct tap *tap, int width, int height) {
    if (!build_program(tap) || !fitted(&tap->planes, width / 4, height * 3 / 2)) return false;
    GLint program, vao, active, texture, sampler;
    glGetIntegerv(GL_CURRENT_PROGRAM, &program);
    glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &vao);
    glGetIntegerv(GL_ACTIVE_TEXTURE, &active);
    glActiveTexture(GL_TEXTURE0);
    glGetIntegerv(GL_TEXTURE_BINDING_2D, &texture);
    glGetIntegerv(GL_SAMPLER_BINDING, &sampler);
    GLboolean blend = glIsEnabled(GL_BLEND), scissor = glIsEnabled(GL_SCISSOR_TEST),
              depth = glIsEnabled(GL_DEPTH_TEST), cull = glIsEnabled(GL_CULL_FACE);
    glDisable(GL_BLEND);
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);
    glBindFramebuffer(GL_FRAMEBUFFER, tap->planes->framebuffer);
    glViewport(0, 0, width / 4, height * 3 / 2);
    glUseProgram(tap->program);
    glBindVertexArray(tap->vao);
    glBindSampler(0, 0);
    glBindTexture(GL_TEXTURE_2D, tap->target->texture);
    glUniform1i(tap->source_uniform, 0);
    glUniform2i(tap->size_uniform, width, height);
    glDrawArrays(GL_TRIANGLES, 0, 3);
    glBindTexture(GL_TEXTURE_2D, (GLuint)texture);
    glBindSampler(0, (GLuint)sampler);
    glActiveTexture((GLenum)active);
    glBindVertexArray((GLuint)vao);
    glUseProgram((GLuint)program);
    if (blend) glEnable(GL_BLEND);
    if (scissor) glEnable(GL_SCISSOR_TEST);
    if (depth) glEnable(GL_DEPTH_TEST);
    if (cull) glEnable(GL_CULL_FACE);
    return true;
}

/* Zero-copy path: scale FRAMEBUFFER to tap->target, convert straight into the slot's DMA-BUF Y/UV FBOs. */
static bool fill_hw_slot(struct tap *tap, int slot_index, struct slot *slot, GLuint framebuffer,
                         int buffer_width, int buffer_height, int width, int height) {
    if (!fitted(&tap->target, width, height)) return false;
    struct hw_gl_slot *hw = &tap->hw_gl[slot_index];
    struct gl_binding saved;
    gl_save_binding(&saved);
    GLint program, vao, active, texture, sampler;
    glGetIntegerv(GL_CURRENT_PROGRAM, &program);
    glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &vao);
    glGetIntegerv(GL_ACTIVE_TEXTURE, &active);
    glActiveTexture(GL_TEXTURE0);
    glGetIntegerv(GL_TEXTURE_BINDING_2D, &texture);
    glGetIntegerv(GL_SAMPLER_BINDING, &sampler);
    GLboolean blend = glIsEnabled(GL_BLEND), scissor = glIsEnabled(GL_SCISSOR_TEST),
              depth = glIsEnabled(GL_DEPTH_TEST), cull = glIsEnabled(GL_CULL_FACE);

    glDisable(GL_BLEND);
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);

    glBindFramebuffer(GL_READ_FRAMEBUFFER, framebuffer);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, tap->target->framebuffer);
    glBlitFramebuffer(0, 0, buffer_width, buffer_height, 0, 0, width, height, GL_COLOR_BUFFER_BIT,
                      GL_LINEAR);

    glBindVertexArray(tap->vao);
    glBindSampler(0, 0);
    glBindTexture(GL_TEXTURE_2D, tap->target->texture);

    /* Y plane (W x H, R8). */
    glBindFramebuffer(GL_FRAMEBUFFER, hw->y_fbo);
    glViewport(0, 0, width, height);
    glUseProgram(tap->nv12_y_program);
    glUniform1i(tap->nv12_y_source, 0);
    glDrawArrays(GL_TRIANGLES, 0, 3);

    /* Interleaved UV plane (W/2 x H/2, GR88). */
    glBindFramebuffer(GL_FRAMEBUFFER, hw->uv_fbo);
    glViewport(0, 0, width / 2, height / 2);
    glUseProgram(tap->nv12_uv_program);
    glUniform1i(tap->nv12_uv_source, 0);
    glDrawArrays(GL_TRIANGLES, 0, 3);

    slot->fence = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
    glFlush();

    glBindTexture(GL_TEXTURE_2D, (GLuint)texture);
    glBindSampler(0, (GLuint)sampler);
    glActiveTexture((GLenum)active);
    glBindVertexArray((GLuint)vao);
    glUseProgram((GLuint)program);
    if (blend) glEnable(GL_BLEND);
    if (scissor) glEnable(GL_SCISSOR_TEST);
    if (depth) glEnable(GL_DEPTH_TEST);
    if (cull) glEnable(GL_CULL_FACE);
    gl_restore_binding(&saved);
    return slot->fence != NULL;
}

/* Scale the frame in FRAMEBUFFER, convert it where the GPU can, and start reading it into SLOT. */
static bool fill_slot(struct tap *tap, struct slot *slot, GLuint framebuffer, int buffer_width,
                      int buffer_height, int width, int height, enum stream_format *format) {
    if (!fitted(&tap->target, width, height)) return false;
    struct gl_binding saved;
    gl_save_binding(&saved);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, framebuffer);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, tap->target->framebuffer);
    glBlitFramebuffer(0, 0, buffer_width, buffer_height, 0, 0, width, height, GL_COLOR_BUFFER_BIT,
                      GL_LINEAR);
    *format = convert(tap, width, height) ? STREAM_I420 : STREAM_RGBA;
    struct render_target *read = *format == STREAM_I420 ? tap->planes : tap->target;
    glBindFramebuffer(GL_FRAMEBUFFER, read->framebuffer);
    size_t size = stream_frame_size(*format, width, height);
    if (!slot->buffer) glGenBuffers(1, &slot->buffer);
    glBindBuffer(GL_PIXEL_PACK_BUFFER, slot->buffer);
    if (slot->capacity != size) {
        glBufferData(GL_PIXEL_PACK_BUFFER, (GLsizeiptr)size, NULL, GL_STREAM_READ);
        slot->capacity = size;
    }
    GLint alignment = 4;
    glGetIntegerv(GL_PACK_ALIGNMENT, &alignment);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(0, 0, read->width, read->height, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
    glPixelStorei(GL_PACK_ALIGNMENT, alignment);
    glBindBuffer(GL_PIXEL_PACK_BUFFER, 0);
    slot->fence = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
    /* The compositor's context waits on the fence: it must reach the GPU. */
    glFlush();
    gl_restore_binding(&saved);
    return slot->fence != NULL;
}

static void tap_frame(unsigned int framebuffer, int buffer_width, int buffer_height, double time,
                      void *data) {
    struct tap *tap = data;
    if (!tap->checked) {
        tap->checked = true;
        if (!has_gles3()) {
            pthread_mutex_lock(&tap->lock);
            tap->unsupported = true;
            pthread_mutex_unlock(&tap->lock);
            wlr_log(WLR_INFO, "remote: no GLES 3; frames are read back from the display list");
        }
    }
    reclaim_encoding_slots(tap);
    sync_hw_gl_pool(tap);
    double now = now_seconds();
    pthread_mutex_lock(&tap->lock);
    struct slot *slot = NULL;
    int slot_index = -1;
    uint64_t active_pool = tap->hw_active_pool_id;
    /* Allow 1 frame of render-thread lookahead ahead of vblank while keeping long-run cadence
     * locked to 1 / interval (fixes halving 60Hz headless/pipelined outputs to 30fps). */
    bool pacing_ok =
        tap->next_due == 0.0 || now >= tap->next_due - tap->interval * 1.15;
    if (tap->enabled && !tap->unsupported && pacing_ok) {
        for (int i = 0; i < SLOTS && !slot; i++) {
            if (tap->slots[i].state == SLOT_FREE) {
                slot = &tap->slots[i];
                slot_index = i;
            }
        }
    }
    if (!slot) {
        tap->missed = tap->enabled;
        pthread_mutex_unlock(&tap->lock);
        return;
    }
    slot->state = SLOT_FILLING;
    int width = tap->width, height = tap->height;
    pthread_mutex_unlock(&tap->lock);

    bool use_hw = tap->hw_gl_ready && active_pool != 0 && tap->hw_gl_pool_id == active_pool &&
                  tap->hw_gl_width == width && tap->hw_gl_height == height;
    enum stream_format format = STREAM_RGBA;
    bool filled =
        use_hw ? fill_hw_slot(tap, slot_index, slot, framebuffer, buffer_width, buffer_height,
                              width, height)
               : fill_slot(tap, slot, framebuffer, buffer_width, buffer_height, width, height,
                           &format);
    pthread_mutex_lock(&tap->lock);
    if (filled) {
        slot->state = SLOT_FLIGHT;
        slot->width = width;
        slot->height = height;
        slot->format = format;
        slot->is_hw = use_hw;
        slot->hw_pool_id = use_hw ? tap->hw_gl_pool_id : 0;
        slot->sequence = ++tap->sequence;
        slot->time = time;
        tap->last = now;
        if (tap->next_due == 0.0 || now > tap->next_due + tap->interval)
            tap->next_due = now + tap->interval;
        else
            tap->next_due += tap->interval;
    } else {
        slot->state = SLOT_FREE;
        slot->is_hw = false;
        slot->hw_pool_id = 0;
        tap->missed = true;
    }
    pthread_mutex_unlock(&tap->lock);
}

/* Free the tap's GL objects, on the thread that draws: framebuffers are not shared. */
static void tap_release(void *data) {
    struct tap *tap = data;
    destroy_hw_gl_slots(tap);
    render_target_destroy(tap->target);
    render_target_destroy(tap->planes);
    tap->target = tap->planes = NULL;
    if (tap->program) glDeleteProgram(tap->program);
    if (tap->nv12_y_program) glDeleteProgram(tap->nv12_y_program);
    if (tap->nv12_uv_program) glDeleteProgram(tap->nv12_uv_program);
    if (tap->vao) glDeleteVertexArrays(1, &tap->vao);
    tap->program = tap->nv12_y_program = tap->nv12_uv_program = tap->vao = 0;
    for (int i = 0; i < SLOTS; i++) {
        struct slot *slot = &tap->slots[i];
        if (slot->fence) glDeleteSync(slot->fence);
        if (slot->buffer) glDeleteBuffers(1, &slot->buffer);
        *slot = (struct slot){0};
    }
}

/* What is streamed. */

static struct output *pick_output(struct remote *remote) {
    struct output *output, *first = NULL;
    wl_list_for_each(output, &remote->server->outputs, link) {
        if (!first) first = output;
        if (remote->wanted[0] && !strcmp(output_name(output), remote->wanted)) return output;
    }
    return first;
}

/* Whether frames come from the tap: GLES 3, and an upright output whose buffer is the picture. */
static bool tapping(struct remote *remote) {
    pthread_mutex_lock(&remote->tap.lock);
    bool unsupported = remote->tap.unsupported;
    pthread_mutex_unlock(&remote->tap.lock);
    return !unsupported && remote->output &&
           remote->output->wlr_output->transform == WL_OUTPUT_TRANSFORM_NORMAL;
}

/* The stream's size for the output: its pixels, fit to the active stream limit, even. */
static void measure(struct remote *remote) {
    int width = 0, height = 0;
    if (remote->output) {
        struct wlr_output *wlr_output = remote->output->wlr_output;
        int cap_w = CLAMP(remote->max_width > 0 ? remote->max_width : REMOTE_WIDTH, 320, REMOTE_WIDTH);
        int cap_h =
            CLAMP(remote->max_height > 0 ? remote->max_height : REMOTE_HEIGHT, 320, REMOTE_HEIGHT);
        fit_size(wlr_output->width, wlr_output->height, cap_w, cap_h, &width, &height);
        if (wlr_output->transform & WL_OUTPUT_TRANSFORM_90) {
            int swap = width;
            width = height;
            height = swap;
        }
    }
    /* Align to 16x16 H.264 macroblocks so mobile hardware decoders never choke on odd sizes. */
    remote->width = MAX(16, width & ~15);
    remote->height = MAX(16, height & ~15);
}

static void release_targets(struct remote *remote) {
    if ((remote->targets.full || remote->targets.scaled) && server_gl_current(remote->server))
        display_release_targets(remote->server, &remote->targets);
    remote->targets = (struct display_targets){0};
}

static void schedule(struct remote *remote);

/* Have the output draw again, whole, so the tap sees what it shows now. */
static void redraw(struct remote *remote) {
    if (!remote->output) return;
    display_damage_whole(remote->output);
    output_request_frame(remote->output);
}

static void publish_outputs(struct remote *remote) {
    struct stream_output_info infos[STREAM_MAX_OUTPUTS];
    int count = 0;
    struct output *output;
    wl_list_for_each(output, &remote->server->outputs, link) {
        if (count >= STREAM_MAX_OUTPUTS) break;
        struct wlr_output *wlr_output = output->wlr_output;
        struct stream_output_info *info = &infos[count++];
        snprintf(info->name, sizeof info->name, "%s", output_name(output));
        info->width = output->width;
        info->height = output->height;
        info->scale = wlr_output->scale;
        info->resizable = wlr_output_is_headless(wlr_output);
    }
    stream_set_outputs(remote->stream, infos, count,
                       remote->output ? output_name(remote->output) : "");
}

/* Tap the streamed output while someone watches; nothing otherwise. */
static void update_tap(struct remote *remote) {
    struct output *want = remote->viewers > 0 ? remote->output : NULL;
    if (want != remote->tapped) {
        if (remote->tapped) display_set_tap(remote->tapped, NULL, NULL);
        if (want) display_set_tap(want, tap_frame, &remote->tap);
        remote->tapped = want;
    }
    measure(remote);
    bool want_hw = want != NULL && tapping(remote) && remote->width >= 16 && remote->height >= 16;
    pthread_mutex_lock(&remote->tap.lock);
    bool import_failed = remote->tap.hw_import_failed;
    remote->tap.enabled = want != NULL;
    remote->tap.width = remote->width;
    remote->tap.height = remote->height;
    remote->tap.interval = remote->interval;
    if (!want) remote->tap.next_due = 0.0;
    pthread_mutex_unlock(&remote->tap.lock);

    if (want_hw && !import_failed &&
        (remote->hw_configured_width != remote->width ||
         remote->hw_configured_height != remote->height)) {
        uint64_t pool_id = 0;
        struct stream_hw_slot_desc descs[SLOTS];
        if (stream_hw_configure(remote->stream, remote->width, remote->height, &pool_id, descs)) {
            pthread_mutex_lock(&remote->tap.lock);
            close_pending_hw_fds_locked(&remote->tap);
            memcpy(remote->tap.hw_pending_slots, descs, sizeof descs);
            remote->tap.hw_pending_pool_id = pool_id;
            remote->tap.hw_pending_valid = true;
            remote->tap.hw_active_pool_id = pool_id;
            pthread_mutex_unlock(&remote->tap.lock);
            remote->hw_configured_width = remote->width;
            remote->hw_configured_height = remote->height;
        } else {
            pthread_mutex_lock(&remote->tap.lock);
            remote->tap.hw_active_pool_id = 0;
            pthread_mutex_unlock(&remote->tap.lock);
        }
    }
}

/* Follow the output to stream, and the pointer onto it. */
static void retarget(struct remote *remote) {
    struct output *output = pick_output(remote);
    if (output == remote->output) return;
    release_targets(remote);
    remote->output = output;
    remote->dirty = true;
    wlr_cursor_map_input_to_output(remote->server->cursor, &remote->pointer.base,
                                   output ? output->wlr_output : NULL);
    wlr_cursor_map_input_to_output(remote->server->cursor, &remote->touch.base,
                                   output ? output->wlr_output : NULL);
    update_tap(remote);
    publish_outputs(remote);
    redraw(remote);
    if (output) wlr_log(WLR_INFO, "remote: streaming output %s", output_name(output));
}

static uint8_t *frame_buffer(struct remote *remote, size_t size) {
    if (remote->pixels_size != size) {
        free(remote->pixels);
        remote->pixels = xmalloc(size);
        remote->pixels_size = size;
    }
    return remote->pixels;
}

/* Push the oldest finished readback or zero-copy DMA-BUF frame; whether any is still on its way. */
static bool collect(struct remote *remote) {
    struct tap *tap = &remote->tap;
    reclaim_encoding_slots(tap);
    if (!server_gl_current(remote->server)) return false;
    for (;;) {
        pthread_mutex_lock(&tap->lock);
        struct slot *oldest = NULL;
        int oldest_index = -1;
        for (int i = 0; i < SLOTS; i++) {
            struct slot *slot = &tap->slots[i];
            if (slot->state == SLOT_FLIGHT && (!oldest || slot->sequence < oldest->sequence)) {
                oldest = slot;
                oldest_index = i;
            }
        }
        bool filling = false;
        for (int i = 0; i < SLOTS; i++) filling = filling || tap->slots[i].state == SLOT_FILLING;
        pthread_mutex_unlock(&tap->lock);
        if (!oldest) return filling;
        /* Slots in flight are the compositor's until freed: the tap takes only free ones. */
        GLenum status = glClientWaitSync(oldest->fence, 0, 0);
        if (status == GL_TIMEOUT_EXPIRED) return true;
        bool pushed_hw = false;
        if (status != GL_WAIT_FAILED) {
            if (oldest->is_hw) {
                if (remote->viewers > 0) {
                    pushed_hw = stream_push_hw_frame(remote->stream, oldest->hw_pool_id,
                                                     oldest_index, oldest->width, oldest->height,
                                                     oldest->time);
                }
            } else {
                glBindBuffer(GL_PIXEL_PACK_BUFFER, oldest->buffer);
                size_t size = stream_frame_size(oldest->format, oldest->width, oldest->height);
                const void *mapped =
                    glMapBufferRange(GL_PIXEL_PACK_BUFFER, 0, (GLsizeiptr)size, GL_MAP_READ_BIT);
                if (mapped && remote->viewers > 0) {
                    memcpy(frame_buffer(remote, size), mapped, size);
                    stream_push_frame(remote->stream, &remote->pixels, oldest->format,
                                      oldest->width, oldest->height, oldest->time);
                }
                if (mapped) glUnmapBuffer(GL_PIXEL_PACK_BUFFER);
                glBindBuffer(GL_PIXEL_PACK_BUFFER, 0);
            }
        }
        glDeleteSync(oldest->fence);
        pthread_mutex_lock(&tap->lock);
        oldest->fence = NULL;
        if (pushed_hw) {
            oldest->state = SLOT_ENCODING;
        } else {
            if (oldest->is_hw && status != GL_WAIT_FAILED && remote->viewers > 0 &&
                tap->hw_active_pool_id == oldest->hw_pool_id) {
                tap->hw_active_pool_id = 0;
            }
            oldest->state = SLOT_FREE;
            oldest->is_hw = false;
            oldest->hw_pool_id = 0;
        }
        pthread_mutex_unlock(&tap->lock);
    }
}

/* The fallback: read the output back from the display list, which draws it again. */
static bool read_back(struct remote *remote) {
    struct server *server = remote->server;
    struct capture_source source = {.output = remote->output};
    uint8_t *pixels =
        frame_buffer(remote, stream_frame_size(STREAM_RGBA, remote->width, remote->height));
    if (!server_gl_current(server) ||
        !capture_read(server, &source, (struct box){0}, remote->width, remote->height, pixels,
                      &remote->targets))
        return false;
    stream_push_frame(remote->stream, &remote->pixels, STREAM_RGBA, remote->width, remote->height,
                      now_seconds());
    return true;
}

static int tick(void *data) {
    struct remote *remote = data;
    double time = now_seconds();
    if (remote->viewers > 0 && remote->output && !tapping(remote) && remote->dirty &&
        remote->submitted_at + remote->interval <= time) {
        measure(remote);
        if (!read_back(remote))
            wlr_log(WLR_ERROR, "remote: cannot read output %s back", output_name(remote->output));
        remote->dirty = false;
        remote->submitted_at = time;
    }
    /* A change the tap skipped, coming too soon after the last, is drawn again once due. */
    if (remote->viewers > 0 && tapping(remote)) {
        pthread_mutex_lock(&remote->tap.lock);
        bool missed = remote->tap.missed && time - remote->tap.last >= remote->tap.interval;
        if (missed) remote->tap.missed = false;
        pthread_mutex_unlock(&remote->tap.lock);
        if (missed) redraw(remote);
    }
    schedule(remote);
    return 0;
}

static void schedule(struct remote *remote) {
    int delay = 0;
    if (remote->viewers > 0 && remote->output) {
        if (tapping(remote)) {
            pthread_mutex_lock(&remote->tap.lock);
            bool missed = remote->tap.missed;
            double due = remote->tap.last + remote->tap.interval;
            pthread_mutex_unlock(&remote->tap.lock);
            if (missed) delay = MAX(1, (int)ceil(1000 * (due - now_seconds())));
        } else if (remote->dirty) {
            delay = MAX(1, (int)ceil(1000 * (remote->submitted_at + remote->interval -
                                              now_seconds())));
        }
    }
    wl_event_source_timer_update(remote->timer, delay);
}

static int collect_tick(void *data) {
    struct remote *remote = data;
    if (collect(remote)) wl_event_source_timer_update(remote->collector, COLLECT_MS);
    schedule(remote);
    return 0;
}

void remote_output_presented(struct server *server, struct output *output,
                             const pixman_region32_t *damage) {
    struct remote *remote = server->remote;
    if (!remote || output != remote->output || remote->viewers == 0) return;
    /* What the tap took of this frame is on its way back. */
    if (tapping(remote)) {
        if (collect(remote)) wl_event_source_timer_update(remote->collector, COLLECT_MS);
        schedule(remote);
        return;
    }
    if (remote->dirty || !pixman_region32_not_empty((pixman_region32_t *)damage)) return;
    remote->dirty = true;
    schedule(remote);
}

void remote_output_added(struct server *server) {
    if (server->remote) retarget(server->remote);
}

void remote_output_removed(struct server *server, struct output *output) {
    struct remote *remote = server->remote;
    if (!remote) return;
    if (remote->tapped == output) {
        display_set_tap(output, NULL, NULL);
        remote->tapped = NULL;
    }
    if (remote->output != output) {
        publish_outputs(remote);
        return;
    }
    release_targets(remote);
    /* Another output, if any is left once this one is gone. */
    struct output *next, *other = NULL;
    wl_list_for_each(next, &server->outputs, link) {
        if (next != output && !other) other = next;
    }
    remote->output = other;
    wlr_cursor_map_input_to_output(server->cursor, &remote->pointer.base,
                                   other ? other->wlr_output : NULL);
    wlr_cursor_map_input_to_output(server->cursor, &remote->touch.base,
                                   other ? other->wlr_output : NULL);
    remote->dirty = true;
    update_tap(remote);
    publish_outputs(remote);
    redraw(remote);
    schedule(remote);
}

void remote_output_changed(struct server *server, struct output *output) {
    struct remote *remote = server->remote;
    if (!remote) return;
    publish_outputs(remote);
    if (output != remote->output) return;
    release_targets(remote);
    remote->dirty = true;
    update_tap(remote);
    redraw(remote);
    schedule(remote);
}

void remote_cursor(struct server *server, const char *name) {
    struct remote *remote = server->remote;
    if (!remote || !strcmp(remote->cursor, name)) return;
    snprintf(remote->cursor, sizeof remote->cursor, "%s", name);
    stream_set_cursor(remote->stream, name);
}

void remote_input_kind(struct server *server, const char *kind) {
    struct remote *remote = server->remote;
    if (!remote || !kind || !strcmp(remote->input_kind, kind)) return;
    snprintf(remote->input_kind, sizeof remote->input_kind, "%s", kind);
    stream_set_input_kind(remote->stream, kind);
}

void remote_touch_feedback(struct server *server, const char *kind) {
    struct remote *remote = server->remote;
    if (remote && remote->viewers > 0) stream_set_touch_feedback(remote->stream, kind);
}

void remote_clipboard(struct server *server, const char *text, size_t length) {
    struct remote *remote = server->remote;
    /* Locked, what clients copy stays here: the viewer may be anyone at the lock. */
    if (server->seat_state.locked) return;
    if (remote && remote->viewers > 0) stream_set_clipboard(remote->stream, text, length);
}

/* Whether VALUE can name the viewer page: a line of text that fits. */
static bool names_page(const struct json_value *value) {
    if (value->type != JSON_STRING || !value->string.length ||
        value->string.length >= STREAM_NAME_BYTES)
        return false;
    for (size_t i = 0; i < value->string.length; i++) {
        unsigned char c = (unsigned char)value->string.chars[i];
        if (c < 0x20 || c == 0x7f) return false;
    }
    return true;
}

/* The file at PATH as the viewer page's ICON, if it is a square PNG of a size icons have. */
static bool read_icon(const char *path, struct stream_icon *icon) {
    int fd = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK);
    struct stat info;
    if (fd < 0 || fstat(fd, &info) < 0 || !S_ISREG(info.st_mode) || info.st_size < 24 ||
        info.st_size > ICON_FILE_LIMIT) {
        if (fd >= 0) close(fd);
        return false;
    }
    size_t length = (size_t)info.st_size, done = 0;
    uint8_t *data = xmalloc(length);
    while (done < length) {
        ssize_t count = read(fd, data + done, length - done);
        if (count <= 0 && !(count < 0 && errno == EINTR)) break;
        if (count > 0) done += (size_t)count;
    }
    close(fd);
    /* A PNG starts with its signature, then the header chunk: width and height, big-endian. */
    static const uint8_t start[] = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n',
                                    0,    0,   0,   13,  'I',  'H',  'D',  'R'};
    uint32_t side[2] = {0, 0};
    for (int i = 0; i < 8; i++) side[i / 4] = side[i / 4] << 8 | data[16 + i];
    if (done < length || memcmp(data, start, sizeof start) || side[0] != side[1] ||
        side[0] < ICON_SIDE_MIN || side[0] > ICON_SIDE_MAX) {
        free(data);
        return false;
    }
    *icon = (struct stream_icon){.data = data, .length = length, .size = (int)side[0]};
    return true;
}

bool remote_identity(struct server *server, const struct json_value *message,
                     struct protocol_error *error) {
    struct remote *remote = server->remote;
    const struct json_value *name = message ? json_given(message, "name") : NULL;
    if (!name) {
        if (remote) stream_set_identity(remote->stream, NULL, NULL, NULL, 0);
        return true;
    }
    const struct json_value *brief = json_given(message, "short-name"),
                            *paths = json_given(message, "icons");
    if (!names_page(name) || (brief && !names_page(brief)))
        return protocol_fail(error, "remote-identity names are 1 to %d bytes on one line.",
                             STREAM_NAME_BYTES - 1);
    if (paths && (paths->type != JSON_ARRAY || paths->array.count > 2))
        return protocol_fail(error, "remote-identity takes at most two icons.");
    struct stream_icon icons[2] = {0};
    int count = 0;
    for (size_t i = 0; paths && i < paths->array.count; i++) {
        const struct json_value *path = &paths->array.items[i];
        if (path->type == JSON_STRING && read_icon(path->string.chars, &icons[count])) {
            count++;
            continue;
        }
        if (count) free(icons[0].data);
        return protocol_fail(error,
                             "A remote-identity icon is a square PNG file, %d to %d pixels a "
                             "side and at most %d KiB.",
                             ICON_SIDE_MIN, ICON_SIDE_MAX, ICON_FILE_LIMIT >> 10);
    }
    if (count == 2 && icons[0].size > icons[1].size) {
        struct stream_icon larger = icons[0];
        icons[0] = icons[1];
        icons[1] = larger;
    }
    if (remote) {
        stream_set_identity(remote->stream, name->string.chars,
                            (brief ? brief : name)->string.chars, icons, count);
    } else {
        while (count) free(icons[--count].data);
    }
    return true;
}

static void write_peers_array(const struct remote *remote, struct json_writer *w) {
    double ow = remote && remote->output ? remote->output->width : 1920.0;
    double oh = remote && remote->output ? remote->output->height : 1080.0;
    json_array_begin(w);
    if (remote) {
        for (int i = 0; i < remote->peer_count; i++) {
            const struct stream_peer *p = &remote->peers[i];
            json_object_begin(w);
            json_key(w, "id");
            json_int(w, (int64_t)p->id);
            json_key(w, "name");
            json_string(w, p->name);
            json_key(w, "color");
            json_string(w, p->color);
            json_key(w, "x");
            json_number(w, p->x * ow);
            json_key(w, "y");
            json_number(w, p->y * oh);
            json_key(w, "normX");
            json_number(w, p->x);
            json_key(w, "normY");
            json_number(w, p->y);
            json_key(w, "hasCursor");
            json_bool(w, p->has_cursor);
            json_key(w, "pressing");
            json_bool(w, p->pressing);
            json_key(w, "isController");
            json_bool(w, p->is_controller);
            json_key(w, "posture");
            json_string(w, p->posture[0] ? p->posture : "desktop");
            json_key(w, "touchMode");
            json_string(w, p->touch_mode[0] ? p->touch_mode : "direct");
            json_key(w, "compact");
            json_bool(w, p->compact);
            json_key(w, "keyboardOpen");
            json_bool(w, p->keyboard_open);
            json_key(w, "keyboardHeight");
            json_int(w, p->keyboard_height);
            json_key(w, "foldSplitY");
            json_int(w, p->fold_split_y);
            json_object_end(w);
        }
    }
    json_array_end(w);
}

void remote_peers_describe(struct server *server, struct json_writer *writer) {
    write_peers_array(server ? server->remote : NULL, writer);
}

bool remote_has_viewers(struct server *server) {
    return server->remote && server->remote->viewers > 0;
}

/* Input. */

static void pointer_frame(struct remote *remote) {
    wl_signal_emit_mutable(&remote->pointer.events.frame, &remote->pointer);
}

static void button(struct remote *remote, uint32_t code, bool pressed) {
    uint32_t index = code - BUTTON_BASE;
    if (index >= BUTTON_COUNT || remote->buttons[index] == pressed) return;
    remote->buttons[index] = pressed;
    struct wlr_pointer_button_event event = {
        .pointer = &remote->pointer,
        .time_msec = time_msec(),
        .button = code,
        .state = pressed ? WL_POINTER_BUTTON_STATE_PRESSED : WL_POINTER_BUTTON_STATE_RELEASED,
    };
    wlr_pointer_notify_button(&remote->pointer, &event);
    pointer_frame(remote);
}

static void key(struct remote *remote, uint32_t code, bool pressed) {
    if (code >= KEY_COUNT || remote->keys[code] == pressed) return;
    remote->keys[code] = pressed;
    struct wlr_keyboard_key_event event = {
        .time_msec = time_msec(),
        .keycode = code,
        .update_state = true,
        .state = pressed ? WL_KEYBOARD_KEY_STATE_PRESSED : WL_KEYBOARD_KEY_STATE_RELEASED,
    };
    wlr_keyboard_notify_key(&remote->keyboard, &event);
}

static void scroll_axis(struct remote *remote, enum wl_pointer_axis orientation, double amount,
                        bool discrete, uint32_t ts) {
    if (amount == 0) return;
    if (!discrete) {
        if (orientation == WL_POINTER_AXIS_VERTICAL_SCROLL) remote->scrolling_v = true;
        else remote->scrolling_h = true;
    }
    struct wlr_pointer_axis_event event = {
        .pointer = &remote->pointer,
        .time_msec = ts,
        .source = discrete ? WL_POINTER_AXIS_SOURCE_WHEEL : WL_POINTER_AXIS_SOURCE_FINGER,
        .orientation = orientation,
        .relative_direction = WL_POINTER_AXIS_RELATIVE_DIRECTION_IDENTICAL,
        .delta = discrete ? amount * NOTCH : amount,
        /* In 120ths of a notch. */
        .delta_discrete = discrete ? (int32_t)lround(amount * 120) : 0,
    };
    wl_signal_emit_mutable(&remote->pointer.events.axis, &event);
}

static void scroll_axis_stop(struct remote *remote, enum wl_pointer_axis orientation,
                             uint32_t ts) {
    struct wlr_pointer_axis_event event = {
        .pointer = &remote->pointer,
        .time_msec = ts,
        .source = WL_POINTER_AXIS_SOURCE_FINGER,
        .orientation = orientation,
        .relative_direction = WL_POINTER_AXIS_RELATIVE_DIRECTION_IDENTICAL,
        .delta = 0,
        .delta_discrete = 0,
    };
    wl_signal_emit_mutable(&remote->pointer.events.axis, &event);
}

static void finish_scroll(struct remote *remote, uint32_t ts) {
    remote->scroll_time_msec = 0;
    if (!remote->scrolling_v && !remote->scrolling_h) return;
    if (remote->scrolling_v) {
        remote->scrolling_v = false;
        scroll_axis_stop(remote, WL_POINTER_AXIS_VERTICAL_SCROLL, ts);
    }
    if (remote->scrolling_h) {
        remote->scrolling_h = false;
        scroll_axis_stop(remote, WL_POINTER_AXIS_HORIZONTAL_SCROLL, ts);
    }
    pointer_frame(remote);
}

static void touch_frame(struct remote *remote) {
    wl_signal_emit_mutable(&remote->touch.events.frame, &remote->touch);
}

static bool any_touch_active(const struct remote *remote) {
    for (int i = 0; i < TOUCH_COUNT; i++) {
        if (remote->touches[i]) return true;
    }
    return false;
}

static void touch_event(struct remote *remote, const struct stream_event *event) {
    if (!remote->output || event->touch_id < 0 || event->touch_id >= TOUCH_COUNT) return;
    int32_t id = event->touch_id;
    uint32_t ts = step_event_time(&remote->touch_time_msec, event->dt_ms);
    if (event->phase == STREAM_BEGIN) {
        if (remote->touches[id]) {
            struct wlr_touch_cancel_event cancel = {&remote->touch, ts, id};
            wl_signal_emit_mutable(&remote->touch.events.cancel, &cancel);
            touch_frame(remote);
        }
        remote->touches[id] = true;
        struct wlr_touch_down_event down = {&remote->touch, ts, id, event->x, event->y};
        wl_signal_emit_mutable(&remote->touch.events.down, &down);
        touch_frame(remote);
    } else if (event->phase == STREAM_UPDATE) {
        if (!remote->touches[id]) return;
        struct wlr_touch_motion_event motion = {&remote->touch, ts, id, event->x, event->y};
        wl_signal_emit_mutable(&remote->touch.events.motion, &motion);
        touch_frame(remote);
    } else if (event->phase == STREAM_END) {
        if (!remote->touches[id]) return;
        remote->touches[id] = false;
        struct wlr_touch_up_event up = {&remote->touch, ts, id};
        wl_signal_emit_mutable(&remote->touch.events.up, &up);
        touch_frame(remote);
        if (!any_touch_active(remote)) remote->touch_time_msec = 0;
    } else if (event->phase == STREAM_CANCEL) {
        if (!remote->touches[id]) return;
        remote->touches[id] = false;
        struct wlr_touch_cancel_event cancel = {&remote->touch, ts, id};
        wl_signal_emit_mutable(&remote->touch.events.cancel, &cancel);
        touch_frame(remote);
        if (!any_touch_active(remote)) remote->touch_time_msec = 0;
    }
}

/* A swipe or pinch from a viewer's touchpad or touchscreen, played as a touchpad's. */
static void gesture(struct remote *remote, const struct stream_event *event) {
    struct wlr_pointer *pointer = &remote->pointer;
    uint32_t time = time_msec();
    bool swipe = event->type == STREAM_EVENT_SWIPE;
    if (event->phase == STREAM_BEGIN) {
        /* A new gesture cancels one left open. */
        if (remote->gesturing) {
            struct stream_event cancel = {.type = remote->gesture, .phase = STREAM_CANCEL};
            gesture(remote, &cancel);
        }
        remote->gesturing = true;
        remote->gesture = event->type;
        if (swipe) {
            struct wlr_pointer_swipe_begin_event begin = {pointer, time, event->fingers};
            wl_signal_emit_mutable(&pointer->events.swipe_begin, &begin);
        } else {
            struct wlr_pointer_pinch_begin_event begin = {pointer, time, event->fingers};
            wl_signal_emit_mutable(&pointer->events.pinch_begin, &begin);
        }
        return;
    }
    if (!remote->gesturing || remote->gesture != event->type) return;
    if (event->phase == STREAM_UPDATE) {
        if (swipe) {
            struct wlr_pointer_swipe_update_event update = {pointer, time, event->fingers,
                                                            event->dx, event->dy};
            wl_signal_emit_mutable(&pointer->events.swipe_update, &update);
        } else {
            struct wlr_pointer_pinch_update_event update = {
                pointer, time, event->fingers, event->dx, event->dy, event->scale, event->rotation};
            wl_signal_emit_mutable(&pointer->events.pinch_update, &update);
        }
        return;
    }
    remote->gesturing = false;
    bool cancelled = event->phase == STREAM_CANCEL;
    if (swipe) {
        struct wlr_pointer_swipe_end_event end = {pointer, time, cancelled};
        wl_signal_emit_mutable(&pointer->events.swipe_end, &end);
    } else {
        struct wlr_pointer_pinch_end_event end = {pointer, time, cancelled};
        wl_signal_emit_mutable(&pointer->events.pinch_end, &end);
    }
}

static void release_all(struct remote *remote) {
    uint32_t ts = time_msec();
    bool cancelled_touch = false;
    for (int32_t i = 0; i < TOUCH_COUNT; i++) {
        if (!remote->touches[i]) continue;
        remote->touches[i] = false;
        struct wlr_touch_cancel_event cancel = {&remote->touch, ts, i};
        wl_signal_emit_mutable(&remote->touch.events.cancel, &cancel);
        cancelled_touch = true;
    }
    if (cancelled_touch) touch_frame(remote);
    remote->touch_time_msec = 0;
    finish_scroll(remote, ts);
    if (remote->gesturing) {
        struct stream_event cancel = {.type = remote->gesture, .phase = STREAM_CANCEL};
        gesture(remote, &cancel);
    }
    for (uint32_t i = 0; i < BUTTON_COUNT; i++) button(remote, BUTTON_BASE + i, false);
    for (uint32_t i = 0; i < KEY_COUNT; i++) key(remote, i, false);
}

static bool lookup_keysym(struct xkb_keymap *keymap, xkb_keysym_t target, uint32_t *evdev_out,
                          bool *shift_out) {
    if (!keymap || target == XKB_KEY_NoSymbol) return false;
    xkb_keycode_t min_kc = xkb_keymap_min_keycode(keymap);
    xkb_keycode_t max_kc = xkb_keymap_max_keycode(keymap);
    for (xkb_level_index_t level = 0; level <= 1; level++) {
        for (xkb_keycode_t kc = min_kc; kc <= max_kc; kc++) {
            const xkb_keysym_t *syms = NULL;
            int n = xkb_keymap_key_get_syms_by_level(keymap, kc, 0, level, &syms);
            if (n == 1 && syms[0] == target && kc >= 8 && kc - 8 < KEY_COUNT) {
                *evdev_out = kc - 8;
                *shift_out = level == 1;
                return true;
            }
        }
    }
    return false;
}

static void press_mapped_key(struct remote *remote, uint32_t code, bool need_shift) {
    bool had_left = remote->keys[KEY_LEFTSHIFT];
    bool had_right = remote->keys[KEY_RIGHTSHIFT];
    bool had_any = had_left || had_right;
    if (need_shift && !had_any) key(remote, KEY_LEFTSHIFT, true);
    else if (!need_shift && had_any) {
        if (had_left) key(remote, KEY_LEFTSHIFT, false);
        if (had_right) key(remote, KEY_RIGHTSHIFT, false);
    }
    if (remote->keys[code]) key(remote, code, false);
    key(remote, code, true);
    key(remote, code, false);
    if (need_shift && !had_any) {
        key(remote, KEY_LEFTSHIFT, false);
    } else if (!need_shift && had_any) {
        if (had_left) key(remote, KEY_LEFTSHIFT, true);
        if (had_right) key(remote, KEY_RIGHTSHIFT, true);
    }
}

static size_t decode_utf8(const char *s, size_t remaining, uint32_t *cp) {
    const uint8_t *p = (const uint8_t *)s;
    if (p[0] < 0x80) {
        *cp = p[0];
        return 1;
    }
    if ((p[0] & 0xe0) == 0xc0 && remaining >= 2 && (p[1] & 0xc0) == 0x80) {
        *cp = ((uint32_t)(p[0] & 0x1f) << 6) | (p[1] & 0x3f);
        return 2;
    }
    if ((p[0] & 0xf0) == 0xe0 && remaining >= 3 && (p[1] & 0xc0) == 0x80 &&
        (p[2] & 0xc0) == 0x80) {
        *cp = ((uint32_t)(p[0] & 0x0f) << 12) | ((uint32_t)(p[1] & 0x3f) << 6) | (p[2] & 0x3f);
        return 3;
    }
    if ((p[0] & 0xf8) == 0xf0 && remaining >= 4 && (p[1] & 0xc0) == 0x80 &&
        (p[2] & 0xc0) == 0x80 && (p[3] & 0xc0) == 0x80) {
        *cp = ((uint32_t)(p[0] & 0x07) << 18) | ((uint32_t)(p[1] & 0x3f) << 12) |
              ((uint32_t)(p[2] & 0x3f) << 6) | (p[3] & 0x3f);
        return 4;
    }
    *cp = 0xfffd;
    return 1;
}

static void inject_text(struct remote *remote, const char *text, size_t length) {
    if (!text || !length) return;
    struct xkb_keymap *keymap = remote->keyboard.keymap;
    if (!remote->ascii_ready && keymap) {
        for (int c = 32; c < 127; c++) {
            uint32_t code = 0;
            bool shift = false;
            if (lookup_keysym(keymap, xkb_utf32_to_keysym((uint32_t)c), &code, &shift)) {
                remote->ascii_map[c].valid = true;
                remote->ascii_map[c].code = code;
                remote->ascii_map[c].shift = shift;
            }
        }
        remote->ascii_ready = true;
    }
    size_t i = 0;
    while (i < length) {
        uint32_t cp = 0;
        size_t adv = decode_utf8(text + i, length - i, &cp);
        if (cp == '\r' || cp == '\n') {
            if (cp == '\r' && i + 1 < length && text[i + 1] == '\n') adv++;
            press_mapped_key(remote, KEY_ENTER, false);
        } else if (cp == '\t') {
            press_mapped_key(remote, KEY_TAB, false);
        } else if (cp == '\b') {
            press_mapped_key(remote, KEY_BACKSPACE, false);
        } else if (cp >= 32 && cp < 127 && remote->ascii_map[cp].valid) {
            press_mapped_key(remote, remote->ascii_map[cp].code, remote->ascii_map[cp].shift);
        } else {
            uint32_t code = 0;
            bool shift = false;
            if (lookup_keysym(keymap, xkb_utf32_to_keysym(cp), &code, &shift))
                press_mapped_key(remote, code, shift);
            else
                input_inject_text(remote->server, text + i, adv);
        }
        i += adv;
    }
}

static void resize_output(struct remote *remote, int width, int height, double scale) {
    if (!remote->output || !wlr_output_is_headless(remote->output->wlr_output)) return;
    struct wlr_output *wlr_output = remote->output->wlr_output;
    double qscale = CLAMP(round(scale * 4.0) / 4.0, 1.0, 3.0);
    int logical_w = CLAMP(width, 320, 3840);
    int logical_h = CLAMP(height, 320, 2160);
    int phys_w = CLAMP((int)lround(logical_w * qscale), 320, 3840) & ~15;
    int phys_h = CLAMP((int)lround(logical_h * qscale), 320, 2160) & ~15;
    if (wlr_output->width == phys_w && wlr_output->height == phys_h &&
        fabsf(wlr_output->scale - (float)qscale) < 0.01f)
        return;
    struct wlr_output_state state;
    wlr_output_state_init(&state);
    int refresh = wlr_output->refresh > 0 ? wlr_output->refresh : 60000;
    wlr_output_state_set_custom_mode(&state, phys_w, phys_h, refresh);
    wlr_output_state_set_scale(&state, (float)qscale);
    bool ok = wlr_output_commit_state(wlr_output, &state);
    wlr_output_state_finish(&state);
    if (ok) {
        wlr_xcursor_manager_load(remote->server->xcursor_manager, (float)qscale);
        wlr_log(WLR_INFO, "remote: resized headless output %s to %dx%d (logical %dx%d @ %.2fx)",
                output_name(remote->output), phys_w, phys_h, logical_w, logical_h, qscale);
    }
}

static void play(struct remote *remote, const struct stream_event *event) {
    switch (event->type) {
    case STREAM_EVENT_VIEWERS: {
        bool joined = event->viewers > remote->viewers;
        remote->viewers = event->viewers;
        update_tap(remote);
        /* Someone new sees the output as it is now, still or not. */
        if (joined) {
            remote->dirty = true;
            remote->submitted_at = 0;
            redraw(remote);
        }
        if (remote->viewers == 0) release_targets(remote);
        break;
    }
    case STREAM_EVENT_MOTION: {
        if (!remote->output) break;
        struct wlr_pointer_motion_absolute_event motion = {
            .pointer = &remote->pointer,
            .time_msec = time_msec(),
            .x = event->x,
            .y = event->y,
        };
        wl_signal_emit_mutable(&remote->pointer.events.motion_absolute, &motion);
        pointer_frame(remote);
        break;
    }
    case STREAM_EVENT_BUTTON: button(remote, event->code, event->pressed); break;
    case STREAM_EVENT_SCROLL: {
        uint32_t ts = step_event_time(&remote->scroll_time_msec, event->dt_ms);
        if (!event->discrete && event->dx == 0 && event->dy == 0) {
            finish_scroll(remote, ts);
        } else {
            scroll_axis(remote, WL_POINTER_AXIS_VERTICAL_SCROLL, event->dy, event->discrete, ts);
            scroll_axis(remote, WL_POINTER_AXIS_HORIZONTAL_SCROLL, event->dx, event->discrete, ts);
            pointer_frame(remote);
        }
        break;
    }
    case STREAM_EVENT_TOUCH: touch_event(remote, event); break;
    case STREAM_EVENT_KEY: key(remote, event->code, event->pressed); break;
    case STREAM_EVENT_RELEASE: release_all(remote); break;
    case STREAM_EVENT_SWIPE:
    case STREAM_EVENT_PINCH: gesture(remote, event); break;
    case STREAM_EVENT_TEXT: inject_text(remote, event->text, event->text_length); break;
    case STREAM_EVENT_RESIZE: resize_output(remote, event->width, event->height, event->scale); break;
    case STREAM_EVENT_QUALITY:
        remote->max_width = event->max_width > 0 ? event->max_width : REMOTE_WIDTH;
        remote->max_height = event->max_height > 0 ? event->max_height : REMOTE_HEIGHT;
        remote->interval = 1.0 / CLAMP(event->fps > 0 ? event->fps : remote->base_fps, 1, 240);
        update_tap(remote);
        redraw(remote);
        break;
    case STREAM_EVENT_OUTPUT:
        snprintf(remote->wanted, sizeof remote->wanted, "%s", event->name);
        retarget(remote);
        publish_outputs(remote);
        break;
    case STREAM_EVENT_CLIPBOARD:
        /* Nor does a viewer at the lock put anything where a client would paste it. */
        if (!remote->server->seat_state.locked)
            clipboard_set_text(remote->server, event->text, event->text_length);
        break;
    case STREAM_EVENT_PEERS: {
        int count = CLAMP(event->peer_count, 0, STREAM_MAX_PEERS);
        if (count > 0 && event->peers)
            memcpy(remote->peers, event->peers, (size_t)count * sizeof *remote->peers);
        remote->peer_count = count;
        struct message msg;
        message_begin(&msg, "peers");
        json_key(&msg.writer, "peers");
        write_peers_array(remote, &msg.writer);
        message_send(remote->server, &msg, "peers");
        break;
    }
    }
}

static int handle_events(int fd, uint32_t mask, void *data) {
    struct remote *remote = data;
    struct stream_event event;
    while (stream_next_event(remote->stream, &event)) {
        play(remote, &event);
        stream_event_finish(&event);
    }
    schedule(remote);
    return 0;
}

static int env_int(const char *name, int fallback) {
    const char *value = getenv(name);
    return value && *value ? atoi(value) : fallback;
}

static void query_egl_drm_node(struct server *server, EGLDisplay *out_dpy, char *out_node,
                               size_t node_size) {
    *out_dpy = EGL_NO_DISPLAY;
    out_node[0] = '\0';
    struct wlr_egl *egl = wlr_gles2_renderer_get_egl(server->wlr_renderer);
    if (!egl) return;
    EGLDisplay dpy = wlr_egl_get_display(egl);
    *out_dpy = dpy;
    if (dpy == EGL_NO_DISPLAY) return;
    PFNEGLQUERYDISPLAYATTRIBEXTPROC query_attrib =
        (PFNEGLQUERYDISPLAYATTRIBEXTPROC)eglGetProcAddress("eglQueryDisplayAttribEXT");
    PFNEGLQUERYDEVICESTRINGEXTPROC query_dev_str =
        (PFNEGLQUERYDEVICESTRINGEXTPROC)eglGetProcAddress("eglQueryDeviceStringEXT");
    if (!query_attrib || !query_dev_str) return;
    EGLAttrib dev = 0;
    if (!query_attrib(dpy, EGL_DEVICE_EXT, &dev) || !dev) return;
    const char *node = query_dev_str((EGLDeviceEXT)dev, EGL_DRM_RENDER_NODE_FILE_EXT);
    if (node && *node) snprintf(out_node, node_size, "%s", node);
}

void remote_init(struct server *server, const char *listen, const char *token) {
    /* PORT, or ADDRESS:PORT; an IPv6 address goes in brackets. */
    char address[256] = "";
    const char *colon = strrchr(listen, ':');
    int port = atoi(colon ? colon + 1 : listen);
    if (colon) {
        const char *start = listen, *end = colon;
        if (*start == '[' && end > start && end[-1] == ']') {
            start++;
            end--;
        }
        snprintf(address, sizeof address, "%.*s",
                 (int)MIN((size_t)(end - start), sizeof address - 1), start);
    }
    if (port <= 0 || port > 65535) {
        wlr_log(WLR_ERROR, "remote: %s names no port; remote access is off", listen);
        return;
    }
    EGLDisplay egl_display = EGL_NO_DISPLAY;
    char drm_node[128] = "";
    query_egl_drm_node(server, &egl_display, drm_node, sizeof drm_node);
    if (drm_node[0]) wlr_log(WLR_INFO, "remote: EGL render node %s", drm_node);
    int fps = CLAMP(env_int("PROSCENIUM_REMOTE_FPS", 60), 1, 240);
    struct stream_options options = {
        .address = address,
        .port = port,
        .bitrate = env_int("PROSCENIUM_REMOTE_BITRATE", 0),
        .fps = fps,
        .token = token,
        .origins = getenv("PROSCENIUM_REMOTE_ORIGINS"),
        .cert_path = getenv("PROSCENIUM_REMOTE_CERT"),
        .key_path = getenv("PROSCENIUM_REMOTE_KEY"),
        .drm_node = drm_node[0] ? drm_node : NULL,
    };
    struct stream *stream = stream_create(&options);
    if (!stream) {
        wlr_log(WLR_ERROR, "remote access is unavailable");
        return;
    }
    struct remote *remote = xcalloc(1, sizeof *remote);
    remote->server = server;
    remote->stream = stream;
    remote->base_fps = fps;
    remote->max_width = REMOTE_WIDTH;
    remote->max_height = REMOTE_HEIGHT;
    remote->interval = 1.0 / fps;
    pthread_mutex_init(&remote->tap.lock, NULL);
    remote->tap.stream = stream;
    remote->tap.egl_display = egl_display;
    remote->tap.interval = remote->interval;
    remote->tap.next_due = 0.0;
    remote->tap.last = -INFINITY;
    for (int i = 0; i < SLOTS; i++) {
        remote->tap.hw_pending_slots[i].y.fd = -1;
        remote->tap.hw_pending_slots[i].uv.fd = -1;
    }
    const char *wanted = getenv("PROSCENIUM_REMOTE_OUTPUT");
    if (wanted) snprintf(remote->wanted, sizeof remote->wanted, "%s", wanted);
    remote->readable = wl_event_loop_add_fd(server->loop, stream_get_fd(stream), WL_EVENT_READABLE,
                                            handle_events, remote);
    remote->timer = wl_event_loop_add_timer(server->loop, tick, remote);
    remote->collector = wl_event_loop_add_timer(server->loop, collect_tick, remote);
    wlr_pointer_init(&remote->pointer, &pointer_impl, pointer_impl.name);
    wlr_keyboard_init(&remote->keyboard, &keyboard_impl, keyboard_impl.name);
    wlr_touch_init(&remote->touch, &touch_impl, touch_impl.name);
    server->remote = remote;
    input_add_device(server, &remote->pointer.base);
    input_add_device(server, &remote->keyboard.base);
    input_add_device(server, &remote->touch.base);
    retarget(remote);
    wlr_log(WLR_INFO, "remote: viewers on this machine open %s", stream_local_url(stream));
}

void remote_finish(struct server *server) {
    struct remote *remote = server->remote;
    if (!remote) return;
    if (remote->tapped) display_set_tap(remote->tapped, NULL, NULL);
    wl_event_source_remove(remote->readable);
    wl_event_source_remove(remote->timer);
    wl_event_source_remove(remote->collector);
    /* Their destroy signals detach them from the cursor and the seat. */
    wlr_touch_finish(&remote->touch);
    wlr_keyboard_finish(&remote->keyboard);
    wlr_pointer_finish(&remote->pointer);
    stream_destroy(remote->stream);
    release_targets(remote);
    if (server_gl_current(server)) server_render(server, tap_release, &remote->tap);
    pthread_mutex_lock(&remote->tap.lock);
    close_pending_hw_fds_locked(&remote->tap);
    pthread_mutex_unlock(&remote->tap.lock);
    pthread_mutex_destroy(&remote->tap.lock);
    free(remote->pixels);
    free(remote);
    server->remote = NULL;
}
