/*
 * Direct GLES renderer for display items.
 *
 * Every primitive draws through a struct mat3 mapping the item's local units to
 * buffer pixels, so rotation, zoom and perspective keep corners, borders and
 * texture filtering exact. Everything but textures is drawn by the director's
 * shaders (shader.h), evaluated in local units. Colors are premultiplied RGBA
 * in 0..1.
 *
 * GL state: everything here runs where the renderer's context is current (the
 * render thread, or the main thread in wlroots' context without one), and the
 * caller binds the frame's framebuffer; render_begin_frame sets the viewport,
 * premultiplied blending and the scissor test, and render_finish_frame disables the
 * scissor test and the vertex arrays again. Blending stays enabled, as wlroots sets
 * its own per draw.
 * Buffer pixel (0, 0) is GL window pixel (0, 0): rows run in buffer order, as
 * they lie in memory.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "core/geometry.h"
#include "render/gl.h"

struct renderer;

/* A texture to sample: GL_TEXTURE_2D or GL_TEXTURE_EXTERNAL_OES, WIDTH x HEIGHT texels. */
struct render_texture {
    GLenum target;
    GLuint name;
    int width, height;
    /* False for formats without alpha, whose alpha channel is ignored. */
    bool has_alpha;
};

/*
 * A client buffer's texture. SOURCE and GENERATION identify its content: a
 * mipmapped copy is remade when either changes.
 */
struct render_surface {
    struct render_texture texture;
    const void *source;
    uint64_t generation;
};

/* Texture coordinates of the top-left, top-right, bottom-left and bottom-right corners. */
extern const double RENDER_FULL_UV[8];

struct wlr_dmabuf_attributes;

/*
 * The framebuffer drawing into the dma-buf DMABUF of an output buffer, imported the
 * first time KEY (the buffer) is asked for; 0 when it cannot be, asked again next
 * time. Framebuffers belong to the context they were made in: the renderer's.
 */
GLuint render_buffer_framebuffer(struct renderer *renderer, const void *key,
                                 const struct wlr_dmabuf_attributes *dmabuf);
/* Delete KEY's framebuffer, if any: its buffer is gone, and its address may come again. */
void render_forget_buffer(struct renderer *renderer, const void *key);

/* Compile the programs; NULL when the context cannot run them. */
struct renderer *render_create(void);
/* Only GLES 3 contexts can run programmable mesh passes. */
bool render_supports_gpu(const struct renderer *renderer);
/* Finish queued 2D primitives before switching to another GL pipeline. */
void render_flush(struct renderer *renderer);
/* Free every program, texture and target, in the renderer's context. */
void render_destroy(struct renderer *renderer);

/*
 * Start drawing a WIDTH x HEIGHT buffer into the bound framebuffer: reset the
 * viewport, blending, scissor (to the whole buffer) and the frame's spare time.
 */
void render_begin_frame(struct renderer *renderer, int width, int height);
/* Limit drawing to buffer pixels (X, Y, WIDTH, HEIGHT) of the bound target. */
void render_set_scissor(struct renderer *renderer, int x, int y, int width, int height);
/* Intersect the scissor with CLIP and all its parents. Borrowed immutable
 * buffer-to-local planes, valid until replaced. NULL disables the masks. */
void render_set_clip(struct renderer *renderer, const struct box_clip *clip);
/* Fill the scissor rectangle with a premultiplied color. */
void render_clear(struct renderer *renderer, double red, double green, double blue, double alpha);
/*
 * Hand the GPU the commands recorded so far, at most every millisecond, so it
 * draws while the frame is still being recorded. Call between items.
 */
void render_submit(struct renderer *renderer);
/* End the frame: scissor and vertex arrays off, commands flushed, GL errors logged. */
void render_finish_frame(struct renderer *renderer);

/*
 * Whether this frame has time left (of 3 ms) for work that could wait, such as
 * rasterizing text or making mipmaps: a burst of it spreads over frames.
 */
bool render_spare_time(const struct renderer *renderer);
/* Charge the time since SINCE (now_seconds()) to this frame's spare time. */
void render_spend_spare_time(struct renderer *renderer, double since);

/* A shader of the registry (shader.h), as the renderer builds it. */
struct shader;
struct render_shader;

/*
 * SHADER as the renderer draws it. Its programs start building on the driver's
 * threads, where it has them, when it is first drawn: a paint's or an effect's, or a
 * filter's over ordinary textures or external images. Touches no GL: any thread.
 */
struct render_shader *render_shader_create(const struct shader *shader);
void render_shader_destroy(struct render_shader *shader);

/* What a shader draws with: its uniforms and what it sees of its node. */
struct render_shading {
    struct render_shader *shader;
    /* Its uniforms, flattened in declaration order. */
    const float *values;
    /* The node's box and corner radius, the shading's clock, and the pointer, in local units. */
    double size[2], radius, time, pointer[2];
    /* For a shader reading the output: local units to output-logical pixels and back, and
     * the output's size in them. */
    struct mat3 to_output, from_output;
    double output_size[2];
};

/* Whether SHADER's program is built and ran, so what it draws can be relied on. */
bool render_shader_ready(const struct render_shader *shader);
/* Start building SHADER's program, as soon as it is defined: the driver builds it on threads
 * of its own (KHR_parallel_shader_compile) while frames go on, so its first use need not
 * wait as long, if at all. On the renderer's thread. */
void render_shader_start(struct renderer *renderer, struct render_shader *shader);
/* Whether the driver builds programs on threads of its own; fixed once RENDERER is made. */
bool render_parallel_compile(const struct renderer *renderer);
/* Whether the GLES driver is freedreno (Qualcomm Adreno). */
bool render_is_freedreno(const struct renderer *renderer);

/* What became of the shader a draw asked for. */
struct render_report {
    /* Its program finished building just now. */
    bool built;
    /* Its program is still building. */
    bool building;
    /* It failed to build, compile log lines counted from the source's first. */
    const char *error;
};

/*
 * Drawn small, a texture is box filtered over one output pixel's footprint: a
 * minified window keeps its text legible instead of shimmering under a single
 * bilinear tap.
 */
struct render_texture_draw {
    /* Local units to buffer pixels, and the local box drawn. */
    struct mat3 transform;
    struct box box;
    /* Texture coordinates of the box's top-left, top-right, bottom-left and bottom-right. */
    const double *uv;
    /* Only MASK's corners are rounded, by RADIUS (0 for none): popups outside it are untouched;
     * with CLIP, nothing outside CUT is drawn either, a box around MASK. */
    struct box mask;
    double radius, opacity;
    bool clip;
    struct box cut;
};

/*
 * Draw TEXTURE, through FILTER's shader unless it is NULL. False when the
 * texture's target has no program (external images on a context without
 * them). A filter that cannot run yet is left out, and REPORT says why.
 */
bool render_draw_texture(struct renderer *renderer, const struct render_texture *texture,
                         const struct render_texture_draw *draw,
                         const struct render_shading *filter, struct render_report *report);

/*
 * The texture of SLOT's half-size mipmapped copy of SURFACE, remade when its
 * source or generation changed while the frame has spare time; 0 while there is
 * none. Copies unused for two seconds go at render_sweep.
 */
GLuint render_surface_mipmap(struct renderer *renderer, uint64_t slot,
                             const struct render_surface *surface);
/* Keep SLOT's mipmap, if it has one: a frame drawn shows its surface. */
void render_touch_mipmap(struct renderer *renderer, uint64_t slot);
/*
 * Draw a client surface as render_draw_texture does. Drawn at half size or less,
 * it is sampled once from a mipmapped copy kept under SLOT, unless SLOT is 0 or
 * the surface is under 64 pixels on a side.
 */
bool render_draw_surface(struct renderer *renderer, const struct render_surface *surface,
                         const struct render_texture_draw *draw,
                         const struct render_shading *filter, uint64_t slot,
                         struct render_report *report);

/*
 * A texture the compositor uploads itself, such as rendered text or a decoded image, in a
 * slot. What each slot holds, and when it goes, the main thread decides (content.c).
 */
struct render_raster {
    GLuint texture;
    int width, height;
    /* The texture render_install_raster_rows is filling, taking TEXTURE's place when full. */
    GLuint filling;
};

/* The raster SLOT holds, or NULL. */
struct render_raster *render_slot_raster(struct renderer *renderer, uint64_t slot);
/* Upload PIXELS, WIDTH x HEIGHT tightly packed in FORMAT (GL_RGBA or GL_BGRA_EXT,
 * premultiplied), as SLOT's raster. */
void render_install_raster(struct renderer *renderer, uint64_t slot, const void *pixels, int width,
                           int height, GLenum format);
/* Upload ROWS rows of PIXELS from row Y on, PIXELS being as render_install_raster's, into the
 * texture that becomes SLOT's raster once its last row is in: row 0 starts it, and SLOT's
 * texture till then, if any, is drawn meanwhile. */
void render_install_raster_rows(struct renderer *renderer, uint64_t slot, const void *pixels,
                                int width, int height, int y, int rows, GLenum format);
/* Delete SLOT's raster, if any. */
void render_drop_raster(struct renderer *renderer, uint64_t slot);
/* Delete the texture render_install_raster_rows was filling for SLOT, if any, keeping SLOT's
 * raster as it is. */
void render_drop_filling(struct renderer *renderer, uint64_t slot);
/* Delete blur chains, effect targets and mipmaps unused for two seconds before NOW, but the
 * targets kept at rest for the next effect (render.c, TARGET_REST). Rasters go when
 * render_drop_raster says. */
void render_sweep(struct renderer *renderer, double now);
/* Seconds targets stay at rest unused: past them, render_sweep frees them too. */
#define RENDER_TARGET_REST (5 * 60)
/* Delete the targets kept at rest too, and let none used before NOW rest, as when an output
 * went or changed size. */
void render_drop_resting(struct renderer *renderer, double now);
/* Draw RASTER as render_draw_texture does. */
void render_draw_raster(struct renderer *renderer, const struct render_raster *raster,
                        const struct render_texture_draw *draw, const struct render_shading *filter,
                        struct render_report *report);

/*
 * Glyphs. Text draws as quads from atlas pages of the glyphs it uses, one per font,
 * scale and quarter-pixel phase, batched like paints: everything on screen in one
 * font set goes to the GPU in a draw or two. The main thread places glyphs on the
 * pages (content.c); here are the pages' textures.
 */
#define RENDER_ATLAS_SIZE 1024
#define RENDER_ATLAS_PAGES 4

/* Put a glyph's premultiplied RGBA PIXELS, WIDTH x HEIGHT tightly packed, at (X, Y) of PAGE. */
void render_atlas_upload(struct renderer *renderer, int page, int x, int y, int width, int height,
                         const void *pixels);
/* Clear every page, for the atlas to start over. */
void render_atlas_clear(struct renderer *renderer);
/* Queue the glyph at (X, Y), WIDTH x HEIGHT, of PAGE over the local BOX through TRANSFORM, in
 * premultiplied COLOR at CONTRAST, or in its own colors when COLORED.
 * LCD selects RGB (1) or BGR (-1) masks only on opaque outputs. Zero uses
 * alpha coverage, also available on LCD masks for resampled captures. */
void render_draw_glyph(struct renderer *renderer, int page, int x, int y, int width, int height,
                       bool colored, float contrast, int lcd, struct mat3 transform, struct box box,
                       const float color[4]);
/* Queue a GPU-native solid text decoration quad (background, underline, strikethrough) inside
 * the active glyph batch so rich markup draws in the same GPU draw call without Cairo fallback. */
void render_draw_glyph_solid(struct renderer *renderer, struct mat3 transform, struct box box,
                             const float color[4]);

/* How far beyond what it blurs a backdrop blur of RADIUS output pixels samples; a blur of
 * under a pixel reads the backdrop as it is. */
int render_blur_margin(double radius);

/* What a paint covers. */
struct render_paint_draw {
    /* Local units to buffer pixels. */
    struct mat3 transform;
    /* The local area it draws: its node's box grown by its extent. */
    struct box quad;
    /* Inside HOLE, when HOLED, it draws nothing, as a border alone or a shadow under an
     * opaque fill: it is drawn as a ring. */
    bool holed;
    struct box hole;
    /* It covers the whole target, its plane placed by TRANSFORM, instead of QUAD. */
    bool plane;
    double opacity;
    /* For a paint reading its backdrop: the buffer area it reads, and the blur, in
     * output pixels, of what it reads there. */
    struct pixel_box area;
    double blur;
};

/*
 * Paint through SHADING's paint shader. False, with REPORT saying why, while
 * its program builds or once it failed. A small paint (up to 128x128 buffer
 * pixels, not a plane) reading neither its backdrop, its output nor its clock,
 * with values that fit the driver's attributes and varyings, takes them per
 * vertex instead of as uniforms, so such paints of one shader drawn back to
 * back go to the GPU as one draw: they are queued until the renderer draws
 * anything else, changes the scissor or target, hands commands to the GPU
 * (render_submit) or ends the frame.
 */
bool render_draw_paint(struct renderer *renderer, const struct render_shading *shading,
                       const struct render_paint_draw *draw, struct render_report *report);

enum render_effect_role {
    RENDER_EFFECT_CONTENT,
    RENDER_EFFECT_BACKDROP,
    RENDER_EFFECT_CLIP,
};

/*
 * A target of stepped WIDTH x HEIGHT pixels (sizes rounded up to a multiple of 256), for
 * an effect's content or backdrop at the current nesting depth: one of that exact stepped
 * size, or a new one; NULL when the driver cannot make one. Unused for two seconds, it goes
 * at render_sweep unless it stays at rest.
 */
struct render_target *render_effect_target(struct renderer *renderer, int width, int height,
                                           enum render_effect_role role);
/* A 1x1 target kept for priming newly uploaded textures on the renderer's context. */
struct render_target *render_upload_scratch(struct renderer *renderer);

/* A long clip chain is rendered into MASK, starting at buffer pixel (X, Y). */
struct render_clip {
    const struct box_clip *chain;
    const struct render_target *mask;
    int x, y;
};

/* What render_end_effect restores. */
struct render_effect_scope {
    struct gl_binding binding;
    int depth, origin_x, origin_y;
    int viewport_width, viewport_height;
    int scissor[4];
    struct render_clip clip;
};

/*
 * Start drawing an effect's content into CONTENT, whose first pixel is buffer
 * pixel (ORIGIN_X, ORIGIN_Y): copy what is drawn so far in buffer AREA into
 * BACKDROP when given, bind CONTENT as if it were the whole buffer, nest one
 * level deeper, and clear AREA, which becomes the scissor, to transparent.
 */
void render_begin_effect(struct renderer *renderer, const struct render_target *content,
                         const struct render_target *backdrop, struct pixel_box area, int origin_x,
                         int origin_y, struct render_effect_scope *scope);
/* A standalone texture uses its own pixel space, even on a smaller output. */
void render_begin_surface(struct renderer *renderer, const struct render_target *target,
                          struct render_effect_scope *scope);
/* Return to the target, nesting and scissor render_begin_effect left. */
void render_end_effect(struct renderer *renderer, const struct render_effect_scope *scope);

/* What an effect covers: the local QUAD through TRANSFORM. */
struct render_effect_draw {
    struct mat3 transform;
    struct box quad;
    double opacity;
};

/*
 * Draw an effect's content through SHADING's effect shader within buffer AREA,
 * sampling CONTENT and BACKDROP (may be NULL), whose first pixel is buffer pixel
 * (ORIGIN_X, ORIGIN_Y). While the shader cannot run, as REPORT says, or with
 * SHADING NULL, the content is drawn as it is.
 */
void render_draw_effect(struct renderer *renderer, const struct render_shading *shading,
                        const struct render_effect_draw *draw, const struct render_target *content,
                        const struct render_target *backdrop, struct pixel_box area, int origin_x,
                        int origin_y, struct render_report *report);

struct instance_buffer;
struct instance_range;

/* Parameters for drawing a frustum-culled GPU-instanced primitive layer. */
struct render_instances_draw {
    struct mat3 transform;
    double opacity;
    double time;
    double pulse;
    float border_color[4]; /* straight RGBA */
};

/* Whether the current GLES context can draw instances directly from a persistent VBO. */
bool render_supports_instancing(const struct renderer *renderer);

/*
 * Draw RANGES[0..RANGE_COUNT) from BUF. GLES 3 and GLES 2 with instanced arrays
 * draw directly from the instance VBO. Other contexts feed the same shader
 * bounded batches of indexed quads with the record repeated at each corner.
 */
void render_draw_instances(struct renderer *renderer, const struct instance_buffer *buf,
                           const struct render_instances_draw *draw,
                           const struct instance_range *ranges, int range_count);
