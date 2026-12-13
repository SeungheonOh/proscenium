#include "stage/viewport.h"

#include <stdlib.h>
#include "compositor/server.h"
#include "render/renderthread.h"
#include "render/render.h"
#include "stage/display.h"

static void defer(void *user, void (*job)(void *), void *data) {
    struct server *server = user;
    if (server->render_thread) render_thread_queue(server->render_thread, job, NULL, data);
    else server_render(server, job, data);
}

static void viewport_destroy(void *data) {
    struct viewport *view = data;
    gpu_frame_unref(view->frame);
    free(view);
}

bool viewport_update(struct server *server, int64_t id, const void *data, size_t size,
                     struct protocol_error *error) {
    if (!render_supports_gpu(server->renderer))
        return protocol_fail(error, "GPU passes require OpenGL ES 3.");
    struct node *node = scene_node(&server->scene, id);
    if (!node || node->state != NODE_LIVE || node->kind != KIND_GPU)
        return protocol_fail(error, "GPU frame requires a live viewport.");
    struct viewport *view = node->cache;
    struct gpu_frame *next = gpu_frame_decode(data, size, view ? view->frame : NULL, defer, server,
                                              error->message, sizeof error->message);
    if (!next) return false;
    if (!view) {
        view = node->cache = xcalloc(1, sizeof *view);
        node->cache_destroy = viewport_destroy;
    } else gpu_frame_unref(view->frame);
    view->frame = next;
    view->reported = view->error_reported = false;
    /* Unique across reset, even when a new director reuses the same node id. */
    static uint64_t revision;
    view->revision = ++revision;
    scene_changed(server);
    return true;
}

static void destroy_target(void *data) {
    struct surface_target *surface = data;
    if (surface->target) render_target_destroy(surface->target);
    free(surface);
}

static void release_target(void *data) {
    struct surface_target *surface = data;
    defer(surface->server, destroy_target, surface);
}

struct surface_target *viewport_surface(struct server *server, struct node *node) {
    if (!node->cache) {
        struct surface_target *surface = xcalloc(1, sizeof *surface);
        surface->server = server;
        node->cache = surface;
        node->cache_destroy = release_target;
    }
    return node->cache;
}
