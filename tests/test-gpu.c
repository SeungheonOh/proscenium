/* GPU1 packet validation and headless GLES 3 rendering. */
#include "render/gpu.h"

#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl3.h>
#include <fcntl.h>
#include <gbm.h>
#include <unistd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "render/gl.h"

static char error[512];

#define CHECK(expr)                                                                                \
    do {                                                                                           \
        if (!(expr)) {                                                                             \
            fprintf(stderr, "FAIL %d: %s (%s)\n", __LINE__, #expr, error);                         \
            exit(1);                                                                               \
        }                                                                                          \
    } while (0)

static uint32_t packet[2048];
static size_t at;
static size_t index_offset, pass_ref, attr_size;

static void word(uint32_t n) {
    CHECK(at < sizeof packet / 4);
    packet[at++] = n;
}

static void append(const void *data, size_t size) {
    CHECK(at + (size + 3) / 4 <= sizeof packet / 4);
    memcpy(&packet[at], data, size);
    at += (size + 3) / 4;
}

static void blob(const void *data, size_t size) {
    word(size);
    append(data, size);
}

static void text(const char *s) {
    blob(s, strlen(s) + 1);
}

static void draw(unsigned source, unsigned texture, float z, const float tint[4], bool pick) {
    word(0); /* program */
    word(16 | 32 | (pick ? 64 : 0) | (tint[3] < 1 ? 8 : 0));
    word(0);
    word(6);
    word(1);
    word(4); /* index slot 3 + 1 */
    word(2);
    word(1);
    word(1);
    word(1);
    word(1);
    attr_size = at;
    word(3);
    word(0);
    word(2);
    word(2);
    word(0);
    text("z");
    blob(&z, 4);
    text("Ink");
    blob(tint, 16);
    text("image");
    word(source);
    if (source == 1) pass_ref = at;
    word(texture);
    if (!pick) return;
    word(0);
    word(2);
    word(42);
    word(7);
    float matrix[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1};
    append(matrix, sizeof matrix);
}

static void begin_pass(unsigned count) {
    word(32);
    word(32);
    for (int i = 0; i < 4; i++) word(0);
    word(count);
}

static size_t encode(bool reuse, bool bad_shader) {
    at = 0;
    word(0x31555047);
    word(reuse ? 2 : 1);
    word(reuse ? 1 : 0);
    word(5);
    word(2);
    if (reuse) {
        for (unsigned i = 0; i < 5; i++) {
            word(0);
            word(i);
        }
    } else {
        word(5);
        text(bad_shader
                 ? "invalid"
                 : "#version 300 es\nlayout(location=0) in vec3 p;layout(location=1) in vec2 uv;\n"
                   "uniform float z; out vec2 v;void main(){gl_Position=vec4(p.xy,z,1.0);v=uv;}");
        text("#version 300 es\nprecision highp float; layout(std140) uniform Ink{vec4 tint;};\n"
             "in vec2 v;uniform sampler2D image;out vec4 c;void main(){c=tint*texture(image,v);}");
        const float xyz[] = {-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0};
        const float uv[] = {0, 1, 1, 1, 1, 0, 0, 0};
        const uint16_t idx[] = {0, 1, 2, 0, 2, 3};
        word(1);
        blob(xyz, sizeof xyz);
        word(1);
        blob(uv, sizeof uv);
        word(2);
        index_offset = at + 1;
        blob(idx, sizeof idx);
        word(4);
        word(1);
        word(1);
        word(4);
        word(0xffffffffu);
    }
    begin_pass(1);
    draw(2, 4, 0, (float[]){1, 0, 0, 1}, false);
    begin_pass(3);
    draw(1, 0, 0, (float[]){1, 1, 1, 1}, false);
    draw(2, 4, .5, (float[]){0, 1, 0, 1}, false); /* hidden by red */
    draw(0, 42, -.5, (float[]){0, 0, 1, .5}, true);
    return at * 4;
}

static int retired;

static void defer(void *user, void (*job)(void *), void *data) {
    CHECK(user == &retired);
    retired++;
    job(data);
}

static struct gpu_frame *decode(size_t length, struct gpu_frame *previous) {
    return gpu_frame_decode(packet, length, previous, defer, &retired, error, sizeof error);
}

static void check_color(unsigned texture, int x, int red, int blue) {
    GLuint fb;
    glGenFramebuffers(1, &fb);
    glBindFramebuffer(GL_READ_FRAMEBUFFER, fb);
    glFramebufferTexture2D(GL_READ_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
    unsigned char p[4];
    glReadPixels(x, 16, 1, 1, GL_RGBA, GL_UNSIGNED_BYTE, p);
    CHECK(abs((int)p[0] - red) <= 1 && !p[1] && abs((int)p[2] - blue) <= 1 && p[3] == 255);
    glDeleteFramebuffers(1, &fb);
    CHECK(glGetError() == GL_NO_ERROR);
}

/* A generated GLSL name can exceed the wire limit for named inputs.
 * The attribute is positional and must still be required at location 7. */
static void check_missing_attribute(void) {
    at = 0;
    uint32_t header[] = {0x31555047, 1, 0, 1, 1, 5};
    append(header, sizeof header);
    char name[280], vertex[720];
    memset(name, 'a', sizeof name - 1);
    name[sizeof name - 1] = 0;
    snprintf(vertex, sizeof vertex,
             "#version 300 es\nlayout(location=7) in vec4 %s;"
             "void main(){gl_Position=%s;}",
             name, name);
    text(vertex);
    text("#version 300 es\nprecision highp float;out vec4 c;void main(){c=vec4(1.);}");
    begin_pass(1);
    uint32_t draw[] = {0, 0, 0, 3, 1, 0, 0, 0, 0, 0};
    append(draw, sizeof draw);
    struct gpu_frame *frame = decode(at * 4, NULL);
    CHECK(frame && !gpu_frame_render(frame, NULL, 0, error, sizeof error));
    CHECK(strstr(error, "attribute location 7"));
    gpu_frame_unref(frame);
}

/* Two real instances with different attributes. A valid 32-bit subrange
 * can share an index buffer with another mesh containing larger indices. */
static void check_instances(bool indexed) {
    at = 0;
    word(0x31555047);
    word(1);
    word(0);
    word(indexed ? 5 : 4);
    word(1);
    word(5);
    text("#version 300 es\n"
         "layout(location=0) in vec2 p;layout(location=1) in float offset;\n"
         "layout(location=2) in vec3 tint;out vec3 v;\n"
         "void main(){gl_Position=vec4(p+vec2(offset,0.),0.,1.);v=tint;}");
    text("#version 300 es\nprecision highp float;in vec3 v;out vec4 c;void main(){c=vec4(v,1.);}");
    float positions[] = {-.5, -1, .5, -1, 0, 1}, shifts[] = {-.5, .5},
          colors[] = {1, 0, 0, 0, 0, 1};
    word(1);
    blob(positions, sizeof positions);
    word(1);
    blob(shifts, sizeof shifts);
    word(1);
    blob(colors, sizeof colors);
    if (indexed) {
        uint32_t indices[] = {UINT32_MAX, 0, 1, 2};
        word(3);
        blob(indices, sizeof indices);
    }
    begin_pass(1);
    uint32_t draw[] = {
        0, 1, indexed ? 1 : 0, 3, 2, indexed ? 5 : 0, 3, 0, 0, 0, 1, 2, 0, 2, 1, 1, 3, 3, 1};
    size_t instances = at + 4;
    append(draw, sizeof draw);
    packet[instances] = 3; /* third instance would read past the tint buffer */
    CHECK(!decode(at * 4, NULL));
    packet[instances] = 2;
    struct gpu_frame *frame = decode(at * 4, NULL);
    CHECK(frame);
    unsigned image = gpu_frame_render(frame, NULL, 0, error, sizeof error);
    CHECK(image);
    check_color(image, 8, 255, 0);
    check_color(image, 24, 0, 255);
    gpu_frame_unref(frame);
}

/* Different payloads share one program and two binding points. A small
 * optimized-out argument forces padding on drivers with larger alignment. */
static void check_blocks(void) {
    at = 0;
    uint32_t header[] = {0x31555047, 1, 0, 1, 1, 5};
    append(header, sizeof header);
    text("#version 300 es\n"
         "layout(std140) uniform Placement {vec4 shift;};\n"
         "void main(){vec2 p=vec2(gl_VertexID==1?1.:-1.,gl_VertexID==2?3.:-1.);"
         "gl_Position=vec4(p.x*.5+shift.x,p.y,0.,1.);}");
    text("#version 300 es\nprecision highp float;layout(std140) uniform Ink {vec4 tint;};\n"
         "out vec4 c;void main(){c=tint;}");
    begin_pass(2);
    for (unsigned i = 0; i < 2; i++) {
        uint32_t draw[] = {0, 0, 0, 3, 1, 0, 0, 0, 3, 0};
        append(draw, sizeof draw);
        text("unused");
        blob((float[]){1}, 4);
        text("Ink");
        blob((float[]){!i, 0, i, 1}, 16);
        text("Placement");
        blob((float[]){i ? .5 : -.5, 0, 0, 0}, 16);
    }
    struct gpu_frame *frame = decode(at * 4, NULL);
    CHECK(frame);
    GLint alignment;
    glGetIntegerv(GL_UNIFORM_BUFFER_OFFSET_ALIGNMENT, &alignment);
    GLuint buffer;
    glGenBuffers(1, &buffer);
    glBindBuffer(GL_UNIFORM_BUFFER, buffer);
    glBufferData(GL_UNIFORM_BUFFER, alignment + 32, NULL, GL_STATIC_DRAW);
    glBindBufferRange(GL_UNIFORM_BUFFER, 1, buffer, alignment, 32);
    GLuint image = gpu_frame_render(frame, NULL, 0, error, sizeof error);
    CHECK(image);
    GLint name;
    GLint64 offset, bytes;
    glGetIntegeri_v(GL_UNIFORM_BUFFER_BINDING, 1, &name);
    glGetInteger64i_v(GL_UNIFORM_BUFFER_START, 1, &offset);
    glGetInteger64i_v(GL_UNIFORM_BUFFER_SIZE, 1, &bytes);
    CHECK((GLuint)name == buffer && offset == alignment && bytes == 32);
    check_color(image, 6, 255, 0);
    check_color(image, 22, 0, 255);

    /* A resized stream may shrink to zero, then be needed again when an
     * earlier snapshot is drawn with the same retained target. */
    at = 0;
    uint32_t clear[] = {0x31555047, 2, 1, 0, 1};
    append(clear, sizeof clear);
    begin_pass(0);
    struct gpu_frame *empty = decode(at * 4, frame);
    CHECK(empty && gpu_frame_render(empty, NULL, 0, error, sizeof error) == image);
    CHECK(gpu_frame_render(frame, NULL, 0, error, sizeof error) == image);
    check_color(image, 6, 255, 0);
    check_color(image, 22, 0, 255);
    gpu_frame_unref(empty);
    glDeleteBuffers(1, &buffer);
    gpu_frame_unref(frame);
}

/* Supply the full declaration in both cases so only the layer limit
 * distinguishes them, independent of payload length checks. */
static void check_layer_limit(void) {
    static const float texels[257 * 4];
    for (unsigned layers = 256; layers <= 257; layers++) {
        at = 0;
        uint32_t header[] = {0x31555047, 1, 0, 1, 1, 7, 1, 1, layers};
        append(header, sizeof header);
        blob(texels, layers * 16);
        begin_pass(0);
        struct gpu_frame *frame = decode(at * 4, NULL);
        CHECK((frame != NULL) == (layers == 256));
        gpu_frame_unref(frame);
    }
}

/* Read two layers from the vertex shader while sampling an ordinary
 * texture in the fragment shader. The selected texel is just right of the
 * center and exceeds 1.0 before scaling, so filtering and format matter. */
static void check_array_texture(void) {
    at = 0;
    uint32_t header[] = {0x31555047, 1, 0, 3, 1, 5};
    append(header, sizeof header);
    text("#version 300 es\n"
         "uniform highp sampler2DArray layers; flat out vec4 a,b;\n"
         "void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);"
         "a=textureLod(layers,vec3(.51,.5,0.),0.);"
         "b=texelFetch(layers,ivec3(1,0,1),0);}");
    text("#version 300 es\nprecision highp float; uniform sampler2D image;\n"
         "flat in vec4 a,b; out vec4 c;void main(){"
         "c=(gl_FragCoord.x<16.?a:b)*vec4(.5,1.,.5,1.)*texture(image,vec2(.5));}");
    size_t array = at;
    uint32_t shape[] = {7, 2, 1, 2};
    append(shape, sizeof shape);
    const float texels[] = {0, 1, 0, 1, 2, 0, 0, 1, 0, 1, 0, 1, 0, 0, 2, 1};
    blob(texels, sizeof texels);
    uint32_t white[] = {4, 1, 1, 4, 0xffffffffu};
    append(white, sizeof white);
    begin_pass(3);
    uint32_t draw[] = {0, 0, 0, 3, 1, 0, 0, 0, 0, 2};
    append(draw, sizeof draw);
    text("image");
    word(2);
    size_t image_slot = at;
    word(2);
    text("layers");
    word(2);
    size_t array_slot = at;
    word(1);

    /* Repeat both bindings, then move the array and ordinary sampler to
     * opposite units. On the next render the first draw must move them back. */
    for (unsigned i = 0; i < 2; i++) {
        append(draw, sizeof draw);
        text(i ? "layers" : "image");
        word(2);
        word(i ? 1 : 2);
        text(i ? "image" : "layers");
        word(2);
        word(i ? 2 : 1);
    }

    unsigned length = at * 4;
    uint32_t invalid[][2] = {{1, 8193}, {2, 0},  {3, 0},          {3, 257},
                             {3, 1},    {4, 60}, {5, 0x7fc00000}, {20, 0x7f800000}};
    for (size_t i = 0; i < sizeof invalid / sizeof *invalid; i++) {
        size_t field = array + invalid[i][0];
        uint32_t original = packet[field];
        packet[field] = invalid[i][1];
        CHECK(!decode(length, NULL));
        packet[field] = original;
    }
    GLuint saved[2], sampler;
    glGenTextures(2, saved);
    glGenSamplers(1, &sampler);
    glActiveTexture(GL_TEXTURE1);
    glBindTexture(GL_TEXTURE_2D, saved[0]);
    glBindTexture(GL_TEXTURE_2D_ARRAY, saved[1]);
    glBindSampler(1, sampler);
    glActiveTexture(GL_TEXTURE3);
    glPixelStorei(GL_UNPACK_IMAGE_HEIGHT, 6);
    glPixelStorei(GL_UNPACK_SKIP_IMAGES, 2);

    struct gpu_frame *frame = decode(length, NULL);
    CHECK(frame);
    for (unsigned i = 0; i < 2; i++) {
        GLuint image = gpu_frame_render(frame, NULL, i, error, sizeof error);
        CHECK(image);
        check_color(image, 8, 255, 0);
        check_color(image, 24, 0, 255);
    }
    gpu_frame_unref(frame);
    /* Neither sampler type may see the caller's texture through a mismatched binding. */
    size_t slots[] = {array_slot, image_slot};
    for (unsigned i = 0; i < 2; i++) {
        uint32_t original = packet[slots[i]];
        packet[slots[i]] = packet[slots[1 - i]];
        frame = decode(length, NULL);
        CHECK(frame && !gpu_frame_render(frame, NULL, 0, error, sizeof error));
        CHECK(strstr(error, "incompatible GPU binding"));
        gpu_frame_unref(frame);
        packet[slots[i]] = original;
    }

    GLint value;
    glGetIntegerv(GL_ACTIVE_TEXTURE, &value);
    CHECK(value == GL_TEXTURE3);
    glActiveTexture(GL_TEXTURE1);
    glGetIntegerv(GL_TEXTURE_BINDING_2D, &value);
    CHECK((GLuint)value == saved[0]);
    glGetIntegerv(GL_TEXTURE_BINDING_2D_ARRAY, &value);
    CHECK((GLuint)value == saved[1]);
    glGetIntegerv(GL_SAMPLER_BINDING, &value);
    CHECK((GLuint)value == sampler);
    glGetIntegerv(GL_UNPACK_IMAGE_HEIGHT, &value);
    CHECK(value == 6);
    glGetIntegerv(GL_UNPACK_SKIP_IMAGES, &value);
    CHECK(value == 2);
    glPixelStorei(GL_UNPACK_IMAGE_HEIGHT, 0);
    glPixelStorei(GL_UNPACK_SKIP_IMAGES, 0);
    glActiveTexture(GL_TEXTURE0);
    glDeleteSamplers(1, &sampler);
    glDeleteTextures(2, saved);
    CHECK(glGetError() == GL_NO_ERROR);
}

int main(void) {
    check_layer_limit();
    size_t length = encode(false, false);
    for (size_t i = 0; i < length; i++) CHECK(!decode(i, NULL) && error[0]);
    CHECK(!decode(length + 4, NULL));
    size_t bad[] = {0, 1, 2, 3, 4, index_offset, pass_ref, attr_size};
    for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) {
        uint32_t old = packet[bad[i]];
        packet[bad[i]] = i == 1 ? 0 : UINT32_MAX;
        CHECK(!decode(length, NULL) && error[0]);
        packet[bad[i]] = old;
    }
    struct gpu_frame *first = decode(length, NULL);
    CHECK(first && gpu_frame_width(first) == 32 && gpu_frame_height(first) == 32);
    size_t n;
    CHECK(gpu_frame_surfaces(first, &n)[0] == 42 && n == 1);
    const struct gpu_pick *pick = gpu_frame_picks(first, &n);
    CHECK(n == 1 && pick->surface == 42 && pick->id == 7 && pick->positions[0] == -1 &&
          pick->uv[1] == 1 && pick->index_size == 2 && pick->count == 6);
    length = encode(true, false);
    CHECK(!decode(length, NULL));
    struct gpu_frame *second = decode(length, first);
    CHECK(second && gpu_frame_picks(second, &n)->bounds == pick->bounds && !retired);

    PFNEGLGETPLATFORMDISPLAYEXTPROC get_display =
        (PFNEGLGETPLATFORMDISPLAYEXTPROC)eglGetProcAddress("eglGetPlatformDisplayEXT");
    int fd = open("/dev/dri/renderD128", O_RDWR | O_CLOEXEC);
    struct gbm_device *gbm = fd >= 0 ? gbm_create_device(fd) : NULL;
    EGLDisplay display =
        get_display && gbm ? get_display(EGL_PLATFORM_GBM_KHR, gbm, NULL) : EGL_NO_DISPLAY;
    if (get_display && !eglInitialize(display, NULL, NULL))
        display = get_display(EGL_PLATFORM_SURFACELESS_MESA, EGL_DEFAULT_DISPLAY, NULL);
    EGLint attrs[] = {EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE};
    EGLContext context = EGL_NO_CONTEXT;
    if (eglInitialize(display, NULL, NULL) && eglBindAPI(EGL_OPENGL_ES_API))
        context = eglCreateContext(display, EGL_NO_CONFIG_KHR, EGL_NO_CONTEXT, attrs);
    if (context == EGL_NO_CONTEXT ||
        !eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, context)) {
        gpu_frame_unref(first);
        gpu_frame_unref(second);
        eglTerminate(display);
        if (gbm) gbm_device_destroy(gbm);
        if (fd >= 0) close(fd);
        return 77;
    }
    unsigned white = ~0u;
    GLuint texture = gl_create_texture(1, 1, &white, GL_RGBA), sampler;
    glGenSamplers(1, &sampler);
    glBindSampler(0, sampler);
    glBindTexture(GL_TEXTURE_2D, texture);
    glActiveTexture(GL_TEXTURE3);
    glEnable(GL_SCISSOR_TEST);
    glScissor(2, 3, 1, 1);
    glViewport(10, 20, 350, 400);
    glDisable(GL_BLEND);
    glDisable(GL_DEPTH_TEST);
    glDepthMask(GL_FALSE);
    glColorMask(GL_FALSE, GL_TRUE, GL_FALSE, GL_TRUE);
    glDepthRangef(1, 0);
    glEnable(GL_RASTERIZER_DISCARD);
    GLuint image = gpu_frame_render(first, &texture, 1, error, sizeof error);
    CHECK(image && !error[0] && glGetError() == GL_NO_ERROR);
    GLint v[4];
    glGetIntegerv(GL_VIEWPORT, v);
    CHECK(v[0] == 10 && v[1] == 20 && v[2] == 350 && v[3] == 400);
    glGetIntegerv(GL_ACTIVE_TEXTURE, v);
    CHECK(v[0] == GL_TEXTURE3 && glIsEnabled(GL_SCISSOR_TEST));
    glActiveTexture(GL_TEXTURE0);
    glGetIntegerv(GL_TEXTURE_BINDING_2D, v);
    CHECK((GLuint)v[0] == texture && !glIsEnabled(GL_BLEND) && !glIsEnabled(GL_DEPTH_TEST));
    glGetIntegerv(GL_SAMPLER_BINDING, v);
    CHECK((GLuint)v[0] == sampler);
    glGetIntegerv(GL_DEPTH_WRITEMASK, v);
    CHECK(v[0] == GL_FALSE);
    glGetIntegerv(GL_COLOR_WRITEMASK, v);
    CHECK(!v[0] && v[1] && !v[2] && v[3]);
    CHECK(glIsEnabled(GL_RASTERIZER_DISCARD));
    GLfloat depth[2];
    glGetFloatv(GL_DEPTH_RANGE, depth);
    CHECK(depth[0] == 1 && depth[1] == 0);
    glDisable(GL_RASTERIZER_DISCARD);
    glDepthRangef(0, 1);
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    check_color(image, 16, 128, 128);
    CHECK(gpu_frame_render(first, NULL, 1, error, sizeof error) == image);
    check_color(image, 16, 128, 128); /* unchanged generation reuses the rendered pass */
    CHECK(gpu_frame_render(first, NULL, 2, error, sizeof error) == image);
    check_color(image, 16, 255, 0); /* missing surface is transparent */
    CHECK(gpu_frame_render(second, &texture, 2, error, sizeof error) == image);
    check_color(image, 16, 128, 128);
    gpu_frame_unref(first);
    CHECK(!retired);
    gpu_frame_unref(second);
    CHECK(retired == 1 && !glIsTexture(image));
    struct gpu_frame *bad_program = decode(encode(false, true), NULL);
    CHECK(bad_program && !gpu_frame_render(bad_program, NULL, 1, error, sizeof error) && error[0]);
    gpu_frame_unref(bad_program);
    check_missing_attribute();
    check_instances(false);
    check_instances(true);
    check_blocks();
    check_array_texture();
    glDeleteSamplers(1, &sampler);
    glDeleteTextures(1, &texture);
    CHECK(glGetError() == GL_NO_ERROR);
    eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    eglDestroyContext(display, context);
    eglTerminate(display);
    if (gbm) gbm_device_destroy(gbm);
    if (fd >= 0) close(fd);
    puts("GPU packet, depth, color, texture array, state, picking and resource tests passed");
    return 0;
}
