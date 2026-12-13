/*
 * Outputs: the row they form, frame scheduling and pacing, and work areas.
 *
 * A frame is requested when the scene can present differently; requests made
 * while one renders latch one following frame. Once frames follow each other at
 * the display's rate, each starts as late as still meets the next vblank, so
 * input arriving meanwhile makes it into the frame.
 */
#define _GNU_SOURCE
#include <GLES2/gl2.h>
#include <GLES2/gl2ext.h>
#include <EGL/egl.h>
#include <drm/drm.h>
#include <errno.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/timerfd.h>
#include <unistd.h>
#include <wlr/backend.h>
#include <wlr/backend/drm.h>
#include <wlr/backend/headless.h>
#include <wlr/render/gles2.h>
#include <wlr/render/pass.h>
#include <wlr/render/swapchain.h>
#include <wlr/render/wlr_renderer.h>
#include <wlr/types/wlr_output.h>
#include <wlr/types/wlr_output_layout.h>
#include <wlr/types/wlr_output_management_v1.h>
#include <wlr/types/wlr_output_power_management_v1.h>
#include <wlr/types/wlr_xcursor_manager.h>
#include <wlr/util/addon.h>
#include <wlr/util/box.h>
#include <wlr/util/log.h>
#include <wlr/util/region.h>
#include <wlr/util/transform.h>

#include "stage/content.h"
#include "stage/display.h"
#include "compositor/input.h"
#include "render/render.h"
#include "render/renderthread.h"
#include "stage/link.h"
#include "compositor/server.h"
#include "stage/stage.h"
#include "web/webnode.h"

/* Nanoseconds kept beyond a frame's measured cost, for the GPU and wakeup latency. */
#define FRAME_MARGIN 2000000
/* Nanoseconds from a vblank within which a frame event follows that frame's flip. */
#define FLIP_WINDOW 2000000
/* Frames in a row following flips before frames start late. */
#define PACED_AFTER 3
/* Nanoseconds before its beat within which a frame starts at once, and after it within which
 * the beat still holds: a timer's wakeup latency, not a late frame. */
#define BEAT_EARLY 200000
#define BEAT_LATE 1000000
/* Beats with nothing drawn after which the next frame starts at once, and the beat anew. */
#define BEAT_IDLE 4
/* Nanoseconds past which a frame is logged: a visible hitch. */
#define SLOW_FRAME 50000000
/* Nanoseconds after a flip before a commit, unless PROSCENIUM_FLIP_SETTLE gives other
 * microseconds: msm sends the flip's event before the commit behind it is all done, and
 * refuses (EBUSY) a commit made in between. */
#define FLIP_SETTLE 1000000
/* A failed commit of a drawn frame is tried again this many times, the first this many
 * nanoseconds later and each after twice the wait before, within a refresh of the first;
 * while fewer than RECOMMITTING frames were dropped in a row: past that, waiting longer
 * between frames helps where a moment does not. */
#define RECOMMITS 3
#define RECOMMIT_DELAY 1000000
#define RECOMMITTING 3
/* Milliseconds at most between a dropped frame and the next. */
#define RETRY_LIMIT 250

/* GPU timing: timestamp queries around a frame measure what the GPU spent on it
 * without waiting; results arrive a frame or two later. */
struct gpu_timer {
    PFNGLGENQUERIESEXTPROC gen;
    PFNGLDELETEQUERIESEXTPROC delete_queries;
    PFNGLQUERYCOUNTEREXTPROC counter;
    PFNGLGETQUERYOBJECTIVEXTPROC available;
    PFNGLGETQUERYOBJECTUI64VEXTPROC result;
    GLuint open[2];
    bool has_open;
    GLuint pending[4][2];
    int pending_count;
    /* Query pairs to reuse: deleting and making them anew stalls some drivers. */
    GLuint free[6][2];
    int free_count;
};

static struct gpu_timer *gpu_timer_create(void) {
    const char *vendor = (const char *)glGetString(GL_VENDOR);
    if (vendor && strstr(vendor, "freedreno")) return NULL;
    const char *extensions = (const char *)glGetString(GL_EXTENSIONS);
    if (!extensions || !strstr(extensions, "GL_EXT_disjoint_timer_query")) return NULL;
    struct gpu_timer *timer = xcalloc(1, sizeof *timer);
    timer->gen = (PFNGLGENQUERIESEXTPROC)eglGetProcAddress("glGenQueriesEXT");
    timer->delete_queries = (PFNGLDELETEQUERIESEXTPROC)eglGetProcAddress("glDeleteQueriesEXT");
    timer->counter = (PFNGLQUERYCOUNTEREXTPROC)eglGetProcAddress("glQueryCounterEXT");
    timer->available = (PFNGLGETQUERYOBJECTIVEXTPROC)eglGetProcAddress("glGetQueryObjectivEXT");
    timer->result = (PFNGLGETQUERYOBJECTUI64VEXTPROC)eglGetProcAddress("glGetQueryObjectui64vEXT");
    if (!timer->gen || !timer->counter || !timer->available || !timer->result) {
        free(timer);
        return NULL;
    }
    return timer;
}

static void gpu_timer_destroy(struct gpu_timer *timer) {
    if (!timer) return;
    for (int i = 0; i < timer->pending_count; i++) timer->delete_queries(2, timer->pending[i]);
    for (int i = 0; i < timer->free_count; i++) timer->delete_queries(2, timer->free[i]);
    if (timer->has_open) timer->delete_queries(2, timer->open);
    free(timer);
}

static void nothing(void *data) {
    (void)data;
}

/* An output buffer the render thread draws into, imported there once: the import goes when
 * wlroots destroys the buffer, before its address can come back as another buffer. */
struct imported_buffer {
    struct server *server;
    struct wlr_buffer *buffer;
    struct wlr_addon addon;
};

static void forget_buffer(void *data) {
    struct imported_buffer *imported = data;
    render_forget_buffer(imported->server->renderer, imported->buffer);
}

static void buffer_forgotten(void *data) {
    free(data);
}

static void imported_buffer_destroy(struct wlr_addon *addon) {
    struct imported_buffer *imported = wl_container_of(addon, imported, addon);
    wlr_addon_finish(addon);
    /* Once the thread is gone, so is the renderer and every import it held. */
    if (!imported->server->render_thread) {
        free(imported);
        return;
    }
    render_thread_queue(imported->server->render_thread, forget_buffer, buffer_forgotten, imported);
}

static const struct wlr_addon_interface imported_buffer_impl = {
    .name = "proscenium-imported-buffer",
    .destroy = imported_buffer_destroy,
};

static void track_buffer(struct server *server, struct wlr_buffer *buffer) {
    if (wlr_addon_find(&buffer->addons, server, &imported_buffer_impl)) return;
    struct imported_buffer *imported = xcalloc(1, sizeof *imported);
    imported->server = server;
    imported->buffer = buffer;
    wlr_addon_init(&imported->addon, &buffer->addons, server, &imported_buffer_impl);
}

static void destroy_gpu_timer(void *timer) {
    gpu_timer_destroy(timer);
}

static void gpu_timer_recycle(struct gpu_timer *timer, const GLuint pair[2]) {
    if (timer->free_count < (int)ARRAY_LENGTH(timer->free))
        memcpy(timer->free[timer->free_count++], pair, sizeof timer->free[0]);
    else timer->delete_queries(2, pair);
}

static void gpu_timer_drop(struct gpu_timer *timer) {
    for (int i = 0; timer && i < timer->pending_count; i++)
        gpu_timer_recycle(timer, timer->pending[i]);
    if (timer) timer->pending_count = 0;
}

/* Fold finished GPU times into the output's estimate: the peak, decaying 1/16 a frame. */
static void gpu_timer_collect(struct output *output) {
    struct gpu_timer *timer = output->gpu_timer;
    /* Reading the flag clears it, and the GPU clock is shared: across a disjoint event
     * no output's spans mean anything. */
    GLint disjoint = 0;
    glGetIntegerv(GL_GPU_DISJOINT_EXT, &disjoint);
    if (disjoint) {
        /* Reading the flag cleared it for the other outputs' timers too, whose spans may
         * cross the event: the pacing estimate decays past one odd value. */
        gpu_timer_drop(timer);
        return;
    }
    int done = 0;
    for (; done < timer->pending_count; done++) {
        GLint ready = 0;
        timer->available(timer->pending[done][1], GL_QUERY_RESULT_AVAILABLE_EXT, &ready);
        if (!ready) break;
        GLuint64 start = 0, end = 0;
        timer->result(timer->pending[done][0], GL_QUERY_RESULT_EXT, &start);
        timer->result(timer->pending[done][1], GL_QUERY_RESULT_EXT, &end);
        if (end > start) output->gpu_cost = MAX((int64_t)(end - start), output->gpu_cost * 15 / 16);
        gpu_timer_recycle(timer, timer->pending[done]);
    }
    memmove(timer->pending, timer->pending + done,
            (timer->pending_count - done) * sizeof *timer->pending);
    timer->pending_count -= done;
}

static void gpu_timer_begin(struct output *output) {
    struct gpu_timer *timer = output->gpu_timer;
    if (!timer) return;
    gpu_timer_collect(output);
    /* Results arrive within a frame or two; a backlog means they stopped coming. */
    if (timer->pending_count >= 4) return;
    if (!timer->has_open) {
        if (timer->free_count)
            memcpy(timer->open, timer->free[--timer->free_count], sizeof timer->open);
        else timer->gen(2, timer->open);
    }
    timer->has_open = true;
    timer->counter(timer->open[0], GL_TIMESTAMP_EXT);
}

static void gpu_timer_end(struct output *output) {
    struct gpu_timer *timer = output->gpu_timer;
    if (!timer || !timer->has_open) return;
    timer->counter(timer->open[1], GL_TIMESTAMP_EXT);
    /* Submitted now, the query's result is ready to read without a flush later. */
    glFlush();
    memcpy(timer->pending[timer->pending_count++], timer->open, sizeof timer->open);
    timer->has_open = false;
}

/* Query objects belong to the context that made them: the timer lives where frames draw. */
void output_draw_begin(struct output *output) {
    if (!output->gpu_timer_checked) {
        output->gpu_timer = gpu_timer_create();
        output->gpu_timer_checked = true;
    }
    gpu_timer_begin(output);
}

void output_draw_end(struct output *output) {
    gpu_timer_end(output);
}

const char *output_name(struct output *output) {
    return output->wlr_output->name;
}

struct output *output_first(struct server *server) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        if (!output->manually_disabled) return output;
    }
    if (wl_list_empty(&server->outputs)) return NULL;
    return wl_container_of(server->outputs.next, (struct output *)NULL, link);
}

struct output *output_by_name(struct server *server, const char *name) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        if (!strcmp(output_name(output), name)) return output;
    }
    return NULL;
}

static struct output *nearest_output(struct server *server, double x, double y, bool enabled_only) {
    struct output *output, *nearest = NULL;
    double best = INFINITY;
    wl_list_for_each(output, &server->outputs, link) {
        if (enabled_only && output->manually_disabled) continue;
        double right = output->offset_x + output->width;
        double bottom = output->offset_y + output->height;
        if (x >= output->offset_x && x < right && y >= output->offset_y && y < bottom)
            return output;
        double cx = CLAMP(x, output->offset_x, right);
        double cy = CLAMP(y, output->offset_y, bottom);
        double dist2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (dist2 < best) {
            best = dist2;
            nearest = output;
        }
    }
    return nearest;
}

struct output *output_at(struct server *server, double x, double y) {
    struct output *found = nearest_output(server, x, y, true);
    return found ? found : nearest_output(server, x, y, false);
}

static struct output *output_from_wlr(struct server *server, struct wlr_output *wlr_output) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        if (output->wlr_output == wlr_output) return output;
    }
    return NULL;
}

static void output_mode_info(struct wlr_output *wlr_output, int *width, int *height,
                             int32_t *refresh) {
    struct wlr_output_mode *cur = wlr_output->current_mode;
    struct wlr_output_mode *pref = cur ? NULL : wlr_output_preferred_mode(wlr_output);
    int w = 0, h = 0;
    if (cur) {
        w = cur->width;
        h = cur->height;
    } else if (wlr_output->width > 0 && wlr_output->height > 0) {
        /* Custom modes leave current_mode NULL and store pixels directly on wlr_output. */
        w = wlr_output->width;
        h = wlr_output->height;
    } else if (pref) {
        w = pref->width;
        h = pref->height;
    }
    *width = MAX(w, 1);
    *height = MAX(h, 1);
    int32_t r = cur && cur->refresh > 0 ? cur->refresh
              : wlr_output->refresh > 0 ? wlr_output->refresh
              : pref && pref->refresh > 0 ? pref->refresh
              : 60000;
    *refresh = r;
}

static void refresh_size(struct output *output) {
    struct wlr_output *wlr_output = output->wlr_output;
    int width = 0, height = 0;
    if (wlr_output->enabled) {
        wlr_output_effective_resolution(wlr_output, &width, &height);
    } else {
        int pw = 0, ph = 0;
        int32_t unused_refresh = 0;
        output_mode_info(wlr_output, &pw, &ph, &unused_refresh);
        double scale = wlr_output->scale > 0 ? wlr_output->scale : 1.0;
        if (wlr_output->transform & WL_OUTPUT_TRANSFORM_90) {
            int tmp = pw;
            pw = ph;
            ph = tmp;
        }
        width = MAX(1, (int)lround(pw / scale));
        height = MAX(1, (int)lround(ph / scale));
    }
    output->width = width;
    output->height = height;
}

static void outputs_layout(struct server *server) {
    windows_sync_outputs(server, NULL);
    double next_x = 0;
    struct output *output;
    /* Place enabled outputs with explicit 2D coordinates; drop disabled ones from layout. */
    wl_list_for_each(output, &server->outputs, link) {
        refresh_size(output);
        if (output->manually_disabled) {
            wlr_output_layout_remove(server->output_layout, output->wlr_output);
            continue;
        }
        if (!output->custom_position) continue;
        wlr_output_layout_add(server->output_layout, output->wlr_output,
                              (int)lround(output->offset_x), (int)lround(output->offset_y));
        next_x = fmax(next_x, output->offset_x + output->width);
    }
    /* Append auto-placed enabled outputs horizontally to the right. */
    wl_list_for_each(output, &server->outputs, link) {
        if (output->manually_disabled || output->custom_position) continue;
        output->offset_x = next_x;
        output->offset_y = 0;
        wlr_output_layout_add(server->output_layout, output->wlr_output,
                              (int)lround(output->offset_x), 0);
        next_x += output->width;
    }
}

static const struct {
    enum wl_output_transform value;
    const char *name;
} transform_names[] = {
    {WL_OUTPUT_TRANSFORM_NORMAL, "normal"},
    {WL_OUTPUT_TRANSFORM_90, "90"},
    {WL_OUTPUT_TRANSFORM_180, "180"},
    {WL_OUTPUT_TRANSFORM_270, "270"},
    {WL_OUTPUT_TRANSFORM_FLIPPED, "flipped"},
    {WL_OUTPUT_TRANSFORM_FLIPPED_90, "flipped-90"},
    {WL_OUTPUT_TRANSFORM_FLIPPED_180, "flipped-180"},
    {WL_OUTPUT_TRANSFORM_FLIPPED_270, "flipped-270"},
};

static const char *transform_to_string(enum wl_output_transform transform) {
    for (size_t i = 0; i < ARRAY_LENGTH(transform_names); i++) {
        if (transform_names[i].value == transform) return transform_names[i].name;
    }
    return "normal";
}

static bool parse_transform(const char *name, enum wl_output_transform *out) {
    if (!name) return false;
    for (size_t i = 0; i < ARRAY_LENGTH(transform_names); i++) {
        if (!strcmp(transform_names[i].name, name)) {
            *out = transform_names[i].value;
            return true;
        }
    }
    return false;
}

/* The output-local area windows may use, after reservations. */
static struct box output_work_area(struct output *output) {
    double left = output->reserve_left, top = output->reserve_top;
    return (struct box){left, top, fmax(0, output->width - left - output->reserve_right),
                        fmax(0, output->height - top - output->reserve_bottom)};
}

static void write_output_mode(struct json_writer *w, int width, int height, int32_t refresh,
                              bool preferred) {
    json_object_begin(w);
    json_key(w, "width");
    json_int(w, width);
    json_key(w, "height");
    json_int(w, height);
    json_key(w, "refresh");
    json_int(w, refresh);
    json_key(w, "preferred");
    json_bool(w, preferred);
    json_object_end(w);
}

void output_describe(struct output *output, struct json_writer *w) {
    struct wlr_output *wlr_output = output->wlr_output;
    int mode_w = 0, mode_h = 0;
    int32_t mode_refresh = 0;
    output_mode_info(wlr_output, &mode_w, &mode_h, &mode_refresh);
    struct box area = output_work_area(output);
    json_object_begin(w);
    json_key(w, "name");
    json_string(w, output_name(output));
    json_key(w, "x");
    json_number(w, output->offset_x);
    json_key(w, "y");
    json_number(w, output->offset_y);
    json_key(w, "width");
    json_number(w, output->width);
    json_key(w, "height");
    json_number(w, output->height);
    json_key(w, "scale");
    json_number(w, wlr_output->scale);
    json_key(w, "power");
    json_bool(w, wlr_output->enabled);
    json_key(w, "enabled");
    json_bool(w, !output->manually_disabled);
    json_key(w, "refresh");
    json_int(w, mode_refresh);
    json_key(w, "transform");
    json_string(w, transform_to_string(wlr_output->transform));
    json_key(w, "make");
    json_string(w, wlr_output->make ? wlr_output->make : "");
    json_key(w, "model");
    json_string(w, wlr_output->model ? wlr_output->model : "");
    json_key(w, "serial");
    json_string(w, wlr_output->serial ? wlr_output->serial : "");
    json_key(w, "description");
    json_string(w, wlr_output->description ? wlr_output->description : output_name(output));
    json_key(w, "physical-width");
    json_int(w, wlr_output->phys_width);
    json_key(w, "physical-height");
    json_int(w, wlr_output->phys_height);
    json_key(w, "current-mode");
    json_object_begin(w);
    json_key(w, "width");
    json_int(w, mode_w);
    json_key(w, "height");
    json_int(w, mode_h);
    json_key(w, "refresh");
    json_int(w, mode_refresh);
    json_object_end(w);
    json_key(w, "modes");
    json_array_begin(w);
    if (wl_list_empty(&wlr_output->modes)) {
        write_output_mode(w, mode_w, mode_h, mode_refresh, true);
    } else {
        struct wlr_output_mode *mode;
        wl_list_for_each(mode, &wlr_output->modes, link) {
            write_output_mode(w, mode->width, mode->height, mode->refresh, mode->preferred);
        }
    }
    json_array_end(w);
    /* The logical area left after reservations such as a bar. */
    json_key(w, "work-area");
    json_object_begin(w);
    json_key(w, "x");
    json_number(w, area.x);
    json_key(w, "y");
    json_number(w, area.y);
    json_key(w, "width");
    json_number(w, area.width);
    json_key(w, "height");
    json_number(w, area.height);
    json_object_end(w);
    json_object_end(w);
}

static void outputs_report(struct server *server) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        struct message message;
        message_begin(&message, "output");
        json_key(&message.writer, "output");
        output_describe(output, &message.writer);
        message_send(server, &message, NULL);
    }
}

void outputs_update_reservations(struct server *server) {
    struct output *output;
    bool changed = false;
    wl_list_for_each(output, &server->outputs, link) {
        double left = 0, top = 0, right = 0, bottom = 0;
        VEC_FOR(&server->reserves, struct node *, slot) {
            struct node *node = *slot;
            const char *name = node_string(node, PROP_OUTPUT);
            if (name && strcmp(name, output_name(output))) continue;
            left = fmax(left, CLAMP(node_prop(node, PROP_LEFT)->number, 0.0, 4096.0));
            top = fmax(top, CLAMP(node_prop(node, PROP_TOP)->number, 0.0, 4096.0));
            right = fmax(right, CLAMP(node_prop(node, PROP_RIGHT)->number, 0.0, 4096.0));
            bottom = fmax(bottom, CLAMP(node_prop(node, PROP_BOTTOM)->number, 0.0, 4096.0));
        }
        if (left != output->reserve_left || top != output->reserve_top ||
            right != output->reserve_right || bottom != output->reserve_bottom) {
            output->reserve_left = left, output->reserve_top = top;
            output->reserve_right = right, output->reserve_bottom = bottom;
            changed = true;
        }
    }
    if (changed) {
        outputs_report(server);
        wl_list_for_each(output, &server->outputs, link) display_damage_whole(output);
        scene_changed(server);
    }
}

/*
 * Frames.
 *
 * A frame is requested (FRAME_REQUESTED; NEXT_FRAME when asked for while one builds), then
 * started: once the loop is idle, at a flip, by the pace timer, or on an output's own beat.
 * It is built on the main thread (BUILDING), queued in FRAMES and drawn where the renderer
 * draws (FINISHED once drawn), then committed, oldest first, each once the flip before it is
 * done and a moment after the flip (flip_settle).
 *
 * A commit that fails leaves its frame first in FRAMES, drawn as it is: the commit timer
 * commits it again after 1, 2, then 4 ms (RECOMMITS), as a commit refused while the kernel
 * finishes the last flip (EBUSY) goes through a moment later; not once RECOMMITTING frames
 * in a row were dropped, which a moment did not help. Past that, or a refresh after
 * the first try, the frame is dropped, its damage repainted whole by a new frame, which the
 * pace timer starts a refresh later, twice that after a second drop in a row, and so on up
 * to RETRY_LIMIT (RETRYING, FAILURES); the first commit that takes ends it.
 *
 * Nothing starts while a finished frame waits for its commit (can_start), so each way out
 * of a wait starts what is wanted: the flip after a commit, the commit timer, the pace timer
 * after a drop. The pace timer only ever starts frames (late, to meet a vblank; after a
 * drop; a refresh after a frame that showed nothing); the commit timer only commits.
 */

static void render_frame(struct output *output);

static void start_frame(struct output *output);

/* Whether the frame shown last still waits for its flip. An output that keeps its own beat
 * has no flip to wait for: its backend's frame event is only a coarse timer. Nor has one
 * powered off, whose flip may never come: frames drawn for it are dropped at once. */
static bool flip_pending(struct output *output) {
    return !output->timed && output->wlr_output->enabled && output->wlr_output->frame_pending;
}

/*
 * Opt-in frame starts, for latency (each off unless set; neither touches commits):
 *
 * PROSCENIUM_LATE_START=1: with a render thread, frames are started as they are without one,
 * one at a time once the flip before is done and, while they follow flips, as late as still
 * meets the next vblank by what starting to drawn took lately (draw_cost). A frame then shows
 * what came in up to just before its vblank, rather than what there was at the flip a refresh
 * before. Only while that fits a refresh: a frame that takes longer is pipelined as before,
 * so a heavy scene keeps its rate. A frame started late has no frame drawn ahead of it to
 * cover a job that holds the renderer longer than the slack before the next start: such a
 * job (the first slice of a large picture) waits until frames, pipelined for a few
 * refreshes, have one (outputs_room_for_long_job). Nodes new to the scene (a menu, a lock,
 * a window) are drawn for the first time, with what that costs the driver the first time
 * (programs' variants, targets): frames showing them are pipelined too
 * (outputs_scene_grew). A frame started late that misses its
 * vblank is counted, LATE_MISSES within LATE_MISS_WINDOW pausing late starts on that output
 * for LATE_PAUSE, twice as long each time it pauses again soon after, so that turning it on
 * can never leave frames worse off for long.
 *
 * PROSCENIUM_ONE_FRAME=1: with a render thread, a frame starts only once the one before it
 * is committed, never while it draws: what arrives meanwhile goes into the next frame built
 * rather than wait behind one built a moment before it.
 */
static int frame_setting(const char *name) {
    const char *value = getenv(name);
    return value && *value == '1';
}

static bool late_start_set(void) {
    static int on = -1;
    if (on < 0) {
        on = frame_setting("PROSCENIUM_LATE_START");
        if (on)
            wlr_log(WLR_INFO, "frames start late with a render thread (PROSCENIUM_LATE_START)");
    }
    return on;
}

static bool one_frame_set(void) {
    static int on = -1;
    if (on < 0) {
        on = frame_setting("PROSCENIUM_ONE_FRAME");
        if (on)
            wlr_log(WLR_INFO, "one frame at a time with a render thread (PROSCENIUM_ONE_FRAME)");
    }
    return on;
}

static int64_t refresh_nanoseconds(struct output *output);

/* Nanoseconds before its vblank a frame starts when it starts late. */
static int64_t frame_lead(struct output *output) {
    int64_t cost = output->server->render_thread ? output->draw_cost : output->frame_cost;
    return cost + output->gpu_cost + FRAME_MARGIN;
}

#define LATE_MISSES 3
#define LATE_MISS_WINDOW 2000000000LL
#define LATE_PAUSE 10000000000LL
#define LATE_PAUSE_MOST 80000000000LL
/* Paused again within this long of the last pause ending, a pause is twice as long. */
#define LATE_PAUSE_AGAIN 60000000000LL
/* Refreshes frames start pipelined for, to make room for a long job. */
#define LONG_JOB_REFRESHES 3

/* Whether OUTPUT's frames start late with a render thread: set, a frame fits a refresh, and
 * neither a long job nor missed vblanks keep them pipelined for now. */
static bool starts_late(struct output *output) {
    if (!output->server->render_thread || !late_start_set()) return false;
    int64_t now = now_nanoseconds();
    return now >= output->pipelined_until && now >= output->late_paused_until &&
           frame_lead(output) < refresh_nanoseconds(output);
}

bool output_starts_late(struct output *output) {
    return starts_late(output);
}

/* Whether frames on OUTPUT start as late as meets the next vblank, rather than at once. */
static bool paced(struct output *output) {
    return output->vblank && output->refresh > 0 && output->streak >= PACED_AFTER;
}

/* A frame started late on OUTPUT was committed BY nanoseconds after it could still make its
 * vblank: counted, and too many too close together pause late starts there. */
static void late_missed(struct output *output, int64_t by) {
    int64_t now = output->committed;
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: frame %s started late missed its vblank by %.1fms at=%.4f",
                output_name(output), by / 1e6, now / 1e9);
    output->late_misses[output->late_miss_next] = now;
    output->late_miss_next = (output->late_miss_next + 1) % LATE_MISSES;
    int64_t oldest = output->late_misses[output->late_miss_next];
    if (!oldest || now - oldest > LATE_MISS_WINDOW) return;
    bool again = output->late_paused_until && now - output->late_paused_until < LATE_PAUSE_AGAIN;
    output->late_pause = again ? MIN(output->late_pause * 2, LATE_PAUSE_MOST) : LATE_PAUSE;
    output->late_paused_until = now + output->late_pause;
    memset(output->late_misses, 0, sizeof output->late_misses);
    wlr_log(WLR_INFO,
            "output %s: %d frames started late missed their vblank within %.0f s; frames start "
            "pipelined for %.0f s (PROSCENIUM_LATE_START)",
            output_name(output), LATE_MISSES, LATE_MISS_WINDOW / 1e9, output->late_pause / 1e9);
}

/* Whether OUTPUT shows something that moves or will: a frame is wanted, built or drawn. */
static bool output_busy(struct output *output) {
    return output->wlr_output->enabled && !output->closing &&
           (output->frame_requested || output->next_frame || output->building ||
            output->frame_count || display_animating(output));
}

bool outputs_still(struct server *server) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) if (output_busy(output)) return false;
    return true;
}

/* Frames on OUTPUT start pipelined for the next few refreshes. */
static void pipeline_for_now(struct output *output, int64_t now) {
    output->pipelined_until =
        MAX(output->pipelined_until, now + LONG_JOB_REFRESHES * refresh_nanoseconds(output));
}

bool outputs_room_for_long_job(struct server *server) {
    if (!server->render_thread || !late_start_set()) return true;
    bool room = true;
    int64_t now = now_nanoseconds();
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        if (!output_busy(output)) continue;
        if (starts_late(output) || !output->ahead) room = false;
        pipeline_for_now(output, now);
    }
    return room;
}

void outputs_scene_grew(struct server *server) {
    if (!server->render_thread || !late_start_set()) return;
    int64_t now = now_nanoseconds();
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) pipeline_for_now(output, now);
}

/* Whether another frame may start building. Without a render thread, one at a time once
 * the flip before it is done; with one, also while the frame before it still draws, but
 * never while a finished one waits for its flip, which would only add latency. A failed
 * frame waits for its retry. Nor while one showing motion starting draws: when it is
 * presented sets when the motion starts (frame_late), which the next frame shows.
 * A viewport awaiting its tick also needs this draw to finish before its
 * producer can supply the next pose. */
static bool can_start(struct output *output) {
    if (output->retrying || output->closing) return false;
    if (!output->server->render_thread || starts_late(output))
        return !flip_pending(output) && !output->frame_count;
    if (one_frame_set()) return !output->frame_count;
    return !output->frame_count || (output->frame_count == 1 && !output->frames[0].finished &&
                                    display_frame_can_pipeline(output->frames[0].frame));
}

static void idle_frame(void *data) {
    struct output *output = data;
    output->idle_frame = NULL;
    if (output->frame_requested && output->wlr_output->enabled && can_start(output))
        start_frame(output);
}

/* Our own requests never go through wlr_output_schedule_frame, which would latch
 * wlroots' needs_frame until a commit and so hide cursor updates after a skipped frame. */
void output_request_frame(struct output *output) {
    if (!output->wlr_output->enabled || output->closing) return;
    output->awaiting_frame = true;
    if (output->building) {
        output->next_frame = true;
        return;
    }
    if (output->frame_requested) return;
    output->frame_requested = true;
    /* A flip, a frame drawn or a retry starts it later; otherwise it starts once the loop is
     * idle. */
    if (can_start(output) && !output->idle_frame)
        output->idle_frame = wl_event_loop_add_idle(output->server->loop, idle_frame, output);
}

void request_frames(struct server *server) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) output_request_frame(output);
}

/* Milliseconds before the frame must start to meet the next vblank; 0 starts it now. */
static int frame_delay(struct output *output) {
    int64_t time = now_nanoseconds();
    bool following = output->vblank && output->refresh > 0 && time - output->vblank <= FLIP_WINDOW;
    output->target_vblank = 0;
    output->streak = following ? output->streak + 1 : 0;
    /* With a render thread, frames start once the one before has its buffer: pacing a
     * start would only delay the frame after; unless they start late. */
    if (output->server->render_thread && !starts_late(output)) return 0;
    if (output->streak < PACED_AFTER) return 0;
    int64_t lead = frame_lead(output);
    /* Flip events report the vblank just presented a moment ahead of now. */
    int64_t next = output->vblank + output->refresh;
    /* Negative when the frame may miss NEXT; waiting for the one after would halve
     * the frame rate, so it starts at once. */
    int64_t delay = (next - lead - time) / 1000000;
    if (delay > 0) output->target_vblank = next;
    return delay > 0 ? (int)delay : 0;
}

/* Whatever armed it (a late start, a retry, a look a refresh on), a wanted frame starts; a
 * retry was the only thing holding starts back. Commits never wait for it. */
static int pace_timer_fired(void *data) {
    struct output *output = data;
    output->retrying = false;
    if (output->frame_requested && output->wlr_output->enabled && can_start(output)) {
        if (output->timed) start_frame(output);
        else render_frame(output);
    }
    return 0;
}

static void arm_pace_timer(struct output *output, int milliseconds) {
    if (!output->pace_timer)
        output->pace_timer =
            wl_event_loop_add_timer(output->server->loop, pace_timer_fired, output);
    wl_event_source_timer_update(output->pace_timer, MAX(1, milliseconds));
}

double output_refresh_seconds(struct output *output) {
    if (output->refresh > 0) return output->refresh / 1e9;
    if (output->wlr_output->refresh > 0) return 1000.0 / output->wlr_output->refresh;
    return 1.0 / 60;
}

/* Nanoseconds of one refresh. */
static int64_t refresh_nanoseconds(struct output *output) {
    if (output->refresh > 0) return output->refresh;
    if (output->wlr_output->refresh > 0) return 1000000000000LL / output->wlr_output->refresh;
    return 1000000000 / 60;
}

/* When a frame committed at AT (now_seconds' clock) is presented: at the first vblank after
 * it on a display that reports its vblanks, else at once. */
static double present_time(struct output *output, double at) {
    if (!output->vblank || output->refresh <= 0) return at;
    double vblank = output->vblank / 1e9, refresh = output->refresh / 1e9;
    return vblank + fmax(ceil((at - vblank) / refresh), 1) * refresh;
}

/* The moment a frame built now shows motion at: when it is presented. Now, unless frames
 * built before it have yet to show (drawing, or committed and waiting for their flip). Then
 * it shows a refresh after the newest of them, so it shows motion a refresh on: sampled now,
 * two frames built moments apart would show the same moment a refresh apart, and motion
 * would move every other refresh. It is never further ahead than a refresh for each of
 * them, so where flips come sooner than the refresh says, the moments it shows stay with
 * the clock. On a display that reports its vblanks, the first vblank it can make once built
 * as long as frames take. */
static double frame_time(struct output *output) {
    double now = now_seconds();
    double refresh = output_refresh_seconds(output);
    if (output->timed) {
        /* On its beat a frame shows the beat's own moment, whatever the wakeup's latency; one
         * the beat starts anew at shows now. */
        return output->on_beat ? output->beat / 1e9 : now;
    }
    int ahead = output->frame_count + (output->wlr_output->frame_pending ? 1 : 0);
    double at =
        ahead ? fmin(fmax(now, output->sampled_at + refresh), now + ahead * refresh) : now;
    if (!output->vblank || output->refresh <= 0) return at;
    double cost = fmin((output->frame_cost + output->gpu_cost) / 1e9, 2.0 * refresh);
    return present_time(output, fmax(at - refresh / 2, now + cost));
}

/* FRAME, which shows motion starting (display_frame_began) and was meant to show at TIME, is
 * presented at SHOWN, or (SHOWN 0) not at all. The motion starts as much later, or with the
 * next frame, so the first frame shown of it shows it a frame along, however long that
 * frame took or however late its commit went through. */
static void frame_late(struct output *output, struct display_frame *frame, double time,
                       double shown) {
    double began = display_frame_began(frame);
    if (!began) return;
    if (!shown) server_restart_starts(output->server, began);
    else if (shown - time > output_refresh_seconds(output) / 2)
        server_delay_starts(output->server, began, shown - time);
}

/* Milliseconds of one refresh, for retries that must not spin the loop. */
static int refresh_milliseconds(struct output *output) {
    int64_t refresh = output->refresh;
    if (refresh <= 0 && output->wlr_output->refresh > 0)
        refresh = 1000000000000LL / output->wlr_output->refresh;
    return refresh > 0 ? (int)(refresh / 1000000) : 16;
}

static int beat_fired(int fd, uint32_t mask, void *data) {
    struct output *output = data;
    uint64_t expirations;
    if (read(fd, &expirations, sizeof expirations) < 0) return 0;
    if (output->frame_requested && output->wlr_output->enabled && can_start(output))
        start_frame(output);
    return 0;
}

/* Wake at AT (now_nanoseconds' clock), to the nanosecond: the loop's own timers count
 * milliseconds, which would make the beat uneven. */
static bool arm_beat(struct output *output, int64_t at) {
    if (output->beat_fd < 0) {
        output->beat_fd = timerfd_create(CLOCK_MONOTONIC, TFD_CLOEXEC | TFD_NONBLOCK);
        if (output->beat_fd < 0) return false;
        output->beat_source = wl_event_loop_add_fd(output->server->loop, output->beat_fd,
                                                   WL_EVENT_READABLE, beat_fired, output);
    }
    struct itimerspec spec = {.it_value = {at / 1000000000, at % 1000000000}};
    return timerfd_settime(output->beat_fd, TFD_TIMER_ABSTIME, &spec, NULL) == 0;
}

/* Start the requested frame of an output that keeps its own beat. The beat is a display's
 * vblank in all but name: frames start on it, a refresh apart by the clock however long each
 * took, and one asked for between two beats takes the next, as it would wait for a flip. So a
 * client that times its frames by when the last was presented stays in step, where starting
 * its frame at once would push the beat back by the client's own latency every frame. Only
 * after a few beats with nothing to draw does a frame start at once, and the beat from it. */
static void start_on_beat(struct output *output) {
    int64_t now = now_nanoseconds();
    int64_t period = refresh_nanoseconds(output);
    int64_t since = now - output->beat;
    if (since < 0 || since >= BEAT_IDLE * period) {
        output->on_beat = false;
        output->beat = now;
    } else {
        /* The beat now, give or take a wakeup's latency; or the one to wait for. */
        int64_t steps = MAX((since + BEAT_LATE) / period, 1);
        int64_t due = output->beat + steps * period;
        if (now > due + BEAT_LATE) due += period;
        if (now < due - BEAT_EARLY && arm_beat(output, due)) return;
        output->on_beat = true;
        output->beat = due;
    }
    render_frame(output);
    output->on_beat = false;
}

/* The moment (now_nanoseconds' clock) by which the loop must be free again for OUTPUT's next
 * frame to show on time: a drawn frame waiting for the coming flip is committed at it, one
 * drawing without a flip to wait for is committed as soon as drawn; else the frame wanted
 * next must start, and be drawn, before the vblank it can make. Far ahead when no frame is
 * wanted. It only reads the frames' state, and changes nothing about when they go. */
int64_t output_free_until(struct output *output) {
    int64_t now = now_nanoseconds();
    if (!output->wlr_output->enabled || output->closing) return INT64_MAX;
    if (output->building) return now;
    int64_t refresh = refresh_nanoseconds(output);
    /* The coming flip (or beat): a whole number of refreshes after the last one seen. */
    int64_t last = output->timed ? output->beat : output->vblank ? output->vblank : output->flipped;
    int64_t flip = now + refresh;
    if (last > 0 && now >= last && now - last < 4 * refresh)
        flip = last + ((now - last) / refresh + 1) * refresh;
    if (output->frame_count) return flip_pending(output) ? flip : now;
    if (!output->frame_requested && !output->next_frame && !display_animating(output))
        return INT64_MAX;
    /* On its beat a frame starts at the beat itself. */
    if (output->timed) return flip;
    /* Started late: once the flip is done, as late as meets the vblank after it if paced. */
    if (starts_late(output)) {
        if (!paced(output)) return flip_pending(output) ? flip : now;
        return (flip_pending(output) ? flip + refresh : flip) - frame_lead(output);
    }
    int64_t cost = output->frame_cost + output->gpu_cost + FRAME_MARGIN;
    return (flip_pending(output) ? flip + refresh : flip) - cost;
}

/* Start the requested frame: at once, or as late as still meets the next vblank. */
static void start_frame(struct output *output) {
    if (output->timed) {
        start_on_beat(output);
        return;
    }
    int delay = frame_delay(output);
    if (delay == 0) render_frame(output);
    else arm_pace_timer(output, delay);
}

static void note_frame_cost(struct output *output, int64_t nanoseconds) {
    output->frame_cost = MAX(nanoseconds, MAX(output->frame_cost * 15 / 16, (int64_t)1000000));
}

/* Retry a frame that failed, backing off; its callbacks and motion are owed. Nothing else
 * starts a frame until the timer fires. */
static void retry_frame(struct output *output) {
    output->frame_requested = true;
    output->retrying = true;
    output->failures++;
    int delay = MIN(refresh_milliseconds(output) << MIN(output->failures - 1, 8), RETRY_LIMIT);
    /* A line a second at most, counting those left out. */
    static int64_t logged_at;
    static int unlogged;
    int64_t now = now_nanoseconds();
    if (output->failures >= RECOMMITTING && now - logged_at >= 1000000000) {
        wlr_log(WLR_ERROR,
                "output %s: %d frames failed in a row, the next in %d ms (%d more lines left "
                "out)",
                output_name(output), output->failures, delay, unlogged);
        logged_at = now;
        unlogged = 0;
    } else if (output->failures >= RECOMMITTING) {
        unlogged++;
    }
    arm_pace_timer(output, delay);
}

/* Room for another frame: a wanted one starts once the loop is idle. */
static void start_wanted(struct output *output) {
    if (output->frame_requested && output->wlr_output->enabled && can_start(output) &&
        !output->idle_frame && !output->building)
        output->idle_frame = wl_event_loop_add_idle(output->server->loop, idle_frame, output);
}

static void commit_ready(struct output *output);

static int commit_timer_fired(int fd, uint32_t mask, void *data) {
    struct output *output = data;
    uint64_t expirations;
    if (read(fd, &expirations, sizeof expirations) < 0) return 0;
    output->commit_due = false;
    commit_ready(output);
    start_wanted(output);
    return 0;
}

/* The settle as set, in nanoseconds: read once, at the start. */
static int64_t settle_setting(void) {
    static int64_t settle = -1;
    if (settle < 0) {
        const char *setting = getenv("PROSCENIUM_FLIP_SETTLE");
        settle = setting && *setting ? MAX(atoll(setting), 0LL) * 1000 : FLIP_SETTLE;
        if (setting && *setting)
            wlr_log(WLR_INFO, "commits wait %.3f ms after a flip", settle / 1e6);
    }
    return settle;
}

/* Nanoseconds after a flip before OUTPUT commits: only needed on msm/freedreno (or when
 * PROSCENIUM_FLIP_SETTLE is explicitly set), a quarter refresh at most. */
static int64_t flip_settle(struct output *output) {
    static int explicit_settle = -1;
    if (explicit_settle < 0) {
        const char *setting = getenv("PROSCENIUM_FLIP_SETTLE");
        explicit_settle = setting && *setting;
    }
    if (!output->is_msm && !explicit_settle) return 0;
    return MIN(settle_setting(), refresh_nanoseconds(output) / 4);
}

/* Commit what is ready at AT (now_nanoseconds' clock), to the nanosecond as the beat wakes;
 * false when no timer can. */
static bool arm_commit(struct output *output, int64_t at) {
    if (output->commit_fd < 0) {
        int fd = timerfd_create(CLOCK_MONOTONIC, TFD_CLOEXEC | TFD_NONBLOCK);
        if (fd < 0) return false;
        output->commit_source = wl_event_loop_add_fd(output->server->loop, fd, WL_EVENT_READABLE,
                                                     commit_timer_fired, output);
        if (!output->commit_source) {
            close(fd);
            return false;
        }
        output->commit_fd = fd;
    }
    struct itimerspec spec = {.it_value = {at / 1000000000, at % 1000000000}};
    if (timerfd_settime(output->commit_fd, TFD_TIMER_ABSTIME, &spec, NULL) != 0) return false;
    output->commit_due = true;
    return true;
}

/* PROSCENIUM_FAIL_COMMITS=N[,K], for testing: K commits in a row (1 unless given) of every N
 * are taken as refused (EBUSY), and not made. */
static bool fail_commit(void) {
    static int every = -1, burst = 1, left;
    static long count;
    if (every < 0) {
        const char *setting = getenv("PROSCENIUM_FAIL_COMMITS");
        every = setting ? MAX(atoi(setting), 0) : 0;
        const char *comma = setting ? strchr(setting, ',') : NULL;
        if (comma) burst = MAX(atoi(comma + 1), 1);
        if (every)
            wlr_log(WLR_INFO, "failing %d commit%s of every %d", burst, burst == 1 ? "" : "s",
                    every);
    }
    if (!every) return false;
    if (left > 0) {
        left--;
        return true;
    }
    if (++count % every) return false;
    left = burst - 1;
    return true;
}

/* What OUTPUT's cursor plane shows. A plane left empty while the cursor hides gets a commit
 * of its own in the kernel, which msm finishes only after it sent the flip's event. */
static const char *cursor_plane(struct wlr_output *wlr_output) {
    const struct wlr_output_cursor *cursor = wlr_output->hardware_cursor;
    if (!cursor) return "unused";
    return cursor->enabled && cursor->visible ? "shown" : "empty";
}

static bool is_msm_drm_output(struct wlr_output *wlr_output) {
    if (!wlr_output_is_drm(wlr_output)) return false;
    int drm_fd = wlr_backend_get_drm_fd(wlr_output->backend);
    if (drm_fd < 0) return false;
    char name[32] = {0};
    struct drm_version ver = {.name_len = sizeof(name) - 1, .name = name};
    if (ioctl(drm_fd, DRM_IOCTL_VERSION, &ver) != 0) return false;
    return strcmp(name, "msm") == 0;
}

static bool has_visible_software_cursor(struct wlr_output *wlr_output) {
    struct wlr_output_cursor *c;
    wl_list_for_each(c, &wlr_output->cursors, link) {
        if (c->enabled && c->visible && c != wlr_output->hardware_cursor && c->width &&
            c->height)
            return true;
    }
    return false;
}

static void add_software_cursor_damage(struct output *output, pixman_region32_t *damage) {
    struct wlr_output *wlr_output = output->wlr_output;
    int width, height;
    wlr_output_transformed_resolution(wlr_output, &width, &height);
    pixman_region32_t cursor_damage;
    pixman_region32_init(&cursor_damage);
    struct wlr_output_cursor *c;
    wl_list_for_each(c, &wlr_output->cursors, link) {
        if (!c->enabled || !c->visible || c == wlr_output->hardware_cursor || !c->width || !c->height)
            continue;
        struct wlr_box box = {
            .x = (int)floor(c->x) - c->hotspot_x,
            .y = (int)floor(c->y) - c->hotspot_y,
            .width = (int)c->width + 1,
            .height = (int)c->height + 1,
        };
        wlr_box_transform(&box, &box, wlr_output_transform_invert(wlr_output->transform), width,
                          height);
        pixman_region32_union_rect(&cursor_damage, &cursor_damage, box.x, box.y, box.width,
                                   box.height);
    }
    pixman_region32_intersect_rect(&cursor_damage, &cursor_damage, 0, 0, wlr_output->width,
                                   wlr_output->height);
    if (pixman_region32_not_empty(&cursor_damage)) {
        pixman_region32_union(damage, damage, &cursor_damage);
        display_add_damage(output, &cursor_damage);
    }
    pixman_region32_fini(&cursor_damage);
}

/* A failed commit, a line a second at most (counting those left out): what the journal needs
 * to tell a refused commit after a flip from anything else. */
static void log_failed_commit(struct output *output, int error, bool injected) {
    static int64_t logged_at;
    static int unlogged;
    int64_t now = now_nanoseconds();
    if (now - logged_at < 1000000000) {
        unlogged++;
        return;
    }
    logged_at = now;
    struct wlr_output *wlr_output = output->wlr_output;
    wlr_log(WLR_INFO,
            "output %s: commit failed (%s%s), try %d of the frame, %d frames dropped in a row, "
            "flip %s, %.2f ms after the last flip, cursor plane %s (%d more failed since "
            "the last line)",
            output_name(output), error ? strerror(error) : "no error given",
            injected ? ", injected" : "", output->recommits + 1, output->failures,
            wlr_output->frame_pending ? "pending" : "done",
            output->flipped ? (now - output->flipped) / 1e6 : -1.0, cursor_plane(wlr_output),
            unlogged);
    unlogged = 0;
}

/* Take the first of FRAMES off, done with. */
static void drop_frame(struct output *output) {
    struct output_frame *first = &output->frames[0];
    wlr_buffer_unlock(first->buffer);
    display_frame_free(first->frame);
    memmove(output->frames, output->frames + 1,
            (size_t)(--output->frame_count) * sizeof *output->frames);
    output->recommits = 0;
}

/* Show the first of FRAMES, drawn: software cursors over it, then the commit. False when the
 * frames after it must wait: it failed, and is committed again later or dropped for a new
 * frame. */
static bool commit_frame(struct output *output) {
    struct server *server = output->server;
    struct wlr_output *wlr_output = output->wlr_output;
    struct output_frame *pending = &output->frames[0];
    struct display_frame *frame = pending->frame;
    struct wlr_buffer *buffer = pending->buffer;
    if (!display_frame_drew(frame) || !wlr_output->enabled) {
        /* The buffer could not be drawn into, and what it holds is not this frame; or the
         * output was turned off since, and showing anything waits for it to come back. */
        bool enabled = wlr_output->enabled;
        if (enabled)
            wlr_log(WLR_ERROR, "output %s: cannot draw into its buffer", output_name(output));
        while (output->frame_count > 0) {
            struct output_frame *queued = &output->frames[0];
            frame_late(output, queued->frame, queued->time, 0);
            display_frame_done(queued->frame, false);
            drop_frame(output);
        }
        display_damage_whole(output);
        if (!enabled) return true;
        retry_frame(output);
        return false;
    }
    pixman_region32_t damage;
    pixman_region32_init(&damage);
    pixman_region32_copy(&damage, display_frame_damage(frame));
    int64_t now = now_nanoseconds();
    if (!pending->tried) {
        /* Once, whatever tries follow: a cursor drawn again where it moved meanwhile would
         * show twice. */
        pending->tried = now;
        if ((wlr_output->software_cursor_locks > 0 || !wlr_output->hardware_cursor) &&
            has_visible_software_cursor(wlr_output)) {
            /* Cursors without a plane are drawn over the frame, as wlroots tracks them.
             * Draw unclipped (NULL damage) so a cursor that moved or fell back while the frame
             * was in flight is never clipped out, and record its rect for DRM + next-frame repair. */
            struct wlr_render_pass *pass =
                wlr_renderer_begin_buffer_pass(server->wlr_renderer, buffer, NULL);
            if (pass) {
                wlr_output_add_software_cursors_to_render_pass(wlr_output, pass, NULL);
                wlr_render_pass_submit(pass);
                if (server_gl_current(server)) glFinish();
                add_software_cursor_damage(output, &damage);
            }
        }
        /* Presentation feedback goes with the next commit that takes, which is this frame's
         * unless it is dropped. */
        display_frame_feedback(frame);
    }
    struct wlr_output_state state;
    wlr_output_state_init(&state);
    wlr_output_state_set_buffer(&state, buffer);
    if (!output->is_msm) wlr_output_state_set_damage(&state, &damage);
    bool injected = fail_commit();
    errno = 0;
    bool committed = !injected && wlr_output_commit_state(wlr_output, &state);
    /* Only a hint: wlroots logs and rolls back after the failing call. */
    int error = committed ? 0 : injected ? EBUSY : errno;
    wlr_output_state_finish(&state);
    if (!committed) {
        log_failed_commit(output, error, injected);
        pixman_region32_fini(&damage);
        int64_t at = now + ((int64_t)RECOMMIT_DELAY << output->recommits);
        if (output->recommits < RECOMMITS && output->failures < RECOMMITTING &&
            at - pending->tried < refresh_nanoseconds(output) && arm_commit(output, at)) {
            output->recommits++;
            return false;
        }
        /* Given up on: drop this and any pipelined frames built atop it, then repaint whole. */
        while (output->frame_count > 0) {
            struct output_frame *queued = &output->frames[0];
            frame_late(output, queued->frame, queued->time, 0);
            display_frame_done(queued->frame, false);
            drop_frame(output);
        }
        display_damage_whole(output);
        retry_frame(output);
        return false;
    }
    output->committed = now_nanoseconds();
    if (pending->deadline && output->committed > pending->deadline)
        late_missed(output, output->committed - pending->deadline);
    bool late = pending->late;
    double shown = present_time(output, output->committed / 1e9);
    frame_late(output, frame, pending->time, shown);
    /* Shown later than meant, the next frame shows a refresh after it did. */
    if (output->frame_count == 1) output->sampled_at = fmax(output->sampled_at, shown);
    display_frame_done(frame, true);
    double build_ms, draw_ms;
    display_frame_times(frame, &build_ms, &draw_ms);
    wlr_log(WLR_DEBUG, "frame %s: build=%.3fms draw=%.3fms", output_name(output), build_ms,
            draw_ms);
    share_output_presented(server, output, &damage);
    remote_output_presented(server, output, &damage);
    pixman_region32_fini(&damage);
    int64_t started = pending->started, tried = pending->tried;
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: frame %s sampled=%.4f started=%.4f build=%.1fms draw=%.1fms "
                "committed=%.4f began=%.4f drawn=%.4f lead=%.1fms", output_name(output),
                pending->time, started / 1e9, build_ms, draw_ms, output->committed / 1e9,
                display_frame_began(frame), pending->drawn / 1e9, pending->lead / 1e6);
    drop_frame(output);
    /* Its cost up to its first try: tries after it wait on the display, not on drawing. */
    int64_t cost = server->render_thread ? (int64_t)(MAX(build_ms, draw_ms) * 1e6)
                                         : tried - started;
    /* PROSCENIUM_FRAME_LOG: every frame's cost, and how long after the last it started. */
    static int frame_log = -1;
    static int64_t last_started;
    if (frame_log < 0) frame_log = getenv("PROSCENIUM_FRAME_LOG") != NULL;
    if (frame_log)
        wlr_log(WLR_INFO, "frame: since=%.1f build=%.1f draw=%.1f total=%.1f",
                (started - last_started) / 1e6, build_ms, draw_ms,
                (output->committed - started) / 1e6);
    last_started = started;
    if (cost > SLOW_FRAME)
        wlr_log(WLR_INFO, "output %s: a frame took %.1f ms", output_name(output), cost / 1e6);
    note_frame_cost(output, cost);
    output->failures = 0;
    output->retrying = false;
    if (output->pace_timer) wl_event_source_timer_update(output->pace_timer, 0);
    /* A frame started late is committed as soon as drawn: only now is the loop free until
     * the next starts. */
    if (late) windows_frame_started(server);
    return true;
}

/* Commit the drawn frames whose turn it is: in order, each once the flip before it is done,
 * none just after a flip, and none while the commit timer is to commit. */
static void commit_ready(struct output *output) {
    if (output->commit_due) return;
    while (output->frame_count && output->frames[0].finished && !flip_pending(output) &&
           !output->closing) {
        int64_t settled = output->flipped + flip_settle(output);
        if (!output->timed && now_nanoseconds() < settled && arm_commit(output, settled)) return;
        if (commit_frame(output)) continue;
        /* One dropped leaves the next, if drawn, to the commit timer: no flip is coming. */
        if (output->commit_due || !output->frame_count || !output->frames[0].finished) return;
        if (arm_commit(output, now_nanoseconds() + RECOMMIT_DELAY)) return;
    }
}

static void frame_finished(struct display_frame *frame, void *data) {
    struct output *output = data;
    for (int i = 0; i < output->frame_count; i++) {
        if (output->frames[i].frame != frame) continue;
        output->frames[i].finished = true;
        output->frames[i].drawn = now_nanoseconds();
        int64_t took = output->frames[i].drawn - output->frames[i].started;
        output->draw_cost = MAX(took, MAX(output->draw_cost * 15 / 16, (int64_t)1000000));
    }
    commit_ready(output);
    start_wanted(output);
}

static void handle_frame(struct wl_listener *listener, void *data) {
    struct output *output = wl_container_of(listener, output, frame);
    /* The settle runs from the flip itself: its vblank, which a DRM output reports on the
     * same clock just before this event, unless that is not this flip's. */
    int64_t now = now_nanoseconds();
    bool flip = output->vblank && output->vblank <= now &&
                now - output->vblank < refresh_nanoseconds(output);
    output->flipped = flip ? output->vblank : now;
    commit_ready(output);
    if (output->frame_requested && can_start(output)) start_frame(output);
}

static void render_frame(struct output *output) {
    struct server *server = output->server;
    struct wlr_output *wlr_output = output->wlr_output;
    int64_t started = now_nanoseconds();
    bool late = starts_late(output);
    /* The vblank a frame started late is for: the one aimed at when paced, else the one
     * after the flip it started at. */
    int64_t deadline = output->target_vblank;
    if (late && !deadline && output->flipped &&
        started - output->flipped < refresh_nanoseconds(output) / 2)
        deadline = output->flipped + refresh_nanoseconds(output);
    if (!late) deadline = 0;
    output->frame_requested = false;
    output->building = true;
    struct wlr_output_state state;
    wlr_output_state_init(&state);
    struct wlr_buffer *buffer = NULL;
    bool ready =
        wlr_output_configure_primary_swapchain(wlr_output, &state, &wlr_output->swapchain) &&
        (buffer = wlr_swapchain_acquire(wlr_output->swapchain)) && server_gl_current(server);
    wlr_output_state_finish(&state);
    if (!ready) {
        wlr_log(WLR_ERROR, "output %s: no buffer to draw into", output_name(output));
        if (buffer) wlr_buffer_unlock(buffer);
        output->building = false;
        output->next_frame = false;
        retry_frame(output);
        return;
    }
    if (server->render_thread) track_buffer(server, buffer);
    double time = frame_time(output);
    struct display_frame *frame = display_build(output, buffer, time);
    output->building = false;
    bool again = output->next_frame;
    output->next_frame = false;
    if (!display_frame_shown(frame) && !wlr_output->needs_frame) {
        /* Nothing changed and nobody waits: the buffer, already up to date, stays unshown.
         * A cursor wlroots moved or changed is still committed, if nothing else is. */
        display_frame_free(frame);
        wlr_buffer_unlock(buffer);
        if (again) {
            /* Something may still change, e.g. motion on another output: look again a
             * refresh later rather than at once, which would keep the loop busy. */
            output->frame_requested = true;
            arm_pace_timer(output, refresh_milliseconds(output));
        } else {
            output->awaiting_frame = false;
        }
        return;
    }
    output->sampled_at = time;
    output->ahead = output->frame_count > 0 || flip_pending(output);
    output->frames[output->frame_count++] = (struct output_frame){
        frame, buffer, started, 0, false, time, .deadline = deadline, .late = late,
        .lead = late ? frame_lead(output) : 0};
    if (again) output_request_frame(output);
    display_draw(frame, frame_finished, output);
    if (!late) windows_frame_started(server);
    content_frame_started(server);
}

static void handle_present(struct wl_listener *listener, void *data) {
    struct output *output = wl_container_of(listener, output, present);
    struct wlr_output_event_present *event = data;
    if (!event->presented) return;
    int64_t when = (int64_t)event->when.tv_sec * 1000000000 + event->when.tv_nsec;
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: present %s at=%.4f vsync=%d", output_name(output), when / 1e9,
                !!(event->flags & WLR_OUTPUT_PRESENT_VSYNC));
    /* A frame that came out after the vblank it aimed for makes later frames start earlier. */
    if (output->target_vblank && when > output->target_vblank + event->refresh / 2) {
        output->frame_cost += FRAME_MARGIN;
        output->draw_cost += FRAME_MARGIN;
    }
    output->target_vblank = 0;
    output->vblank = (event->flags & WLR_OUTPUT_PRESENT_VSYNC) ? when : 0;
    output->refresh = event->refresh;
}

static void handle_needs_frame(struct wl_listener *listener, void *data) {
    struct output *output = wl_container_of(listener, output, needs_frame);
    output_request_frame(output);
}

static void handle_damage(struct wl_listener *listener, void *data) {
    struct output *output = wl_container_of(listener, output, damage);
    struct wlr_output_event_damage *event = data;
    /* wlroots damages transformed output pixels; frames are drawn in buffer pixels. */
    struct wlr_output *wlr_output = output->wlr_output;
    int width, height;
    wlr_output_transformed_resolution(wlr_output, &width, &height);
    pixman_region32_t damage;
    pixman_region32_init(&damage);
    wlr_region_transform(&damage, event->damage, wlr_output_transform_invert(wlr_output->transform),
                         width, height);
    display_add_damage(output, &damage);
    pixman_region32_fini(&damage);
    output_request_frame(output);
}

static void output_manager_sync(struct server *server) {
    if (!server->output_manager) return;
    struct wlr_output_configuration_v1 *config = wlr_output_configuration_v1_create();
    if (!config) return;
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        struct wlr_output_configuration_head_v1 *head =
            wlr_output_configuration_head_v1_create(config, output->wlr_output);
        if (!head) continue;
        head->state.enabled = !output->manually_disabled;
        head->state.x = (int)lround(output->offset_x);
        head->state.y = (int)lround(output->offset_y);
    }
    wlr_output_manager_v1_set_configuration(server->output_manager, config);
}

static void output_changed(struct output *output) {
    struct server *server = output->server;
    outputs_layout(server);
    camera_center_unplaced(output);
    if (!output->wlr_output->enabled) output->awaiting_frame = false;
    display_damage_whole(output);
    input_clamp_pointer(server);
    invalidate_displays(server);
    outputs_report(server);
    cameras_report(server);
    output_manager_sync(server);
    remote_output_changed(server, output);
    output_request_frame(output);
}

/*
 * Power.
 *
 * An output powered off is disabled, as DPMS turns a panel off, and keeps its mode: its size
 * and place in the row stay, so windows and the world lay out as before. It starts no frames
 * (output_request_frame, and every timer that starts one, look at enabled); frames on their
 * way are dropped at their commit, and nothing wanted is left latched, so no timer runs for
 * it. Powered on, the commit event repaints it whole. A commit that fails either way is tried
 * again, 50 ms later and twice that after each failure, a second at most, for as long as it
 * fails: a panel must never stay dark while input it would wake for is let through.
 */

static void apply_power(struct output *output);

static int power_timer_fired(void *data) {
    apply_power(data);
    return 0;
}

static void output_stop_frames(struct output *output) {
    struct itimerspec disarm = {0};
    output->frame_requested = output->next_frame = false;
    output->awaiting_frame = false;
    if (output->pace_timer) wl_event_source_timer_update(output->pace_timer, 0);
    if (output->idle_frame) {
        wl_event_source_remove(output->idle_frame);
        output->idle_frame = NULL;
    }
    if (output->beat_fd >= 0) timerfd_settime(output->beat_fd, 0, &disarm, NULL);
    if (output->commit_due) {
        output->commit_due = false;
        if (output->commit_fd >= 0) timerfd_settime(output->commit_fd, 0, &disarm, NULL);
    }
    commit_ready(output);
    web_output_removed(output->server, output);
}

static void apply_power(struct output *output) {
    struct wlr_output *wlr_output = output->wlr_output;
    if (output->manually_disabled) {
        output->power_failures = 0;
        return;
    }
    bool on = !output->power_off;
    if (wlr_output->enabled == on || output->closing) {
        output->power_failures = 0;
        return;
    }
    struct wlr_output_state state;
    wlr_output_state_init(&state);
    wlr_output_state_set_enabled(&state, on);
    bool committed = wlr_output_commit_state(wlr_output, &state);
    wlr_output_state_finish(&state);
    if (committed) {
        wlr_log(WLR_INFO, "output %s: powered %s", output_name(output), on ? "on" : "off");
        output->power_failures = 0;
        /* Off, nothing stays wanted, and frames drawn are dropped now rather than shown
         * stale at power on; on, the commit event asks for a whole new frame. */
        if (!on) output_stop_frames(output);
        return;
    }
    int delay = MIN(50 << MIN(output->power_failures, 5), 1000);
    if (output->power_failures++ % 10 == 0)
        wlr_log(WLR_ERROR, "output %s: powering %s failed (%d in a row), again in %d ms",
                output_name(output), on ? "on" : "off", output->power_failures, delay);
    if (!output->power_timer)
        output->power_timer =
            wl_event_loop_add_timer(output->server->loop, power_timer_fired, output);
    if (output->power_timer) wl_event_source_timer_update(output->power_timer, delay);
}

void outputs_set_power(struct server *server, struct output *output, bool on,
                       bool wake_on_input) {
    struct output *each;
    wl_list_for_each(each, &server->outputs, link) {
        if (output && each != output) continue;
        if (each->manually_disabled) continue;
        each->power_off = !on;
        each->wake_on_input = wake_on_input;
        apply_power(each);
    }
}

void outputs_wake(struct server *server) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        if (output->manually_disabled || !output->power_off || !output->wake_on_input) continue;
        output->power_off = false;
        apply_power(output);
    }
}

/*
 * The lock's cover.
 *
 * The lock is taken before the picture that covers it is committed, and that picture (no
 * client in it) is drawn over the windows as they were, so an output keeps drawing them
 * while it lies as it did when the director took the lock. One that comes meanwhile (a
 * monitor plugged in, the remote viewer's) or that changes its place, size or scale is
 * not known to be covered, and draws no client until the session unlocks: what the world
 * draws there shows, over nothing. Without a director holding the lock, none does.
 */

static void lock_place(struct output *output, double place[5]) {
    place[0] = output->offset_x;
    place[1] = output->offset_y;
    place[2] = output->width;
    place[3] = output->height;
    place[4] = output->wlr_output->scale;
}

void outputs_cover_lock(struct server *server) {
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        output->lock_covered = true;
        lock_place(output, output->lock_place);
    }
}

bool output_shows_clients(struct output *output) {
    struct seat_state *seat = &output->server->seat_state;
    if (!seat->locked) return true;
    if (!seat->lock_held || !output->lock_covered) return false;
    double place[5];
    lock_place(output, place);
    return !memcmp(place, output->lock_place, sizeof place);
}

struct parsed_output_cfg {
    struct output *output;
    bool has_enabled, enabled;
    bool has_x, has_y;
    double x, y;
    bool has_scale;
    double scale;
    bool has_transform;
    enum wl_output_transform transform;
    bool has_mode;
    int64_t mode_w, mode_h, mode_refresh;
};

static struct wlr_output_mode *match_output_mode(struct wlr_output *wlr_output, int width, int height,
                                                 int refresh) {
    struct wlr_output_mode *best = NULL, *mode;
    int best_diff = INT32_MAX;
    wl_list_for_each(mode, &wlr_output->modes, link) {
        if (mode->width != width || mode->height != height) continue;
        if (refresh <= 0) {
            if (!best || (mode->preferred && !best->preferred) ||
                (!best->preferred && mode->refresh > best->refresh))
                best = mode;
        } else {
            int diff = abs(mode->refresh - refresh);
            if (!best || diff < best_diff) {
                best = mode;
                best_diff = diff;
            }
        }
    }
    return best;
}

static bool parse_output_cfg_entry(struct server *server, const struct json_value *obj,
                                   bool single, struct parsed_output_cfg *out,
                                   struct protocol_error *error) {
    *out = (struct parsed_output_cfg){0};
    if (obj->type != JSON_OBJECT)
        return protocol_fail(error, "Each configure-output entry must be an object.");
    const struct json_value *name = json_get(obj, "output");
    if (!name || name->type != JSON_STRING)
        return protocol_fail(error, "configure-output requires an output name.");
    out->output = output_by_name(server, name->string.chars);
    if (!out->output) {
        if (single) return protocol_fail(error, "Unknown output %s.", name->string.chars);
        return true;
    }
    const struct json_value *enabled = json_given(obj, "enabled");
    if (enabled) {
        if (enabled->type != JSON_TRUE && enabled->type != JSON_FALSE)
            return protocol_fail(error, "configure-output enabled must be a boolean.");
        out->has_enabled = true;
        out->enabled = enabled->type == JSON_TRUE;
    }
    const struct json_value *vx = json_given(obj, "x");
    if (vx) {
        if (vx->type != JSON_NUMBER || !isfinite(vx->number) || fabs(vx->number) > 1e6)
            return protocol_fail(error, "configure-output x must be a finite number.");
        out->has_x = true;
        out->x = vx->number;
    }
    const struct json_value *vy = json_given(obj, "y");
    if (vy) {
        if (vy->type != JSON_NUMBER || !isfinite(vy->number) || fabs(vy->number) > 1e6)
            return protocol_fail(error, "configure-output y must be a finite number.");
        out->has_y = true;
        out->y = vy->number;
    }
    const struct json_value *scale = json_given(obj, "scale");
    if (scale) {
        if (scale->type != JSON_NUMBER || !isfinite(scale->number) || scale->number < 0.5 ||
            scale->number > 4.0)
            return protocol_fail(error, "configure-output scale must be between 0.5 and 4.0.");
        out->has_scale = true;
        out->scale = scale->number;
    }
    const struct json_value *transform = json_given(obj, "transform");
    if (transform) {
        if (transform->type != JSON_STRING ||
            !parse_transform(transform->string.chars, &out->transform))
            return protocol_fail(error, "configure-output transform is invalid.");
        out->has_transform = true;
    }
    const struct json_value *mode = json_given(obj, "mode");
    if (mode) {
        if (mode->type != JSON_OBJECT)
            return protocol_fail(error, "configure-output mode must be an object.");
        if (!json_integer(json_get(mode, "width"), 1, 16384, &out->mode_w) ||
            !json_integer(json_get(mode, "height"), 1, 16384, &out->mode_h))
            return protocol_fail(error, "configure-output mode requires integer width and height.");
        const struct json_value *refresh = json_given(mode, "refresh");
        if (refresh) {
            if (!json_integer(refresh, 0, 1000000, &out->mode_refresh))
                return protocol_fail(error, "configure-output mode refresh must be mHz.");
        }
        out->has_mode = true;
    }
    return true;
}

static void outputs_finish_configure(struct server *server, bool notify_remote) {
    outputs_layout(server);
    input_clamp_pointer(server);
    invalidate_displays(server);
    struct output *each;
    wl_list_for_each(each, &server->outputs, link) {
        if (!each->wlr_output->enabled) each->awaiting_frame = false;
        else camera_center_unplaced(each);
    }
    outputs_report(server);
    cameras_report(server);
    output_manager_sync(server);
    wl_list_for_each(each, &server->outputs, link) {
        if (notify_remote) remote_output_changed(server, each);
        if (!each->manually_disabled) {
            display_damage_whole(each);
            output_request_frame(each);
        }
    }
    scene_changed(server);
}

static void build_parsed_output_state(struct output *output, const struct parsed_output_cfg *cfg,
                                      struct wlr_output_state *state) {
    struct wlr_output *wlr_output = output->wlr_output;
    wlr_output_state_init(state);
    if (cfg->has_enabled) wlr_output_state_set_enabled(state, cfg->enabled);
    bool will_enable = cfg->has_enabled ? cfg->enabled : !output->manually_disabled;
    if (will_enable && cfg->has_mode) {
        struct wlr_output_mode *found =
            match_output_mode(wlr_output, (int)cfg->mode_w, (int)cfg->mode_h,
                              (int)cfg->mode_refresh);
        if (found) wlr_output_state_set_mode(state, found);
        else wlr_output_state_set_custom_mode(state, (int)cfg->mode_w, (int)cfg->mode_h,
                                              (int)cfg->mode_refresh);
    } else if (will_enable && !wlr_output->current_mode &&
               !wl_list_empty(&wlr_output->modes)) {
        struct wlr_output_mode *pref = wlr_output_preferred_mode(wlr_output);
        if (pref) wlr_output_state_set_mode(state, pref);
    }
    if (cfg->has_scale) wlr_output_state_set_scale(state, (float)cfg->scale);
    if (cfg->has_transform) wlr_output_state_set_transform(state, cfg->transform);
}

static bool apply_parsed_output_cfg(struct server *server, const struct parsed_output_cfg *cfg,
                                    struct protocol_error *error) {
    struct output *output = cfg->output;
    if (!output) return true;
    struct wlr_output *wlr_output = output->wlr_output;
    bool state_change =
        cfg->has_enabled || cfg->has_mode || cfg->has_scale || cfg->has_transform;
    if (state_change) {
        struct wlr_output_state state;
        build_parsed_output_state(output, cfg, &state);
        bool ok = wlr_output_commit_state(wlr_output, &state);
        wlr_output_state_finish(&state);
        if (!ok)
            return protocol_fail(error, "Could not apply configuration to output %s.",
                                 output_name(output));
        if (cfg->has_enabled) {
            output->manually_disabled = !cfg->enabled;
            if (cfg->enabled) output->power_off = false;
            else output_stop_frames(output);
        }
        if (cfg->has_scale) wlr_xcursor_manager_load(server->xcursor_manager, wlr_output->scale);
    }
    if (cfg->has_x || cfg->has_y) {
        if (cfg->has_x) output->offset_x = cfg->x;
        if (cfg->has_y) output->offset_y = cfg->y;
        output->custom_position = true;
    }
    return true;
}

bool output_configure(struct server *server, const struct json_value *message,
                      struct protocol_error *error) {
    const struct json_value *list = json_given(message, "outputs");
    struct parsed_output_cfg cfgs[32];
    size_t count = 0;
    if (list) {
        if (list->type != JSON_ARRAY || list->array.count == 0)
            return protocol_fail(error, "configure-output outputs must be a non-empty array.");
        if (list->array.count > ARRAY_LENGTH(cfgs))
            return protocol_fail(error, "Too many outputs in configure-output.");
        count = list->array.count;
        for (size_t i = 0; i < count; i++) {
            if (!parse_output_cfg_entry(server, &list->array.items[i], false, &cfgs[i], error))
                return false;
            for (size_t j = 0; j < i; j++) {
                if (cfgs[j].output && cfgs[j].output == cfgs[i].output)
                    return protocol_fail(error, "Duplicate output %s in configure-output.",
                                         output_name(cfgs[i].output));
            }
        }
    } else {
        count = 1;
        if (!parse_output_cfg_entry(server, message, true, &cfgs[0], error))
            return false;
    }

    /* Safety guard: ensure at least one connected output remains enabled. */
    int remaining_enabled = 0;
    struct output *each;
    wl_list_for_each(each, &server->outputs, link) {
        bool en = !each->manually_disabled;
        for (size_t i = 0; i < count; i++) {
            if (cfgs[i].output == each && cfgs[i].has_enabled) en = cfgs[i].enabled;
        }
        if (en) remaining_enabled++;
    }
    if (remaining_enabled == 0 && !wl_list_empty(&server->outputs))
        return protocol_fail(error, "At least one output must remain enabled.");

    /* Validate all state-changing entries before mutating any output. */
    for (size_t i = 0; i < count; i++) {
        if (!cfgs[i].output) continue;
        if (!(cfgs[i].has_enabled || cfgs[i].has_mode || cfgs[i].has_scale || cfgs[i].has_transform))
            continue;
        struct wlr_output_state state;
        build_parsed_output_state(cfgs[i].output, &cfgs[i], &state);
        bool ok = wlr_output_test_state(cfgs[i].output->wlr_output, &state);
        wlr_output_state_finish(&state);
        if (!ok)
            return protocol_fail(error, "Output %s rejected requested configuration.",
                                 output_name(cfgs[i].output));
    }

    bool ok = true;
    server->configuring_outputs = true;
    /* Pass 1: enable/reconfigure active outputs before disabling any output. */
    for (size_t i = 0; i < count && ok; i++) {
        if (cfgs[i].has_enabled && !cfgs[i].enabled) continue;
        ok = apply_parsed_output_cfg(server, &cfgs[i], error);
    }
    /* Pass 2: apply disables. */
    for (size_t i = 0; i < count && ok; i++) {
        if (!cfgs[i].has_enabled || cfgs[i].enabled) continue;
        ok = apply_parsed_output_cfg(server, &cfgs[i], error);
    }
    server->configuring_outputs = false;

    outputs_finish_configure(server, true);
    return ok;
}

static bool test_manager_heads(struct wlr_output_configuration_v1 *config) {
    struct wlr_output_configuration_head_v1 *head;
    wl_list_for_each(head, &config->heads, link) {
        struct wlr_output_state state;
        wlr_output_state_init(&state);
        wlr_output_head_v1_state_apply(&head->state, &state);
        bool ok = wlr_output_test_state(head->state.output, &state);
        wlr_output_state_finish(&state);
        if (!ok) return false;
    }
    return true;
}

static bool test_or_apply_manager_config(struct server *server,
                                         struct wlr_output_configuration_v1 *config, bool apply) {
    int enabled_count = 0;
    struct wlr_output_configuration_head_v1 *head;
    wl_list_for_each(head, &config->heads, link) {
        if (head->state.enabled) enabled_count++;
    }
    if (enabled_count == 0) return false;

    if (!test_manager_heads(config)) return false;
    if (!apply) return true;

    bool ok = true;
    bool committed_any = false;
    server->configuring_outputs = true;
    /* Commit enabled/reconfigured heads before disabling any output. */
    for (int pass = 0; pass < 2 && ok; pass++) {
        wl_list_for_each(head, &config->heads, link) {
            if (pass == 0 && !head->state.enabled) continue;
            if (pass == 1 && head->state.enabled) continue;
            struct wlr_output_state state;
            wlr_output_state_init(&state);
            wlr_output_head_v1_state_apply(&head->state, &state);
            ok = wlr_output_commit_state(head->state.output, &state);
            wlr_output_state_finish(&state);
            if (!ok) break;
            committed_any = true;
            struct output *each = output_from_wlr(server, head->state.output);
            if (!each) continue;
            each->manually_disabled = !head->state.enabled;
            if (head->state.enabled) {
                each->power_off = false;
                each->offset_x = head->state.x;
                each->offset_y = head->state.y;
                each->custom_position = true;
            } else {
                output_stop_frames(each);
            }
            wlr_xcursor_manager_load(server->xcursor_manager, each->wlr_output->scale);
        }
    }
    server->configuring_outputs = false;
    if (committed_any) outputs_finish_configure(server, true);
    return ok;
}

static void handle_output_manager_apply(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, output_manager_apply);
    struct wlr_output_configuration_v1 *config = data;
    if (test_or_apply_manager_config(server, config, true))
        wlr_output_configuration_v1_send_succeeded(config);
    else wlr_output_configuration_v1_send_failed(config);
    wlr_output_configuration_v1_destroy(config);
}

static void handle_output_manager_test(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, output_manager_test);
    struct wlr_output_configuration_v1 *config = data;
    if (test_or_apply_manager_config(server, config, false))
        wlr_output_configuration_v1_send_succeeded(config);
    else wlr_output_configuration_v1_send_failed(config);
    wlr_output_configuration_v1_destroy(config);
}

/* wlr-output-power-management: a client such as an idle daemon powers an output. */
static void handle_output_power_set_mode(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, output_power_set_mode);
    const struct wlr_output_power_v1_set_mode_event *event = data;
    struct output *output = output_from_wlr(server, event->output);
    if (output)
        outputs_set_power(server, output, event->mode == ZWLR_OUTPUT_POWER_V1_MODE_ON, true);
}

static void handle_request_state(struct wl_listener *listener, void *data) {
    struct output *output = wl_container_of(listener, output, request_state);
    const struct wlr_output_event_request_state *event = data;
    /* The commit event reports what changed. */
    wlr_output_commit_state(output->wlr_output, event->state);
}

static void handle_commit(struct wl_listener *listener, void *data) {
    struct output *output = wl_container_of(listener, output, commit);
    if (output->server->configuring_outputs) return;
    const struct wlr_output_event_commit *event = data;
    uint32_t geometry = WLR_OUTPUT_STATE_MODE | WLR_OUTPUT_STATE_SCALE |
                        WLR_OUTPUT_STATE_TRANSFORM | WLR_OUTPUT_STATE_ENABLED;
    if (event->state->committed & geometry) output_changed(output);
}

static void handle_destroy(struct wl_listener *listener, void *data) {
    struct output *output = wl_container_of(listener, output, destroy);
    struct server *server = output->server;
    web_output_removed(server, output);
    share_output_removed(server, output);
    remote_output_removed(server, output);
    if (server->input) input_forget_output(server, output);
    windows_sync_outputs(server, output);
    wl_list_remove(&output->link);
    wl_list_remove(&output->frame.link);
    wl_list_remove(&output->present.link);
    wl_list_remove(&output->needs_frame.link);
    wl_list_remove(&output->damage.link);
    wl_list_remove(&output->request_state.link);
    wl_list_remove(&output->commit.link);
    wl_list_remove(&output->destroy.link);
    if (output->pace_timer) wl_event_source_remove(output->pace_timer);
    if (output->idle_frame) wl_event_source_remove(output->idle_frame);
    if (output->beat_source) wl_event_source_remove(output->beat_source);
    if (output->beat_fd >= 0) close(output->beat_fd);
    if (output->commit_source) wl_event_source_remove(output->commit_source);
    if (output->commit_fd >= 0) close(output->commit_fd);
    if (output->power_timer) wl_event_source_remove(output->power_timer);
    output->power_timer = NULL;
    output->pace_timer = output->idle_frame = output->beat_source = output->commit_source = NULL;
    output->beat_fd = output->commit_fd = -1;
    output->commit_due = false;
    /* Frames on their way finish drawing, and go unshown; so do screenshots of it. */
    output->closing = true;
    capture_output_removed(server, output);
    if (output->frame_count && server->render_thread) {
        server_render(server, nothing, NULL);
        render_thread_dispatch(server->render_thread);
    }
    for (int i = 0; i < output->frame_count; i++) {
        display_frame_free(output->frames[i].frame);
        wlr_buffer_unlock(output->frames[i].buffer);
    }
    output->frame_count = 0;
    /* Whether or not the display can go with its GL objects, nothing of it wakes any more. */
    display_stop(output->display);
    if (server_gl_current(server)) {
        server_render(server, destroy_gpu_timer, output->gpu_timer);
        display_destroy(output->display);
    }
    camera_destroy(output->camera);
    struct message message;
    message_begin(&message, "output-removed");
    json_key(&message.writer, "name");
    json_string(&message.writer, output_name(output));
    message_send(server, &message, NULL);
    free(output);
    /* Safety net: if all remaining outputs were manually disabled (e.g. external monitor
     * unplugged while in External Only mode), re-enable the first remaining output. */
    struct output *fallback = output_first(server);
    if (fallback && fallback->manually_disabled) {
        struct wlr_output_state state;
        wlr_output_state_init(&state);
        wlr_output_state_set_enabled(&state, true);
        if (!fallback->wlr_output->current_mode && !wl_list_empty(&fallback->wlr_output->modes)) {
            struct wlr_output_mode *pref = wlr_output_preferred_mode(fallback->wlr_output);
            if (pref) wlr_output_state_set_mode(&state, pref);
        }
        server->configuring_outputs = true;
        bool reenabled = wlr_output_commit_state(fallback->wlr_output, &state);
        server->configuring_outputs = false;
        wlr_output_state_finish(&state);
        if (reenabled) {
            fallback->manually_disabled = false;
            fallback->power_off = false;
            fallback->offset_x = 0;
            fallback->offset_y = 0;
            wlr_log(WLR_INFO, "output %s: re-enabled after last active output was removed",
                    output_name(fallback));
        }
    }
    outputs_finish_configure(server, false);
}

static void handle_new_output(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, new_output);
    struct wlr_output *wlr_output = data;
    wlr_output_init_render(wlr_output, server->allocator, server->wlr_renderer);

    struct wlr_output_state state;
    wlr_output_state_init(&state);
    wlr_output_state_set_enabled(&state, true);
    struct wlr_output_mode *mode = wlr_output_preferred_mode(wlr_output);
    if (mode) wlr_output_state_set_mode(&state, mode);
    wlr_output_commit_state(wlr_output, &state);
    wlr_output_state_finish(&state);

    /* Each output has a bit in masks of outputs: the lowest one free. */
    uint32_t taken = 0;
    struct output *other;
    wl_list_for_each(other, &server->outputs, link) taken |= 1u << other->index;
    if (taken == UINT32_MAX) {
        wlr_log(WLR_ERROR, "output %s: too many outputs", wlr_output->name);
        return;
    }
    struct output *output = xcalloc(1, sizeof *output);
    output->server = server;
    output->wlr_output = wlr_output;
    while (taken & (1u << output->index)) output->index++;
    output->frame_cost = 4000000;
    output->beat_fd = -1;
    output->commit_fd = -1;
    output->timed = wlr_output_is_headless(wlr_output) && !server->render_thread;
    output->camera = camera_create();
    bool first = wl_list_empty(&server->outputs);
    wl_list_insert(server->outputs.prev, &output->link);
    output->frame.notify = handle_frame;
    wl_signal_add(&wlr_output->events.frame, &output->frame);
    output->present.notify = handle_present;
    wl_signal_add(&wlr_output->events.present, &output->present);
    output->needs_frame.notify = handle_needs_frame;
    wl_signal_add(&wlr_output->events.needs_frame, &output->needs_frame);
    output->damage.notify = handle_damage;
    wl_signal_add(&wlr_output->events.damage, &output->damage);
    output->request_state.notify = handle_request_state;
    wl_signal_add(&wlr_output->events.request_state, &output->request_state);
    output->commit.notify = handle_commit;
    wl_signal_add(&wlr_output->events.commit, &output->commit);
    output->destroy.notify = handle_destroy;
    wl_signal_add(&wlr_output->events.destroy, &output->destroy);

    outputs_layout(server);
    output->display = display_create(output);
    camera_center_unplaced(output);
    remote_output_added(server);
    VEC_FOR(&server->cameras, struct node *, camera) {
        const char *name = node_string(*camera, PROP_OUTPUT);
        if (!name || !strcmp(name, output_name(output)))
            camera_apply_node(output, *camera, server_time(server));
    }
    wlr_xcursor_manager_load(server->xcursor_manager, wlr_output->scale);
    output->is_msm = is_msm_drm_output(wlr_output);
    const char *hw_cursor = getenv("PROSCENIUM_HARDWARE_CURSOR");
    if ((!hw_cursor || strcmp(hw_cursor, "1") != 0) && output->is_msm) {
        wlr_output_lock_software_cursors(wlr_output, true);
        wlr_log(WLR_INFO,
                "output %s: using software cursors (msm; set PROSCENIUM_HARDWARE_CURSOR=1 to "
                "override)",
                output_name(output));
    }
    if (first) input_center_pointer(server, output);
    else input_clamp_pointer(server);
    outputs_report(server);
    cameras_report(server);
    output_manager_sync(server);
    wl_list_for_each(other, &server->outputs, link) display_damage_whole(other);
    scene_changed(server);
}

/* Milliseconds since AT (now_nanoseconds), or -1 for never. */
static double since(int64_t at) {
    return at ? (now_nanoseconds() - at) / 1e6 : -1;
}

void outputs_dump(struct server *server) {
    wlr_log(WLR_INFO, "state on SIGUSR1: render thread %s",
            !server->render_thread ? "off"
            : render_thread_jobs(server->render_thread) ? "busy"
                                                        : "idle");
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        struct wlr_output *wlr_output = output->wlr_output;
        struct wlr_swapchain *swapchain = wlr_output->swapchain;
        int buffers = 0, acquired = 0;
        for (int i = 0; swapchain && i < WLR_SWAPCHAIN_CAP; i++) {
            buffers += swapchain->slots[i].buffer != NULL;
            acquired += swapchain->slots[i].acquired;
        }
        wlr_log(WLR_INFO,
                "output %s: %s, %dx%d at %.3f Hz%s; requested %d, building %d, next %d, "
                "retrying %d, awaiting %d, %d dropped in a row, %d re-commits, commit timer %s; "
                "flip %s, commits %.3f ms after it; last commit %.1f ms ago, last flip %.1f ms "
                "ago; %d of %d buffers held; cursor plane %s%s",
                output_name(output), wlr_output->enabled ? "on" : "off", wlr_output->width,
                wlr_output->height, wlr_output->refresh / 1000.0, output->timed ? ", timed" : "",
                output->frame_requested, output->building, output->next_frame, output->retrying,
                output->awaiting_frame, output->failures, output->recommits,
                output->commit_due ? "due" : "idle", wlr_output->frame_pending ? "pending" : "done",
                output->timed ? 0 : flip_settle(output) / 1e6, since(output->committed),
                since(output->flipped), acquired, buffers,
                cursor_plane(wlr_output),
                wlr_output->software_cursor_locks > 0 ? ", software cursors" : "");
        for (int i = 0; i < output->frame_count; i++)
            wlr_log(WLR_INFO, "  frame %d: %s, started %.1f ms ago%s", i,
                    output->frames[i].finished ? "drawn" : "drawing",
                    since(output->frames[i].started),
                    output->frames[i].tried ? ", commit tried" : "");
        display_dump(output);
        /* Whatever the screen shows, it is all drawn anew. */
        display_damage_whole(output);
        output_request_frame(output);
    }
}

void outputs_init(struct server *server) {
    settle_setting();
    server->new_output.notify = handle_new_output;
    wl_signal_add(&server->backend->events.new_output, &server->new_output);
    server->output_power = wlr_output_power_manager_v1_create(server->wl_display);
    server->output_power_set_mode.notify = handle_output_power_set_mode;
    wl_signal_add(&server->output_power->events.set_mode, &server->output_power_set_mode);
    server->output_manager = wlr_output_manager_v1_create(server->wl_display);
    if (server->output_manager) {
        server->output_manager_apply.notify = handle_output_manager_apply;
        wl_signal_add(&server->output_manager->events.apply, &server->output_manager_apply);
        server->output_manager_test.notify = handle_output_manager_test;
        wl_signal_add(&server->output_manager->events.test, &server->output_manager_test);
    }
}

void outputs_finish(struct server *server) {
    wl_list_remove(&server->new_output.link);
    wl_list_remove(&server->output_power_set_mode.link);
    if (server->output_manager) {
        wl_list_remove(&server->output_manager_apply.link);
        wl_list_remove(&server->output_manager_test.link);
    }
}
