/*
 * Text layout and rasters, image decoding and the media worker.
 *
 * Every Pango context sits on its own font map and is used by one thread only:
 * the owner thread's for measuring and rasterizing at once, the worker's for
 * the jobs it runs. A job's inputs are copied when it is queued and never
 * change; its results belong to whoever holds the job, so a job cancelled or
 * left undelivered frees them.
 */
#ifndef _GNU_SOURCE
#define _GNU_SOURCE /* pthread_setname_np */
#endif
#include "ui/media.h"
/* Before GLib, which redefines the same MIN and MAX. */
#include "core/util.h"

#include <errno.h>
#include <limits.h>
#include <math.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <sys/eventfd.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cairo.h>
#include <gdk-pixbuf/gdk-pixbuf.h>
#include <pango/pangocairo.h>

enum job_kind { JOB_TEXT, JOB_IMAGE };

enum job_place { JOB_QUEUED, JOB_RUNNING, JOB_FINISHED, JOB_DELIVERING };

struct media_job {
    struct media_job *prev, *next;
    enum job_kind kind;
    enum job_place place;
    /* Set on the owner thread while the worker runs the job; read under the lock. */
    bool cancelled;

    /* Inputs. */
    struct media_text_style style; /* Owns its strings. */
    struct media_text_metrics metrics;
    struct media_color color;
    struct media_text_device device;
    void (*text_done)(void *data, struct media_text_raster raster, const char *error);
    void *data;
    char *path;
    int size, floor; /* As media_decode_image_at. */
    struct media_image *image; /* Owner thread only. */

    /* Results, written by the worker before it finishes the job. */
    struct media_text_raster raster;
    struct media_pixels pixels;
    int width, height;
    bool scalable;
    char *error;
};

struct job_list {
    struct media_job *head, *tail;
};

/* A group of complete paragraphs. Origins in bytes, visual lines and unspaced
 * Pango units let the same shaped text move after an edit earlier in the document. */
struct text_block {
    PangoLayout *layout;
    int byte, line;
    int64_t y;
};

/*
 * Text the owner thread laid out, by the normalized style it lays out. Its lines are
 * laid out without spacing, and drawn SPACING (Pango units) further apart each, so a
 * line height never needs a second layout. Held by the text layouts showing it; the
 * rest go a while after their last use.
 */
struct media_laid_out {
    struct media *media;
    uint64_t hash;
    struct media_text_style style; /* Owned, normalized. */
    struct text_block single, *blocks;
    int count, spacing;
    struct media_text_metrics metrics;
    double used;
    int refs;
    /* Out of the table (media gone, or replaced by a colliding style): freed at its last release.
     */
    bool detached;
    /* Its glyphs (struct media_glyph), or NULL when Pango must draw it; found in glyph
     * generation GLYPHS_GENERATION, 0 for not yet. */
    struct vec *glyphs;
    uint64_t glyphs_generation;
    /* The style less its width, hashed: texts that differ only in width. */
    uint64_t family;
    /*
     * Any width from FIT, its widest line, up to LAID_WIDTH, the width LAYOUT was laid out
     * at, breaks its lines alike, for a REWRAPPABLE text: plain, left-aligned, left to
     * right, not ellipsized, without soft hyphens or tabs. Pango breaks such text
     * greedily, so a line that fit stays fitting and the text that did not join it still
     * does not; with the lines starting at 0, nothing moves.
     */
    bool rewrappable;
    double fit, laid_width;
};

/* A font glyphs were drawn from, held so its number keeps naming it. */
struct glyph_font {
    PangoFont *font;
    cairo_scaled_font_t *scaled;
};

/* Seconds laid-out text no layout holds is kept after its last use. */
#define LAID_OUT_LIFETIME 0.5
/* Laid-out text no layout holds kept at most; past it, the least recently used goes. */
#define LAID_OUT_SPARE 1024
/* Keep small glyph lists for reuse after the last view lets go. */
#define SPARE_GLYPHS_MAX 4096
/* Fonts glyphs are drawn from held at most; past it, glyphs start over. */
#define GLYPH_FONTS_MAX 256

struct media {
    void (*image_done)(void *data, struct media_image *image, bool first);
    void *data;
    int raster_floor; /* media_set_raster_floor */
    PangoContext *contexts[2]; /* Unhinted and lightly hinted, created on first use. */
    uint64_t text_serial, image_serial;
    /* struct media_laid_out *, by hash; and how many no layout holds. */
    struct idmap laid_out;
    size_t laid_out_spare;
    struct media_laid_out *recent_document; /* Borrowed until detached. */
    /* The newest struct media_laid_out * of each family. */
    struct idmap families;
    /* struct glyph_font, numbered from 1; their numbers by PangoFont pointer. Numbers name
     * fonts within one glyph generation. */
    struct vec glyph_fonts;
    struct idmap glyph_font_numbers;
    uint64_t glyph_generation;
    /* struct media_image *, the current image for each path. */
    struct vec images;

    int fd;
    pthread_t thread;
    bool started;
    pthread_mutex_t lock;
    pthread_cond_t wake;
    struct job_list queue, finished;
    bool stopping;
};

static void list_push(struct job_list *list, struct media_job *job) {
    job->next = NULL;
    job->prev = list->tail;
    if (list->tail) list->tail->next = job;
    else list->head = job;
    list->tail = job;
}

static void list_unlink(struct job_list *list, struct media_job *job) {
    if (job->prev) job->prev->next = job->next;
    else list->head = job->next;
    if (job->next) job->next->prev = job->prev;
    else list->tail = job->prev;
    job->prev = job->next = NULL;
}

static struct media_job *list_pop(struct job_list *list) {
    struct media_job *job = list->head;
    if (job) list_unlink(list, job);
    return job;
}

void media_pixels_finish(struct media_pixels *pixels) {
    if (pixels->release) pixels->release(pixels->owner);
    *pixels = (struct media_pixels){0};
}

static void release_surface(void *surface) {
    cairo_surface_destroy(surface);
}

static void release_pixbuf(void *pixbuf) {
    g_object_unref(pixbuf);
}

/* Text. */

/* Pango installs the font's own Cairo options when drawing whole layouts. Keep each
 * hint style in its own context so switching output cannot invalidate measured text. */
static PangoContext *text_context(PangoContext **contexts, bool hinted) {
    if (contexts[hinted]) return contexts[hinted];
    PangoFontMap *font_map = pango_cairo_font_map_new();
    cairo_font_options_t *options = cairo_font_options_create();
    /* Unhinted metrics keep glyph advances independent of the raster scale;
     * grayscale antialiasing survives any later transform. */
    cairo_font_options_set_hint_metrics(options, CAIRO_HINT_METRICS_OFF);
    cairo_font_options_set_hint_style(options,
                                      hinted ? CAIRO_HINT_STYLE_SLIGHT : CAIRO_HINT_STYLE_NONE);
    cairo_font_options_set_antialias(options, CAIRO_ANTIALIAS_GRAY);
    PangoContext *context = pango_font_map_create_context(font_map);
    pango_cairo_context_set_font_options(context, options);
    pango_context_set_round_glyph_positions(context, FALSE);
    cairo_font_options_destroy(options);
    g_object_unref(font_map);
    contexts[hinted] = context;
    return context;
}

/* VALUE within [LOW, HIGH]; NaN becomes LOW. */
static double clamp(double value, double low, double high) {
    return value > low ? (value < high ? value : high) : low;
}

/* STYLE with its defaults filled in and its values inside Pango's integer units. */
static struct media_text_style normalized(const struct media_text_style *style) {
    struct media_text_style result = *style;
    if (!result.text) result.text = "";
    if (!result.font) result.font = "sans-serif";
    result.size = clamp(result.size, 1, 2048);
    result.weight = clamp(nearbyint(result.weight), 100, 1000);
    result.letter_spacing = clamp(result.letter_spacing, -result.size, 2048);
    if (result.optical_size == 0) result.optical_size = result.size * 72 / 96;
    else if (result.optical_size > 0) result.optical_size = clamp(result.optical_size, 1, 2048);
    else result.optical_size = -1;
    result.width = result.width > 0 ? clamp(result.width, 1, 100000) : 0;
    result.line_height = result.line_height > 0 ? clamp(result.line_height, 0.1, 10) : 0;
    result.max_lines = result.max_lines > 0 ? MIN(result.max_lines, 10000) : 0;
    if (result.align != MEDIA_ALIGN_CENTER && result.align != MEDIA_ALIGN_END) {
        result.align = MEDIA_ALIGN_START;
    }
    return result;
}

/* Apply Pango MARKUP to LAYOUT; return false without changes when it does not parse. */
static bool set_markup(PangoLayout *layout, const char *markup) {
    PangoAttrList *attributes = NULL;
    char *text = NULL;
    if (!pango_parse_markup(markup, -1, 0, &attributes, &text, NULL, NULL)) return false;
    pango_layout_set_text(layout, text, -1);
    pango_layout_set_attributes(layout, attributes);
    pango_attr_list_unref(attributes);
    g_free(text);
    return true;
}

/* Configure LAYOUT for STYLE, which is normalized. */
static void configure_layout(PangoLayout *layout, const struct media_text_style *style,
                             double spacing) {
    if (!(style->markup && set_markup(layout, style->text))) {
        pango_layout_set_text(layout, style->text, -1);
    }
    if (style->features || style->letter_spacing) {
        /* Outer defaults precede any more specific spans in the markup. */
        PangoAttrList *spans = pango_layout_get_attributes(layout);
        PangoAttrList *attrs = spans ? pango_attr_list_copy(spans) : pango_attr_list_new();
        if (style->features)
            pango_attr_list_insert_before(attrs, pango_attr_font_features_new(style->features));
        if (style->letter_spacing) {
            int units = (int)nearbyint(style->letter_spacing * PANGO_SCALE);
            pango_attr_list_insert_before(attrs, pango_attr_letter_spacing_new(units));
        }
        pango_layout_set_attributes(layout, attrs);
        pango_attr_list_unref(attrs);
    }
    PangoFontDescription *description = pango_font_description_new();
    pango_font_description_set_family(description, style->font);
    pango_font_description_set_absolute_size(description, style->size * PANGO_SCALE);
    pango_font_description_set_weight(description, (PangoWeight)style->weight);
    if (style->optical_size > 0) {
        /* A font's optical design follows logical point size, independent of output or zoom. */
        char points[G_ASCII_DTOSTR_BUF_SIZE];
        g_ascii_dtostr(points, sizeof points, style->optical_size);
        const char *axes = style->variations ? style->variations : "";
        char *variations = g_strconcat(axes, *axes ? "," : "", "opsz=", points, NULL);
        pango_font_description_set_variations(description, variations);
        g_free(variations);
    } else if (style->variations) {
        pango_font_description_set_variations(description, style->variations);
    }
    pango_font_description_set_style(description,
                                     style->italic ? PANGO_STYLE_ITALIC : PANGO_STYLE_NORMAL);
    pango_layout_set_font_description(layout, description);
    pango_font_description_free(description);
    pango_layout_set_width(layout,
                           style->width > 0 ? (int)nearbyint(style->width * PANGO_SCALE) : -1);
    /* Word wrapping, falling back to characters for words wider than a line. */
    pango_layout_set_wrap(layout, PANGO_WRAP_WORD_CHAR);
    if (style->width > 0 && style->max_lines > 0) {
        pango_layout_set_height(layout, -style->max_lines);
        pango_layout_set_ellipsize(layout, PANGO_ELLIPSIZE_END);
    }
    static const PangoAlignment alignments[] = {
        [MEDIA_ALIGN_START] = PANGO_ALIGN_LEFT,
        [MEDIA_ALIGN_CENTER] = PANGO_ALIGN_CENTER,
        [MEDIA_ALIGN_END] = PANGO_ALIGN_RIGHT,
    };
    pango_layout_set_alignment(layout, alignments[style->align]);
    /* Pango's own line-spacing factor grows with the target's scale; fixed
     * spacing in layout units does not. */
    pango_layout_set_spacing(layout, (int)nearbyint(spacing * PANGO_SCALE));
}

/* The letter spacing at byte INDEX of LAYOUT's text, in Pango units. */
static int letter_spacing_at(PangoLayout *layout, int index) {
    PangoAttrList *attributes = pango_layout_get_attributes(layout);
    if (!attributes) return 0;
    PangoAttrIterator *iter = pango_attr_list_get_iterator(attributes);
    int spacing = 0;
    do {
        int start, end;
        pango_attr_iterator_range(iter, &start, &end);
        if (index < start || index >= end) continue;
        PangoAttribute *attribute = pango_attr_iterator_get(iter, PANGO_ATTR_LETTER_SPACING);
        if (attribute) spacing = ((PangoAttrInt *)attribute)->value;
        break;
    } while (pango_attr_iterator_next(iter));
    pango_attr_iterator_destroy(iter);
    return spacing;
}

/* How much wider than its logical box LINE must be given to fit, in Pango units. Pango
 * (1.58) trims half the letter spacing of a line's first and last characters from its
 * extents but not when it breaks lines, so text measured with letter spacing and then
 * given that width would wrap or end in an ellipsis. */
static int line_break_slack(PangoLayout *layout, PangoLayoutLine *line) {
    if (line->length <= 0) return 0;
    const char *text = pango_layout_get_text(layout);
    const char *last = g_utf8_find_prev_char(text, text + line->start_index + line->length);
    if (!last) return 0;
    int first = letter_spacing_at(layout, line->start_index);
    return (first + letter_spacing_at(layout, (int)(last - text))) / 2;
}

/* Wrapping is independent of line spacing. Determine one pitch across the whole
 * document, including lines with different fallback fonts, before moving any ink. */
static void measure_blocks(struct media_laid_out *laid) {
    int lines = 0, left = INT_MAX, right = INT_MIN;
    int64_t height = 0;
    for (int b = 0; b < laid->count; b++) {
        struct text_block *block = &laid->blocks[b];
        block->line = lines;
        block->y = height;
        PangoRectangle logical;
        pango_layout_get_extents(block->layout, NULL, &logical);
        left = MIN(left, logical.x);
        right = MAX(right, logical.x + logical.width);
        height += logical.height;
        lines += pango_layout_get_line_count(block->layout);
    }
    double spacing = 0, unit = PANGO_SCALE;
    if (laid->style.line_height > 0)
        spacing = laid->style.line_height * laid->style.size - height / unit / lines;
    laid->spacing = (int)nearbyint(spacing * unit);
    height += (int64_t)(lines - 1) * laid->spacing;
    int ink_left = left, ink_right = right;
    int64_t top = 0, bottom = height;
    for (int b = 0; b < laid->count; b++) {
        const struct text_block *block = &laid->blocks[b];
        PangoLayout *layout = block->layout;
        PangoLayoutIter *iter = pango_layout_get_iter(layout);
        int index = block->line;
        do {
            PangoRectangle ink, logical;
            pango_layout_iter_get_line_extents(iter, &ink, &logical);
            if (pango_layout_get_width(layout) < 0) {
                int slack = line_break_slack(layout, pango_layout_iter_get_line_readonly(iter));
                if (slack > 0) right = MAX(right, logical.x + logical.width + slack);
            }
            int64_t y = block->y + ink.y + (int64_t)index++ * laid->spacing;
            ink_left = MIN(ink_left, ink.x);
            ink_right = MAX(ink_right, ink.x + ink.width);
            top = MIN(top, y);
            bottom = MAX(bottom, y + ink.height);
        } while (pango_layout_iter_next_line(iter));
        pango_layout_iter_free(iter);
    }
    laid->metrics = (struct media_text_metrics){
        .width = (right - left) / unit,
        .height = height / unit,
        .baseline = pango_layout_get_baseline(laid->blocks[0].layout) / unit,
        .spacing = spacing,
        .left = ink_left / unit,
        .top = top / unit,
        .right = MAX(ink_right, right) / unit,
        .bottom = bottom / unit,
    };
}

static bool same_string(const char *left, const char *right) {
    return strcmp(left ? left : "", right ? right : "") == 0;
}

static bool same_style(const struct media_text_style *left, const struct media_text_style *right) {
    return same_string(left->text, right->text) && left->markup == right->markup &&
           same_string(left->font, right->font) && left->size == right->size &&
           same_string(left->variations, right->variations) &&
           same_string(left->features, right->features) &&
           left->letter_spacing == right->letter_spacing &&
           left->optical_size == right->optical_size && left->weight == right->weight &&
           left->italic == right->italic && left->align == right->align &&
           left->width == right->width && left->line_height == right->line_height &&
           left->max_lines == right->max_lines;
}

static void copy_style(struct media_text_style *copy, const struct media_text_style *style) {
    *copy = *style;
    copy->text = style->text ? xstrdup(style->text) : NULL;
    copy->font = style->font ? xstrdup(style->font) : NULL;
    copy->variations = style->variations ? xstrdup(style->variations) : NULL;
    copy->features = style->features ? xstrdup(style->features) : NULL;
}

static void free_style(struct media_text_style *style) {
    free((char *)style->text);
    free((char *)style->font);
    free((char *)style->variations);
    free((char *)style->features);
    *style = (struct media_text_style){0};
}

/* A hash of STYLE, which is normalized. */
static uint64_t style_hash(const struct media_text_style *style) {
    uint64_t hash = hash_bytes(HASH_SEED, style->text, strlen(style->text) + 1);
    hash = hash_bytes(hash, style->font, strlen(style->font) + 1);
    const char *axes = style->variations ? style->variations : "";
    const char *features = style->features ? style->features : "";
    hash = hash_bytes(hash, axes, strlen(axes) + 1);
    hash = hash_bytes(hash, features, strlen(features) + 1);
    double numbers[] = {style->size,          style->weight,    style->width,
                        style->line_height,   style->max_lines, style->optical_size,
                        style->letter_spacing};
    hash = hash_bytes(hash, numbers, sizeof numbers);
    int flags[3] = {style->markup, style->italic, (int)style->align};
    return hash_bytes(hash, flags, sizeof flags);
}

static void free_glyphs(struct media_laid_out *laid) {
    if (!laid->glyphs) return;
    vec_finish(laid->glyphs);
    free(laid->glyphs);
    laid->glyphs = NULL;
}

static void free_laid_out(struct media_laid_out *laid) {
    free_glyphs(laid);
    for (int i = 0; i < laid->count; i++) g_object_unref(laid->blocks[i].layout);
    if (laid->blocks != &laid->single) free(laid->blocks);
    free_style(&laid->style);
    free(laid);
}

/* Take LAID out of the table; it goes now unless a layout holds it. */
static void detach_laid_out(struct media *media, struct media_laid_out *laid) {
    if (media->recent_document == laid) media->recent_document = NULL;
    idmap_remove(&media->laid_out, (int64_t)laid->hash);
    if (idmap_get(&media->families, (int64_t)laid->family) == laid)
        idmap_remove(&media->families, (int64_t)laid->family);
    laid->detached = true;
    if (laid->refs) return;
    media->laid_out_spare--;
    free_laid_out(laid);
}

static int compare_used(const void *a, const void *b) {
    double x = (*(struct media_laid_out *const *)a)->used,
           y = (*(struct media_laid_out *const *)b)->used;
    return (x > y) - (x < y);
}

/* Past LAID_OUT_SPARE laid-out texts no layout holds, drop the least recently used half. */
static void trim_laid_out(struct media *media) {
    if (media->laid_out_spare <= LAID_OUT_SPARE) return;
    struct vec spare;
    vec_init(&spare, sizeof(struct media_laid_out *));
    size_t index = 0;
    int64_t key;
    void *value;
    while (idmap_next(&media->laid_out, &index, &key, &value)) {
        struct media_laid_out *laid = value;
        if (!laid->refs) *(struct media_laid_out **)vec_push(&spare) = laid;
    }
    if (spare.length)
        qsort(spare.data, spare.length, sizeof(struct media_laid_out *), compare_used);
    for (size_t i = 0; i + LAID_OUT_SPARE / 2 < spare.length; i++)
        detach_laid_out(media, *(struct media_laid_out **)vec_at(&spare, i));
    vec_finish(&spare);
}

/* A hash of STYLE, which is normalized, less its width. */
static uint64_t family_hash(const struct media_text_style *style) {
    struct media_text_style widthless = *style;
    widthless.width = 0;
    return style_hash(&widthless);
}

/* Whether LAYOUT, laid out for STYLE, breaks alike at any width from its widest line up. */
static bool rewrappable(PangoLayout *layout, const struct media_text_style *style) {
    /* Letter spacing changes the break threshold beyond the measured line (line_break_slack). */
    if (!(style->width > 0) || style->align != MEDIA_ALIGN_START || style->markup ||
        style->letter_spacing || pango_layout_is_ellipsized(layout))
        return false;
    /* Soft hyphens (U+00AD, and U+1806 for Mongolian) show only where a line breaks at
     * them; a tab's width is settled after the line breaks, and can make it wider. */
    const char *text = pango_layout_get_text(layout);
    if (strchr(text, '\t') || strstr(text, "\u00AD") || strstr(text, "\u1806")) return false;
    for (GSList *line = pango_layout_get_lines_readonly(layout); line; line = line->next) {
        if (((PangoLayoutLine *)line->data)->resolved_dir != PANGO_DIRECTION_LTR) return false;
    }
    return true;
}

/* Neutral paragraphs inherit a direction. Keep them with their neighbours by
 * starting a block only on a letter with a strong direction. Modifier letters
 * can be neutral. The first block must likewise contain a strong letter. */
static bool starts_paragraph(const char *text) {
    while (*text == ' ' || *text == '\t') text++;
    gunichar ch = g_utf8_get_char(text);
    return g_unichar_isalpha(ch) && g_unichar_type(ch) != G_UNICODE_MODIFIER_LETTER;
}

static PangoLayout *shape(struct media *media, const struct media_text_style *style) {
    PangoLayout *layout = pango_layout_new(text_context(media->contexts, true));
    configure_layout(layout, style, 0);
    return layout;
}

/* Index the previous document by exact paragraph text, so inserting a line at
 * the top reuses the rest. The cache owns no extra layouts. Each document holds
 * its own references and can outlive the previous one. */
static void shape_blocks(struct media_laid_out *laid) {
    struct media *media = laid->media;
    struct media_text_style style = laid->style;
    const char *text = style.text;
    /* Without a width, Pango aligns opposite-direction paragraphs against the
     * widest line in the document. ASCII cannot introduce a direction change. */
    bool natural = style.width <= 0;
    if (style.markup || style.max_lines || style.align != MEDIA_ALIGN_START ||
        strlen(text) < 1024 || !strchr(text, '\n') || (natural && !g_str_is_ascii(text))) {
        laid->single.layout = shape(media, &style);
        return;
    }
    GHashTable *known = g_hash_table_new(g_str_hash, g_str_equal);
    struct media_laid_out *old = media->recent_document;
    if (old) {
        struct media_text_style previous = old->style;
        previous.text = text;
        if (same_style(&previous, &style)) {
            for (int i = 0; i < old->count; i++) {
                PangoLayout *layout = old->blocks[i].layout;
                g_hash_table_insert(known, (void *)pango_layout_get_text(layout), layout);
            }
        }
    }
    struct vec blocks;
    vec_init(&blocks, sizeof(struct text_block));
    /* Bound the index even for a file consisting of very short lines. */
    size_t minimum = strlen(text) / 8192;
    const char *start = text, *end;
    bool strong = natural || starts_paragraph(text);
    for (const char *p = text;; p = end + 1) {
        end = strchr(p, '\n');
        if (end) {
            bool next = natural || starts_paragraph(end + 1);
            bool split = strong && next && (size_t)(end - start) > minimum && end[-1] != '\r';
            strong |= next;
            if (!split) continue;
        }
        struct text_block *block = vec_push(&blocks);
        block->byte = (int)(start - text);
        char *part = end ? xstrndup(start, (size_t)(end - start)) : NULL;
        style.text = part ? part : start;
        PangoLayout *same = g_hash_table_lookup(known, style.text);
        if (same) block->layout = g_object_ref(same);
        else {
            block->layout = shape(media, &style);
            g_hash_table_insert(known, (void *)pango_layout_get_text(block->layout), block->layout);
        }
        free(part);
        if (!end) break;
        start = end + 1;
    }
    g_hash_table_destroy(known);
    laid->blocks = blocks.data;
    laid->count = (int)blocks.length;
}

/* STYLE laid out on the owner thread: the one at hand, or a new one. */
static struct media_laid_out *lay_out(struct media *media, const struct media_text_style *style) {
    struct media_text_style normal = normalized(style);
    uint64_t hash = style_hash(&normal);
    struct media_laid_out *laid = idmap_get(&media->laid_out, (int64_t)hash);
    double now = now_seconds();
    if (laid && same_style(&laid->style, &normal)) {
        laid->used = now;
        if (laid->count > 1) media->recent_document = laid;
        return laid;
    }
    if (laid) detach_laid_out(media, laid);
    laid = xcalloc(1, sizeof *laid);
    laid->media = media;
    laid->hash = hash;
    laid->family = family_hash(&normal);
    laid->used = now;
    copy_style(&laid->style, &normal);
    struct media_laid_out *sibling = idmap_get(&media->families, (int64_t)laid->family);
    if (sibling && sibling->rewrappable && normal.width > 0 && normal.width >= sibling->fit &&
        normal.width <= sibling->laid_width) {
        /* Laid out alike at this width: share it. A colliding family fails the style check. */
        struct media_text_style widthless = sibling->style;
        widthless.width = normal.width;
        if (!same_style(&widthless, &normal)) sibling = NULL;
    } else {
        sibling = NULL;
    }
    laid->blocks = &laid->single;
    laid->count = 1;
    if (sibling) {
        laid->count = sibling->count;
        if (laid->count > 1) laid->blocks = xcalloc(laid->count, sizeof *laid->blocks);
        for (int b = 0; b < laid->count; b++) {
            laid->blocks[b] = sibling->blocks[b];
            g_object_ref(laid->blocks[b].layout);
        }
        laid->spacing = sibling->spacing;
        laid->metrics = sibling->metrics;
        laid->rewrappable = true;
        laid->fit = sibling->fit;
        laid->laid_width = sibling->laid_width;
    } else {
        shape_blocks(laid);
        measure_blocks(laid);
        laid->rewrappable = true;
        for (int b = 0; b < laid->count && laid->rewrappable; b++)
            laid->rewrappable = rewrappable(laid->blocks[b].layout, &normal);
        laid->fit = laid->metrics.width;
        laid->laid_width = normal.width;
    }
    if (laid->count > 1) media->recent_document = laid;
    /* Trimmed before it joins, the new text is never the one dropped. */
    trim_laid_out(media);
    idmap_put(&media->families, (int64_t)laid->family, laid);
    idmap_put(&media->laid_out, (int64_t)hash, laid);
    media->laid_out_spare++;
    return laid;
}

static void hold_laid_out(struct media_laid_out *laid) {
    if (!laid->refs++) laid->media->laid_out_spare--;
}

static void release_laid_out(struct media_laid_out *laid) {
    if (--laid->refs) return;
    if (laid->detached) {
        free_laid_out(laid);
        return;
    }
    /* Keep the shaped paragraphs, but avoid retaining a full document's glyph
     * positions for every keystroke during the cache lifetime. */
    if (laid->glyphs && laid->glyphs->capacity > SPARE_GLYPHS_MAX) {
        free_glyphs(laid);
        laid->glyphs_generation = 0;
    }
    struct media *media = laid->media;
    laid->used = now_seconds();
    media->laid_out_spare++;
    trim_laid_out(media);
}

void media_text_measure(struct media *media, const struct media_text_style *style,
                        struct media_text_metrics *metrics) {
    *metrics = lay_out(media, style)->metrics;
}

/* Convert a UTF-16 code unit index in TEXT to a valid UTF-8 byte offset. */
static int utf16_to_utf8_byte(const char *text, int utf16_index) {
    if (!text || utf16_index <= 0) return 0;
    const char *p = text;
    int u16 = 0;
    while (*p && u16 < utf16_index) {
        gunichar ch = g_utf8_get_char(p);
        int units = ch >= 0x10000 ? 2 : 1;
        if (u16 + units > utf16_index) break;
        u16 += units;
        p = g_utf8_next_char(p);
    }
    return (int)(p - text);
}

/* Convert a UTF-8 byte offset in TEXT to a UTF-16 code unit index. */
static int utf8_byte_to_utf16(const char *text, int byte_index) {
    if (!text || byte_index <= 0) return 0;
    const char *p = text;
    const char *target = text + byte_index;
    int u16 = 0;
    while (*p && p < target) {
        gunichar ch = g_utf8_get_char(p);
        u16 += ch >= 0x10000 ? 2 : 1;
        p = g_utf8_next_char(p);
    }
    return u16;
}

struct layout_line_info {
    PangoLayoutLine *line;
    int offset;
    double lx, ly, lh;
    int b_start, b_end;
};

void media_text_query_result_finish(struct media_text_query_result *result) {
    vec_finish(&result->rects);
    vec_finish(&result->lines);
    *result = (struct media_text_query_result){0};
}

void media_text_query(struct media *media, const struct media_text_style *style,
                      const struct media_text_query *query,
                      struct media_text_query_result *out) {
    *out = (struct media_text_query_result){0};
    vec_init(&out->rects, sizeof(struct media_text_rect));
    vec_init(&out->lines, sizeof(struct media_text_line));
    struct media_laid_out *laid = lay_out(media, style);
    out->width = laid->metrics.width;
    out->height = laid->metrics.height;
    out->baseline = laid->metrics.baseline;

    const char *text =
        laid->count == 1 ? pango_layout_get_text(laid->blocks->layout) : laid->style.text;
    int text_len = (int)strlen(text);

    struct vec info;
    vec_init(&info, sizeof(struct layout_line_info));
    int index = 0, byte_end = 0, utf16_end = 0;
    for (int b = 0; b < laid->count; b++) {
        const struct text_block *block = &laid->blocks[b];
        PangoLayoutIter *iter = pango_layout_get_iter(block->layout);
        do {
            PangoLayoutLine *pl = pango_layout_iter_get_line_readonly(iter);
            PangoRectangle logical;
            pango_layout_iter_get_line_extents(iter, NULL, &logical);
            struct layout_line_info *entry = vec_push(&info);
            entry->line = pl;
            entry->offset = block->byte;
            entry->lx = logical.x / (double)PANGO_SCALE;
            entry->ly =
                (block->y + logical.y + (int64_t)index * laid->spacing) / (double)PANGO_SCALE;
            entry->lh = logical.height / (double)PANGO_SCALE;
            entry->b_start = block->byte + pl->start_index;
            entry->b_end = entry->b_start + pl->length;
            if (query->want_lines) {
                struct media_text_line *line_out = vec_push(&out->lines);
                /* Lines advance in logical order. Count only the break and this line, so
                 * returning every span still visits each code point once. */
                line_out->start =
                    utf16_end + utf8_byte_to_utf16(text + byte_end, entry->b_start - byte_end);
                line_out->end =
                    line_out->start + utf8_byte_to_utf16(text + entry->b_start, pl->length);
                byte_end = entry->b_end;
                utf16_end = line_out->end;
                line_out->y = entry->ly;
                line_out->height = entry->lh;
                line_out->baseline =
                    entry->ly +
                    (pango_layout_iter_get_baseline(iter) - logical.y) / (double)PANGO_SCALE;
            }
            index++;
        } while (pango_layout_iter_next_line(iter));
        pango_layout_iter_free(iter);
    }

    int line_count = (int)info.length;
    if (query->has_point && line_count > 0) {
        int picked = line_count - 1;
        for (int i = 0; i < line_count; i++) {
            const struct layout_line_info *cur = vec_at(&info, (size_t)i);
            if (i == 0 && query->point_y < cur->ly) {
                picked = 0;
                break;
            }
            double bottom = cur->ly + cur->lh;
            if (i + 1 < line_count) {
                const struct layout_line_info *next = vec_at(&info, (size_t)(i + 1));
                bottom += (next->ly - bottom) * 0.5;
            }
            if (query->point_y < bottom) {
                picked = i;
                break;
            }
        }
        double unspaced_y = query->point_y - picked * (laid->spacing / (double)PANGO_SCALE);
        int byte_index = 0, trailing = 0;
        double y = nearbyint(unspaced_y * PANGO_SCALE);
        int b = 0;
        while (b + 1 < laid->count && laid->blocks[b + 1].y <= y) b++;
        const struct text_block *block = &laid->blocks[b];
        pango_layout_xy_to_index(block->layout, (int)nearbyint(query->point_x * PANGO_SCALE),
                                 (int)(y - block->y), &byte_index, &trailing);
        byte_index += block->byte;
        const char *pos = text + CLAMP(byte_index, 0, text_len);
        for (int t = 0; t < trailing && *pos; t++) pos = g_utf8_next_char(pos);
        out->has_hit = true;
        out->hit_index = utf8_byte_to_utf16(text, (int)(pos - text));
    }

    if (query->has_caret && line_count > 0) {
        int byte_idx = utf16_to_utf8_byte(text, query->caret_index);
        int line_idx = 0, x_pos = 0;
        int b = 0;
        while (b + 1 < laid->count && laid->blocks[b + 1].byte <= byte_idx) b++;
        const struct text_block *block = &laid->blocks[b];
        pango_layout_index_to_line_x(block->layout, byte_idx - block->byte, FALSE, &line_idx,
                                     &x_pos);
        line_idx += block->line;
        line_idx = CLAMP(line_idx, 0, line_count - 1);
        const struct layout_line_info *cur = vec_at(&info, (size_t)line_idx);
        out->has_caret = true;
        out->caret = (struct media_text_caret){
            .x = cur->lx + x_pos / (double)PANGO_SCALE,
            .y = cur->ly,
            .height = cur->lh,
            .line = line_idx,
        };
    }

    if (query->has_selection && line_count > 0) {
        int from = MIN(query->select_from, query->select_to);
        int to = MAX(query->select_from, query->select_to);
        if (from < to) {
            int b0 = utf16_to_utf8_byte(text, from);
            int b1 = utf16_to_utf8_byte(text, to);
            for (int i = 0; i < line_count; i++) {
                const struct layout_line_info *cur = vec_at(&info, (size_t)i);
                int s0 = MAX(b0, cur->b_start);
                int s1 = MIN(b1, cur->b_end);
                if (s0 < s1) {
                    int *ranges = NULL, n_ranges = 0;
                    pango_layout_line_get_x_ranges(cur->line, s0 - cur->offset, s1 - cur->offset,
                                                   &ranges, &n_ranges);
                    for (int r = 0; r < n_ranges; r++) {
                        /* Pango's ranges already include the line's alignment offset. */
                        double rx = ranges[2 * r] / (double)PANGO_SCALE;
                        double rw = (ranges[2 * r + 1] - ranges[2 * r]) / (double)PANGO_SCALE;
                        if (rw > 0) {
                            *(struct media_text_rect *)vec_push(&out->rects) =
                                (struct media_text_rect){rx, cur->ly, rw, cur->lh};
                        }
                    }
                    g_free(ranges);
                } else if (b0 <= cur->b_start && b1 > cur->b_end && cur->b_start == cur->b_end) {
                    /* Empty line inside a multi-line selection still shows a slim highlight. */
                    *(struct media_text_rect *)vec_push(&out->rects) = (struct media_text_rect){
                        cur->lx, cur->ly, fmax(4.0, laid->style.size * 0.35), cur->lh};
                }
            }
        }
    }

    vec_finish(&info);
}

bool media_text_layout_update(struct media *media, struct media_text_layout *layout,
                              const struct media_text_style *style, uint64_t prop_revision) {
    /* The width alone animates without a new prop revision. */
    if (layout->serial && layout->prop_revision == prop_revision &&
        layout->style.width == style->width) {
        return false;
    }
    bool changed = !layout->serial || !same_style(&layout->style, style);
    if (changed) {
        struct media_laid_out *laid = lay_out(media, style);
        hold_laid_out(laid);
        if (layout->laid_out) release_laid_out(layout->laid_out);
        layout->laid_out = laid;
        free_style(&layout->style);
        copy_style(&layout->style, style);
        layout->metrics = laid->metrics;
        layout->serial = ++media->text_serial;
    }
    layout->prop_revision = prop_revision;
    return changed;
}

void media_text_layout_finish(struct media_text_layout *layout) {
    if (layout->laid_out) release_laid_out(layout->laid_out);
    free_style(&layout->style);
    *layout = (struct media_text_layout){0};
}

void media_text_layout_size(const struct media_text_layout *layout, double *width, double *height) {
    struct media_text_style normal = normalized(&layout->style);
    *width = normal.width > 0 ? normal.width : layout->metrics.width;
    *height = layout->metrics.height;
}

static int pixel_count(double pixels) {
    /* Cairo refuses far smaller rasters; the bound keeps the conversion defined. */
    return pixels >= 1 ? (int)MIN(pixels, 1 << 20) : 1;
}

struct media_text_box media_text_raster_box(const struct media_text_metrics *metrics,
                                            double scale) {
    /* Whole device pixels from the layout's origin, so a raster drawn at its scale with
     * the origin on a pixel corner puts each texel on one pixel. At least one pixel of
     * padding keeps antialiased edges off the texture border. */
    double left = floor(metrics->left * scale) - 1, top = floor(metrics->top * scale) - 1;
    double right = ceil(metrics->right * scale) + 1, bottom = ceil(metrics->bottom * scale) + 1;
    return (struct media_text_box){
        .left = left / scale,
        .top = top / scale,
        .width = (right - left) / scale,
        .height = (bottom - top) / scale,
        .pixel_width = pixel_count(right - left),
        .pixel_height = pixel_count(bottom - top),
    };
}

/* Draw BLOCK's lines from the document origin, SPACING Pango units further apart each,
 * as pango_cairo_show_layout draws a layout given that spacing. */
static void show_spaced(cairo_t *cairo, const struct text_block *block, int spacing) {
    PangoLayoutIter *iter = pango_layout_get_iter(block->layout);
    int index = block->line;
    do {
        PangoRectangle logical;
        pango_layout_iter_get_line_extents(iter, NULL, &logical);
        int64_t baseline =
            block->y + pango_layout_iter_get_baseline(iter) + (int64_t)index++ * spacing;
        /* Moved by translating: a current point would round the line's origin to cairo's
         * fixed point, which can move its glyphs a quarter pixel. */
        cairo_save(cairo);
        cairo_translate(cairo, logical.x / (double)PANGO_SCALE, baseline / (double)PANGO_SCALE);
        pango_cairo_show_layout_line(cairo, pango_layout_iter_get_line_readonly(iter));
        cairo_restore(cairo);
    } while (pango_layout_iter_next_line(iter));
    pango_layout_iter_free(iter);
}

/* A plain monochrome raster stores coverage multiplied by its ink alpha. Once
 * mixed with color glyphs or span colors that coverage cannot be recovered. */
static bool has_color_glyph(PangoLayout *layout) {
    for (GSList *line = pango_layout_get_lines_readonly(layout); line; line = line->next) {
        for (GSList *run = ((PangoLayoutLine *)line->data)->runs; run; run = run->next) {
            PangoGlyphString *glyphs = ((PangoLayoutRun *)run->data)->glyphs;
            for (int i = 0; i < glyphs->num_glyphs; i++)
                if (glyphs->glyphs[i].attr.is_color) return true;
        }
    }
    return false;
}

static void adjust_contrast(cairo_surface_t *surface, struct media_color ink, float contrast) {
    int solid = (int)nearbyint(clamp(ink.a, 0, 1) * 255);
    if (solid < 2) return;
    ink.r = clamp(ink.r, 0, 1);
    ink.g = clamp(ink.g, 0, 1);
    ink.b = clamp(ink.b, 0, 1);
    uint32_t lut[256];
    for (int i = 1; i < solid; i++) {
        uint32_t a = (uint32_t)nearbyint(solid * pow((double)i / solid, 1 / contrast));
        uint32_t r = (uint32_t)nearbyint(a * ink.r), g = (uint32_t)nearbyint(a * ink.g);
        lut[i] = (a << 24) | (r << 16) | (g << 8) | (uint32_t)nearbyint(a * ink.b);
    }
    uint8_t *data = cairo_image_surface_get_data(surface);
    int stride = cairo_image_surface_get_stride(surface);
    int width = cairo_image_surface_get_width(surface),
        height = cairo_image_surface_get_height(surface);
    for (int y = 0; y < height; y++) {
        uint32_t *row = (uint32_t *)(data + (size_t)y * stride);
        for (int x = 0; x < width; x++) {
            int a = row[x] >> 24;
            if (a > 0 && a < solid) row[x] = lut[a];
        }
    }
    cairo_surface_mark_dirty(surface);
}

/* Rasterize STYLE in CONTEXT, or LAID, the owner thread's layout of it, when given. */
static bool render_text(PangoContext *context, const struct media_laid_out *laid,
                        const struct media_text_style *style,
                        const struct media_text_metrics *metrics, struct media_color color,
                        struct media_text_device device, struct media_text_raster *raster,
                        char **error) {
    double scale = device.scale;
    *raster = (struct media_text_raster){0};
    char message[96];
    if (!(scale > 0) || !isfinite(scale)) {
        snprintf(message, sizeof message, "Text cannot be rasterized at scale %g.", scale);
        *error = xstrdup(message);
        return false;
    }
    struct media_text_box box = media_text_raster_box(metrics, scale);
    cairo_surface_t *surface =
        cairo_image_surface_create(CAIRO_FORMAT_ARGB32, box.pixel_width, box.pixel_height);
    if (cairo_surface_status(surface) != CAIRO_STATUS_SUCCESS) {
        cairo_surface_destroy(surface);
        snprintf(message, sizeof message, "Cairo could not allocate a %dx%d text raster.",
                 box.pixel_width, box.pixel_height);
        *error = xstrdup(message);
        return false;
    }
    cairo_t *cairo = cairo_create(surface);
    /* The box's corner lies whole pixels from the origin; taken in pixels, it stays exact. */
    cairo_translate(cairo, -rint(box.left * scale), -rint(box.top * scale));
    cairo_scale(cairo, scale, scale);
    cairo_set_source_rgba(cairo, color.r, color.g, color.b, color.a);
    /* Pango lays out at the logical size and Cairo scales the outlines. Told the
     * scale, Pango would look the font up again for each one, which takes
     * milliseconds. */
    bool adjust = !style->markup && device.contrast > 0 && device.contrast != 1;
    if (laid) {
        for (int b = 0; b < laid->count; b++) {
            show_spaced(cairo, &laid->blocks[b], laid->spacing);
            if (adjust && has_color_glyph(laid->blocks[b].layout)) adjust = false;
        }
    } else {
        struct media_text_style normal = normalized(style);
        PangoLayout *layout = pango_layout_new(context);
        configure_layout(layout, &normal, metrics->spacing);
        pango_cairo_show_layout(cairo, layout);
        if (adjust && has_color_glyph(layout)) adjust = false;
        g_object_unref(layout);
    }
    cairo_destroy(cairo);
    cairo_surface_flush(surface);
    if (adjust) adjust_contrast(surface, color, device.contrast);
    *raster = (struct media_text_raster){
        .pixels =
            {
                .data = cairo_image_surface_get_data(surface),
                .width = box.pixel_width,
                .height = box.pixel_height,
                .stride = cairo_image_surface_get_stride(surface),
                .format = MEDIA_PIXELS_BGRA,
                .owner = surface,
                .release = release_surface,
            },
        .scale = scale,
        .box = box,
    };
    return true;
}

bool media_text_rasterize(struct media *media, const struct media_text_style *style,
                          const struct media_text_metrics *metrics, struct media_color color,
                          struct media_text_device device, struct media_text_raster *raster) {
    char *error = NULL;
    PangoContext *context = text_context(media->contexts, device.hinted);
    struct media_laid_out *laid = device.hinted ? lay_out(media, style) : NULL;
    bool done = render_text(context, laid, style, metrics, color, device, raster, &error);
    free(error);
    return done;
}

/* Glyphs. */

/* MEDIA's number for FONT, held from now on. */
static uint32_t glyph_font_number(struct media *media, PangoFont *font) {
    uint32_t number =
        (uint32_t)(uintptr_t)idmap_get(&media->glyph_font_numbers, (int64_t)(uintptr_t)font);
    if (number) return number;
    struct glyph_font *entry = vec_push(&media->glyph_fonts);
    entry->font = g_object_ref(font);
    entry->scaled = pango_cairo_font_get_scaled_font(PANGO_CAIRO_FONT(font));
    number = (uint32_t)media->glyph_fonts.length;
    idmap_put(&media->glyph_font_numbers, (int64_t)(uintptr_t)font, (void *)(uintptr_t)number);
    return number;
}

/* BLOCK's glyphs, in the order Pango's renderer draws them; false when only Pango can. */
static bool find_glyphs(struct media *media, const struct text_block *block, int spacing,
                        struct vec *out) {
    PangoLayoutIter *iter = pango_layout_get_iter(block->layout);
    PangoLayoutLine *line = NULL;
    int line_index = block->line - 1;
    bool ok = true;
    do {
        /* Lines count before runs: an empty line has none, but its spacing. */
        PangoLayoutLine *current = pango_layout_iter_get_line_readonly(iter);
        if (current != line) {
            line = current;
            line_index++;
        }
        PangoLayoutRun *run = pango_layout_iter_get_run_readonly(iter);
        if (!run) continue;
        PangoRectangle logical;
        pango_layout_iter_get_run_extents(iter, NULL, &logical);
        /* Lines lie SPACING further apart each, as show_spaced draws them. */
        int64_t offset = block->y + (int64_t)line_index * spacing;
        int64_t baseline = pango_layout_iter_get_baseline(iter) + offset;
        if (run->y_offset || run->start_x_offset || run->end_x_offset ||
            !run->item->analysis.font) {
            ok = false;
            break;
        }
        bool has_fg = false, has_alpha = false;
        float fg[4] = {0, 0, 0, 1};
        bool has_bg = false, has_bg_alpha = false;
        float bg[4] = {0, 0, 0, 1};
        PangoUnderline underline = PANGO_UNDERLINE_NONE;
        bool has_ucolor = false;
        float ucolor[4] = {0, 0, 0, 1};
        bool strikethrough = false;
        bool has_scolor = false;
        float scolor[4] = {0, 0, 0, 1};
        int rise = 0;
        for (GSList *a = run->item->analysis.extra_attrs; a; a = a->next) {
            const PangoAttribute *attr = a->data;
            switch (attr->klass->type) {
            case PANGO_ATTR_FOREGROUND: {
                const PangoColor *c = &((const PangoAttrColor *)attr)->color;
                fg[0] = (float)(c->red / 65535.0);
                fg[1] = (float)(c->green / 65535.0);
                fg[2] = (float)(c->blue / 65535.0);
                has_fg = true;
                break;
            }
            case PANGO_ATTR_FOREGROUND_ALPHA:
                fg[3] = (float)(((const PangoAttrInt *)attr)->value / 65535.0);
                has_alpha = true;
                break;
            case PANGO_ATTR_BACKGROUND: {
                const PangoColor *c = &((const PangoAttrColor *)attr)->color;
                bg[0] = (float)(c->red / 65535.0);
                bg[1] = (float)(c->green / 65535.0);
                bg[2] = (float)(c->blue / 65535.0);
                has_bg = true;
                break;
            }
            case PANGO_ATTR_BACKGROUND_ALPHA:
                bg[3] = (float)(((const PangoAttrInt *)attr)->value / 65535.0);
                has_bg_alpha = true;
                break;
            case PANGO_ATTR_RISE:
                rise = ((const PangoAttrInt *)attr)->value;
                break;
            case PANGO_ATTR_UNDERLINE: {
                PangoUnderline u = (PangoUnderline)((const PangoAttrInt *)attr)->value;
                if (u == PANGO_UNDERLINE_NONE || u == PANGO_UNDERLINE_SINGLE ||
                    u == PANGO_UNDERLINE_DOUBLE || u == PANGO_UNDERLINE_LOW ||
                    u == PANGO_UNDERLINE_SINGLE_LINE || u == PANGO_UNDERLINE_DOUBLE_LINE) {
                    underline = u;
                } else {
                    ok = false;
                }
                break;
            }
            case PANGO_ATTR_UNDERLINE_COLOR: {
                const PangoColor *c = &((const PangoAttrColor *)attr)->color;
                ucolor[0] = (float)(c->red / 65535.0);
                ucolor[1] = (float)(c->green / 65535.0);
                ucolor[2] = (float)(c->blue / 65535.0);
                has_ucolor = true;
                break;
            }
            case PANGO_ATTR_STRIKETHROUGH:
                strikethrough = ((const PangoAttrInt *)attr)->value != 0;
                break;
            case PANGO_ATTR_STRIKETHROUGH_COLOR: {
                const PangoColor *c = &((const PangoAttrColor *)attr)->color;
                scolor[0] = (float)(c->red / 65535.0);
                scolor[1] = (float)(c->green / 65535.0);
                scolor[2] = (float)(c->blue / 65535.0);
                has_scolor = true;
                break;
            }
            case PANGO_ATTR_SHAPE:
            case PANGO_ATTR_OVERLINE:
                ok = false;
                break;
            default:
                break;
            }
            if (!ok) break;
        }
        if (!ok) break;
        /* Alpha-only spans without an explicit foreground inherit the node's RGB; encode
         * negative RGB sentinel. */
        if (has_alpha && !has_fg) {
            fg[0] = fg[1] = fg[2] = -1.0f;
            has_fg = true;
        }
        if (has_bg && !has_bg_alpha) bg[3] = 1.0f;
        /* Emit background fill quad before this run's glyphs so glyphs composite cleanly on top. */
        if (has_bg && logical.width > 0 && logical.height > 0 && bg[3] > 0.0f) {
            struct media_glyph *quad = vec_push(out);
            *quad = (struct media_glyph){
                .x = logical.x / (double)PANGO_SCALE,
                .y = (logical.y + offset) / (double)PANGO_SCALE,
                .width = logical.width / (double)PANGO_SCALE,
                .height = logical.height / (double)PANGO_SCALE,
                .solid = true,
                .has_color = true,
                .color = {bg[0], bg[1], bg[2], bg[3]},
            };
        }
        int64_t run_baseline = baseline - rise;
        uint32_t font = glyph_font_number(media, run->item->analysis.font);
        int x = logical.x;
        for (int i = 0; i < run->glyphs->num_glyphs; i++) {
            const PangoGlyphInfo *info = &run->glyphs->glyphs[i];
            if (info->glyph & PANGO_GLYPH_UNKNOWN_FLAG) {
                ok = false;
                break;
            }
            if (info->glyph != PANGO_GLYPH_EMPTY) {
                struct media_glyph *glyph = vec_push(out);
                *glyph = (struct media_glyph){
                    .font = font,
                    .glyph = info->glyph,
                    .color_glyph = info->attr.is_color,
                    .x = (x + info->geometry.x_offset) / (double)PANGO_SCALE,
                    .y = (run_baseline + info->geometry.y_offset) / (double)PANGO_SCALE,
                    .has_color = has_fg,
                    .color = {fg[0], fg[1], fg[2], fg[3]},
                };
            }
            x += info->geometry.width;
        }
        /* Emit GPU-native underline & strikethrough quads after this run's glyphs. */
        if ((underline != PANGO_UNDERLINE_NONE || strikethrough) && logical.width > 0) {
            PangoFontMetrics *fm =
                pango_font_get_metrics(run->item->analysis.font, run->item->analysis.language);
            double run_x = logical.x / (double)PANGO_SCALE;
            double run_w = logical.width / (double)PANGO_SCALE;
            double base_y = run_baseline / (double)PANGO_SCALE;
            if (underline != PANGO_UNDERLINE_NONE) {
                double u_pos = pango_font_metrics_get_underline_position(fm) / (double)PANGO_SCALE;
                double u_thick =
                    fmax(1.0, pango_font_metrics_get_underline_thickness(fm) / (double)PANGO_SCALE);
                double u_y = underline == PANGO_UNDERLINE_LOW
                                 ? (logical.y + logical.height + offset) / (double)PANGO_SCALE
                                 : base_y - u_pos;
                bool use_col = has_ucolor || has_fg;
                float col[4] = {
                    has_ucolor ? ucolor[0] : fg[0],
                    has_ucolor ? ucolor[1] : fg[1],
                    has_ucolor ? ucolor[2] : fg[2],
                    has_fg ? fg[3] : 1.0f,
                };
                struct media_glyph *u1 = vec_push(out);
                *u1 = (struct media_glyph){
                    .x = run_x,
                    .y = u_y,
                    .width = run_w,
                    .height = u_thick,
                    .solid = true,
                    .has_color = use_col,
                    .color = {col[0], col[1], col[2], col[3]},
                };
                if (underline == PANGO_UNDERLINE_DOUBLE ||
                    underline == PANGO_UNDERLINE_DOUBLE_LINE) {
                    struct media_glyph *u2 = vec_push(out);
                    *u2 = (struct media_glyph){
                        .x = run_x,
                        .y = u_y + u_thick * 2.0,
                        .width = run_w,
                        .height = u_thick,
                        .solid = true,
                        .has_color = use_col,
                        .color = {col[0], col[1], col[2], col[3]},
                    };
                }
            }
            if (strikethrough) {
                double s_pos =
                    pango_font_metrics_get_strikethrough_position(fm) / (double)PANGO_SCALE;
                double s_thick = fmax(
                    1.0, pango_font_metrics_get_strikethrough_thickness(fm) / (double)PANGO_SCALE);
                bool use_col = has_scolor || has_fg;
                float col[4] = {
                    has_scolor ? scolor[0] : fg[0],
                    has_scolor ? scolor[1] : fg[1],
                    has_scolor ? scolor[2] : fg[2],
                    has_fg ? fg[3] : 1.0f,
                };
                struct media_glyph *st = vec_push(out);
                *st = (struct media_glyph){
                    .x = run_x,
                    .y = base_y - s_pos,
                    .width = run_w,
                    .height = s_thick,
                    .solid = true,
                    .has_color = use_col,
                    .color = {col[0], col[1], col[2], col[3]},
                };
            }
            pango_font_metrics_unref(fm);
        }
    } while (ok && pango_layout_iter_next_run(iter));
    pango_layout_iter_free(iter);
    return ok;
}

const struct media_glyph *media_text_glyphs(struct media *media,
                                            const struct media_text_layout *layout, size_t *count) {
    struct media_laid_out *laid = layout->laid_out;
    *count = 0;
    if (!laid) return NULL;
    if (laid->glyphs_generation != media->glyph_generation) {
        /* Found in an earlier generation, they name its fonts: find them again. */
        laid->glyphs_generation = media->glyph_generation;
        if (!laid->glyphs) {
            laid->glyphs = xcalloc(1, sizeof *laid->glyphs);
            vec_init(laid->glyphs, sizeof(struct media_glyph));
        }
        vec_clear(laid->glyphs);
        for (int b = 0; b < laid->count; b++) {
            if (find_glyphs(media, &laid->blocks[b], laid->spacing, laid->glyphs)) continue;
            free_glyphs(laid);
            break;
        }
    }
    if (!laid->glyphs) return NULL;
    /* Text without glyphs is not NULL: there is nothing for Pango to draw either. */
    static const struct media_glyph none;
    *count = laid->glyphs->length;
    return *count ? laid->glyphs->data : &none;
}

/* FONT at SCALE device pixels per logical pixel: its face and options through a CTM of
 * SCALE. Cairo keeps the scaled fonts last let go, so making one again finds it. */
static cairo_scaled_font_t *device_font(struct media *media, uint32_t font,
                                        struct media_text_device device) {
    cairo_scaled_font_t *base =
        ((struct glyph_font *)vec_at(&media->glyph_fonts, font - 1))->scaled;
    cairo_matrix_t font_matrix, ctm;
    cairo_scaled_font_get_font_matrix(base, &font_matrix);
    cairo_matrix_init_scale(&ctm, device.scale, device.scale);
    cairo_font_options_t *options = cairo_font_options_create();
    cairo_scaled_font_get_font_options(base, options);
    cairo_font_options_set_hint_style(options, device.hinted ? CAIRO_HINT_STYLE_SLIGHT
                                                             : CAIRO_HINT_STYLE_NONE);
    if (device.lcd) {
        /* One canonical RGB mask. The output decides whether to reverse the channels. */
        cairo_font_options_set_antialias(options, CAIRO_ANTIALIAS_SUBPIXEL);
        cairo_font_options_set_subpixel_order(options, CAIRO_SUBPIXEL_ORDER_RGB);
    }
    cairo_scaled_font_t *scaled = cairo_scaled_font_create(cairo_scaled_font_get_font_face(base),
                                                           &font_matrix, &ctm, options);
    cairo_font_options_destroy(options);
    return scaled;
}

bool media_glyphs_start_over(struct media *media) {
    if (media->glyph_fonts.length <= GLYPH_FONTS_MAX) return false;
    VEC_FOR(&media->glyph_fonts, struct glyph_font, entry) g_object_unref(entry->font);
    vec_clear(&media->glyph_fonts);
    idmap_clear(&media->glyph_font_numbers);
    media->glyph_generation++;
    return true;
}

bool media_glyph_rasterize(struct media *media, uint32_t font, uint32_t glyph,
                           struct media_text_device device, int phase_x, int phase_y,
                           struct media_glyph_mask *mask) {
    double scale = device.scale;
    *mask = (struct media_glyph_mask){0};
    if (!font || font > media->glyph_fonts.length || !(scale > 0) || !isfinite(scale) ||
        phase_x < 0 || phase_x > 3 || phase_y < 0 || phase_y > 3)
        return false;
    cairo_scaled_font_t *scaled = device_font(media, font, device);
    /* A font in error gives zero extents. */
    cairo_text_extents_t extents;
    cairo_glyph_t at_origin = {glyph, 0, 0};
    cairo_scaled_font_glyph_extents(scaled, &at_origin, 1, &extents);
    bool usable = cairo_scaled_font_status(scaled) == CAIRO_STATUS_SUCCESS;
    bool inked = usable && extents.width > 0 && extents.height > 0;
    /* Room for the ink at any phase, and a margin for antialiasing and hinting: checked
     * before it becomes a surface's size. */
    double left_room = ceil(fmax(0, -extents.x_bearing) * scale) + 4;
    double top_room = ceil(fmax(0, -extents.y_bearing) * scale) + 4;
    double full_width = left_room + ceil(fmax(0, extents.x_bearing + extents.width) * scale) + 5;
    double full_height = top_room + ceil(fmax(0, extents.y_bearing + extents.height) * scale) + 5;
    if (!inked || !(full_width <= 4096 && full_height <= 4096)) {
        cairo_scaled_font_destroy(scaled);
        /* A glyph without ink comes out 0x0. */
        return usable && !inked;
    }
    int origin_x = (int)left_room, origin_y = (int)top_room;
    int width = (int)full_width, height = (int)full_height;
    /* White on an opaque black target exposes actual per-channel coverage. Cairo
     * would suppress subpixel antialiasing on a transparent surface. */
    cairo_format_t format = device.lcd ? CAIRO_FORMAT_RGB24 : CAIRO_FORMAT_ARGB32;
    cairo_surface_t *surface = cairo_image_surface_create(format, width, height);
    if (cairo_surface_status(surface) != CAIRO_STATUS_SUCCESS) {
        cairo_surface_destroy(surface);
        cairo_scaled_font_destroy(scaled);
        return false;
    }
    cairo_t *cairo = cairo_create(surface);
    /* Through the same CTM as the text's raster. */
    cairo_scale(cairo, scale, scale);
    cairo_set_scaled_font(cairo, scaled);
    cairo_scaled_font_destroy(scaled);
    cairo_set_source_rgba(cairo, 1, 1, 1, 1);
    cairo_glyph_t placed = {glyph, (origin_x + phase_x / 4.0) / scale,
                            (origin_y + phase_y / 4.0) / scale};
    cairo_show_glyphs(cairo, &placed, 1);
    cairo_destroy(cairo);
    cairo_surface_flush(surface);
    const uint8_t *data = cairo_image_surface_get_data(surface);
    int stride = cairo_image_surface_get_stride(surface);
    /* The ink's bounds. */
    int left = width, top = height, right = -1, bottom = -1;
    uint32_t ink = device.lcd ? 0x00ffffffu : UINT32_MAX;
    for (int y = 0; y < height; y++) {
        const uint32_t *row = (const uint32_t *)(data + (size_t)y * stride);
        for (int x = 0; x < width; x++) {
            if (!(row[x] & ink)) continue;
            left = MIN(left, x);
            right = MAX(right, x);
            top = MIN(top, y);
            bottom = MAX(bottom, y);
        }
    }
    if (right < 0) {
        cairo_surface_destroy(surface);
        return true;
    }
    int ink_width = right - left + 1, ink_height = bottom - top + 1;
    uint8_t *pixels = malloc((size_t)ink_width * ink_height * 4);
    if (!pixels) {
        cairo_surface_destroy(surface);
        return false;
    }
    bool colored = false;
    for (int y = 0; y < ink_height; y++) {
        const uint8_t *row = data + (size_t)(top + y) * stride + (size_t)left * 4;
        uint8_t *out = pixels + (size_t)y * ink_width * 4;
        for (int x = 0; x < ink_width; x++, row += 4, out += 4) {
            /* Cairo's ARGB32 is B, G, R, A in memory; white ink has every channel at alpha. */
            out[0] = row[2];
            out[1] = row[1];
            out[2] = row[0];
            if (device.lcd) {
                out[3] = (uint8_t)((row[0] + row[1] + row[2] + 1) / 3);
            } else {
                out[3] = row[3];
                colored = colored || row[0] != row[3] || row[1] != row[3] || row[2] != row[3];
            }
        }
    }
    cairo_surface_destroy(surface);
    *mask = (struct media_glyph_mask){
        .pixels = pixels,
        .width = ink_width,
        .height = ink_height,
        .left = left - origin_x,
        .top = top - origin_y,
        .colored = colored,
    };
    return true;
}

/* Images. */

/* NUMERATOR / DENOMINATOR rounded half to even, so a downscaled image's sides never
 * depend on floating-point error. */
static int64_t round_ratio(int64_t numerator, int64_t denominator) {
    int64_t quotient = numerator / denominator, remainder = numerator % denominator;
    if (2 * remainder > denominator || (2 * remainder == denominator && (quotient & 1))) {
        quotient++;
    }
    return quotient;
}

static void premultiply(uint8_t *pixels, int width, int height, int stride) {
    for (int y = 0; y < height; y++) {
        uint8_t *pixel = pixels + (size_t)y * stride;
        for (int x = 0; x < width; x++, pixel += 4) {
            unsigned alpha = pixel[3];
            if (alpha == 255) continue;
            for (int channel = 0; channel < 3; channel++) {
                pixel[channel] = (uint8_t)((pixel[channel] * alpha + 127) / 255);
            }
        }
    }
}

int media_vector_size(double need) {
    double steps = ceil(2 * log2(fmax(need * 1.25, 16)));
    return (int)MIN(ceil(exp2(steps / 2)), MEDIA_MAX_RASTER_PIXELS);
}

bool media_decode_image(const char *path, struct media_pixels *pixels, int *width, int *height,
                        char **error) {
    return media_decode_image_at(path, 0, 0, pixels, width, height, NULL, error);
}

bool media_decode_image_at(const char *path, int size, int floor, struct media_pixels *pixels,
                           int *width, int *height, bool *scalable, char **error) {
    if (scalable) *scalable = false;
    *pixels = (struct media_pixels){0};
    *width = *height = 0;
    *error = NULL;
    int natural_width = 0, natural_height = 0;
    GdkPixbufFormat *format = gdk_pixbuf_get_file_info(path, &natural_width, &natural_height);
    if (!format) {
        *error = xstrdup("not a supported image");
        return false;
    }
    natural_width = MAX(natural_width, 0);
    natural_height = MAX(natural_height, 0);
    int64_t natural = MAX(1, MAX(natural_width, natural_height));
    /* Vector images get four times their natural size, at least 256 pixels:
     * sharp when shown larger or zoomed, small for icons. */
    /* A raster image asked for smaller than it is comes scaled down here, on the worker, so
     * the copy into a texture and the texture are no larger than it is drawn; never larger. */
    int64_t limit = size > 0 ? MIN(MAX(size, floor), natural) : natural;
    if (gdk_pixbuf_format_is_scalable(format)) {
        limit = size > 0 ? size : MAX(natural, MIN(1024, MAX(256, 4 * natural)));
        if (scalable) *scalable = true;
    }
    limit = MIN(limit, MEDIA_MAX_RASTER_PIXELS);
    GError *failure = NULL;
    GdkPixbuf *decoded = gdk_pixbuf_new_from_file_at_scale(
        path, (int)MAX(1, round_ratio(limit * natural_width, natural)),
        (int)MAX(1, round_ratio(limit * natural_height, natural)), TRUE, &failure);
    if (!decoded) {
        *error = xstrdup(failure ? failure->message : "decoding failed");
        if (failure) g_error_free(failure);
        return false;
    }
    GdkPixbuf *oriented = gdk_pixbuf_apply_embedded_orientation(decoded);
    /* A quarter turn turns the natural size too. */
    bool turned = oriented && gdk_pixbuf_get_width(oriented) != gdk_pixbuf_get_width(decoded);
    g_object_unref(decoded);
    /* A private RGBA copy, so premultiplying cannot touch shared pixels. */
    GdkPixbuf *rgba = oriented ? gdk_pixbuf_add_alpha(oriented, FALSE, 0, 0, 0) : NULL;
    if (oriented) g_object_unref(oriented);
    if (!rgba) {
        *error = xstrdup("not enough memory for the decoded pixels");
        return false;
    }
    *pixels = (struct media_pixels){
        .data = gdk_pixbuf_get_pixels(rgba),
        .width = gdk_pixbuf_get_width(rgba),
        .height = gdk_pixbuf_get_height(rgba),
        .stride = gdk_pixbuf_get_rowstride(rgba),
        .format = MEDIA_PIXELS_RGBA,
        .owner = rgba,
        .release = release_pixbuf,
    };
    premultiply(pixels->data, pixels->width, pixels->height, pixels->stride);
    *width = turned ? natural_height : natural_width;
    *height = turned ? natural_width : natural_height;
    return true;
}

/* The worker. */

static void free_job(struct media_job *job) {
    free_style(&job->style);
    free(job->path);
    free(job->error);
    media_pixels_finish(&job->raster.pixels);
    media_pixels_finish(&job->pixels);
    free(job);
}

static void run_job(struct media_job *job, PangoContext **contexts) {
    if (job->kind == JOB_TEXT) {
        PangoContext *context = text_context(contexts, job->device.hinted);
        render_text(context, NULL, &job->style, &job->metrics, job->color, job->device,
                    &job->raster, &job->error);
    } else {
        media_decode_image_at(job->path, job->size, job->floor, &job->pixels, &job->width,
                              &job->height, &job->scalable, &job->error);
    }
}

static void *worker_main(void *argument) {
    struct media *media = argument;
    /* The worker's own context, on its own font map: Pango objects are not
     * shared across threads. */
    PangoContext *contexts[2] = {0};
    pthread_mutex_lock(&media->lock);
    for (;;) {
        while (!media->stopping && !media->queue.head) {
            pthread_cond_wait(&media->wake, &media->lock);
        }
        if (media->stopping) break;
        struct media_job *job = list_pop(&media->queue);
        job->place = JOB_RUNNING;
        pthread_mutex_unlock(&media->lock);
        run_job(job, contexts);
        pthread_mutex_lock(&media->lock);
        if (job->cancelled || media->stopping) {
            /* Unlocked: releasing a large image takes a while. */
            pthread_mutex_unlock(&media->lock);
            free_job(job);
            pthread_mutex_lock(&media->lock);
            continue;
        }
        job->place = JOB_FINISHED;
        /* One wakeup per batch: the owner drains the whole list once woken. */
        bool wake = !media->finished.head;
        list_push(&media->finished, job);
        if (wake) {
            uint64_t one = 1;
            ssize_t written = write(media->fd, &one, sizeof one);
            (void)written;
        }
    }
    pthread_mutex_unlock(&media->lock);
    for (size_t i = 0; i < ARRAY_LENGTH(contexts); i++) g_clear_object(&contexts[i]);
    return NULL;
}

static void start_worker(struct media *media) {
    /* Signals stay with the threads that handle them. */
    sigset_t all, previous;
    sigfillset(&all);
    pthread_sigmask(SIG_SETMASK, &all, &previous);
    int error = pthread_create(&media->thread, NULL, worker_main, media);
    pthread_sigmask(SIG_SETMASK, &previous, NULL);
    if (error) {
        fprintf(stderr, "proscenium: cannot start the media worker: %s\n", strerror(error));
        abort();
    }
    pthread_setname_np(media->thread, "media");
    media->started = true;
}

static void queue_job(struct media *media, struct media_job *job) {
    if (!media->started) start_worker(media);
    pthread_mutex_lock(&media->lock);
    job->place = JOB_QUEUED;
    list_push(&media->queue, job);
    pthread_cond_signal(&media->wake);
    pthread_mutex_unlock(&media->lock);
}

void media_job_cancel(struct media *media, struct media_job *job) {
    pthread_mutex_lock(&media->lock);
    switch (job->place) {
    case JOB_QUEUED: list_unlink(&media->queue, job); break;
    case JOB_FINISHED: list_unlink(&media->finished, job); break;
    case JOB_RUNNING:
        job->cancelled = true;
        job = NULL;
        break;
    case JOB_DELIVERING: job = NULL; break;
    }
    pthread_mutex_unlock(&media->lock);
    if (job) free_job(job);
}

struct media_job *media_queue_text(struct media *media, const struct media_text_style *style,
                                   const struct media_text_metrics *metrics,
                                   struct media_color color, struct media_text_device device,
                                   void (*done)(void *data, struct media_text_raster raster,
                                                const char *error),
                                   void *data) {
    struct media_job *job = xcalloc(1, sizeof *job);
    job->kind = JOB_TEXT;
    copy_style(&job->style, style);
    job->metrics = *metrics;
    job->color = color;
    job->device = device;
    job->text_done = done;
    job->data = data;
    queue_job(media, job);
    return job;
}

static void queue_decode(struct media *media, struct media_image *image) {
    struct media_job *job = xcalloc(1, sizeof *job);
    job->kind = JOB_IMAGE;
    job->path = xstrdup(image->path);
    job->size = image->size;
    job->floor = media->raster_floor;
    job->image = image;
    image->state = MEDIA_IMAGE_DECODING;
    image->job = job;
    queue_job(media, job);
}

static void finish_image(struct media *media, struct media_job *job) {
    struct media_image *image = job->image;
    image->job = NULL;
    bool first = image->width == 0;
    bool decoded = job->pixels.data != NULL;
    media_pixels_finish(&image->pixels);
    image->pixels = job->pixels;
    job->pixels = (struct media_pixels){0};
    free(image->error);
    image->error = job->error;
    job->error = NULL;
    image->state = decoded ? MEDIA_IMAGE_DECODED : MEDIA_IMAGE_FAILED;
    image->touched = now_seconds();
    if (decoded) {
        image->width = job->width;
        image->height = job->height;
        image->scalable = job->scalable;
        image->raster_size = MAX(image->pixels.width, image->pixels.height);
        image->generation++;
    }
    if (media->image_done) media->image_done(media->data, image, first && decoded);
}

void media_dispatch(struct media *media) {
    /* Reset the eventfd first: a job finishing during the drain wakes the loop again. */
    uint64_t count;
    while (read(media->fd, &count, sizeof count) < 0 && errno == EINTR) continue;
    for (;;) {
        pthread_mutex_lock(&media->lock);
        /* One at a time, so a callback may cancel jobs still waiting here. */
        struct media_job *job = list_pop(&media->finished);
        if (job) job->place = JOB_DELIVERING;
        pthread_mutex_unlock(&media->lock);
        if (!job) return;
        if (job->kind == JOB_TEXT) {
            struct media_text_raster raster = job->raster;
            job->raster = (struct media_text_raster){0};
            job->text_done(job->data, raster, raster.pixels.data ? NULL : job->error);
        } else {
            finish_image(media, job);
        }
        free_job(job);
    }
}

/* Shared images. */

static void file_stamp(const char *path, int64_t *seconds, int64_t *nanoseconds) {
    struct stat info;
    if (stat(path, &info) == 0) {
        *seconds = info.st_mtim.tv_sec;
        *nanoseconds = info.st_mtim.tv_nsec;
    } else {
        *seconds = INT64_MIN;
        *nanoseconds = 0;
    }
}

/* Release IMAGE's pixels; a DECODED or READY image becomes IDLE. */
static void drop_pixels(struct media_image *image) {
    media_pixels_finish(&image->pixels);
    if (image->state == MEDIA_IMAGE_DECODED || image->state == MEDIA_IMAGE_READY) {
        image->state = MEDIA_IMAGE_IDLE;
    }
}

static void unregister_image(struct media_image *image) {
    struct media *media = image->media;
    for (size_t i = 0; i < media->images.length; i++) {
        if (*(struct media_image **)vec_at(&media->images, i) == image) {
            vec_remove(&media->images, i);
            break;
        }
    }
    image->registered = false;
    if (image->job) media_job_cancel(media, image->job);
    image->job = NULL;
    drop_pixels(image);
}

struct media_image *media_image_acquire(struct media *media, const char *path) {
    return media_image_acquire_at(media, path, 0);
}

struct media_image *media_image_acquire_at(struct media *media, const char *path, double need) {
    int64_t seconds, nanoseconds;
    file_stamp(path, &seconds, &nanoseconds);
    VEC_FOR(&media->images, struct media_image *, slot) {
        struct media_image *existing = *slot;
        if (strcmp(existing->path, path) != 0) continue;
        if (existing->stamp_seconds == seconds && existing->stamp_nanoseconds == nanoseconds) {
            existing->refs++;
            media_image_want(existing, need);
            return existing;
        }
        /* Nodes still holding the old image resolve the new one when next asked. */
        unregister_image(existing);
        break;
    }
    struct media_image *image = xcalloc(1, sizeof *image);
    image->path = xstrdup(path);
    image->serial = ++media->image_serial;
    image->media = media;
    image->stamp_seconds = seconds;
    image->stamp_nanoseconds = nanoseconds;
    image->refs = 1;
    image->registered = true;
    /* A vector image is rasterized at the size, a raster image scaled down to it. */
    image->size = need > 0 ? media_vector_size(need) : 0;
    *(struct media_image **)vec_push(&media->images) = image;
    if (path[0] == '/') {
        queue_decode(media, image);
    } else {
        image->state = MEDIA_IMAGE_FAILED;
        image->error = xstrdup("src must be an absolute path");
    }
    return image;
}

void media_image_release(struct media_image *image) {
    if (--image->refs > 0) return;
    if (image->registered) unregister_image(image);
    media_pixels_finish(&image->pixels);
    free(image->path);
    free(image->error);
    free(image);
}

bool media_image_current(const struct media_image *image) {
    return image->registered;
}

bool media_image_live(struct media *media, uint64_t serial) {
    VEC_FOR(&media->images, struct media_image *, slot)
        if ((*slot)->serial == serial) return true;
    return false;
}

bool media_image_loaded(const struct media_image *image) {
    return image->width > 0;
}

bool media_image_show(struct media_image *image, bool has_texture) {
    if (image->state == MEDIA_IMAGE_READY && !has_texture) image->state = MEDIA_IMAGE_IDLE;
    if (image->state == MEDIA_IMAGE_IDLE && image->registered) queue_decode(image->media, image);
    bool shown = image->state == MEDIA_IMAGE_DECODED || image->state == MEDIA_IMAGE_READY ||
                 (image->state == MEDIA_IMAGE_DECODING && has_texture);
    if (shown) image->touched = now_seconds();
    return shown;
}

/* Pixels along the longest side IMAGE would be decoded at now: a raster image no larger
 * than it is, and whole when no size was asked for. */
static int wanted_size(const struct media_image *image) {
    if (image->scalable) return image->size;
    int natural = MIN(MAX(image->width, image->height), MEDIA_MAX_RASTER_PIXELS);
    return image->size > 0 ? MIN(MAX(image->size, image->media->raster_floor), natural) : natural;
}

void media_set_raster_floor(struct media *media, int pixels) {
    media->raster_floor = pixels;
}

/* Decode IMAGE again if it is wanted larger than it was last decoded. */
static void decode_larger(struct media_image *image) {
    if (image->registered && wanted_size(image) > image->raster_size &&
        image->state == MEDIA_IMAGE_READY)
        queue_decode(image->media, image);
}

void media_image_want(struct media_image *image, double need) {
    if (!(need > 0)) return;
    /* Bigger than drawn already: nothing to do, whatever steps the size would take. A raster
     * image decoded whole, or asked for whole (size 0), has nothing larger to give. */
    if (!image->scalable && image->width && image->size == 0) return;
    if (need <= MAX(image->size, image->raster_size)) return;
    image->size = media_vector_size(need);
    decode_larger(image);
}

void media_image_uploaded(struct media_image *image) {
    if (image->state != MEDIA_IMAGE_DECODED) return;
    media_pixels_finish(&image->pixels);
    image->state = MEDIA_IMAGE_READY;
    decode_larger(image);
}

void media_release_stale(struct media *media, double now) {
    size_t index = 0;
    int64_t key;
    void *value;
    while (idmap_next(&media->laid_out, &index, &key, &value)) {
        struct media_laid_out *laid = value;
        /* Removing keeps the walk valid: the map is walked by slot. */
        if (!laid->refs && now > laid->used + LAID_OUT_LIFETIME) detach_laid_out(media, laid);
    }
    VEC_FOR(&media->images, struct media_image *, slot) {
        struct media_image *image = *slot;
        if (image->state == MEDIA_IMAGE_DECODED && now > image->touched + MEDIA_IMAGE_LIFETIME)
            drop_pixels(image);
    }
}

/* Lifetime. */

struct media *media_create(void (*image_done)(void *data, struct media_image *image, bool first),
                           void *data) {
    int fd = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    if (fd < 0) return NULL;
    struct media *media = xcalloc(1, sizeof *media);
    media->image_done = image_done;
    media->data = data;
    media->fd = fd;
    vec_init(&media->images, sizeof(struct media_image *));
    idmap_init(&media->laid_out);
    idmap_init(&media->families);
    vec_init(&media->glyph_fonts, sizeof(struct glyph_font));
    idmap_init(&media->glyph_font_numbers);
    /* Laid-out text starts at generation 0: none has its glyphs found yet. */
    media->glyph_generation = 1;
    pthread_mutex_init(&media->lock, NULL);
    pthread_cond_init(&media->wake, NULL);
    return media;
}

void media_destroy(struct media *media) {
    if (media->started) {
        pthread_mutex_lock(&media->lock);
        media->stopping = true;
        pthread_cond_broadcast(&media->wake);
        pthread_mutex_unlock(&media->lock);
        pthread_join(media->thread, NULL);
    }
    struct media_job *job;
    while ((job = list_pop(&media->queue))) free_job(job);
    while ((job = list_pop(&media->finished))) free_job(job);
    VEC_FOR(&media->images, struct media_image *, slot) {
        struct media_image *image = *slot;
        image->registered = false;
        image->job = NULL;
        image->media = NULL;
        drop_pixels(image);
    }
    vec_finish(&media->images);
    /* Laid-out text a layout still holds goes at its last release. */
    size_t index = 0;
    int64_t key;
    void *value;
    while (idmap_next(&media->laid_out, &index, &key, &value)) {
        struct media_laid_out *laid = value;
        laid->detached = true;
        if (!laid->refs) free_laid_out(laid);
    }
    idmap_finish(&media->laid_out);
    idmap_finish(&media->families);
    VEC_FOR(&media->glyph_fonts, struct glyph_font, entry) g_object_unref(entry->font);
    vec_finish(&media->glyph_fonts);
    idmap_finish(&media->glyph_font_numbers);
    for (size_t i = 0; i < ARRAY_LENGTH(media->contexts); i++) g_clear_object(&media->contexts[i]);
    close(media->fd);
    pthread_mutex_destroy(&media->lock);
    pthread_cond_destroy(&media->wake);
    free(media);
}

int media_get_fd(struct media *media) {
    return media->fd;
}
