/*
 * Text and images for scene nodes. Pango lays text out in logical pixels with
 * metric hinting off, so a layout measures the same at every zoom and only its
 * raster scale changes. A worker thread decodes images and rasterizes text off
 * the owner thread, handing results back through an eventfd. Nothing here
 * touches GL or wlroots: callers upload the pixels it returns.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "core/util.h"

/* Longest edge of any text or image texture, in pixels. */
#define MEDIA_MAX_RASTER_PIXELS 4096
/* Seconds decoded image pixels wait to be drawn before they are released. */
#define MEDIA_IMAGE_LIFETIME 30.0

struct media;
struct media_job;
struct media_image;

/* Byte order of 8-bit premultiplied pixels. */
enum media_pixel_format {
    /* Cairo ARGB32 on little-endian: GL_BGRA_EXT, DRM_FORMAT_ARGB8888. */
    MEDIA_PIXELS_BGRA,
    /* gdk-pixbuf order: GL_RGBA, DRM_FORMAT_ABGR8888. */
    MEDIA_PIXELS_RGBA,
};

/* Premultiplied pixels this module allocated; DATA is NULL when there are none. */
struct media_pixels {
    uint8_t *data;
    int width, height, stride;
    enum media_pixel_format format;
    /* Private: what owns DATA and how to free it. */
    void *owner;
    void (*release)(void *owner);
};

/* Free PIXELS' memory and clear them; harmless on cleared pixels. */
void media_pixels_finish(struct media_pixels *pixels);

/*
 * The media state of a compositor: the owner thread's Pango context, the shared
 * images and the worker, which starts with the first job. IMAGE_DONE runs on
 * the owner thread, from media_dispatch, when a decode of a current image
 * finished; FIRST says its natural size has just become known. NULL when no
 * eventfd can be made.
 */
struct media *media_create(void (*image_done)(void *data, struct media_image *image, bool first),
                           void *data);
/*
 * Stop the worker, waiting for a job in progress, and free every job and result
 * not yet delivered. Job handles become invalid; images still acquired lose
 * their pixels and stay valid until released.
 */
void media_destroy(struct media *media);
/* An eventfd the event loop watches: readable when worker results wait for media_dispatch. */
int media_get_fd(struct media *media);
/* Deliver finished jobs on the owner thread, in completion order. */
void media_dispatch(struct media *media);
/*
 * Cancel JOB, wherever it is: a queued job never runs, a running one frees its
 * result when it ends, a finished one is freed undelivered. Inside the job's own
 * callback it does nothing; once that returns, the handle is gone.
 */
void media_job_cancel(struct media *media, struct media_job *job);

/* Text. */

enum media_align {
    MEDIA_ALIGN_START,
    MEDIA_ALIGN_CENTER,
    MEDIA_ALIGN_END,
};

/*
 * How a text lays out, as decoded from a node's props; strings are borrowed.
 * Values stay within what Pango's integer units hold: size within
 * [1, 2048], weight rounded into [100, 1000], width [1, 100000], line height
 * [0.1, 10], max lines at most 10000.
 */
struct media_text_style {
    const char *text; /* NULL: empty. */
    bool markup;      /* TEXT is Pango markup; markup that does not parse shows as plain text. */
    const char *font; /* Family list; NULL: "sans-serif". */
    double size;      /* Logical pixels. */
    double weight;    /* CSS weight. */
    const char *variations; /* OpenType axis coordinates, e.g. "wdth=90,wght=520". */
    const char *features;   /* OpenType features, e.g. "tnum=1,liga=0". */
    double optical_size;    /* opsz in points, 0: automatic, negative: leave the axis alone. */
    double letter_spacing;  /* Extra space between graphemes in logical pixels. */
    bool italic;
    enum media_align align;
    double width;       /* Wrap width in logical pixels; <= 0: one line per paragraph. */
    double line_height; /* Line pitch as a multiple of SIZE, as in CSS; <= 0: the font's. */
    int max_lines;      /* With a width, end with an ellipsis after this many lines; 0: no limit. */
};

#define MEDIA_TEXT_STYLE_DEFAULT                                                                   \
    ((struct media_text_style){.size = 14, .weight = 400, .optical_size = -1})

/* Straight-alpha color, each channel in [0, 1]. */
struct media_color {
    double r, g, b, a;
};

/* Raster choices for a particular view. None may affect advances or line breaks. */
struct media_text_device {
    double scale;   /* Device pixels per logical pixel. */
    float contrast; /* Edge coverage gain in [0.5, 2]. */
    bool hinted;    /* Light vertical grid fitting. */
    int8_t lcd;     /* Horizontal RGB +1, BGR -1, grayscale 0. Only for opaque atlas text. */
};

/* A laid-out text, in logical pixels relative to the layout's origin. */
struct media_text_metrics {
    /* Logical size: the box the text occupies, and what `measure` answers. */
    double width, height;
    /* First baseline, from the layout origin. */
    double baseline;
    /* Space added between lines for the style's line height. */
    double spacing;
    /* Rectangle covering every inked and logical pixel; may reach outside the box. */
    double left, top, right, bottom;
};

/* Where a raster at some scale sits: a logical rectangle and its size in pixels. */
struct media_text_box {
    double left, top, width, height;
    int pixel_width, pixel_height;
};

/* Text rasterized at SCALE device pixels per logical pixel, covering BOX. */
struct media_text_raster {
    struct media_pixels pixels; /* MEDIA_PIXELS_BGRA. */
    double scale;
    struct media_text_box box;
};

/*
 * A text node's layout, measured again only when its style changes. Zero it to
 * start; media_text_layout_finish frees it. Fields are read-only.
 */
struct media_text_layout {
    struct media_text_style style; /* Owned copy of the style measured. */
    struct media_text_metrics metrics;
    /* Identifies the measured style, e.g. in raster keys; 0 until measured. */
    uint64_t serial;
    /* The node prop revision it was last found current for. */
    uint64_t prop_revision;
    /* Private: the owner thread's laid-out text, held while this layout is current. */
    struct media_laid_out *laid_out;
};

/*
 * Lay STYLE out on the owner thread and return its metrics, as a text node would show it.
 * The owner thread keeps what it laid out for a while. Measuring, laying out a node
 * and finding its atlas glyphs share the same logical layout across outputs.
 */
void media_text_measure(struct media *media, const struct media_text_style *style,
                        struct media_text_metrics *metrics);

/* Caret box in logical pixels relative to the text layout's origin. */
struct media_text_caret {
    double x, y, height;
    int line;
};

/* A selection highlight box in logical pixels relative to the text layout's origin. */
struct media_text_rect {
    double x, y, width, height;
};

/* One visual line in UTF-16 code unit offsets and logical Y/height. */
struct media_text_line {
    int start, end;
    double y, height, baseline;
};

struct media_text_query {
    bool has_point;
    double point_x, point_y;
    bool has_caret;
    int caret_index;
    bool has_selection;
    int select_from, select_to;
    bool want_lines;
};

struct media_text_query_result {
    double width, height, baseline;
    bool has_hit;
    int hit_index;
    bool has_caret;
    struct media_text_caret caret;
    struct vec rects; /* struct media_text_rect */
    struct vec lines; /* struct media_text_line */
};

/* Query hit-testing, caret geometry, selection rects, and visual lines of STYLE. */
void media_text_query(struct media *media, const struct media_text_style *style,
                      const struct media_text_query *query,
                      struct media_text_query_result *out);
void media_text_query_result_finish(struct media_text_query_result *result);
/*
 * Bring LAYOUT up to date with STYLE for a node at PROP_REVISION; return whether
 * it was measured anew (a new serial). An unchanged revision and width skip the
 * comparison, so it is cheap to ask every frame while only the width animates.
 */
bool media_text_layout_update(struct media *media, struct media_text_layout *layout,
                              const struct media_text_style *style, uint64_t prop_revision);
void media_text_layout_finish(struct media_text_layout *layout);
/* The node's size: its declared width or else the logical width, and the logical height. */
void media_text_layout_size(const struct media_text_layout *layout, double *width, double *height);
/*
 * The rectangle a raster of METRICS at SCALE covers: the ink and logical union
 * grown to whole device pixels from the layout's origin, with at least one pixel
 * of padding, and its pixel size, at least 1x1.
 */
struct media_text_box media_text_raster_box(const struct media_text_metrics *metrics, double scale);
/*
 * Rasterize STYLE, laid out to METRICS, in COLOR for DEVICE on the owner thread.
 * Return false with RASTER cleared when the raster cannot be allocated.
 */
bool media_text_rasterize(struct media *media, const struct media_text_style *style,
                          const struct media_text_metrics *metrics, struct media_color color,
                          struct media_text_device device, struct media_text_raster *raster);
/* A glyph a text draws: MEDIA's number for its font, its index in the font, its
 * origin in logical pixels from the layout's origin, and an optional per-run color
 * (straight RGBA) from Pango markup foreground/alpha attributes. When SOLID is true,
 * this entry is a GPU-native decoration quad (background, underline, or strikethrough)
 * covering (x, y, width, height) in logical pixels, rendered in the same glyph batch
 * without Cairo rasterization. Glyphs, their fonts and their numbers belong to the
 * owner thread. */
struct media_glyph {
    uint32_t font, glyph;
    double x, y;
    double width, height;
    bool solid;
    bool color_glyph; /* Native color glyph, e.g. an emoji; never an LCD mask. */
    bool has_color;
    float color[4];
};

/*
 * The glyphs LAYOUT draws, in order, for drawing them one by one from an atlas, with
 * COUNT set; NULL when Pango has to draw it: complex markup, or a glyph its fonts lack, which
 * Pango draws as a box. Valid while LAYOUT holds its laid-out text, until
 * media_glyphs_start_over.
 */
const struct media_glyph *media_text_glyphs(struct media *media,
                                            const struct media_text_layout *layout, size_t *count);
/*
 * Past a few hundred fonts held for glyphs, let them go: font numbers start over, and
 * texts find their glyphs again. True when it did, for whatever glyphs were kept by
 * font number (an atlas) to start over too.
 */
bool media_glyphs_start_over(struct media *media);

/* One glyph as cairo draws it: premultiplied RGBA, WIDTH x HEIGHT tightly packed, its
 * first pixel (LEFT, TOP) device pixels from its origin's whole pixel. COLORED glyphs
 * (emoji) keep their colors; the rest are white, for the text's color to tint.
 * For LCD masks RGB holds three coverages in RGB order, A their grayscale mean. */
struct media_glyph_mask {
    uint8_t *pixels;
    int width, height, left, top;
    bool colored;
};

/*
 * Rasterize GLYPH of FONT for DEVICE (contrast is applied when drawn), with its origin
 * PHASE_X and PHASE_Y (0 to 3) quarter pixels past a whole pixel, which is where cairo
 * draws a glyph at any position, rounded to the nearest quarter pixel. Cairo draws a
 * colored glyph at the nearest whole pixel instead, so its image at phase 0 serves
 * every phase. A glyph without ink comes out 0x0. False when it cannot; free MASK's
 * pixels with free().
 */
bool media_glyph_rasterize(struct media *media, uint32_t font, uint32_t glyph,
                           struct media_text_device device, int phase_x, int phase_y,
                           struct media_glyph_mask *mask);

/*
 * Rasterize on the worker; DONE runs from media_dispatch with the raster, which
 * the callee then owns, or with a cleared raster and an error. The job copies
 * its inputs, and its handle is valid until DONE runs or it is cancelled.
 */
struct media_job *media_queue_text(struct media *media, const struct media_text_style *style,
                                   const struct media_text_metrics *metrics,
                                   struct media_color color, struct media_text_device device,
                                   void (*done)(void *data, struct media_text_raster raster,
                                                const char *error),
                                   void *data);

/* Images. */

enum media_image_state {
    MEDIA_IMAGE_DECODING, /* The worker is decoding it. */
    MEDIA_IMAGE_DECODED,  /* PIXELS await upload. */
    MEDIA_IMAGE_READY,    /* Uploaded; pixels released. */
    MEDIA_IMAGE_IDLE,     /* Size known, pixels released; decoded again when shown. */
    MEDIA_IMAGE_FAILED,   /* ERROR says why. */
};

/* An image file shared by every node showing its path. Fields are read-only. */
struct media_image {
    char *path;
    /* Identifies the image in signatures and texture slots. */
    uint64_t serial;
    enum media_image_state state;
    /* When a frame last presented it, or its pixels arrived (now_seconds). */
    double touched;
    /* Natural size in logical pixels, oriented; 0 until first decoded. */
    int width, height;
    /* Premultiplied RGBA, at most MEDIA_MAX_RASTER_PIXELS a side, while DECODED. */
    struct media_pixels pixels;
    /* A vector image, rasterized at the size it is drawn at (media_image_want). */
    bool scalable;
    /* Pixels along the longest side of the last decode, and of the one wanted next (0: a
     * raster image whole). */
    int raster_size, size;
    /* Counts decodes delivered: a new one is new pixels to show. */
    uint64_t generation;
    char *error;
    /* Private. */
    struct media *media;
    struct media_job *job;
    int64_t stamp_seconds, stamp_nanoseconds;
    int refs;
    bool registered;
};

/*
 * Decode PATH into premultiplied RGBA at most MEDIA_MAX_RASTER_PIXELS a side,
 * vector images at four times their natural size (256 to 1024 pixels), with
 * EXIF orientation applied. Return its natural size, or false and an error the
 * caller frees. Safe on any thread.
 */
bool media_decode_image(const char *path, struct media_pixels *pixels, int *width, int *height,
                        char **error);
/* The same, SIZE pixels along its longest side (0: as above): a vector image rasterized at
 * it, a raster image scaled down to it or to FLOOR, whichever is larger, never up; SCALABLE,
 * when not NULL, says whether it is a vector image. */
bool media_decode_image_at(const char *path, int size, int floor, struct media_pixels *pixels,
                           int *width, int *height, bool *scalable, char **error);
/*
 * Pixels along the longest side a raster image is never decoded smaller than, but for one
 * smaller itself: the screen's, so an image a world keeps loaded in a box too small to see,
 * ready to show large, shows sharp at once. Decodes queued from now on use it.
 */
void media_set_raster_floor(struct media *media, int pixels);
/* Pixels to rasterize a vector image at to draw it NEED pixels along its longest side: a
 * quarter more, in half-octave steps, so a hover scaling it up a little draws it sharp. */
int media_vector_size(double need);
/*
 * A reference to the shared image for PATH, decoding it on the worker when new
 * or when the file changed since it was last acquired. A relative path fails.
 */
struct media_image *media_image_acquire(struct media *media, const char *path);
/* The same, first decoded to be drawn NEED pixels along its longest side (media_vector_size,
 * a raster image no larger than it is), or as media_decode_image has it for 0. */
struct media_image *media_image_acquire_at(struct media *media, const char *path, double need);
/*
 * IMAGE is drawn NEED pixels along its longest side. One decoded smaller is decoded again,
 * larger (media_vector_size, a raster image up to its own size); its texture shows meanwhile.
 * Never smaller: shown at once at several sizes, or now and then, it keeps the largest.
 */
void media_image_want(struct media_image *image, double need);
/* Drop a reference; the last one forgets the image, cancelling its decode. */
void media_image_release(struct media_image *image);
/* Whether IMAGE is still the shared one for its path; a changed file replaces it. */
bool media_image_current(const struct media_image *image);
/* Whether the image of SERIAL is still about: some node holds it. */
bool media_image_live(struct media *media, uint64_t serial);
/* Whether IMAGE's natural size is known, even while its pixels are released. */
bool media_image_loaded(const struct media_image *image);
/*
 * Whether IMAGE has pixels to draw now, its texture (HAS_TEXTURE, also while a larger
 * raster decodes) or decoded pixels, marking it presented if so. Released pixels and texture start a
 * decode, and IMAGE_DONE says when it finished.
 */
bool media_image_show(struct media_image *image, bool has_texture);
/* Release the pixels of a DECODED image once uploaded; it becomes READY, or decodes again
 * when wanted larger meanwhile. */
void media_image_uploaded(struct media_image *image);
/* Release pixels decoded MEDIA_IMAGE_LIFETIME before NOW and never drawn since. */
void media_release_stale(struct media *media, double now);
