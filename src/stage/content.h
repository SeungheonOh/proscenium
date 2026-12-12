/*
 * Text and image nodes on top of the media module: cached layouts, rasters per
 * output at the scale they are seen, and images shared by path.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "core/geometry.h"
#include "ui/media.h"
#include "render/render.h"
#include "compositor/server.h"

void content_init(struct server *server);
/* The size of the text that PROPS, a JSON object of Text props or NULL, declares. */
bool content_measure_text(struct server *server, const struct json_value *props, double *width,
                          double *height, struct protocol_error *error);
/* Query hit-testing, caret geometry, selection rects, and visual lines for PROPS. */
bool content_query_text(struct server *server, const struct json_value *props,
                        const struct media_text_query *query, struct media_text_query_result *out,
                        struct protocol_error *error);
void content_finish(struct server *server);

/* NODE's text layout, measured again only after its style changed; NULL for none. */
const struct media_text_layout *content_text_layout(struct server *server, struct node *node);
/* Straight-alpha text color into COLOR; undeclared text is black. Return its alpha. */
double content_text_color(const struct node *node, double color[4]);
/* Identifies a raster of LAYOUT in COLOR for DEVICE. */
uint64_t content_text_key(const struct media_text_layout *layout, const double color[4],
                          struct media_text_device device);
/*
 * Frames. The main thread decides what is uploaded where the renderer draws: rasters by
 * slot and glyphs on the atlas. What a frame needs goes with it as uploads, put in
 * place before it draws, in order.
 */
enum content_upload_kind {
    CONTENT_RASTER,
    /* Rows Y to Y + ROWS of a raster, uploaded a slice a frame; the last owns the pixels. */
    CONTENT_RASTER_ROWS,
    CONTENT_GLYPH,
    CONTENT_DROP_RASTER,
    /* The texture a sliced raster was going up into, left unfinished: its raster as shown
     * stays. Owns the pixels the slices before it read, freed once they are all done. */
    CONTENT_DROP_FILLING,
    CONTENT_CLEAR_ATLAS,
};

struct content_upload {
    enum content_upload_kind kind;
    /* Rasters: the slot. */
    uint64_t slot;
    /* The pixels, owned: a raster's in FORMAT, a glyph's RGBA as in media_glyph_mask. */
    struct media_pixels pixels;
    GLenum format;
    /* Glyphs: where on which atlas page; raster rows: from where, how many. */
    int page, x, y, rows;
};

/* A glyph a text item draws: its place on the atlas, its box in the text's units,
 * and optional per-run straight RGBA color override (negative RGB inherits base RGB).
 * When SOLID is true, this is a GPU-native decoration quad (background, underline,
 * or strikethrough) drawn in the same glyph batch without sampling the atlas. */
struct content_glyph {
    int page, x, y, width, height;
    bool colored;
    int8_t lcd; /* +1 for horizontal RGB, -1 for BGR, 0 for grayscale or color glyphs. */
    bool solid;
    bool has_color;
    float color[4];
    struct box box;
};

/* Keep SLOT's raster, if any: its text is shown, if not drawn again. */
void content_touch_raster(struct server *server, uint64_t slot);
/* A frame started drawing: the next slice of a large raster goes up behind it. */
void content_frame_started(struct server *server);
/* Start preparing a frame: UPLOADS takes what earlier work left (rasters dropped, the atlas
 * starting over), and the frame's time for rasterizing new text starts. */
void content_frame_begin(struct server *server, struct vec *uploads);
/* Put UPLOADS in place, where the renderer draws. */
void content_apply_uploads(struct renderer *renderer, const struct vec *uploads);
/* Free what UPLOADS hold, on the main thread. */
void content_free_uploads(struct vec *uploads);

/* Whether NODE draws as atlas glyphs. If neither path reaches SCALE, choose the
 * sharper one and limit SCALE accordingly. RASTER_LIMIT fits the whole text. */
bool content_text_glyphs(struct server *server, struct node *node, double raster_limit,
                         double *scale);
/*
 * NODE's text as glyphs for DEVICE, appended to GLYPHS, with what they need in UPLOADS. False
 * when the frame had no time or atlas room left for some: they stand in from the scale it
 * last drew at, or the text is left out, until a later frame.
 */
bool content_text_prepare_glyphs(struct server *server, struct node *node,
                                 struct media_text_device device, struct mat3 transform,
                                 struct box visible, struct vec *glyphs, struct vec *uploads);
/*
 * Whether SLOT holds a raster of NODE's text to draw: KEY's, or one at another scale
 * while the worker renders it, at RASTER_SCALE; with what it needs in UPLOADS.
 */
bool content_text_prepare_raster(struct server *server, struct node *node, int output_index,
                                 uint64_t slot, uint64_t key, struct media_text_device device,
                                 const double color[4], struct vec *uploads, double *raster_scale);

/* The image NODE shows, or NULL. */
struct media_image *content_image(struct server *server, struct node *node);
/* IMAGE is drawn as QUAD with UV (content_image_fit) at SCALE device pixels per unit: a
 * vector image rasterized smaller than that is rasterized again, larger. */
void content_image_drawn(struct media_image *image, struct box quad, const double uv[8],
                         double scale);
/* Whether IMAGE has pixels to draw now; released ones decode again. */
bool content_image_shown(struct server *server, struct media_image *image);
/* Names the texture IMAGE's slot last took whole, 0 for none: a frame drawing it hashes it. */
uint64_t content_image_version(struct server *server, const struct media_image *image);
/* Whether NODE's image has a raster to draw, in SLOT, with what it needs in UPLOADS. */
bool content_image_prepare(struct server *server, struct node *node, struct vec *uploads,
                           uint64_t *slot);
/* Local quad and corner UVs presenting IMAGE in a WIDTH x HEIGHT box for FIT. */
void content_image_fit(int fit, const struct media_image *image, double width, double height,
                       struct box *quad, double uv[8]);

/* Measure or resolve NODE after a commit, reporting results its handlers wait for. */
void content_refresh_node(struct server *server, struct node *node);
void content_node_dead(struct server *server, struct node *node);
/* Release pixels no frame drew for a while. */
void content_release_stale(struct server *server);
/* A text or image node's size. */
void content_node_size(struct server *server, struct node *node, double *width, double *height);

/*
 * Client textures. A large shared-memory buffer a window's client commits is copied
 * into a texture where the renderer draws, in frame order, rather than by wlroots on
 * the main thread at commit, where the upload waits on the driver while a frame
 * draws. The compositor's surfaces get their textures from client_textures_renderer,
 * which hands buffers content_mark_client_buffer named to the render thread and the
 * rest to wlroots' renderer.
 */
struct wlr_buffer;
struct wlr_texture;
/* The renderer wlroots' surfaces make their textures with; NULL when it cannot be made. */
struct wlr_renderer *client_textures_create(struct server *server);
void client_textures_finish(struct server *server);
/* BUFFER, which a window's surface is to show, goes up where the renderer draws, if it can.
 * Whether it will. */
bool content_mark_client_buffer(struct server *server, struct wlr_buffer *buffer);
/* TEXTURE as the renderer draws it, on the main thread: its name is 0 for a client
 * texture, which client_texture_name gives where the renderer draws. */
void client_texture_attribs(struct wlr_texture *texture, struct render_texture *out);
/* Where the renderer draws: the name of SOURCE (a struct wlr_texture), if a client texture
 * put in place, else 0. */
GLuint client_texture_name(const void *source);
