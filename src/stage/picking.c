#include "stage/picking.h"

#include <float.h>
#include <math.h>

#include "core/util.h"
#include "render/gpu.h"

struct surface {
    double width, height;
};

struct sample {
    const struct gpu_pick *draw;
    double depth, u, v;
};

struct pick_view {
    unsigned refs;
    struct gpu_frame *frame;
    struct mat3 inverse;
    double width, height, radius;
    bool clipped, hidden;
    struct box clip;
    const struct box_clip *masks;
    struct idmap surfaces;
    /* All the UI hits over this viewport share a single ray test per point. */
    double x, y;
    struct sample hit;
};

struct pick_view *pick_view_create(struct gpu_frame *frame, struct mat3 inverse, double width,
                                   double height, double radius, const struct box *clip,
                                   const struct box_clip *masks) {
    if (!frame || !isfinite(width) || !isfinite(height) || width <= 0 || height <= 0) return NULL;
    size_t count;
    gpu_frame_picks(frame, &count);
    if (!count) return NULL;
    struct pick_view *view = xcalloc(1, sizeof *view);
    view->refs = 1;
    view->frame = gpu_frame_ref(frame);
    view->inverse = inverse;
    view->width = width;
    view->height = height;
    view->radius = radius;
    view->clipped = clip != NULL;
    if (clip) view->clip = *clip;
    view->masks = masks;
    view->x = NAN;
    idmap_init(&view->surfaces);
    return view;
}

struct pick_view *pick_view_ref(struct pick_view *view) {
    if (view) view->refs++;
    return view;
}

void pick_view_destroy(struct pick_view *view) {
    if (!view || --view->refs) return;
    size_t i = 0;
    int64_t key;
    void *value;
    while (idmap_next(&view->surfaces, &i, &key, &value)) free(value);
    idmap_finish(&view->surfaces);
    gpu_frame_unref(view->frame);
    free(view);
}

void pick_view_surface(struct pick_view *view, uint32_t id, double width, double height) {
    if (!view || !id || !isfinite(width) || !isfinite(height) || width <= 0 || height <= 0) return;
    struct surface *surface = idmap_get(&view->surfaces, id);
    if (!surface) {
        surface = xmalloc(sizeof *surface);
        idmap_put(&view->surfaces, id, surface);
    }
    *surface = (struct surface){width, height};
    view->x = NAN;
}

static uint32_t vertex(const struct gpu_pick *draw, uint32_t i) {
    i += draw->first;
    if (draw->index_size == 2) return ((const uint16_t *)draw->indices)[i];
    if (draw->index_size == 4) return ((const uint32_t *)draw->indices)[i];
    return i;
}

/* A hierarchy over contiguous runs in draw order. One bounds record per
 * 24 triangles and one per split, shared by frames with the same geometry.
 * Bounds stay in local space, so moving a camera never rebuilds them. */
#define LEAF_SIZE (24u * 3)
struct bounds {
    float low[3], high[3];
};

static void build_bounds(struct bounds *tree, const struct gpu_pick *draw, uint32_t first,
                         uint32_t leaves) {
    if (leaves == 1) {
        uint32_t end = MIN(first + LEAF_SIZE, draw->count);
        for (int k = 0; k < 3; k++) {
            tree->low[k] = FLT_MAX;
            tree->high[k] = -FLT_MAX;
        }
        for (uint32_t i = first; i < end; i++) {
            const float *p = draw->positions + 3 * vertex(draw, i);
            for (int k = 0; k < 3; k++) {
                if (p[k] < tree->low[k]) tree->low[k] = p[k];
                if (p[k] > tree->high[k]) tree->high[k] = p[k];
            }
        }
        return;
    }
    uint32_t left = leaves / 2;
    struct bounds *a = tree + 1, *b = tree + 2 * left;
    build_bounds(a, draw, first, left);
    build_bounds(b, draw, first + LEAF_SIZE * left, leaves - left);
    for (int k = 0; k < 3; k++) {
        tree->low[k] = MIN(a->low[k], b->low[k]);
        tree->high[k] = MAX(a->high[k], b->high[k]);
    }
}

struct ray {
    double x, y; /* normalized device coordinates, positive y upwards */
    double plane[2][4];
};

/* Outside a captured surface continue along the tangent of its nearest
 * projected edge. Linear continuation avoids a projective singularity when
 * the drag crosses the plane's horizon. */
struct edge {
    double distance, width, height;
    double u, v;
};

/* The ray is the intersection of X - xW = 0 and Y - yW = 0. A box
 * completely on one side of either plane cannot contain a hit. */
static double gap_squared(const struct bounds *bounds, const struct ray *ray,
                          const struct gpu_pick *draw, const struct edge *edge) {
    double gap = 0;
    for (int i = 0; i < 2; i++) {
        const double *p = ray->plane[i];
        double lo = p[3], hi = p[3];
        for (int k = 0; k < 3; k++) {
            double a = bounds->low[k] * p[k], b = bounds->high[k] * p[k];
            lo += MIN(a, b);
            hi += MAX(a, b);
        }
        if (hi < -1e-10 || lo > 1e-10) {
            if (!edge) return DBL_MAX;
            double d = MAX(lo, -hi) * (i ? edge->height : edge->width);
            gap += d * d;
        }
    }
    if (!gap) return 0;

    /* During a grab, prune by a lower bound on distance to the nearest
     * projected edge. Divide the two gaps by the largest possible W. */
    double w = draw->matrix[15];
    for (int k = 0; k < 3; k++) {
        double v = draw->matrix[4 * k + 3];
        w += v * (v < 0 ? bounds->low[k] : bounds->high[k]);
    }
    return w > 0 ? gap / (w * w) : DBL_MAX;
}

struct vertex {
    double x, y, z, w;
    const float *uv;
};

static struct vertex project(const struct gpu_pick *draw, uint32_t index) {
    const float *p = draw->positions + 3 * index, *m = draw->matrix;
    double x = p[0], y = p[1], z = p[2];
    return (struct vertex){
        x * m[0] + y * m[4] + z * m[8] + m[12],  x * m[1] + y * m[5] + z * m[9] + m[13],
        x * m[2] + y * m[6] + z * m[10] + m[14], x * m[3] + y * m[7] + z * m[11] + m[15],
        draw->uv ? draw->uv + 2 * index : NULL,
    };
}

/* Clip the outline before extending a drag. A near or far plane can cut
 * a new edge through a triangle even when no original edge is visible. */
static int clip_depth(struct vertex *out, const struct vertex *in, int count, int side) {
    int n = 0;
    for (int i = 0; i < count; i++) {
        struct vertex a = in[i ? i - 1 : count - 1], b = in[i];
        double da = a.w + side * a.z, db = b.w + side * b.z;
        if (da * db < 0) {
            double t = da / (da - db);
            out[n++] = (struct vertex){a.x + t * (b.x - a.x), a.y + t * (b.y - a.y),
                                       a.z + t * (b.z - a.z), a.w + t * (b.w - a.w), NULL};
        }
        if (db >= 0) out[n++] = b;
    }
    return n;
}

static void extend_edge(struct edge *best, const struct ray *ray, struct vertex a, struct vertex b,
                        struct mat3 map) {
    if (a.w <= 0 || b.w <= 0) return;
    double ax = a.x / a.w, ay = a.y / a.w;
    double dx = b.x / b.w - ax, dy = b.y / b.w - ay;
    double sx = dx * best->width, sy = dy * best->height;
    double length2 = sx * sx + sy * sy;
    if (!(length2 > 0)) return;
    double dot = (ray->x - ax) * best->width * sx + (ray->y - ay) * best->height * sy;
    double t = CLAMP(dot / length2, 0, 1);
    double x = ax + dx * t, y = ay + dy * t;
    sx = (ray->x - x) * best->width;
    sy = (ray->y - y) * best->height;
    double distance = sx * sx + sy * sy;
    if (!(distance < best->distance)) return;
    double j[4], u, v;
    mat3_apply(map, x, y, &u, &v);
    mat3_jacobian(map, x, y, j);
    best->distance = distance;
    best->u = u + j[0] * (ray->x - x) + j[2] * (ray->y - y);
    best->v = v + j[1] * (ray->x - x) + j[3] * (ray->y - y);
}

static void extend_triangle(struct edge *edge, const struct ray *ray, struct vertex a,
                            struct vertex b, struct vertex c, double w) {
    struct mat3 p = {a.x / w, a.y / w, b.x / w, b.y / w, c.x / w,
                     c.y / w, a.w / w, b.w / w, c.w / w};
    struct mat3 inverse;
    if (!mat3_invert(p, &inverse)) return;
    struct mat3 uv = {a.uv[0], a.uv[1], b.uv[0], b.uv[1], c.uv[0], c.uv[1], 1, 1, 1};
    struct mat3 map = mat3_multiply(uv, inverse);
    if (fabs(a.z) <= a.w && fabs(b.z) <= b.w && fabs(c.z) <= c.w) {
        extend_edge(edge, ray, a, b, map);
        extend_edge(edge, ray, b, c, map);
        extend_edge(edge, ray, c, a, map);
        return;
    }
    /* Each plane adds at most one vertex to a convex polygon. */
    struct vertex near[4], visible[5];
    int n = clip_depth(near, (struct vertex[]){a, b, c}, 3, 1);
    n = clip_depth(visible, near, n, -1);
    for (int i = 0; i < n; i++) extend_edge(edge, ray, visible[i], visible[(i + 1) % n], map);
}

static void triangle(const struct gpu_pick *draw, uint32_t offset, const struct ray *ray,
                     struct sample *sample, struct edge *edge) {
    struct vertex a = project(draw, vertex(draw, offset));
    struct vertex b = project(draw, vertex(draw, offset + 1));
    struct vertex c = project(draw, vertex(draw, offset + 2));
    double w = MAX(a.w, MAX(b.w, c.w));
    if (!(w > 0)) return;

    /* At the hit, X - xW and Y - yW both vanish. Their cross product
     * gives unnormalized barycentric weights even for triangles crossing
     * the eye. Only off-edge drags need a full inverse. */
    double ax = a.x - ray->x * a.w, ay = a.y - ray->y * a.w;
    double bx = b.x - ray->x * b.w, by = b.y - ray->y * b.w;
    double cx = c.x - ray->x * c.w, cy = c.y - ray->y * c.w;
    double u = bx * cy - by * cx, v = cx * ay - cy * ax, r = ax * by - ay * bx;
    double det = a.w * u + b.w * v + c.w * r;
    if (fabs(det) < 1e-12 * w * w * w) return;
    if (det < 0) {
        if (draw->cull == GPU_CULL_BACK) return;
        u = -u;
        v = -v;
        r = -r;
        det = -det;
    } else if (draw->cull == GPU_CULL_FRONT) return;

    double sum = u + v + r;
    double depth = a.z * u + b.z * v + c.z * r;
    if (!(sum > 0 && MIN(u, MIN(v, r)) * w >= -1e-10 * det && fabs(depth) <= det)) {
        if (edge && a.uv) extend_triangle(edge, ray, a, b, c, w);
        return;
    }
    double z = depth / det;
    if (draw->depth_test && z > sample->depth) return;
    if (draw->depth_test && draw->depth_write) sample->depth = z;
    sample->draw = draw;
    if (a.uv) {
        sample->u = (a.uv[0] * u + b.uv[0] * v + c.uv[0] * r) / sum;
        sample->v = (a.uv[1] * u + b.uv[1] * v + c.uv[1] * r) / sum;
    }
}

/* Preserve draw order, including overlays with depth testing or writes disabled. */
static void visit(const struct bounds *tree, const struct gpu_pick *draw, uint32_t first,
                  uint32_t leaves, const struct ray *ray, struct sample *sample,
                  struct edge *edge) {
    if (leaves <= 1) {
        uint32_t end = tree ? MIN(first + LEAF_SIZE, draw->count) : draw->count;
        for (uint32_t i = first; i + 2 < end; i += 3)
            triangle(draw, i, ray, sample, sample->draw ? NULL : edge);
        return;
    }
    uint32_t left = leaves / 2;
    const struct bounds *children[2] = {tree + 1, tree + 2 * left};
    double gap[2] = {gap_squared(children[0], ray, draw, edge),
                     gap_squared(children[1], ray, draw, edge)};
    /* Try the nearer child first only if one or both miss the ray.
     * When both can contain a real hit, preserve primitive order. */
    int nearer = gap[1] < gap[0];
    for (int i = 0; i < 2; i++) {
        int right = i ^ nearer;
        if (gap[right] == DBL_MAX || gap[right] > (edge && !sample->draw ? edge->distance : 0))
            continue;
        visit(children[right], draw, right ? first + LEAF_SIZE * left : first,
              right ? leaves - left : left, ray, sample, edge);
    }
}

/* SURFACE is zero for the visible hit. During a grab the original surface
 * alone participates, even under another draw or beyond the viewport. */
static struct sample trace(struct pick_view *view, uint32_t surface, double x, double y) {
    struct sample result = {.depth = 1, .u = NAN, .v = NAN};
    if (view->inverse.g * x + view->inverse.h * y + view->inverse.i < NEAREST_DEPTH) return result;
    double lx, ly;
    mat3_apply(view->inverse, x, y, &lx, &ly);
    if (!surface &&
        !box_contains_rounded((struct box){0, 0, view->width, view->height}, view->radius, lx, ly))
        return result;
    struct ray ray = {.x = 2 * lx / view->width - 1, .y = 1 - 2 * ly / view->height};
    struct edge edge = {.distance = DBL_MAX, .width = view->width, .height = view->height};
    size_t count;
    const struct gpu_pick *draws = gpu_frame_picks(view->frame, &count);
    for (size_t i = 0; i < count; i++) {
        const struct gpu_pick *draw = draws + i;
        if (surface && draw->surface != surface) continue;
        if (draw->surface && !idmap_get(&view->surfaces, draw->surface)) continue;
        struct edge *nearest = surface && !result.draw ? &edge : NULL;
        uint32_t leaves = (draw->count + LEAF_SIZE - 1) / LEAF_SIZE;
        if (leaves <= 1 || !draw->bounds) {
            visit(NULL, draw, 0, 1, &ray, &result, nearest);
            continue;
        }
        if (!*draw->bounds) {
            *draw->bounds = xmalloc((2 * leaves - 1) * sizeof(struct bounds));
            build_bounds(*draw->bounds, draw, 0, leaves);
        }
        for (int k = 0; k < 4; k++) {
            const float *m = draw->matrix + 4 * k;
            ray.plane[0][k] = m[0] - ray.x * m[3];
            ray.plane[1][k] = m[1] - ray.y * m[3];
        }
        if (!nearest && gap_squared(*draw->bounds, &ray, draw, NULL)) continue;
        visit(*draw->bounds, draw, 0, leaves, &ray, &result, nearest);
    }
    if (surface && !result.draw && edge.distance < DBL_MAX) {
        result.u = edge.u;
        result.v = edge.v;
    }
    return result;
}

static const struct sample *sample_at(struct pick_view *view, double x, double y) {
    if (view->x != x || view->y != y) {
        view->x = x;
        view->y = y;
        view->hit = trace(view, 0, x, y);
    }
    return &view->hit;
}

void pick_view_set_visible(struct pick_view *view, bool visible) {
    if (view) view->hidden = !visible;
}

bool pick_view_accepts(struct pick_view *view, uint32_t surface, double x, double y) {
    if (view->hidden) return false;
    if (view->clipped && !(x >= view->clip.x && x <= box_right(view->clip) && y >= view->clip.y &&
                           y <= box_bottom(view->clip)))
        return false;
    if (!box_clip_contains(view->masks, x, y)) return false;
    const struct sample *hit = sample_at(view, x, y);
    if (!hit->draw || hit->draw->surface != surface) return false;
    /* Only a grab may reach children outside the source texture. */
    return !surface || (hit->u >= 0 && hit->u <= 1 && hit->v >= 0 && hit->v <= 1);
}

bool pick_view_map(struct pick_view *view, uint32_t surface, double *x, double *y) {
    const struct surface *size = idmap_get(&view->surfaces, surface);
    if (!size) return false;
    struct sample hit = *sample_at(view, *x, *y);
    if (!hit.draw || hit.draw->surface != surface) hit = trace(view, surface, *x, *y);
    double u = hit.u * size->width, v = hit.v * size->height;
    if (!isfinite(u) || !isfinite(v)) return false;
    *x = u;
    *y = v;
    return true;
}

uint32_t pick_view_object(struct pick_view *view, double x, double y) {
    const struct gpu_pick *draw = sample_at(view, x, y)->draw;
    return draw ? draw->id : 0;
}

bool pick_view_project(struct pick_view *view, uint32_t surface, double *x, double *y) {
    const struct surface *size = idmap_get(&view->surfaces, surface);
    struct mat3 to_output;
    if (!size || !mat3_invert(view->inverse, &to_output)) return false;
    double u = *x / size->width, v = *y / size->height;
    size_t count;
    const struct gpu_pick *draws = gpu_frame_picks(view->frame, &count);
    /* A chart can appear on multiple meshes. Invert the UV at the
     * requested point and return the first visible presentation. */
    for (size_t i = 0; i < count; i++) {
        const struct gpu_pick *draw = draws + i;
        if (draw->surface != surface || !draw->uv) continue;
        for (uint32_t j = 0; j + 2 < draw->count; j += 3) {
            struct vertex a = project(draw, vertex(draw, j));
            struct vertex b = project(draw, vertex(draw, j + 1));
            struct vertex c = project(draw, vertex(draw, j + 2));
            struct mat3 uv = {a.uv[0], a.uv[1], b.uv[0], b.uv[1], c.uv[0], c.uv[1], 1, 1, 1};
            struct mat3 inverse;
            if (!mat3_invert(uv, &inverse)) continue;
            double s = inverse.a * u + inverse.c * v + inverse.e;
            double t = inverse.b * u + inverse.d * v + inverse.f;
            double r = 1 - s - t;
            if (s < -1e-10 || t < -1e-10 || r < -1e-10) continue;
            double w = a.w * s + b.w * t + c.w * r;
            if (!(w > 0)) continue;
            double px = (1 + (a.x * s + b.x * t + c.x * r) / w) * view->width * 0.5;
            double py = (1 - (a.y * s + b.y * t + c.y * r) / w) * view->height * 0.5;
            mat3_apply(to_output, px, py, &px, &py);
            if (!pick_view_accepts(view, surface, px, py) || fabs(view->hit.u - u) > 1e-6 ||
                fabs(view->hit.v - v) > 1e-6)
                continue;
            *x = px;
            *y = py;
            return true;
        }
    }
    return false;
}
