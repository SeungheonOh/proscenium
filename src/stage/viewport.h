/* Main-thread ownership of GPU viewports and retained UI textures. */
#pragma once
#include "render/gpu.h"
#include "render/gl.h"
#include "ui/scene.h"

struct server;
struct viewport {
    struct gpu_frame *frame;
    uint64_t revision;
    bool reported, error_reported;
};

bool viewport_update(struct server *server, int64_t id, const void *data, size_t size,
                     struct protocol_error *error);

/* A surface node's target. Never access the target except on the render
 * thread. Items keep its node alive across destructive scene edits. */
struct surface_target {
    struct server *server;
    struct render_target *target;
    uint64_t signature;
};
struct surface_target *viewport_surface(struct server *server, struct node *node);
