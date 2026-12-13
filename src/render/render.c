#include "render/render.h"

#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl3.h>
#include <math.h>
#include <stdatomic.h>
#include <stdio.h>
#include <wlr/render/dmabuf.h>
#include <wlr/util/log.h>

#include "ui/instances.h"
#include "ui/shader.h"
#include "core/util.h"

/*
 * All programs share one vertex layout: homogeneous buffer position, node-local
 * position and texture coordinates. Dividing by w gives the buffer pixel, and
 * makes the local position and texture coordinates interpolate correctly under
 * perspective.
 */
static const char vertex_shader[] =
    "attribute vec3 a_position;\n"
    "attribute vec2 a_local;\n"
    "attribute vec2 a_uv;\n"
    "uniform vec2 u_viewport;\n"
    "varying vec2 v_local;\n"
    "varying vec2 v_uv;\n"
    "void main() {\n"
    "  gl_Position = vec4(a_position.xy / u_viewport * 2.0 - a_position.z, 0.0, a_position.z);\n"
    "  v_local = a_local;\n"
    "  v_uv = a_uv;\n"
    "}\n";

/*
 * Continuous corners share one metric across paints, textures, instances and
 * clipping. Normalizing the superellipse gradient keeps strokes uniform on
 * the diagonals. Project the pixel onto that normal for edge AA. The two axis
 * spans also bound coverage when opposite edges fall inside a single pixel.
 */
#define BOX_GLSL                                                                                   \
    "#define STAGE_BOX_GLSL\n"                                                                     \
    "float stage_box_exponent(vec2 hs, float r) {\n"                                               \
    "  float roundness = r / max(min(hs.x, hs.y), 1e-6);\n"                                        \
    "  return mix(2.8, 2.0, smoothstep(0.65, 1.0, roundness));\n"                                  \
    "}\n"                                                                                          \
    "vec3 stage_box_edge(vec2 point, vec2 hs, float corner) {\n"                                   \
    "  float r = max(0.0, min(corner, min(hs.x, hs.y)));\n"                                        \
    "  vec2 q = abs(point) - hs + r;\n"                                                            \
    "  if (min(q.x, q.y) <= 0.0) {\n"                                                              \
    "    vec2 side = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);\n"                               \
    "    return vec3(sign(point) * side, max(q.x, q.y) - r);\n"                                    \
    "  }\n"                                                                                        \
    "  float p = stage_box_exponent(hs, r);\n"                                                     \
    "  vec2 terms = pow(q, vec2(p));\n"                                                            \
    "  float sum = max(terms.x + terms.y, 1e-20);\n"                                               \
    "  float reach = pow(sum, 1.0 / p);\n"                                                         \
    "  vec2 gradient = sign(point) * (terms / sum) * (reach / q);\n"                               \
    "  return vec3(gradient, reach - r) / max(length(gradient), 1e-6);\n"                          \
    "}\n"                                                                                          \
    "float stage_box_distance(vec2 point, vec2 hs, float corner) {\n"                              \
    "  return stage_box_edge(point, hs, corner).z;\n"                                              \
    "}\n"                                                                                          \
    "#ifdef GL_OES_standard_derivatives\n"                                                         \
    "#define stage_delta(p, x, y, w) mat2(dFdx(p), dFdy(p))\n"                                     \
    "#else\n"                                                                                      \
    "uniform vec4 u_local_x, u_local_y, u_local_w;\n"                                              \
    "mat2 stage_delta(vec2 point, vec4 x, vec4 y, vec4 w) {\n"                                     \
    "  vec3 pos = vec3(gl_FragCoord.xy, 1.0);\n"                                                   \
    "  float depth = max(dot(w.xyz, pos), 1e-6);\n"                                                \
    "  vec2 local = vec2(dot(x.xyz, pos), dot(y.xyz, pos)) / depth;\n"                             \
    "  return mat2(vec2(x.x, y.x) - local * w.x, vec2(x.y, y.y) - local * w.y) / depth;\n"         \
    "}\n"                                                                                          \
    "#endif\n"                                                                                     \
    "#define stage_local_delta(p) stage_delta(p, u_local_x, u_local_y, u_local_w)\n"               \
    "vec2 stage_shape_layers(vec2 point, vec2 hs, float corner, float stroke, mat2 delta) {\n"     \
    "  vec2 dx = delta[0], dy = delta[1];\n"                                                       \
    "  vec2 footprint = max(sqrt(dx * dx + dy * dy), vec2(1e-6));\n"                               \
    "  vec2 dist = hs - abs(point);\n"                                                             \
    "  vec2 inset = vec2(0.0, max(stroke, 0.0));\n"                                                \
    "  vec2 xc = min(0.5 + (dist.x - inset) / footprint.x, 2.0 * (hs.x - inset) / footprint.x);\n" \
    "  vec2 yc = min(0.5 + (dist.y - inset) / footprint.y, 2.0 * (hs.y - inset) / footprint.y);\n" \
    "  vec2 coverage = clamp(xc, 0.0, 1.0) * clamp(yc, 0.0, 1.0);\n"                               \
    "  if (corner > 0.0 && max(dist.x, dist.y) < min(corner, min(hs.x, hs.y))) {\n"                \
    "    vec3 edge = stage_box_edge(point, hs, corner);\n"                                         \
    "    float width = max(length(vec2(dot(edge.xy, dx), dot(edge.xy, dy))), 1e-6);\n"             \
    "    coverage = min(coverage, max(0.5 - (edge.z + inset) / width, 0.0));\n"                    \
    "  }\n"                                                                                        \
    "  return coverage;\n"                                                                         \
    "}\n"                                                                                          \
    "float stage_shape_coverage(vec2 point, vec2 hs, float corner) {\n"                            \
    "  return stage_shape_layers(point, hs, corner, 0.0, stage_local_delta(point)).x;\n"           \
    "}\n"

/* Each inverse takes window coordinates into the ancestor's local plane.
 * The last column packs its half-width, half-height and corner radius.
 * Common clips stay analytic. Longer chains are intersected into a mask. */
#define CLIP_PAIR_GLSL                                                                             \
    "uniform vec4 u_clip_x, u_clip_y, u_clip_w;\n"                                                 \
    "uniform vec4 u_clip_x2, u_clip_y2, u_clip_w2;\n"                                              \
    "uniform float u_clip_count;\n"                                                                \
    "float stage_clip_one(vec4 x, vec4 y, vec4 w) {\n"                                             \
    "  vec3 p = vec3(gl_FragCoord.xy, 1.0);\n"                                                     \
    "  float depth = dot(w.xyz, p);\n"                                                             \
    "  vec2 hs = vec2(x.w, y.w);\n"                                                                \
    "  vec2 local = vec2(dot(x.xyz, p), dot(y.xyz, p)) / max(depth, 1e-6);\n"                      \
    "  mat2 delta = stage_delta(local, x, y, w);\n"                                                \
    "  float coverage = stage_shape_layers(local - hs, hs, w.w, 0.0, delta).x;\n"                  \
    "  return depth >= 1e-6 ? coverage : 0.0;\n"                                                   \
    "}\n"                                                                                          \
    "float stage_clip_pair() {\n"                                                                  \
    "  float a = stage_clip_one(u_clip_x, u_clip_y, u_clip_w);\n"                                  \
    "  if (u_clip_count > 1.5) a = min(a, stage_clip_one(u_clip_x2, u_clip_y2, u_clip_w2));\n"     \
    "  return a;\n"                                                                                \
    "}\n"

static const char clip_fragment[] = "precision highp float;\n" BOX_GLSL CLIP_PAIR_GLSL
                                    "void main() { gl_FragColor = vec4(stage_clip_pair()); }\n";

#define CLIP_SAMPLE_GLSL                                                                           \
    "uniform sampler2D u_clip_texture;\n"                                                          \
    "uniform vec4 u_clip_area;\n"                                                                  \
    "float stage_round_clip() {\n"                                                                 \
    "  if (u_clip_count == 0.0) return 1.0;\n"                                                     \
    "  if (u_clip_count > 0.0) return stage_clip_pair();\n"                                        \
    "  vec2 uv = (gl_FragCoord.xy - u_clip_area.xy) * u_clip_area.zw;\n"                           \
    "  if (any(lessThanEqual(uv, vec2(0.0)))) return 0.0;\n"                                       \
    "  if (any(greaterThanEqual(uv, vec2(1.0)))) return 0.0;\n"                                    \
    "  return texture2D(u_clip_texture, uv).a;\n"                                                  \
    "}\n"

#define ROUND_CLIP_GLSL BOX_GLSL CLIP_PAIR_GLSL CLIP_SAMPLE_GLSL

/*
 * Textures. Drawn small, a texture is box filtered over one output pixel's
 * footprint. Only the mask box's own corners are rounded; popups outside it are
 * untouched. A filter recolors each texel before the mask applies.
 */
static const char texture_prelude[] =
    "precision highp float;\n"
    "varying vec2 v_local;\n"
    "varying vec2 v_uv;\n"
    "uniform float u_opacity;\n"
    "uniform float u_has_alpha;\n"
    "uniform vec4 u_mask;\n"
    "uniform float u_mask_radius;\n"
    "uniform vec2 u_mask_clip;\n"
    "uniform vec4 u_cut;\n"
    "uniform float pixel;\n"
    "uniform vec2 u_filter_x;\n"
    "uniform vec2 u_filter_y;\n"
    "uniform vec2 u_taps;\n"
    "uniform vec4 u_uv_bounds;\n" ROUND_CLIP_GLSL "vec4 stage_sample(vec2 uv) {\n"
    "  if (u_taps.x <= 1.0 && u_taps.y <= 1.0)\n"
    "    return texture2D(u_texture, clamp(uv, u_uv_bounds.xy, u_uv_bounds.zw));\n"
    "  vec4 sum = vec4(0.0);\n"
    "  for (int y = 0; y < 6; ++y) {\n"
    "    if (float(y) >= u_taps.y) break;\n"
    "    for (int x = 0; x < 6; ++x) {\n"
    "      if (float(x) >= u_taps.x) break;\n"
    "      vec2 offset = u_filter_x * ((float(x) + 0.5) / u_taps.x - 0.5)\n"
    "                  + u_filter_y * ((float(y) + 0.5) / u_taps.y - 0.5);\n"
    "      sum += texture2D(u_texture, clamp(uv + offset, u_uv_bounds.xy, u_uv_bounds.zw));\n"
    "    }\n"
    "  }\n"
    "  return sum / (u_taps.x * u_taps.y);\n"
    "}\n";

static const char texture_main[] =
    "void main() {\n"
    "  vec4 color = stage_sample(v_uv);\n"
    "  color.a = mix(1.0, color.a, u_has_alpha);\n"
    "  STAGE_FILTER\n"
    "  float coverage = 1.0;\n"
    "  vec2 half_size = u_mask.zw * 0.5;\n"
    "  vec2 point = v_local - u_mask.xy - half_size;\n"
    "  if (u_mask_radius > 0.0) {\n"
    "    float mask = stage_shape_coverage(point, half_size, u_mask_radius);\n"
    "    if (u_mask_clip.y > 0.5 || all(lessThanEqual(abs(point), half_size))) coverage = mask;\n"
    "  }\n"
    "  if (u_mask_clip.x > 0.5) {\n"
    "    vec2 cut_half = u_cut.zw * 0.5;\n"
    "    vec2 cut_point = v_local - u_cut.xy - cut_half;\n"
    "    coverage = min(coverage, stage_shape_coverage(cut_point, cut_half, 0.0));\n"
    "  }\n"
    "  gl_FragColor = color * (u_opacity * min(coverage, stage_round_clip()));\n"
    "}\n";

/*
 * Glyphs from the atlas: a white glyph tinted by the text's premultiplied color with
 * perceptual sRGB gamma stem contrast (dark ink gets slightly thinned to prevent sRGB
 * over-darkening, light ink gets slightly boosted to prevent sRGB thinning), or a colored
 * glyph (emoji) faded by its alpha.
 */
static const char glyph_vertex_shader[] =
    "attribute vec3 a_position;\n"
    "attribute vec2 a_uv;\n"
    "attribute vec4 a_color;\n"
    "attribute float a_tint;\n"
    "uniform vec2 u_viewport;\n"
    "varying vec2 v_uv;\n"
    "varying vec4 v_color;\n"
    "varying float v_tint;\n"
    "void main() {\n"
    "  gl_Position = vec4(a_position.xy / u_viewport * 2.0 - a_position.z, 0.0, a_position.z);\n"
    "  v_uv = a_uv;\n"
    "  v_color = a_color;\n"
    "  v_tint = a_tint;\n"
    "}\n";

static const char glyph_fragment[] =
    "precision highp float;\n"
    "varying vec2 v_uv;\n"
    "varying vec4 v_color;\n"
    "varying float v_tint;\n"
    "uniform sampler2D u_texture;\n"
    "uniform vec4 u_coverage;\n" ROUND_CLIP_GLSL "void main() {\n"
    "  float clip = stage_round_clip();\n"
    "  if (v_tint < 0.0) {\n"
    "    gl_FragColor = v_color * clip;\n"
    "    return;\n"
    "  }\n"
    "  vec4 texel = texture2D(u_texture, v_uv);\n"
    "  if (v_tint > 0.0) {\n"
    "    float alpha = max(v_color.a, 1e-4);\n"
    "    vec3 rgb = v_color.rgb / alpha;\n"
    "    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));\n"
    "    float gamma = mix(1.20, 0.82, luma) / v_tint;\n"
    "    float cov = pow(clamp(dot(texel, u_coverage), 0.0, 1.0), gamma);\n"
    "    gl_FragColor = v_color * (cov * clip);\n"
    "  } else {\n"
    "    gl_FragColor = texel * (v_color.a * clip);\n"
    "  }\n"
    "}\n";

/*
 * Hardware-instanced rounded SDF quads: one unit quad + persistent per-instance VBO
 * (a_rect, a_fill, a_style) drawn via glDrawElementsInstanced. Evaluates crisp
 * zoom-invariant anti-aliased rounded corners, hairline borders, and optional
 * GPU-side independent color breathing with zero CPU vertex writes per frame.
 */
static const char instanced_vertex_shader[] =
    "attribute vec2 a_corner;\n"
    "attribute vec4 a_rect;\n"
    "attribute vec4 a_fill;\n"
    "attribute vec4 a_style;\n"
    "uniform vec2 u_viewport;\n"
    "uniform vec4 u_row_x;\n"
    "uniform vec4 u_row_y;\n"
    "uniform vec4 u_row_w;\n"
    "uniform float u_pad;\n"
    "uniform float time;\n"
    "uniform float u_pulse;\n"
    "varying vec2 v_local;\n"
    "varying vec2 v_size;\n"
    "varying vec4 v_fill;\n"
    "varying vec2 v_style;\n"
    "void main() {\n"
    "  float pad = u_pad;\n"
    "  vec2 sz = max(a_rect.zw, vec2(0.0));\n"
    "  vec2 loc = mix(vec2(-pad), sz + vec2(pad), a_corner);\n"
    "  vec3 pt = vec3(a_rect.xy + loc, 1.0);\n"
    "  vec3 pos = vec3(dot(u_row_x.xyz, pt), dot(u_row_y.xyz, pt), dot(u_row_w.xyz, pt));\n"
    "  gl_Position = vec4(pos.xy / u_viewport * 2.0 - pos.z, 0.0, pos.z);\n"
    "  v_local = loc;\n"
    "  v_size = sz;\n"
    "  vec3 rgb = a_fill.rgb;\n"
    "  if (u_pulse > 0.0) {\n"
    "    float breath = 0.5 + 0.5 * sin(time * u_pulse + a_style.z);\n"
    "    float shift = 0.5 + 0.5 * sin(time * (u_pulse * 0.63) + a_style.z * 1.4 + a_style.w * "
    "6.28318);\n"
    "    vec3 alt = mix(rgb.bgr, vec3(rgb.g, rgb.b, rgb.r), 0.5) * 0.90 + vec3(0.06);\n"
    "    rgb = clamp(mix(rgb, alt, shift * 0.24) * mix(0.84, 1.18, breath), 0.0, 1.0);\n"
    "  }\n"
    "  v_fill = vec4(rgb, a_fill.a);\n"
    "  v_style = a_style.xy;\n"
    "}\n";

static const char instanced_fragment_shader[] =
    "precision highp float;\n"
    "varying vec2 v_local;\n"
    "varying vec2 v_size;\n"
    "varying vec4 v_fill;\n"
    "varying vec2 v_style;\n"
    "uniform float u_opacity;\n"
    "uniform vec4 u_border_color;\n" ROUND_CLIP_GLSL "void main() {\n"
    "  vec2 hs = v_size * 0.5;\n"
    "  vec2 p = v_local - hs;\n"
    "  vec2 cov = stage_shape_layers(p, hs, v_style.x, v_style.y, stage_local_delta(p));\n"
    "  cov = min(cov, vec2(stage_round_clip()));\n"
    "  vec4 fill = vec4(v_fill.rgb * v_fill.a, v_fill.a);\n"
    "  vec4 edge = vec4(u_border_color.rgb * u_border_color.a, u_border_color.a);\n"
    "  gl_FragColor = (fill * cov.y + edge * (cov.x - cov.y)) * u_opacity;\n"
    "}\n";

/*
 * Dual Kawase blur (Bjørge, "Bandwidth-Efficient Rendering", 2015): each
 * downsample halves the image, each upsample doubles it back, and the passes
 * sample between texels so a few taps give a wide, smooth kernel.
 */
#define BLUR_SAMPLING                                                                              \
    "precision highp float;\n"                                                                     \
    "varying vec2 v_uv;\n"                                                                         \
    "uniform sampler2D u_texture;\n"                                                               \
    "uniform vec2 u_offset;\n"                                                                     \
    "uniform vec4 u_bounds;\n"                                                                     \
    "vec4 at(vec2 uv) { return texture2D(u_texture, clamp(uv, u_bounds.xy, u_bounds.zw)); }\n"

static const char blur_down_fragment[] =
    BLUR_SAMPLING "void main() {\n"
                  "  vec4 sum = at(v_uv) * 4.0;\n"
                  "  sum += at(v_uv - u_offset);\n"
                  "  sum += at(v_uv + u_offset);\n"
                  "  sum += at(v_uv + vec2(u_offset.x, -u_offset.y));\n"
                  "  sum += at(v_uv - vec2(u_offset.x, -u_offset.y));\n"
                  "  gl_FragColor = sum / 8.0;\n"
                  "}\n";

static const char blur_up_fragment[] =
    BLUR_SAMPLING "void main() {\n"
                  "  vec4 sum = at(v_uv + vec2(-u_offset.x * 2.0, 0.0));\n"
                  "  sum += at(v_uv + vec2(-u_offset.x, u_offset.y)) * 2.0;\n"
                  "  sum += at(v_uv + vec2(0.0, u_offset.y * 2.0));\n"
                  "  sum += at(v_uv + vec2(u_offset.x, u_offset.y)) * 2.0;\n"
                  "  sum += at(v_uv + vec2(u_offset.x * 2.0, 0.0));\n"
                  "  sum += at(v_uv + vec2(u_offset.x, -u_offset.y)) * 2.0;\n"
                  "  sum += at(v_uv + vec2(0.0, -u_offset.y * 2.0));\n"
                  "  sum += at(v_uv + vec2(-u_offset.x, -u_offset.y)) * 2.0;\n"
                  "  gl_FragColor = sum / 12.0;\n"
                  "}\n";

/*
 * What paints and effects see. POSITION, SIZE, RADIUS, PIXEL and POINTER are in
 * the node's local units; colors are premultiplied, as the shader returns them.
 * Pixels read from a target, the effect's content or a backdrop, are found
 * through the rows of the transform to buffer pixels. A batched paint (below)
 * gets its per-draw values as varyings instead of uniforms.
 */
static const char director_prelude[] = "precision highp float;\n"
                                       "varying vec2 v_local;\n"
                                       "%s float u_opacity;\n"
                                       "%s float pixel;\n"
                                       ROUND_CLIP_GLSL;

/* Box paints describe coverage within the visible part of the pixel. This
 * makes coincident geometric edges intersect once (min) while preserving
 * ordinary multiplication of color alpha, node opacity and clip coverage. */
static const char paint_geometry[] =
    "float stage_visible = 1.0;\n"
    "vec2 stage_box_layers(vec2 point, vec2 hs, float corner, float stroke, float unit) {\n"
    "  vec2 shape = stage_shape_layers(point, hs, corner, stroke, stage_local_delta(point));\n"
    "  return min(shape / max(stage_visible, 1e-6), 1.0);\n"
    "}\n"
    "float stage_box_coverage(vec2 point, vec2 hs, float corner, float unit) {\n"
    "  return stage_box_layers(point, hs, corner, 0.0, unit).x;\n"
    "}\n";

static const char read_prelude[] =
    "uniform vec4 u_row_x;\n"
    "uniform vec4 u_row_y;\n"
    "uniform vec4 u_row_w;\n"
    "uniform vec2 u_read_offset;\n"
    "uniform vec2 u_read_size;\n"
    "uniform vec4 u_read_area;\n"
    "vec2 stage_uv(vec2 position) {\n"
    "  vec3 point = vec3(position, 1.0);\n"
    "  vec2 buffer = vec2(dot(u_row_x.xyz, point), dot(u_row_y.xyz, point))\n"
    "                / dot(u_row_w.xyz, point);\n"
    "  return clamp((buffer - u_read_offset) / u_read_size, u_read_area.xy, u_read_area.zw);\n"
    "}\n";

/* What an effect draws through while its own program builds, or failed. */
static const struct shader passthrough_effect = {
    .stage = STAGE_EFFECT,
    .source = "vec4 effect(vec2 position) { return content(position); }",
    .backdrop_blur = -1,
};

/* Seconds a frame may spend on work it could leave to later frames. */
#define SPARE_TIME 0.003
/* Seconds of drawing after which commands recorded so far go to the GPU. */
#define SUBMIT_INTERVAL 0.001
/* Pixels a surface's smaller side needs for drawing it small to be worth a mipmap. */
#define MIPMAP_MINIMUM 64
/* Effect targets come in sizes stepped by this, so a moving effect keeps reusing one. */
#define EFFECT_TARGET_STEP 256
/* Seconds a pooled target is kept unused. */
#define TARGET_LINGER 2
/*
 * The first use of a new output-sized target costs the driver several milliseconds, for its
 * memory, in the frame that starts an effect; and on a desktop effects come seconds apart.
 * So the targets that make the next effect's first frame cheap stay at rest past
 * TARGET_LINGER: the largest effect target of each role outside any other effect, and the
 * blur chains, for TARGET_REST seconds unused (dropped sooner when an output changes,
 * render_drop_resting), within TARGET_REST_BYTES. At 1920x1200 that is at most two
 * 2048x1280 targets (10 MB each) and a 12 MB blur chain; the cap leaves room for one 4K
 * output's content target and chain but not much more.
 */
#define TARGET_REST RENDER_TARGET_REST
#define TARGET_REST_BYTES (48u << 20)
#define MAX_BLUR_PASSES 5
/* Vertices of the most triangles one draw takes: a ring's eight. */
#define MAX_VERTICES 24
#define ATLAS_SIZE RENDER_ATLAS_SIZE
#define ATLAS_PAGES RENDER_ATLAS_PAGES
/* Floats a glyph's vertex holds: buffer position, atlas coordinates, color and tint. */
#define GLYPH_STRIDE 10
/* Floats a batch of paints holds before it is drawn: 4 MB. */
#define BATCH_FLOATS (1 << 20)
/* Max quads per single indexed glDrawElements call (65536 vertices fit in GL_UNSIGNED_SHORT). */
#define BATCH_QUAD_INDEX_MAX 16384
/* Buffer pixels a paint covers at most to be batched. Batching up to 2048x2048 keeps cards,
 * tables, code blocks, panels, buttons, and borders inside one batched GPU shader program
 * without glUseProgram / uniform-upload ping-pong. */
#define BATCH_PIXELS (2048 * 2048)
/* Floats of a batch above which it is drawn from a buffer rather than client memory: 32 KB. */
#define BATCH_CLIENT_FLOATS 8192
/* What a batched paint's vertex holds beyond its values: buffer position and local position. */
#define BATCH_GEOMETRY 5
/* Values one draw of a batched paint passes per vertex: what the prelude declares and
 * every uniform, whole vec4 attributes. */
#define BATCH_INPUTS_MAX (UNIFORMS_MAX + 6)
#define BATCH_COMPONENTS_MAX (SHADER_COMPONENTS_MAX + 4 * 6)

enum uniform {
    U_VIEWPORT,
    U_OPACITY,
    U_SIZE,
    U_RADIUS,
    U_PIXEL,
    U_TIME,
    U_POINTER,
    U_HAS_ALPHA,
    U_MASK,
    U_MASK_RADIUS,
    U_MASK_CLIP,
    U_CUT,
    U_FILTER_X,
    U_FILTER_Y,
    U_TAPS,
    U_UV_BOUNDS,
    U_COVERAGE,
    U_OFFSET,
    U_BOUNDS,
    U_ROW_X,
    U_ROW_Y,
    U_ROW_W,
    U_READ_OFFSET,
    U_READ_SIZE,
    U_READ_AREA,
    U_BACKDROP,
    U_TO_OUTPUT_X,
    U_TO_OUTPUT_Y,
    U_TO_OUTPUT_W,
    U_FROM_OUTPUT_X,
    U_FROM_OUTPUT_Y,
    U_FROM_OUTPUT_W,
    U_OUTPUT_SIZE,
    U_CLIP_X,
    U_CLIP_Y,
    U_CLIP_W,
    U_CLIP_X2,
    U_CLIP_Y2,
    U_CLIP_W2,
    U_CLIP_COUNT,
    U_CLIP_TEXTURE,
    U_CLIP_AREA,
    U_LOCAL_X,
    U_LOCAL_Y,
    U_LOCAL_W,
    U_PAD,
    U_PULSE,
    U_BORDER_COLOR,
    UNIFORM_COUNT,
};

static const char *const uniform_names[UNIFORM_COUNT] = {
    [U_VIEWPORT] = "u_viewport",
    [U_OPACITY] = "u_opacity",
    [U_SIZE] = "size",
    [U_RADIUS] = "radius",
    [U_PIXEL] = "pixel",
    [U_TIME] = "time",
    [U_POINTER] = "pointer",
    [U_HAS_ALPHA] = "u_has_alpha",
    [U_MASK] = "u_mask",
    [U_MASK_RADIUS] = "u_mask_radius",
    [U_MASK_CLIP] = "u_mask_clip",
    [U_CUT] = "u_cut",
    [U_FILTER_X] = "u_filter_x",
    [U_FILTER_Y] = "u_filter_y",
    [U_TAPS] = "u_taps",
    [U_UV_BOUNDS] = "u_uv_bounds",
    [U_COVERAGE] = "u_coverage",
    [U_OFFSET] = "u_offset",
    [U_BOUNDS] = "u_bounds",
    [U_ROW_X] = "u_row_x",
    [U_ROW_Y] = "u_row_y",
    [U_ROW_W] = "u_row_w",
    [U_READ_OFFSET] = "u_read_offset",
    [U_READ_SIZE] = "u_read_size",
    [U_READ_AREA] = "u_read_area",
    [U_BACKDROP] = "u_backdrop",
    [U_TO_OUTPUT_X] = "stage_to_output_x",
    [U_TO_OUTPUT_Y] = "stage_to_output_y",
    [U_TO_OUTPUT_W] = "stage_to_output_w",
    [U_FROM_OUTPUT_X] = "stage_from_output_x",
    [U_FROM_OUTPUT_Y] = "stage_from_output_y",
    [U_FROM_OUTPUT_W] = "stage_from_output_w",
    [U_OUTPUT_SIZE] = "output_size",
    [U_CLIP_X] = "u_clip_x",
    [U_CLIP_Y] = "u_clip_y",
    [U_CLIP_W] = "u_clip_w",
    [U_CLIP_X2] = "u_clip_x2",
    [U_CLIP_Y2] = "u_clip_y2",
    [U_CLIP_W2] = "u_clip_w2",
    [U_CLIP_COUNT] = "u_clip_count",
    [U_CLIP_TEXTURE] = "u_clip_texture",
    [U_CLIP_AREA] = "u_clip_area",
    [U_LOCAL_X] = "u_local_x",
    [U_LOCAL_Y] = "u_local_y",
    [U_LOCAL_W] = "u_local_w",
    [U_PAD] = "u_pad",
    [U_PULSE] = "u_pulse",
    [U_BORDER_COLOR] = "u_border_color",
};

/*
 * A linked program, the locations of the uniforms it declares (-1 for the
 * rest), and what each holds where SET has its bit: a draw sends only values
 * that changed, and many draws of one frame mostly repeat them.
 */
struct program {
    GLuint handle;
    GLint at[UNIFORM_COUNT];
    uint64_t set;
    float held[UNIFORM_COUNT][4];
};

/* A slot's cached object, kept sorted by slot. */
struct slot_entry {
    uint64_t slot;
    void *value;
};

/* A client surface's half-size copy with mip levels, for drawing it small. */
struct mipmap {
    struct render_target *target;
    /* The source and generation the copy was made from. */
    const void *source;
    uint64_t generation;
    double used;
};

/* Render targets halving in size, for blurring a WIDTH x HEIGHT buffer. */
struct blur_chain {
    int width, height, count;
    struct render_target *levels[MAX_BLUR_PASSES + 1];
    double used;
};

struct effect_target {
    int width, height, depth;
    enum render_effect_role role;
    struct render_target *target;
    double used;
};

/* A program being built: compiling and linking run on the driver's threads where it
 * has them, and nothing waits for them until the program is used. */
struct build {
    GLuint program, vertex, fragment;
};

/* A program running a director's shader, and what its own uniforms hold. */
struct shaded {
    struct program program;
    /* Building until unset; then the program, or why it failed. */
    struct build build;
    char *error;
    GLint locations[UNIFORMS_MAX];
    bool primed;
    float held[SHADER_COMPONENTS_MAX];
};

/*
 * Where a batched paint's per-draw values lie in its vertices: input I, COUNT[I]
 * components from SOURCE[I] of the values a draw gathers (opacity, pixel, size,
 * radius, pointer, then the uniforms flattened), at OFFSET[I] of COMPONENTS, whole
 * vec4s. Wider inputs come first, so none straddles two vec4s.
 */
struct batch_layout {
    int count;
    char names[BATCH_INPUTS_MAX][33];
    int counts[BATCH_INPUTS_MAX], sources[BATCH_INPUTS_MAX], offsets[BATCH_INPUTS_MAX];
    int components;
};

/* An output buffer as a framebuffer: its dma-buf imported as an image backing a renderbuffer. */
struct buffer_target {
    const void *key;
    EGLImageKHR image;
    GLuint renderbuffer, framebuffer;
};

struct atlas_page {
    GLuint texture;
};

struct instance_vbo {
    GLuint vbo;
    uint64_t generation;
    uint32_t count;
    double used;
};

typedef void (*draw_elements_instanced_fn)(GLenum mode, GLsizei count, GLenum type,
                                           const void *indices, GLsizei instancecount);
typedef void (*vertex_attrib_divisor_fn)(GLuint index, GLuint divisor);

enum batch_kind {
    BATCH_PAINTS,
    BATCH_GLYPHS,
    BATCH_INSTANCES,
};

struct render_shader {
    const struct shader *shader;
    /* A paint's or effect's program; a filter's over ordinary textures, then over
     * external images, made on first use. */
    struct shaded *programs[2];
    /* A paint reading neither its backdrop, its output nor its clock, whose values fit
     * the driver's attributes and varyings, also has BATCH_PROGRAM, taking them per
     * vertex: small draws of it back to back go to the GPU as one. Laid out with its
     * program, on first use. */
    bool batched;
    struct batch_layout layout;
    struct shaded *batch_program;
    /* Its paint's or effect's program built and linked: what the scene may rely on.
     * Programs start building as the shader is defined (render_shader_start), or else on
     * first use, where the drawing happens. */
    atomic_bool usable;
    /* PROGRAMS that a draw has asked for: the first ask waits for its build (first_use). */
    bool asked[2];
};

struct renderer {
    struct program texture, external, blur_down, blur_up;
    struct shaded *passthrough;
    /* The program in use, while a frame draws. */
    GLuint current;
    /* The driver builds programs on threads of its own (KHR_parallel_shader_compile). */
    bool parallel_compile;
    /* Work around freedreno tiled GMEM flushes on mid-pass commands. */
    bool is_freedreno;
    /* The driver's vertex attributes and varying vectors, which batched paints must fit. */
    GLint max_attributes, max_varyings;
    float vertices[MAX_VERTICES * 7];
    int viewport_width, viewport_height;
    /* Buffer pixel of the bound target's first pixel: nonzero inside an effect's content. */
    int origin_x, origin_y;
    /* Buffer-space scissor of the damage rectangle being repainted. */
    int scissor[4];
    struct render_clip clip;
    struct program clip_program;
    bool blend_min, gles3;
    int effect_depth;
    struct vec rasters, mipmaps; /* struct slot_entry */
    struct vec blur_chains;      /* struct blur_chain */
    struct vec effect_targets;   /* struct effect_target */
    struct render_target *upload_scratch;
    /* Targets last used before this may not rest (render_drop_resting). */
    double rest_since;
    /* Seconds this frame may still spend on work that could come later. */
    double spare;
    /* When drawing last handed its commands to the GPU. */
    double submitted_at;
    /* Paints of one program, glyphs of one atlas page, or expanded instances not yet sent:
     * VERTICES of STRIDE floats in BATCH, which holds CAPACITY. Anything else that draws
     * or changes GL state sends them first (flush_batch). */
    enum batch_kind batch_kind;
    struct shaded *batch_shaded;
    int batch_page;
    int batch_lcd; /* coverage order of an indexed glyph batch, or 0 for grayscale */
    int batch_vertices, batch_stride;
    bool batch_indexed;
    bool attrs_unbatched;
    float *batch;
    size_t batch_capacity;
    /* The buffer a batch is drawn from: one copy, where client arrays are copied per attribute. */
    GLuint batch_buffer;
    /* Shared static GL_ELEMENT_ARRAY_BUFFER for 4-vertex indexed quads (cuts vertex bandwidth 33%). */
    GLuint quad_ebo;
    /* The glScissor box last set, valid while SCISSOR_SET. */
    int gl_scissor[4];
    bool scissor_set;
    /* Framebuffers drawing into output buffers, imported once each (struct buffer_target). */
    struct vec buffer_targets;
    /* Glyphs: the program drawing them, and the atlas pages' textures. */
    struct program glyph_program;
    struct atlas_page pages[ATLAS_PAGES];
    int page_count;
    /* Hardware-instanced quads: program, shared unit quad, and persistent per-slot VBOs. */
    struct program instanced_program;
    GLuint unit_quad_vbo;
    struct vec instance_vbos; /* struct slot_entry -> struct instance_vbo * */
    draw_elements_instanced_fn draw_elements_instanced;
    vertex_attrib_divisor_fn vertex_attrib_divisor;
};

const double RENDER_FULL_UV[8] = {0, 0, 1, 0, 0, 1, 1, 1};

/* Programs. */

static void object_log(GLuint object, bool program, struct strbuf *out) {
    GLint length = 0;
    if (program) {
        glGetProgramiv(object, GL_INFO_LOG_LENGTH, &length);
    } else {
        glGetShaderiv(object, GL_INFO_LOG_LENGTH, &length);
    }
    char *log = xcalloc((size_t)MAX(length, 1), 1);
    GLsizei written = 0;
    if (program) {
        glGetProgramInfoLog(object, MAX(length, 1), &written, log);
    } else {
        glGetShaderInfoLog(object, MAX(length, 1), &written, log);
    }
    /* Logs end in a newline the message does not need. */
    while (written > 0 && (log[written - 1] == '\n' || log[written - 1] == '\0')) written--;
    strbuf_append(out, log, (size_t)MAX(written, 0));
    free(log);
}

static GLuint start_shader(GLenum kind, const char *source) {
    GLuint shader = glCreateShader(kind);
    const char *derivatives = "#ifdef GL_OES_standard_derivatives\n"
                              "#extension GL_OES_standard_derivatives : enable\n"
                              "#endif\n";
    const char *parts[] = {kind == GL_FRAGMENT_SHADER ? derivatives : "", source};
    glShaderSource(shader, 2, parts, NULL);
    glCompileShader(shader);
    return shader;
}

/* Start building a program of VERTEX and FRAGMENT whose attributes NAMES, a NULL-ended
 * list, take locations 0, 1, 2... */
static struct build start_program(const char *vertex, const char *fragment,
                                  const char *const *names) {
    struct build build = {glCreateProgram(), start_shader(GL_VERTEX_SHADER, vertex),
                          start_shader(GL_FRAGMENT_SHADER, fragment)};
    glAttachShader(build.program, build.vertex);
    glAttachShader(build.program, build.fragment);
    for (GLuint i = 0; names[i]; i++) glBindAttribLocation(build.program, i, names[i]);
    glLinkProgram(build.program);
    return build;
}

/* What the shared vertex shader reads. */
static const char *const shared_attributes[] = {"a_position", "a_local", "a_uv", NULL};

/* Start building a program of the shared vertex shader and FRAGMENT. */
static struct build start_shared(const char *fragment) {
    return start_program(vertex_shader, fragment, shared_attributes);
}

/* Finish BUILD into OUT, waiting for it if need be; false with ERROR filled. */
static bool finish_program(struct build *build, struct program *out, struct strbuf *error) {
    GLint status = 0;
    bool ok = true;
    GLuint shaders[] = {build->vertex, build->fragment};
    for (int i = 0; i < 2 && ok; i++) {
        glGetShaderiv(shaders[i], GL_COMPILE_STATUS, &status);
        if (!status) {
            strbuf_puts(error, "Shader compilation failed: ");
            object_log(shaders[i], false, error);
            ok = false;
        }
    }
    if (ok) {
        glGetProgramiv(build->program, GL_LINK_STATUS, &status);
        if (!status) {
            strbuf_puts(error, "Program link failed: ");
            object_log(build->program, true, error);
            ok = false;
        }
    }
    glDeleteShader(build->vertex);
    glDeleteShader(build->fragment);
    if (!ok) {
        glDeleteProgram(build->program);
    } else {
        *out = (struct program){.handle = build->program};
        for (int i = 0; i < UNIFORM_COUNT; i++)
            out->at[i] = glGetUniformLocation(out->handle, uniform_names[i]);
    }
    *build = (struct build){0};
    return ok;
}

static void abandon_build(struct build *build) {
    if (!build->program) return;
    glDeleteShader(build->vertex);
    glDeleteShader(build->fragment);
    glDeleteProgram(build->program);
    *build = (struct build){0};
}

static void destroy_program(struct program *program) {
    if (program->handle) glDeleteProgram(program->handle);
    program->handle = 0;
}

/* Whether BUILD can be finished without waiting. */
static bool build_ready(const struct renderer *renderer, const struct build *build) {
    if (!renderer->parallel_compile) return true;
    GLint done = 0;
    glGetProgramiv(build->program, GL_COMPLETION_STATUS_KHR, &done);
    return done;
}

/* Set uniform U to N VALUES, unless it holds them already. */
static void set_uniform(struct program *p, enum uniform u, int n, const float *values) {
    GLint at = p->at[u];
    if (at < 0) return;
    uint64_t bit = 1ull << u;
    if ((p->set & bit) && !memcmp(p->held[u], values, n * sizeof *values)) return;
    p->set |= bit;
    memcpy(p->held[u], values, n * sizeof *values);
    switch (n) {
    case 1: glUniform1fv(at, 1, values); break;
    case 2: glUniform2fv(at, 1, values); break;
    case 4: glUniform4fv(at, 1, values); break;
    }
}

static void set_1f(struct program *p, enum uniform u, double x) {
    set_uniform(p, u, 1, (float[]){(float)x});
}

static void set_2f(struct program *p, enum uniform u, double x, double y) {
    set_uniform(p, u, 2, (float[]){(float)x, (float)y});
}

static void set_4f(struct program *p, enum uniform u, double x, double y, double z, double w) {
    set_uniform(p, u, 4, (float[]){(float)x, (float)y, (float)z, (float)w});
}

/* Set M's rows in the vec4 uniforms u_row_x, u_row_y and u_row_w. */
static void set_rows(struct program *p, struct mat3 m) {
    set_4f(p, U_ROW_X, m.a, m.c, m.e, 0);
    set_4f(p, U_ROW_Y, m.b, m.d, m.f, 0);
    set_4f(p, U_ROW_W, m.g, m.h, m.i, 0);
}

/* The texture coordinates within buffer AREA of a W x H texture whose first pixel is (X, Y). */
static void set_area(struct program *p, enum uniform u, struct pixel_box area, int x, int y,
                     double width, double height) {
    set_4f(p, u, (area.x - x + 0.5) / width, (area.y - y + 0.5) / height,
           (area.x - x + area.width - 0.5) / width, (area.y - y + area.height - 0.5) / height);
}

/* Three adjacent rows take GL window pixels to a local plane. The viewport
 * in an effect or a clip mask starts at buffer pixel (X,Y). */
static void set_plane(struct program *p, enum uniform row, struct mat3 m, int x, int y,
                      const struct box_clip *clip) {
    if (x || y) m = mat3_multiply(m, mat3_translation(x, y));
    set_4f(p, row, m.a, m.c, m.e, clip ? clip->width / 2 : 0);
    set_4f(p, row + 1, m.b, m.d, m.f, clip ? clip->height / 2 : 0);
    set_4f(p, row + 2, m.g, m.h, m.i, clip ? clip->radius : 0);
}

/* Only GLES 2 without standard derivatives needs an explicit inverse to
 * calculate the local distance covered by one output pixel. */
static void set_pixel_plane(const struct renderer *renderer, struct program *p, struct mat3 t) {
    if (p->at[U_LOCAL_X] < 0) return;
    struct mat3 inverse;
    if (!mat3_invert(t, &inverse)) inverse = MAT3_IDENTITY;
    set_plane(p, U_LOCAL_X, inverse, renderer->origin_x, renderer->origin_y, NULL);
}

static void set_clip_pair(struct program *p, const struct box_clip *clip, int x, int y) {
    set_1f(p, U_CLIP_COUNT, !clip ? 0 : clip->parent ? 2 : 1);
    if (!clip) return;
    set_plane(p, U_CLIP_X, clip->inverse, x, y, clip);
    if (clip->parent) set_plane(p, U_CLIP_X2, clip->parent->inverse, x, y, clip->parent);
}

static void use(struct renderer *renderer, struct program *p) {
    if (renderer->current != p->handle) {
        glUseProgram(p->handle);
        renderer->current = p->handle;
    }
    set_2f(p, U_VIEWPORT, renderer->viewport_width, renderer->viewport_height);
    if (p->at[U_CLIP_TEXTURE] < 0) return;
    /* Keep this sampler distinct from an external image even when the branch
     * sampling a mask is inactive. Unit 1 belongs to effect backdrops. */
    if (!(p->set & (1ull << U_CLIP_TEXTURE))) {
        glUniform1i(p->at[U_CLIP_TEXTURE], 2);
        p->set |= 1ull << U_CLIP_TEXTURE;
    }
    const struct render_clip *clip = &renderer->clip;
    if (!clip->chain || !clip->chain->parent || !clip->chain->parent->parent) {
        set_clip_pair(p, clip->chain, renderer->origin_x, renderer->origin_y);
        return;
    }
    set_1f(p, U_CLIP_COUNT, -1);
    const struct render_target *mask = clip->mask;
    /* An empty intersection or a failed mask allocation covers no pixels. */
    if (!mask) {
        set_4f(p, U_CLIP_AREA, 0, 0, 0, 0);
        return;
    }
    set_4f(p, U_CLIP_AREA, clip->x - renderer->origin_x, clip->y - renderer->origin_y,
           1.0 / mask->width, 1.0 / mask->height);
    glActiveTexture(GL_TEXTURE2);
    glBindTexture(GL_TEXTURE_2D, mask->texture);
    glActiveTexture(GL_TEXTURE0);
}

/* Slots. */

static size_t slot_search(const struct vec *entries, uint64_t slot) {
    size_t low = 0, high = entries->length;
    const struct slot_entry *data = entries->data;
    while (low < high) {
        size_t middle = low + (high - low) / 2;
        if (data[middle].slot < slot) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return low;
}

static void *slot_find(const struct vec *entries, uint64_t slot) {
    size_t index = slot_search(entries, slot);
    const struct slot_entry *data = entries->data;
    return index < entries->length && data[index].slot == slot ? data[index].value : NULL;
}

/* Store VALUE under SLOT, which holds nothing yet. */
static void slot_insert(struct vec *entries, uint64_t slot, void *value) {
    size_t index = slot_search(entries, slot);
    vec_push(entries);
    struct slot_entry *data = entries->data;
    memmove(data + index + 1, data + index, (entries->length - 1 - index) * sizeof(*data));
    data[index] = (struct slot_entry){slot, value};
}

static void slot_remove(struct vec *entries, uint64_t slot) {
    size_t index = slot_search(entries, slot);
    struct slot_entry *data = entries->data;
    if (index < entries->length && data[index].slot == slot) vec_remove(entries, index);
}

/* Director shaders. */

static const char *glsl_type(int count) {
    return count == 1 ? "float" : count == 2 ? "vec2" : "vec4";
}

/* Declare what SHADER reads of its node beyond the prelude, then its own uniforms, as
 * QUALIFIER says: uniform, or varying in a batched paint. */
static void declare_inputs(struct strbuf *text, const struct shader *shader,
                           const char *qualifier) {
    strbuf_printf(text, "%s vec2 size;\n%s float radius;\n", qualifier, qualifier);
    if (shader->time) strbuf_printf(text, "%s float time;\n", qualifier);
    if (shader->pointer) strbuf_printf(text, "%s vec2 pointer;\n", qualifier);
    /* Where the node lies on its output: projective maps between local units and
     * output-logical pixels, as rows, and the output's size. */
    if (shader->output)
        strbuf_puts(
            text,
            "uniform vec4 stage_to_output_x, stage_to_output_y, stage_to_output_w;\n"
            "uniform vec4 stage_from_output_x, stage_from_output_y, stage_from_output_w;\n"
            "uniform vec2 output_size;\n"
            "vec2 to_output(vec2 p) {\n"
            "  vec3 h = vec3(p, 1.0);\n"
            "  return vec2(dot(stage_to_output_x.xyz, h), dot(stage_to_output_y.xyz, h))\n"
            "         / dot(stage_to_output_w.xyz, h);\n"
            "}\n"
            "vec2 from_output(vec2 p) {\n"
            "  vec3 h = vec3(p, 1.0);\n"
            "  return vec2(dot(stage_from_output_x.xyz, h), dot(stage_from_output_y.xyz, h))\n"
            "         / dot(stage_from_output_w.xyz, h);\n"
            "}\n");
    for (int i = 0; i < shader->uniform_count; i++)
        strbuf_printf(text, "%s %s %s;\n", qualifier, glsl_type(shader->counts[i]),
                      shader->names[i]);
    /* The director's lines number from 1 in compile errors. */
    strbuf_printf(text, "#line 1\n%s\n", shader->source);
}

/* The fragment shader running SHADER: a paint or an effect, or a filter of textures in
 * EXTERNAL images or ordinary ones. A BATCHED paint takes its per-draw values as varyings. */
static void shader_source(struct strbuf *text, const struct shader *shader, bool external,
                          bool batched) {
    if (shader->stage == STAGE_FILTER) {
        if (external) strbuf_puts(text, "#extension GL_OES_EGL_image_external : require\n");
        strbuf_printf(text, "uniform %s u_texture;\n",
                      external ? "samplerExternalOES" : "sampler2D");
        strbuf_puts(text, texture_prelude);
        declare_inputs(text, shader, "uniform");
        strbuf_puts(text, "#define STAGE_FILTER color = filter(color, v_local);\n");
        strbuf_puts(text, texture_main);
        return;
    }
    bool effect = shader->stage == STAGE_EFFECT;
    const char *qualifier = batched ? "varying" : "uniform";
    strbuf_printf(text, director_prelude, qualifier, qualifier);
    strbuf_puts(text, paint_geometry);
    if (effect || shader->backdrop) strbuf_puts(text, read_prelude);
    if (effect)
        strbuf_puts(text, "uniform sampler2D u_content;\n"
                          "vec4 content(vec2 position) {\n"
                          "  return texture2D(u_content, stage_uv(position));\n"
                          "}\n");
    if (shader->backdrop)
        strbuf_puts(text, "uniform sampler2D u_backdrop;\n"
                          "vec4 backdrop(vec2 position) {\n"
                          "  return texture2D(u_backdrop, stage_uv(position));\n"
                          "}\n");
    declare_inputs(text, shader, qualifier);
    strbuf_printf(text,
                  "void main() {\n"
                  "  stage_visible = stage_round_clip();\n"
                  "  gl_FragColor = %s(v_local) * (u_opacity * stage_visible);\n"
                  "}\n",
                  effect ? "effect" : "paint");
}

/* The vertex shader of a batched paint: the shared one, handing on LAYOUT's inputs. */
static void batch_vertex_source(struct strbuf *text, const struct batch_layout *layout) {
    strbuf_puts(text, "attribute vec3 a_position;\n"
                      "attribute vec2 a_local;\n"
                      "uniform vec2 u_viewport;\n"
                      "varying vec2 v_local;\n");
    for (int k = 0; k < layout->components / 4; k++)
        strbuf_printf(text, "attribute vec4 a_d%d;\n", k);
    for (int i = 0; i < layout->count; i++)
        strbuf_printf(text, "varying %s %s;\n", glsl_type(layout->counts[i]), layout->names[i]);
    strbuf_puts(text, "void main() {\n"
                      "  gl_Position = vec4(a_position.xy / u_viewport * 2.0 - a_position.z, 0.0, "
                      "a_position.z);\n"
                      "  v_local = a_local;\n");
    for (int i = 0; i < layout->count; i++) {
        int offset = layout->offsets[i];
        strbuf_printf(text, "  %s = a_d%d.%.*s;\n", layout->names[i], offset / 4, layout->counts[i],
                      "xyzw" + offset % 4);
    }
    strbuf_puts(text, "}\n");
}

/* Start building SHADER's program: a BATCHED paint's, as OWNER lays out its values, or one
 * taking them as uniforms. */
static struct shaded *start_shaded(const struct render_shader *owner, const struct shader *shader,
                                   bool external, bool batched) {
    struct shaded *shaded = xcalloc(1, sizeof *shaded);
    struct strbuf text;
    strbuf_init(&text);
    shader_source(&text, shader, external, batched);
    if (batched) {
        /* Its values come in a_d0, a_d1..., from where others read a_uv. */
        int data = owner->layout.components / 4;
        char data_names[BATCH_COMPONENTS_MAX / 4][16];
        const char *names[2 + BATCH_COMPONENTS_MAX / 4 + 1] = {"a_position", "a_local"};
        for (int k = 0; k < data; k++) {
            snprintf(data_names[k], sizeof data_names[k], "a_d%d", k);
            names[2 + k] = data_names[k];
        }
        names[2 + data] = NULL;
        struct strbuf vertex;
        strbuf_init(&vertex);
        batch_vertex_source(&vertex, &owner->layout);
        shaded->build = start_program(vertex.data, text.data, names);
        strbuf_finish(&vertex);
    } else {
        shaded->build = start_shared(text.data);
    }
    strbuf_finish(&text);
    return shaded;
}

/*
 * Lay out SHADER's per-draw values for batching into LAYOUT; false when it cannot be
 * batched: not a paint, reading its backdrop or output, reading its clock (interpolating
 * a varying adds error per pixel, which a clock that keeps growing would show), or
 * wanting more attributes or varyings than RENDERER's driver has.
 */
static bool batch_layout_for(const struct renderer *renderer, const struct shader *shader,
                             struct batch_layout *layout) {
    if (shader->stage != STAGE_PAINT || shader->backdrop || shader->output || shader->time)
        return false;
    /* What a draw gathers, in this order: see pack_batch_values. */
    struct batch_input {
        const char *name;
        int count, source;
    } inputs[BATCH_INPUTS_MAX];
    int count = 0;
    inputs[count++] = (struct batch_input){"u_opacity", 1, 0};
    inputs[count++] = (struct batch_input){"pixel", 1, 1};
    inputs[count++] = (struct batch_input){"size", 2, 2};
    inputs[count++] = (struct batch_input){"radius", 1, 4};
    if (shader->pointer) inputs[count++] = (struct batch_input){"pointer", 2, 5};
    int source = 7;
    for (int i = 0; i < shader->uniform_count; i++) {
        inputs[count++] = (struct batch_input){shader->names[i], shader->counts[i], source};
        source += shader->counts[i];
    }
    /* vec4s, then vec2s, then floats: each lies within one vec4 attribute. */
    *layout = (struct batch_layout){.count = 0};
    int offset = 0;
    for (int width = 4; width >= 1; width /= 2) {
        for (int i = 0; i < count; i++) {
            if (inputs[i].count != width) continue;
            int k = layout->count++;
            snprintf(layout->names[k], sizeof layout->names[k], "%s", inputs[i].name);
            layout->counts[k] = width;
            layout->sources[k] = inputs[i].source;
            layout->offsets[k] = offset;
            offset += width;
        }
    }
    layout->components = (offset + 3) / 4 * 4;
    /* Position and local position take two attributes; each input may take a varying of
     * its own, as v_local does. */
    return 2 + layout->components / 4 <= renderer->max_attributes &&
           1 + layout->count <= renderer->max_varyings;
}

/* Take SHADED's program, waiting for it if need be, or why it failed. */
static void finish_shaded(struct renderer *renderer, const struct shader *shader,
                          struct shaded *shaded) {
    struct strbuf error;
    strbuf_init(&error);
    if (finish_program(&shaded->build, &shaded->program, &error)) {
        GLuint handle = shaded->program.handle;
        for (int i = 0; i < shader->uniform_count; i++)
            shaded->locations[i] = glGetUniformLocation(handle, shader->names[i]);
        /* An effect reads its content from unit 0, its backdrop from unit 1. */
        if (shader->stage == STAGE_EFFECT && shaded->program.at[U_BACKDROP] >= 0) {
            glUseProgram(handle);
            glUniform1i(shaded->program.at[U_BACKDROP], 1);
            renderer->current = handle;
        }
    } else {
        shaded->error = xstrdup(error.data ? error.data : "Unknown error.");
    }
    strbuf_finish(&error);
}

static void destroy_shaded(struct shaded *shaded) {
    if (!shaded) return;
    abandon_build(&shaded->build);
    destroy_program(&shaded->program);
    free(shaded->error);
    free(shaded);
}

/* SHADED once it can run; NULL while it builds or once it failed, as REPORT says. With
 * WAIT, it is waited for rather than left building. */
static struct shaded *ready(struct renderer *renderer, const struct shader *shader,
                            struct shaded *shaded, struct render_report *report, bool wait) {
    struct render_report ignored;
    if (!report) report = &ignored;
    if (shaded->build.program) {
        if (!wait && !build_ready(renderer, &shaded->build)) {
            report->building = true;
            return NULL;
        }
        finish_shaded(renderer, shader, shaded);
        report->built = !shaded->error;
    }
    if (shaded->error) {
        report->error = shaded->error;
        return NULL;
    }
    return shaded;
}

struct render_shader *render_shader_create(const struct shader *shader) {
    struct render_shader *out = xcalloc(1, sizeof *out);
    out->shader = shader;
    return out;
}

bool render_shader_ready(const struct render_shader *shader) {
    return atomic_load(&shader->usable);
}

/* A program first used is built while the frame waits: drawn without it, a node would show
 * for a frame as it never should, its content plain or its paint missing (a lock's face
 * over the desktop). Building one costs 1 to 40 ms once per process, a few with the
 * driver's shader cache warm, mostly spent on the driver's threads from the shader's
 * definition on (render_shader_start), so little is left by its first use; asked for at
 * STARTED. */
static struct shaded *first_use(struct renderer *renderer, const struct shader *shader,
                                struct shaded *shaded, struct render_report *report,
                                int64_t started) {
    struct shaded *built = ready(renderer, shader, shaded, report, true);
    wlr_log(trace_motion() ? WLR_INFO : WLR_DEBUG,
            "trace: shader %s's first use waited %.2f ms for its build", shader->id,
            (now_nanoseconds() - started) / 1e6);
    return built;
}

bool render_parallel_compile(const struct renderer *renderer) {
    return renderer->parallel_compile;
}

bool render_is_freedreno(const struct renderer *renderer) {
    return renderer && renderer->is_freedreno;
}

void render_shader_start(struct renderer *renderer, struct render_shader *owner) {
    if (owner->programs[0]) return;
    owner->batched = batch_layout_for(renderer, owner->shader, &owner->layout);
    if (owner->batched) owner->batch_program = start_shaded(owner, owner->shader, false, true);
    owner->programs[0] = start_shaded(owner, owner->shader, false, false);
}

/* OWNER's paint or effect program once it can run, built by its first use at the latest;
 * NULL once it failed, as REPORT says. Its batched program builds meanwhile, without
 * waiting. */
static struct shaded *main_program(struct renderer *renderer, struct render_shader *owner,
                                   struct render_report *report) {
    struct shaded *shaded;
    if (!owner->asked[0]) {
        int64_t started = now_nanoseconds();
        render_shader_start(renderer, owner);
        owner->asked[0] = true;
        shaded = first_use(renderer, owner->shader, owner->programs[0], report, started);
    } else {
        shaded = ready(renderer, owner->shader, owner->programs[0], report, false);
    }
    if (shaded && !atomic_load(&owner->usable)) atomic_store(&owner->usable, true);
    return shaded;
}

void render_shader_destroy(struct render_shader *shader) {
    if (!shader) return;
    for (int i = 0; i < 2; i++) destroy_shaded(shader->programs[i]);
    destroy_shaded(shader->batch_program);
    free(shader);
}

/* Set what SHADING sees of its node, PIXEL local units per output pixel. */
static void set_shading(struct shaded *shaded, const struct render_shading *shading, double pixel) {
    struct program *p = &shaded->program;
    set_2f(p, U_SIZE, shading->size[0], shading->size[1]);
    set_1f(p, U_RADIUS, shading->radius);
    set_1f(p, U_PIXEL, pixel);
    set_1f(p, U_TIME, shading->time);
    set_2f(p, U_POINTER, shading->pointer[0], shading->pointer[1]);
    if (shading->shader->shader->output) {
        struct mat3 to = shading->to_output, from = shading->from_output;
        set_4f(p, U_TO_OUTPUT_X, to.a, to.c, to.e, 0);
        set_4f(p, U_TO_OUTPUT_Y, to.b, to.d, to.f, 0);
        set_4f(p, U_TO_OUTPUT_W, to.g, to.h, to.i, 0);
        set_4f(p, U_FROM_OUTPUT_X, from.a, from.c, from.e, 0);
        set_4f(p, U_FROM_OUTPUT_Y, from.b, from.d, from.f, 0);
        set_4f(p, U_FROM_OUTPUT_W, from.g, from.h, from.i, 0);
        set_2f(p, U_OUTPUT_SIZE, shading->output_size[0], shading->output_size[1]);
    }
    /* Uniforms the shader never reads were compiled away: they cost no call. */
    const struct shader *shader = shading->shader->shader;
    const float *values = shading->values;
    float *held = shaded->held;
    for (int i = 0; i < shader->uniform_count; i++) {
        int n = shader->counts[i];
        GLint at = shaded->locations[i];
        if (at >= 0 && (!shaded->primed || memcmp(held, values, n * sizeof *values))) {
            switch (n) {
            case 1: glUniform1fv(at, 1, values); break;
            case 2: glUniform2fv(at, 1, values); break;
            case 4: glUniform4fv(at, 1, values); break;
            }
            memcpy(held, values, n * sizeof *values);
        }
        values += n;
        held += n;
    }
    shaded->primed = true;
}

/* Lifetime. */

static bool has_extension(const char *extensions, const char *name) {
    size_t length = strlen(name);
    for (const char *p = extensions; p && (p = strstr(p, name)); p += length) {
        if ((p == extensions || p[-1] == ' ') && (!p[length] || p[length] == ' ')) return true;
    }
    return false;
}

/* Detect optional GLES 2 operations supplied by core GLES 3. A dispatch stub
 * may exist even without support. Select both instancing functions together. */
static void init_extensions(struct renderer *renderer, const char *extensions) {
    const char *version = (const char *)glGetString(GL_VERSION);
    int major;
    if (version && sscanf(version, "OpenGL ES %d", &major) == 1 && major >= 3) {
        renderer->gles3 = true;
        renderer->blend_min = true;
        renderer->draw_elements_instanced = glDrawElementsInstanced;
        renderer->vertex_attrib_divisor = glVertexAttribDivisor;
        return;
    }
    renderer->blend_min = has_extension(extensions, "GL_EXT_blend_minmax");
    static const struct {
        const char *extension, *draw, *divisor;
    } apis[] = {
        {"GL_EXT_instanced_arrays", "glDrawElementsInstancedEXT", "glVertexAttribDivisorEXT"},
        {"GL_ANGLE_instanced_arrays", "glDrawElementsInstancedANGLE", "glVertexAttribDivisorANGLE"},
    };
    for (size_t i = 0; i < ARRAY_LENGTH(apis); i++) {
        if (!has_extension(extensions, apis[i].extension)) continue;
        draw_elements_instanced_fn draw =
            (draw_elements_instanced_fn)eglGetProcAddress(apis[i].draw);
        vertex_attrib_divisor_fn divisor =
            (vertex_attrib_divisor_fn)eglGetProcAddress(apis[i].divisor);
        if (draw && divisor) {
            renderer->draw_elements_instanced = draw;
            renderer->vertex_attrib_divisor = divisor;
            return;
        }
    }
}

struct renderer *render_create(void) {
    struct renderer *renderer = xcalloc(1, sizeof(*renderer));
    vec_init(&renderer->rasters, sizeof(struct slot_entry));
    vec_init(&renderer->mipmaps, sizeof(struct slot_entry));
    vec_init(&renderer->blur_chains, sizeof(struct blur_chain));
    vec_init(&renderer->effect_targets, sizeof(struct effect_target));
    vec_init(&renderer->buffer_targets, sizeof(struct buffer_target));
    vec_init(&renderer->instance_vbos, sizeof(struct slot_entry));
    renderer->viewport_width = renderer->viewport_height = 1;
    const char *vendor = (const char *)glGetString(GL_VENDOR);
    renderer->is_freedreno = vendor && strstr(vendor, "freedreno") != NULL;
    const char *extensions = (const char *)glGetString(GL_EXTENSIONS);
    init_extensions(renderer, extensions);
    PFNGLMAXSHADERCOMPILERTHREADSKHRPROC compiler_threads =
        has_extension(extensions, "GL_KHR_parallel_shader_compile")
            ? (PFNGLMAXSHADERCOMPILERTHREADSKHRPROC)eglGetProcAddress(
                  "glMaxShaderCompilerThreadsKHR")
            : NULL;
    /* PROSCENIUM_PARALLEL_COMPILE=0 does without, as drivers lacking it do, for testing. */
    const char *parallel = getenv("PROSCENIUM_PARALLEL_COMPILE");
    if (compiler_threads && !(parallel && !strcmp(parallel, "0"))) {
        compiler_threads(0xffffffff);
        renderer->parallel_compile = true;
    }
    wlr_log(WLR_INFO, "Shader programs build %s",
            renderer->parallel_compile ? "on the driver's threads, from their definition"
                                       : "while nothing moves, or at first use");
    glGetIntegerv(GL_MAX_VERTEX_ATTRIBS, &renderer->max_attributes);
    glGetIntegerv(GL_MAX_VARYING_VECTORS, &renderer->max_varyings);

    struct strbuf texture, external;
    strbuf_init(&texture);
    strbuf_init(&external);
    strbuf_printf(&texture, "uniform sampler2D u_texture;\n%s#define STAGE_FILTER\n%s",
                  texture_prelude, texture_main);
    strbuf_printf(&external,
                  "#extension GL_OES_EGL_image_external : require\n"
                  "uniform samplerExternalOES u_texture;\n%s#define STAGE_FILTER\n%s",
                  texture_prelude, texture_main);
    static const char *const glyph_attributes[] = {"a_position", "a_uv", "a_color", "a_tint",
                                                   NULL};
    static const char *const instanced_attributes[] = {"a_corner", "a_rect", "a_fill", "a_style",
                                                       NULL};
    struct {
        struct program *program;
        const char *vertex, *fragment;
        const char *const *attributes;
    } programs[] = {
        {&renderer->texture, vertex_shader, texture.data, shared_attributes},
        {&renderer->clip_program, vertex_shader, clip_fragment, shared_attributes},
        {&renderer->blur_down, vertex_shader, blur_down_fragment, shared_attributes},
        {&renderer->blur_up, vertex_shader, blur_up_fragment, shared_attributes},
        {&renderer->glyph_program, glyph_vertex_shader, glyph_fragment, glyph_attributes},
        {&renderer->instanced_program, instanced_vertex_shader, instanced_fragment_shader,
         instanced_attributes},
    };
    /* Every program is started before any is waited for, so they build together. */
    struct build builds[ARRAY_LENGTH(programs) + 1];
    for (size_t i = 0; i < ARRAY_LENGTH(programs); i++)
        builds[i] = start_program(programs[i].vertex, programs[i].fragment, programs[i].attributes);
    builds[ARRAY_LENGTH(programs)] = start_shared(external.data);
    renderer->passthrough = start_shaded(NULL, &passthrough_effect, false, false);
    struct strbuf error;
    strbuf_init(&error);
    bool ok = true;
    for (size_t i = 0; i < ARRAY_LENGTH(programs); i++) {
        if (!finish_program(&builds[i], programs[i].program, &error) && ok) {
            wlr_log(WLR_ERROR, "Renderer program %zu: %s", i, error.data);
            ok = false;
        }
    }
    /* External images are optional; a context without them still renders ordinary buffers. */
    strbuf_clear(&error);
    if (!finish_program(&builds[ARRAY_LENGTH(programs)], &renderer->external, &error))
        wlr_log(WLR_INFO, "No external image program: %s", error.data);
    finish_shaded(renderer, &passthrough_effect, renderer->passthrough);
    if (renderer->passthrough->error) {
        wlr_log(WLR_ERROR, "Renderer effect program: %s", renderer->passthrough->error);
        ok = false;
    }
    strbuf_finish(&error);
    strbuf_finish(&texture);
    strbuf_finish(&external);
    GLenum code = glGetError();
    if (ok && code != GL_NO_ERROR) {
        wlr_log(WLR_ERROR, "Renderer creation failed with GLES error 0x%x", code);
        ok = false;
    }
    if (!ok) {
        render_destroy(renderer);
        return NULL;
    }
    return renderer;
}

static void destroy_raster(struct render_raster *raster) {
    gl_delete_texture(raster->texture);
    gl_delete_texture(raster->filling);
    free(raster);
}

static void destroy_mipmap(struct mipmap *mipmap) {
    render_target_destroy(mipmap->target);
    free(mipmap);
}

static void destroy_blur_chain(struct blur_chain *chain) {
    for (int i = 0; i < chain->count; i++) render_target_destroy(chain->levels[i]);
}

static void destroy_instance_vbo(struct instance_vbo *ivbo) {
    if (!ivbo) return;
    if (ivbo->vbo) glDeleteBuffers(1, &ivbo->vbo);
    free(ivbo);
}

void render_destroy(struct renderer *renderer) {
    if (!renderer) return;
    struct program *programs[] = {&renderer->texture,          &renderer->external,
                                  &renderer->blur_down,        &renderer->blur_up,
                                  &renderer->glyph_program,    &renderer->clip_program,
                                  &renderer->instanced_program};
    for (size_t i = 0; i < ARRAY_LENGTH(programs); i++) destroy_program(programs[i]);
    destroy_shaded(renderer->passthrough);
    VEC_FOR(&renderer->rasters, struct slot_entry, entry) destroy_raster(entry->value);
    VEC_FOR(&renderer->mipmaps, struct slot_entry, entry) destroy_mipmap(entry->value);
    VEC_FOR(&renderer->instance_vbos, struct slot_entry, entry) destroy_instance_vbo(entry->value);
    VEC_FOR(&renderer->blur_chains, struct blur_chain, chain) destroy_blur_chain(chain);
    VEC_FOR(&renderer->effect_targets, struct effect_target, target) {
        render_target_destroy(target->target);
    }
    render_target_destroy(renderer->upload_scratch);
    vec_finish(&renderer->rasters);
    vec_finish(&renderer->mipmaps);
    vec_finish(&renderer->instance_vbos);
    vec_finish(&renderer->blur_chains);
    vec_finish(&renderer->effect_targets);
    free(renderer->batch);
    if (renderer->batch_buffer) glDeleteBuffers(1, &renderer->batch_buffer);
    if (renderer->quad_ebo) glDeleteBuffers(1, &renderer->quad_ebo);
    if (renderer->unit_quad_vbo) glDeleteBuffers(1, &renderer->unit_quad_vbo);
    for (int i = 0; i < renderer->page_count; i++) gl_delete_texture(renderer->pages[i].texture);
    while (renderer->buffer_targets.length)
        render_forget_buffer(renderer,
                             ((struct buffer_target *)renderer->buffer_targets.data)->key);
    vec_finish(&renderer->buffer_targets);
    free(renderer);
}

/* Output buffers. */

static void delete_buffer_target(struct buffer_target *target) {
    if (target->framebuffer) glDeleteFramebuffers(1, &target->framebuffer);
    if (target->renderbuffer) glDeleteRenderbuffers(1, &target->renderbuffer);
    if (target->image)
        ((PFNEGLDESTROYIMAGEKHRPROC)eglGetProcAddress("eglDestroyImageKHR"))(eglGetCurrentDisplay(),
                                                                             target->image);
}

GLuint render_buffer_framebuffer(struct renderer *renderer, const void *key,
                                 const struct wlr_dmabuf_attributes *dmabuf) {
    VEC_FOR(&renderer->buffer_targets, struct buffer_target, target) {
        if (target->key == key) return target->framebuffer;
    }
    if (!dmabuf || dmabuf->n_planes < 1 || dmabuf->n_planes > 4) return 0;
    EGLint attribs[64];
    int n = 0;
    attribs[n++] = EGL_WIDTH;
    attribs[n++] = dmabuf->width;
    attribs[n++] = EGL_HEIGHT;
    attribs[n++] = dmabuf->height;
    attribs[n++] = EGL_LINUX_DRM_FOURCC_EXT;
    attribs[n++] = (EGLint)dmabuf->format;
    static const EGLint fd_key[] = {EGL_DMA_BUF_PLANE0_FD_EXT, EGL_DMA_BUF_PLANE1_FD_EXT,
                                    EGL_DMA_BUF_PLANE2_FD_EXT, EGL_DMA_BUF_PLANE3_FD_EXT};
    static const EGLint offset_key[] = {
        EGL_DMA_BUF_PLANE0_OFFSET_EXT, EGL_DMA_BUF_PLANE1_OFFSET_EXT, EGL_DMA_BUF_PLANE2_OFFSET_EXT,
        EGL_DMA_BUF_PLANE3_OFFSET_EXT};
    static const EGLint pitch_key[] = {EGL_DMA_BUF_PLANE0_PITCH_EXT, EGL_DMA_BUF_PLANE1_PITCH_EXT,
                                       EGL_DMA_BUF_PLANE2_PITCH_EXT, EGL_DMA_BUF_PLANE3_PITCH_EXT};
    static const EGLint modifier_lo[] = {
        EGL_DMA_BUF_PLANE0_MODIFIER_LO_EXT, EGL_DMA_BUF_PLANE1_MODIFIER_LO_EXT,
        EGL_DMA_BUF_PLANE2_MODIFIER_LO_EXT, EGL_DMA_BUF_PLANE3_MODIFIER_LO_EXT};
    static const EGLint modifier_hi[] = {
        EGL_DMA_BUF_PLANE0_MODIFIER_HI_EXT, EGL_DMA_BUF_PLANE1_MODIFIER_HI_EXT,
        EGL_DMA_BUF_PLANE2_MODIFIER_HI_EXT, EGL_DMA_BUF_PLANE3_MODIFIER_HI_EXT};
    for (int p = 0; p < dmabuf->n_planes; p++) {
        attribs[n++] = fd_key[p];
        attribs[n++] = dmabuf->fd[p];
        attribs[n++] = offset_key[p];
        attribs[n++] = (EGLint)dmabuf->offset[p];
        attribs[n++] = pitch_key[p];
        attribs[n++] = (EGLint)dmabuf->stride[p];
        /* DRM_FORMAT_MOD_INVALID: the allocator chose none. */
        if (dmabuf->modifier != UINT64_C(0x00ffffffffffffff)) {
            attribs[n++] = modifier_lo[p];
            attribs[n++] = (EGLint)(dmabuf->modifier & 0xffffffff);
            attribs[n++] = modifier_hi[p];
            attribs[n++] = (EGLint)(dmabuf->modifier >> 32);
        }
    }
    attribs[n++] = EGL_NONE;
    PFNEGLCREATEIMAGEKHRPROC create =
        (PFNEGLCREATEIMAGEKHRPROC)eglGetProcAddress("eglCreateImageKHR");
    PFNGLEGLIMAGETARGETRENDERBUFFERSTORAGEOESPROC storage =
        (PFNGLEGLIMAGETARGETRENDERBUFFERSTORAGEOESPROC)eglGetProcAddress(
            "glEGLImageTargetRenderbufferStorageOES");
    if (!create || !storage) return 0;
    struct buffer_target target = {.key = key};
    target.image =
        create(eglGetCurrentDisplay(), EGL_NO_CONTEXT, EGL_LINUX_DMA_BUF_EXT, NULL, attribs);
    if (target.image == EGL_NO_IMAGE_KHR) {
        wlr_log(WLR_ERROR, "Cannot import an output buffer (0x%x)", eglGetError());
        return 0;
    }
    glGenRenderbuffers(1, &target.renderbuffer);
    glBindRenderbuffer(GL_RENDERBUFFER, target.renderbuffer);
    storage(GL_RENDERBUFFER, target.image);
    glBindRenderbuffer(GL_RENDERBUFFER, 0);
    glGenFramebuffers(1, &target.framebuffer);
    glBindFramebuffer(GL_FRAMEBUFFER, target.framebuffer);
    glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_RENDERBUFFER,
                              target.renderbuffer);
    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        wlr_log(WLR_ERROR, "An imported output buffer is incomplete (0x%x)", status);
        delete_buffer_target(&target);
        return 0;
    }
    *(struct buffer_target *)vec_push(&renderer->buffer_targets) = target;
    return target.framebuffer;
}

void render_forget_buffer(struct renderer *renderer, const void *key) {
    for (size_t i = 0; i < renderer->buffer_targets.length; i++) {
        struct buffer_target *target = vec_at(&renderer->buffer_targets, i);
        if (target->key != key) continue;
        delete_buffer_target(target);
        vec_remove(&renderer->buffer_targets, i);
        return;
    }
}

/* Batches. */

/* Point the vertex attributes at the renderer's vertices, as every unbatched draw reads them. */
static void point_attributes(struct renderer *renderer) {
    glBindBuffer(GL_ARRAY_BUFFER, 0);
    const GLsizei stride = 7 * sizeof(float);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, stride, renderer->vertices);
    glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, stride, renderer->vertices + 3);
    glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, stride, renderer->vertices + 5);
    renderer->attrs_unbatched = true;
}

static void ensure_unbatched_attributes(struct renderer *renderer) {
    if (!renderer->attrs_unbatched) point_attributes(renderer);
}

static GLuint ensure_quad_ebo(struct renderer *renderer) {
    if (renderer->quad_ebo) return renderer->quad_ebo;
    uint16_t *indices = xmalloc((size_t)BATCH_QUAD_INDEX_MAX * 6 * sizeof(uint16_t));
    for (int q = 0; q < BATCH_QUAD_INDEX_MAX; q++) {
        uint16_t base = (uint16_t)(q * 4);
        indices[q * 6 + 0] = (uint16_t)(base + 0);
        indices[q * 6 + 1] = (uint16_t)(base + 1);
        indices[q * 6 + 2] = (uint16_t)(base + 2);
        indices[q * 6 + 3] = (uint16_t)(base + 1);
        indices[q * 6 + 4] = (uint16_t)(base + 3);
        indices[q * 6 + 5] = (uint16_t)(base + 2);
    }
    glGenBuffers(1, &renderer->quad_ebo);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, renderer->quad_ebo);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,
                 (GLsizeiptr)((size_t)BATCH_QUAD_INDEX_MAX * 6 * sizeof(uint16_t)), indices,
                 GL_STATIC_DRAW);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0);
    free(indices);
    return renderer->quad_ebo;
}

/* The same three vec4s come from the instance VBO or are repeated per vertex. */
static void instance_attributes(GLsizei stride, uintptr_t base) {
    glVertexAttribPointer(1, 4, GL_FLOAT, GL_FALSE, stride, (const void *)base);
    glVertexAttribPointer(2, 4, GL_FLOAT, GL_FALSE, stride,
                          (const void *)(base + 4 * sizeof(float)));
    glVertexAttribPointer(3, 4, GL_FLOAT, GL_FALSE, stride,
                          (const void *)(base + 8 * sizeof(float)));
}

/* Draw what is batched so far, as one draw; unbatched attributes are restored lazily. */
static void flush_batch(struct renderer *renderer) {
    if (!renderer->batch_vertices) return;
    bool glyphs = renderer->batch_kind == BATCH_GLYPHS;
    bool instances = renderer->batch_kind == BATCH_INSTANCES;
    /* Instance batches flush within render_draw_instances, with its uniforms already set. */
    if (!instances)
        use(renderer, glyphs ? &renderer->glyph_program : &renderer->batch_shaded->program);
    int stride = renderer->batch_stride;
    size_t floats = (size_t)renderer->batch_vertices * stride;
    /* A big batch goes up in one copy, where the driver would copy client arrays attribute
     * by attribute; a small one is cheaper from client memory than a buffer of its own. */
    uintptr_t base = 0;
    if (floats > BATCH_CLIENT_FLOATS) {
        if (!renderer->batch_buffer) glGenBuffers(1, &renderer->batch_buffer);
        glBindBuffer(GL_ARRAY_BUFFER, renderer->batch_buffer);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(floats * sizeof(float)), renderer->batch,
                     GL_STREAM_DRAW);
    } else {
        glBindBuffer(GL_ARRAY_BUFFER, 0);
        base = (uintptr_t)renderer->batch;
    }
    /* Attributes point at offsets into the bound buffer, or into the batch itself. */
#define AT_FLOAT(n) ((const void *)(base + (size_t)(n) * sizeof(float)))
    const GLsizei bytes = stride * (GLsizei)sizeof(float);
    int data = 2;
    if (instances) {
        glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, bytes, AT_FLOAT(0));
        glEnableVertexAttribArray(3);
        instance_attributes(bytes, base + 2 * sizeof(float));
    } else {
        glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, bytes, AT_FLOAT(0));
        glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, bytes, AT_FLOAT(3));
    }
    if (glyphs) {
        glVertexAttribPointer(2, 4, GL_FLOAT, GL_FALSE, bytes, AT_FLOAT(5));
        glEnableVertexAttribArray(3);
        glVertexAttribPointer(3, 1, GL_FLOAT, GL_FALSE, bytes, AT_FLOAT(9));
        GLuint tex = (renderer->batch_page >= 0 && renderer->batch_page < renderer->page_count)
                         ? renderer->pages[renderer->batch_page].texture
                         : 0;
        glBindTexture(GL_TEXTURE_2D, tex);
    } else if (!instances) {
        /* Values from attribute 2 on, which unbatched draws read as texture coordinates. */
        data = (stride - BATCH_GEOMETRY) / 4;
        for (int k = 0; k < data; k++) {
            if (k) glEnableVertexAttribArray((GLuint)(2 + k));
            glVertexAttribPointer((GLuint)(2 + k), 4, GL_FLOAT, GL_FALSE, bytes,
                                  AT_FLOAT(BATCH_GEOMETRY + 4 * k));
        }
    }
#undef AT_FLOAT
    if (renderer->batch_indexed) {
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ensure_quad_ebo(renderer));
        GLsizei count = (renderer->batch_vertices / 4) * 6;
        if (glyphs && renderer->batch_lcd) {
            /* Each channel needs a different destination factor. Three ordered
             * passes also compose overlapping glyphs correctly on plain GLES2.
             * Only opaque output frames use LCD, so preserve their alpha. */
            for (int c = 0; c < 3; c++) {
                int sample = renderer->batch_lcd > 0 ? c : 2 - c;
                set_4f(&renderer->glyph_program, U_COVERAGE, sample == 0, sample == 1, sample == 2,
                       0);
                glColorMask(c == 0, c == 1, c == 2, GL_FALSE);
                glDrawElements(GL_TRIANGLES, count, GL_UNSIGNED_SHORT, 0);
            }
            glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        } else {
            if (glyphs) set_4f(&renderer->glyph_program, U_COVERAGE, 0, 0, 0, 1);
            glDrawElements(GL_TRIANGLES, count, GL_UNSIGNED_SHORT, 0);
        }
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0);
    } else {
        glDrawArrays(GL_TRIANGLES, 0, renderer->batch_vertices);
    }
    for (int k = 1; k < data; k++) glDisableVertexAttribArray((GLuint)(2 + k));
    renderer->attrs_unbatched = false;
    renderer->batch_vertices = 0;
    renderer->batch_lcd = 0;
}

/* What a draw of SHADING passes each vertex, as its batch layout lays it out, into OUT. */
static void pack_batch_values(const struct render_shading *shading, double opacity, double pixel,
                              float *out) {
    const struct render_shader *owner = shading->shader;
    const struct batch_layout *layout = &owner->layout;
    float gathered[7 + SHADER_COMPONENTS_MAX] = {
        (float)opacity,
        (float)pixel,
        (float)shading->size[0],
        (float)shading->size[1],
        (float)shading->radius,
        (float)shading->pointer[0],
        (float)shading->pointer[1],
    };
    int components = owner->shader->component_count;
    if (components) memcpy(gathered + 7, shading->values, components * sizeof(float));
    memset(out, 0, layout->components * sizeof(float));
    for (int i = 0; i < layout->count; i++)
        memcpy(out + layout->offsets[i], gathered + layout->sources[i],
               layout->counts[i] * sizeof(float));
}

/* Room for COUNT more vertices of STRIDE floats in a batch of KIND, of PROGRAM's paints
 * or of PAGE's glyphs; a batch of anything else is drawn first. */
static float *batch_reserve(struct renderer *renderer, enum batch_kind kind, struct shaded *program,
                            int page, int stride, int count, bool indexed) {
    if (renderer->batch_vertices &&
        (renderer->batch_kind != kind || renderer->batch_shaded != program ||
         renderer->batch_page != page || renderer->batch_stride != stride ||
         renderer->batch_indexed != indexed ||
         (indexed && renderer->batch_vertices + count > BATCH_QUAD_INDEX_MAX * 4) ||
         (size_t)(renderer->batch_vertices + count) * stride > BATCH_FLOATS))
        flush_batch(renderer);
    size_t need = (size_t)(renderer->batch_vertices + count) * stride;
    if (need > renderer->batch_capacity) {
        size_t capacity =
            MAX(need, MIN((size_t)BATCH_FLOATS, MAX((size_t)4096, 2 * renderer->batch_capacity)));
        renderer->batch = xrealloc(renderer->batch, capacity * sizeof(float));
        renderer->batch_capacity = capacity;
    }
    renderer->batch_kind = kind;
    renderer->batch_shaded = program;
    renderer->batch_page = page;
    renderer->batch_stride = stride;
    renderer->batch_indexed = indexed;
    float *out = renderer->batch + (size_t)renderer->batch_vertices * stride;
    renderer->batch_vertices += count;
    return out;
}

/* Add a 4-vertex indexed quad of SHADED's paint directly into the batch without copying through
 * renderer->vertices; cuts CPU vertex writes and GPU vertex shader work by 33%. */
static void batch_paint_quad(struct renderer *renderer, struct shaded *shaded, struct mat3 t,
                             struct box box, const float *values, int components) {
    int stride = BATCH_GEOMETRY + components;
    float *out = batch_reserve(renderer, BATCH_PAINTS, shaded, 0, stride, 4, true);
    for (int corner = 0; corner < 4; corner++, out += stride) {
        double x = corner & 1 ? box.x + box.width : box.x;
        double y = corner >= 2 ? box.y + box.height : box.y;
        out[0] = (float)(t.a * x + t.c * y + t.e);
        out[1] = (float)(t.b * x + t.d * y + t.f);
        out[2] = (float)(t.g * x + t.h * y + t.i);
        out[3] = (float)x;
        out[4] = (float)y;
        memcpy(out + BATCH_GEOMETRY, values, components * sizeof(float));
    }
}

/* Add the COUNT non-indexed vertices (e.g. holed rings) in renderer->vertices to SHADED's batch. */
static void batch_paint(struct renderer *renderer, struct shaded *shaded, const float *values,
                        int components, int count) {
    int stride = BATCH_GEOMETRY + components;
    float *out = batch_reserve(renderer, BATCH_PAINTS, shaded, 0, stride, count, false);
    const float *in = renderer->vertices;
    for (int i = 0; i < count; i++, out += stride, in += 7) {
        memcpy(out, in, BATCH_GEOMETRY * sizeof(float));
        memcpy(out + BATCH_GEOMETRY, values, components * sizeof(float));
    }
}

/* Glyphs: the atlas pages' textures; the main thread places glyphs on them. */

/* TEXTURE, a page, cleared to transparent pixels; a new one when 0. A glyph's quad samples
 * the empty pixels around it, which must be transparent. */
static GLuint clear_page(GLuint texture) {
    void *zeros = xcalloc((size_t)ATLAS_SIZE * ATLAS_SIZE, 4);
    if (texture) gl_upload_texture(texture, ATLAS_SIZE, ATLAS_SIZE, zeros, GL_RGBA);
    else texture = gl_create_texture(ATLAS_SIZE, ATLAS_SIZE, zeros, GL_RGBA);
    free(zeros);
    return texture;
}

void render_atlas_upload(struct renderer *renderer, int page, int x, int y, int width, int height,
                         const void *pixels) {
    if (page < 0 || page >= ATLAS_PAGES) return;
    flush_batch(renderer);
    /* A page is made when the main thread first places a glyph on it. */
    while (renderer->page_count <= page)
        renderer->pages[renderer->page_count++].texture = clear_page(0);
    glBindTexture(GL_TEXTURE_2D, renderer->pages[page].texture);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
    glTexSubImage2D(GL_TEXTURE_2D, 0, x, y, width, height, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
    glBindTexture(GL_TEXTURE_2D, 0);
}

void render_atlas_clear(struct renderer *renderer) {
    flush_batch(renderer);
    for (int i = 0; i < renderer->page_count; i++) clear_page(renderer->pages[i].texture);
}

void render_draw_glyph(struct renderer *renderer, int page, int gx, int gy, int width, int height,
                       bool colored, float contrast, int lcd, struct mat3 t, struct box box,
                       const float color[4]) {
    /* A glyph's page was uploaded to before it is drawn from. */
    if (!width || !height || page < 0 || page >= renderer->page_count) return;
    if (colored || renderer->effect_depth) lcd = 0;
    if (renderer->batch_lcd != lcd) flush_batch(renderer);
    float *out = batch_reserve(renderer, BATCH_GLYPHS, NULL, page, GLYPH_STRIDE, 4, true);
    renderer->batch_lcd = lcd;
    /* One empty texel around the glyph: drawn scaled, its edge fades into it. */
    double texel_x = box.width / width, texel_y = box.height / height;
    box = (struct box){box.x - texel_x, box.y - texel_y, box.width + 2 * texel_x,
                       box.height + 2 * texel_y};
    float u0 = (float)(gx - 1) / ATLAS_SIZE, v0 = (float)(gy - 1) / ATLAS_SIZE;
    float u1 = (float)(gx + width + 1) / ATLAS_SIZE;
    float v1 = (float)(gy + height + 1) / ATLAS_SIZE;
    /* Negative for solid decorations, zero for color glyphs, positive for coverage masks. */
    float tint = colored ? 0.0f : contrast;
    for (int corner = 0; corner < 4; corner++, out += GLYPH_STRIDE) {
        double x = corner & 1 ? box.x + box.width : box.x;
        double y = corner >= 2 ? box.y + box.height : box.y;
        out[0] = (float)(t.a * x + t.c * y + t.e);
        out[1] = (float)(t.b * x + t.d * y + t.f);
        out[2] = (float)(t.g * x + t.h * y + t.i);
        out[3] = corner & 1 ? u1 : u0;
        out[4] = corner >= 2 ? v1 : v0;
        memcpy(out + 5, color, 4 * sizeof(float));
        out[9] = tint;
    }
}

void render_draw_glyph_solid(struct renderer *renderer, struct mat3 t, struct box box,
                             const float color[4]) {
    if (!(box.width > 0 && box.height > 0)) return;
    /* Piggyback on the active glyph batch's page so solid decorations never trigger a flush. */
    int page = (renderer->batch_vertices && renderer->batch_kind == BATCH_GLYPHS)
                   ? renderer->batch_page
                   : 0;
    float *out = batch_reserve(renderer, BATCH_GLYPHS, NULL, page, GLYPH_STRIDE, 4, true);
    for (int corner = 0; corner < 4; corner++, out += GLYPH_STRIDE) {
        double x = corner & 1 ? box.x + box.width : box.x;
        double y = corner >= 2 ? box.y + box.height : box.y;
        out[0] = (float)(t.a * x + t.c * y + t.e);
        out[1] = (float)(t.b * x + t.d * y + t.f);
        out[2] = (float)(t.g * x + t.h * y + t.i);
        out[3] = 0.0f;
        out[4] = 0.0f;
        memcpy(out + 5, color, 4 * sizeof(float));
        out[9] = -1.0f;
    }
}

bool render_supports_gpu(const struct renderer *renderer) {
    return renderer && renderer->gles3;
}

void render_flush(struct renderer *renderer) {
    flush_batch(renderer);
}

/* Frames. */

void render_begin_frame(struct renderer *renderer, int width, int height) {
    flush_batch(renderer);
    double now = now_seconds();
    renderer->spare = SPARE_TIME;
    renderer->submitted_at = now;
    renderer->viewport_width = width;
    renderer->viewport_height = height;
    renderer->origin_x = renderer->origin_y = 0;
    renderer->effect_depth = 0;
    renderer->clip = (struct render_clip){0};
    /* Without the render thread, wlroots draws with programs, and sets scissors, of its own
     * between frames in this context. */
    renderer->current = 0;
    renderer->scissor_set = false;
    glViewport(0, 0, width, height);
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);
    glDisable(GL_STENCIL_TEST);
    glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    /* Premultiplied blending throughout; offscreen copies only turn it off and on. */
    glEnable(GL_BLEND);
    glBlendEquation(GL_FUNC_ADD);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    /* Vertices come from client memory, as in wlroots' own renderer: every unbatched draw
     * from the same array, which the attributes point back at after each batch. Samplers
     * stay at their linked default, unit 0, which is the active one but while an effect
     * paints. */
    for (GLuint i = 0; i < 3; i++) glEnableVertexAttribArray(i);
    point_attributes(renderer);
    glActiveTexture(GL_TEXTURE0);
    glEnable(GL_SCISSOR_TEST);
    render_set_scissor(renderer, 0, 0, width, height);
}

void render_set_scissor(struct renderer *renderer, int x, int y, int width, int height) {
    renderer->scissor[0] = x;
    renderer->scissor[1] = y;
    renderer->scissor[2] = width;
    renderer->scissor[3] = height;
    /* Setting the box it has keeps the batch going. */
    int box[4] = {x - renderer->origin_x, y - renderer->origin_y, width, height};
    if (renderer->scissor_set && !memcmp(box, renderer->gl_scissor, sizeof box)) return;
    flush_batch(renderer);
    memcpy(renderer->gl_scissor, box, sizeof box);
    renderer->scissor_set = true;
    glScissor(box[0], box[1], box[2], box[3]);
}

void render_clear(struct renderer *renderer, double red, double green, double blue, double alpha) {
    flush_batch(renderer);
    glClearColor((float)red, (float)green, (float)blue, (float)alpha);
    bool full = renderer->effect_depth == 0 && renderer->scissor_set &&
                renderer->gl_scissor[0] <= 0 && renderer->gl_scissor[1] <= 0 &&
                renderer->gl_scissor[0] + renderer->gl_scissor[2] >= renderer->viewport_width &&
                renderer->gl_scissor[1] + renderer->gl_scissor[3] >= renderer->viewport_height;
    if (full) {
        /* Un-scissored full-buffer clear lets tiled GPUs (freedreno) skip GMEM loads and reset UBWC. */
        glDisable(GL_SCISSOR_TEST);
        glClear(GL_COLOR_BUFFER_BIT);
        glEnable(GL_SCISSOR_TEST);
    } else {
        glClear(GL_COLOR_BUFFER_BIT);
    }
}

void render_submit(struct renderer *renderer) {
    /*
     * The driver otherwise holds a frame's commands until it ends, leaving the
     * GPU idle while the CPU records them and the CPU idle while the GPU draws.
     * On freedreno, mid-frame flushes force tiled GMEM resolves mid-pass.
     */
    if (renderer->is_freedreno) return;
    double now = now_seconds();
    if (now - renderer->submitted_at > SUBMIT_INTERVAL) {
        flush_batch(renderer);
        glFlush();
        renderer->submitted_at = now;
    }
}

void render_finish_frame(struct renderer *renderer) {
    flush_batch(renderer);
    glBindBuffer(GL_ARRAY_BUFFER, 0);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0);
    glDisable(GL_SCISSOR_TEST);
    for (GLuint i = 0; i < 3; i++) glDisableVertexAttribArray(i);
    glFlush();
    renderer->current = 0;
    renderer->attrs_unbatched = false;
    GLenum code = glGetError();
    if (code != GL_NO_ERROR) {
        if (code == 0x0507) { /* GL_CONTEXT_LOST */
            static double last_lost;
            double now = now_seconds();
            if (now - last_lost >= 1.0) {
                last_lost = now;
                wlr_log(WLR_ERROR, "Frame drawing failed with GLES error 0x%x (GL_CONTEXT_LOST)",
                        code);
            }
        } else {
            wlr_log(WLR_ERROR, "Frame drawing failed with GLES error 0x%x", code);
        }
    }
}

bool render_spare_time(const struct renderer *renderer) {
    return renderer->spare > 0;
}

void render_spend_spare_time(struct renderer *renderer, double since) {
    renderer->spare -= now_seconds() - since;
}

/* Geometry. */

/* Write the vertex at local (X, Y) through T, with texture coordinates (U, V), at OUT; return
 * where the next goes. */
static float *put_vertex(float *out, struct mat3 t, double x, double y, double u, double v) {
    out[0] = (float)(t.a * x + t.c * y + t.e);
    out[1] = (float)(t.b * x + t.d * y + t.f);
    out[2] = (float)(t.g * x + t.h * y + t.i);
    out[3] = (float)x;
    out[4] = (float)y;
    out[5] = (float)u;
    out[6] = (float)v;
    return out + 7;
}

/*
 * The vertices of local rectangle BOX through TRANSFORM, into the renderer's
 * vertices; how many. UV holds the texture coordinates of its top-left,
 * top-right, bottom-left and bottom-right corners, or is NULL.
 */
static int quad_vertices(struct renderer *renderer, struct mat3 t, struct box box,
                         const double *uv) {
    static const int corners[6] = {0, 1, 2, 1, 3, 2};
    float *v = renderer->vertices;
    for (int i = 0; i < 6; i++) {
        int corner = corners[i];
        double x = corner & 1 ? box.x + box.width : box.x;
        double y = corner >= 2 ? box.y + box.height : box.y;
        v = put_vertex(v, t, x, y, uv ? uv[2 * corner] : 0, uv ? uv[2 * corner + 1] : 0);
    }
    return 6;
}

static void draw_quad(struct renderer *renderer, struct mat3 t, struct box box, const double *uv) {
    ensure_unbatched_attributes(renderer);
    glDrawArrays(GL_TRIANGLES, 0, quad_vertices(renderer, t, box, uv));
}

/* A longer chain is rasterized once for a run of items, two planes at a
 * time. This keeps the shader's uniform cost fixed even on GLES 2. The
 * target pool separates depths so an effect cannot overwrite its own mask. */
void render_set_clip(struct renderer *renderer, const struct box_clip *clip) {
    if (renderer->clip.chain == clip) return;
    flush_batch(renderer);
    renderer->clip = (struct render_clip){.chain = clip};
    if (!clip || !clip->parent || !clip->parent->parent) return;

    struct box screen = {0, 0, renderer->viewport_width, renderer->viewport_height};
    struct box bounds = screen;
    for (const struct box_clip *c = clip; c; c = c->parent) {
        struct mat3 t;
        /* Extreme magnification can make this second inversion ill-conditioned.
         * Keep the wider bound. The shader still evaluates the original plane. */
        if (!mat3_invert(c->inverse, &t)) continue;
        struct box local = {0, 0, c->width, c->height};
        if (!box_intersect(bounds, mat3_box_bounds(t, local, 0), &bounds)) return;
    }
    struct pixel_box area = box_pixels(bounds, renderer->viewport_width, renderer->viewport_height);
    const struct render_target *mask =
        render_effect_target(renderer, area.width, area.height, RENDER_EFFECT_CLIP);
    if (!mask) return;
    renderer->clip = (struct render_clip){clip, mask, area.x, area.y};

    struct gl_binding saved;
    render_target_bind(mask, &saved);
    glDisable(GL_SCISSOR_TEST);
    glClearColor(1, 1, 1, 1);
    glClear(GL_COLOR_BUFFER_BIT);
    if (renderer->blend_min) glBlendEquation(GL_MIN);
    else glBlendFunc(GL_ZERO, GL_SRC_ALPHA);
    use(renderer, &renderer->clip_program);
    while (clip) {
        set_clip_pair(&renderer->clip_program, clip, area.x, area.y);
        draw_quad(renderer, MAT3_IDENTITY, screen, NULL);
        clip = clip->parent ? clip->parent->parent : NULL;
    }
    glBlendEquation(GL_FUNC_ADD);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    glEnable(GL_SCISSOR_TEST);
    gl_restore_binding(&saved);
}

/*
 * The vertices of OUTER less INNER, which lies inside it, through T: eight
 * triangles joining their corners, every edge shared whole, so no pixel is drawn
 * twice.
 */
static int ring_vertices(struct renderer *renderer, struct mat3 t, struct box outer,
                         struct box inner) {
    double ox[4] = {outer.x, box_right(outer), box_right(outer), outer.x};
    double oy[4] = {outer.y, outer.y, box_bottom(outer), box_bottom(outer)};
    double ix[4] = {inner.x, box_right(inner), box_right(inner), inner.x};
    double iy[4] = {inner.y, inner.y, box_bottom(inner), box_bottom(inner)};
    float *v = renderer->vertices;
    for (int k = 0; k < 4; k++) {
        int n = (k + 1) % 4;
        v = put_vertex(v, t, ox[k], oy[k], 0, 0);
        v = put_vertex(v, t, ox[n], oy[n], 0, 0);
        v = put_vertex(v, t, ix[k], iy[k], 0, 0);
        v = put_vertex(v, t, ix[k], iy[k], 0, 0);
        v = put_vertex(v, t, ox[n], oy[n], 0, 0);
        v = put_vertex(v, t, ix[n], iy[n], 0, 0);
    }
    return 24;
}

/* A buffer point and where it lies on a plane, homogeneously. */
struct plane_point {
    double x, y;
    double local[3];
};

/*
 * The vertices covering the whole buffer with the plane T places; how many. In
 * perspective, the buffer may show the plane's horizon: the part beyond it, where
 * the plane is behind the viewer, is cut away, and each corner left is found on
 * the plane, so its local position interpolates correctly.
 */
static int plane_vertices(struct renderer *renderer, struct mat3 t) {
    struct mat3 inverse;
    if (!mat3_invert(t, &inverse)) return 0;
    double width = renderer->viewport_width, height = renderer->viewport_height;
    const double corners[4][2] = {{0, 0}, {width, 0}, {width, height}, {0, height}};
    struct plane_point in[4], out[5];
    double largest = 0;
    for (int i = 0; i < 4; i++) {
        double x = corners[i][0], y = corners[i][1];
        in[i] = (struct plane_point){x,
                                     y,
                                     {inverse.a * x + inverse.c * y + inverse.e,
                                      inverse.b * x + inverse.d * y + inverse.f,
                                      inverse.g * x + inverse.h * y + inverse.i}};
        largest = fmax(largest, fabs(in[i].local[2]));
    }
    double least = 1e-6 * largest;
    int count = 0;
    for (int i = 0; i < 4; i++) {
        const struct plane_point *p = &in[i], *q = &in[(i + 1) % 4];
        bool p_in = p->local[2] > least, q_in = q->local[2] > least;
        if (p_in) out[count++] = *p;
        if (p_in != q_in) {
            double s = (least - p->local[2]) / (q->local[2] - p->local[2]);
            struct plane_point *cut = &out[count++];
            cut->x = p->x + s * (q->x - p->x);
            cut->y = p->y + s * (q->y - p->y);
            for (int k = 0; k < 3; k++)
                cut->local[k] = p->local[k] + s * (q->local[k] - p->local[k]);
        }
    }
    if (count < 3) return 0;
    float *v = renderer->vertices;
    for (int i = 1; i + 1 < count; i++) {
        const struct plane_point *fan[3] = {&out[0], &out[i], &out[i + 1]};
        for (int k = 0; k < 3; k++) {
            const double *local = fan[k]->local;
            v = put_vertex(v, t, local[0] / local[2], local[1] / local[2], 0, 0);
        }
    }
    return 3 * (count - 2);
}

/* Textures. */

/*
 * UV offset spanning one output pixel along the edge from corner FROM to TO, and
 * the taps it needs.
 */
static void uv_filter(const double uv[8], int from, int to, double local_length,
                      double pixels_per_unit, int texel_width, int texel_height, double *du_out,
                      double *dv_out, int *taps) {
    double du = uv[2 * to] - uv[2 * from];
    double dv = uv[2 * to + 1] - uv[2 * from + 1];
    double pixels = fmax(1e-6, local_length * pixels_per_unit);
    double texels = fabs(du * texel_width) + fabs(dv * texel_height);
    double ratio = texels / pixels;
    *du_out = du / pixels;
    *dv_out = dv / pixels;
    *taps = ratio > 1.25 ? (int)fmin(6, ceil(ratio)) : 1;
}

/* FILTER's program over textures in EXTERNAL images or ordinary ones, once it can run. */
static struct shaded *filter_program(struct renderer *renderer, const struct render_shading *filter,
                                     bool external, struct render_report *report) {
    struct render_shader *shader = filter->shader;
    if (!shader->asked[external]) {
        int64_t started = now_nanoseconds();
        if (!shader->programs[external])
            shader->programs[external] = start_shaded(shader, shader->shader, external, false);
        shader->asked[external] = true;
        return first_use(renderer, shader->shader, shader->programs[external], report, started);
    }
    return ready(renderer, shader->shader, shader->programs[external], report, false);
}

/* render_draw_texture, sampling the mipmapped copy of SURFACE kept under SLOT when
 * drawn small; without SURFACE, as the texture comes. */
static bool draw_texture(struct renderer *renderer, const struct render_texture *texture,
                         const struct render_texture_draw *draw,
                         const struct render_shading *filter, const struct render_surface *surface,
                         uint64_t slot, struct render_report *report) {
    flush_batch(renderer);
    struct mat3 transform = draw->transform;
    struct box box = draw->box;
    const double *uv = draw->uv;
    double scale =
        fmax(1e-9, mat3_scale_factor(transform, box.x + box.width / 2, box.y + box.height / 2));
    double xu, xv, yu, yv;
    int x_taps, y_taps;
    uv_filter(uv, 0, 1, box.width, scale, texture->width, texture->height, &xu, &xv, &x_taps);
    uv_filter(uv, 0, 2, box.height, scale, texture->width, texture->height, &yu, &yv, &y_taps);
    GLenum target = texture->target;
    GLuint name = texture->name;
    bool mipmapped = false;
    /* The copy is half size, so it serves only a texture drawn at half size or less. A
     * surface a few pixels across, like a window's border, needs none. */
    if (surface && slot && MIN(texture->width, texture->height) >= MIPMAP_MINIMUM &&
        MAX(x_taps, y_taps) > 2) {
        GLuint copy = render_surface_mipmap(renderer, slot, surface);
        if (copy) {
            target = GL_TEXTURE_2D;
            name = copy;
            x_taps = y_taps = 1;
            mipmapped = true;
        }
    }
    bool external = target == GL_TEXTURE_EXTERNAL_OES;
    struct program *p = external ? &renderer->external : &renderer->texture;
    if (!p->handle) return false;
    struct shaded *filtered = filter ? filter_program(renderer, filter, external, report) : NULL;
    if (filtered) p = &filtered->program;
    use(renderer, p);
    set_pixel_plane(renderer, p, transform);
    set_2f(p, U_FILTER_X, xu, xv);
    set_2f(p, U_FILTER_Y, yu, yv);
    set_2f(p, U_TAPS, x_taps, y_taps);
    set_4f(p, U_UV_BOUNDS, fmin(fmin(uv[0], uv[2]), fmin(uv[4], uv[6])),
           fmin(fmin(uv[1], uv[3]), fmin(uv[5], uv[7])),
           fmax(fmax(uv[0], uv[2]), fmax(uv[4], uv[6])),
           fmax(fmax(uv[1], uv[3]), fmax(uv[5], uv[7])));
    set_1f(p, U_OPACITY, draw->opacity);
    set_1f(p, U_HAS_ALPHA, texture->has_alpha ? 1 : 0);
    set_4f(p, U_MASK, draw->mask.x, draw->mask.y, draw->mask.width, draw->mask.height);
    set_1f(p, U_MASK_RADIUS, draw->radius);
    bool whole = draw->radius > 0 && !box_empty(box) && box.x == draw->mask.x &&
                 box.y == draw->mask.y && box.width == draw->mask.width &&
                 box.height == draw->mask.height;
    set_2f(p, U_MASK_CLIP, draw->clip, whole);
    if (draw->clip) set_4f(p, U_CUT, draw->cut.x, draw->cut.y, draw->cut.width, draw->cut.height);
    set_1f(p, U_PIXEL, 1 / scale);
    if (filtered) set_shading(filtered, filter, 1 / scale);
    glBindTexture(target, name);
    /*
     * The taps rely on bilinear filtering, which the compositor's own textures have.
     * A client's is set as it is drawn, as wlroots sets its own, so nothing is restored.
     */
    if (surface && !mipmapped) {
        glTexParameteri(target, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(target, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    }
    /* Let a transformed edge cover the outer half of a pixel. Extend the UV
     * plane by the same amount, sampling at most to the original UV bounds.
     * Subsurfaces and popups have their own footprint and must not grow. */
    double padded[8];
    if (whole) {
        double pad = mat3_pixel_extent(transform, box);
        for (int i = 0; i < 8; i++)
            padded[i] = uv[i] + (uv[i] - uv[i ^ 2]) * pad / box.width +
                        (uv[i] - uv[i ^ 4]) * pad / box.height;
        uv = padded;
        box = box_inflate(box, pad);
    }
    draw_quad(renderer, transform, box, uv);
    return true;
}

bool render_draw_texture(struct renderer *renderer, const struct render_texture *texture,
                         const struct render_texture_draw *draw,
                         const struct render_shading *filter, struct render_report *report) {
    return draw_texture(renderer, texture, draw, filter, NULL, 0, report);
}

/*
 * Mipmaps. A window drawn small, as a card or a thumbnail, needs dozens of
 * texels per pixel to stay smooth, which costs the GPU more than the rest of the
 * frame. Instead it gets a half-size copy with mip levels, made once per commit
 * and sampled once per pixel, as GNOME does for its overview.
 */

/* Bytes the pooled targets hold: blur chains, effect targets and mipmaps. */
static size_t pooled_bytes(const struct renderer *renderer) {
    size_t bytes = 0;
    VEC_FOR(&renderer->blur_chains, struct blur_chain, chain) {
        for (int i = 0; i < chain->count; i++)
            bytes += (size_t)chain->levels[i]->width * chain->levels[i]->height * 4;
    }
    VEC_FOR(&renderer->effect_targets, struct effect_target, target)
        bytes += (size_t)target->width * target->height * 4;
    VEC_FOR(&renderer->mipmaps, struct slot_entry, entry) {
        const struct render_target *target = ((struct mipmap *)entry->value)->target;
        bytes += (size_t)target->width * target->height * 16 / 3;
    }
    return bytes;
}

/* PROSCENIUM_TRACE_ANIM: a pooled target made (its first use pays the driver for its memory)
 * or let go, and what the pools hold after. */
static void trace_target(const struct renderer *renderer, const char *what, int width,
                         int height, double started) {
    if (!trace_motion()) return;
    double now = now_seconds();
    wlr_log(WLR_INFO, "trace: target %s %dx%d in %.2fms, pools hold %.1f MB at=%.4f", what, width,
            height, (now - started) * 1e3, pooled_bytes(renderer) / 1048576.0, now);
}

/* Draw SURFACE's whole texture into TARGET, then fill TARGET's smaller levels. */
static void copy_into_mipmap(struct renderer *renderer, const struct render_surface *surface,
                             const struct render_target *target) {
    int viewport_width = renderer->viewport_width;
    int viewport_height = renderer->viewport_height;
    struct render_clip clip = renderer->clip;
    renderer->clip = (struct render_clip){0};
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_BLEND);
    struct gl_binding saved;
    render_target_bind(target, &saved);
    renderer->viewport_width = target->width;
    renderer->viewport_height = target->height;
    /* At half size the box filter averages each two by two texels; slot 0 asks for no copy. */
    struct box whole = {0, 0, target->width, target->height};
    draw_texture(renderer, &surface->texture,
                 &(struct render_texture_draw){MAT3_IDENTITY, whole, RENDER_FULL_UV, whole, 0, 1},
                 NULL, surface, 0, NULL);
    gl_restore_binding(&saved);
    renderer->viewport_width = viewport_width;
    renderer->viewport_height = viewport_height;
    renderer->clip = clip;
    glEnable(GL_BLEND);
    glEnable(GL_SCISSOR_TEST);
    render_target_generate_mipmaps(target);
}

GLuint render_surface_mipmap(struct renderer *renderer, uint64_t slot,
                             const struct render_surface *surface) {
    flush_batch(renderer);
    struct mipmap *mipmap = slot_find(&renderer->mipmaps, slot);
    int width = MAX(1, (surface->texture.width + 1) / 2);
    int height = MAX(1, (surface->texture.height + 1) / 2);
    if (!mipmap || mipmap->source != surface->source || mipmap->generation != surface->generation) {
        if (!render_spare_time(renderer)) return 0;
        double start = now_seconds();
        if (!mipmap || mipmap->target->width != width || mipmap->target->height != height) {
            if (mipmap) {
                slot_remove(&renderer->mipmaps, slot);
                destroy_mipmap(mipmap);
            }
            struct render_target *target = render_target_create(width, height, true);
            if (!target) {
                render_spend_spare_time(renderer, start);
                return 0;
            }
            mipmap = xcalloc(1, sizeof(*mipmap));
            mipmap->target = target;
            slot_insert(&renderer->mipmaps, slot, mipmap);
            trace_target(renderer, "mipmap made", width, height, start);
        }
        copy_into_mipmap(renderer, surface, mipmap->target);
        mipmap->source = surface->source;
        mipmap->generation = surface->generation;
        render_spend_spare_time(renderer, start);
    }
    mipmap->used = now_seconds();
    return mipmap->target->texture;
}

void render_touch_mipmap(struct renderer *renderer, uint64_t slot) {
    struct mipmap *mipmap = slot_find(&renderer->mipmaps, slot);
    if (mipmap) mipmap->used = now_seconds();
}

bool render_draw_surface(struct renderer *renderer, const struct render_surface *surface,
                         const struct render_texture_draw *draw,
                         const struct render_shading *filter, uint64_t slot,
                         struct render_report *report) {
    return draw_texture(renderer, &surface->texture, draw, filter, surface, slot, report);
}

/* Rasters: textures the compositor uploads itself. */

struct render_raster *render_slot_raster(struct renderer *renderer, uint64_t slot) {
    return slot_find(&renderer->rasters, slot);
}

void render_install_raster(struct renderer *renderer, uint64_t slot, const void *pixels, int width,
                           int height, GLenum format) {
    flush_batch(renderer);
    struct render_raster *raster = render_slot_raster(renderer, slot);
    if (!raster) {
        raster = xcalloc(1, sizeof(*raster));
        slot_insert(&renderer->rasters, slot, raster);
    }
    if (raster->texture) {
        gl_upload_texture(raster->texture, width, height, pixels, format);
    } else {
        raster->texture = gl_create_texture(width, height, pixels, format);
    }
    raster->width = width;
    raster->height = height;
}

void render_install_raster_rows(struct renderer *renderer, uint64_t slot, const void *pixels,
                                int width, int height, int y, int rows, GLenum format) {
    flush_batch(renderer);
    struct render_raster *raster = render_slot_raster(renderer, slot);
    if (!raster) {
        /* Dropped while it was being filled: the rest has nowhere to go. */
        if (y > 0) return;
        raster = xcalloc(1, sizeof(*raster));
        slot_insert(&renderer->rasters, slot, raster);
    }
    if (y == 0) {
        gl_delete_texture(raster->filling);
        raster->filling = gl_create_texture(width, height, NULL, format);
    }
    if (!raster->filling) return;
    glBindTexture(GL_TEXTURE_2D, raster->filling);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
    glTexSubImage2D(GL_TEXTURE_2D, 0, 0, y, width, rows, format, GL_UNSIGNED_BYTE,
                    (const uint8_t *)pixels + (size_t)y * width * 4);
    glBindTexture(GL_TEXTURE_2D, 0);
    /* The driver gives a new texture its storage at its first upload, and for a large one
     * that takes 10 to 25 ms; left to the next flush, the frame drawn next would pay it.
     * Waited for here, it is paid where the slice was sent: just after a frame started. */
    if (y == 0 && !renderer->is_freedreno) glFinish();
    if (y + rows < height) return;
    gl_delete_texture(raster->texture);
    raster->texture = raster->filling;
    raster->filling = 0;
    raster->width = width;
    raster->height = height;
}

static size_t target_bytes(int width, int height) {
    return (size_t)width * height * 4;
}

static size_t chain_bytes(const struct blur_chain *chain) {
    size_t bytes = 0;
    for (int i = 0; i < chain->count; i++)
        bytes += target_bytes(chain->levels[i]->width, chain->levels[i]->height);
    return bytes;
}

/* Whether effect target ENTRY may stay at rest: the largest of its role outside any effect. */
static bool effect_target_rests(const struct renderer *renderer,
                                const struct effect_target *entry) {
    if (entry->depth) return false;
    VEC_FOR(&renderer->effect_targets, struct effect_target, other) {
        if (other == entry || other->depth || other->role != entry->role) continue;
        int64_t area = (int64_t)other->width * other->height;
        int64_t own = (int64_t)entry->width * entry->height;
        if (area > own || (area == own && other < entry)) return false;
    }
    return true;
}

/* Free the effect targets and blur chains unused for TARGET_LINGER seconds before NOW, but
 * those that may rest (all when not RESTING), oldest first while the rest exceed their bytes. */
static void sweep_targets(struct renderer *renderer, double now, bool resting) {
    size_t rest_bytes = 0;
    VEC_FOR(&renderer->blur_chains, struct blur_chain, chain) {
        if (now - chain->used > TARGET_LINGER) rest_bytes += chain_bytes(chain);
    }
    VEC_FOR(&renderer->effect_targets, struct effect_target, target) {
        if (now - target->used > TARGET_LINGER)
            rest_bytes += target_bytes(target->width, target->height);
    }
    for (;;) {
        /* The next to go: any not allowed to rest, else the oldest while over the bytes. */
        double oldest = now;
        bool chain = false;
        size_t index = SIZE_MAX;
        for (size_t i = 0; i < renderer->blur_chains.length; i++) {
            struct blur_chain *candidate = vec_at(&renderer->blur_chains, i);
            if (now - candidate->used <= TARGET_LINGER) continue;
            bool rests = resting && now - candidate->used <= TARGET_REST &&
                         candidate->used >= renderer->rest_since;
            if (!rests || (rest_bytes > TARGET_REST_BYTES && candidate->used < oldest)) {
                oldest = rests ? candidate->used : -INFINITY;
                chain = true;
                index = i;
            }
        }
        for (size_t i = 0; i < renderer->effect_targets.length; i++) {
            struct effect_target *candidate = vec_at(&renderer->effect_targets, i);
            if (now - candidate->used <= TARGET_LINGER) continue;
            bool rests = resting && now - candidate->used <= TARGET_REST &&
                         candidate->used >= renderer->rest_since &&
                         effect_target_rests(renderer, candidate);
            if (!rests || (rest_bytes > TARGET_REST_BYTES && candidate->used < oldest)) {
                oldest = rests ? candidate->used : -INFINITY;
                chain = false;
                index = i;
            }
        }
        if (index == SIZE_MAX) return;
        int width, height;
        if (chain) {
            struct blur_chain *gone = vec_at(&renderer->blur_chains, index);
            width = gone->width;
            height = gone->height;
            rest_bytes -= chain_bytes(gone);
            destroy_blur_chain(gone);
            vec_remove(&renderer->blur_chains, index);
        } else {
            struct effect_target *gone = vec_at(&renderer->effect_targets, index);
            width = gone->width;
            height = gone->height;
            rest_bytes -= target_bytes(width, height);
            render_target_destroy(gone->target);
            vec_remove(&renderer->effect_targets, index);
        }
        trace_target(renderer, chain ? "blur chain freed" : "effect freed", width, height,
                     now_seconds());
    }
}

void render_drop_resting(struct renderer *renderer, double now) {
    flush_batch(renderer);
    renderer->rest_since = now;
    sweep_targets(renderer, now, false);
}

void render_sweep(struct renderer *renderer, double now) {
    flush_batch(renderer);
    sweep_targets(renderer, now, true);
    /* Sorted slot tables are compacted in place, keeping their order. */
    size_t kept = 0;
    VEC_FOR(&renderer->mipmaps, struct slot_entry, entry) {
        struct mipmap *mipmap = entry->value;
        if (now - mipmap->used > 2) {
            destroy_mipmap(mipmap);
        } else {
            ((struct slot_entry *)renderer->mipmaps.data)[kept++] = *entry;
        }
    }
    renderer->mipmaps.length = kept;
    size_t kept_vbos = 0;
    VEC_FOR(&renderer->instance_vbos, struct slot_entry, entry) {
        struct instance_vbo *ivbo = entry->value;
        if (now - ivbo->used > 2) {
            destroy_instance_vbo(ivbo);
        } else {
            ((struct slot_entry *)renderer->instance_vbos.data)[kept_vbos++] = *entry;
        }
    }
    renderer->instance_vbos.length = kept_vbos;
}

void render_drop_raster(struct renderer *renderer, uint64_t slot) {
    struct render_raster *raster = render_slot_raster(renderer, slot);
    if (!raster) return;
    flush_batch(renderer);
    slot_remove(&renderer->rasters, slot);
    destroy_raster(raster);
}

void render_drop_filling(struct renderer *renderer, uint64_t slot) {
    struct render_raster *raster = render_slot_raster(renderer, slot);
    if (!raster || !raster->filling) return;
    flush_batch(renderer);
    gl_delete_texture(raster->filling);
    raster->filling = 0;
}

void render_draw_raster(struct renderer *renderer, const struct render_raster *raster,
                        const struct render_texture_draw *draw, const struct render_shading *filter,
                        struct render_report *report) {
    struct render_texture texture = {GL_TEXTURE_2D, raster->texture, raster->width, raster->height,
                                     true};
    render_draw_texture(renderer, &texture, draw, filter, report);
}

/* Backdrops. */

/* How a backdrop blur of a radius runs, in output pixels. */
struct render_blur {
    int passes;
    double offset;
    /* How far beyond the blurred box it samples. */
    int margin;
};

static struct render_blur render_blur_parameters(double radius) {
    if (!(radius >= 1)) return (struct render_blur){0, 0, 0};
    /* Each pass doubles the reach: a blur of R takes about log2(R) - 1 of them. */
    int passes = (int)fmax(1, fmin(MAX_BLUR_PASSES, rint(log2(fmax(radius, 2))) - 1));
    double reach = ldexp(1, passes + 1);
    double offset = fmax(1, fmin(3, radius / reach));
    return (struct render_blur){passes, offset, 2 + (int)ceil(offset * reach)};
}

int render_blur_margin(double radius) {
    return render_blur_parameters(radius).margin;
}

/* Render targets for levels 0..PASSES of a WIDTH x HEIGHT buffer, created on demand. */
static struct blur_chain *blur_chain(struct renderer *renderer, int width, int height, int passes) {
    struct blur_chain *chain = NULL;
    VEC_FOR(&renderer->blur_chains, struct blur_chain, candidate) {
        if (candidate->width == width && candidate->height == height) chain = candidate;
    }
    if (!chain) {
        chain = vec_push(&renderer->blur_chains);
        chain->width = width;
        chain->height = height;
    }
    for (int level = chain->count; level <= passes; level++) {
        int factor = 1 << level;
        double started = now_seconds();
        struct render_target *target = render_target_create(
            MAX(1, (width + factor - 1) / factor), MAX(1, (height + factor - 1) / factor), false);
        if (!target) break;
        chain->levels[chain->count++] = target;
        trace_target(renderer, "blur level made", target->width, target->height, started);
    }
    chain->used = now_seconds();
    return chain->count > passes ? chain : NULL;
}

static int floor_div(int value, int divisor) {
    return value >= 0 ? value / divisor : -((-value + divisor - 1) / divisor);
}

/* A buffer-space area in LEVEL's pixels, rounded outwards. */
static struct pixel_box level_area(struct pixel_box area, int level) {
    int factor = 1 << level;
    int left = floor_div(area.x, factor), top = floor_div(area.y, factor);
    return (struct pixel_box){left, top, -floor_div(-(area.x + area.width), factor) - left,
                              -floor_div(-(area.y + area.height), factor) - top};
}

/*
 * Draw TARGET_AREA of TARGET from SOURCE, sampling only SOURCE_AREA. RATIO is the
 * scale from target to source pixels: 2 when downsampling, 1/2 when upsampling.
 */
static void blur_pass(struct renderer *renderer, struct program *p,
                      const struct render_target *source, const struct render_target *target,
                      struct pixel_box from, struct pixel_box to, double ratio, double offset) {
    double width = source->width, height = source->height;
    render_target_bind(target, NULL);
    renderer->viewport_width = target->width;
    renderer->viewport_height = target->height;
    use(renderer, p);
    set_2f(p, U_OFFSET, 0.5 * offset / width, 0.5 * offset / height);
    set_area(p, U_BOUNDS, from, 0, 0, width, height);
    glBindTexture(GL_TEXTURE_2D, source->texture);
    double u0 = to.x * ratio / width, v0 = to.y * ratio / height;
    double u1 = (to.x + to.width) * ratio / width, v1 = (to.y + to.height) * ratio / height;
    const double uv[8] = {u0, v0, u1, v0, u0, v1, u1, v1};
    draw_quad(renderer, MAT3_IDENTITY, (struct box){to.x, to.y, to.width, to.height}, uv);
}

/*
 * Copy the pixels already drawn in buffer AREA and blur them by BLUR output
 * pixels: the texture holding them where they lie in the buffer, or 0 when the
 * driver cannot make one.
 */
static GLuint read_backdrop(struct renderer *renderer, struct pixel_box area, double blur) {
    if (area.width <= 0 || area.height <= 0) return 0;
    int buffer_width = renderer->viewport_width;
    int buffer_height = renderer->viewport_height;
    struct render_blur parameters = render_blur_parameters(blur);
    struct blur_chain *chain = blur_chain(renderer, buffer_width, buffer_height, parameters.passes);
    if (!chain) return 0;
    gl_copy_framebuffer(chain->levels[0], area.x, area.y, area.width, area.height,
                        area.x - renderer->origin_x, area.y - renderer->origin_y);
    if (!parameters.passes) return chain->levels[0]->texture;
    struct pixel_box areas[MAX_BLUR_PASSES + 1];
    for (int level = 0; level <= parameters.passes; level++) areas[level] = level_area(area, level);
    struct gl_binding saved;
    gl_save_binding(&saved);
    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_BLEND);
    for (int level = 1; level <= parameters.passes; level++) {
        blur_pass(renderer, &renderer->blur_down, chain->levels[level - 1], chain->levels[level],
                  areas[level - 1], areas[level], 2, parameters.offset);
    }
    for (int level = parameters.passes - 1; level >= 0; level--) {
        blur_pass(renderer, &renderer->blur_up, chain->levels[level + 1], chain->levels[level],
                  areas[level + 1], areas[level], 0.5, parameters.offset);
    }
    gl_restore_binding(&saved);
    renderer->viewport_width = buffer_width;
    renderer->viewport_height = buffer_height;
    glEnable(GL_BLEND);
    glEnable(GL_SCISSOR_TEST);
    return chain->levels[0]->texture;
}

/* Paints. */

bool render_draw_paint(struct renderer *renderer, const struct render_shading *shading,
                       const struct render_paint_draw *draw, struct render_report *report) {
    const struct shader *shader = shading->shader->shader;
    struct shaded *shaded = main_program(renderer, shading->shader, report);
    if (!shaded) return false;
    struct mat3 t = draw->transform;
    double pixel = draw->plane
                       ? mat3_plane_pixel(t, renderer->viewport_width, renderer->viewport_height)
                       : mat3_pixel_size(t, shading->size[0] / 2, shading->size[1] / 2);
    struct render_shader *owner = shading->shader;
    /* A pixel plane uniform would make every paint in the batch share a transform. */
    if (owner->batched && !draw->plane && shaded->program.at[U_LOCAL_X] < 0) {
        struct box bounds = mat3_box_bounds(t, draw->quad, 0);
        /* Until its batched program builds, or if it failed, the paint draws alone. */
        struct shaded *batched = bounds.width * bounds.height <= BATCH_PIXELS
                                     ? ready(renderer, shader, owner->batch_program, NULL, false)
                                     : NULL;
        if (owner->batch_program->error) owner->batched = false;
        if (batched) {
            float values[BATCH_COMPONENTS_MAX];
            pack_batch_values(shading, draw->opacity, pixel, values);
            if (draw->holed) {
                int count = ring_vertices(renderer, t, draw->quad, draw->hole);
                batch_paint(renderer, batched, values, owner->layout.components, count);
            } else {
                batch_paint_quad(renderer, batched, t, draw->quad, values,
                                 owner->layout.components);
            }
            return true;
        }
    }
    flush_batch(renderer);
    /* What is behind is read, and blurred, before the paint's program is in use. */
    GLuint backdrop = shader->backdrop ? read_backdrop(renderer, draw->area, draw->blur) : 0;
    if (shader->backdrop && !backdrop) return true;
    struct program *p = &shaded->program;
    use(renderer, p);
    set_pixel_plane(renderer, p, t);
    set_1f(p, U_OPACITY, draw->opacity);
    set_shading(shaded, shading, pixel);
    if (backdrop) {
        int width = renderer->viewport_width, height = renderer->viewport_height;
        set_rows(p, t);
        set_2f(p, U_READ_OFFSET, 0, 0);
        set_2f(p, U_READ_SIZE, width, height);
        set_area(p, U_READ_AREA, draw->area, 0, 0, width, height);
        glBindTexture(GL_TEXTURE_2D, backdrop);
    }
    ensure_unbatched_attributes(renderer);
    int count = draw->plane   ? plane_vertices(renderer, t)
                : draw->holed ? ring_vertices(renderer, t, draw->quad, draw->hole)
                              : quad_vertices(renderer, t, draw->quad, NULL);
    if (count) glDrawArrays(GL_TRIANGLES, 0, count);
    return true;
}

/* Effects. */

struct render_target *render_upload_scratch(struct renderer *renderer) {
    if (!renderer->upload_scratch) renderer->upload_scratch = render_target_create(1, 1, false);
    return renderer->upload_scratch;
}

struct render_target *render_effect_target(struct renderer *renderer, int width, int height,
                                           enum render_effect_role role) {
    flush_batch(renderer);
    int stepped_width =
        EFFECT_TARGET_STEP * MAX(1, (width + EFFECT_TARGET_STEP - 1) / EFFECT_TARGET_STEP);
    int stepped_height =
        EFFECT_TARGET_STEP * MAX(1, (height + EFFECT_TARGET_STEP - 1) / EFFECT_TARGET_STEP);
    double now = now_seconds();
    /* Exact stepped-size match so content and backdrop targets always share dimensions and
     * never sample stale outer pixels from a larger target. */
    VEC_FOR(&renderer->effect_targets, struct effect_target, entry) {
        if (entry->depth == renderer->effect_depth && entry->role == role &&
            entry->width == stepped_width && entry->height == stepped_height) {
            if (now - entry->used > TARGET_LINGER)
                trace_target(renderer, "effect woken", entry->width, entry->height, now);
            entry->used = now;
            return entry->target;
        }
    }
    struct render_target *target = render_target_create(stepped_width, stepped_height, false);
    if (!target) return NULL;
    struct effect_target *entry = vec_push(&renderer->effect_targets);
    *entry = (struct effect_target){stepped_width, stepped_height, renderer->effect_depth,
                                    role,          target,         now};
    trace_target(renderer, role == RENDER_EFFECT_BACKDROP ? "effect backdrop made" : "effect made",
                 stepped_width, stepped_height, now);
    return target;
}

void render_begin_effect(struct renderer *renderer, const struct render_target *content,
                         const struct render_target *backdrop, struct pixel_box area, int origin_x,
                         int origin_y, struct render_effect_scope *scope) {
    flush_batch(renderer);
    /* What is drawn so far, behind the effect, before the content replaces it. */
    if (backdrop) {
        gl_copy_framebuffer(backdrop, area.x - origin_x, area.y - origin_y, area.width, area.height,
                            area.x - renderer->origin_x, area.y - renderer->origin_y);
    }
    scope->viewport_width = renderer->viewport_width;
    scope->viewport_height = renderer->viewport_height;
    scope->depth = renderer->effect_depth;
    scope->origin_x = renderer->origin_x;
    scope->origin_y = renderer->origin_y;
    memcpy(scope->scissor, renderer->scissor, sizeof(scope->scissor));
    scope->clip = renderer->clip;
    renderer->effect_depth++;
    renderer->origin_x = origin_x;
    renderer->origin_y = origin_y;
    renderer->clip = (struct render_clip){0};
    render_target_bind_offset(content, origin_x, origin_y, renderer->viewport_width,
                              renderer->viewport_height, &scope->binding);
    render_set_scissor(renderer, area.x, area.y, area.width, area.height);
    render_clear(renderer, 0, 0, 0, 0);
}

void render_begin_surface(struct renderer *renderer, const struct render_target *target,
                          struct render_effect_scope *scope) {
    flush_batch(renderer);
    int width = renderer->viewport_width, height = renderer->viewport_height;
    renderer->viewport_width = target->width;
    renderer->viewport_height = target->height;
    struct pixel_box area = {0, 0, target->width, target->height};
    render_begin_effect(renderer, target, NULL, area, 0, 0, scope);
    scope->viewport_width = width;
    scope->viewport_height = height;
}

void render_end_effect(struct renderer *renderer, const struct render_effect_scope *scope) {
    flush_batch(renderer);
    gl_restore_binding(&scope->binding);
    renderer->viewport_width = scope->viewport_width;
    renderer->viewport_height = scope->viewport_height;
    renderer->effect_depth = scope->depth;
    renderer->origin_x = scope->origin_x;
    renderer->origin_y = scope->origin_y;
    renderer->clip = scope->clip;
    const int *s = scope->scissor;
    render_set_scissor(renderer, s[0], s[1], s[2], s[3]);
}

void render_draw_effect(struct renderer *renderer, const struct render_shading *shading,
                        const struct render_effect_draw *draw, const struct render_target *content,
                        const struct render_target *backdrop, struct pixel_box area, int origin_x,
                        int origin_y, struct render_report *report) {
    flush_batch(renderer);
    struct shaded *shaded = shading ? main_program(renderer, shading->shader, report) : NULL;
    struct program *p = shaded ? &shaded->program : &renderer->passthrough->program;
    use(renderer, p);
    set_pixel_plane(renderer, p, draw->transform);
    struct box quad = draw->quad;
    set_rows(p, draw->transform);
    set_2f(p, U_READ_OFFSET, origin_x, origin_y);
    set_2f(p, U_READ_SIZE, content->width, content->height);
    /* Samples stay inside the pixels this draw rendered. */
    set_area(p, U_READ_AREA, area, origin_x, origin_y, content->width, content->height);
    set_1f(p, U_OPACITY, draw->opacity);
    if (shaded)
        set_shading(
            shaded, shading,
            mat3_pixel_size(draw->transform, quad.x + quad.width / 2, quad.y + quad.height / 2));
    if (backdrop) {
        glActiveTexture(GL_TEXTURE1);
        glBindTexture(GL_TEXTURE_2D, backdrop->texture);
        glActiveTexture(GL_TEXTURE0);
    }
    glBindTexture(GL_TEXTURE_2D, content->texture);
    draw_quad(renderer, draw->transform, quad, NULL);
    if (backdrop) {
        glActiveTexture(GL_TEXTURE1);
        glBindTexture(GL_TEXTURE_2D, 0);
        glActiveTexture(GL_TEXTURE0);
    }
}

/* Hardware-instanced primitive rendering. */

bool render_supports_instancing(const struct renderer *renderer) {
    return renderer && renderer->instanced_program.handle && renderer->draw_elements_instanced &&
           renderer->vertex_attrib_divisor;
}

static void ensure_unit_quad(struct renderer *renderer) {
    if (renderer->unit_quad_vbo) return;
    static const float corners[8] = {0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 1.0f, 1.0f, 1.0f};
    glGenBuffers(1, &renderer->unit_quad_vbo);
    glBindBuffer(GL_ARRAY_BUFFER, renderer->unit_quad_vbo);
    glBufferData(GL_ARRAY_BUFFER, sizeof corners, corners, GL_STATIC_DRAW);
    glBindBuffer(GL_ARRAY_BUFFER, 0);
}

static GLuint sync_instance_vbo(struct renderer *renderer, const struct instance_buffer *buf) {
    struct instance_vbo *ivbo = slot_find(&renderer->instance_vbos, buf->slot);
    if (!ivbo) {
        ivbo = xcalloc(1, sizeof *ivbo);
        glGenBuffers(1, &ivbo->vbo);
        slot_insert(&renderer->instance_vbos, buf->slot, ivbo);
    }
    if (ivbo->generation != buf->generation || ivbo->count != buf->count) {
        glBindBuffer(GL_ARRAY_BUFFER, ivbo->vbo);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)buf->count * sizeof(struct gpu_instance)),
                     buf->records, GL_STATIC_DRAW);
        glBindBuffer(GL_ARRAY_BUFFER, 0);
        ivbo->generation = buf->generation;
        ivbo->count = buf->count;
    }
    ivbo->used = now_seconds();
    return ivbo->vbo;
}

/* Without divisors, pair each corner with its own copy of the record. The regular
 * batch limits bound both scratch space and the 16-bit indices even for huge layers. */
static void batch_instances(struct renderer *renderer, const struct gpu_instance *records,
                            uint32_t count) {
    const int stride = 2 + sizeof(struct gpu_instance) / sizeof(float);
    for (uint32_t i = 0; i < count; i++) {
        float *out = batch_reserve(renderer, BATCH_INSTANCES, NULL, 0, stride, 4, true);
        for (int corner = 0; corner < 4; corner++, out += stride) {
            out[0] = corner & 1;
            out[1] = corner >> 1;
            memcpy(out + 2, &records[i], sizeof records[i]);
        }
    }
}

void render_draw_instances(struct renderer *renderer, const struct instance_buffer *buf,
                           const struct render_instances_draw *draw,
                           const struct instance_range *ranges, int range_count) {
    if (!renderer || !buf || !buf->count || !ranges || range_count <= 0) return;
    if (!renderer->instanced_program.handle) return;
    flush_batch(renderer);

    struct program *p = &renderer->instanced_program;
    use(renderer, p);
    set_pixel_plane(renderer, p, draw->transform);
    set_rows(p, draw->transform);
    set_1f(p, U_PAD, mat3_pixel_extent(draw->transform, buf->bounds));
    set_1f(p, U_OPACITY, draw->opacity);
    set_1f(p, U_TIME, draw->time);
    set_1f(p, U_PULSE, draw->pulse);
    set_4f(p, U_BORDER_COLOR, draw->border_color[0], draw->border_color[1], draw->border_color[2],
           draw->border_color[3]);

    if (!render_supports_instancing(renderer)) {
        for (int r = 0; r < range_count; r++) {
            uint32_t start = ranges[r].start;
            if (start >= buf->count) continue;
            batch_instances(renderer, buf->records + start,
                            MIN(ranges[r].count, buf->count - start));
        }
        flush_batch(renderer);
        return;
    }
    ensure_unit_quad(renderer);
    GLuint vbo = sync_instance_vbo(renderer, buf);
    const GLsizei stride = (GLsizei)sizeof(struct gpu_instance);

    glBindBuffer(GL_ARRAY_BUFFER, renderer->unit_quad_vbo);
    glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 2 * (GLsizei)sizeof(float), 0);
    renderer->vertex_attrib_divisor(0, 0);

    glEnableVertexAttribArray(3);
    glBindBuffer(GL_ARRAY_BUFFER, vbo);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ensure_quad_ebo(renderer));
    renderer->vertex_attrib_divisor(1, 1);
    renderer->vertex_attrib_divisor(2, 1);
    renderer->vertex_attrib_divisor(3, 1);

    for (int r = 0; r < range_count; r++) {
        uint32_t start = ranges[r].start;
        uint32_t count = ranges[r].count;
        if (!count || start >= buf->count) continue;
        count = MIN(count, buf->count - start);
        instance_attributes(stride, (uintptr_t)start * sizeof(struct gpu_instance));
        renderer->draw_elements_instanced(GL_TRIANGLES, 6, GL_UNSIGNED_SHORT, 0,
                                          (GLsizei)count);
    }

    renderer->vertex_attrib_divisor(1, 0);
    renderer->vertex_attrib_divisor(2, 0);
    renderer->vertex_attrib_divisor(3, 0);
    glDisableVertexAttribArray(3);
    glBindBuffer(GL_ARRAY_BUFFER, 0);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0);
    renderer->attrs_unbatched = false;
}
