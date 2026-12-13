/* Immutable mesh snapshots. No GL context or scene dependencies on the director thread. */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

struct gpu_frame;

/* Schedule job(data) with the renderer's context current. */
typedef void (*gpu_defer_fn)(void *user, void (*job)(void *), void *data);

#define GPU_PACKET_MAX (64u << 20)
#define GPU_SURFACE_MAX 64u

/* Main thread only. A failed decode leaves PREVIOUS usable and writes a diagnostic. */
struct gpu_frame *gpu_frame_decode(const void *bytes, size_t length, struct gpu_frame *previous,
                                   gpu_defer_fn defer, void *user, char *error, size_t error_size);
struct gpu_frame *gpu_frame_ref(struct gpu_frame *frame);
void gpu_frame_unref(struct gpu_frame *frame);

/* Ordered unique surface IDs needed for this snapshot, valid until the last unref. */
const uint32_t *gpu_frame_surfaces(const struct gpu_frame *frame, size_t *count);
int gpu_frame_width(const struct gpu_frame *frame);
int gpu_frame_height(const struct gpu_frame *frame);

enum gpu_cull { GPU_CULL_NONE, GPU_CULL_BACK, GPU_CULL_FRONT };
struct gpu_pick {
    const float *positions; /* xyz triples */
    const float *uv;        /* top-left uv pairs, NULL if absent */
    const void *indices;    /* NULL for nonindexed, otherwise uint16_t or uint32_t */
    unsigned index_size;    /* 0, 2 or 4 */
    uint32_t first, count;  /* triangle-list range, units of indices or vertices */
    float matrix[16];       /* column-major clip from local */
    uint32_t surface, id;   /* 0 for absent */
    enum gpu_cull cull;
    bool depth_test, depth_write;
    /* Optional main-thread acceleration cache. Reused only for equal geometry/range. */
    void **bounds;
};
const struct gpu_pick *gpu_frame_picks(const struct gpu_frame *frame, size_t *count);

/* Renderer context only. TEXTURES is an array of 2D GL names in gpu_frame_surfaces order,
 * top left at v=0. GENERATION must change with any texture content. The returned GL texture
 * is borrowed, with its bottom row at v=0. Zero on failure. */
unsigned gpu_frame_render(struct gpu_frame *frame, const unsigned *textures, uint64_t generation,
                          char *error, size_t error_size);
