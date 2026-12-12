/*
 * Headless sanity check of the renderer: draws into a render target on a
 * windowless EGL context and reads the pixels back.
 */
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <fcntl.h>
#include <gbm.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <wayland-server-protocol.h>
#include <wlr/util/box.h>
#include <wlr/util/transform.h>

#include "core/geometry.h"
#include "render/gl.h"
#include "ui/instances.h"
#include "render/render.h"
#include "ui/shader.h"
#include "core/util.h"

#define SIZE 256

static int failures;

#define CHECK(condition, ...)                                                                      \
    do {                                                                                           \
        if (!(condition)) {                                                                        \
            failures++;                                                                            \
            fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__);                                   \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fputc('\n', stderr);                                                                   \
        }                                                                                          \
    } while (0)

static bool make_context(void) {
    PFNEGLGETPLATFORMDISPLAYEXTPROC get_display =
        (PFNEGLGETPLATFORMDISPLAYEXTPROC)eglGetProcAddress("eglGetPlatformDisplayEXT");
    if (!get_display) return false;
    EGLDisplay display = EGL_NO_DISPLAY;
    int fd = open("/dev/dri/renderD128", O_RDWR | O_CLOEXEC);
    struct gbm_device *gbm = fd >= 0 ? gbm_create_device(fd) : NULL;
    if (gbm) display = get_display(EGL_PLATFORM_GBM_KHR, gbm, NULL);
    if (display == EGL_NO_DISPLAY || !eglInitialize(display, NULL, NULL)) {
        display = get_display(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, NULL);
        if (display == EGL_NO_DISPLAY || !eglInitialize(display, NULL, NULL)) return false;
    }
    eglBindAPI(EGL_OPENGL_ES_API);
    /* A GLES2 context, as wlroots makes. */
    const EGLint attributes[] = {EGL_CONTEXT_CLIENT_VERSION, 2, EGL_NONE};
    EGLContext context = eglCreateContext(display, EGL_NO_CONFIG_KHR, EGL_NO_CONTEXT, attributes);
    return context != EGL_NO_CONTEXT &&
           eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, context);
}

static unsigned char pixels[SIZE * SIZE * 4];

static void read_back(void) {
    gl_read_pixels(0, 0, SIZE, SIZE, pixels);
}

static const unsigned char *at(int x, int y) {
    return pixels + (y * SIZE + x) * 4;
}

static bool near(const unsigned char *p, int r, int g, int b, int a, int tolerance) {
    return abs(p[0] - r) <= tolerance && abs(p[1] - g) <= tolerance && abs(p[2] - b) <= tolerance &&
           abs(p[3] - a) <= tolerance;
}

static void begin(struct renderer *renderer) {
    render_begin_frame(renderer, SIZE, SIZE);
    render_clear(renderer, 0, 0, 0, 0);
}

static void finish(struct renderer *renderer) {
    render_finish_frame(renderer);
    read_back();
}

/* A shader as the registry would hold it, with NAMES and COUNTS of its uniforms. */
static struct shader define(enum shader_stage stage, const char *source, int count,
                            const char *const *names, const int *counts) {
    struct shader shader = {.stage = stage, .source = (char *)source, .backdrop_blur = -1};
    for (int i = 0; i < count; i++) {
        snprintf(shader.names[i], sizeof shader.names[i], "%s", names[i]);
        shader.counts[i] = counts[i];
        shader.offsets[i] = shader.component_count;
        shader.component_count += counts[i];
    }
    shader.uniform_count = count;
    return shader;
}

/* Paint DRAW through SHADING once its program is built; false with REPORT's error when it
 * failed. */
static bool painted(struct renderer *renderer, const struct render_shading *shading,
                    const struct render_paint_draw *draw, struct render_report *report) {
    for (int i = 0; i < 2000; i++) {
        *report = (struct render_report){0};
        if (render_draw_paint(renderer, shading, draw, report)) return true;
        if (report->error) return false;
        usleep(1000);
    }
    return false;
}

/* A box at (X, Y) of WIDTH x HEIGHT, drawn by SHADER with VALUES at OPACITY. */
static bool paint_box(struct renderer *renderer, struct render_shader *shader, double x, double y,
                      double width, double height, const float *values, double opacity) {
    struct render_shading shading = {shader, values, {width, height}, 0, 0, {0, 0}};
    struct render_paint_draw draw = {
        .transform = mat3_translation(x, y), .quad = {0, 0, width, height}, .opacity = opacity};
    struct render_report report;
    return painted(renderer, &shading, &draw, &report);
}

static const char *const solid_names[] = {"color"};
static const int solid_counts[] = {4};
static const char solid_source[] = "vec4 paint(vec2 p) { return color; }";

/* A paint showing its inputs: red the position across the box, green a uniform's
 * second value, blue the corner radius in hundredths. */
static const char probe[] =
    "vec4 paint(vec2 p) { return vec4(p.x / size.x, level.y, radius / 100.0, 1.0); }";

static void test_paint(struct renderer *renderer) {
    /* A uniform the shader never reads still takes its place among the values. */
    const char *const names[] = {"unused", "level"};
    const int counts[] = {1, 2};
    const float values[] = {9, 0.25f, 0.75f};
    struct shader definition = define(STAGE_PAINT, probe, 2, names, counts);
    struct render_shader *shader = render_shader_create(&definition);
    struct render_shading shading = {shader, values, {100, 100}, 20, 0, {0, 0}};
    struct render_paint_draw draw = {
        .transform = mat3_translation(50, 50), .quad = {0, 0, 100, 100}, .opacity = 0.5};
    struct render_report report;
    begin(renderer);
    bool drawn = painted(renderer, &shading, &draw, &report);
    finish(renderer);
    CHECK(drawn, "paint failed: %s", report.error ? report.error : "?");
    const unsigned char *p = at(100, 100);
    CHECK(near(p, 64, 96, 26, 128, 2), "paint %d %d %d %d", p[0], p[1], p[2], p[3]);
    CHECK(at(40, 100)[3] == 0 && at(160, 100)[3] == 0, "paint outside its quad");

    struct shader wrong =
        define(STAGE_PAINT, "vec4 paint(vec2 p) {\n  return nope;\n}", 0, NULL, NULL);
    struct render_shader *broken = render_shader_create(&wrong);
    shading.shader = broken;
    begin(renderer);
    CHECK(!painted(renderer, &shading, &draw, &report), "broken painted");
    finish(renderer);
    const char *error = report.error;
    CHECK(error && (strstr(error, "0:2(") || strstr(error, "0:2:")), "error not on line 2: %s",
          error ? error : "(none)");
    CHECK(at(100, 100)[3] == 0, "a broken paint drew");
    render_shader_destroy(shader);
    render_shader_destroy(broken);
}

/* A paint reading the output knows where it lies: red its output x in 256ths, green the
 * local y it maps back to in hundredths, blue the output's width in thousandths. */
static void test_output(struct renderer *renderer) {
    struct shader definition = define(STAGE_PAINT,
                                      "vec4 paint(vec2 p) {\n"
                                      "  vec2 o = to_output(p);\n"
                                      "  return vec4(o.x / 256.0, from_output(o).y / 100.0,\n"
                                      "              output_size.x / 1000.0, 1.0);\n"
                                      "}",
                                      0, NULL, NULL);
    definition.output = true;
    struct render_shader *shader = render_shader_create(&definition);
    /* Local units twice the size of output pixels, the box at (40, 30) on the output. */
    struct mat3 to = mat3_affine(2, 0, 0, 2, 40, 30), from;
    mat3_invert(to, &from);
    struct render_shading shading = {shader, NULL, {100, 100}, 0, 0, {0, 0}, to, from, {500, 400}};
    struct render_paint_draw draw = {
        .transform = mat3_translation(50, 50), .quad = {0, 0, 100, 100}, .opacity = 1};
    struct render_report report;
    begin(renderer);
    bool drawn = painted(renderer, &shading, &draw, &report);
    finish(renderer);
    CHECK(drawn, "output paint failed: %s", report.error ? report.error : "?");
    /* Local (50.5, 50.5): output x 141, local y 50.5 back, width 500. */
    const unsigned char *p = at(100, 100);
    CHECK(near(p, 141, 129, 128, 255, 2), "output %d %d %d %d", p[0], p[1], p[2], p[3]);
    render_shader_destroy(shader);
}

/* A hole leaves a ring, every pixel of which is drawn once. */
static void test_ring(struct renderer *renderer) {
    struct shader definition = define(STAGE_PAINT, solid_source, 1, solid_names, solid_counts);
    struct render_shader *shader = render_shader_create(&definition);
    const float half[] = {0.5f, 0.5f, 0.5f, 0.5f};
    struct render_shading shading = {shader, half, {100, 100}, 0, 0, {0, 0}};
    struct render_paint_draw draw = {
        .transform = mat3_translation(50, 50),
        .quad = {0, 0, 100, 100},
        .holed = true,
        .hole = {10, 10, 80, 80},
        .opacity = 1,
    };
    struct render_report report;
    begin(renderer);
    CHECK(painted(renderer, &shading, &draw, &report), "ring failed");
    finish(renderer);
    CHECK(at(100, 100)[3] == 0 && at(61, 61)[3] == 0, "the hole was drawn");
    const int ring[][2] = {{50, 50}, {55, 100}, {100, 55}, {144, 144}, {59, 59}, {140, 59}};
    for (size_t i = 0; i < ARRAY_LENGTH(ring); i++) {
        const unsigned char *p = at(ring[i][0], ring[i][1]);
        CHECK(near(p, 128, 128, 128, 128, 1), "ring at %d,%d: %d %d %d %d", ring[i][0], ring[i][1],
              p[0], p[1], p[2], p[3]);
    }
    render_shader_destroy(shader);
}

/* A plane covers the buffer, and in perspective stops at its horizon. */
static void test_plane(struct renderer *renderer) {
    struct shader definition =
        define(STAGE_PAINT, "vec4 paint(vec2 p) { return vec4(fract(p.x / 64.0), 0.0, 0.0, 1.0); }",
               0, NULL, NULL);
    struct render_shader *shader = render_shader_create(&definition);
    struct render_shading shading = {shader, NULL, {0, 0}, 0, 0, {0, 0}};
    struct render_paint_draw draw = {
        .transform = mat3_translation(10, 0), .plane = true, .opacity = 1};
    struct render_report report;
    begin(renderer);
    CHECK(painted(renderer, &shading, &draw, &report), "plane failed");
    finish(renderer);
    /* Buffer pixel 42's centre lies at local 32.5. */
    CHECK(near(at(42, 7), 129, 0, 0, 255, 2) && at(250, 250)[3] == 255, "plane %d %d", at(42, 7)[0],
          at(250, 250)[3]);
    /* Local y runs to infinity as buffer y nears 100: below it lies the sky. */
    draw.transform = (struct mat3){1, 0, 0, 1, 0, 0, 0, 0.01, 1};
    begin(renderer);
    CHECK(painted(renderer, &shading, &draw, &report), "perspective plane failed");
    finish(renderer);
    CHECK(at(50, 60)[3] == 255 && at(50, 120)[3] == 0, "horizon: %d above, %d below", at(50, 60)[3],
          at(50, 120)[3]);
    render_shader_destroy(shader);
}
static GLuint pattern_texture(int width, int height, unsigned char *texels, bool checker) {
    for (int y = 0; y < height; y++) {
        for (int x = 0; x < width; x++) {
            unsigned char *t = texels + (y * width + x) * 4;
            if (checker) {
                unsigned char v = (x + y) % 2 ? 255 : 0;
                t[0] = t[1] = t[2] = v;
            } else {
                t[0] = (unsigned char)(x * 16);
                t[1] = (unsigned char)(y * 16);
                t[2] = (unsigned char)((x ^ y) * 16);
            }
            t[3] = 255;
        }
    }
    return gl_create_texture(width, height, texels, GL_RGBA);
}

static void test_texture(struct renderer *renderer) {
    unsigned char texels[16 * 16 * 4];
    struct render_texture texture = {GL_TEXTURE_2D, pattern_texture(16, 16, texels, false), 16, 16,
                                     true};
    begin(renderer);
    struct box box = {0, 0, 16, 16};
    render_draw_texture(
        renderer, &texture,
        &(struct render_texture_draw){mat3_translation(30, 40), box, RENDER_FULL_UV, box, 0, 1},
        NULL, NULL);
    finish(renderer);
    int mismatches = 0;
    for (int y = 0; y < 16; y++) {
        for (int x = 0; x < 16; x++) {
            if (memcmp(at(30 + x, 40 + y), texels + (y * 16 + x) * 4, 4) != 0) mismatches++;
        }
    }
    CHECK(mismatches == 0, "1:1 texture differs in %d texels", mismatches);
    /* The mask starts at x = 29.75, covering one quarter of pixel 29
     * even though the pixel center is outside the original quad. */
    begin(renderer);
    struct mat3 t = mat3_affine(2, 0, 0, 0.5, 29.75, 40);
    render_draw_texture(renderer, &texture,
                        &(struct render_texture_draw){t, box, RENDER_FULL_UV, box, 4, 1}, NULL,
                        NULL);
    finish(renderer);
    CHECK(abs(at(29, 44)[3] - 64) <= 1 && at(30, 44)[3] == 255, "texture edge alpha %d, %d",
          at(29, 44)[3], at(30, 44)[3]);
    CHECK(!at(29, 40)[3], "rounded texture leaked into a corner");
    gl_delete_texture(texture.name);
}

/* Fraction of a 1-texel checkerboard drawn small that strays from mid grey. */
static void check_smooth(const char *what, int x0, int y0, int size) {
    double sum = 0, worst = 0;
    for (int y = 0; y < size; y++) {
        for (int x = 0; x < size; x++) {
            double v = at(x0 + x, y0 + y)[0] / 255.0;
            sum += v;
            worst = fmax(worst, fabs(v - 0.5));
        }
    }
    CHECK(fabs(sum / (size * size) - 0.5) < 0.03, "%s mean %.3f", what, sum / (size * size));
    CHECK(worst < 0.15, "%s strays %.3f from grey", what, worst);
}

static void test_downscale(struct renderer *renderer) {
    static unsigned char texels[192 * 192 * 4];
    struct render_texture texture = {GL_TEXTURE_2D, pattern_texture(64, 64, texels, true), 64, 64,
                                     true};
    begin(renderer);
    /* 3.2 texels a pixel: a single bilinear tap would alias between black and white. */
    struct box box = {0, 0, 20, 20};
    render_draw_texture(
        renderer, &texture,
        &(struct render_texture_draw){mat3_translation(10, 10), box, RENDER_FULL_UV, box, 0, 1},
        NULL, NULL);
    finish(renderer);
    check_smooth("box filtered texture", 10, 10, 20);
    gl_delete_texture(texture.name);
}

static void test_mipmap(struct renderer *renderer) {
    static unsigned char texels[192 * 192 * 4];
    struct render_surface surface = {
        {GL_TEXTURE_2D, pattern_texture(192, 192, texels, true), 192, 192, true},
        &surface,
        1,
    };
    begin(renderer);
    struct box box = {0, 0, 30, 30};
    render_draw_surface(
        renderer, &surface,
        &(struct render_texture_draw){mat3_translation(10, 10), box, RENDER_FULL_UV, box, 0, 1},
        NULL, 42, NULL);
    GLuint copy = render_surface_mipmap(renderer, 42, &surface);
    finish(renderer);
    CHECK(copy != 0, "no mipmap copy");
    check_smooth("mipmapped surface", 10, 10, 30);
    begin(renderer);
    CHECK(render_surface_mipmap(renderer, 42, &surface) == copy, "mipmap remade unchanged");
    render_finish_frame(renderer);
    render_sweep(renderer, now_seconds() + 3);
    begin(renderer);
    surface.generation = 2;
    GLuint again = render_surface_mipmap(renderer, 42, &surface);
    render_finish_frame(renderer);
    CHECK(again != 0, "mipmap not remade after a sweep");
    gl_delete_texture(surface.texture.name);
}

/* A paint reading what is behind it, blurred by its uniform's local units. */
static void test_backdrop(struct renderer *renderer) {
    static unsigned char texels[192 * 192 * 4];
    struct render_texture texture = {GL_TEXTURE_2D, pattern_texture(192, 192, texels, true), 192,
                                     192, true};
    const char *const names[] = {"blur"};
    const int counts[] = {1};
    struct shader definition =
        define(STAGE_PAINT, "vec4 paint(vec2 p) { return backdrop(p); }", 1, names, counts);
    definition.backdrop = true;
    definition.backdrop_blur = 0;
    struct render_shader *shader = render_shader_create(&definition);
    for (int blurred = 0; blurred < 2; blurred++) {
        begin(renderer);
        struct box whole = {0, 0, 192, 192};
        render_draw_texture(renderer, &texture,
                            &(struct render_texture_draw){mat3_translation(32, 32), whole,
                                                          RENDER_FULL_UV, whole, 0, 1},
                            NULL, NULL);
        const float values[] = {blurred ? 8 : 0};
        struct render_shading shading = {shader, values, {48, 48}, 0, 0, {0, 0}};
        /* Twice the size: 8 local units blur by 16 pixels. */
        struct mat3 transform =
            mat3_multiply(mat3_translation(80, 80), mat3_affine(2, 0, 0, 2, 0, 0));
        struct render_paint_draw draw = {
            .transform = transform, .quad = {0, 0, 48, 48}, .opacity = 1, .blur = values[0] * 2};
        struct box bounds =
            box_inflate(mat3_box_bounds(transform, draw.quad, 1), render_blur_margin(draw.blur));
        draw.area = box_pixels(bounds, SIZE, SIZE);
        struct render_report report;
        CHECK(painted(renderer, &shading, &draw, &report), "backdrop failed: %s",
              report.error ? report.error : "?");
        finish(renderer);
        if (blurred) {
            check_smooth("blurred backdrop", 90, 90, 76);
        } else {
            /* A one-pixel checkerboard is the worst case for sampling: GPUs interpolating
             * coordinates in less than full precision land a hair off texel centers, and
             * some pixels come out a step off (254 for 255). A backdrop off by any real
             * part of a pixel differs by far more, and in every pixel. */
            int off = 0, far = 0;
            for (int y = 80; y < 176; y++) {
                for (int x = 80; x < 176; x++) {
                    int d = abs(at(x, y)[0] - texels[((y - 32) * 192 + x - 32) * 4]);
                    off += d != 0;
                    far += d > 1;
                }
            }
            CHECK(far == 0 && off <= 96 * 96 / 4,
                  "the unblurred backdrop differs in %d pixels, by more than a step in %d", off,
                  far);
        }
        /* Outside the paint the checkerboard is untouched. */
        CHECK(at(41, 40)[0] == texels[(8 * 192 + 9) * 4], "the backdrop spilled outside its box");
    }
    render_shader_destroy(shader);
    gl_delete_texture(texture.name);
}

/* A filter recolors a texture as it is drawn. */
static void test_filter(struct renderer *renderer) {
    unsigned char texels[16 * 16 * 4];
    struct render_texture texture = {GL_TEXTURE_2D, pattern_texture(16, 16, texels, false), 16, 16,
                                     true};
    const char *const names[] = {"gain"};
    const int counts[] = {1};
    struct shader definition =
        define(STAGE_FILTER,
               "vec4 filter(vec4 color, vec2 position) {\n"
               "  return vec4(color.rgb * gain, color.a) * step(8.0, position.x);\n"
               "}\n",
               1, names, counts);
    struct render_shader *shader = render_shader_create(&definition);
    const float values[] = {0.5f};
    struct render_shading filter = {shader, values, {16, 16}, 0, 0, {0, 0}};
    struct box box = {0, 0, 16, 16};
    struct render_report report = {0};
    for (int i = 0; i < 2000; i++) {
        report = (struct render_report){0};
        begin(renderer);
        render_draw_texture(
            renderer, &texture,
            &(struct render_texture_draw){mat3_translation(30, 40), box, RENDER_FULL_UV, box, 0, 1},
            &filter, &report);
        finish(renderer);
        if (!report.building) break;
        usleep(1000);
    }
    CHECK(!report.building && !report.error, "filter did not run: %s",
          report.error ? report.error : "building");
    const unsigned char *p = at(30 + 12, 40 + 3), *texel = texels + (3 * 16 + 12) * 4;
    CHECK(near(p, texel[0] / 2, texel[1] / 2, texel[2] / 2, 255, 1), "filtered %d %d %d %d", p[0],
          p[1], p[2], p[3]);
    CHECK(at(30 + 3, 40 + 3)[3] == 0, "the filter's position is wrong");
    render_shader_destroy(shader);
    gl_delete_texture(texture.name);
}

static const char desaturate[] =
    "vec4 effect(vec2 position) {\n"
    "  vec4 color = content(position);\n"
    "  float luma = dot(color.rgb, vec3(0.2126, 0.7152, 0.0722));\n"
    "  return vec4(mix(color.rgb, vec3(luma), amount) * gain, color.a);\n"
    "}\n";

static const char broken[] = "vec4 effect(vec2 position) {\n"
                             "  vec4 color = content(position);\n"
                             "  return color * undeclared_thing;\n"
                             "}\n";

static void test_effect(struct renderer *renderer) {
    const char *const names[] = {"amount", "gain"};
    const int counts[] = {1, 1};
    struct shader definition = define(STAGE_EFFECT, desaturate, 2, names, counts);
    struct render_shader *shader = render_shader_create(&definition);
    struct shader solid = define(STAGE_PAINT, solid_source, 1, solid_names, solid_counts);
    struct render_shader *red = render_shader_create(&solid);
    const float values[] = {1, 0.5f}, color[] = {1, 0, 0, 1};
    struct render_shading shading = {shader, values, {100, 100}, 0, 0, {-1e6, -1e6}};
    struct render_target *content = render_effect_target(renderer, 100, 100, RENDER_EFFECT_CONTENT);
    CHECK(content && content->width == 256, "effect target not stepped");
    if (!content) return;
    struct pixel_box area = {50, 50, 100, 100};
    struct render_effect_draw draw = {mat3_translation(50, 50), {0, 0, 100, 100}, 1};
    struct render_report report = {0};
    for (int i = 0; i < 2000; i++) {
        report = (struct render_report){0};
        begin(renderer);
        struct render_effect_scope scope;
        render_begin_effect(renderer, content, NULL, area, 50, 50, &scope);
        paint_box(renderer, red, 50, 50, 100, 100, color, 1);
        render_end_effect(renderer, &scope);
        render_draw_effect(renderer, &shading, &draw, content, NULL, area, 50, 50, &report);
        finish(renderer);
        if (!report.building) break;
        usleep(1000);
    }
    CHECK(!report.building && !report.error, "effect did not run: %s",
          report.error ? report.error : "building");
    int grey = (int)lround(0.2126 * 0.5 * 255);
    const unsigned char *p = at(100, 100);
    CHECK(near(p, grey, grey, grey, 255, 2), "desaturated %d %d %d %d (want %d)", p[0], p[1], p[2],
          p[3], grey);
    CHECK(at(40, 40)[3] == 0, "effect drew outside its area");

    /* Without its shader, an effect draws its content as it is. */
    begin(renderer);
    struct render_effect_scope scope;
    render_begin_effect(renderer, content, NULL, area, 50, 50, &scope);
    paint_box(renderer, red, 50, 50, 100, 100, color, 1);
    render_end_effect(renderer, &scope);
    render_draw_effect(renderer, NULL, &draw, content, NULL, area, 50, 50, NULL);
    finish(renderer);
    CHECK(near(at(100, 100), 255, 0, 0, 255, 1), "passthrough %d", at(100, 100)[0]);

    struct shader wrong = define(STAGE_EFFECT, broken, 0, NULL, NULL);
    struct render_shader *failing = render_shader_create(&wrong);
    shading.shader = failing;
    for (int i = 0; i < 2000; i++) {
        report = (struct render_report){0};
        begin(renderer);
        render_begin_effect(renderer, content, NULL, area, 50, 50, &scope);
        render_end_effect(renderer, &scope);
        render_draw_effect(renderer, &shading, &draw, content, NULL, area, 50, 50, &report);
        finish(renderer);
        if (!report.building) break;
        usleep(1000);
    }
    const char *error = report.error;
    CHECK(error && (strstr(error, "0:3(") || strstr(error, "0:3:")), "error not on line 3: %s",
          error ? error : "(none)");
    if (error) printf("broken effect: %s\n", error);
    render_shader_destroy(shader);
    render_shader_destroy(red);
    render_shader_destroy(failing);
}

/* The instanced path and a box paint must put the same premultiplied colors
 * on a translucent fill and a thin inward stroke. */
static void test_lcd_glyphs(struct renderer *renderer) {
    const unsigned char mask[] = {255, 128, 0, 128};
    const float white[] = {1, 1, 1, 1};
    begin(renderer);
    render_clear(renderer, 0, 0, 0, 1);
    render_atlas_upload(renderer, 0, 8, 8, 1, 1, mask);
    /* White ink at contrast .82 has a linear coverage curve. Changing RGB
     * order or falling back to alpha must split batches on the same page. */
    const int order[] = {1, -1, 0, 1, 1};
    const int positions[] = {10, 12, 14, 16, 16};
    for (size_t i = 0; i < ARRAY_LENGTH(order); i++)
        render_draw_glyph(renderer, 0, 8, 8, 1, 1, false, .82f, order[i], MAT3_IDENTITY,
                          (struct box){positions[i], 10, 1, 1}, white);
    finish(renderer);
    CHECK(near(at(10, 10), 255, 128, 0, 255, 1), "RGB coverage");
    CHECK(near(at(12, 10), 0, 128, 255, 255, 1), "BGR coverage");
    CHECK(near(at(14, 10), 128, 128, 128, 255, 1), "grayscale capture");
    CHECK(near(at(16, 10), 255, 192, 0, 255, 1), "overlapping glyphs compose in order");
    GLboolean writes[4];
    glGetBooleanv(GL_COLOR_WRITEMASK, writes);
    CHECK(writes[0] && writes[1] && writes[2] && writes[3], "LCD must restore color writes");
}

static void test_box_geometry(struct renderer *renderer) {
    const char *const names[] = {"stroke"};
    const int counts[] = {1};
    struct shader definition =
        define(STAGE_PAINT,
               "vec4 paint(vec2 p) {\n"
               "  vec2 c = stage_box_layers(p - size * 0.5, size * 0.5, radius, stroke, pixel);\n"
               "  return vec4(0.1, 0.2, 0.3, 0.5) * c.y + vec4(1, 0, 0, 1) * (c.x - c.y);\n"
               "}\n",
               1, names, counts);
    struct render_shader *shader = render_shader_create(&definition);
    const float stroke = 0.5f;
    struct gpu_instance instance = {0, 0, 80, 64, 0.2f, 0.4f, 0.6f, 0.5f, 20, stroke};
    struct instance_buffer *buf = instance_buffer_create_raw(909, 1, &instance, 1);
    const struct instance_range range = {0, 1};
    struct render_shading shading = {shader, &stroke, {80, 64}, 20};
    const struct mat3 transforms[] = {
        mat3_affine(2, 0, 0, 0.25, 40.25, 42.25),
        {1.8, 0.5, -0.5, 1.3, 75.25, 60.75, 0.001, 0.002, 1},
    };
    for (size_t i = 0; i < ARRAY_LENGTH(transforms); i++) {
        struct mat3 t = transforms[i];
        double pad = mat3_pixel_extent(t, (struct box){0, 0, 80, 64});
        struct render_paint_draw draw = {
            .transform = t, .quad = box_inflate((struct box){0, 0, 80, 64}, pad), .opacity = 1};
        struct render_report report;
        begin(renderer);
        bool ok = painted(renderer, &shading, &draw, &report);
        finish(renderer);
        CHECK(ok, "box shader: %s", report.error ? report.error : "failed");
        if (!i) {
            CHECK(near(at(120, 42), 48, 32, 48, 112, 2), "scaled top stroke alpha %d",
                  at(120, 42)[3]);
            CHECK(near(at(40, 50), 191, 0, 0, 191, 2), "scaled left stroke alpha %d",
                  at(40, 50)[3]);
        }
        static unsigned char reference[sizeof pixels];
        memcpy(reference, pixels, sizeof pixels);

        struct render_instances_draw layer = {
            .transform = t, .opacity = 1, .border_color = {1, 0, 0, 1}};
        begin(renderer);
        render_draw_instances(renderer, buf, &layer, &range, 1);
        finish(renderer);
        int different = 0;
        for (size_t j = 0; j < sizeof pixels; j++) different += abs(reference[j] - pixels[j]) > 1;
        CHECK(!different, "paint and instance differ at %d channels for transform %zu", different,
              i);

        /* The parent's identical silhouette must not square the child's AA. */
        struct box_clip same = {.width = 80, .height = 64, .radius = 20};
        CHECK(mat3_invert(t, &same.inverse), "invert box");
        begin(renderer);
        render_set_clip(renderer, &same);
        CHECK(painted(renderer, &shading, &draw, &report), "clipped box failed");
        finish(renderer);
        different = 0;
        for (size_t j = 0; j < sizeof pixels; j++) different += abs(reference[j] - pixels[j]) > 1;
        CHECK(!different, "coincident clip changed %d channels for transform %zu", different, i);
    }
    /* Both edges of a 0.25 pixel hairline land in the same pixel. */
    struct render_paint_draw hairline = {
        .transform = mat3_affine(1, 0, 0, 0.25, 10, 20.375), .quad = {-4, -4, 88, 9}, .opacity = 1};
    shading.size[1] = 1;
    shading.radius = 0;
    struct render_report report;
    begin(renderer);
    CHECK(painted(renderer, &shading, &hairline, &report), "hairline failed");
    finish(renderer);
    CHECK(near(at(45, 20), 64, 0, 0, 64, 1) && !at(45, 19)[3] && !at(45, 21)[3],
          "quarter-pixel hairline alpha %d", at(45, 20)[3]);
    instance_buffer_unref(buf);
    render_shader_destroy(shader);
}

/* A rotated and a perspective rounded clip, then a rotated square corner.
 * The third mask exercises the texture path, including a nonzero effect origin. */
static void test_clip_geometry(struct renderer *renderer) {
    struct box_clip clips[] = {
        {.width = 128, .height = 125, .radius = 39},
        {.width = 120, .height = 110, .radius = 28},
        {.width = 130, .height = 122},
    };
    struct mat3 transforms[] = {
        mat3_affine(0.94, 0.34, -0.34, 0.94, 86, 47),
        {1.2, 0, 0, 1.2, 75, 57, 0.0015, 0.0005, 1},
        mat3_affine(0.965, -0.26, 0.26, 0.965, 45, 94),
    };
    struct pixel_box area = {16, 16, 224, 224};
    struct render_target *content = render_effect_target(renderer, 224, 224, RENDER_EFFECT_CONTENT);
    CHECK(content, "no content target for clip test");
    if (!content) return;
    for (size_t i = 0; i < ARRAY_LENGTH(clips); i++) {
        struct box_clip *clip = &clips[i];
        CHECK(mat3_invert(transforms[i], &clip->inverse), "invert clip %zu", i);
        if (i) clip->parent = &clips[i - 1];
        begin(renderer);
        struct render_effect_scope scope;
        render_begin_effect(renderer, content, NULL, area, area.x, area.y, &scope);
        render_set_clip(renderer, clip);
        render_draw_glyph_solid(renderer, MAT3_IDENTITY, (struct box){0, 0, SIZE, SIZE},
                                (const float[]){1, 1, 1, 1});
        render_end_effect(renderer, &scope);
        struct render_effect_draw draw = {MAT3_IDENTITY, {16, 16, 224, 224}, 1};
        render_draw_effect(renderer, NULL, &draw, content, NULL, area, area.x, area.y, NULL);
        finish(renderer);
        int wrong = 0, edge = 0, inside = 0;
        for (int y = 0; y < SIZE; y++) {
            for (int x = 0; x < SIZE; x++) {
                int alpha = at(x, y)[3];
                bool hit = box_clip_contains(clip, x + 0.5, y + 0.5);
                wrong += hit ? alpha < 32 : alpha > 224;
                inside += alpha == 255;
                edge += alpha > 0 && alpha < 255;
            }
        }
        CHECK(!wrong, "clip %zu disagrees with %d interior/exterior hits", i, wrong);
        CHECK(inside > 5000 && edge > 100, "clip %zu has %d interior and %d edge pixels", i, inside,
              edge);
    }
    struct box_clip behind = {.inverse = {1, 0, 0, 1, 0, 0, 0, 0, -1}, .width = 10, .height = 10};
    CHECK(!box_clip_contains(&behind, 0, 0), "point behind the viewer was picked");
}

static void test_instancing(struct renderer *renderer) {
    /* Also run on Mesa with MESA_GLES_VERSION_OVERRIDE=2.0 and
     * MESA_EXTENSION_OVERRIDE=-GL_EXT_instanced_arrays to cover the fallback. */
    const char *version = (const char *)glGetString(GL_VERSION);
    int major = 0;
    CHECK(version && sscanf(version, "OpenGL ES %d", &major) == 1, "missing GLES version");
    bool hardware = render_supports_instancing(renderer);
    CHECK(major < 3 || hardware, "missing core GLES instancing on %s", version);
    printf("instances on %s (%s): %s\n", version, glGetString(GL_RENDERER),
           hardware ? "instanced arrays" : "indexed quads");

    /* 1. Pixel-exact rendering of 3 distinct instanced quads (rounded + bordered + transparent gap). */
    struct gpu_instance small[3] = {
        {16, 16, 64, 64, 1.0f, 0.2f, 0.1f, 1.0f, 12.0f, 0.0f, 0.0f, 0.0f},
        {110, 16, 64, 64, 0.1f, 0.8f, 0.4f, 1.0f, 0.0f, 4.0f, 1.0f, 0.5f},
        {16, 110, 80, 40, 0.2f, 0.4f, 1.0f, 0.5f, 6.0f, 0.0f, 2.0f, 1.0f},
    };
    struct instance_buffer *sbuf = instance_buffer_create_raw(777, 1, small, 3);
    CHECK(sbuf && sbuf->count == 3, "small instance buffer failed");

    struct instance_range ranges[INSTANCE_CELL_COUNT];
    uint32_t vis = 0;
    int rc = instance_buffer_cull(sbuf, (struct box){0, 0, SIZE, SIZE}, ranges, &vis);
    CHECK(rc == 1 && vis == 3, "expected 1 coalesced range for 3 visible instances, got %d (%u)",
          rc, vis);

    struct render_instances_draw draw = {
        .transform = MAT3_IDENTITY,
        .opacity = 1.0,
        .time = 0.0,
        .pulse = 0.0,
        .border_color = {1.0f, 1.0f, 1.0f, 1.0f},
    };
    begin(renderer);
    render_draw_instances(renderer, sbuf, &draw, ranges, rc);
    finish(renderer);

    /* Center of quad 0 (red/orange), rounded corner outside quad 0, border & interior of quad 1, gap. */
    CHECK(near(at(48, 48), 255, 51, 26, 255, 24), "quad 0 fill %d %d %d %d", at(48, 48)[0],
          at(48, 48)[1], at(48, 48)[2], at(48, 48)[3]);
    CHECK(at(16, 16)[3] < 20, "quad 0 rounded corner not clipped (alpha=%d)", at(16, 16)[3]);
    CHECK(near(at(111, 48), 255, 255, 255, 255, 6), "quad 1 white border %d %d %d %d",
          at(111, 48)[0], at(111, 48)[1], at(111, 48)[2], at(111, 48)[3]);
    CHECK(near(at(142, 48), 26, 204, 102, 255, 24), "quad 1 interior %d %d %d %d", at(142, 48)[0],
          at(142, 48)[1], at(142, 48)[2], at(142, 48)[3]);
    CHECK(at(95, 48)[3] == 0, "gap between quads not empty (alpha=%d)", at(95, 48)[3]);
    CHECK(near(at(56, 130), 26, 51, 128, 128, 16), "quad 2 premultiplied alpha %d %d %d %d",
          at(56, 130)[0], at(56, 130)[1], at(56, 130)[2], at(56, 130)[3]);

    /* 2. Spatial hit-testing accuracy. */
    CHECK(instance_buffer_hit(sbuf, 16, 16) == -1, "clipped corner was hit");
    CHECK(instance_buffer_hit(sbuf, 19, 19) == 0, "continuous corner was missed");
    CHECK(instance_buffer_hit(sbuf, 48, 48) == 0, "hit quad 0 failed");
    CHECK(instance_buffer_hit(sbuf, 142, 48) == 1, "hit quad 1 failed");
    CHECK(instance_buffer_hit(sbuf, 56, 130) == 2, "hit quad 2 failed");
    CHECK(instance_buffer_hit(sbuf, 95, 48) == -1, "gap hit should be -1");

    /* Draw two nonadjacent ranges, then a regular paint in the same frame. */
    struct shader solid = define(STAGE_PAINT, solid_source, 1, solid_names, solid_counts);
    struct render_shader *solid_s = render_shader_create(&solid);
    const float blue[4] = {0, 0, 1, 1};
    const struct instance_range separate[] = {{0, 1}, {2, 1}};
    begin(renderer);
    render_draw_instances(renderer, sbuf, &draw, separate, ARRAY_LENGTH(separate));
    CHECK(paint_box(renderer, solid_s, 180, 180, 40, 40, blue, 1), "paint after instancing failed");
    finish(renderer);
    CHECK(at(48, 48)[3] == 255 && at(142, 48)[3] == 0 && abs(at(56, 130)[3] - 128) <= 1,
          "disjoint instance ranges were not respected");
    CHECK(near(at(200, 200), 0, 0, 255, 255, 2), "post-instancing paint corrupted: %d %d %d %d",
          at(200, 200)[0], at(200, 200)[1], at(200, 200)[2], at(200, 200)[3]);
    render_shader_destroy(solid_s);
    instance_buffer_unref(sbuf);

    /* The last quad needs indices beyond 16 bits if the fallback fails to split the batch. */
    const uint32_t count = 16385;
    struct gpu_instance *many = xcalloc(count, sizeof *many);
    many[0] = small[0];
    many[count - 1] = small[1];
    struct instance_buffer *large = instance_buffer_create_raw(778, 1, many, count);
    free(many);
    const struct instance_range whole = {0, count};
    begin(renderer);
    render_draw_instances(renderer, large, &draw, &whole, 1);
    CHECK(glGetError() == GL_NO_ERROR, "GL error drawing a large instance layer");
    finish(renderer);
    CHECK(at(48, 48)[3] == 255 && at(142, 48)[3] == 255, "large instance layer incomplete");
    instance_buffer_unref(large);

    /* 4. 10,000-node spatial chunk culling + GPU instanced throughput benchmark! */
    const uint32_t N = 10000;
    struct gpu_instance *grid = xmalloc((size_t)N * sizeof *grid);
    for (uint32_t i = 0; i < N; i++) {
        uint32_t col = i % 100;
        uint32_t row = i / 100;
        grid[i] = (struct gpu_instance){
            .x = (float)(col * 120),
            .y = (float)(row * 90),
            .width = 100.0f,
            .height = 72.0f,
            .r = (float)(col) / 100.0f,
            .g = (float)(row) / 100.0f,
            .b = 0.65f,
            .a = 1.0f,
            .radius = 8.0f,
            .border_width = 1.0f,
            .phase = (float)(i % 64) * 0.1f,
            .meta = (float)(col % 8) / 8.0f,
        };
    }
    double t_build0 = now_seconds();
    struct instance_buffer *big = instance_buffer_create_raw(888, 1, grid, N);
    double build_ms = (now_seconds() - t_build0) * 1000.0;
    free(grid);
    CHECK(big && big->count == N, "10,000 instance buffer creation failed");

    /* Full frustum -> 1 single coalesced GPU draw call. */
    rc = instance_buffer_cull(big, (struct box){-100, -100, 13000, 10000}, ranges, &vis);
    CHECK(rc == 1 && vis == N, "full frustum should coalesce to 1 range of %u, got %d (%u)", N, rc,
          vis);

    /* Zoomed-in 10% frustum -> >85% culled! */
    uint32_t vis_zoom = 0;
    int rc_zoom = instance_buffer_cull(big, (struct box){2400, 1800, 1800, 1200}, ranges, &vis_zoom);
    CHECK(rc_zoom > 0 && vis_zoom > 100 && vis_zoom < 1800,
          "zoomed frustum culling unexpected: ranges=%d visible=%u", rc_zoom, vis_zoom);

    /* Completely offscreen -> 0 ranges, 0 visible! */
    uint32_t vis_off = 999;
    int rc_off = instance_buffer_cull(big, (struct box){-5000, -5000, 1000, 1000}, ranges, &vis_off);
    CHECK(rc_off == 0 && vis_off == 0, "offscreen frustum should cull 100%%, got %d (%u)", rc_off,
          vis_off);

    /* O(1) hit-test on specific node #5432 (col=32, row=54 -> x=3840, y=4860). */
    CHECK(instance_buffer_hit(big, 3890.0, 4896.0) == 5432, "10k hit test failed (got %d)",
          instance_buffer_hit(big, 3890.0, 4896.0));

    /* GPU draw benchmark: 10,000 animated rounded SDF instances drawn into 256x256 target over 60 frames. */
    rc = instance_buffer_cull(big, (struct box){-100, -100, 13000, 10000}, ranges, &vis);
    struct render_instances_draw big_draw = {
        .transform = {SIZE / 12000.0, 0, 0, SIZE / 9000.0, 0, 0, 0, 0, 1},
        .opacity = 1.0,
        .time = 1.0,
        .pulse = 1.6,
        .border_color = {1.0f, 1.0f, 1.0f, 0.25f},
    };
    /* Warmup VBO upload on frame 0. */
    begin(renderer);
    render_draw_instances(renderer, big, &big_draw, ranges, rc);
    render_finish_frame(renderer);
    glFinish();

    const int bench_frames = 60;
    double t0 = now_seconds();
    for (int f = 0; f < bench_frames; f++) {
        big_draw.time = 1.0 + f * 0.016;
        render_begin_frame(renderer, SIZE, SIZE);
        render_clear(renderer, 0, 0, 0, 1);
        render_draw_instances(renderer, big, &big_draw, ranges, rc);
        render_finish_frame(renderer);
    }
    glFinish();
    double ms_per_frame = ((now_seconds() - t0) * 1000.0) / bench_frames;
    printf("instancing: 10,000 nodes built in %.2fms, culled zoom=%u/%u, GPU draw=%.3fms/frame (%.0f FPS)\n",
           build_ms, vis_zoom, N, ms_per_frame, 1000.0 / fmax(ms_per_frame, 1e-4));
    CHECK(ms_per_frame < 8.0, "10,000 instanced draw too slow: %.3fms/frame", ms_per_frame);
    instance_buffer_unref(big);
}

static void test_output_buffer_transform(void) {
    const int bw = 1920, bh = 1200;
    for (int tr = WL_OUTPUT_TRANSFORM_NORMAL; tr <= WL_OUTPUT_TRANSFORM_FLIPPED_270; tr++) {
        bool swapped = tr == WL_OUTPUT_TRANSFORM_90 || tr == WL_OUTPUT_TRANSFORM_270 ||
                       tr == WL_OUTPUT_TRANSFORM_FLIPPED_90 ||
                       tr == WL_OUTPUT_TRANSFORM_FLIPPED_270;
        int lw = swapped ? bh : bw;
        int lh = swapped ? bw : bh;
        struct mat3 m = output_buffer_transform(lw, lh, bw, bh, tr);
        int inv = wlr_output_transform_invert(tr);
        struct wlr_box pts[] = {{100, 200, 0, 0}, {350, 700, 0, 0}, {lw - 40, lh - 30, 0, 0}};
        for (size_t i = 0; i < ARRAY_LENGTH(pts); i++) {
            struct wlr_box expected = pts[i];
            wlr_box_transform(&expected, &expected, inv, lw, lh);
            double bx, by;
            mat3_apply(m, pts[i].x, pts[i].y, &bx, &by);
            CHECK(fabs(bx - expected.x) < 1e-6 && fabs(by - expected.y) < 1e-6,
                  "transform %d mismatch at (%d,%d): got (%.2f,%.2f), expected (%d,%d)", tr,
                  pts[i].x, pts[i].y, bx, by, expected.x, expected.y);
        }
    }
}

int main(void) {
    if (!make_context()) {
        fprintf(stderr, "No headless EGL context\n");
        return 77;
    }
    struct renderer *renderer = render_create();
    struct render_target *target = render_target_create(SIZE, SIZE, false);
    if (!renderer || !target) {
        fprintf(stderr, "Renderer setup failed\n");
        return 1;
    }
    struct gl_binding binding;
    render_target_bind(target, &binding);
    test_paint(renderer);
    test_output(renderer);
    test_ring(renderer);
    test_plane(renderer);
    test_texture(renderer);
    test_downscale(renderer);
    test_mipmap(renderer);
    test_backdrop(renderer);
    test_filter(renderer);
    test_effect(renderer);
    test_lcd_glyphs(renderer);
    test_box_geometry(renderer);
    test_clip_geometry(renderer);
    test_instancing(renderer);
    test_output_buffer_transform();
    CHECK(glGetError() == GL_NO_ERROR, "GL error");
    gl_restore_binding(&binding);
    render_target_destroy(target);
    render_destroy(renderer);
    if (failures) {
        fprintf(stderr, "%d checks failed\n", failures);
        return 1;
    }
    printf("render tests passed\n");
    return 0;
}
