/* Text measuring and rasters, image decoding and the media worker. */
#include "ui/media.h"
#include "core/util.h"

#include <dirent.h>
#include <pango/pangocairo.h>
#include <glob.h>
#include <math.h>
#include <poll.h>
#include <stdio.h>
#include <unistd.h>

static int failures;

#define CHECK(condition, ...)                                                                      \
    do {                                                                                           \
        if (!(condition)) {                                                                        \
            failures++;                                                                            \
            fprintf(stderr, "%s:%d: failed: %s: ", __FILE__, __LINE__, #condition);                \
            fprintf(stderr, __VA_ARGS__);                                                          \
            fputc('\n', stderr);                                                                   \
        }                                                                                          \
    } while (0)

static const char *paragraph =
    "Proscenium lays text out with Pango at its logical size, so a layout measures the same "
    "at every zoom and only the raster scale changes when the camera moves.";

static struct media_text_style style_of(const char *text) {
    struct media_text_style style = MEDIA_TEXT_STYLE_DEFAULT;
    style.text = text;
    return style;
}

static struct media_text_device device_at(double scale) {
    return (struct media_text_device){.scale = scale, .contrast = 1, .hinted = true};
}

static bool near(double a, double b, double tolerance) {
    return fabs(a - b) <= tolerance;
}

/*
 * Shared layouts. Text laid out once serves every width that breaks its lines alike, and a
 * line height is measured from the unspaced layout: both must give what laying the text
 * out afresh gives.
 */

/* STYLE laid out by Pango with its line height's SPACING set, as media.c lays text out:
 * the ground truth for its spaced metrics and glyphs. */
static PangoLayout *pango_spaced_layout(const struct media_text_style *style, double *spacing) {
    PangoFontMap *font_map = pango_cairo_font_map_new();
    cairo_font_options_t *options = cairo_font_options_create();
    cairo_font_options_set_hint_metrics(options, CAIRO_HINT_METRICS_OFF);
    cairo_font_options_set_hint_style(options, CAIRO_HINT_STYLE_SLIGHT);
    cairo_font_options_set_antialias(options, CAIRO_ANTIALIAS_GRAY);
    PangoContext *context = pango_font_map_create_context(font_map);
    pango_cairo_context_set_font_options(context, options);
    pango_context_set_round_glyph_positions(context, FALSE);
    PangoLayout *layout = pango_layout_new(context);
    pango_layout_set_text(layout, style->text, -1);
    PangoFontDescription *description = pango_font_description_new();
    pango_font_description_set_family(description, style->font ? style->font : "sans-serif");
    pango_font_description_set_absolute_size(description, style->size * PANGO_SCALE);
    pango_font_description_set_weight(description, (PangoWeight)style->weight);
    pango_layout_set_font_description(layout, description);
    pango_layout_set_width(layout, style->width > 0 ? (int)nearbyint(style->width * PANGO_SCALE) : -1);
    pango_layout_set_wrap(layout, PANGO_WRAP_WORD_CHAR);
    pango_layout_set_alignment(layout, style->align == MEDIA_ALIGN_CENTER ? PANGO_ALIGN_CENTER
                                       : style->align == MEDIA_ALIGN_END  ? PANGO_ALIGN_RIGHT
                                                                          : PANGO_ALIGN_LEFT);
    PangoRectangle logical;
    pango_layout_get_extents(layout, NULL, &logical);
    int lines = MAX(1, pango_layout_get_line_count(layout));
    *spacing = style->line_height * style->size - logical.height / (double)PANGO_SCALE / lines;
    pango_layout_set_spacing(layout, (int)nearbyint(*spacing * PANGO_SCALE));
    pango_font_description_free(description);
    g_object_unref(context);
    cairo_font_options_destroy(options);
    g_object_unref(font_map);
    return layout;
}

/* STYLE's metrics as Pango gives them. */
static struct media_text_metrics pango_metrics(const struct media_text_style *style) {
    double spacing;
    PangoLayout *layout = pango_spaced_layout(style, &spacing);
    PangoRectangle ink, logical;
    pango_layout_get_extents(layout, &ink, &logical);
    double unit = PANGO_SCALE;
    struct media_text_metrics metrics = {
        .width = logical.width / unit,
        .height = logical.height / unit,
        .baseline = pango_layout_get_baseline(layout) / unit,
        .spacing = spacing,
        .left = MIN(ink.x, logical.x) / unit,
        .top = MIN(ink.y, logical.y) / unit,
        .right = MAX(ink.x + ink.width, logical.x + logical.width) / unit,
        .bottom = MAX(ink.y + ink.height, logical.y + logical.height) / unit,
    };
    g_object_unref(layout);
    return metrics;
}

static bool same_metrics(const struct media_text_metrics *a, const struct media_text_metrics *b) {
    return a->width == b->width && a->height == b->height && a->baseline == b->baseline &&
           a->spacing == b->spacing && a->left == b->left && a->top == b->top &&
           a->right == b->right && a->bottom == b->bottom;
}

/* Whether STYLE at WIDTH comes out alike laid out afresh and after it was laid out at
 * LAID_WIDTH, a layout it may share. */
static bool rewraps_alike(struct media_text_style style, double laid_width, double width) {
    struct media *shared = media_create(NULL, NULL), *fresh = media_create(NULL, NULL);
    struct media_text_layout first = {0}, second = {0}, alone = {0};
    style.width = laid_width;
    media_text_layout_update(shared, &first, &style, 1);
    style.width = width;
    media_text_layout_update(shared, &second, &style, 1);
    media_text_layout_update(fresh, &alone, &style, 1);
    size_t count_shared, count_fresh;
    const struct media_glyph *a = media_text_glyphs(shared, &second, &count_shared);
    const struct media_glyph *b = media_text_glyphs(fresh, &alone, &count_fresh);
    bool same = same_metrics(&second.metrics, &alone.metrics) && !a == !b &&
                count_shared == count_fresh;
    for (size_t g = 0; same && g < count_fresh; g++)
        same = a[g].glyph == b[g].glyph && a[g].x == b[g].x && a[g].y == b[g].y;
    media_text_layout_finish(&first);
    media_text_layout_finish(&second);
    media_text_layout_finish(&alone);
    media_destroy(shared);
    media_destroy(fresh);
    return same;
}

static void test_shared_layouts(void) {
    /* Spaced metrics, as Pango gives them, for texts and alignments that move lines. */
    struct media *media = media_create(NULL, NULL);
    /* Lines without ink count too: they have a place, centered or at the end. */
    const char *texts[] = {paragraph, "one\ntwo\nthree", "Wide W, low g, high h",
                           "\n\nblank lines\n", " ", "\n"};
    const enum media_align aligns[] = {MEDIA_ALIGN_START, MEDIA_ALIGN_CENTER, MEDIA_ALIGN_END};
    for (size_t t = 0; t < ARRAY_LENGTH(texts); t++) {
        for (size_t a = 0; a < ARRAY_LENGTH(aligns); a++) {
            struct media_text_style style = style_of(texts[t]);
            style.width = 150;
            style.align = aligns[a];
            style.line_height = 1.6;
            struct media_text_metrics measured, expected = pango_metrics(&style);
            media_text_measure(media, &style, &measured);
            CHECK(same_metrics(&measured, &expected),
                  "spaced %zu/%zu: box %g,%g to %g,%g, Pango's %g,%g to %g,%g", t, a, measured.left,
                  measured.top, measured.right, measured.bottom, expected.left, expected.top,
                  expected.right, expected.bottom);
        }
    }

    /* Glyphs lie on Pango's spaced baselines, blank lines counted. */
    struct media_text_style blank = style_of("a\n\nb");
    blank.line_height = 2;
    double spacing;
    PangoLayout *expected = pango_spaced_layout(&blank, &spacing);
    PangoLayoutIter *iter = pango_layout_get_iter(expected);
    while (pango_layout_iter_next_line(iter)) continue;
    double last_baseline = pango_layout_iter_get_baseline(iter) / (double)PANGO_SCALE;
    pango_layout_iter_free(iter);
    g_object_unref(expected);
    struct media_text_layout laid = {0};
    media_text_layout_update(media, &laid, &blank, 1);
    size_t count;
    const struct media_glyph *glyphs = media_text_glyphs(media, &laid, &count);
    CHECK(glyphs && count == 2 && near(glyphs[1].y, last_baseline, 1.0 / PANGO_SCALE),
          "a glyph after a blank line at %g, Pango's baseline %g", glyphs ? glyphs[count - 1].y : 0,
          last_baseline);
    media_text_layout_finish(&laid);
    media_destroy(media);

    /* Widths shrinking reuse layouts; growing, they never can. Both see the same. */
    struct media *shared = media_create(NULL, NULL), *fresh = media_create(NULL, NULL);
    enum { WIDTHS = 60 };
    struct media_text_metrics shrinking[WIDTHS];
    struct media_text_layout layouts[WIDTHS] = {0};
    for (int i = 0; i < WIDTHS; i++) {
        struct media_text_style style = style_of(paragraph);
        style.width = 420 - 6.13 * i;
        style.line_height = 1.4;
        media_text_layout_update(shared, &layouts[i], &style, 1);
        shrinking[i] = layouts[i].metrics;
    }
    for (int i = WIDTHS - 1; i >= 0; i--) {
        struct media_text_style style = style_of(paragraph);
        style.width = 420 - 6.13 * i;
        style.line_height = 1.4;
        struct media_text_layout layout = {0};
        media_text_layout_update(fresh, &layout, &style, 1);
        CHECK(same_metrics(&layout.metrics, &shrinking[i]), "width %g: height %g shared, %g fresh",
              style.width, shrinking[i].height, layout.metrics.height);
        size_t count_shared, count_fresh;
        const struct media_glyph *a = media_text_glyphs(shared, &layouts[i], &count_shared);
        const struct media_glyph *b = media_text_glyphs(fresh, &layout, &count_fresh);
        bool same = a && b && count_shared == count_fresh;
        for (size_t g = 0; same && g < count_fresh; g++)
            same = a[g].glyph == b[g].glyph && a[g].x == b[g].x && a[g].y == b[g].y;
        CHECK(same, "width %g: glyphs differ", style.width);
        media_text_layout_finish(&layout);
    }
    for (int i = 0; i < WIDTHS; i++) media_text_layout_finish(&layouts[i]);
    media_destroy(shared);
    media_destroy(fresh);

    /* Pango breaks a narrower soft-hyphenated or tabbed text unlike a wider one. */
    struct media_text_style hyphens = style_of("word1234l iword\u00AD1234\u00ADi wordam mi4");
    hyphens.size = 24;
    CHECK(rewraps_alike(hyphens, 166.778, 160.63), "soft hyphens rewrap unlike");
    struct media_text_style tabs =
        style_of("\u6F22\u5B57\t\u3000,-WW\u2010iWi  i/supercalifragilistic\n"
                 "supercalifragilistic\u200B\u200BWim ");
    tabs.font = "monospace";
    tabs.size = 31;
    CHECK(rewraps_alike(tabs, 182.848, 167.9766), "tabs rewrap unlike");
}

/* Check a raster of STYLE at SCALE against its metrics; return its pixel width. */
static int check_raster(struct media *media, const char *name, const struct media_text_style *style,
                        const struct media_text_metrics *metrics, double scale) {
    struct media_text_raster raster;
    struct media_color red = {1, 0, 0, 1};
    if (!media_text_rasterize(media, style, metrics, red, device_at(scale), &raster)) {
        CHECK(false, "%s: no raster at scale %g", name, scale);
        return 0;
    }
    struct media_pixels *pixels = &raster.pixels;
    struct media_text_box box = media_text_raster_box(metrics, scale);
    CHECK(pixels->format == MEDIA_PIXELS_BGRA, "%s", name);
    CHECK(pixels->width == box.pixel_width && pixels->height == box.pixel_height,
          "%s: %dx%d vs box %dx%d", name, pixels->width, pixels->height, box.pixel_width,
          box.pixel_height);
    CHECK(raster.scale == scale && raster.box.left == box.left, "%s", name);
    CHECK(pixels->stride >= 4 * pixels->width, "%s", name);
    /* The raster holds the logical box, the ink beyond it and a pixel of padding a side. */
    int logical = (int)ceil(metrics->width * scale);
    int overhang = (int)ceil((metrics->right - metrics->left - metrics->width) * scale);
    CHECK(pixels->width >= logical && pixels->width <= logical + 2 + overhang + 1,
          "%s @%g: raster width %d, logical %d, overhang %d", name, scale, pixels->width, logical,
          overhang);
    CHECK(pixels->height >= (int)ceil(metrics->height * scale), "%s @%g: height %d < %g", name,
          scale, pixels->height, metrics->height * scale);
    int inked = 0, wrong = 0, border = 0;
    for (int y = 0; y < pixels->height; y++) {
        const uint8_t *row = pixels->data + (size_t)y * pixels->stride;
        for (int x = 0; x < pixels->width; x++) {
            const uint8_t *p = row + 4 * x;
            /* Premultiplied red in BGRA: blue and green empty, red equal to alpha. */
            if (p[0] || p[1] || p[2] != p[3]) wrong++;
            if (p[3]) inked++;
            bool edge = x == 0 || y == 0 || x == pixels->width - 1 || y == pixels->height - 1;
            if (edge && p[3]) border++;
        }
    }
    CHECK(inked > 0, "%s @%g: no ink", name, scale);
    CHECK(wrong == 0, "%s @%g: %d pixels not premultiplied red", name, scale, wrong);
    CHECK(border == 0, "%s @%g: %d inked pixels on the padding", name, scale, border);
    int width = pixels->width;
    media_pixels_finish(pixels);
    CHECK(!pixels->data, "%s", name);
    return width;
}

static void check_text(struct media *media, const char *name, const struct media_text_style *style,
                       struct media_text_metrics *metrics) {
    media_text_measure(media, style, metrics);
    printf("  %-12s %7.2f x %6.2f  ink+logical [%.2f %.2f %.2f %.2f]\n", name, metrics->width,
           metrics->height, metrics->left, metrics->top, metrics->right, metrics->bottom);
    CHECK(metrics->width > 0 && metrics->height > 0, "%s: empty", name);
    int one = check_raster(media, name, style, metrics, 1);
    int two = check_raster(media, name, style, metrics, 2);
    CHECK(abs(two - 2 * one) <= 3, "%s: %d at scale 2, %d at scale 1", name, two, one);
    check_raster(media, name, style, metrics, 0.75);
}

static void test_text(struct media *media) {
    printf("text\n");
    struct media_text_metrics plain, bold, markup, broken, broken_plain;
    struct media_text_style style = style_of("Hello, world");
    check_text(media, "plain", &style, &plain);
    CHECK(plain.width > 40 && plain.width < 120, "plain width %g", plain.width);
    CHECK(plain.height >= 14 && plain.height < 25, "plain height %g", plain.height);
    double line = plain.height;

    style = style_of("Hello bold world");
    media_text_measure(media, &style, &bold);
    style = style_of("Hello <b>bold</b> world");
    style.markup = true;
    check_text(media, "markup", &style, &markup);
    CHECK(markup.width > bold.width, "bold span %g not wider than plain %g", markup.width,
          bold.width);
    CHECK(near(markup.height, bold.height, 0.01), "%g vs %g", markup.height, bold.height);

    style = style_of("<b>unclosed");
    style.markup = true;
    media_text_measure(media, &style, &broken);
    style.markup = false;
    media_text_measure(media, &style, &broken_plain);
    CHECK(broken.width == broken_plain.width, "markup that does not parse shows as text");

    struct media_text_metrics wrapped, ellipsized, two_lines, spaced, centered, single;
    style = style_of(paragraph);
    media_text_measure(media, &style, &single);
    style.width = 120;
    check_text(media, "wrapped", &style, &wrapped);
    CHECK(wrapped.width <= 120.01, "wrapped width %g", wrapped.width);
    CHECK(wrapped.height >= 4 * line - 0.01, "wrapped height %g", wrapped.height);
    style.align = MEDIA_ALIGN_CENTER;
    media_text_measure(media, &style, &centered);
    CHECK(centered.width == wrapped.width && centered.height == wrapped.height, "centered size");

    style = style_of(paragraph);
    style.width = 120;
    style.max_lines = 1;
    check_text(media, "ellipsized", &style, &ellipsized);
    CHECK(near(ellipsized.height, line, 0.01), "ellipsized height %g, line %g", ellipsized.height,
          line);
    CHECK(ellipsized.width <= 120.01 && ellipsized.width > 60, "ellipsized width %g",
          ellipsized.width);
    style.max_lines = 2;
    check_text(media, "maxLines 2", &style, &two_lines);
    CHECK(near(two_lines.height, 2 * line, 0.5), "two lines %g, line %g", two_lines.height, line);
    /* Without a width, maxLines has nothing to ellipsize against. */
    style.width = 0;
    struct media_text_metrics unlimited;
    media_text_measure(media, &style, &unlimited);
    CHECK(unlimited.width == single.width && unlimited.height == single.height, "no width");

    style = style_of("one\ntwo\nthree");
    style.line_height = 2;
    check_text(media, "lineHeight 2", &style, &spaced);
    CHECK(near(spaced.height, line + 2 * 28, 0.5), "spaced height %g, line %g", spaced.height,
          line);
    CHECK(near(spaced.spacing, 28 - line, 0.01), "spacing %g", spaced.spacing);

    style = style_of("Italic, larger");
    style.size = 32;
    style.italic = true;
    style.weight = 700;
    style.font = "serif";
    struct media_text_metrics italic;
    check_text(media, "italic 32", &style, &italic);
    CHECK(italic.height > 32, "italic height %g", italic.height);

    /* A layout measures again only when its style changes. */
    struct media_text_layout layout = {0};
    style = style_of(paragraph);
    CHECK(media_text_layout_update(media, &layout, &style, 1), "first update measures");
    uint64_t serial = layout.serial;
    CHECK(!media_text_layout_update(media, &layout, &style, 1), "same revision");
    CHECK(!media_text_layout_update(media, &layout, &style, 2), "same style, new revision");
    CHECK(layout.serial == serial && layout.prop_revision == 2, "serial kept");
    style.width = 120;
    CHECK(media_text_layout_update(media, &layout, &style, 2), "an animated width");
    CHECK(layout.serial != serial && layout.metrics.height == wrapped.height, "rewrapped");
    double width, height;
    media_text_layout_size(&layout, &width, &height);
    CHECK(width == 120 && height == wrapped.height, "node size %g x %g", width, height);
    char edited[256];
    snprintf(edited, sizeof edited, "%s", paragraph);
    style.text = edited;
    CHECK(!media_text_layout_update(media, &layout, &style, 3), "equal text in other memory");
    edited[0] = 'p';
    CHECK(media_text_layout_update(media, &layout, &style, 4), "edited text");
    style.width = 0;
    media_text_layout_update(media, &layout, &style, 5);
    media_text_layout_size(&layout, &width, &height);
    /* One line, and far wider than the width it wrapped at into four or more: how much
     * wider depends on the font. */
    CHECK(width > 3 * 120 && width == layout.metrics.width && height == line,
          "unwrapped size %g x %g, line %g", width, height, line);
    media_text_layout_finish(&layout);

    double start = now_seconds();
    char text[64];
    for (int i = 0; i < 200; i++) {
        snprintf(text, sizeof text, "Label number %d", i);
        style = style_of(text);
        struct media_text_metrics metrics;
        media_text_measure(media, &style, &metrics);
    }
    printf("  measure: %.1f us a text\n", (now_seconds() - start) / 200 * 1e6);
}

static void test_lcd_mask(struct media *media, const struct media_glyph *glyph) {
    struct media_text_device device = device_at(1);
    struct media_glyph_mask rgb, bgr;
    device.lcd = 1;
    bool first = media_glyph_rasterize(media, glyph->font, glyph->glyph, device, 1, 0, &rgb);
    device.lcd = -1;
    bool second = media_glyph_rasterize(media, glyph->font, glyph->glyph, device, 1, 0, &bgr);
    CHECK(first && second && rgb.width > 0 && !rgb.colored && !bgr.colored, "LCD coverage masks");
    if (first && second && rgb.pixels && bgr.pixels) {
        CHECK(rgb.width == bgr.width && rgb.height == bgr.height &&
                  !memcmp(rgb.pixels, bgr.pixels, (size_t)rgb.width * rgb.height * 4),
              "panel order is applied at draw time");
        size_t distinct = 0;
        for (int i = 0; i < rgb.width * rgb.height; i++) {
            const uint8_t *p = rgb.pixels + 4 * i;
            CHECK(p[3] == (p[0] + p[1] + p[2] + 1) / 3, "grayscale fallback at %d", i);
            distinct += p[0] != p[1] || p[1] != p[2];
        }
        /* A Cairo build without LCD support can return three equal coverages. */
        printf("  LCD mask: %zu pixels with separate channel coverage\n", distinct);
    }
    free(rgb.pixels);
    free(bgr.pixels);
}

static void test_typography(struct media *media) {
    struct media_text_layout layout = {0};
    struct media_text_style style = style_of("office AV 01237");
    style.size = 16;
    style.font = "DejaVu Sans";
    media_text_layout_update(media, &layout, &style, 1);
    size_t count, features_count;
    media_text_glyphs(media, &layout, &count);

    style.features = "liga=0,kern=0";
    CHECK(media_text_layout_update(media, &layout, &style, 2), "feature change reshapes");
    media_text_glyphs(media, &layout, &features_count);
    PangoFontMap *fonts = pango_cairo_font_map_new();
    if (pango_font_map_get_family(fonts, style.font))
        CHECK(features_count > count, "disabled ligatures: %zu glyphs, was %zu", features_count,
              count);
    struct media_text_style span =
        style_of("<span font_features=\"liga=0,kern=0\">office AV 01237</span>");
    span.font = style.font;
    span.size = style.size;
    span.markup = true;
    struct media_text_metrics expected;
    media_text_measure(media, &span, &expected);
    CHECK(same_metrics(&layout.metrics, &expected), "features agree with Pango markup");

    style.letter_spacing = 1.25;
    CHECK(media_text_layout_update(media, &layout, &style, 3), "tracking change reshapes");
    CHECK(layout.metrics.width > expected.width + 10, "extra tracking: %g to %g", expected.width,
          layout.metrics.width);
    struct media_text_query query = {.want_lines = true, .has_caret = true, .caret_index = 7};
    struct media_text_query_result result;
    style.width = layout.metrics.width;
    media_text_query(media, &style, &query, &result);
    CHECK(result.lines.length == 1 && result.baseline == layout.metrics.baseline,
          "tracking fits its measured width at baseline %g", result.baseline);
    media_text_query_result_finish(&result);

    style.width = 0;
    style.letter_spacing = -0.5;
    style.font = "Ubuntu Sans";
    char axes[] = "wdth=100,wght=555";
    style.variations = axes;
    style.optical_size = 0;
    media_text_layout_update(media, &layout, &style, 4);
    double regular = layout.metrics.width;
    strcpy(axes, "wdth=80,wght=555");
    CHECK(media_text_layout_update(media, &layout, &style, 5), "layout owns its axes");
    PangoFontFamily *family = pango_font_map_get_family(fonts, style.font);
    if (family && pango_font_family_is_variable(family))
        CHECK(layout.metrics.width < regular, "width axis: %g to %g", regular,
              layout.metrics.width);
    g_object_unref(fonts);
    const struct media_glyph *glyphs = media_text_glyphs(media, &layout, &count);
    CHECK(glyphs && count, "variable font uses the atlas");
    uint32_t auto_font = glyphs && count ? glyphs[0].font : 0;
    style.optical_size = 12;
    media_text_layout_update(media, &layout, &style, 6);
    glyphs = media_text_glyphs(media, &layout, &count);
    CHECK(glyphs && count && glyphs[0].font == auto_font, "16px auto optical size is 12pt");
    if (glyphs && count && !glyphs->color_glyph) test_lcd_mask(media, glyphs);

    /* Raster settings move no logical metrics. Coverage gain increases edge alpha and
     * preserves the ink's opacity and premultiplied color. */
    struct media_text_device device = device_at(1.375);
    device.hinted = false;
    struct media_text_raster original, stronger;
    struct media_color red = {1, 0, 0, .75};
    bool first = media_text_rasterize(media, &style, &layout.metrics, red, device, &original);
    device.contrast = 1.5;
    bool second = media_text_rasterize(media, &style, &layout.metrics, red, device, &stronger);
    CHECK(first && second, "rasterize variable text");
    if (first && second) {
        size_t changed = 0;
        for (int y = 0; y < stronger.pixels.height; y++) {
            const uint8_t *a = original.pixels.data + (size_t)y * original.pixels.stride;
            const uint8_t *b = stronger.pixels.data + (size_t)y * stronger.pixels.stride;
            for (int x = 0; x < stronger.pixels.width; x++, a += 4, b += 4) {
                CHECK(b[0] == 0 && b[1] == 0 && b[2] == b[3] && b[3] >= a[3] &&
                          b[3] <= MAX(192, a[3]),
                      "premultiplied coverage at %d,%d", x, y);
                changed += b[3] != a[3];
            }
        }
        CHECK(changed, "contrast affected edge pixels");
    }
    media_pixels_finish(&original.pixels);
    media_pixels_finish(&stronger.pixels);
    media_text_measure(media, &style, &expected);
    CHECK(same_metrics(&layout.metrics, &expected), "raster settings leave metrics alone");
    media_text_layout_finish(&layout);
}

/* Markup without tags has the same visible text, but Pango lays it out in
 * one piece. Compare it with plain text after inserting earlier paragraphs. */
static void test_document(struct media *media) {
    struct strbuf text;
    strbuf_init(&text);
    for (int i = 0; i < 24; i++)
        strbuf_printf(&text, "Line %d with some words that wrap at the edge.\nשלום\n123\n\n", i);
    struct media_text_style style = style_of(text.data);
    style.line_height = 1.45;
    style.width = 197;
    struct media_text_layout plain = {0}, whole = {0};
    struct media_color white = {1, 1, 1, 1};
    for (int edit = 0; edit < 5; edit++) {
        /* Insert a newline, change line pitch, then remove the wrap width. */
        if (edit == 1) text.data[17] = '\n';
        if (edit == 2) style.line_height = 0.85;
        if (edit == 3) style.width = 0;
        if (edit == 4) {
            /* Unwrapped numeric and indented rows have no shared alignment offset. */
            strbuf_clear(&text);
            for (int i = 0; i < 48; i++)
                strbuf_printf(&text, "%d\tlog entry\n\n    Detail of row %d.\n", i, i);
            style.text = text.data;
        }
        struct media_text_style reference = style;
        reference.markup = true;
        media_text_layout_update(media, &plain, &style, edit + 1);
        media_text_layout_update(media, &whole, &reference, edit + 1);
        media_release_stale(media, now_seconds() + 1);
        CHECK(same_metrics(&plain.metrics, &whole.metrics), "document metrics at edit %d", edit);
        struct media_text_query query = {.has_point = true,
                                         .point_x = 139,
                                         .point_y = 342.5,
                                         .has_caret = true,
                                         .caret_index = 51,
                                         .want_lines = true,
                                         .has_selection = true,
                                         .select_from = 42,
                                         .select_to = 783};
        struct media_text_query_result a, b;
        media_text_query(media, &style, &query, &a);
        media_text_query(media, &reference, &query, &b);
        CHECK(a.hit_index == b.hit_index && a.caret.line == b.caret.line &&
                  a.caret.x == b.caret.x && a.caret.y == b.caret.y,
              "document hit and caret %d", edit);
        CHECK(a.lines.length == b.lines.length && a.rects.length == b.rects.length,
              "line and selection count at edit %d", edit);
        for (size_t i = 0; i < MIN(a.lines.length, b.lines.length); i++) {
            const struct media_text_line *x = vec_at(&a.lines, i), *y = vec_at(&b.lines, i);
            CHECK(x->start == y->start && x->end == y->end && x->y == y->y &&
                      x->height == y->height && x->baseline == y->baseline,
                  "line %zu at edit %d", i, edit);
        }
        for (size_t i = 0; i < MIN(a.rects.length, b.rects.length); i++) {
            const struct media_text_rect *x = vec_at(&a.rects, i), *y = vec_at(&b.rects, i);
            CHECK(x->x == y->x && x->y == y->y && x->width == y->width && x->height == y->height,
                  "selection %zu at edit %d", i, edit);
        }
        media_text_query_result_finish(&a);
        media_text_query_result_finish(&b);

        size_t n, m;
        const struct media_glyph *g = media_text_glyphs(media, &plain, &n);
        const struct media_glyph *r = media_text_glyphs(media, &whole, &m);
        CHECK(n == m && !g == !r, "glyph count at edit %d", edit);
        for (size_t i = 0; i < MIN(n, m); i++)
            CHECK(g[i].x == r[i].x && g[i].y == r[i].y && g[i].font == r[i].font &&
                      g[i].glyph == r[i].glyph,
                  "glyph %zu at edit %d", i, edit);
        struct media_text_raster one, two;
        bool ok = media_text_rasterize(media, &style, &plain.metrics, white, device_at(1.25), &one);
        bool ref =
            media_text_rasterize(media, &reference, &whole.metrics, white, device_at(1.25), &two);
        CHECK(ok && ref && one.pixels.stride == two.pixels.stride &&
                  one.pixels.height == two.pixels.height &&
                  !memcmp(one.pixels.data, two.pixels.data,
                          (size_t)one.pixels.stride * one.pixels.height),
              "raster at edit %d", edit);
        media_pixels_finish(&one.pixels);
        media_pixels_finish(&two.pixels);
    }
    media_text_layout_finish(&plain);
    media_text_layout_finish(&whole);
    strbuf_clear(&text);
    for (int i = 0; i < 64; i++) strbuf_printf(&text, "Line %d of a wrapped document.\n", i);
    CHECK(rewraps_alike(style_of(text.data), 520, 450), "sharing paragraphs across widths");

    /* Two views share the glyphs. After the last one closes, reopening the
     * document can rebuild the glyph positions from its cached paragraphs. */
    for (int i = 64; i < 200; i++) strbuf_printf(&text, "Line %d of a wrapped document.\n", i);
    style = style_of(text.data);
    style.width = 520;
    media_text_layout_update(media, &plain, &style, 1);
    media_text_layout_update(media, &whole, &style, 1);
    size_t count, reopened;
    const struct media_glyph *glyphs = media_text_glyphs(media, &plain, &count);
    media_text_layout_finish(&plain);
    CHECK(glyphs && count > 4096, "expected a large atlas glyph list");
    CHECK(media_text_glyphs(media, &whole, &reopened) == glyphs && reopened == count,
          "other view still holds its glyphs");
    double last_y = count ? glyphs[count - 1].y : 0;
    media_text_layout_finish(&whole);
    media_text_layout_update(media, &plain, &style, 2);
    glyphs = media_text_glyphs(media, &plain, &reopened);
    CHECK(glyphs && reopened && reopened == count && glyphs[reopened - 1].y == last_y,
          "reopen a cached document");
    media_text_layout_finish(&plain);
    strbuf_finish(&text);
}

static void test_text_query(struct media *media) {
    printf("text_query\n");
    /* Empty text still gives a valid line & caret height. */
    struct media_text_style empty = style_of("");
    struct media_text_query q = {.has_caret = true, .caret_index = 0, .want_lines = true};
    struct media_text_query_result res;
    media_text_query(media, &empty, &q, &res);
    CHECK(res.has_caret && res.caret.height > 10 && res.lines.length == 1,
          "empty caret height %g, lines %zu", res.caret.height, res.lines.length);
    media_text_query_result_finish(&res);

    /* Multiline + lineHeight spacing + UTF-16 surrogate pair mapping (emoji = 2 UTF-16 units). */
    const char *utf8 = "ab\xF0\x9F\x98\x80" "cd\nsecond";
    struct media_text_style style = style_of(utf8);
    style.line_height = 2;
    struct media_text_query q2 = {
        .has_caret = true,
        .caret_index = 5, /* a(1) b(1) emoji(2) c(1) -> index 5 before 'd' */
        .has_selection = true,
        .select_from = 1,
        .select_to = 10, /* across newline into "second" */
        .want_lines = true,
    };
    media_text_query(media, &style, &q2, &res);
    CHECK(res.lines.length == 2, "two lines: %zu", res.lines.length);
    CHECK(res.has_caret && res.caret.line == 0 && res.caret.x > 0, "caret on line 0 at %g",
          res.caret.x);
    CHECK(res.rects.length >= 2, "selection spans two lines: %zu", res.rects.length);
    if (res.lines.length == 2) {
        const struct media_text_line *l0 = vec_at(&res.lines, 0);
        const struct media_text_line *l1 = vec_at(&res.lines, 1);
        CHECK(res.baseline == l0->baseline && l0->baseline > 0 && l0->baseline < l0->height &&
                  l1->baseline > l1->y && l1->baseline < l1->y + l1->height,
              "baselines from layout top: %g, %g", l0->baseline, l1->baseline);
        CHECK(l0->start == 0 && l0->end == 6, "line 0 UTF-16 span %d..%d", l0->start, l0->end);
        CHECK(l1->start == 7 && l1->end == 13, "line 1 UTF-16 span %d..%d", l1->start, l1->end);
        CHECK(l1->y >= 26, "line 1 Y accounts for lineHeight 2: %g", l1->y);
        /* Hit testing the second line's midpoint returns an index on line 1. */
        struct media_text_query hit_q = {.has_point = true, .point_x = 12, .point_y = l1->y + l1->height * 0.5};
        struct media_text_query_result hit_res;
        media_text_query(media, &style, &hit_q, &hit_res);
        CHECK(hit_res.has_hit && hit_res.hit_index >= l1->start && hit_res.hit_index <= l1->end,
              "hit on line 1: %d (expected %d..%d)", hit_res.hit_index, l1->start, l1->end);
        media_text_query_result_finish(&hit_res);
    }
    media_text_query_result_finish(&res);

    /* Line breaks belong to neither line, but still count towards UTF-16 offsets. */
    style = style_of("a\U0001F600\r\n\n\u5B57e\u0301\r\U0001F680\n");
    const int spans[][2] = {{0, 3}, {5, 5}, {6, 9}, {10, 12}, {13, 13}};
    struct media_text_query lines = {.want_lines = true};
    media_text_query(media, &style, &lines, &res);
    CHECK(res.lines.length == ARRAY_LENGTH(spans), "hard breaks: %zu lines", res.lines.length);
    for (size_t i = 0; i < res.lines.length && i < ARRAY_LENGTH(spans); i++) {
        const struct media_text_line *line = vec_at(&res.lines, i);
        CHECK(line->start == spans[i][0] && line->end == spans[i][1], "line %zu UTF-16 span %d..%d",
              i, line->start, line->end);
    }
    media_text_query_result_finish(&res);

    /* Soft wraps leave no gap in the offsets, including around surrogate pairs. */
    style = style_of("abc\U0001F600def\u5B57ghi\U0001F680jkl");
    style.width = 30;
    media_text_query(media, &style, &lines, &res);
    CHECK(res.lines.length > 1, "expected wrapped text");
    int end = 0;
    VEC_FOR(&res.lines, struct media_text_line, line) {
        CHECK(line->start == end && line->end > end, "wrapped span %d..%d after %d", line->start,
              line->end, end);
        end = line->end;
    }
    CHECK(end == 17, "wrapped UTF-16 length %d", end);
    media_text_query_result_finish(&res);

    /* The leading edge of a selection must align with its caret, also for RTL text. */
    const struct {
        const char *text;
        enum media_align align;
        bool rtl;
    } samples[] = {
        {"abcdef", MEDIA_ALIGN_CENTER, false},
        {"abcdef", MEDIA_ALIGN_END, false},
        {"\u05D0\u05D1\u05D2\u05D3", MEDIA_ALIGN_START, true},
    };
    struct media_text_query selected = {.has_caret = true, .has_selection = true, .select_to = 3};
    for (size_t i = 0; i < ARRAY_LENGTH(samples); i++) {
        style = style_of(samples[i].text);
        style.width = 320;
        style.align = samples[i].align;
        media_text_query(media, &style, &selected, &res);
        CHECK(res.has_caret && res.caret.x > 0 && res.rects.length == 1,
              "aligned caret %g, rects %zu", res.caret.x, res.rects.length);
        if (res.rects.length) {
            const struct media_text_rect *rect = vec_at(&res.rects, 0);
            double leading = samples[i].rtl ? rect->x + rect->width : rect->x;
            CHECK(near(leading, res.caret.x, 0.01), "align %d: selection starts at %g, caret %g",
                  style.align, leading, res.caret.x);
        }
        media_text_query_result_finish(&res);
    }
}

static const char *find_file(const char *const *patterns) {
    static char found[4096];
    for (const char *const *pattern = patterns; *pattern; pattern++) {
        glob_t matches;
        if (glob(*pattern, 0, NULL, &matches) == 0 && matches.gl_pathc > 0) {
            snprintf(found, sizeof found, "%s", matches.gl_pathv[0]);
            globfree(&matches);
            return found;
        }
        globfree(&matches);
    }
    return NULL;
}

static void check_premultiplied(const char *name, const struct media_pixels *pixels) {
    int wrong = 0, translucent = 0;
    for (int y = 0; y < pixels->height; y++) {
        const uint8_t *row = pixels->data + (size_t)y * pixels->stride;
        for (int x = 0; x < pixels->width; x++) {
            const uint8_t *p = row + 4 * x;
            if (p[0] > p[3] || p[1] > p[3] || p[2] > p[3]) wrong++;
            if (p[3] < 255) translucent++;
        }
    }
    CHECK(wrong == 0, "%s: %d pixels brighter than their alpha", name, wrong);
    printf("  %s: %d of %d pixels translucent\n", name, translucent,
           pixels->width * pixels->height);
}

static void test_images(char *png, char *svg) {
    printf("images\n");
    struct media_pixels pixels;
    int width, height;
    char *error;
    bool decoded = media_decode_image(png, &pixels, &width, &height, &error);
    CHECK(decoded, "%s: %s", png, error ? error : "");
    if (decoded) {
        printf("  png %s: %dx%d\n", png, width, height);
        CHECK(pixels.format == MEDIA_PIXELS_RGBA && pixels.stride >= 4 * pixels.width, "png");
        CHECK(pixels.width == width && pixels.height == height, "a bitmap decodes at its size");
        check_premultiplied("png", &pixels);
        media_pixels_finish(&pixels);
    }
    free(error);

    decoded = media_decode_image(svg, &pixels, &width, &height, &error);
    CHECK(decoded, "%s: %s", svg, error ? error : "");
    if (decoded) {
        int natural = MAX(1, MAX(width, height));
        int limit = MIN(MEDIA_MAX_RASTER_PIXELS, MAX(natural, MIN(1024, MAX(256, 4 * natural))));
        printf("  svg %s: %dx%d, pixels %dx%d\n", svg, width, height, pixels.width, pixels.height);
        CHECK(MAX(pixels.width, pixels.height) == limit, "svg raster %dx%d, expected side %d",
              pixels.width, pixels.height, limit);
        check_premultiplied("svg", &pixels);
        media_pixels_finish(&pixels);
    }
    free(error);

    const char *others[] = {"/usr/share/pixmaps/faces/coffee2.jpg",
                            "/usr/share/cups/doc-root/images/wait.gif",
                            "/usr/share/backgrounds/moskalenko-v-Snowy_Ubuntu_Light.webp", NULL};
    for (const char *const *path = others; *path; path++) {
        if (access(*path, R_OK) != 0) continue;
        double start = now_seconds();
        decoded = media_decode_image(*path, &pixels, &width, &height, &error);
        printf("  %s: %s %dx%d (pixels %dx%d) in %.0f ms\n", *path, decoded ? "decoded" : error,
               width, height, pixels.width, pixels.height, (now_seconds() - start) * 1e3);
        if (decoded) {
            CHECK(MAX(pixels.width, pixels.height) <= MEDIA_MAX_RASTER_PIXELS, "%s", *path);
            check_premultiplied(*path, &pixels);
        }
        media_pixels_finish(&pixels);
        free(error);
    }

    CHECK(!media_decode_image("/etc/hostname", &pixels, &width, &height, &error), "text file");
    CHECK(error && !pixels.data, "an error for a text file");
    free(error);
    CHECK(!media_decode_image("/nonexistent.png", &pixels, &width, &height, &error), "missing");
    free(error);
}

/* The worker. */

struct text_result {
    int delivered;
    struct media_text_raster raster;
    char *error;
};

static int text_count;

static void text_done(void *data, struct media_text_raster raster, const char *error) {
    struct text_result *result = data;
    result->delivered++;
    result->raster = raster;
    result->error = error ? xstrdup(error) : NULL;
    text_count++;
}

static int image_count, first_count;
static struct media_image *last_image;

static void image_done(void *data, struct media_image *image, bool first) {
    image_count++;
    first_count += first;
    last_image = image;
}

static bool wait_until(struct media *media, int *counter, int target, double seconds) {
    double deadline = now_seconds() + seconds;
    while (*counter < target) {
        int left = (int)((deadline - now_seconds()) * 1000);
        if (left <= 0) return false;
        struct pollfd poll_fd = {.fd = media_get_fd(media), .events = POLLIN};
        if (poll(&poll_fd, 1, left) > 0) media_dispatch(media);
    }
    return true;
}

static bool fd_readable(struct media *media, int milliseconds) {
    struct pollfd poll_fd = {.fd = media_get_fd(media), .events = POLLIN};
    return poll(&poll_fd, 1, milliseconds) > 0;
}

/* Context switches of the thread named NAME, or -1. */
static long thread_switches(const char *name) {
    DIR *tasks = opendir("/proc/self/task");
    long switches = -1;
    struct dirent *entry;
    while (tasks && (entry = readdir(tasks))) {
        char path[300], line[256];
        snprintf(path, sizeof path, "/proc/self/task/%s/status", entry->d_name);
        FILE *status = fopen(path, "r");
        if (!status) continue;
        bool match = false;
        long total = 0, value;
        while (fgets(line, sizeof line, status)) {
            char thread[64];
            if (sscanf(line, "Name: %63s", thread) == 1) match = strcmp(thread, name) == 0;
            if (sscanf(line, "voluntary_ctxt_switches: %ld", &value) == 1) total += value;
            if (sscanf(line, "nonvoluntary_ctxt_switches: %ld", &value) == 1) total += value;
        }
        fclose(status);
        if (match) switches = total;
    }
    if (tasks) closedir(tasks);
    return switches;
}

static void test_worker(char *png, char *svg) {
    printf("worker\n");
    struct media *media = media_create(image_done, NULL);
    CHECK(media && media_get_fd(media) >= 0, "media");
    CHECK(!fd_readable(media, 0), "nothing to dispatch");

    /* Worker rasters match the owner thread's, pixel for pixel. */
    struct media_text_style styles[3] = {style_of("Hello, world"), style_of(paragraph),
                                         style_of("Hello <b>bold</b> world")};
    styles[1].width = 150;
    styles[1].max_lines = 2;
    styles[1].font = "Ubuntu Sans";
    styles[1].variations = "wdth=80,wght=520";
    styles[1].features = "liga=0,kern=0";
    styles[1].letter_spacing = 0.5;
    styles[1].optical_size = 0;
    styles[2].markup = true;
    struct media_color color = {0.2, 0.4, 0.8, 0.9};
    struct media_text_metrics metrics[3];
    struct text_result results[6] = {0};
    struct media_text_device devices[] = {device_at(1), {.scale = 2.5, .contrast = 1.1}};
    for (int i = 0; i < 6; i++) {
        media_text_measure(media, &styles[i / 2], &metrics[i / 2]);
        media_queue_text(media, &styles[i / 2], &metrics[i / 2], color, devices[i % 2], text_done,
                         &results[i]);
    }
    struct text_result cancelled = {0};
    struct media_job *job = media_queue_text(media, &styles[0], &metrics[0], color, device_at(3),
                                             text_done, &cancelled);
    media_job_cancel(media, job);
    CHECK(wait_until(media, &text_count, 6, 10), "text jobs: %d of 6", text_count);
    for (int i = 0; i < 6; i++) {
        struct media_text_raster *raster = &results[i].raster;
        struct media_text_raster local;
        CHECK(results[i].delivered == 1 && raster->pixels.data, "job %d: %s", i,
              results[i].error ? results[i].error : "");
        if (!raster->pixels.data) continue;
        media_text_rasterize(media, &styles[i / 2], &metrics[i / 2], color, devices[i % 2], &local);
        CHECK(raster->pixels.width == local.pixels.width &&
                  raster->pixels.height == local.pixels.height &&
                  raster->box.left == local.box.left && raster->box.width == local.box.width,
              "job %d size", i);
        bool same = raster->pixels.width == local.pixels.width;
        for (int y = 0; same && y < local.pixels.height; y++) {
            same = memcmp(raster->pixels.data + (size_t)y * raster->pixels.stride,
                          local.pixels.data + (size_t)y * local.pixels.stride,
                          4 * (size_t)local.pixels.width) == 0;
        }
        CHECK(same, "job %d: worker pixels differ from the owner's", i);
        media_pixels_finish(&local.pixels);
        media_pixels_finish(&raster->pixels);
    }
    CHECK(cancelled.delivered == 0, "a cancelled job was delivered");

    /* A finished job its owner dropped before the drain is freed undelivered. */
    struct text_result orphan = {0};
    job = media_queue_text(media, &styles[1], &metrics[1], color, device_at(1), text_done, &orphan);
    CHECK(fd_readable(media, 5000), "orphan finished");
    media_job_cancel(media, job);
    media_dispatch(media);
    CHECK(orphan.delivered == 0, "an orphaned job was delivered");

    /* Shared images. */
    struct media_image *image = media_image_acquire(media, png);
    CHECK(media_image_acquire(media, png) == image && image->refs == 2, "shared by path");
    media_image_release(image);
    CHECK(image->state == MEDIA_IMAGE_DECODING && !media_image_loaded(image), "decoding");
    CHECK(!media_image_show(image, false), "nothing to show while decoding");
    CHECK(wait_until(media, &image_count, 1, 10), "png decode");
    CHECK(last_image == image && first_count == 1, "first decode");
    CHECK(image->state == MEDIA_IMAGE_DECODED && image->pixels.data && media_image_loaded(image),
          "decoded: %s", image->error ? image->error : "");
    CHECK(media_image_current(image), "current");
    CHECK(media_image_show(image, false), "decoded pixels show");
    double touched = image->touched;
    media_release_stale(media, touched + 1);
    CHECK(image->state == MEDIA_IMAGE_DECODED && image->pixels.data, "fresh pixels stay");
    media_image_uploaded(image);
    CHECK(image->state == MEDIA_IMAGE_READY && !image->pixels.data, "uploaded");
    CHECK(media_image_show(image, true), "texture shows");
    /* The texture went away: decode again. */
    CHECK(!media_image_show(image, false) && image->state == MEDIA_IMAGE_DECODING, "redecode");
    CHECK(wait_until(media, &image_count, 2, 10), "png decode again");
    CHECK(first_count == 1 && image->state == MEDIA_IMAGE_DECODED, "second decode");
    media_release_stale(media, image->touched + MEDIA_IMAGE_LIFETIME + 1);
    CHECK(image->state == MEDIA_IMAGE_IDLE && !image->pixels.data, "stale pixels released");

    struct media_image *relative = media_image_acquire(media, "icons/x.png");
    CHECK(relative->state == MEDIA_IMAGE_FAILED && relative->error, "relative path");
    media_image_release(relative);

    /* An image forgotten while it decodes never reports. */
    int before = image_count;
    struct media_image *forgotten = media_image_acquire(media, svg);
    media_image_release(forgotten);
    struct media_image *missing = media_image_acquire(media, "/nonexistent/image.png");
    CHECK(wait_until(media, &image_count, before + 1, 10), "missing file reports");
    CHECK(last_image == missing && missing->state == MEDIA_IMAGE_FAILED && missing->error,
          "missing file fails");
    printf("  missing file: %s\n", missing->error);
    CHECK(image_count == before + 1, "the forgotten image reported");
    media_image_release(missing);

    /* Settled, the worker sleeps: no wakeups at all. */
    long switches = thread_switches("media");
    usleep(300000);
    CHECK(switches >= 0 && thread_switches("media") == switches, "idle worker woke: %ld -> %ld",
          switches, thread_switches("media"));
    CHECK(!fd_readable(media, 0), "nothing left to dispatch");

    /* Destroying with work queued and results waiting frees them all. */
    struct text_result late[4] = {0};
    for (int i = 0; i < 4; i++) {
        media_queue_text(media, &styles[1], &metrics[1], color, device_at(1 + i), text_done,
                         &late[i]);
    }
    struct media_image *pending = media_image_acquire(media, svg);
    usleep(20000);
    media_destroy(media);
    CHECK(!pending->registered && !pending->pixels.data, "detached");
    media_image_release(pending);
    media_image_release(image);
    for (int i = 0; i < 4; i++) CHECK(late[i].delivered == 0, "delivered after destroy");
    for (int i = 0; i < 6; i++) free(results[i].error);
}

static void test_gpu_text_decorations(struct media *media) {
    struct media_text_style style = style_of(
        "Plain <span background=\"#1e293b\" foreground=\"#7dd3fc\">code</span> "
        "<span underline=\"single\" foreground=\"#60a5fa\">link</span> "
        "<s>removed</s>");
    style.markup = true;
    struct media_text_layout layout = {0};
    media_text_layout_update(media, &layout, &style, 1);
    size_t count = 0;
    const struct media_glyph *glyphs = media_text_glyphs(media, &layout, &count);
    CHECK(glyphs != NULL && count > 0, "markup with background/underline/strikethrough stays on GPU atlas");
    size_t solid_count = 0, glyph_count = 0;
    for (size_t i = 0; i < count; i++) {
        if (glyphs[i].solid) {
            solid_count++;
            CHECK(glyphs[i].width > 0 && glyphs[i].height > 0, "solid quad has positive size");
        } else {
            glyph_count++;
        }
    }
    /* Expect at least 3 solid quads: 1 background + 1 underline + 1 strikethrough. */
    CHECK(solid_count >= 3 && glyph_count > 10,
          "expected >=3 solid decoration quads and >10 glyphs, got %zu solid / %zu glyphs",
          solid_count, glyph_count);
    media_text_layout_finish(&layout);
}

int main(void) {
    const char *png_patterns[] = {"/usr/share/icons/hicolor/48x48/apps/*.png",
                                  "/usr/share/icons/*/48x48/*/*.png", "/usr/share/pixmaps/*.png",
                                  NULL};
    const char *svg_patterns[] = {"/usr/share/icons/hicolor/scalable/apps/*.svg",
                                  "/usr/share/icons/*/scalable/*/*.svg", NULL};
    const char *found = find_file(png_patterns);
    char *png = found ? xstrdup(found) : NULL;
    found = find_file(svg_patterns);
    char *svg = found ? xstrdup(found) : NULL;
    CHECK(png && svg, "no PNG or SVG under /usr/share/icons");

    struct media *media = media_create(NULL, NULL);
    test_text(media);
    test_typography(media);
    test_text_query(media);
    test_document(media);
    test_gpu_text_decorations(media);
    media_destroy(media);
    test_shared_layouts();
    if (png && svg) {
        test_images(png, svg);
        test_worker(png, svg);
    }
    free(png);
    free(svg);
    if (failures) {
        fprintf(stderr, "%d checks failed\n", failures);
        return 1;
    }
    printf("all media checks passed\n");
    return 0;
}
