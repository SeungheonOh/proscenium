/*
 * Text and image nodes.
 *
 * A text node measures again only when a layout property changes. Plain text of a
 * modest size draws as glyphs from a shared atlas; other text keeps one raster per
 * output, made again when its text, color or raster scale changes. While its
 * on-screen scale changes from frame to frame the raster scale snaps to half-octave
 * steps; the first still frame renders it exactly. Text only rescaled is rasterized
 * on the media worker while the raster at hand is drawn scaled; new text is
 * rasterized at once while the frame has spare time, unless it is large enough to
 * take a frame's worth of it, which the worker does. Images are shared by path,
 * decode on the worker, and release their textures a while after they were last on
 * screen.
 *
 * The main thread decides what each texture holds (the raster mirror, the atlas's
 * packing) and hands the pixels to the frame as uploads, which the renderer puts in
 * place where it draws.
 */
#include "stage/content.h"

#include <GLES2/gl2.h>
#include <GLES2/gl2ext.h>
#include <drm_fourcc.h>
#include <math.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <wlr/render/gles2.h>
#include <wlr/render/interface.h>
#include <wlr/types/wlr_buffer.h>
#include <wlr/types/wlr_output.h>
#include <wlr/util/log.h>

#include "stage/display.h"
#include "stage/link.h"
#include "render/renderthread.h"
#include "stage/stage.h"

/* Device pixels of new text rasterized during a frame; larger text goes to the worker. */
#define INLINE_TEXT_PIXELS (512 * 256)
/* Seconds a frame may spend rasterizing text and glyphs itself. */
#define TEXT_SPARE 0.003
/* Larger glyphs would fill the atlas. */
#define GLYPH_PIXELS_MAX 192

/* Local bounds of consecutive runs of atlas glyphs, recorded at placement.
 * Scrolling changes the transform, but leaves the glyphs and their boxes alone. */
#define GLYPH_RUN 64
struct glyph_bounds {
    uint64_t generation;
    struct media_text_device device;
    struct box runs[];
};

struct text_cache {
    struct media_text_layout layout;
    /* The layout serial last reported through a measure event. */
    uint64_t reported;
    /* The scale its glyphs last all drew at: they stand in for ones not made yet at another. */
    struct media_text_device glyph_device;
    struct glyph_bounds *bounds;
    /* The layout serial whose glyphs cannot all be on the atlas (no room, or one cairo
     * cannot draw alone): that layout draws as a raster. */
    uint64_t raster_only;
};

struct image_cache {
    struct media_image *image;
    /* The image last reported through a load or error event. */
    struct media_image *reported;
};

/* Text the worker rasterizes for a raster slot: one per node and output. */
struct text_job {
    struct server *server;
    struct node *node;
    int output_index;
    uint64_t slot, key, family;
    struct media_job *job;
    bool done, failed;
    double done_at;
    struct media_text_raster raster;
};

static void text_cache_destroy(void *data) {
    struct text_cache *cache = data;
    free(cache->bounds);
    media_text_layout_finish(&cache->layout);
    free(cache);
}

static void image_cache_destroy(void *data) {
    struct image_cache *cache = data;
    if (cache->image) media_image_release(cache->image);
    free(cache);
}

/* Text. */

/* Measurement requests and scene nodes shape exactly the same style. */
static struct media_text_style text_style(const struct prop_value *props) {
    struct media_text_style style = MEDIA_TEXT_STYLE_DEFAULT;
    style.text = props[PROP_TEXT].string;
    style.markup = props[PROP_MARKUP].boolean;
    style.font = props[PROP_FONT].string;
    if (props[PROP_FONT_SIZE].given) style.size = props[PROP_FONT_SIZE].number;
    if (props[PROP_FONT_WEIGHT].given) style.weight = props[PROP_FONT_WEIGHT].number;
    style.variations = props[PROP_FONT_VARIATIONS].string;
    style.features = props[PROP_FONT_FEATURES].string;
    if (props[PROP_OPTICAL_SIZE].given) style.optical_size = props[PROP_OPTICAL_SIZE].number;
    style.letter_spacing = props[PROP_LETTER_SPACING].number;
    style.italic = props[PROP_ITALIC].boolean;
    style.align = (enum media_align)props[PROP_ALIGN].choice;
    style.width = props[PROP_WIDTH].number;
    style.line_height = props[PROP_LINE_HEIGHT].number;
    style.max_lines = (int)MIN(props[PROP_MAX_LINES].id, 10000);
    return style;
}

const struct media_text_layout *content_text_layout(struct server *server, struct node *node) {
    if (node->kind != KIND_TEXT) return NULL;
    struct text_cache *cache = node->cache;
    if (!cache) {
        cache = xcalloc(1, sizeof *cache);
        node->cache = cache;
        node->cache_destroy = text_cache_destroy;
    }
    struct media_text_style style = text_style(node->props);
    /* Only the width animates; the layout follows it. */
    if (node_given(node, PROP_WIDTH)) style.width = node_number(node, PROP_WIDTH, 0);
    if (media_text_layout_update(server->media, &cache->layout, &style, node->revision)) {
        free(cache->bounds);
        cache->bounds = NULL;
    }
    return &cache->layout;
}

double content_text_color(const struct node *node, double color[4]) {
    if (node_given(node, PROP_COLOR) || node->channels[PROP_COLOR].count) {
        node_color(node, PROP_COLOR, color);
    } else {
        color[0] = color[1] = color[2] = 0;
        color[3] = 1;
    }
    return color[3];
}

static uint64_t text_family(const struct media_text_layout *layout, const double color[4]) {
    uint64_t hash = hash_bytes(HASH_SEED, &layout->serial, sizeof layout->serial);
    return hash_bytes(hash, color, 4 * sizeof *color);
}

uint64_t content_text_key(const struct media_text_layout *layout, const double color[4],
                          struct media_text_device device) {
    uint64_t family = text_family(layout, color);
    double values[] = {device.scale, device.contrast, device.hinted};
    return hash_bytes(family, values, sizeof values);
}

static void free_job(struct text_job *job) {
    media_pixels_finish(&job->raster.pixels);
    free(job);
}

static void text_done(void *data, struct media_text_raster raster, const char *error) {
    struct text_job *job = data;
    struct server *server = job->server;
    job->job = NULL;
    job->done = true;
    job->done_at = now_seconds();
    if (raster.pixels.data) job->raster = raster;
    else job->failed = true;
    /* Repaint where the text is shown; the text left the screen if it is not. */
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        if (output->index == job->output_index && display_damage_node(output, job->node)) return;
    }
    idmap_remove(&server->text_jobs, (int64_t)job->slot);
    free_job(job);
}

/* Rasters: what is uploaded where the renderer draws, as the main thread keeps track of it. */
struct raster_entry {
    uint64_t key, family;
    double scale, used, lifetime;
    /* Its texture is still going up a slice at a time, with none of KEY's to draw meanwhile. */
    bool filling;
    /* Names the texture that last took the slot whole, unique in the process: what a frame
     * drawing it hashes. */
    uint64_t version;
};

static uint64_t raster_versions;

/* Put PIXELS in SLOT for KEY, by an upload the next frame takes; PIXELS go with it. */
static void install_raster(struct server *server, struct vec *uploads, uint64_t slot, uint64_t key,
                           uint64_t family, double scale, double lifetime,
                           struct media_pixels *pixels, GLenum format) {
    struct raster_entry *entry = idmap_get(&server->rasters, (int64_t)slot);
    if (!entry) {
        entry = xcalloc(1, sizeof *entry);
        idmap_put(&server->rasters, (int64_t)slot, entry);
    }
    *entry = (struct raster_entry){key, family, scale, now_seconds(), lifetime, false,
                                   ++raster_versions};
    struct content_upload *upload = vec_push(uploads);
    *upload = (struct content_upload){
        .kind = CONTENT_RASTER, .slot = slot, .pixels = *pixels, .format = format};
    *pixels = (struct media_pixels){0};
}

static struct raster_entry *raster_entry(struct server *server, uint64_t slot) {
    return idmap_get(&server->rasters, (int64_t)slot);
}

void content_touch_raster(struct server *server, uint64_t slot) {
    struct raster_entry *entry = raster_entry(server, slot);
    if (entry) entry->used = now_seconds();
}

/* Glyphs: the atlas's pages as the main thread packs them; the textures are the renderer's. */
#define ATLAS_SHELVES 128

struct atlas_shelf {
    int y, height, x;
};

struct atlas_page {
    int shelf_count, bottom;
    struct atlas_shelf shelves[ATLAS_SHELVES];
};

struct atlas_glyph {
    uint64_t key;
    /* Where it lies on which page; 0x0 for a glyph without ink. */
    int page, x, y, width, height;
    /* Its first pixel's place from the glyph's origin, in device pixels. */
    int left, top;
    bool colored;
};

struct atlas {
    uint64_t generation;
    struct atlas_page pages[RENDER_ATLAS_PAGES];
    int page_count;
    struct idmap glyphs; /* struct atlas_glyph * by key */
    /* No room was left: the next frame starts it over. */
    bool full;
};

static void reset_atlas(struct atlas *atlas) {
    size_t index = 0;
    int64_t key;
    void *value;
    while (idmap_next(&atlas->glyphs, &index, &key, &value)) free(value);
    idmap_clear(&atlas->glyphs);
    atlas->generation++;
    atlas->page_count = 0;
    atlas->full = false;
}

/* Where WIDTH x HEIGHT pixels go on PAGE, two empty pixels from the rest; false if they do not
 * fit. A glyph drawn scaled samples the empty pixel around it, so it fades out as a raster does. */
static bool page_place(struct atlas_page *page, int width, int height, int *x, int *y) {
    int w = width + 2, h = height + 2;
    struct atlas_shelf *best = NULL;
    for (int i = 0; i < page->shelf_count; i++) {
        struct atlas_shelf *shelf = &page->shelves[i];
        if (shelf->height >= h && shelf->height <= h + h / 4 + 2 &&
            shelf->x + w <= RENDER_ATLAS_SIZE && (!best || shelf->height < best->height))
            best = shelf;
    }
    if (!best) {
        int shelf_height = (h + 3) / 4 * 4;
        if (page->shelf_count == ATLAS_SHELVES || page->bottom + shelf_height > RENDER_ATLAS_SIZE)
            return false;
        best = &page->shelves[page->shelf_count++];
        *best = (struct atlas_shelf){page->bottom, shelf_height, 2};
        page->bottom += shelf_height;
    }
    *x = best->x;
    *y = best->y;
    best->x += w;
    return true;
}

/* A place for WIDTH x HEIGHT pixels: on the last page, or a new one; false when full. */
static bool atlas_place(struct atlas *atlas, int width, int height, int *page, int *x, int *y) {
    if (width > RENDER_ATLAS_SIZE - 4 || height > RENDER_ATLAS_SIZE - 4) return false;
    *page = atlas->page_count - 1;
    if (*page >= 0 && page_place(&atlas->pages[*page], width, height, x, y)) return true;
    if (atlas->page_count == RENDER_ATLAS_PAGES) {
        atlas->full = true;
        return false;
    }
    *page = atlas->page_count++;
    atlas->pages[*page] = (struct atlas_page){.bottom = 2};
    return page_place(&atlas->pages[*page], width, height, x, y);
}

static uint64_t glyph_key(const struct media_glyph *glyph, struct media_text_device device,
                          int phase_x, int phase_y) {
    /* Contrast and color are applied in the shader, so they share one mask. */
    uint32_t parts[] = {glyph->font,       glyph->glyph,  (uint32_t)phase_x,
                        (uint32_t)phase_y, device.hinted, device.lcd != 0};
    return hash_bytes(hash_bytes(HASH_SEED, parts, sizeof parts), &device.scale,
                      sizeof device.scale);
}

/*
 * GLYPH at SCALE and phase on the atlas. One not there yet is rasterized when RASTERIZE, its
 * time charged to the frame's, and uploaded by UPLOADS. NULL when it is not made; and when it
 * cannot be (no room on the atlas until the next frame, or cairo failed), clears POSSIBLE. A
 * colored glyph, which cairo draws at a whole pixel whatever the phase, shares its image at
 * phase 0.
 */
static const struct atlas_glyph *atlas_glyph(struct server *server, const struct media_glyph *glyph,
                                             struct media_text_device device, int phase_x,
                                             int phase_y, bool rasterize, struct vec *uploads,
                                             bool *possible) {
    struct atlas *atlas = server->atlas;
    uint64_t key = glyph_key(glyph, device, phase_x, phase_y);
    struct atlas_glyph *entry = idmap_get(&atlas->glyphs, (int64_t)key);
    if (entry) return entry;
    if (atlas->full) *possible = false;
    if (!rasterize || atlas->full) return NULL;
    double since = now_seconds();
    struct media_glyph_mask mask;
    bool made = media_glyph_rasterize(server->media, glyph->font, glyph->glyph, device, phase_x,
                                      phase_y, &mask);
    server->text_spare -= now_seconds() - since;
    if (!made) {
        *possible = false;
        return NULL;
    }
    struct atlas_glyph placed = {.key = key,
                                 .width = mask.width,
                                 .height = mask.height,
                                 .left = mask.left,
                                 .top = mask.top,
                                 .colored = mask.colored};
    if (mask.colored && (phase_x || phase_y)) {
        free(mask.pixels);
        const struct atlas_glyph *base =
            atlas_glyph(server, glyph, device, 0, 0, rasterize, uploads, possible);
        if (!base) return NULL;
        placed = *base;
        placed.key = key;
    } else if (mask.width) {
        if (!atlas_place(atlas, mask.width, mask.height, &placed.page, &placed.x, &placed.y)) {
            free(mask.pixels);
            *possible = false;
            return NULL;
        }
        *(struct content_upload *)vec_push(uploads) = (struct content_upload){
            .kind = CONTENT_GLYPH,
            .page = placed.page,
            .x = placed.x,
            .y = placed.y,
            .pixels = {.data = mask.pixels,
                       .width = mask.width,
                       .height = mask.height,
                       .stride = mask.width * 4,
                       .format = MEDIA_PIXELS_RGBA,
                       .owner = mask.pixels,
                       .release = free},
        };
    } else {
        free(mask.pixels);
    }
    entry = xmalloc(sizeof *entry);
    *entry = placed;
    idmap_put(&atlas->glyphs, (int64_t)key, entry);
    return entry;
}

/* GLYPH as drawn at SCALE, into OUT; false when it is not on the atlas and not made now. */
static bool place_glyph(struct server *server, const struct media_glyph *glyph,
                        struct media_text_device device, bool rasterize, struct vec *uploads,
                        bool *possible, struct content_glyph *out) {
    if (glyph->solid) {
        *out = (struct content_glyph){
            .solid = true,
            .has_color = glyph->has_color,
            .color = {glyph->color[0], glyph->color[1], glyph->color[2], glyph->color[3]},
            .box = {glyph->x, glyph->y, glyph->width, glyph->height},
        };
        return true;
    }
    if (glyph->color_glyph || (glyph->has_color && glyph->color[3] != 1)) device.lcd = 0;
    /* Snap hinted baselines to rows. Unhinted outlines retain their vertical phase when
     * magnified, rotated or drawn through a projective transform. */
    double scale = device.scale;
    double device_x = glyph->x * scale, device_y = glyph->y * scale;
    long quarter_x = lround(device_x * 4), quarter_y = lround(device_y * 4);
    int phase_x = (int)(quarter_x & 3);
    int phase_y = device.hinted ? 0 : (int)(quarter_y & 3);
    const struct atlas_glyph *entry =
        atlas_glyph(server, glyph, device, phase_x, phase_y, rasterize, uploads, possible);
    if (!entry) return false;
    long x = entry->colored ? lround(device_x) : (quarter_x - phase_x) / 4;
    long y = entry->colored || device.hinted ? lround(device_y) : (quarter_y - phase_y) / 4;
    *out = (struct content_glyph){
        .page = entry->page,
        .x = entry->x,
        .y = entry->y,
        .width = entry->width,
        .height = entry->height,
        .colored = entry->colored,
        .lcd = device.lcd,
        .has_color = glyph->has_color,
        .color = {glyph->color[0], glyph->color[1], glyph->color[2], glyph->color[3]},
        .box = {(x + entry->left) / scale, (y + entry->top) / scale, entry->width / scale,
                entry->height / scale},
    };
    return true;
}

bool content_text_glyphs(struct server *server, struct node *node, double raster_limit,
                         double *scale) {
    struct text_cache *cache = node->cache;
    if (!cache || cache->raster_only == cache->layout.serial) return false;
    double glyph_limit = GLYPH_PIXELS_MAX / CLAMP(cache->layout.style.size, 1.0, 2048.0);
    /* At extreme zoom a short label fits a high-resolution raster. A tall
     * document would collapse to a few pixels per line. Keep its atlas. */
    if (*scale > glyph_limit && raster_limit >= glyph_limit) return false;
    size_t count;
    if (!media_text_glyphs(server->media, &cache->layout, &count)) return false;
    *scale = fmin(*scale, glyph_limit);
    return true;
}

static bool same_masks(struct media_text_device a, struct media_text_device b) {
    return a.scale == b.scale && a.hinted == b.hinted && (a.lcd != 0) == (b.lcd != 0);
}

bool content_text_prepare_glyphs(struct server *server, struct node *node,
                                 struct media_text_device device, struct mat3 transform,
                                 struct box visible, struct vec *glyphs, struct vec *uploads) {
    struct text_cache *cache = node->cache;
    size_t count;
    const struct media_glyph *list =
        cache ? media_text_glyphs(server->media, &cache->layout, &count) : NULL;
    if (!list) return true;
    double scale = device.scale;
    size_t first = glyphs->length;
    bool sharp = true, whole = true, possible = true;
    struct glyph_bounds *bounds = cache->bounds;
    bool known = bounds && same_masks(bounds->device, device) &&
                 bounds->generation == server->atlas->generation;
    if (!known && count >= GLYPH_RUN * 4) {
        /* Keep just the boxes, never an atlas address or a pointer into a frame. */
        size_t runs = (count + GLYPH_RUN - 1) / GLYPH_RUN;
        cache->bounds = bounds = xrealloc(bounds, sizeof *bounds + runs * sizeof(struct box));
        bounds->device.scale = 0; /* Publish only once all glyphs are sharp. */
    }
    for (size_t start = 0; start < count && whole; start += GLYPH_RUN) {
        size_t end = MIN(count, start + GLYPH_RUN);
        struct box *box = bounds ? &bounds->runs[start / GLYPH_RUN] : NULL;
        if (known &&
            (box_empty(*box) || !box_overlaps(mat3_box_bounds(transform, *box, 2), visible)))
            continue;
        size_t begin = glyphs->length;
        for (size_t i = start; i < end && whole; i++) {
            struct content_glyph placed;
            if (!place_glyph(server, &list[i], device, server->text_spare > 0, uploads, &possible,
                             &placed)) {
                /* Out of time: the glyph from the scale the text last drew whole at, resampled. */
                sharp = false;
                struct media_text_device before = cache->glyph_device;
                whole = before.scale > 0 && !same_masks(before, device) &&
                        place_glyph(server, &list[i], before, false, uploads, &possible, &placed);
                if (!whole) break;
                /* A resampled LCD mask can only serve through its grayscale alpha. */
                placed.lcd = 0;
            }
            if (placed.width || placed.solid) *(struct content_glyph *)vec_push(glyphs) = placed;
        }
        if (box && !known && sharp) {
            *box = (struct box){0};
            for (size_t j = begin; j < glyphs->length; j++) {
                struct content_glyph *glyph = vec_at(glyphs, j);
                *box = j == begin ? glyph->box : box_union(*box, glyph->box);
            }
            /* The renderer samples one empty texel beyond the quad on each side. */
            if (!box_empty(*box)) *box = box_inflate(*box, 1 / scale);
        }
    }
    /* Text short of a glyph waits whole; one whose glyphs cannot all be had is a raster. */
    if (!whole) glyphs->length = first;
    if (!possible) cache->raster_only = cache->layout.serial;
    if (!sharp) return false;
    if (bounds && !known) {
        bounds->device = device;
        bounds->generation = server->atlas->generation;
    }
    cache->glyph_device = device;
    return true;
}

struct text_request {
    struct server *server;
    struct node *node;
    const struct media_text_layout *layout;
    uint64_t family;
    struct media_text_device device;
    struct media_color color;
    bool failed;
    struct text_job *job;
    struct raster_entry *current;
    int output_index;
    struct vec *uploads;
};

static void produce_text(uint64_t slot, uint64_t key, struct text_request *request) {
    struct server *server = request->server;
    /* Text only rescaled waits for the worker, as does new text once the frame's
     * spare time is spent, or text too large to raster within it; after the worker
     * failed, the owner tries itself. */
    struct media_text_box box =
        media_text_raster_box(&request->layout->metrics, request->device.scale);
    bool large = (double)box.pixel_width * box.pixel_height > INLINE_TEXT_PIXELS;
    bool defer = request->current ? request->current->family == request->family
                                  : large || !(server->text_spare > 0);
    if (!request->failed && defer) {
        /* One job a slot at a time: what it brings is closer, and the next draw asks for the rest.
         */
        if (request->job) return;
        struct text_job *job = xcalloc(1, sizeof *job);
        job->server = server;
        job->node = request->node;
        job->output_index = request->output_index;
        job->slot = slot;
        job->key = key;
        job->family = request->family;
        idmap_put(&server->text_jobs, (int64_t)slot, job);
        job->job =
            media_queue_text(server->media, &request->layout->style, &request->layout->metrics,
                             request->color, request->device, text_done, job);
        return;
    }
    double since = now_seconds();
    struct media_text_raster raster;
    if (media_text_rasterize(server->media, &request->layout->style, &request->layout->metrics,
                             request->color, request->device, &raster)) {
        install_raster(server, request->uploads, slot, key, request->family, raster.scale, 2.0,
                       &raster.pixels, GL_BGRA_EXT);
    }
    server->text_spare -= now_seconds() - since;
}

bool content_text_prepare_raster(struct server *server, struct node *node, int output_index,
                                 uint64_t slot, uint64_t key, struct media_text_device device,
                                 const double color[4], struct vec *uploads, double *raster_scale) {
    struct text_cache *cache = node->cache;
    if (!cache) return false;
    uint64_t family = text_family(&cache->layout, color);
    struct text_job *job = idmap_get(&server->text_jobs, (int64_t)slot);
    bool failed = false;
    /* A raster the worker finished replaces the one at hand, at whatever scale. */
    if (job && job->done) {
        idmap_remove(&server->text_jobs, (int64_t)slot);
        failed = job->failed;
        if (job->raster.pixels.data && job->family == family)
            install_raster(server, uploads, slot, job->key, family, job->raster.scale, 2.0,
                           &job->raster.pixels, GL_BGRA_EXT);
        free_job(job);
        job = NULL;
    }
    struct raster_entry *entry = raster_entry(server, slot);
    if (!entry || entry->key != key) {
        struct text_request request = {
            .server = server,
            .node = node,
            .layout = &cache->layout,
            .family = family,
            .device = device,
            .color = {color[0], color[1], color[2], color[3]},
            .failed = failed,
            .job = job,
            .current = entry,
            .output_index = output_index,
            .uploads = uploads,
        };
        produce_text(slot, key, &request);
        entry = raster_entry(server, slot);
    }
    /* At another scale, it shows until the worker's arrives. */
    if (!entry || (entry->key != key && entry->family != family)) return false;
    entry->used = now_seconds();
    entry->lifetime = 2;
    *raster_scale = entry->scale;
    return true;
}

/* Images. */

static void report_image(struct server *server, struct node *node, struct media_image *image) {
    struct event event;
    if (image->state == MEDIA_IMAGE_FAILED) {
        if (!event_begin(server, &event, node, EVENT_ERROR)) return;
        json_key(&event.writer, "message");
        json_string(&event.writer, image->error ? image->error : "");
        event_end(server, &event);
    } else if (media_image_loaded(image)) {
        if (!event_begin(server, &event, node, EVENT_LOAD)) return;
        json_key(&event.writer, "width");
        json_int(&event.writer, image->width);
        json_key(&event.writer, "height");
        json_int(&event.writer, image->height);
        event_end(server, &event);
    }
}

struct image_report {
    struct server *server;
    struct media_image *image;
};

static void report_to_node(struct node *node, void *data) {
    struct image_report *report = data;
    struct image_cache *cache = node->kind == KIND_IMAGE ? node->cache : NULL;
    if (cache && cache->image == report->image) {
        cache->reported = report->image;
        report_image(report->server, node, report->image);
    }
}

static uint64_t image_slot(const struct media_image *image);

/* Whether IMAGE's first texture is still going up a slice at a time. */
static bool image_filling(struct server *server, const struct media_image *image) {
    struct raster_entry *entry = raster_entry(server, image_slot(image));
    return entry && entry->key == image->serial && entry->filling;
}

struct serial_report {
    struct server *server;
    uint64_t serial;
};

/* The load of the image of a serial, to the nodes that still show it: the image may be gone. */
static void report_serial_to_node(struct node *node, void *data) {
    struct serial_report *report = data;
    struct image_cache *cache = node->kind == KIND_IMAGE ? node->cache : NULL;
    if (!cache || !cache->image || cache->image->serial != report->serial ||
        cache->reported == cache->image)
        return;
    cache->reported = cache->image;
    report_image(report->server, node, cache->image);
}

/*
 * A texture copied up in one go keeps the render thread from the frames behind it for as
 * long as the copy takes: 13 ms for a 2896x1630 picture on a laptop GPU. One larger than
 * SLICE_BYTES goes up instead a slice of rows at a time. While something moves, one slice
 * goes just after each frame starts drawing, where the thread has most of a refresh before
 * it is needed again; when no frame has started for two refreshes, one every SLICE_IDLE_MS.
 * While nothing moves on any output, no frame waits to be protected: slices go back to
 * back, SLICE_STILL_BYTES at a time. The first slice also gives the texture its storage,
 * 10 to 25 ms of the driver's (render_install_raster_rows): with frames started late it
 * waits for room (outputs_room_for_long_job).
 * Its slot keeps drawing what it had meanwhile, a smaller picture of the same image, and an
 * image with none to show is not shown, nor its load reported, until its texture is whole:
 * a world that waits for onLoad to show it finds it there.
 */
#define SLICE_BYTES (2 << 20)
#define SLICE_IDLE_MS 4
#define SLICE_STILL_BYTES (8 << 20)

struct slicing {
    struct wl_list link; /* server->slicing */
    uint64_t slot, serial;
    struct media_pixels pixels;
    int next_row, rows;
    bool report, wanted;
};

/* Drop SLICING, whose image is gone or which a newer one replaces. Slices already sent may
 * still be waiting to be put in place, reading its pixels: those go with a last upload after
 * them, which also drops the texture they went into, or the raster whole when it showed
 * nothing else meanwhile. */
static void abandon_slicing(struct server *server, struct slicing *slicing) {
    struct raster_entry *entry = raster_entry(server, slicing->slot);
    bool filling = entry && entry->key == slicing->serial && entry->filling;
    if (filling) {
        idmap_remove(&server->rasters, (int64_t)slicing->slot);
        free(entry);
    }
    struct vec uploads;
    vec_init(&uploads, sizeof(struct content_upload));
    *(struct content_upload *)vec_push(&uploads) = (struct content_upload){
        .kind = filling ? CONTENT_DROP_RASTER : CONTENT_DROP_FILLING, .slot = slicing->slot,
        .pixels = slicing->pixels};
    slicing->pixels = (struct media_pixels){0};
    display_upload(server, &uploads);
    vec_finish(&uploads);
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: raster %" PRIu64 " abandoned at=%.4f (%s)", slicing->serial,
                now_seconds(), filling ? "nothing else shown" : "a smaller one shown");
    wl_list_remove(&slicing->link);
    free(slicing);
}

/* Milliseconds after a frame start past which slices go on their own: two refreshes of the
 * fastest output, and a little, as with a render thread frames may start two at a time, a
 * refresh apart in their drawing but two apart in their starts. */
static int slice_wait(struct server *server) {
    double refresh = 1;
    struct output *output;
    wl_list_for_each(output, &server->outputs, link)
        if (output->wlr_output->enabled) refresh = fmin(refresh, output_refresh_seconds(output));
    return (int)ceil(fmin(refresh, 0.1) * 2000) + 2;
}

/* Send the next slice, if any is left and it may go now: 0 if not, 2 for a texture's first,
 * else 1. */
static int send_slice(struct server *server, bool frame) {
    /* Gone images' go; the rest in order, but those a frame wanted on screen first. */
    struct slicing *slicing, *next, *chosen = NULL;
    double wanted = now_seconds() - 0.1;
    wl_list_for_each_safe(slicing, next, &server->slicing, link) {
        if (!media_image_live(server->media, slicing->serial)) {
            abandon_slicing(server, slicing);
            continue;
        }
        struct raster_entry *entry = raster_entry(server, slicing->slot);
        if (!chosen || (entry && entry->used > wanted && !chosen->wanted)) {
            chosen = slicing;
            chosen->wanted = entry && entry->used > wanted;
        }
    }
    if (!chosen) return 0;
    slicing = chosen;
    bool storage = slicing->next_row == 0;
    if (storage && !outputs_room_for_long_job(server)) return 0;
    int height = slicing->pixels.height;
    int rows = MIN(slicing->rows, height - slicing->next_row);
    bool last = slicing->next_row + rows >= height;
    struct vec uploads;
    vec_init(&uploads, sizeof(struct content_upload));
    struct content_upload *upload = vec_push(&uploads);
    *upload = (struct content_upload){.kind = CONTENT_RASTER_ROWS, .slot = slicing->slot,
                                      .pixels = slicing->pixels, .format = GL_RGBA,
                                      .y = slicing->next_row, .rows = rows};
    /* Only the last slice frees the pixels, once its upload is done. */
    if (last) slicing->pixels = (struct media_pixels){0};
    else upload->pixels.owner = NULL, upload->pixels.release = NULL;
    slicing->next_row += rows;
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: raster %" PRIu64 " slice at row %d of %d, %s at=%.4f",
                slicing->serial, slicing->next_row - rows, height,
                frame ? "after a frame start" : "on its own", now_seconds());
    display_upload(server, &uploads);
    vec_finish(&uploads);
    if (last) {
        struct raster_entry *entry = raster_entry(server, slicing->slot);
        if (entry && entry->key == slicing->serial) {
            entry->filling = false;
            entry->version = ++raster_versions;
        }
        if (trace_motion())
            wlr_log(WLR_INFO, "trace: raster %" PRIu64 " whole at=%.4f", slicing->serial,
                    now_seconds());
        struct serial_report report = {server, slicing->serial};
        bool reported = slicing->report;
        wl_list_remove(&slicing->link);
        free(slicing);
        if (reported) scene_for_each(&server->scene, report_serial_to_node, &report);
        scene_changed(server);
    }
    return storage ? 2 : 1;
}

/* Send slices: just after a frame started drawing (FRAME), one; from the timer when none has
 * started for a while, one, unless the renderer is still busy; with nothing moving,
 * SLICE_STILL_BYTES of them, but a texture's first alone. The timer is set again for the
 * next: at once while nothing moves, soon while frames do not start, else to stand in for a
 * frame start that does not come. */
static void slice_next(struct server *server, bool frame) {
    bool still = !frame && outputs_still(server);
    /* From the timer, only to a renderer with nothing to do: frames not starting for a while
     * may be waiting for it, and with nothing moving, the slices sent last are done first, so
     * a frame wanted meanwhile waits for one batch at most. */
    bool busy = server->render_thread && render_thread_jobs(server->render_thread) > 0;
    int64_t sent = 0;
    if (!frame && busy) goto later;
    do {
        int slice = send_slice(server, frame);
        sent += SLICE_BYTES;
        if (slice != 1) break;
    } while (still && sent < SLICE_STILL_BYTES && outputs_still(server));
later:
    if (!wl_list_empty(&server->slicing))
        wl_event_source_timer_update(server->slice_timer, frame  ? slice_wait(server)
                                                          : still ? 1
                                                                  : SLICE_IDLE_MS);
}

static int slice_due(void *data) {
    slice_next(data, false);
    return 0;
}

void content_frame_started(struct server *server) {
    slice_next(server, true);
}

static void upload_sliced(struct server *server, struct media_image *image, bool first) {
    uint64_t slot = image_slot(image);
    /* A larger picture of the image while the last still goes up: the last gives way, its
     * load still to be told if it was to be. */
    struct slicing *each, *next;
    wl_list_for_each_safe(each, next, &server->slicing, link) {
        if (each->slot != slot) continue;
        first = first || each->report;
        abandon_slicing(server, each);
    }
    struct raster_entry *entry = raster_entry(server, slot);
    bool shown = entry && entry->key == image->serial && !entry->filling;
    if (!entry) {
        entry = xcalloc(1, sizeof *entry);
        idmap_put(&server->rasters, (int64_t)slot, entry);
    }
    *entry = (struct raster_entry){image->serial, 0, 1, now_seconds(), MEDIA_IMAGE_LIFETIME,
                                   !shown, entry->version};
    struct slicing *slicing = xcalloc(1, sizeof *slicing);
    int stride = image->pixels.width * 4;
    *slicing = (struct slicing){.slot = slot, .serial = image->serial, .pixels = image->pixels,
                                .rows = MAX(1, SLICE_BYTES / stride), .report = first};
    image->pixels = (struct media_pixels){0};
    wl_list_insert(server->slicing.prev, &slicing->link);
    if (!server->slice_timer)
        server->slice_timer = wl_event_loop_add_timer(server->loop, slice_due, server);
    /* Frames starting send it; the timer, should none start, or at once if nothing moves. */
    wl_event_source_timer_update(server->slice_timer,
                                 outputs_still(server) ? 1 : slice_wait(server));
}

static void image_done(void *data, struct media_image *image, bool first) {
    struct server *server = data;
    /* Uploaded as soon as decoded, so the frame that first shows it has nothing to wait for;
     * one with a larger raster replaces the texture shown meanwhile. */
    bool sliced = false;
    if (image->state == MEDIA_IMAGE_DECODED && image->pixels.data) {
        if (trace_motion())
            wlr_log(WLR_INFO, "trace: image %s decoded at %dx%d, uploaded at=%.4f", image->path,
                    image->pixels.width, image->pixels.height, now_seconds());
        sliced = server->render_thread != NULL &&
                 (int64_t)image->pixels.width * image->pixels.height * 4 > SLICE_BYTES &&
                 image->pixels.stride == image->pixels.width * 4;
        if (sliced) {
            upload_sliced(server, image, first);
        } else {
            struct vec uploads;
            vec_init(&uploads, sizeof(struct content_upload));
            install_raster(server, &uploads, image_slot(image), image->serial, 0, 1,
                           MEDIA_IMAGE_LIFETIME, &image->pixels, GL_RGBA);
            display_upload(server, &uploads);
            vec_finish(&uploads);
        }
        media_image_uploaded(image);
    }
    if ((first && !sliced) || image->state == MEDIA_IMAGE_FAILED) {
        struct image_report report = {server, image};
        scene_for_each(&server->scene, report_to_node, &report);
    }
    scene_changed(server);
}

/* Device pixels along the longest side NODE's box takes on the densest output: what a
 * image is first decoded for, before a frame draws it; 0 for a box not sized. */
static double sized_pixels(struct server *server, const struct node *node) {
    double scale = 1;
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) scale = fmax(scale, output->wlr_output->scale);
    return fmax(node_number(node, PROP_WIDTH, 0), node_number(node, PROP_HEIGHT, 0)) * scale;
}

/* Device pixels along the longest side of the largest output, the least a raster image is
 * decoded at (media_set_raster_floor), as a quarter more in half-octave steps. */
static int screen_pixels(struct server *server) {
    double longest = 0;
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        struct wlr_output *wlr = output->wlr_output;
        longest = fmax(longest, fmax(wlr->width, wlr->height));
    }
    return longest > 0 ? media_vector_size(longest) : 0;
}

struct media_image *content_image(struct server *server, struct node *node) {
    const char *path = node_string(node, PROP_SRC);
    struct image_cache *cache = node->cache;
    if (!cache) {
        cache = xcalloc(1, sizeof *cache);
        node->cache = cache;
        node->cache_destroy = image_cache_destroy;
    }
    if (cache->image && path && !strcmp(cache->image->path, path) &&
        media_image_current(cache->image))
        return cache->image;
    if (cache->image) media_image_release(cache->image);
    media_set_raster_floor(server->media, screen_pixels(server));
    cache->image = path ? media_image_acquire_at(server->media, path, sized_pixels(server, node))
                        : NULL;
    return cache->image;
}

void content_image_drawn(struct media_image *image, struct box quad, const double uv[8],
                         double scale) {
    if (!media_image_loaded(image)) return;
    /* The whole picture's size on screen: the box shows only part of it when it covers. */
    double across = fabs(uv[2] - uv[0]), down = fabs(uv[5] - uv[1]);
    double width = quad.width * scale / fmax(across, 1e-3);
    double height = quad.height * scale / fmax(down, 1e-3);
    double longest = fmax(image->width, image->height);
    media_image_want(image, fmax(width * longest / image->width, height * longest / image->height));
}

static uint64_t image_slot(const struct media_image *image) {
    uint64_t values[2] = {0x696d616765ull, image->serial};
    return hash_bytes(HASH_SEED, values, sizeof values);
}

uint64_t content_image_version(struct server *server, const struct media_image *image) {
    struct raster_entry *entry = raster_entry(server, image_slot(image));
    return entry && entry->key == image->serial ? entry->version : 0;
}

bool content_image_shown(struct server *server, struct media_image *image) {
    if (!media_image_loaded(image)) return false;
    struct raster_entry *entry = raster_entry(server, image_slot(image));
    /* Still going up, with nothing of it to draw meanwhile: as good as not decoded yet, but
     * wanted, so its slices go first. */
    if (entry && entry->key == image->serial && entry->filling) {
        entry->used = now_seconds();
        return false;
    }
    bool has_texture = entry && entry->key == image->serial;
    if (has_texture) entry->used = now_seconds();
    return media_image_show(image, has_texture);
}

bool content_image_prepare(struct server *server, struct node *node, struct vec *uploads,
                           uint64_t *slot) {
    struct image_cache *cache = node->cache;
    struct media_image *image = cache ? cache->image : NULL;
    if (!image) return false;
    *slot = image_slot(image);
    struct raster_entry *entry = raster_entry(server, *slot);
    bool fresh = image->state == MEDIA_IMAGE_DECODED && image->pixels.data;
    if (!entry || entry->key != image->serial || fresh) {
        if (!fresh) return false;
        /* The pixels go with the upload: uploaded is what the image becomes. */
        install_raster(server, uploads, *slot, image->serial, 0, 1, MEDIA_IMAGE_LIFETIME,
                       &image->pixels, GL_RGBA);
        media_image_uploaded(image);
        entry = raster_entry(server, *slot);
    }
    entry->used = now_seconds();
    entry->lifetime = MEDIA_IMAGE_LIFETIME;
    return true;
}

/* Uploads. */

/* PROSCENIUM_SLOW_SLICES=MS, for testing: each slice of a sliced upload takes MS longer where
 * it is put in place, so slices queue up there behind the main thread's decisions. */
static int slow_slices(void) {
    static int ms = -1;
    if (ms < 0) {
        const char *setting = getenv("PROSCENIUM_SLOW_SLICES");
        ms = setting ? MAX(atoi(setting), 0) : 0;
        if (ms) wlr_log(WLR_INFO, "each slice takes %d ms longer (PROSCENIUM_SLOW_SLICES)", ms);
    }
    return ms;
}

void content_apply_uploads(struct renderer *renderer, const struct vec *uploads) {
    VEC_FOR(uploads, struct content_upload, upload) {
        switch (upload->kind) {
        case CONTENT_RASTER:
            render_install_raster(renderer, upload->slot, upload->pixels.data,
                                  upload->pixels.width, upload->pixels.height, upload->format);
            break;
        case CONTENT_RASTER_ROWS:
            /* Whole, though the stall sampler's signals cut a sleep short. */
            for (int64_t until = now_nanoseconds() + slow_slices() * 1000000LL, left;
                 (left = until - now_nanoseconds()) > 0;)
                usleep((useconds_t)(left / 1000));
            render_install_raster_rows(renderer, upload->slot, upload->pixels.data,
                                       upload->pixels.width, upload->pixels.height, upload->y,
                                       upload->rows, upload->format);
            break;
        case CONTENT_GLYPH:
            render_atlas_upload(renderer, upload->page, upload->x, upload->y, upload->pixels.width,
                                upload->pixels.height, upload->pixels.data);
            break;
        case CONTENT_DROP_RASTER: render_drop_raster(renderer, upload->slot); break;
        case CONTENT_DROP_FILLING: render_drop_filling(renderer, upload->slot); break;
        case CONTENT_CLEAR_ATLAS: render_atlas_clear(renderer); break;
        }
    }
}

void content_free_uploads(struct vec *uploads) {
    VEC_FOR(uploads, struct content_upload, upload) media_pixels_finish(&upload->pixels);
    vec_clear(uploads);
}

void content_frame_begin(struct server *server, struct vec *uploads) {
    /* Rasters dropped since the last frame go before anything it uploads. */
    VEC_FOR(&server->pending_uploads, struct content_upload, upload)
        *(struct content_upload *)vec_push(uploads) = *upload;
    vec_clear(&server->pending_uploads);
    /* Glyphs on the atlas are keyed by font numbers, which may start over. */
    bool fonts_over = media_glyphs_start_over(server->media);
    if (server->atlas->full || fonts_over) {
        reset_atlas(server->atlas);
        *(struct content_upload *)vec_push(uploads) =
            (struct content_upload){.kind = CONTENT_CLEAR_ATLAS};
    }
    server->text_spare = TEXT_SPARE;
}

void content_image_fit(int fit, const struct media_image *image, double width, double height,
                       struct box *quad, double uv[8]) {
    double natural_width = fmax(1, image->width), natural_height = fmax(1, image->height);
    double scale_x = width / natural_width, scale_y = height / natural_height;
    memcpy(uv, RENDER_FULL_UV, 8 * sizeof *uv);
    if (fit == FIT_CONTAIN) {
        double scale = fmin(scale_x, scale_y);
        double quad_width = natural_width * scale, quad_height = natural_height * scale;
        *quad = (struct box){(width - quad_width) / 2, (height - quad_height) / 2, quad_width,
                             quad_height};
    } else if (fit == FIT_COVER) {
        double scale = fmax(scale_x, scale_y);
        double u = width / (natural_width * scale) / 2, v = height / (natural_height * scale) / 2;
        *quad = (struct box){0, 0, width, height};
        double cover[8] = {0.5 - u, 0.5 - v, 0.5 + u, 0.5 - v, 0.5 - u, 0.5 + v, 0.5 + u, 0.5 + v};
        memcpy(uv, cover, sizeof cover);
    } else {
        *quad = (struct box){0, 0, width, height};
    }
}

void content_node_size(struct server *server, struct node *node, double *width, double *height) {
    if (node->kind == KIND_TEXT) {
        const struct media_text_layout *layout = content_text_layout(server, node);
        media_text_layout_size(layout, width, height);
        return;
    }
    /* A missing dimension follows the image's aspect ratio once loaded. */
    bool has_width = node_has_number(node, PROP_WIDTH),
         has_height = node_has_number(node, PROP_HEIGHT);
    *width = node_number(node, PROP_WIDTH, 0);
    *height = node_number(node, PROP_HEIGHT, 0);
    struct media_image *image = content_image(server, node);
    if (!image || !media_image_loaded(image) || (has_width && has_height)) return;
    double natural_width = image->width, natural_height = image->height;
    if (has_width) *height = *width * natural_height / natural_width;
    else if (has_height) *width = *height * natural_width / natural_height;
    else *width = natural_width, *height = natural_height;
}

void content_refresh_node(struct server *server, struct node *node) {
    if (node->kind == KIND_TEXT) {
        const struct media_text_layout *layout = content_text_layout(server, node);
        struct text_cache *cache = node->cache;
        if (layout && layout->serial != cache->reported) {
            cache->reported = layout->serial;
            double width, height;
            media_text_layout_size(layout, &width, &height);
            struct event event;
            if (event_begin(server, &event, node, EVENT_MEASURE)) {
                json_key(&event.writer, "width");
                json_number(&event.writer, width);
                json_key(&event.writer, "height");
                json_number(&event.writer, height);
                json_key(&event.writer, "baseline");
                json_number(&event.writer, layout->metrics.baseline);
                event_end(server, &event);
            }
        }
    } else if (node->kind == KIND_IMAGE) {
        struct media_image *image = content_image(server, node);
        struct image_cache *cache = node->cache;
        if (image && image != cache->reported &&
            ((media_image_loaded(image) && !image_filling(server, image)) ||
             image->state == MEDIA_IMAGE_FAILED)) {
            cache->reported = image;
            report_image(server, node, image);
        }
    }
}

void content_node_dead(struct server *server, struct node *node) {
    if (node->kind != KIND_TEXT) return;
    size_t index = 0;
    int64_t slot;
    void *value;
    while (idmap_next(&server->text_jobs, &index, &slot, &value)) {
        struct text_job *job = value;
        if (job->node != node) continue;
        if (job->job) media_job_cancel(server->media, job->job);
        idmap_remove(&server->text_jobs, slot);
        free_job(job);
    }
}

/* Bytes of textures preloaded images keep at most: past it, the rest go once unused a
 * while, as other images do. */
#define PRELOAD_BUDGET (256 << 20)

void content_release_stale(struct server *server) {
    double time = now_seconds();
    /* Preloaded images keep their textures, whether drawn or not. */
    double kept = 0;
    VEC_FOR(&server->preloads, struct node *, slot) {
        struct image_cache *cache = (*slot)->cache;
        struct media_image *image = cache ? cache->image : NULL;
        struct raster_entry *entry = image ? raster_entry(server, image_slot(image)) : NULL;
        if (!entry || entry->key != image->serial || entry->used == time) continue;
        double bytes = 4.0 * image->raster_size * image->raster_size;
        if (kept + bytes > PRELOAD_BUDGET) continue;
        kept += bytes;
        entry->used = time;
    }
    media_release_stale(server->media, time);
    /* Rasters unused for their lifetime go with the next frame's uploads. One an output's
     * cached display draws was touched when that display was built. */
    double built_at = displays_built_at(server);
    size_t at = 0;
    int64_t raster_slot;
    void *raster;
    while (idmap_next(&server->rasters, &at, &raster_slot, &raster)) {
        struct raster_entry *entry = raster;
        if (built_at - entry->used <= entry->lifetime) continue;
        idmap_remove(&server->rasters, raster_slot);
        free(entry);
        *(struct content_upload *)vec_push(&server->pending_uploads) =
            (struct content_upload){.kind = CONTENT_DROP_RASTER, .slot = (uint64_t)raster_slot};
    }
    /* Text the worker finished after it left the screen, before a draw installed it. */
    size_t index = 0;
    int64_t slot;
    void *value;
    while (idmap_next(&server->text_jobs, &index, &slot, &value)) {
        struct text_job *job = value;
        if (job->done && time - job->done_at > 2) {
            idmap_remove(&server->text_jobs, slot);
            free_job(job);
        }
    }
}

static const enum prop_key text_keys[] = {
    PROP_TEXT,           PROP_MARKUP,          PROP_FONT,          PROP_FONT_SIZE,
    PROP_FONT_WEIGHT,    PROP_FONT_VARIATIONS, PROP_FONT_FEATURES, PROP_OPTICAL_SIZE,
    PROP_LETTER_SPACING, PROP_ITALIC,          PROP_ALIGN,         PROP_WIDTH,
    PROP_LINE_HEIGHT,    PROP_MAX_LINES,
};

static void finish_text_style_props(struct prop_value *values) {
    for (size_t i = 0; i < ARRAY_LENGTH(text_keys); i++)
        prop_value_finish(text_keys[i], &values[text_keys[i]]);
}

static bool decode_text_style_props(const struct json_value *props, struct prop_value *values,
                                    struct protocol_error *error) {
    for (size_t i = 0; i < ARRAY_LENGTH(text_keys); i++) {
        enum prop_key key = text_keys[i];
        const struct json_value *raw = props ? json_get(props, PROP_SPECS[key].name) : NULL;
        if (!prop_decode(key, raw, &values[key], error)) {
            finish_text_style_props(values);
            return false;
        }
    }
    return true;
}

bool content_measure_text(struct server *server, const struct json_value *props, double *width,
                          double *height, struct protocol_error *error) {
    struct prop_value values[PROP_COUNT] = {0};
    if (!decode_text_style_props(props, values, error)) return false;
    struct media_text_style style = text_style(values);
    struct media_text_metrics metrics;
    media_text_measure(server->media, &style, &metrics);
    *width = metrics.width;
    *height = metrics.height;
    finish_text_style_props(values);
    return true;
}

bool content_query_text(struct server *server, const struct json_value *props,
                        const struct media_text_query *query, struct media_text_query_result *out,
                        struct protocol_error *error) {
    struct prop_value values[PROP_COUNT] = {0};
    if (!decode_text_style_props(props, values, error)) return false;
    struct media_text_style style = text_style(values);
    media_text_query(server->media, &style, query, out);
    finish_text_style_props(values);
    return true;
}

static int media_ready(int fd, uint32_t mask, void *data) {
    struct server *server = data;
    media_dispatch(server->media);
    return 0;
}

void content_init(struct server *server) {
    wl_list_init(&server->slicing);
    idmap_init(&server->text_jobs);
    idmap_init(&server->rasters);
    vec_init(&server->pending_uploads, sizeof(struct content_upload));
    server->atlas = xcalloc(1, sizeof *server->atlas);
    idmap_init(&server->atlas->glyphs);
    server->media = media_create(image_done, server);
    if (server->media)
        server->media_source = wl_event_loop_add_fd(server->loop, media_get_fd(server->media),
                                                    WL_EVENT_READABLE, media_ready, server);
}

static void nothing(void *data) {
}

void content_finish(struct server *server) {
    /* Slices still queued read pixels freed below: they go first. */
    if (!wl_list_empty(&server->slicing) && server->render_thread)
        server_render(server, nothing, NULL);
    struct slicing *slicing, *next;
    wl_list_for_each_safe(slicing, next, &server->slicing, link) {
        media_pixels_finish(&slicing->pixels);
        wl_list_remove(&slicing->link);
        free(slicing);
    }
    if (server->slice_timer) wl_event_source_remove(server->slice_timer);
    server->slice_timer = NULL;
    size_t index = 0;
    int64_t slot;
    void *value;
    while (idmap_next(&server->text_jobs, &index, &slot, &value)) free_job(value);
    idmap_finish(&server->text_jobs);
    index = 0;
    while (idmap_next(&server->rasters, &index, &slot, &value)) free(value);
    idmap_finish(&server->rasters);
    content_free_uploads(&server->pending_uploads);
    vec_finish(&server->pending_uploads);
    if (server->atlas) {
        reset_atlas(server->atlas);
        idmap_finish(&server->atlas->glyphs);
        free(server->atlas);
        server->atlas = NULL;
    }
    if (server->media_source) wl_event_source_remove(server->media_source);
    if (server->media) media_destroy(server->media);
    server->media = NULL;
}

/*
 * Client textures. wlroots puts a shared-memory buffer into a texture as its commit is
 * applied, on the main thread; for a large one that takes milliseconds, and many more
 * while the render thread draws, as the two wait on the driver for each other. So a
 * window's large buffers get textures of a renderer of proscenium's own, standing in
 * for wlroots' as the compositor's: the commit copies the pixels (what the client
 * damaged, or all) into memory of its own on the main thread, which takes no driver
 * lock, the buffer goes back to the client as before, and a job puts them in the
 * texture where the renderer draws, after the frames built before the commit and
 * before those built after it. Other buffers, and all without a render thread, go to
 * wlroots' renderer as before. Only buffers a window shows are taken: wlroots draws a
 * cursor surface's texture itself, with its own renderer.
 */

/* Smaller buffers upload in well under a millisecond: wlroots' renderer keeps them. */
#define CLIENT_TEXTURE_PIXELS (512 * 512)
/* Copies kept for the next upload, so its memory is not faulted in again, and their bytes. */
#define STAGING_KEPT 4
#define STAGING_BYTES ((size_t)64 << 20)
/* Bytes of copies queued past which buffers go up as wlroots puts them again: a client
 * committing faster than the render thread uploads does not queue memory without end,
 * nor delay every frame behind its uploads. About seven 1920x1200 windows. */
#define QUEUED_BYTES ((size_t)64 << 20)

struct staging {
    uint8_t *bytes;
    size_t capacity;
};

struct client_textures {
    struct wlr_renderer base;
    struct server *server;
    struct wlr_renderer *wrapped;
    /* Buffers to take (struct client_mark). */
    struct wl_list marks;
    struct vec staging; /* struct staging */
    /* Uploads and deletions queued, which hold this; going, when textures go at once. */
    int queued;
    size_t queued_bytes;
    bool closing;
};

struct client_mark {
    struct wlr_buffer *buffer;
    struct wl_listener destroy;
    struct wl_list link;
};

struct client_texture {
    struct wlr_texture base;
    struct client_textures *owner;
    GLenum format;
    bool has_alpha;
    /* Where the renderer draws only: the texture, 0 until the first upload put it there. */
    GLuint name;
    /* Let go: uploads still queued for it have nothing to do. */
    atomic_bool gone;
    /* Main-thread reference count: 1 for the wlr_texture, +1 per queued upload or delete job. */
    int refs;
};

struct client_upload {
    struct client_texture *texture;
    struct staging pixels;
    /* The rows copied: all of the texture's for its first upload. */
    int x, y, width, height;
};

static const struct wlr_texture_impl client_texture_impl;

static bool client_format(uint32_t drm, GLenum *format, bool *has_alpha) {
    switch (drm) {
    case DRM_FORMAT_ARGB8888: *format = GL_BGRA_EXT, *has_alpha = true; return true;
    case DRM_FORMAT_XRGB8888: *format = GL_BGRA_EXT, *has_alpha = false; return true;
    case DRM_FORMAT_ABGR8888: *format = GL_RGBA, *has_alpha = true; return true;
    case DRM_FORMAT_XBGR8888: *format = GL_RGBA, *has_alpha = false; return true;
    default: return false;
    }
}

static struct staging take_staging(struct client_textures *owner, size_t size) {
    size_t best = SIZE_MAX;
    for (size_t i = 0; i < owner->staging.length; i++) {
        struct staging *kept = vec_at(&owner->staging, i);
        if (kept->capacity >= size &&
            (best == SIZE_MAX ||
             kept->capacity < ((struct staging *)vec_at(&owner->staging, best))->capacity))
            best = i;
    }
    if (best != SIZE_MAX) {
        struct staging found = *(struct staging *)vec_at(&owner->staging, best);
        vec_remove(&owner->staging, best);
        return found;
    }
    return (struct staging){xmalloc(size), size};
}

static void return_staging(struct client_textures *owner, struct staging staging) {
    size_t bytes = staging.capacity;
    VEC_FOR(&owner->staging, struct staging, kept) bytes += kept->capacity;
    if (owner->staging.length < STAGING_KEPT && bytes <= STAGING_BYTES) {
        *(struct staging *)vec_push(&owner->staging) = staging;
        return;
    }
    free(staging.bytes);
}

static void upload_job(void *data) {
    struct client_upload *upload = data;
    struct client_texture *texture = upload->texture;
    /* A client committing faster than uploads go replaced it: no frame will draw it. */
    if (atomic_load(&texture->gone)) return;
    double started = trace_motion() ? now_seconds() : 0;
    bool whole = upload->width == (int)texture->base.width &&
                 upload->height == (int)texture->base.height;
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
    if (!texture->name) {
        glGenTextures(1, &texture->name);
        if (!texture->name) return;
        glBindTexture(GL_TEXTURE_2D, texture->name);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        /* GLES requires the internal format to match the pixel format. */
        glTexImage2D(GL_TEXTURE_2D, 0, (GLint)texture->format, (GLsizei)texture->base.width,
                     (GLsizei)texture->base.height, 0, texture->format, GL_UNSIGNED_BYTE,
                     whole ? upload->pixels.bytes : NULL);
    } else {
        glBindTexture(GL_TEXTURE_2D, texture->name);
        whole = false;
    }
    if (!whole)
        glTexSubImage2D(GL_TEXTURE_2D, 0, upload->x, upload->y, upload->width, upload->height,
                        texture->format, GL_UNSIGNED_BYTE, upload->pixels.bytes);
    glBindTexture(GL_TEXTURE_2D, 0);
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: client texture %ux%u put in place %dx%d in %.2fms at=%.4f",
                texture->base.width, texture->base.height, upload->width, upload->height,
                (now_seconds() - started) * 1e3, now_seconds());
}


static void client_texture_unref(struct client_texture *texture) {
    if (--texture->refs == 0) free(texture);
}

static void upload_done(void *data) {
    struct client_upload *upload = data;
    struct client_texture *texture = upload->texture;
    struct client_textures *owner = texture->owner;
    owner->queued_bytes -= (size_t)upload->width * upload->height * 4;
    return_staging(owner, upload->pixels);
    owner->queued--;
    client_texture_unref(texture);
    free(upload);
}

/* Copy BOX of the buffer's pixels at DATA, STRIDE bytes a row, for TEXTURE, and queue
 * putting them in place where the renderer draws. */
static void queue_upload(struct client_texture *texture, const uint8_t *data, size_t stride,
                         struct wlr_box box) {
    struct client_textures *owner = texture->owner;
    struct client_upload *upload = xcalloc(1, sizeof *upload);
    texture->refs++;
    *upload = (struct client_upload){texture, {0}, box.x, box.y, box.width, box.height};
    size_t row = (size_t)box.width * 4;
    upload->pixels = take_staging(owner, row * (size_t)box.height);
    double started = trace_motion() ? now_seconds() : 0;
    const uint8_t *from = data + (size_t)box.y * stride + (size_t)box.x * 4;
    if (stride == row) {
        memcpy(upload->pixels.bytes, from, row * (size_t)box.height);
    } else {
        for (int y = 0; y < box.height; y++)
            memcpy(upload->pixels.bytes + row * (size_t)y, from + stride * (size_t)y, row);
    }
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: client texture %ux%u copied %dx%d in %.2fms at=%.4f",
                texture->base.width, texture->base.height, box.width, box.height,
                (now_seconds() - started) * 1e3, now_seconds());
    owner->queued++;
    owner->queued_bytes += row * (size_t)box.height;
    render_thread_queue(owner->server->render_thread, upload_job, upload_done, upload);
}

static bool client_texture_update(struct wlr_texture *wlr_texture, struct wlr_buffer *buffer,
                                  const pixman_region32_t *damage) {
    struct client_texture *texture = wl_container_of(wlr_texture, texture, base);
    struct client_textures *owner = texture->owner;
    if (!owner->server->render_thread || owner->queued_bytes > QUEUED_BYTES) return false;
    void *data;
    uint32_t drm;
    size_t stride;
    if (!wlr_buffer_begin_data_ptr_access(buffer, WLR_BUFFER_DATA_PTR_ACCESS_READ, &data, &drm,
                                          &stride))
        return false;
    GLenum format;
    bool has_alpha;
    bool same = client_format(drm, &format, &has_alpha) && format == texture->format &&
                has_alpha == texture->has_alpha;
    const pixman_box32_t *extents = pixman_region32_extents(damage);
    int x1 = MAX(0, extents->x1), y1 = MAX(0, extents->y1);
    int x2 = MIN(buffer->width, extents->x2), y2 = MIN(buffer->height, extents->y2);
    struct wlr_box box = {x1, y1, x2 - x1, y2 - y1};
    if (same && box.width > 0 && box.height > 0) queue_upload(texture, data, stride, box);
    wlr_buffer_end_data_ptr_access(buffer);
    return same;
}

static void delete_job(void *data) {
    struct client_texture *texture = data;
    if (texture->name) glDeleteTextures(1, &texture->name);
}

static void delete_done(void *data) {
    struct client_texture *texture = data;
    texture->owner->queued--;
    client_texture_unref(texture);
}

static void client_texture_destroy(struct wlr_texture *wlr_texture) {
    struct client_texture *texture = wl_container_of(wlr_texture, texture, base);
    struct client_textures *owner = texture->owner;
    struct server *server = owner->server;
    /* Frames that drew it are done, as they held its buffer, and none queued after it will. */
    atomic_store(&texture->gone, true);
    /* After the uploads and frames queued before it. */
    if (server->render_thread && !owner->closing) {
        owner->queued++;
        render_thread_queue(server->render_thread, delete_job, delete_done, texture);
        return;
    }
    if (server->render_thread) server_render(server, delete_job, texture);
    client_texture_unref(texture);
}

static const struct wlr_texture_impl client_texture_impl = {
    .update_from_buffer = client_texture_update,
    .destroy = client_texture_destroy,
};

static struct client_mark *find_mark(struct client_textures *owner, struct wlr_buffer *buffer) {
    struct client_mark *mark;
    wl_list_for_each(mark, &owner->marks, link)
        if (mark->buffer == buffer) return mark;
    return NULL;
}

static void drop_mark(struct client_mark *mark) {
    wl_list_remove(&mark->destroy.link);
    wl_list_remove(&mark->link);
    free(mark);
}

static void mark_buffer_destroyed(struct wl_listener *listener, void *data) {
    struct client_mark *mark = wl_container_of(listener, mark, destroy);
    drop_mark(mark);
}

static struct client_texture *client_texture_create(struct client_textures *owner,
                                                    struct wlr_buffer *buffer) {
    void *data;
    uint32_t drm;
    size_t stride;
    if (!wlr_buffer_begin_data_ptr_access(buffer, WLR_BUFFER_DATA_PTR_ACCESS_READ, &data, &drm,
                                          &stride))
        return NULL;
    GLenum format;
    bool has_alpha;
    struct client_texture *texture = NULL;
    if (client_format(drm, &format, &has_alpha)) {
        texture = xcalloc(1, sizeof *texture);
        wlr_texture_init(&texture->base, &owner->base, &client_texture_impl,
                         (uint32_t)buffer->width, (uint32_t)buffer->height);
        texture->owner = owner;
        texture->format = format;
        texture->has_alpha = has_alpha;
        texture->refs = 1;
        queue_upload(texture, data, stride, (struct wlr_box){0, 0, buffer->width, buffer->height});
    }
    wlr_buffer_end_data_ptr_access(buffer);
    return texture;
}

static struct wlr_texture *client_texture_from_buffer(struct wlr_renderer *renderer,
                                                      struct wlr_buffer *buffer) {
    struct client_textures *owner = wl_container_of(renderer, owner, base);
    struct client_mark *mark = find_mark(owner, buffer);
    if (mark) {
        drop_mark(mark);
        struct client_texture *texture =
            owner->server->render_thread ? client_texture_create(owner, buffer) : NULL;
        if (texture) return &texture->base;
    }
    return wlr_texture_from_buffer(owner->wrapped, buffer);
}

static const struct wlr_drm_format_set *client_texture_formats(struct wlr_renderer *renderer,
                                                              uint32_t buffer_caps) {
    struct client_textures *owner = wl_container_of(renderer, owner, base);
    return wlr_renderer_get_texture_formats(owner->wrapped, buffer_caps);
}

static int client_drm_fd(struct wlr_renderer *renderer) {
    struct client_textures *owner = wl_container_of(renderer, owner, base);
    return wlr_renderer_get_drm_fd(owner->wrapped);
}

static struct wlr_render_pass *client_begin_pass(struct wlr_renderer *renderer,
                                                 struct wlr_buffer *buffer,
                                                 const struct wlr_buffer_pass_options *options) {
    struct client_textures *owner = wl_container_of(renderer, owner, base);
    return wlr_renderer_begin_buffer_pass(owner->wrapped, buffer, options);
}

static void client_renderer_destroy(struct wlr_renderer *renderer) {
    struct client_textures *owner = wl_container_of(renderer, owner, base);
    while (!wl_list_empty(&owner->marks)) {
        struct client_mark *mark = wl_container_of(owner->marks.next, mark, link);
        drop_mark(mark);
    }
    VEC_FOR(&owner->staging, struct staging, kept) free(kept->bytes);
    vec_finish(&owner->staging);
    free(owner);
}

static const struct wlr_renderer_impl client_renderer_impl = {
    .get_texture_formats = client_texture_formats,
    .destroy = client_renderer_destroy,
    .get_drm_fd = client_drm_fd,
    .texture_from_buffer = client_texture_from_buffer,
    .begin_buffer_pass = client_begin_pass,
};

struct wlr_renderer *client_textures_create(struct server *server) {
    struct client_textures *owner = xcalloc(1, sizeof *owner);
    wlr_renderer_init(&owner->base, &client_renderer_impl,
                      server->wlr_renderer->render_buffer_caps);
    owner->server = server;
    owner->wrapped = server->wlr_renderer;
    wl_list_init(&owner->marks);
    vec_init(&owner->staging, sizeof(struct staging));
    server->client_textures = owner;
    return &owner->base;
}

void client_textures_finish(struct server *server) {
    struct client_textures *owner = server->client_textures;
    if (!owner) return;
    /* Uploads and deletions still queued hold it: they finish first. */
    if (owner->queued && server->render_thread) {
        server_render(server, nothing, NULL);
        render_thread_dispatch(server->render_thread);
    }
    server->client_textures = NULL;
    /* The surfaces' textures of it go with it, as wlroots' go with wlroots' renderer. */
    owner->closing = true;
    wlr_renderer_destroy(&owner->base);
}

/* PROSCENIUM_CLIENT_UPLOADS=render puts large client buffers up on the render thread, in frame
 * order. Unless it is set every client buffer goes up as wlroots puts it, on the main thread. */
static bool uploads_where_drawn(void) {
    static int on = -1;
    if (on < 0) {
        const char *setting = getenv("PROSCENIUM_CLIENT_UPLOADS");
        on = setting && !strcmp(setting, "render");
        if (on)
            wlr_log(WLR_INFO,
                    "large client buffers go up on the render thread (PROSCENIUM_CLIENT_UPLOADS)");
    }
    return on;
}

bool content_mark_client_buffer(struct server *server, struct wlr_buffer *buffer) {
    struct client_textures *owner = server->client_textures;
    if (!uploads_where_drawn()) return false;
    struct wlr_shm_attributes shm;
    if (!owner || !server->render_thread || !buffer || !wlr_buffer_get_shm(buffer, &shm) ||
        (int64_t)buffer->width * buffer->height < CLIENT_TEXTURE_PIXELS ||
        owner->queued_bytes > QUEUED_BYTES)
        return false;
    GLenum format;
    bool has_alpha;
    if (!client_format(shm.format, &format, &has_alpha)) return false;
    if (!find_mark(owner, buffer)) {
        struct client_mark *mark = xcalloc(1, sizeof *mark);
        mark->buffer = buffer;
        mark->destroy.notify = mark_buffer_destroyed;
        wl_signal_add(&buffer->events.destroy, &mark->destroy);
        wl_list_insert(&owner->marks, &mark->link);
    }
    return true;
}

void client_texture_attribs(struct wlr_texture *texture, struct render_texture *out) {
    if (texture->impl == &client_texture_impl) {
        struct client_texture *client = wl_container_of(texture, client, base);
        *out = (struct render_texture){GL_TEXTURE_2D, 0, (int)texture->width,
                                       (int)texture->height, client->has_alpha};
        return;
    }
    struct wlr_gles2_texture_attribs attribs;
    wlr_gles2_texture_get_attribs(texture, &attribs);
    *out = (struct render_texture){attribs.target, attribs.tex, (int)texture->width,
                                   (int)texture->height, attribs.has_alpha};
}

GLuint client_texture_name(const void *source) {
    const struct wlr_texture *texture = source;
    if (!texture || texture->impl != &client_texture_impl) return 0;
    const struct client_texture *client = wl_container_of(texture, client, base);
    return client->name;
}
