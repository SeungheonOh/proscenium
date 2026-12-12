/* GPU-instanced primitive buffers and spatial chunk indexing: see instances.h. */
#include "ui/instances.h"

#include <math.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#include "ui/scene.h"
#include "core/util.h"

/* Cap decoded instance payloads at 64 MB (~1.3M instances) to guard against malformed input. */
#define MAX_INSTANCE_BYTES (64u << 20)

static atomic_uint_fast64_t next_instance_slot = 1;

struct instance_node_cache {
    uint64_t slot;
    uint64_t node_revision;
    uint64_t data_hash;
    size_t data_len;
    struct instance_buffer *buffer;
};

static void destroy_node_cache(void *ptr) {
    struct instance_node_cache *cache = ptr;
    if (!cache) return;
    instance_buffer_unref(cache->buffer);
    free(cache);
}

struct instance_buffer *instance_buffer_ref(struct instance_buffer *buf) {
    if (buf) buf->refs++;
    return buf;
}

void instance_buffer_unref(struct instance_buffer *buf) {
    if (!buf || --buf->refs > 0) return;
    free(buf->records);
    free(buf->orig_indices);
    free(buf);
}

static inline int cell_for_point(struct box bounds, double cell_w, double cell_h, double x, double y) {
    int cx = 0, cy = 0;
    if (cell_w > 0.0) {
        cx = (int)floor((x - bounds.x) / cell_w);
        if (cx < 0) cx = 0;
        if (cx >= INSTANCE_GRID_DIM) cx = INSTANCE_GRID_DIM - 1;
    }
    if (cell_h > 0.0) {
        cy = (int)floor((y - bounds.y) / cell_h);
        if (cy < 0) cy = 0;
        if (cy >= INSTANCE_GRID_DIM) cy = INSTANCE_GRID_DIM - 1;
    }
    return cy * INSTANCE_GRID_DIM + cx;
}

static void box_grow(struct box *dst, bool *has, struct box src) {
    if (!*has) {
        *dst = src;
        *has = true;
        return;
    }
    double x0 = fmin(dst->x, src.x);
    double y0 = fmin(dst->y, src.y);
    double x1 = fmax(dst->x + dst->width, src.x + src.width);
    double y1 = fmax(dst->y + dst->height, src.y + src.height);
    *dst = (struct box){x0, y0, x1 - x0, y1 - y0};
}

struct instance_buffer *instance_buffer_create_raw(uint64_t slot, uint64_t generation,
                                                   const struct gpu_instance *records,
                                                   uint32_t count) {
    if (!records || count == 0) return NULL;
    struct instance_buffer *buf = xcalloc(1, sizeof *buf);
    buf->refs = 1;
    buf->slot = slot ? slot : atomic_fetch_add(&next_instance_slot, 1);
    buf->generation = generation;
    buf->count = count;

    /* 1. Compute overall world bounds across all instances. */
    bool has_bounds = false;
    for (uint32_t i = 0; i < count; i++) {
        const struct gpu_instance *r = &records[i];
        double w = fmax(0.0, (double)r->width);
        double h = fmax(0.0, (double)r->height);
        box_grow(&buf->bounds, &has_bounds, (struct box){r->x, r->y, w, h});
    }
    double cell_w = buf->bounds.width > 0.0 ? buf->bounds.width / INSTANCE_GRID_DIM : 0.0;
    double cell_h = buf->bounds.height > 0.0 ? buf->bounds.height / INSTANCE_GRID_DIM : 0.0;

    /* 2. Count instances per spatial grid cell (by center point). */
    uint32_t counts[INSTANCE_CELL_COUNT] = {0};
    for (uint32_t i = 0; i < count; i++) {
        const struct gpu_instance *r = &records[i];
        int c = cell_for_point(buf->bounds, cell_w, cell_h, (double)r->x + (double)r->width * 0.5,
                               (double)r->y + (double)r->height * 0.5);
        counts[c]++;
    }

    /* 3. Prefix sum to establish contiguous VBO slices per cell. */
    uint32_t cursor[INSTANCE_CELL_COUNT];
    uint32_t offset = 0;
    for (int c = 0; c < INSTANCE_CELL_COUNT; c++) {
        buf->cells[c].start = offset;
        buf->cells[c].count = counts[c];
        cursor[c] = offset;
        offset += counts[c];
    }

    /* 4. Scatter records into spatially grouped VBO order and compute tight per-cell AABBs. */
    buf->records = xmalloc((size_t)count * sizeof *buf->records);
    buf->orig_indices = xmalloc((size_t)count * sizeof *buf->orig_indices);
    bool cell_has[INSTANCE_CELL_COUNT] = {0};
    for (uint32_t i = 0; i < count; i++) {
        const struct gpu_instance *r = &records[i];
        int c = cell_for_point(buf->bounds, cell_w, cell_h, (double)r->x + (double)r->width * 0.5,
                               (double)r->y + (double)r->height * 0.5);
        uint32_t dst = cursor[c]++;
        buf->records[dst] = *r;
        buf->orig_indices[dst] = i;
        double w = fmax(0.0, (double)r->width);
        double h = fmax(0.0, (double)r->height);
        box_grow(&buf->cells[c].bounds, &cell_has[c], (struct box){r->x, r->y, w, h});
    }
    return buf;
}

static int b64_val(unsigned char c) {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
}

struct instance_buffer *instance_buffer_create_base64(uint64_t slot, uint64_t generation,
                                                      const char *base64) {
    if (!base64 || !*base64) return NULL;
    size_t len = strlen(base64);
    size_t max_out = (len / 4) * 3 + 4;
    if (max_out > MAX_INSTANCE_BYTES) return NULL;
    uint8_t *raw = xmalloc(max_out);
    size_t out = 0;
    uint32_t acc = 0;
    int bits = 0;
    for (size_t i = 0; i < len; i++) {
        unsigned char c = (unsigned char)base64[i];
        if (c == '=') break;
        int v = b64_val(c);
        if (v < 0) continue;
        acc = (acc << 6) | (uint32_t)v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            raw[out++] = (uint8_t)((acc >> bits) & 0xffu);
        }
    }
    uint32_t count = (uint32_t)(out / sizeof(struct gpu_instance));
    struct instance_buffer *buf =
        count > 0 ? instance_buffer_create_raw(slot, generation, (const struct gpu_instance *)raw,
                                               count)
                  : NULL;
    free(raw);
    return buf;
}

struct instance_buffer *instances_node_buffer(struct node *node) {
    if (!node || node->kind != KIND_INSTANCES) return NULL;
    struct instance_node_cache *cache = node->cache;
    if (cache && cache->node_revision == node->revision) return cache->buffer;

    const char *data = node_string(node, PROP_DATA);
    size_t len = data ? strlen(data) : 0;
    uint64_t hash = data && len ? hash_bytes(HASH_SEED, data, len) : 0;

    if (cache && cache->data_len == len && cache->data_hash == hash) {
        cache->node_revision = node->revision;
        return cache->buffer;
    }

    if (!cache) {
        cache = xcalloc(1, sizeof *cache);
        cache->slot = atomic_fetch_add(&next_instance_slot, 1);
        node->cache = cache;
        node->cache_destroy = destroy_node_cache;
    }
    instance_buffer_unref(cache->buffer);
    cache->buffer = NULL;
    cache->node_revision = node->revision;
    cache->data_len = len;
    cache->data_hash = hash;
    if (data && len)
        cache->buffer = instance_buffer_create_base64(cache->slot, node->revision + 1, data);
    return cache->buffer;
}

int instance_buffer_cull(const struct instance_buffer *buf, struct box visible,
                         struct instance_range *ranges, uint32_t *out_visible) {
    if (out_visible) *out_visible = 0;
    if (!buf || !buf->count || !ranges) return 0;
    struct box overlap;
    if (!box_intersect(buf->bounds, visible, &overlap)) return 0;

    /* Fast path: entire instance layer is inside the viewport -> 1 single GPU draw call! */
    if (buf->bounds.x >= visible.x && buf->bounds.y >= visible.y &&
        buf->bounds.x + buf->bounds.width <= visible.x + visible.width &&
        buf->bounds.y + buf->bounds.height <= visible.y + visible.height) {
        ranges[0] = (struct instance_range){0, buf->count};
        if (out_visible) *out_visible = buf->count;
        return 1;
    }

    int range_count = 0;
    uint32_t total = 0;
    for (int c = 0; c < INSTANCE_CELL_COUNT; c++) {
        const struct instance_cell *cell = &buf->cells[c];
        if (!cell->count) continue;
        if (!box_intersect(cell->bounds, visible, &overlap)) continue;
        total += cell->count;
        if (range_count > 0 &&
            ranges[range_count - 1].start + ranges[range_count - 1].count == cell->start) {
            ranges[range_count - 1].count += cell->count;
        } else {
            ranges[range_count++] = (struct instance_range){cell->start, cell->count};
        }
    }
    if (out_visible) *out_visible = total;
    return range_count;
}

int32_t instance_buffer_hit(const struct instance_buffer *buf, double lx, double ly) {
    if (!buf || !buf->count) return -1;
    if (lx < buf->bounds.x || ly < buf->bounds.y ||
        lx > buf->bounds.x + buf->bounds.width || ly > buf->bounds.y + buf->bounds.height)
        return -1;

    /* Test each populated spatial cell's tight AABB so arbitrarily large instances never miss. */
    int32_t best = -1;
    for (int c = 0; c < INSTANCE_CELL_COUNT; c++) {
        const struct instance_cell *cell = &buf->cells[c];
        if (!cell->count) continue;
        if (lx < cell->bounds.x || ly < cell->bounds.y ||
            lx > cell->bounds.x + cell->bounds.width ||
            ly > cell->bounds.y + cell->bounds.height)
            continue;
        for (uint32_t i = cell->start; i < cell->start + cell->count; i++) {
            const struct gpu_instance *r = &buf->records[i];
            struct box box = {r->x, r->y, r->width, r->height};
            if (box_contains_rounded(box, r->radius, lx, ly)) {
                int32_t orig = (int32_t)buf->orig_indices[i];
                if (orig > best) best = orig;
            }
        }
    }
    return best;
}
