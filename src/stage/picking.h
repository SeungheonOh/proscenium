/*
 * Main thread. Project a point on the presented viewport onto a mesh, then
 * into the logical pixels of its UI surface. Geometry comes from a validated
 * GPU frame. No GPU readback and no director round trip.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "core/geometry.h"

struct gpu_frame;
struct pick_view;

/* INVERSE maps output-logical coordinates to viewport-local coordinates.
 * NULL for empty viewports and frames with no pickable draws. MASKS are
 * borrowed for the initial hit test only. Grabs retain the geometry. */
struct pick_view *pick_view_create(struct gpu_frame *frame, struct mat3 inverse, double width,
                                   double height, double radius, const struct box *clip,
                                   const struct box_clip *masks);
struct pick_view *pick_view_ref(struct pick_view *view);
void pick_view_destroy(struct pick_view *view);

/* Register an interactive texture and its logical size before picking. */
void pick_view_surface(struct pick_view *view, uint32_t id, double width, double height);

/* Exclude a failed viewport from new hits. Existing grabs keep their geometry. */
void pick_view_set_visible(struct pick_view *view, bool visible);

/* Initial hit test in a live display list. SURFACE 0 denotes the GPU node
 * itself. Child hits must match the same frontmost surface. */
bool pick_view_accepts(struct pick_view *view, uint32_t surface, double x, double y);

/* After capture, continue on the original surface even past its edges. */
bool pick_view_map(struct pick_view *view, uint32_t surface, double *x, double *y);

/* Optional object identifier of the frontmost triangle, or 0. */
uint32_t pick_view_object(struct pick_view *view, double x, double y);

/* Reverse a surface point for warp-to-window. Fails when the point lies
 * outside the mesh or the projected point is occluded in this viewport. */
bool pick_view_project(struct pick_view *view, uint32_t surface, double *x, double *y);
