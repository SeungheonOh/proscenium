/*
 * Pixels of what the scene shows: windows and output regions, for the
 * director's screenshots and for screen sharing.
 *
 * Everything renders into offscreen targets through the EGL context, so a
 * capture never forces an output frame. A screenshot leaves the compositor as
 * raw RGBA in a private file; the director encodes it, keeping compression off
 * the compositor's loop.
 *
 * Nor does a screenshot hold the loop up: what it shows is taken when asked, then
 * drawn where frames draw, between them, and read into a pixel buffer behind a
 * fence (GLES 3). The loop hears the fence's sync file turn readable, the buffer
 * is mapped where frames draw, and a thread writes it to the file. The loop makes
 * no GL call of its own for it: one would wait on the driver while a frame draws.
 * Answers go in the order asked. Without GLES 3 the pixels are read back while the
 * loop waits, as they always were.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <pthread.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <wlr/types/wlr_output.h>
#include <wlr/util/log.h>

#include "stage/display.h"
#include "render/gl.h"
#include "stage/link.h"
#include "render/renderthread.h"
#include "stage/stage.h"

/* Largest screenshot side, in pixels. */
#define CAPTURE_LIMIT 8192
/* How long the offscreen targets stay after a screenshot, for the next of a burst. */
#define TARGETS_LINGER_MS 10000

/* Where a screenshot is: being drawn, its pixels on their way, being mapped where frames draw,
 * being written, answered next. */
enum capture_state {
    CAPTURE_DRAWING,
    CAPTURE_READING,
    CAPTURE_MAPPING,
    CAPTURE_WRITING,
    CAPTURE_DONE
};

struct capture {
    struct wl_list link;
    struct captures *captures;
    int64_t id;
    /* The director that asked, which alone hears the answer. */
    uint64_t director;
    enum capture_state state;
    /* The output a region's frame shows, while it is drawn. */
    struct output *output;
    int width, height;
    char path[512];
    struct gl_readback readback;
    /* Readable once the pixels arrived. */
    struct wl_event_source *arrival;
    pthread_t thread;
    /* Written by the thread: whether the file is, else errno. */
    bool written;
    int written_errno;
    /* Done: the file to hand over, or the error to answer with. */
    bool has_file;
    char error[256];
};

struct captures {
    struct server *server;
    /* Screenshots in the order asked (struct capture). */
    struct wl_list list;
    /* Offscreen targets of regions' and windows' screenshots, used where frames draw, kept
     * for the next screenshot a while. */
    struct display_targets targets, window_targets;
    struct wl_event_source *linger, *written_source;
    /* Writing threads post their capture here as they finish. */
    int pipe[2];
};

void fit_size(int width, int height, int limit_width, int limit_height, int *out_width,
              int *out_height) {
    double factor =
        fmin(1, fmin((double)limit_width / MAX(1, width), (double)limit_height / MAX(1, height)));
    *out_width = MAX(1, (int)lround(factor * width));
    *out_height = MAX(1, (int)lround(factor * height));
}

static struct box source_region(const struct capture_source *source) {
    return source->has_region ? source->region
                              : (struct box){0, 0, source->output->width, source->output->height};
}

bool capture_source_size(const struct capture_source *source, int *x, int *y, int *width,
                         int *height, struct protocol_error *error) {
    if (source->window) {
        struct wlr_box bounds = window_bounds(source->window);
        if (bounds.width <= 0 || bounds.height <= 0)
            return protocol_fail(error, "Window %llu shows nothing.",
                                 (unsigned long long)source->window->id);
        double scale = fmax(1, window_scale(source->window));
        *x = *y = 0;
        *width = (int)lround(scale * bounds.width);
        *height = (int)lround(scale * bounds.height);
        return true;
    }
    struct output *output = source->output;
    struct box r = source_region(source);
    if (!(r.x >= 0 && r.y >= 0 && r.width >= 1 && r.height >= 1 &&
          box_right(r) <= output->width + 1e-6 && box_bottom(r) <= output->height + 1e-6))
        return protocol_fail(error, "The region must lie on output %s and be 1 by 1 or more.",
                             output_name(output));
    double scale = output->wlr_output->scale;
    *x = (int)lround(output->offset_x + r.x);
    *y = (int)lround(output->offset_y + r.y);
    *width = MAX(1, (int)lround(r.width * scale));
    *height = MAX(1, (int)lround(r.height * scale));
    return true;
}

bool capture_read(struct server *server, const struct capture_source *source,
                  struct box window_bounds, int width, int height, void *pixels,
                  struct display_targets *targets) {
    if (source->window)
        return display_read_window(server, source->window, window_bounds, width, height, pixels,
                                   targets);
    return display_read_region(source->output, source_region(source), width, height, pixels,
                               targets);
}

static void send_captured(struct server *server, int64_t id, const char *path, int width,
                          int height, const char *error) {
    struct message message;
    message_begin(&message, "captured");
    struct json_writer *w = &message.writer;
    json_key(w, "id");
    json_int(w, id);
    if (error) {
        json_key(w, "error");
        json_string(w, error);
    } else {
        json_key(w, "path");
        json_string(w, path);
        json_key(w, "width");
        json_int(w, width);
        json_key(w, "height");
        json_int(w, height);
    }
    message_send(server, &message, NULL);
}

static bool write_file(const char *path, const void *bytes, size_t length) {
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
    if (fd < 0) return false;
    const char *p = bytes;
    while (length) {
        ssize_t written = write(fd, p, length);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) {
            close(fd);
            unlink(path);
            return false;
        }
        p += written;
        length -= (size_t)written;
    }
    return close(fd) == 0;
}

static void fail(struct capture *capture, const char *error) {
    capture->state = CAPTURE_DONE;
    capture->has_file = false;
    snprintf(capture->error, sizeof capture->error, "%s", error);
}

/* Run JOB where frames draw, then DONE back on the main thread, without waiting for them;
 * at once where the main thread draws. */
static void on_render(struct server *server, void (*job)(void *data), void (*done)(void *data),
                      void *data) {
    if (server->render_thread) {
        render_thread_queue(server->render_thread, job, done, data);
        return;
    }
    if (server_gl_current(server)) job(data);
    if (done) done(data);
}

static void release_job(void *data) {
    gl_readback_release(data);
}

static void release_done(void *data) {
    free(data);
}

/* Let READBACK's buffer go where it was made, without waiting. */
static void release_readback(struct server *server, struct gl_readback *readback) {
    if (!readback->buffer && readback->fd < 0) return;
    struct gl_readback *gone = xmalloc(sizeof *gone);
    *gone = *readback;
    *readback = (struct gl_readback){.fd = -1};
    on_render(server, release_job, release_done, gone);
}

/* Answer the screenshots done at the front of the line, in the order asked. */
static void answer(struct captures *captures) {
    struct server *server = captures->server;
    struct capture *capture, *next;
    wl_list_for_each_safe(capture, next, &captures->list, link) {
        if (capture->state != CAPTURE_DONE) break;
        /* A director that went, or was replaced, hears nothing: its file goes. */
        if (!capture->director || capture->director != link_director_serial(server)) {
            if (capture->has_file) unlink(capture->path);
        } else if (capture->has_file) {
            send_captured(server, capture->id, capture->path, capture->width, capture->height,
                          NULL);
        } else {
            send_captured(server, capture->id, NULL, 0, 0, capture->error);
        }
        if (trace_motion())
            wlr_log(WLR_INFO, "trace: capture %lld answered at=%.4f", (long long)capture->id,
                    now_seconds());
        release_readback(server, &capture->readback);
        wl_list_remove(&capture->link);
        free(capture);
    }
    if (!wl_list_empty(&captures->list) || !captures->linger) return;
    wl_event_source_timer_update(captures->linger, TARGETS_LINGER_MS);
}

static void trace_capture(const struct capture *capture, const char *what) {
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: capture %lld %s at=%.4f", (long long)capture->id, what,
                now_seconds());
}

static void *write_capture(void *data) {
    struct capture *capture = data;
    capture->written = write_file(capture->path, capture->readback.mapped, capture->readback.size);
    capture->written_errno = capture->written ? 0 : errno;
    ssize_t posted;
    do {
        posted = write(capture->captures->pipe[1], &capture, sizeof capture);
    } while (posted < 0 && errno == EINTR);
    return NULL;
}

/* Where frames draw: the arrived pixels mapped for the thread writing them. */
static void map_job(void *data) {
    struct capture *capture = data;
    gl_readback_map(&capture->readback);
}

/* Back on the main thread: hand the mapped pixels to a thread writing the file. */
static void mapped(void *data) {
    struct capture *capture = data;
    struct server *server = capture->captures->server;
    trace_capture(capture, "mapped");
    if (!capture->readback.mapped) {
        release_readback(server, &capture->readback);
        fail(capture, "The capture could not be read back.");
    } else {
        capture->state = CAPTURE_WRITING;
        if (pthread_create(&capture->thread, NULL, write_capture, capture) == 0) return;
        /* No thread to be had: written here, then, as it was before. */
        capture->written =
            write_file(capture->path, capture->readback.mapped, capture->readback.size);
        if (capture->written) {
            capture->state = CAPTURE_DONE;
            capture->has_file = true;
        } else {
            fail(capture, strerror(errno));
        }
        release_readback(server, &capture->readback);
    }
    answer(capture->captures);
}

static void start_mapping(struct capture *capture) {
    capture->state = CAPTURE_MAPPING;
    on_render(capture->captures->server, map_job, mapped, capture);
}

static int arrived(int fd, uint32_t mask, void *data) {
    struct capture *capture = data;
    wl_event_source_remove(capture->arrival);
    capture->arrival = NULL;
    trace_capture(capture, "read");
    start_mapping(capture);
    return 0;
}

static int captures_written(int fd, uint32_t mask, void *data) {
    struct captures *captures = data;
    struct capture *capture;
    while (read(fd, &capture, sizeof capture) == sizeof capture) {
        pthread_join(capture->thread, NULL);
        release_readback(captures->server, &capture->readback);
        if (capture->written) {
            capture->state = CAPTURE_DONE;
            capture->has_file = true;
        } else {
            fail(capture, strerror(capture->written_errno));
        }
        trace_capture(capture, "written");
    }
    answer(captures);
    return 0;
}

/* Back on the main thread once CAPTURE was drawn and its pixels started on their way. */
static void capture_drawn(void *data, bool read) {
    struct capture *capture = data;
    struct captures *captures = capture->captures;
    struct server *server = captures->server;
    capture->output = NULL;
    trace_capture(capture, "drawn");
    if (!read) {
        fail(capture, "The capture could not be rendered.");
    } else {
        capture->state = CAPTURE_READING;
        /* Without a sync file to hear, mapping waits for the pixels where frames draw. */
        if (capture->readback.fd >= 0)
            capture->arrival = wl_event_loop_add_fd(server->loop, capture->readback.fd,
                                                    WL_EVENT_READABLE, arrived, capture);
        if (!capture->arrival) start_mapping(capture);
    }
    answer(captures);
}

static void release_targets_job(void *data) {
    struct display_targets *targets = data;
    render_target_destroy(targets->full);
    render_target_destroy(targets->scaled);
}

static void release_targets_done(void *data) {
    free(data);
}

/* Let TARGETS go where they were made, without waiting. */
static void release_targets(struct server *server, struct display_targets *targets) {
    if (!targets->full && !targets->scaled) return;
    struct display_targets *gone = xmalloc(sizeof *gone);
    *gone = *targets;
    *targets = (struct display_targets){0};
    on_render(server, release_targets_job, release_targets_done, gone);
}

static int release_targets_later(void *data) {
    struct captures *captures = data;
    /* Only once no screenshot is drawn with them. */
    if (!wl_list_empty(&captures->list)) return 0;
    release_targets(captures->server, &captures->targets);
    release_targets(captures->server, &captures->window_targets);
    return 0;
}

static struct captures *captures_of(struct server *server) {
    if (server->captures) return server->captures;
    struct captures *captures = xcalloc(1, sizeof *captures);
    captures->server = server;
    wl_list_init(&captures->list);
    captures->pipe[0] = captures->pipe[1] = -1;
    if (pipe2(captures->pipe, O_CLOEXEC | O_NONBLOCK) == 0)
        captures->written_source = wl_event_loop_add_fd(server->loop, captures->pipe[0],
                                                        WL_EVENT_READABLE, captures_written,
                                                        captures);
    captures->linger = wl_event_loop_add_timer(server->loop, release_targets_later, captures);
    server->captures = captures;
    return captures;
}

/* Write the source at full resolution to a private file and tell the director where;
 * the director owns the file from then on. */
void capture_for_director(struct server *server, int64_t id, const struct capture_source *source) {
    struct captures *captures = captures_of(server);
    struct capture *capture = xcalloc(1, sizeof *capture);
    capture->captures = captures;
    capture->readback.fd = -1;
    capture->id = id;
    capture->director = link_director_serial(server);
    capture->state = CAPTURE_DONE;
    wl_list_insert(captures->list.prev, &capture->link);
    if (captures->linger) wl_event_source_timer_update(captures->linger, 0);
    struct protocol_error error = {0};
    int x, y, source_width, source_height;
    /* Locked, only the director holding the lock captures: one that has not locked yet would
     * be shown the picture left behind. */
    if (server->seat_state.locked && !server->seat_state.lock_held) {
        fail(capture, "The session is locked.");
    } else if (!capture_source_size(source, &x, &y, &source_width, &source_height, &error)) {
        fail(capture, error.message);
    } else {
        int width, height;
        fit_size(source_width, source_height, CAPTURE_LIMIT, CAPTURE_LIMIT, &width, &height);
        capture->width = width;
        capture->height = height;
        const char *runtime = getenv("XDG_RUNTIME_DIR");
        snprintf(capture->path, sizeof capture->path, "%s/proscenium-%d-capture-%lld.rgba",
                 runtime ? runtime : "/tmp", getpid(), (long long)id);
        if (!server_gl_current(server)) {
            fail(capture, "The capture could not be rendered.");
        } else if (gl_readback_supported() && captures->written_source) {
            capture->state = CAPTURE_DRAWING;
            capture->output = source->window ? NULL : source->output;
            bool started =
                source->window
                    ? display_read_window_async(server, source->window,
                                                box_of(window_bounds(source->window)), width,
                                                height, &captures->window_targets,
                                                &capture->readback,
                                                capture_drawn, capture)
                    : display_read_region_async(source->output, source_region(source), width,
                                                height, &captures->targets, &capture->readback,
                                                capture_drawn, capture);
            /* Drawing, or drawn already where the main thread draws. */
            if (started) return;
            fail(capture, "The capture could not be rendered.");
        } else {
            void *pixels = malloc((size_t)width * height * 4);
            bool read = pixels && capture_read(server, source,
                                               source->window
                                                   ? box_of(window_bounds(source->window))
                                                   : (struct box){0},
                                               width, height, pixels,
                                               source->window ? &captures->window_targets
                                                              : &captures->targets);
            if (!read) fail(capture, "The capture could not be rendered.");
            else if (!write_file(capture->path, pixels, (size_t)width * height * 4))
                fail(capture, strerror(errno));
            else capture->has_file = true;
            free(pixels);
        }
    }
    answer(captures);
}

static void nothing(void *data) {
    (void)data;
}

/* Let the jobs of screenshots where frames draw (of OUTPUT's, or all) run, and hear that they
 * did, as often as hearing it queues more. */
static void finish_jobs(struct server *server, struct output *output) {
    struct captures *captures = server->captures;
    while (captures && server->render_thread) {
        bool waiting = false;
        struct capture *capture;
        wl_list_for_each(capture, &captures->list, link) {
            waiting = waiting || (capture->state == CAPTURE_DRAWING &&
                                  (!output || capture->output == output)) ||
                      (!output && capture->state == CAPTURE_MAPPING);
        }
        if (!waiting) return;
        server_render(server, nothing, NULL);
        render_thread_dispatch(server->render_thread);
    }
}

void capture_output_removed(struct server *server, struct output *output) {
    finish_jobs(server, output);
}

void capture_finish(struct server *server) {
    struct captures *captures = server->captures;
    if (!captures) return;
    finish_jobs(server, NULL);
    struct capture *capture, *next;
    wl_list_for_each_safe(capture, next, &captures->list, link) {
        if (capture->arrival) wl_event_source_remove(capture->arrival);
        if (capture->state == CAPTURE_WRITING) {
            pthread_join(capture->thread, NULL);
            capture->has_file = true;
        }
        release_readback(server, &capture->readback);
        if (capture->has_file) unlink(capture->path);
        wl_list_remove(&capture->link);
        free(capture);
    }
    release_targets(server, &captures->targets);
    release_targets(server, &captures->window_targets);
    /* What was let go is gone before the renderer is. */
    if (server->render_thread) {
        server_render(server, nothing, NULL);
        render_thread_dispatch(server->render_thread);
    }
    if (captures->written_source) wl_event_source_remove(captures->written_source);
    if (captures->linger) wl_event_source_remove(captures->linger);
    if (captures->pipe[0] >= 0) close(captures->pipe[0]);
    if (captures->pipe[1] >= 0) close(captures->pipe[1]);
    free(captures);
    server->captures = NULL;
}
