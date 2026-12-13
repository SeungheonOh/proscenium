/* Projective input against decoded geometry, without a display or GL context. */
#include "stage/picking.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>

#include "render/gpu.h"

#define CHECK(expr)                                                                                \
    do {                                                                                           \
        if (!(expr)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #expr);                        \
            exit(1);                                                                               \
        }                                                                                          \
    } while (0)

/* Minimal stand-in for an immutable validated frame. */
struct gpu_frame {
    struct gpu_pick *draws;
    size_t count, refs;
};

struct gpu_frame *gpu_frame_ref(struct gpu_frame *frame) {
    frame->refs++;
    return frame;
}

void gpu_frame_unref(struct gpu_frame *frame) {
    CHECK(frame->refs);
    frame->refs--;
}

const struct gpu_pick *gpu_frame_picks(const struct gpu_frame *frame, size_t *count) {
    *count = frame->count;
    return frame->draws;
}

static void check_point(struct pick_view *view, uint32_t id, double x, double y, double expected_x,
                        double expected_y) {
    CHECK(pick_view_map(view, id, &x, &y));
    CHECK(fabs(x - expected_x) < 1e-5);
    CHECK(fabs(y - expected_y) < 1e-5);
}

static const float quad[] = {-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0};
static const float uv[] = {0, 1, 1, 1, 0, 0, 1, 0};
static const uint16_t indices[] = {0, 1, 2, 2, 1, 3};

static struct gpu_pick panel(uint32_t surface, float depth) {
    return (struct gpu_pick){.positions = quad,
                             .uv = uv,
                             .indices = indices,
                             .index_size = 2,
                             .count = 6,
                             .surface = surface,
                             .matrix = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, depth, 1},
                             .cull = GPU_CULL_BACK,
                             .depth_test = true,
                             .depth_write = true};
}

static struct pick_view *make(struct gpu_pick *draws, size_t count, struct gpu_frame *frame) {
    *frame = (struct gpu_frame){.draws = draws, .count = count};
    struct pick_view *view = pick_view_create(frame, MAT3_IDENTITY, 200, 100, 0, NULL, NULL);
    pick_view_surface(view, 1, 800, 200);
    pick_view_surface(view, 2, 400, 600);
    return view;
}

static void test_viewport(void) {
    struct gpu_pick draw = panel(1, 0);
    struct gpu_frame frame;
    CHECK(!make(&draw, 0, &frame));
    CHECK(!pick_view_create(NULL, MAT3_IDENTITY, 1, 1, 0, NULL, NULL));
    pick_view_destroy(NULL);

    frame.count = 1;
    struct box clip = {4, 2, 130, 97};
    struct box_clip mask = {MAT3_IDENTITY, 100, 100, 8, NULL};
    struct pick_view *view = pick_view_create(&frame, MAT3_IDENTITY, 200, 100, 20, &clip, &mask);
    CHECK(view && frame.refs == 1);
    pick_view_surface(view, 1, 800, 200);
    CHECK(!pick_view_accepts(view, 1, 3, 30));  /* Clip */
    CHECK(!pick_view_accepts(view, 1, 4, 2));   /* Rounded viewport */
    CHECK(!pick_view_accepts(view, 1, 100, 3)); /* Rounded ancestor */
    CHECK(!pick_view_accepts(view, 0, 90, 12));
    CHECK(!pick_view_accepts(view, 2, 90, 12));
    CHECK(pick_view_accepts(view, 1, 90, 12));
    check_point(view, 1, 90, 12, 360, 24);

    /* A captured hit can outlive the list and keep crossing the edge. */
    struct pick_view *grab = pick_view_ref(view);
    pick_view_destroy(view);
    CHECK(frame.refs == 1);
    check_point(grab, 1, 255, -20, 1020, -40);
    check_point(grab, 1, -5, 45, -20, 90);
    pick_view_destroy(grab);
    CHECK(frame.refs == 0);
}

static void test_depth(void) {
    struct gpu_pick draws[] = {panel(1, -0.5), panel(2, 0.2), panel(0, -0.8)};
    struct gpu_frame frame;
    draws[2].id = 42;
    draws[2].matrix[0] = 0.5;
    struct pick_view *view = make(draws, 3, &frame);
    CHECK(pick_view_accepts(view, 1, 40, 35));
    CHECK(!pick_view_accepts(view, 2, 40, 35));
    CHECK(pick_view_accepts(view, 0, 100, 50));
    CHECK(!pick_view_accepts(view, 1, 100, 50));
    CHECK(pick_view_object(view, 100, 50) == 42);
    CHECK(!pick_view_object(view, 40, 35));
    double px = 400, py = 100;
    CHECK(!pick_view_project(view, 1, &px, &py));
    check_point(view, 2, 100, 50, 200, 300); /* Drag behind an occluder */
    pick_view_destroy(view);

    /* Depth-disabled overlays do not write. Ties pass GL_LEQUAL. */
    draws[0].depth_test = false;
    view = make(draws, 2, &frame);
    CHECK(pick_view_accepts(view, 2, 100, 50));
    pick_view_destroy(view);
    draws[0].depth_test = true;
    draws[0].depth_write = false;
    view = make(draws, 2, &frame);
    CHECK(pick_view_accepts(view, 2, 100, 50));
    pick_view_destroy(view);
    draws[0].depth_write = true;
    draws[0].matrix[14] = draws[1].matrix[14];
    view = make(draws, 2, &frame);
    CHECK(pick_view_accepts(view, 2, 100, 50));
    pick_view_destroy(view);

    draws[1].matrix[0] = -1;
    view = make(draws, 2, &frame);
    CHECK(pick_view_accepts(view, 1, 100, 50));
    pick_view_destroy(view);
    draws[1].cull = GPU_CULL_FRONT;
    view = make(draws, 2, &frame);
    CHECK(pick_view_accepts(view, 2, 60, 50));
    check_point(view, 2, 60, 50, 280, 300);
    pick_view_destroy(view);
}

static void test_projective(void) {
    const float vertices[] = {-1, -1, 0, 2, -2, 1, -1, 1, 0};
    const uint32_t range[] = {1, 1, 1, 0, 1, 2};
    struct gpu_pick draw = panel(1, 0);
    draw.positions = vertices;
    draw.indices = range;
    draw.index_size = 4;
    draw.first = 3;
    draw.count = 3;
    draw.matrix[10] = 0;
    draw.matrix[11] = 1; /* w = 1 + z */
    struct gpu_frame frame = {&draw, 1, 0};
    struct mat3 inverse = mat3_affine(0.5, 0, 0, 0.5, -10, -5.5);
    struct pick_view *view = pick_view_create(&frame, inverse, 200, 100, 0, NULL, NULL);
    pick_view_surface(view, 1, 800, 200);
    CHECK(pick_view_accepts(view, 1, 120, 131));
    /* Screen weights (0.35, 0.25, 0.4), clip W (1, 2, 1). */
    check_point(view, 1, 120, 131, 800 * 0.125 / 0.875, 200 * (1 - 0.4 / 0.875));
    CHECK(!pick_view_accepts(view, 1, 320, 31));
    pick_view_destroy(view);

    draw = panel(1, 0);
    draw.indices = NULL;
    draw.index_size = 0;
    draw.count = 3;
    draw.matrix[2] = 2; /* z = 2x, crossing near and far planes */
    view = make(&draw, 1, &frame);
    CHECK(pick_view_accepts(view, 1, 80, 90));
    CHECK(!pick_view_accepts(view, 1, 20, 90));
    CHECK(!pick_view_accepts(view, 1, 180, 95));
    pick_view_destroy(view);
    draw.matrix[15] = -1;
    view = make(&draw, 1, &frame);
    CHECK(!pick_view_accepts(view, 1, 80, 90));
    pick_view_destroy(view);

    /* W = 1 + 2X puts two vertices behind the eye. A projected
     * triangle formed by dividing each vertex by W would be wrong. */
    draw.matrix[15] = 1;
    draw.matrix[2] = 0;
    draw.matrix[3] = 2;
    view = make(&draw, 1, &frame);
    CHECK(pick_view_accepts(view, 1, 100, 75));
    check_point(view, 1, 100, 75, 400, 150);
    CHECK(!pick_view_accepts(view, 1, 180, 75));
    pick_view_destroy(view);
}

static void test_surface_extent(void) {
    /* Sampling an edge texel does not expose the UI beyond that edge. */
    const float cropped[] = {-.5, 1, 1.5, 1, -.5, 0, 1.5, 0};
    struct gpu_pick draw = panel(1, 0);
    draw.uv = cropped;
    struct gpu_frame frame;
    struct pick_view *view = make(&draw, 1, &frame);
    CHECK(pick_view_accepts(view, 1, 100, 50));
    CHECK(!pick_view_accepts(view, 1, 25, 50));
    CHECK(!pick_view_accepts(view, 1, 175, 50));
    check_point(view, 1, 25, 50, -200, 100); /* An active grab continues. */
    pick_view_destroy(view);
}

static void test_mirrors(void) {
    /* The same slot appears twice, with the first copy behind another object. */
    struct gpu_pick draws[] = {panel(1, 0), panel(1, 0), panel(0, -.5)};
    for (int i = 0; i < 3; ++i) {
        draws[i].matrix[0] = .5;
        draws[i].matrix[12] = i == 1 ? .5 : -.5;
    }
    struct gpu_frame frame;
    struct pick_view *view = make(draws, 3, &frame);
    double x = 400, y = 100;
    CHECK(pick_view_project(view, 1, &x, &y));
    CHECK(fabs(x - 150) < 1e-5 && fabs(y - 50) < 1e-5);
    pick_view_destroy(view);
}

static void test_clipped_drag(void) {
    /* Clip W = 1 + X/4, Z = 2X. Only [-.5, .5] of the projected
     * horizontal axis is visible. The grab follows the tangent there. */
    struct gpu_pick draw = panel(1, 0);
    draw.matrix[2] = 2;
    draw.matrix[3] = .25;
    struct gpu_frame frame;
    struct pick_view *view = make(&draw, 1, &frame);
    for (int side = -1; side <= 1; side += 2) {
        double edge = side * .5, delta = side * .25;
        double w = 1 / (1 - edge / 4);
        double x = 100 * (1 + edge + delta);
        CHECK(!pick_view_accepts(view, 1, x, 50));
        check_point(view, 1, x, 50, 400 * (1 + edge * w + delta * w * w), 100);
    }
    pick_view_destroy(view);
}

/* A tessellated curved strip. Independently project points between vertices
 * at two camera positions. The local-space acceleration structure persists. */
static void test_curved(void) {
    enum { SEGMENTS = 127 };
    float positions[6 * (SEGMENTS + 1)], texcoords[4 * (SEGMENTS + 1)];
    uint32_t faces[6 * SEGMENTS];
    for (int i = 0; i <= SEGMENTS; i++) {
        double t = (double)i / SEGMENTS;
        for (int j = 0; j < 2; j++) {
            int k = 2 * i + j;
            positions[3 * k] = (float)(1.8 * t - 0.9);
            positions[3 * k + 1] = j ? 0.75f : -0.75f;
            positions[3 * k + 2] = (float)(0.25 * sin(3.14159265 * t));
            texcoords[2 * k] = (float)t;
            texcoords[2 * k + 1] = (float)(1 - j);
        }
        if (i < SEGMENTS) {
            const int order[] = {0, 2, 1, 1, 2, 3};
            for (int j = 0; j < 6; j++) faces[6 * i + j] = 2 * i + order[j];
        }
    }
    struct gpu_pick draw = panel(1, 0);
    draw.positions = positions;
    draw.uv = texcoords;
    draw.indices = faces;
    draw.index_size = 4;
    draw.count = 6 * SEGMENTS;
    draw.matrix[11] = 1;
    void *cache = NULL;
    draw.bounds = &cache;
    struct gpu_frame frame;
    for (int i = 0; i < 2; i++) {
        void *previous = cache;
        draw.matrix[12] = i ? 0.08f : -0.08f;
        struct pick_view *view = make(&draw, 1, &frame);
        for (int k = 0; k < SEGMENTS; k++) {
            double x = (positions[6 * k] + (double)positions[6 * k + 6]) / 2 + draw.matrix[12];
            double w = 1 + (positions[6 * k + 2] + (double)positions[6 * k + 8]) / 2;
            double u = (texcoords[4 * k] + (double)texcoords[4 * k + 4]) / 2;
            for (int j = -1; j <= 1; j++) {
                double px = 100 * (1 + x / w), py = 50 * (1 - 0.45 * j / w);
                CHECK(pick_view_accepts(view, 1, px, py));
                check_point(view, 1, px, py, 800 * u, 200 * (0.5 - 0.3 * j));
                double wx = 800 * u, wy = 200 * (0.5 - 0.3 * j);
                CHECK(pick_view_project(view, 1, &wx, &wy));
                CHECK(fabs(px - wx) < 1e-5 && fabs(py - wy) < 1e-5);
            }
        }
        /* At either end of the strip, the accelerated nearest-edge query
         * must continue along the derivative of x = X / W in the last cell. */
        for (int side = 0; side < 2; side++) {
            int a = side ? SEGMENTS : 0, b = side ? SEGMENTS - 1 : 1;
            double x = positions[6 * a] + (double)draw.matrix[12];
            double w = 1 + (double)positions[6 * a + 2];
            double dx = positions[6 * b] - (double)positions[6 * a];
            double dw = positions[6 * b + 2] - (double)positions[6 * a + 2];
            double du = texcoords[4 * b] - (double)texcoords[4 * a];
            double delta = side ? 0.04 : -0.04;
            double u = side + delta * du * w * w / (dx * w - x * dw);
            check_point(view, 1, 100 * (1 + x / w + delta), 50, 800 * u, 100);
        }
        CHECK(cache && (!previous || previous == cache));
        pick_view_destroy(view);
        CHECK(frame.refs == 0);
    }
    free(cache);
}

int main(void) {
    test_viewport();
    test_depth();
    test_projective();
    test_surface_extent();
    test_mirrors();
    test_clipped_drag();
    test_curved();
    puts("Projective input and curved surface checks passed.");
    return 0;
}
