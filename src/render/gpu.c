/* GPU1. Decode and validate immutable snapshots on the director thread. GL
 * names are lazy, shared by consecutive snapshots, and render-thread only. */
#include "render/gpu.h"

#include <GLES3/gl3.h>
#include <EGL/egl.h>
#include <inttypes.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "core/util.h"
#include "render/gl.h"

enum {
    MAX_RESOURCES = 8192,
    MAX_PASSES = 16,
    MAX_DRAWS = 4096,
    MAX_ATTRIBUTES = 16,
    MAX_BLOCKS = 12,
    MAX_TEXTURES = 16,
    MAX_TRIANGLES = 16 << 20,
    MAX_PICK_TRIANGLES = 256 << 10,
    MAX_PIXELS = 16 << 20,
    MAX_SOURCE = 1 << 20,
    MAX_NAME = 256,
};

enum kind { REUSE, FLOATS, INDEX16, INDEX32, RGBA8, PROGRAM, RG16F, RGBA32F_ARRAY, TARGET };
enum source { SURFACE_TEXTURE, PASS_TEXTURE, PIXEL_TEXTURE };
enum flags { CULL = 3, BLEND = 12, DEPTH_TEST = 16, DEPTH_WRITE = 32, PICK = 64 };

struct target {
    struct render_target *color;
    GLuint depth, sampler, transparent, blocks;
    GLint alignment;
    size_t capacity;
    uint64_t snapshot, generation;
    struct timer *timer;
};

/* Only active bindings need a value. An unused input in generated GLSL can
 * vanish at link time. */
struct binding {
    char *name;
    GLint location, bytes;
    GLenum type; /* zero for a std140 block */
    GLint unit;  /* Last sampler assignment. The program is private to this resource. */
};

struct resource {
    unsigned refs;
    enum kind kind;
    uint32_t length, width, height, layers;
    void *data; /* immutable bytes, or two adjacent NUL-terminated sources */
    uint32_t fragment, max_index;

    /* Only touched with the render context current. */
    GLuint name;
    char *failure;
    struct target *target;
    struct vec bindings;
    unsigned required_attributes;
    struct resource *next;
};

struct attribute {
    struct resource *buffer;
    uint32_t size, divisor;
};

struct argument {
    const char *name;
    const void *data;
    uint32_t length;
    uint32_t offset; /* UBO byte offset, assigned on the render thread */
};

struct texture {
    const char *name;
    enum source source;
    uint32_t index;
};

struct draw {
    struct resource *program, *indices;
    uint32_t flags, first, count, instances;
    unsigned attribute_count, uniform_count, block_count, texture_count;
    struct attribute attributes[MAX_ATTRIBUTES];
    struct argument *args; /* float uniforms followed by std140 blocks */
    struct texture textures[MAX_TEXTURES];
};

struct pass {
    struct resource *target;
    float clear[4];
    unsigned count, blocks, block_bytes;
    struct draw *draws;
};

struct bounds_cache {
    void *data;
    unsigned refs;
};

struct gpu_frame {
    unsigned refs;
    gpu_defer_fn defer;
    void *user;
    uint32_t serial;
    unsigned reused;
    uint32_t array_units; /* Texture units that may bind GL_TEXTURE_2D_ARRAY. */
    uint64_t snapshot;
    unsigned resource_count, pass_count, surface_count, pick_count, max_textures, max_blocks;
    struct resource **resources;
    struct pass passes[MAX_PASSES];
    uint32_t surfaces[GPU_SURFACE_MAX];
    struct gpu_pick *picks;
    void *commands;
};

struct gpu_frame *gpu_frame_ref(struct gpu_frame *frame) {
    if (frame) frame->refs++;
    return frame;
}

static void timer_destroy(struct timer *timer);

static bool pixel_texture(enum kind kind) {
    return kind == RGBA8 || kind == RG16F || kind == RGBA32F_ARRAY;
}

static void destroy_target(struct target *t) {
    timer_destroy(t->timer);
    render_target_destroy(t->color);
    glDeleteRenderbuffers(1, &t->depth);
    glDeleteSamplers(1, &t->sampler);
    glDeleteTextures(1, &t->transparent);
    glDeleteBuffers(1, &t->blocks);
    free(t);
}

static void free_bindings(struct resource *r) {
    VEC_FOR(&r->bindings, struct binding, binding) free(binding->name);
    vec_finish(&r->bindings);
}

static void destroy_resources(void *data) {
    struct resource *r = data;
    while (r) {
        struct resource *next = r->next;
        if (r->target) destroy_target(r->target);
        else if (r->kind == PROGRAM) {
            glDeleteProgram(r->name);
            free_bindings(r);
        } else if (pixel_texture(r->kind)) glDeleteTextures(1, &r->name);
        else glDeleteBuffers(1, &r->name);
        free(r);
        r = next;
    }
}

static void release(struct resource *r, struct resource **retired) {
    if (!r || --r->refs) return;
    free(r->data);
    free(r->failure);
    if (!r->name && !r->target) {
        free(r);
        return;
    }
    r->next = *retired;
    *retired = r;
}

void gpu_frame_unref(struct gpu_frame *frame) {
    if (!frame || --frame->refs) return;
    struct resource *retired = NULL;
    for (unsigned i = 0; i < frame->resource_count; i++) release(frame->resources[i], &retired);
    for (unsigned i = 0; i < frame->pass_count; i++) {
        struct pass *p = &frame->passes[i];
        release(p->target, &retired);
        for (unsigned j = 0; j < p->count; j++) free(p->draws[j].args);
        free(p->draws);
    }
    for (unsigned i = 0; i < frame->pick_count; i++) {
        struct bounds_cache *cache = (struct bounds_cache *)frame->picks[i].bounds;
        if (!--cache->refs) {
            free(cache->data);
            free(cache);
        }
    }
    if (retired) {
        if (frame->defer) frame->defer(frame->user, destroy_resources, retired);
        else destroy_resources(retired);
    }
    free(frame->picks);
    free(frame->resources);
    free(frame->commands);
    free(frame);
}

const uint32_t *gpu_frame_surfaces(const struct gpu_frame *frame, size_t *count) {
    *count = frame->surface_count;
    return frame->surfaces;
}

const struct gpu_pick *gpu_frame_picks(const struct gpu_frame *frame, size_t *count) {
    *count = frame->pick_count;
    return frame->picks;
}

static struct resource *output(const struct gpu_frame *f) {
    return f->passes[f->pass_count - 1].target;
}

int gpu_frame_width(const struct gpu_frame *f) {
    return output(f)->width;
}
int gpu_frame_height(const struct gpu_frame *f) {
    return output(f)->height;
}

/* Packet fields are little-endian words, blobs padded to a word boundary.
 * The wire buffer need not be aligned. The copied command tail is aligned. */
struct reader {
    const unsigned char *bytes;
    size_t remaining;
    bool failed;
    uint32_t triangles, picked;
};

static const void *take(struct reader *r, size_t n) {
    const void *data = r->bytes;
    if (n > r->remaining) {
        r->failed = true;
        return NULL;
    }
    r->remaining -= n;
    r->bytes += n;
    return data;
}

static uint32_t word(struct reader *r) {
    uint32_t x;
    const void *p = take(r, 4);
    if (!p) return 0;
    memcpy(&x, p, 4);
    return x;
}

static const void *blob(struct reader *r, uint32_t *size) {
    *size = word(r);
    if (!*size || *size > GPU_PACKET_MAX) return NULL;
    return take(r, (*size + 3u) & ~3u);
}

static const char *text(struct reader *r, uint32_t limit, uint32_t *size) {
    const char *s = blob(r, size);
    if (!s || *size < 2 || *size > limit || s[*size - 1] || memchr(s, 0, *size - 1)) return NULL;
    return s;
}

static bool floats(struct reader *r, float *out, unsigned n) {
    const void *data = take(r, n * sizeof(float));
    if (!data) return false;
    memcpy(out, data, n * sizeof(float));
    for (unsigned i = 0; i < n; i++)
        if (!isfinite(out[i])) return false;
    return true;
}

static bool extent(uint32_t width, uint32_t height) {
    return width && height && width <= 8192 && height <= 8192;
}

static uint32_t max_index(const struct resource *r, unsigned first, unsigned count) {
    uint32_t last = 0;
    for (unsigned i = first; i < first + count; i++) {
        uint32_t index = r->kind == INDEX16 ? ((uint16_t *)r->data)[i] : ((uint32_t *)r->data)[i];
        last = MAX(index, last);
    }
    return last;
}

static struct resource *decode_resource(struct reader *r, const struct gpu_frame *previous) {
    uint32_t kind = word(r);
    if (kind == REUSE) {
        uint32_t slot = word(r);
        if (!previous || slot >= previous->resource_count) return NULL;
        struct resource *resource = previous->resources[slot];
        resource->refs++;
        return resource;
    }
    if (kind >= TARGET) return NULL;
    struct resource *res = xcalloc(1, sizeof *res);
    res->refs = 1;
    res->kind = kind;
    if (kind == PROGRAM) {
        uint32_t a, b;
        const char *vertex = text(r, MAX_SOURCE, &a);
        const char *fragment = text(r, MAX_SOURCE, &b);
        if (!vertex || !fragment) goto invalid;
        res->length = a + b;
        res->fragment = a;
        res->data = xmalloc(a + b);
        memcpy(res->data, vertex, a);
        memcpy((char *)res->data + a, fragment, b);
    } else {
        if (pixel_texture(kind)) {
            res->width = word(r);
            res->height = word(r);
            if (!extent(res->width, res->height)) goto invalid;
            if (kind == RGBA32F_ARRAY) {
                res->layers = word(r);
                if (!res->layers || res->layers > 256) goto invalid;
            }
        }
        const void *data = blob(r, &res->length);
        if (!data || res->length % (kind == INDEX16 ? 2 : 4)) goto invalid;
        if (res->width) {
            uint64_t bytes = res->layers ? 16 * res->layers : 4;
            if (res->length != bytes * res->width * res->height) goto invalid;
        }
        res->data = xmalloc(res->length);
        memcpy(res->data, data, res->length);
        /* Pay for validation only on upload, even with many draws of a mesh. */
        if (kind == FLOATS || kind == RGBA32F_ARRAY) {
            const float *values = res->data;
            for (unsigned i = 0; i < res->length / 4; i++)
                if (!isfinite(values[i])) goto invalid;
        } else if (kind == INDEX16 || kind == INDEX32) {
            unsigned n = res->length / (kind == INDEX16 ? 2 : 4);
            res->max_index = max_index(res, 0, n);
        }
    }
    return res;
invalid:
    free(res->data);
    free(res);
    return NULL;
}

static bool surface_slot(struct gpu_frame *f, uint32_t id, uint32_t *slot) {
    if (!id) return false;
    for (unsigned i = 0; i < f->surface_count; i++) {
        if (f->surfaces[i] == id) {
            *slot = i;
            return true;
        }
    }
    if (f->surface_count == GPU_SURFACE_MAX) return false;
    *slot = f->surface_count;
    f->surfaces[f->surface_count++] = id;
    return true;
}

static bool decode_pick(struct reader *r, struct gpu_frame *f, const struct gpu_frame *previous,
                        const struct draw *d) {
    if (!f->picks) f->picks = xcalloc(f->passes[f->pass_count - 1].count, sizeof *f->picks);
    struct gpu_pick *p = &f->picks[f->pick_count];
    uint32_t pos = word(r), uv = word(r);
    p->surface = word(r);
    p->id = word(r);
    r->picked += d->count / 3;
    if (r->picked > MAX_PICK_TRIANGLES || d->instances != 1 || !floats(r, p->matrix, 16) ||
        pos >= d->attribute_count || d->attributes[pos].size != 3 || d->attributes[pos].divisor ||
        uv > d->attribute_count)
        return false;
    p->positions = d->attributes[pos].buffer->data;
    if (uv) {
        const struct attribute *a = &d->attributes[uv - 1];
        if (a->size != 2 || a->divisor) return false;
        p->uv = a->buffer->data;
    }
    if (p->surface) {
        uint32_t slot;
        if (!uv || !surface_slot(f, p->surface, &slot)) return false;
    }
    if (d->indices) {
        p->indices = d->indices->data;
        p->index_size = d->indices->kind == INDEX16 ? 2 : 4;
    }
    p->first = d->first;
    p->count = d->count;
    p->cull = d->flags & CULL;
    p->depth_test = d->flags & DEPTH_TEST;
    p->depth_write = d->flags & DEPTH_WRITE;
    struct bounds_cache *cache = NULL;
    if (previous && f->pick_count < previous->pick_count) {
        const struct gpu_pick *old = &previous->picks[f->pick_count];
        if (old->positions == p->positions && old->indices == p->indices &&
            old->first == p->first && old->count == p->count)
            cache = (struct bounds_cache *)old->bounds;
    }
    if (!cache) cache = xcalloc(1, sizeof *cache);
    cache->refs++;
    p->bounds = &cache->data;
    f->pick_count++;
    return true;
}

static bool decode_draw(struct reader *r, struct gpu_frame *f, const struct gpu_frame *previous,
                        unsigned pass, struct draw *d) {
    uint32_t program = word(r);
    d->flags = word(r);
    d->first = word(r);
    d->count = word(r);
    d->instances = word(r);
    uint32_t index = word(r);
    d->attribute_count = word(r);
    d->uniform_count = word(r);
    d->block_count = word(r);
    d->texture_count = word(r);
    if (r->failed || program >= f->resource_count || f->resources[program]->kind != PROGRAM ||
        (d->flags & ~127u) || (d->flags & CULL) > GPU_CULL_FRONT || index > f->resource_count ||
        d->attribute_count > MAX_ATTRIBUTES || d->uniform_count > 256 ||
        d->block_count > MAX_BLOCKS || d->texture_count > MAX_TEXTURES || !d->instances ||
        !d->count || d->count % 3 || d->first > INT32_MAX || d->count > INT32_MAX - d->first ||
        (uint64_t)(d->count / 3) * d->instances > MAX_TRIANGLES - r->triangles)
        return false;
    r->triangles += (d->count / 3) * d->instances;
    f->max_textures = MAX(f->max_textures, d->texture_count);
    f->max_blocks = MAX(f->max_blocks, d->block_count);
    d->program = f->resources[program];
    uint32_t last = d->first + d->count - 1;
    if (index) {
        struct resource *indices = d->indices = f->resources[index - 1];
        if ((indices->kind != INDEX16 && indices->kind != INDEX32) ||
            last >= indices->length / (indices->kind == INDEX16 ? 2 : 4))
            return false;
        last = indices->max_index;
    }
    for (unsigned i = 0; i < d->attribute_count; i++) {
        struct attribute *a = &d->attributes[i];
        uint32_t slot = word(r);
        a->size = word(r);
        a->divisor = word(r);
        if (slot >= f->resource_count || !a->size || a->size > 4) return false;
        a->buffer = f->resources[slot];
        if (a->buffer->kind != FLOATS || a->buffer->length % (a->size * 4)) return false;
        uint32_t limit = a->buffer->length / (4 * a->size);
        /* One index buffer may contain several meshes with distinct attributes. */
        if (index && !a->divisor && last >= limit) last = max_index(d->indices, d->first, d->count);
        if ((a->divisor ? (d->instances - 1) / a->divisor : last) >= limit) return false;
    }
    unsigned n = d->uniform_count + d->block_count;
    if (n) d->args = xcalloc(n, sizeof *d->args);
    for (unsigned i = 0; i < n; i++) {
        struct argument *a = &d->args[i];
        uint32_t length;
        a->name = text(r, MAX_NAME, &length);
        a->data = blob(r, &a->length);
        if (!a->name || !a->data || a->length % 4 || a->length > 65536) return false;
        if (i >= d->uniform_count) {
            f->passes[pass].blocks++;
            f->passes[pass].block_bytes += a->length;
        } else {
            if (a->length > 16 && a->length != 36 && a->length != 64) return false;
            for (unsigned j = 0; j < a->length / 4; j++)
                if (!isfinite(((const float *)a->data)[j])) return false;
        }
    }
    for (unsigned i = 0; i < d->texture_count; i++) {
        struct texture *t = &d->textures[i];
        uint32_t length;
        t->name = text(r, MAX_NAME, &length);
        t->source = word(r);
        t->index = word(r);
        if (!t->name) return false;
        switch (t->source) {
        case SURFACE_TEXTURE:
            if (!surface_slot(f, t->index, &t->index)) return false;
            break;
        case PASS_TEXTURE:
            if (t->index >= pass) return false;
            break;
        case PIXEL_TEXTURE:
            if (t->index >= f->resource_count || !pixel_texture(f->resources[t->index]->kind))
                return false;
            if (f->resources[t->index]->layers) f->array_units |= 1u << i;
            break;
        default: return false;
        }
    }
    return !r->failed &&
           (!(d->flags & PICK) || (pass + 1 == f->pass_count && decode_pick(r, f, previous, d)));
}

struct gpu_frame *gpu_frame_decode(const void *bytes, size_t length, struct gpu_frame *previous,
                                   gpu_defer_fn defer, void *user, char *error, size_t error_size) {
    static uint64_t next_snapshot;
    struct reader r = {bytes, length};
    if (error_size) error[0] = 0;
    if (!bytes || length < 20 || length > GPU_PACKET_MAX || word(&r) != 0x31555047) {
        snprintf(error, error_size, "Invalid GPU1 packet size or magic.");
        return NULL;
    }
    uint32_t serial = word(&r), base = word(&r), resources = word(&r), passes = word(&r);
    if (!serial || resources > MAX_RESOURCES || !passes || passes > MAX_PASSES ||
        (base && (!previous || previous->serial != base))) {
        snprintf(error, error_size, "Invalid GPU resource count, pass count or previous snapshot.");
        return NULL;
    }
    struct gpu_frame *f = xcalloc(1, sizeof *f);
    f->refs = 1;
    f->serial = serial;
    f->snapshot = ++next_snapshot;
    f->defer = defer;
    f->user = user;
    f->resource_count = resources;
    f->pass_count = passes;
    if (resources) f->resources = xcalloc(resources, sizeof *f->resources);
    size_t resident = 0;
    for (unsigned i = 0; i < resources; i++) {
        struct resource *res = f->resources[i] = decode_resource(&r, base ? previous : NULL);
        if (res && res->refs > 1) f->reused++;
        if (!res || r.failed || (resident += res->length) > GPU_PACKET_MAX) {
            snprintf(error, error_size, "Invalid or oversized GPU resource %u.", i);
            goto fail;
        }
    }
    /* Retain only the changing commands. Large immutable resources have their
     * own storage and outlive any particular snapshot using them. */
    if (r.remaining < 28 * passes) goto bad_pass;
    f->commands = xmalloc(r.remaining);
    memcpy(f->commands, r.bytes, r.remaining);
    r.bytes = f->commands;
    unsigned pixels = 0, draws = 0;
    for (unsigned i = 0; i < passes; i++) {
        struct pass *p = &f->passes[i];
        uint32_t width = word(&r), height = word(&r);
        if (!extent(width, height) || (pixels += width * height) > MAX_PIXELS ||
            !floats(&r, p->clear, 4))
            goto bad_pass;
        uint32_t count = word(&r);
        if (r.failed || count > MAX_DRAWS - draws) goto bad_pass;
        draws += count;
        struct resource *target =
            previous && i < previous->pass_count ? previous->passes[i].target : NULL;
        if (!target || target->width != width || target->height != height) {
            target = xcalloc(1, sizeof *target);
            target->kind = TARGET;
            target->width = width;
            target->height = height;
        }
        p->target = target;
        target->refs++;
        p->count = count;
        if (count) p->draws = xcalloc(count, sizeof *p->draws);
        for (unsigned j = 0; j < count; j++)
            if (!decode_draw(&r, f, previous, i, &p->draws[j])) {
                snprintf(error, error_size, "Invalid GPU pass %u draw %u or geometry bounds.", i,
                         j);
                goto fail;
            }
    }
    if (!r.remaining && !r.failed) return f;
bad_pass:
    snprintf(error, error_size, "Invalid GPU pass dimensions, draw count or packet length.");
fail:
    gpu_frame_unref(f);
    return NULL;
}

/* Optional telemetry. Samples belong to earlier frames and are collected
 * only when already available. Never wait for the GPU or schedule a frame
 * just for a measurement. */
struct timer {
    PFNGLGETQUERYOBJECTUI64VEXTPROC result;
    GLuint queries[8];
    uint64_t snapshots[8];
    unsigned head, pending;
    uint64_t epoch;
};

static void timer_destroy(struct timer *timer) {
    if (!timer) return;
    if (timer->result) glDeleteQueries(ARRAY_LENGTH(timer->queries), timer->queries);
    free(timer);
}

static bool timer_begin(struct target *target, uint64_t snapshot, uint64_t *sample, double *us) {
    if (!target) return false;
    if (!target->timer) {
        struct timer *t = target->timer = xcalloc(1, sizeof *t);
        /* Match the compositor's driver exclusion for timer queries. */
        const char *extensions = (const char *)glGetString(GL_EXTENSIONS);
        const char *vendor = (const char *)glGetString(GL_VENDOR);
        if (extensions && strstr(extensions, "GL_EXT_disjoint_timer_query") &&
            !(vendor && strstr(vendor, "freedreno")))
            t->result =
                (PFNGLGETQUERYOBJECTUI64VEXTPROC)eglGetProcAddress("glGetQueryObjectui64vEXT");
        if (t->result) glGenQueries(ARRAY_LENGTH(t->queries), t->queries);
    }
    struct timer *t = target->timer;
    if (!t->result) return false;
    unsigned slots = ARRAY_LENGTH(t->queries);
    if (t->pending) {
        GLuint available;
        glGetQueryObjectuiv(t->queries[t->head], GL_QUERY_RESULT_AVAILABLE, &available);
        if (available) {
            GLuint64 ns;
            t->result(t->queries[t->head], GL_QUERY_RESULT, &ns);
            *us = ns / 1000.0;
            *sample = t->snapshots[t->head];
            t->head = (t->head + 1) % slots;
            t->pending--;
        }
    }
    /* Reading the flag clears it for all targets on the context. */
    static _Thread_local uint64_t epoch;
    GLint disjoint, active;
    glGetIntegerv(GL_GPU_DISJOINT_EXT, &disjoint);
    if (disjoint) epoch++;
    if (t->epoch != epoch) {
        t->epoch = epoch;
        *us = -1;
        *sample = 0;
        t->head = t->pending = 0;
    }
    glGetQueryiv(GL_TIME_ELAPSED_EXT, GL_CURRENT_QUERY, &active);
    if (active || t->pending == slots) return false;
    unsigned slot = (t->head + t->pending++) % slots;
    t->snapshots[slot] = snapshot;
    glBeginQuery(GL_TIME_ELAPSED_EXT, t->queries[slot]);
    return true;
}

struct counters {
    unsigned uploads, programs;
    size_t bytes, blocks;
};

/* Called only on the context thread. Count actual uploads at the GLES calls,
 * not declarations, which can be hidden, redundant or optimized away. */
static _Thread_local struct counters *trace;

static void report(const struct gpu_frame *f, double start, uint64_t sample, double us) {
    size_t resident = 0, targets = 0;
    unsigned draws = 0;
    for (unsigned i = 0; i < f->resource_count; i++) resident += f->resources[i]->length;
    for (unsigned i = 0; i < f->pass_count; i++) {
        const struct pass *pass = &f->passes[i];
        draws += pass->count;
        targets += pass->target->width * pass->target->height * 8;
    }
    fprintf(stderr,
            "gpu: snapshot=%" PRIu64 " serial=%u cache=0 passes=%u draws=%u reused=%u "
            "resources=%u uploads=%u upload_bytes=%zu programs=%u block_bytes=%zu "
            "resident_bytes=%zu target_bytes=%zu cpu_us=%.2f sample=%" PRIu64 " gpu_us=%.2f\n",
            f->snapshot, f->serial, f->pass_count, draws, f->reused, f->resource_count,
            trace->uploads, trace->bytes, trace->programs, trace->blocks, resident, targets,
            (now_seconds() - start) * 1e6, sample, us);
}

/* GLES 3 execution. */
static bool compile(GLuint program, GLenum kind, const char *source, char *error, size_t size) {
    GLuint shader = glCreateShader(kind);
    if (!shader) return false;
    glShaderSource(shader, 1, &source, NULL);
    glCompileShader(shader);
    GLint ok = 0;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &ok);
    if (ok) glAttachShader(program, shader);
    else if (size) glGetShaderInfoLog(shader, size, NULL, error);
    glDeleteShader(shader);
    return ok;
}

static int uniform_bytes(GLenum type) {
    switch (type) {
    case GL_FLOAT: return 4;
    case GL_FLOAT_VEC2: return 8;
    case GL_FLOAT_VEC3: return 12;
    case GL_FLOAT_VEC4:
    case GL_FLOAT_MAT2: return 16;
    case GL_FLOAT_MAT3: return 36;
    case GL_FLOAT_MAT4: return 64;
    case GL_SAMPLER_2D:
    case GL_SAMPLER_2D_ARRAY: return 0;
    default: return -1;
    }
}

/* Reflect once. Require all linked inputs on every draw so a missing value
 * cannot sample a compositor-owned texture or inherit an earlier draw's UBO. */
static bool reflect(struct resource *res, GLuint program, char *error, size_t size) {
    /* Attributes are supplied by location, so shader-generated attribute names
     * may be longer than the packet's named inputs. A truncated name can
     * silently hide a required location or alias another binding. */
    GLint capacity, n, count;
    glGetProgramiv(program, GL_ACTIVE_ATTRIBUTE_MAX_LENGTH, &capacity);
    capacity = MAX(capacity, MAX_NAME + 1);
    char *name = xmalloc(capacity);
    GLsizei length;
    GLenum type;
    glGetProgramiv(program, GL_ACTIVE_ATTRIBUTES, &n);
    for (GLint i = 0; i < n; i++) {
        glGetActiveAttrib(program, i, capacity, NULL, &count, &type, name);
        GLint location = glGetAttribLocation(program, name);
        if (location < 0) continue;
        if (count != 1 || (type != GL_FLOAT && type != GL_FLOAT_VEC2 && type != GL_FLOAT_VEC3 &&
                           type != GL_FLOAT_VEC4))
            goto unsupported;
        res->required_attributes = MAX(res->required_attributes, (unsigned)location + 1);
    }
    glGetProgramiv(program, GL_ACTIVE_UNIFORMS, &n);
    for (GLuint i = 0; i < (GLuint)n; i++) {
        GLint block;
        glGetActiveUniformsiv(program, 1, &i, GL_UNIFORM_BLOCK_INDEX, &block);
        if (block != -1) continue;
        glGetActiveUniform(program, i, capacity, &length, &count, &type, name);
        if (length >= MAX_NAME) goto unsupported;
        GLint location = glGetUniformLocation(program, name);
        int bytes = uniform_bytes(type);
        if (location < 0 || count != 1 || bytes < 0) goto unsupported;
        struct binding *binding = vec_push(&res->bindings);
        *binding = (struct binding){xstrdup(name), location, bytes, type, -1};
    }
    glGetProgramiv(program, GL_ACTIVE_UNIFORM_BLOCKS, &n);
    for (GLint i = 0; i < n; i++) {
        glGetActiveUniformBlockName(program, i, capacity, &length, name);
        if (length >= MAX_NAME || i >= MAX_BLOCKS) goto unsupported;
        GLint bytes;
        glGetActiveUniformBlockiv(program, i, GL_UNIFORM_BLOCK_DATA_SIZE, &bytes);
        glUniformBlockBinding(program, i, i);
        struct binding *binding = vec_push(&res->bindings);
        *binding = (struct binding){xstrdup(name), i, bytes, 0};
    }
    free(name);
    return true;
unsupported:
    snprintf(error, size, "Unsupported GPU shader input %.128s.", name);
    free(name);
    return false;
}

static bool link_program(struct resource *res, char *error, size_t size) {
    if (res->name) return true;
    if (res->failure) {
        snprintf(error, size, "%s", res->failure);
        return false;
    }
    GLuint program = glCreateProgram();
    if (!program) return false;
    if (!compile(program, GL_VERTEX_SHADER, res->data, error, size) ||
        !compile(program, GL_FRAGMENT_SHADER, (const char *)res->data + res->fragment, error, size))
        goto fail;
    glLinkProgram(program);
    GLint ok = 0;
    glGetProgramiv(program, GL_LINK_STATUS, &ok);
    if (!ok) {
        if (size) glGetProgramInfoLog(program, size, NULL, error);
        goto fail;
    }
    vec_init(&res->bindings, sizeof(struct binding));
    if (!reflect(res, program, error, size)) {
        free_bindings(res);
        goto fail;
    }
    if (trace) trace->programs++;
    res->name = program;
    return true;
fail:
    /* A new source gets a new resource. Do not recompile a broken shader
     * on every client repaint while waiting for that replacement. */
    res->failure = xstrdup(size && error[0] ? error : "GPU program compilation failed.");
    glDeleteProgram(program);
    return false;
}

static bool bind_target(struct resource *res) {
    if (res->target) {
        render_target_bind(res->target->color, NULL);
        return true;
    }

    GLint max_texture, max_depth;
    glGetIntegerv(GL_MAX_TEXTURE_SIZE, &max_texture);
    glGetIntegerv(GL_MAX_RENDERBUFFER_SIZE, &max_depth);
    unsigned limit = MIN(max_texture, max_depth);
    if (res->width > limit || res->height > limit) return false;
    struct target *t = xcalloc(1, sizeof *t);
    glActiveTexture(GL_TEXTURE0);
    t->color = render_target_create(res->width, res->height, false);
    if (!t->color) goto fail;
    render_target_bind(t->color, NULL);
    glGenRenderbuffers(1, &t->depth);
    glBindRenderbuffer(GL_RENDERBUFFER, t->depth);
    glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, res->width, res->height);
    glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, t->depth);
    /* Sample external client textures without changing their parameters. */
    glGenSamplers(1, &t->sampler);
    glSamplerParameteri(t->sampler, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glSamplerParameteri(t->sampler, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glSamplerParameteri(t->sampler, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glSamplerParameteri(t->sampler, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    if (!t->depth || !t->sampler ||
        glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE)
        goto fail;
    /* The attachments never change. Publish only a complete target so a
     * transient allocation failure does not poison later snapshots. */
    res->target = t;
    return true;
fail:
    destroy_target(t);
    return false;
}

static bool bind_buffer(struct resource *res, GLenum target) {
    if (res->name) {
        glBindBuffer(target, res->name);
        return true;
    }
    glGenBuffers(1, &res->name);
    if (!res->name) return false;
    glBindBuffer(target, res->name);
    glBufferData(target, res->length, res->data, GL_STATIC_DRAW);
    if (trace) {
        trace->uploads++;
        trace->bytes += res->length;
    }
    if (glGetError() == GL_NO_ERROR) return true;
    glDeleteBuffers(1, &res->name);
    res->name = 0;
    return false;
}

static GLuint texture_name(const struct gpu_frame *frame, const struct texture *t,
                           struct target *target, const unsigned *textures) {
    if (t->source == PASS_TEXTURE) return frame->passes[t->index].target->target->color->texture;
    if (t->source == SURFACE_TEXTURE) {
        if (textures && textures[t->index]) return textures[t->index];
        static const uint32_t clear;
        if (!target->transparent) target->transparent = gl_create_texture(1, 1, &clear, GL_RGBA);
        return target->transparent;
    }
    struct resource *r = frame->resources[t->index];
    if (!r->name) {
        GLint limit;
        glGetIntegerv(GL_MAX_TEXTURE_SIZE, &limit);
        if (r->width > (unsigned)limit || r->height > (unsigned)limit) return 0;
        if (r->layers) {
            glGetIntegerv(GL_MAX_ARRAY_TEXTURE_LAYERS, &limit);
            if (r->layers > (unsigned)limit) return 0;
        }
        glGenTextures(1, &r->name);
        if (!r->name) return 0;
        if (trace) {
            trace->uploads++;
            trace->bytes += r->length;
        }
        if (r->layers) {
            /* RGBA32F data textures use exact texels. Linear filtering is
             * optional for floating point formats even on GLES 3. */
            glBindTexture(GL_TEXTURE_2D_ARRAY, r->name);
            glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
            glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
            glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
            glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
            glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MAX_LEVEL, 0);
            glTexImage3D(GL_TEXTURE_2D_ARRAY, 0, GL_RGBA32F, r->width, r->height, r->layers, 0,
                         GL_RGBA, GL_FLOAT, r->data);
        } else {
            bool half = r->kind == RG16F;
            glBindTexture(GL_TEXTURE_2D, r->name);
            glTexImage2D(GL_TEXTURE_2D, 0, half ? GL_RG16F : GL_RGBA8, r->width, r->height, 0,
                         half ? GL_RG : GL_RGBA, half ? GL_HALF_FLOAT : GL_UNSIGNED_BYTE, r->data);
        }
        if (glGetError() != GL_NO_ERROR) {
            glDeleteTextures(1, &r->name);
            r->name = 0;
        }
    }
    return r->name;
}

/* Stream all std140 blocks in one mapping per pass. Invalidating the
 * previous store lets the driver finish older draws without waiting.
 * Each aligned range exposes only the declared payload. */
static bool upload_blocks(const struct pass *pass, struct target *target) {
    if (!pass->block_bytes && !target->capacity) return true;
    if (!target->blocks) {
        glGetIntegerv(GL_UNIFORM_BUFFER_OFFSET_ALIGNMENT, &target->alignment);
        glGenBuffers(1, &target->blocks);
    }
    if (!target->blocks || target->alignment <= 0) return false;
    /* Reserve at most one alignment gap per block. The packet limit
     * bounds payload bytes. Bound padding as well on unusual drivers. */
    uint64_t alignment = target->alignment;
    uint64_t bytes = pass->block_bytes + (alignment - 1) * pass->blocks;
    if (bytes > 2 * GPU_PACKET_MAX) return false;
    glBindBuffer(GL_UNIFORM_BUFFER, target->blocks);
    /* Release oversized stores when a complex scene gives way to a small
     * one, while allowing modest changes to the set of visible meshes. */
    if (bytes > target->capacity || bytes < target->capacity / 2) {
        glBufferData(GL_UNIFORM_BUFFER, bytes, NULL, GL_STREAM_DRAW);
        if (glGetError() != GL_NO_ERROR) return false;
        target->capacity = bytes;
    }
    if (!bytes) return true;
    char *dst = glMapBufferRange(GL_UNIFORM_BUFFER, 0, bytes,
                                 GL_MAP_WRITE_BIT | GL_MAP_INVALIDATE_BUFFER_BIT);
    if (!dst) return false;
    size_t offset = 0;
    for (unsigned i = 0; i < pass->count; i++) {
        const struct draw *d = pass->draws + i;
        for (unsigned j = 0; j < d->block_count; j++) {
            struct argument *b = &d->args[d->uniform_count + j];
            offset = (offset + alignment - 1) / alignment * alignment;
            b->offset = offset;
            memcpy(dst + offset, b->data, b->length);
            offset += b->length;
        }
    }
    if (trace) trace->blocks += pass->block_bytes;
    return glUnmapBuffer(GL_UNIFORM_BUFFER);
}

static bool bind_argument(const struct draw *d, struct target *target, const struct binding *b) {
    unsigned begin = b->type ? 0 : d->uniform_count;
    unsigned end = d->uniform_count + (b->type ? 0 : d->block_count);
    for (unsigned i = begin; i < end; i++) {
        const struct argument *a = &d->args[i];
        if (strcmp(a->name, b->name)) continue;
        GLint location = b->location;
        if (!b->type) {
            if (a->length < (unsigned)b->bytes || (unsigned)location >= d->block_count)
                return false;
            glBindBufferRange(GL_UNIFORM_BUFFER, location, target->blocks, a->offset, a->length);
            return true;
        }
        if (a->length != (unsigned)b->bytes) return false;
        switch (b->type) {
        case GL_FLOAT: glUniform1fv(location, 1, a->data); break;
        case GL_FLOAT_VEC2: glUniform2fv(location, 1, a->data); break;
        case GL_FLOAT_VEC3: glUniform3fv(location, 1, a->data); break;
        case GL_FLOAT_VEC4: glUniform4fv(location, 1, a->data); break;
        case GL_FLOAT_MAT2: glUniformMatrix2fv(location, 1, GL_FALSE, a->data); break;
        case GL_FLOAT_MAT3: glUniformMatrix3fv(location, 1, GL_FALSE, a->data); break;
        case GL_FLOAT_MAT4: glUniformMatrix4fv(location, 1, GL_FALSE, a->data); break;
        default: return false;
        }
        return true;
    }
    return false;
}

static void enable(GLenum capability, bool on) {
    if (on) glEnable(capability);
    else glDisable(capability);
}

/* Texture units belong to the context, unlike uniform values which belong
 * to a program. Only reuse a binding within one uninterrupted pass. */
struct pass_state {
    struct target *target;
    const unsigned *surfaces;
    const struct draw *previous;
    const struct texture *bound[MAX_TEXTURES];
};

static bool bind_sampler(const struct gpu_frame *f, struct pass_state *state, const struct draw *d,
                         struct binding *b) {
    for (unsigned i = 0; i < d->texture_count; i++) {
        const struct texture *t = &d->textures[i];
        if (strcmp(t->name, b->name)) continue;
        bool array = t->source == PIXEL_TEXTURE && f->resources[t->index]->layers;
        if (array != (b->type == GL_SAMPLER_2D_ARRAY)) return false;
        const struct texture *bound = state->bound[i];
        if (!bound || bound->source != t->source || bound->index != t->index) {
            glActiveTexture(GL_TEXTURE0 + i);
            GLuint name = texture_name(f, t, state->target, state->surfaces);
            if (!name) return false;
            glBindSampler(i, array ? 0 : state->target->sampler);
            glBindTexture(array ? GL_TEXTURE_2D_ARRAY : GL_TEXTURE_2D, name);
            state->bound[i] = t;
        }
        if (b->unit != (GLint)i) {
            glUniform1i(b->location, i);
            b->unit = i;
        }
        return true;
    }
    return false;
}

static bool draw_mesh(const struct gpu_frame *f, struct pass_state *state, const struct draw *d,
                      char *error, size_t size) {
    const struct draw *previous = state->previous;
    if (!link_program(d->program, error, size)) return false;
    if (d->program->required_attributes > d->attribute_count) {
        snprintf(error, size, "GPU shader requires attribute location %u.",
                 d->program->required_attributes - 1);
        return false;
    }
    /* Only the preceding draw in this pass can leave reusable VAO, program
     * and pipeline state. Check all inputs even when reusing a layout. */
    if (!previous || previous->program != d->program) glUseProgram(d->program->name);
    unsigned enabled = previous ? previous->attribute_count : 0;
    for (unsigned i = 0; i < d->attribute_count; i++) {
        const struct attribute *a = &d->attributes[i];
        const struct attribute *before = i < enabled ? &previous->attributes[i] : NULL;
        if (!before || before->buffer != a->buffer || before->size != a->size) {
            if (!bind_buffer(a->buffer, GL_ARRAY_BUFFER)) return false;
            glVertexAttribPointer(i, a->size, GL_FLOAT, GL_FALSE, 0, NULL);
        }
        if (!before) glEnableVertexAttribArray(i);
        if (!before || before->divisor != a->divisor) glVertexAttribDivisor(i, a->divisor);
    }
    for (unsigned i = d->attribute_count; i < enabled; i++) glDisableVertexAttribArray(i);
    VEC_FOR(&d->program->bindings, struct binding, b) {
        bool sampler = b->type == GL_SAMPLER_2D || b->type == GL_SAMPLER_2D_ARRAY;
        bool ok = sampler ? bind_sampler(f, state, d, b) : bind_argument(d, state->target, b);
        if (!ok) {
            snprintf(error, size, "Missing or incompatible GPU binding %.128s.", b->name);
            return false;
        }
    }

    if (!previous || d->flags != previous->flags) {
        enable(GL_DEPTH_TEST, d->flags & DEPTH_TEST);
        glDepthMask((d->flags & DEPTH_WRITE) != 0);
        unsigned cull = d->flags & CULL;
        enable(GL_CULL_FACE, cull);
        if (cull) glCullFace(cull == GPU_CULL_BACK ? GL_BACK : GL_FRONT);
        unsigned blend = (d->flags & BLEND) >> 2;
        enable(GL_BLEND, blend);
        switch (blend) {
        case 1: glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA); break;
        case 2:
            glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE,
                                GL_ONE_MINUS_SRC_ALPHA);
            break;
        case 3: glBlendFunc(GL_ONE, GL_ONE); break;
        }
    }

    if (d->indices) {
        if ((!previous || previous->indices != d->indices) &&
            !bind_buffer(d->indices, GL_ELEMENT_ARRAY_BUFFER))
            return false;
        bool small = d->indices->kind == INDEX16;
        uintptr_t offset = (uintptr_t)d->first * (small ? 2 : 4);
        glDrawElementsInstanced(GL_TRIANGLES, d->count, small ? GL_UNSIGNED_SHORT : GL_UNSIGNED_INT,
                                (void *)offset, d->instances);
    } else glDrawArraysInstanced(GL_TRIANGLES, d->first, d->count, d->instances);
    state->previous = d;
    return true;
}

/* The ordinary renderer caches its program, vertex layout and scissor.
 * Isolate all mesh attributes in a VAO and restore the caller's state. */
struct saved_state {
    struct gl_binding binding;
    GLint read_framebuffer, renderbuffer, program, vao, array_buffer, block_buffer, active;
    GLint texture[MAX_TEXTURES], sampler[MAX_TEXTURES], block[MAX_BLOCKS];
    GLint array_texture[MAX_TEXTURES], image_height, skip_images;
    GLint64 block_offset[MAX_BLOCKS], block_size[MAX_BLOCKS];
    GLint depth_func, front, cull, src_rgb, dst_rgb, src_alpha, dst_alpha, eq_rgb, eq_alpha;
    GLint unpack_alignment, unpack_buffer, row_length, skip_pixels, skip_rows;
    GLboolean depth_mask, depth_on, cull_on, scissor_on, blend_on, restart;
    GLboolean color_mask[4], discard, offset;
    GLfloat clear[4], clear_depth, depth_range[2];
};

static void save_state(const struct gpu_frame *f, struct saved_state *s) {
    gl_save_binding(&s->binding);
    glGetIntegerv(GL_READ_FRAMEBUFFER_BINDING, &s->read_framebuffer);
    glGetIntegerv(GL_RENDERBUFFER_BINDING, &s->renderbuffer);
    glGetIntegerv(GL_CURRENT_PROGRAM, &s->program);
    glGetIntegerv(GL_VERTEX_ARRAY_BINDING, &s->vao);
    glGetIntegerv(GL_ARRAY_BUFFER_BINDING, &s->array_buffer);
    glGetIntegerv(GL_UNIFORM_BUFFER_BINDING, &s->block_buffer);
    glGetIntegerv(GL_ACTIVE_TEXTURE, &s->active);
    glGetIntegerv(GL_DEPTH_FUNC, &s->depth_func);
    glGetIntegerv(GL_FRONT_FACE, &s->front);
    glGetIntegerv(GL_CULL_FACE_MODE, &s->cull);
    glGetIntegerv(GL_BLEND_SRC_RGB, &s->src_rgb);
    glGetIntegerv(GL_BLEND_DST_RGB, &s->dst_rgb);
    glGetIntegerv(GL_BLEND_SRC_ALPHA, &s->src_alpha);
    glGetIntegerv(GL_BLEND_DST_ALPHA, &s->dst_alpha);
    glGetIntegerv(GL_BLEND_EQUATION_RGB, &s->eq_rgb);
    glGetIntegerv(GL_BLEND_EQUATION_ALPHA, &s->eq_alpha);
    glGetIntegerv(GL_UNPACK_ALIGNMENT, &s->unpack_alignment);
    glGetIntegerv(GL_PIXEL_UNPACK_BUFFER_BINDING, &s->unpack_buffer);
    glGetIntegerv(GL_UNPACK_ROW_LENGTH, &s->row_length);
    glGetIntegerv(GL_UNPACK_SKIP_PIXELS, &s->skip_pixels);
    glGetIntegerv(GL_UNPACK_SKIP_ROWS, &s->skip_rows);
    if (f->array_units) {
        glGetIntegerv(GL_UNPACK_IMAGE_HEIGHT, &s->image_height);
        glGetIntegerv(GL_UNPACK_SKIP_IMAGES, &s->skip_images);
    }
    glGetBooleanv(GL_DEPTH_WRITEMASK, &s->depth_mask);
    s->depth_on = glIsEnabled(GL_DEPTH_TEST);
    s->cull_on = glIsEnabled(GL_CULL_FACE);
    s->scissor_on = glIsEnabled(GL_SCISSOR_TEST);
    s->blend_on = glIsEnabled(GL_BLEND);
    s->restart = glIsEnabled(GL_PRIMITIVE_RESTART_FIXED_INDEX);
    s->discard = glIsEnabled(GL_RASTERIZER_DISCARD);
    s->offset = glIsEnabled(GL_POLYGON_OFFSET_FILL);
    glGetBooleanv(GL_COLOR_WRITEMASK, s->color_mask);
    glGetFloatv(GL_DEPTH_RANGE, s->depth_range);
    glGetFloatv(GL_COLOR_CLEAR_VALUE, s->clear);
    glGetFloatv(GL_DEPTH_CLEAR_VALUE, &s->clear_depth);
    for (unsigned i = 0; i < MAX(1u, f->max_textures); i++) {
        glActiveTexture(GL_TEXTURE0 + i);
        glGetIntegerv(GL_TEXTURE_BINDING_2D, &s->texture[i]);
        if (f->array_units & (1u << i))
            glGetIntegerv(GL_TEXTURE_BINDING_2D_ARRAY, &s->array_texture[i]);
        glGetIntegerv(GL_SAMPLER_BINDING, &s->sampler[i]);
    }
    for (unsigned i = 0; i < f->max_blocks; i++) {
        glGetIntegeri_v(GL_UNIFORM_BUFFER_BINDING, i, &s->block[i]);
        if (!s->block[i]) continue;
        glGetInteger64i_v(GL_UNIFORM_BUFFER_START, i, &s->block_offset[i]);
        glGetInteger64i_v(GL_UNIFORM_BUFFER_SIZE, i, &s->block_size[i]);
    }
}

static void restore_state(const struct gpu_frame *f, const struct saved_state *s) {
    gl_restore_binding(&s->binding);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, s->read_framebuffer);
    glBindRenderbuffer(GL_RENDERBUFFER, s->renderbuffer);
    glUseProgram(s->program);
    glBindVertexArray(s->vao);
    glBindBuffer(GL_ARRAY_BUFFER, s->array_buffer);
    for (unsigned i = 0; i < MAX(1u, f->max_textures); i++) {
        glActiveTexture(GL_TEXTURE0 + i);
        glBindTexture(GL_TEXTURE_2D, s->texture[i]);
        if (f->array_units & (1u << i)) glBindTexture(GL_TEXTURE_2D_ARRAY, s->array_texture[i]);
        glBindSampler(i, s->sampler[i]);
    }
    for (unsigned i = 0; i < f->max_blocks; i++) {
        if (s->block[i] && s->block_size[i])
            glBindBufferRange(GL_UNIFORM_BUFFER, i, s->block[i], s->block_offset[i],
                              s->block_size[i]);
        else glBindBufferBase(GL_UNIFORM_BUFFER, i, s->block[i]);
    }
    glBindBuffer(GL_UNIFORM_BUFFER, s->block_buffer);
    glActiveTexture(s->active);
    glDepthFunc(s->depth_func);
    glDepthMask(s->depth_mask);
    glFrontFace(s->front);
    glCullFace(s->cull);
    glBlendFuncSeparate(s->src_rgb, s->dst_rgb, s->src_alpha, s->dst_alpha);
    glBlendEquationSeparate(s->eq_rgb, s->eq_alpha);
    glPixelStorei(GL_UNPACK_ALIGNMENT, s->unpack_alignment);
    glPixelStorei(GL_UNPACK_ROW_LENGTH, s->row_length);
    glPixelStorei(GL_UNPACK_SKIP_PIXELS, s->skip_pixels);
    glPixelStorei(GL_UNPACK_SKIP_ROWS, s->skip_rows);
    if (f->array_units) {
        glPixelStorei(GL_UNPACK_IMAGE_HEIGHT, s->image_height);
        glPixelStorei(GL_UNPACK_SKIP_IMAGES, s->skip_images);
    }
    glBindBuffer(GL_PIXEL_UNPACK_BUFFER, s->unpack_buffer);
    glClearColor(s->clear[0], s->clear[1], s->clear[2], s->clear[3]);
    glClearDepthf(s->clear_depth);
    enable(GL_DEPTH_TEST, s->depth_on);
    enable(GL_CULL_FACE, s->cull_on);
    enable(GL_SCISSOR_TEST, s->scissor_on);
    enable(GL_BLEND, s->blend_on);
    enable(GL_PRIMITIVE_RESTART_FIXED_INDEX, s->restart);
    enable(GL_RASTERIZER_DISCARD, s->discard);
    enable(GL_POLYGON_OFFSET_FILL, s->offset);
    glColorMask(s->color_mask[0], s->color_mask[1], s->color_mask[2], s->color_mask[3]);
    glDepthRangef(s->depth_range[0], s->depth_range[1]);
}

unsigned gpu_frame_render(struct gpu_frame *frame, const unsigned *textures, uint64_t generation,
                          char *error, size_t error_size) {
    if (error_size) error[0] = 0;
    struct target *last = output(frame)->target;
    static _Thread_local int tracing = -1;
    if (tracing < 0) {
        const char *value = getenv("PROSCENIUM_TRACE_GPU");
        tracing = value && *value == '1';
    }
    if (last && last->snapshot == frame->snapshot && last->generation == generation) {
        if (tracing)
            fprintf(stderr, "gpu: snapshot=%" PRIu64 " serial=%u cache=1\n", frame->snapshot,
                    frame->serial);
        return last->color->texture;
    }
    const char *version = (const char *)glGetString(GL_VERSION);
    if (!version || strncmp(version, "OpenGL ES 3", 11)) {
        snprintf(error, error_size, "Native GPU drawing requires OpenGL ES 3.");
        return 0;
    }
    struct counters counts = {0};
    uint64_t sample = 0;
    double start = 0, us = -1;
    bool timing = false;
    if (tracing) {
        start = now_seconds();
        trace = &counts;
        timing = timer_begin(last, frame->snapshot, &sample, &us);
    }
    struct saved_state saved;
    save_state(frame, &saved);
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_PRIMITIVE_RESTART_FIXED_INDEX);
    glDisable(GL_RASTERIZER_DISCARD);
    glDisable(GL_POLYGON_OFFSET_FILL);
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    glDepthRangef(0, 1);
    glDepthFunc(GL_LEQUAL);
    glFrontFace(GL_CCW);
    glBlendEquation(GL_FUNC_ADD);
    glClearDepthf(1);
    glBindBuffer(GL_PIXEL_UNPACK_BUFFER, 0);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
    glPixelStorei(GL_UNPACK_ROW_LENGTH, 0);
    glPixelStorei(GL_UNPACK_SKIP_PIXELS, 0);
    glPixelStorei(GL_UNPACK_SKIP_ROWS, 0);
    if (frame->array_units) {
        glPixelStorei(GL_UNPACK_IMAGE_HEIGHT, 0);
        glPixelStorei(GL_UNPACK_SKIP_IMAGES, 0);
    }
    /* Attribute pointers retain VBO references. A single transient VAO
     * confines them to this submission even after an aborted draw. */
    GLuint texture = 0, vao = 0;
    glGenVertexArrays(1, &vao);
    if (!vao) {
        snprintf(error, error_size, "Cannot allocate GPU vertex array.");
        goto finish;
    }
    glBindVertexArray(vao);
    for (unsigned i = 0; i < frame->pass_count; i++) {
        struct pass *p = &frame->passes[i];
        if (!bind_target(p->target)) {
            snprintf(error, error_size, "Cannot allocate GPU pass %u color/depth targets (0x%x).",
                     i, glGetError());
            goto finish;
        }
        struct target *target = p->target->target;
        target->snapshot = 0;
        if (!upload_blocks(p, target)) {
            snprintf(error, error_size, "Cannot upload GPU pass %u uniform blocks (0x%x).", i,
                     glGetError());
            goto finish;
        }
        glDepthMask(GL_TRUE);
        glClearColor(p->clear[0], p->clear[1], p->clear[2], p->clear[3]);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        struct pass_state state = {.target = target, .surfaces = textures};
        for (unsigned j = 0; j < p->count; j++) {
            bool ok = draw_mesh(frame, &state, &p->draws[j], error, error_size);
            GLenum status = glGetError();
            if (!ok || status != GL_NO_ERROR) {
                if (error_size && !error[0])
                    snprintf(error, error_size, "GPU pass %u draw %u failed (0x%x).", i, j, status);
                goto finish;
            }
        }
        if (state.previous && i + 1 < frame->pass_count)
            for (unsigned j = 0; j < state.previous->attribute_count; j++)
                glDisableVertexAttribArray(j);
    }
    last = output(frame)->target;
    last->snapshot = frame->snapshot;
    last->generation = generation;
    texture = last->color->texture;
finish:
    glDeleteVertexArrays(1, &vao);
    restore_state(frame, &saved);
    if (timing) glEndQuery(GL_TIME_ELAPSED_EXT);
    if (tracing && texture) report(frame, start, sample, us);
    trace = NULL;
    return texture;
}
