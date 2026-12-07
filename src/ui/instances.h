/*
 * GPU-instanced primitive buffers with 2D spatial chunk indexing.
 *
 * A single <Instances> node holds up to hundreds of thousands of 48-byte
 * GPU-ready instance records (rect, fill, style). On upload, records are sorted
 * into a 16x16 spatial grid so the renderer can frustum-cull offscreen chunks
 * in microseconds and draw all visible chunks from one persistent GPU VBO via
 * glDrawElementsInstanced with zero per-frame vertex uploads.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "core/geometry.h"

struct node;

/* Tightly packed 48-byte GPU vertex-instance layout (12 floats). */
struct gpu_instance {
    float x, y, width, height;
    float r, g, b, a;
    float radius, border_width, phase, meta;
};

#define INSTANCE_GRID_DIM 16
#define INSTANCE_CELL_COUNT (INSTANCE_GRID_DIM * INSTANCE_GRID_DIM)

struct instance_cell {
    uint32_t start;
    uint32_t count;
    struct box bounds;
};

struct instance_range {
    uint32_t start;
    uint32_t count;
};

/* Ref-counted immutable snapshot shared between the scene node and in-flight render frames. */
struct instance_buffer {
    int refs;
    uint64_t slot;
    uint64_t generation;
    uint32_t count;
    struct box bounds;
    struct gpu_instance *records; /* sorted by spatial cell */
    uint32_t *orig_indices;       /* maps sorted record index -> caller's original index */
    struct instance_cell cells[INSTANCE_CELL_COUNT];
};

struct instance_buffer *instance_buffer_ref(struct instance_buffer *buf);
void instance_buffer_unref(struct instance_buffer *buf);

/*
 * Decode base64-encoded float32 instance data (12 floats per instance), build
 * the spatial chunk index, and return a ref-counted buffer (or NULL on empty/bad data).
 */
struct instance_buffer *instance_buffer_create_base64(uint64_t slot, uint64_t generation,
                                                      const char *base64);

/* Build directly from raw float32 records (for C tests and benchmarks). */
struct instance_buffer *instance_buffer_create_raw(uint64_t slot, uint64_t generation,
                                                   const struct gpu_instance *records,
                                                   uint32_t count);

/*
 * Return NODE's up-to-date instance buffer, decoding PROP_DATA only when
 * PROP_DATA / revision changed. Cached on node->cache.
 */
struct instance_buffer *instances_node_buffer(struct node *node);

/*
 * Frustum-cull BUF against VISIBLE (in node-local coordinates), coalescing
 * adjacent visible cells into contiguous VBO draw ranges. Returns range count
 * (at most INSTANCE_CELL_COUNT) and writes total visible instances to *OUT_VISIBLE.
 */
int instance_buffer_cull(const struct instance_buffer *buf, struct box visible,
                         struct instance_range *ranges, uint32_t *out_visible);

/*
 * O(1) spatial hit test at node-local (LX, LY). Returns the topmost matching
 * instance's original index, or -1 if none hits.
 */
int32_t instance_buffer_hit(const struct instance_buffer *buf, double lx, double ly);
