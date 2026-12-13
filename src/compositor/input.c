/*
 * Seat input routing.
 *
 * Input is resolved synchronously against the last presented hit list, so
 * clients never wait for the director. Windows and pages receive their input
 * directly; compositor-drawn nodes and bindings turn input into director events.
 * The cursor is wlroots', on a hardware plane where the output has one, so
 * pointer motion over a still scene costs no frame.
 */
#define _GNU_SOURCE
#include "compositor/input.h"
#include "ui/instances.h"

#include <libgen.h>
#include <limits.h>
#include <linux/input-event-codes.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <drm_fourcc.h>
#include <libinput.h>
#include <wlr/backend/libinput.h>
#include <wlr/backend/session.h>
#include <wlr/interfaces/wlr_buffer.h>
#include <wlr/interfaces/wlr_keyboard.h>
#include <wlr/interfaces/wlr_pointer.h>
#include <wlr/types/wlr_compositor.h>
#include <wlr/types/wlr_cursor.h>
#include <wlr/types/wlr_cursor_shape_v1.h>
#include <wlr/types/wlr_data_device.h>
#include <wlr/types/wlr_idle_inhibit_v1.h>
#include <wlr/types/wlr_idle_notify_v1.h>
#include <wlr/types/wlr_input_device.h>
#include <wlr/types/wlr_keyboard.h>
#include <wlr/types/wlr_output_layout.h>
#include <wlr/types/wlr_pointer.h>
#include <wlr/types/wlr_pointer_constraints_v1.h>
#include <wlr/types/wlr_pointer_gestures_v1.h>
#include <wlr/types/wlr_relative_pointer_v1.h>
#include <wlr/types/wlr_seat.h>
#include <wlr/types/wlr_touch.h>
#include <wlr/types/wlr_virtual_keyboard_v1.h>
#include <wlr/types/wlr_virtual_pointer_v1.h>
#include <wlr/types/wlr_xdg_shell.h>
#include <wlr/types/wlr_xcursor_manager.h>
#include <wlr/util/log.h>
#include <xkbcommon/xkbcommon.h>

#include "stage/display.h"
#include "stage/link.h"
#include "stage/picking.h"
#include "stage/stage.h"
#include "web/web.h"
#include "web/webnode.h"

/* Keys repeat as GNOME's keyboard does, unless the world says otherwise: after half a
 * second, 33 a second. */
#define REPEAT_DELAY 500
#define REPEAT_RATE 33
/* Most idle thresholds the director watches at once. */
#define IDLE_WATCH_MOST 8
/* Multi-click detection window (seconds) and pointer jitter tolerance (logical pixels). */
#define MULTI_CLICK_TIME 0.4
#define MULTI_CLICK_DISTANCE 6.0
#define TOUCH_HOLD_MS 190
#define TOUCH_SCROLL_SLOP 12.0
#define TOUCH_SLOT_COUNT 16
/* How far from a corner, along a window's edge, its resize border takes both edges. */
#define BORDER_CORNER 18.0

enum button_kind {
    BUTTON_MANIPULATION,
    BUTTON_CAPTURE,
    BUTTON_CLIENT,
};

struct button {
    uint32_t code;
    enum button_kind kind;
    struct hit hit; /* a client's, holding an implicit grab */
};

/* How input behaves, as the world set it with `set-input`. */
struct input_settings {
    /* Keys a second, 0 for none, after DELAY ms. */
    int repeat_rate, repeat_delay;
    bool hide_cursor_on_key;
    /* Touchpads. */
    bool natural_scroll, tap_to_click, clickfinger;
    double scroll_factor;
    /* Mice, and every other pointer scrolling but by fingers. */
    bool mouse_natural_scroll;
    double mouse_scroll_factor;
    /* Keyboards start with Num Lock on. */
    bool numlock;
};

static const struct input_settings DEFAULT_SETTINGS = {
    .repeat_rate = REPEAT_RATE,
    .repeat_delay = REPEAT_DELAY,
    .natural_scroll = true,
    .tap_to_click = true,
    .scroll_factor = 1,
    .mouse_scroll_factor = 1,
};

/* A threshold of time without input the director watches. */
struct idle_watch {
    double seconds;
    bool idle;
};

struct keyboard {
    struct wl_list link;
    struct server *server;
    struct wlr_keyboard *wlr_keyboard;
    struct wl_listener key, modifiers, destroy;
};

struct shortcut {
    struct node *node; /* referenced */
    char key[64];
    /* Digits bind by position, as Shift changes their keysym: evdev KEY_1..KEY_0. */
    uint32_t physical;
    uint32_t modifiers;
    bool repeat;
    /* It runs while the session is locked, as no other does. */
    bool while_locked;
};

struct pressed_key {
    uint32_t keycode;
    struct node *shortcut; /* referenced; NULL for a key forwarded */
    bool repeat;
    /* The director held the keyboard when it was pressed: its release goes there too. */
    bool grabbed;
    /* Pressed while locked, or switching terminals: no one hears of it, its release neither. */
    bool held_back;
};

/* A key as the director hears of it: its keysym's name and the text it types. */
struct key_names {
    char name[64];
    char text[16];
    bool repeats;
};

struct input {
    struct server *server;
    /* While a device's scroll is dispatched: the event as the device sent it. */
    const struct wlr_pointer_axis_event *axis_raw;
    struct hit hovered;
    bool has_hovered;
    /* The pointer is on the resize border of the window it entered, at these edges. */
    uint32_t border_edges;
    struct node *entered; /* referenced */
    struct node *capture; /* referenced */
    /* During capture ENTERED stays put for director events, while native
     * feedback follows the part of the pressed subtree still under the pointer. */
    struct node *primary, *over_press;
    struct node *progress_binding;
    uint32_t progress_button;
    double progress_x, progress_y;
    struct button buttons[16];
    int button_count;
    double last_press_time;
    uint32_t last_press_button;
    double last_press_x, last_press_y;
    int click_count;
    struct node *gesture; /* referenced binding receiving gesture events */
    /* The output the drag icon was last drawn on. */
    struct output *drag_output;
    /* Last output whose pointer shaders were invalidated by pointer motion. */
    struct output *pointer_shader_output;
    /* The gesture under way went to the director, not to clients. */
    bool gesture_taken;
    /* A gesture that went to a client, begun and not yet ended: 1 + its GESTURE_ kind. */
    int client_gesture;
    double gesture_scale;
    struct manipulation *manipulation, *gesture_manipulation;
    /* The surface a client button was pressed on, which motion and releases go to
     * until every client button is up. */
    struct wlr_surface *grab_surface;

    /* The cursor its client set, by surface or by shape, and what is shown now. */
    bool client_cursor_set;
    struct wlr_surface *client_cursor;
    const char *client_cursor_shape;
    int hotspot_x, hotspot_y;
    const char *shown_name;
    /* The theme's cursor for each shape, once looked up. */
    const char *shape_names[CURSOR_COUNT];
    struct wlr_surface *shown_surface;
    bool shown_hidden;
    /* An image of nothing, which a hidden cursor shows; see show_shape. */
    struct wlr_buffer *clear_cursor;
    /* A key hid the cursor until the pointer next moves. */
    bool key_hidden;
    /* The client's cursor surface shows as hidden until it commits a buffer. */
    bool cursor_unbuffered;
    /* A warp moves the pointer: what it is over hears no pointermove. */
    bool warping;
    /* A finger presses as the pointer: resize borders are for the mouse. */
    bool touch_press;

    struct input_settings settings;
    struct wl_list pointer_devices; /* struct pointer_device */

    /* Idle: when input last came, the thresholds the director watches, the timer that
     * checks the nearest, and whether a shown surface inhibits idling. */
    double last_input;
    struct idle_watch idle_watches[IDLE_WATCH_MOST];
    int idle_watch_count;
    struct wl_event_source *idle_timer;
    bool idle_armed, idle_inhibited;
    /* A shown window inhibits idling; the director does, for what inhibits it outside
     * Wayland (an application's ScreenSaver inhibit). Either is IDLE_INHIBITED. */
    bool windows_inhibit, director_inhibits;
    struct wl_listener new_inhibitor;

    struct vec shortcuts; /* struct shortcut */
    struct vec pressed;   /* struct pressed_key */
    struct wl_event_source *repeat_timer;
    struct node *repeating;
    /* Or a key the director's keyboard grab repeats. */
    bool repeating_grab;
    struct key_names repeat_names;
    uint32_t repeat_keycode;

    struct wlr_drag *drag;
    struct wl_listener drag_destroy;
    struct wlr_pointer_constraint_v1 *constraint;
    struct wl_listener constraint_destroy;
    struct web_page *keyboard_page;
    /* What the seat holds while the session is locked; see hold_seat. */
    struct wlr_seat_pointer_grab lock_pointer;
    struct wlr_seat_keyboard_grab lock_keyboard;
    struct wlr_seat_touch_grab lock_touch;
    struct wl_listener pointer_grab_begin, keyboard_grab_begin, touch_grab_begin;
    struct wl_event_source *relock;
    bool virtual_devices;
    struct wl_listener virtual_keyboard, virtual_pointer;
    struct wl_global *virtual_keyboard_global, *virtual_pointer_global;
    /* The one client that sees the virtual devices on a real seat; empty on a headless one. */
    char drive[PATH_MAX];

    /* Windows agents sent input, kept drawing until a while after. */
    struct agent_wake {
        struct window *window;
        double until;
    } wakes[8];
    int wake_count;
    struct wl_event_source *wake_timer;

    struct wl_list touch_devices; /* struct touch_device */
    struct touch_slot {
        bool active;
        int32_t id;
        bool is_client;
        bool consumed; /* Finger joined a multi-touch pinch; ignore until up. */
        struct hit hit;
        struct hit wheel_hit;
        bool has_wheel_hit;
        double start_x, start_y, last_x, last_y;
        bool scrolling, dragging, drag_feedback;
        int scroll_axes; /* 0=none, 1=vertical, 2=horizontal, 3=both */
        int axis_lock;   /* 0=none, 1=vertical, 2=horizontal, 3=free */
        bool sent_v, sent_h;
        double vel_x, vel_y, last_move_at;
    } touch_slots[TOUCH_SLOT_COUNT];
    struct {
        bool active;
        int32_t ids[2];
        double start_dist;
        double last_cx, last_cy;
        double last_angle;
    } touch_pinch;
    struct {
        int32_t hold_id;
        bool hold_armed;
        double last_tap_at, last_tap_x, last_tap_y;
        struct wl_event_source *hold_timer, *fling_timer;
        struct touch_fling {
            bool active;
            struct hit hit;
            double x, y;
            double vx, vy;
            double last_at;
        } flings[4];
    } touch_emu;
};

struct touch_device {
    struct wl_list link;
    struct server *server;
    struct wlr_input_device *device;
    struct wl_listener destroy;
};

/* A libinput pointer, kept to configure again as settings change. */
struct pointer_device {
    struct wl_list link;
    struct wlr_input_device *device;
    struct wl_listener destroy;
};

struct idle_inhibitor {
    struct server *server;
    struct wlr_idle_inhibitor_v1 *inhibitor;
    struct wl_listener destroy;
};

static struct input *input_of(struct server *server) {
    return server->input;
}

static void clear_hit(struct hit *hit);

static void stop_touch_fling(struct input *in) {
    for (int i = 0; i < 4; i++) {
        if (in->touch_emu.flings[i].active) {
            clear_hit(&in->touch_emu.flings[i].hit);
            in->touch_emu.flings[i].active = false;
        }
    }
    if (in->touch_emu.fling_timer) wl_event_source_timer_update(in->touch_emu.fling_timer, 0);
}

static void stop_touch_fling_target(struct input *in, const struct window *window,
                                    const struct web_page *page) {
    bool any = false;
    for (int i = 0; i < 4; i++) {
        struct touch_fling *f = &in->touch_emu.flings[i];
        if (!f->active) continue;
        if ((window && f->hit.window == window) || (page && f->hit.page == page)) {
            clear_hit(&f->hit);
            f->active = false;
        } else {
            any = true;
        }
    }
    if (!any && in->touch_emu.fling_timer) wl_event_source_timer_update(in->touch_emu.fling_timer, 0);
}

static void sync_constraint(struct server *server);
static void hide_cursor(struct server *server);

/* Layout. */

struct output *input_pointer_output(struct server *server, double *x, double *y) {
    struct output *output = output_at(server, server->cursor->x, server->cursor->y);
    *x = *y = 0;
    if (!output) return NULL;
    *x = server->cursor->x - output->offset_x;
    *y = server->cursor->y - output->offset_y;
    return output;
}

void input_clamp_pointer(struct server *server) {
    struct input *in = input_of(server);
    if (in && in->shown_hidden) hide_cursor(server);
    struct output *output = output_at(server, server->cursor->x, server->cursor->y);
    if (!output) return;
    double x = CLAMP(server->cursor->x, output->offset_x, output->offset_x + output->width - 1e-6);
    double y = CLAMP(server->cursor->y, output->offset_y, output->offset_y + output->height - 1e-6);
    wlr_cursor_warp_closest(server->cursor, NULL, x, y);
}

void input_center_pointer(struct server *server, struct output *output) {
    struct input *in = input_of(server);
    if (in && in->shown_hidden) hide_cursor(server);
    wlr_cursor_warp_closest(server->cursor, NULL, output->offset_x + output->width / 2,
                            output->offset_y + output->height / 2);
}

/* Picking. */

/* Project once, then apply all clip and local transforms on the same
 * plane. A grabbed point may travel beyond its clipping ancestors. */
static bool hit_local(const struct hit *hit, double x, double y, bool clip, double *lx,
                      double *ly) {
    if (hit->pick_surface && !pick_view_map(hit->projection, hit->pick_surface, &x, &y))
        return false;
    if (clip) {
        if (hit->clipped && !(x >= hit->clip.x && x <= box_right(hit->clip) && y >= hit->clip.y &&
                              y <= box_bottom(hit->clip)))
            return false;
        if (hit->inverse.g * x + hit->inverse.h * y + hit->inverse.i < NEAREST_DEPTH) return false;
        if (!box_clip_contains(hit->masks, x, y)) return false;
    }
    mat3_apply(hit->inverse, x, y, lx, ly);
    return true;
}

/* Output-logical point (X, Y) in the content of HIT's window or page. */
static bool hit_content(const struct hit *hit, double x, double y, double *cx, double *cy) {
    double lx, ly;
    if (!hit_local(hit, x, y, false, &lx, &ly)) return false;
    mat3_apply(hit->content, lx, ly, cx, cy);
    return true;
}

static bool hit_accepts(const struct hit *hit, double x, double y) {
    double lx, ly;
    if (!hit_local(hit, x, y, true, &lx, &ly)) return false;
    struct box box = {0, 0, hit->width, hit->height};
    if (hit->window || hit->page) {
        /* The window mask leaves popups beyond its box untouched. */
        if (lx >= 0 && ly >= 0 && lx <= hit->width && ly <= hit->height &&
            !box_contains_rounded(box, hit->radius, lx, ly))
            return false;
        double cx, cy;
        mat3_apply(hit->content, lx, ly, &cx, &cy);
        const struct wlr_box *b = &hit->content_bounds;
        if (!(cx >= b->x && cx <= b->x + b->width && cy >= b->y && cy <= b->y + b->height))
            return false;
        if (hit->page) return true;
        double sx, sy;
        return window_presentable(hit->window) && window_surface_at(hit->window, cx, cy, &sx, &sy);
    }
    /* A background is an infinite plane; sized nodes accept their own box. */
    return !hit->sized || box_contains_rounded(box, hit->radius, lx, ly);
}

static bool no_node(const struct node *node) {
    return false;
}

/* The edges of HIT's window whose resize border holds output point (X, Y): the band its
 * node's resizeBorder lays around the outside of its box, where a press resizes it. Within
 * BORDER_CORNER of a corner along an edge, the corner's two edges; 0 off the band. */
static uint32_t border_edges(const struct hit *hit, double x, double y) {
    if (!hit->window || !hit->sized || !hit->node) return 0;
    const struct node *node = hit->node;
    double band = node_number(node, PROP_RESIZE_BORDER, 0);
    if (!(band > 0) || !(node_bool(node, PROP_RESIZABLE) || node_bool(node, PROP_RESIZE_REQUEST)))
        return 0;
    double lx, ly, width = hit->width, height = hit->height;
    if (!hit_local(hit, x, y, true, &lx, &ly)) return 0;
    if (lx < -band || ly < -band || lx > width + band || ly > height + band) return 0;
    if (lx >= 0 && lx <= width && ly >= 0 && ly <= height) return 0;
    uint32_t edges = (ly < 0 ? 1 : ly > height ? 2 : 0) | (lx < 0 ? 4 : lx > width ? 8 : 0);
    if (!(edges & 12)) edges |= lx < BORDER_CORNER ? 4 : lx > width - BORDER_CORNER ? 8 : 0;
    else if (!(edges & 3)) edges |= ly < BORDER_CORNER ? 1 : ly > height - BORDER_CORNER ? 2 : 0;
    return edges;
}

/* Whether output point (X, Y) is on a popup of HIT's window. */
static bool on_popup(const struct hit *hit, double x, double y) {
    if (hit->window->type != WINDOW_XDG || !window_presentable(hit->window) ||
        !hit_accepts(hit, x, y))
        return false;
    double cx, cy, sx, sy;
    if (!hit_content(hit, x, y, &cx, &cy)) return false;
    return wlr_xdg_surface_popup_surface_at(hit->window->toplevel->base, cx, cy, &sx, &sy);
}

/* The topmost hit under layout coordinates (lx, ly) that is a client or satisfies WANTS.
 * With EDGES, a window's resize border counts too, setting EDGES for it, else 0. */
static struct hit *pick_edges_at(struct server *server, double lx, double ly,
                                 bool (*wants)(const struct node *), uint32_t *edges) {
    if (edges) *edges = 0;
    struct output *output = output_at(server, lx, ly);
    if (!output) return NULL;
    double x = lx - output->offset_x;
    double y = ly - output->offset_y;
    size_t count;
    struct hit *hits = display_hits(output, &count);
    for (size_t i = 0; i < count; i++) {
        struct hit *hit = &hits[i];
        if (!(hit->window || hit->page) && !wants(hit->node)) continue;
        /* Hits may be a frame old: their node may be gone. */
        if (hit->node && hit->node->state != NODE_LIVE) continue;
        /* Locked, a client takes nothing, and passes nothing to what lies under it. */
        if (server->seat_state.locked && (hit->window || hit->page)) return NULL;
        if (hit->projection && !pick_view_accepts(hit->projection, hit->pick_surface, x, y))
            continue;
        /* The border lies over what a client draws outside its box, such as its shadow or
         * its own edges, but not over its popups. */
        if (edges && (*edges = border_edges(hit, x, y)) && !on_popup(hit, x, y)) return hit;
        if (edges) *edges = 0;
        if (hit_accepts(hit, x, y)) return hit;
    }
    return NULL;
}

static struct hit *pick_at(struct server *server, double lx, double ly,
                           bool (*wants)(const struct node *)) {
    return pick_edges_at(server, lx, ly, wants, NULL);
}

/* The topmost hit under the pointer that is a client or satisfies WANTS. */
static struct hit *pick(struct server *server, bool (*wants)(const struct node *)) {
    return pick_at(server, server->cursor->x, server->cursor->y, wants);
}

/* The same, or a window whose resize border is under it, at EDGES. */
static struct hit *pick_edges(struct server *server, bool (*wants)(const struct node *),
                              uint32_t *edges) {
    return pick_edges_at(server, server->cursor->x, server->cursor->y, wants, edges);
}

/* Director events. */

static void pointer_payload(struct server *server, struct json_writer *w, const struct hit *hit) {
    double x, y;
    struct output *output = input_pointer_output(server, &x, &y);
    if (!output) return;
    double world_x, world_y;
    camera_world_point(output, x, y, &world_x, &world_y);
    json_key(w, "output");
    json_string(w, output_name(output));
    json_key(w, "screen-x");
    json_number(w, x);
    json_key(w, "screen-y");
    json_number(w, y);
    json_key(w, "world-x");
    json_number(w, world_x);
    json_key(w, "world-y");
    json_number(w, world_y);
    json_key(w, "modifiers");
    modifiers_write(server->seat_state.modifiers, w);
    if (!hit) return;
    double lx, ly, px = x, py = y;
    if (hit->pick_surface) {
        if (!pick_view_map(hit->projection, hit->pick_surface, &px, &py)) return;
    } else if (hit->projection) {
        uint32_t object = pick_view_object(hit->projection, x, y);
        if (object) {
            json_key(w, "object-id");
            json_int(w, object);
        }
    }
    mat3_apply(hit->inverse, px, py, &lx, &ly);
    if (hit->has_parent_inverse) mat3_apply(hit->parent_inverse, px, py, &px, &py);
    json_key(w, "x");
    json_number(w, px);
    json_key(w, "y");
    json_number(w, py);
    json_key(w, "local-x");
    json_number(w, lx);
    json_key(w, "local-y");
    json_number(w, ly);
    if (hit->node && hit->node->kind == KIND_INSTANCES) {
        struct instance_buffer *buf = instances_node_buffer(hit->node);
        int32_t inst = buf ? instance_buffer_hit(buf, lx, ly) : -1;
        json_key(w, "instance");
        json_int(w, inst);
    }
}

/* NAME, a pointer event, as NODE receives it: bindings get down, move and up. */
static enum event_name pointer_event_name(const struct node *node, enum event_name name) {
    if (node->kind != KIND_POINTER_BINDING) return name;
    switch (name) {
    case EVENT_POINTERDOWN: return EVENT_DOWN;
    case EVENT_POINTERMOVE: return EVENT_MOVE;
    case EVENT_POINTERUP: return EVENT_UP;
    default: return name;
    }
}

static void emit_pointer(struct server *server, struct node *node, enum event_name name, int button,
                         const struct hit *hit) {
    struct event event;
    if (!event_begin(server, &event, node, name)) return;
    if (button >= 0) {
        json_key(&event.writer, "button");
        json_int(&event.writer, button);
    }
    if (name == EVENT_POINTERDOWN) {
        json_key(&event.writer, "click-count");
        json_int(&event.writer, input_of(server)->click_count);
    }
    pointer_payload(server, &event.writer, hit);
    event_end(server, &event);
}

/* Notify a <Window> or <Web> node that directly handles onPointerDown without bubbling an unpaired
 * pointerdown to ancestor drag/pan handlers (which won't receive pointerup for client grabs). */
static void emit_client_pointerdown(struct server *server, const struct hit *hit, int button,
                                    double lx, double ly, bool use_touch_coords) {
    if (!hit || !hit->node || hit->node->state != NODE_LIVE) return;
    if (!node_handles(hit->node, EVENT_POINTERDOWN)) return;
    double saved_x = server->cursor->x, saved_y = server->cursor->y;
    if (use_touch_coords) wlr_cursor_warp(server->cursor, NULL, lx, ly);
    emit_pointer(server, hit->node, EVENT_POINTERDOWN, button, hit);
    if (use_touch_coords) wlr_cursor_warp(server->cursor, NULL, saved_x, saved_y);
}

/* NODE's hit as presented now, which may have moved since a press. */
static struct hit *node_hit_on(struct output *output, const struct node *node) {
    if (!output || !node) return NULL;
    size_t count;
    struct hit *hits = display_hits(output, &count);
    for (size_t i = 0; i < count; i++) {
        if (hits[i].node == node) return &hits[i];
    }
    return NULL;
}

static struct hit *node_hit(struct server *server, const struct node *node) {
    double x, y;
    return node_hit_on(input_pointer_output(server, &x, &y), node);
}

bool input_surface_hit(struct output *output, const struct node *node, const struct hit **hit) {
    for (const struct node *at = node->parent; at; at = at->parent) {
        if (at->kind != KIND_SURFACE) continue;
        const struct hit *shown = node_hit_on(output, node);
        *hit = shown && shown->pick_surface ? shown : NULL;
        return true;
    }
    return false;
}

static struct hit *capture_hit(struct server *server) {
    return node_hit(server, input_of(server)->capture);
}

static void emit_capture(struct server *server, enum event_name name, int button) {
    struct input *in = input_of(server);
    if (in->capture)
        emit_pointer(server, in->capture, pointer_event_name(in->capture, name), button,
                     capture_hit(server));
}

/* The window under the pointer, or whose resize border is: for bindings, the band is its
 * window's. */
static struct window *window_under(struct server *server) {
    uint32_t edges;
    struct hit *hit = pick_edges(server, no_node, &edges);
    return hit ? hit->window : NULL;
}

static void set_ref(struct node **slot, struct node *node) {
    if (node) node_ref(node);
    if (*slot) node_unref(*slot);
    *slot = node;
}

static void copy_hit(struct hit *out, const struct hit *hit) {
    *out = *hit;
    out->masks = NULL; /* A grab keeps its transforms beyond the display list's lifetime. */
    if (out->projection) pick_view_ref(out->projection);
    if (out->node) node_ref(out->node);
    if (out->window) window_ref(out->window);
}

static void clear_hit(struct hit *hit) {
    if (hit->projection) pick_view_destroy(hit->projection);
    if (hit->node) node_unref(hit->node);
    if (hit->window) window_unref(hit->window);
    *hit = (struct hit){0};
}

/* Client pointer focus. */

static bool drag_active(struct server *server) {
    return input_of(server)->drag != NULL;
}

/* The client hit holding an implicit grab because one of its buttons is pressed. */
static struct hit *client_grab(struct input *in) {
    for (int i = 0; i < in->button_count; i++) {
        if (in->buttons[i].kind == BUTTON_CLIENT) return &in->buttons[i].hit;
    }
    return NULL;
}

/* A grab follows the current presentation. Keep the press geometry if a
 * surface has disappeared or turned away from the camera during the grab. */
static const struct hit *grab_at(struct server *server, const struct hit *grab, double lx,
                                 double ly) {
    struct output *output = output_at(server, lx, ly);
    const struct hit *now = node_hit_on(output, grab->node);
    if (!now || now->window != grab->window || now->page != grab->page) return grab;
    if (now->pick_surface && now->projection != grab->projection) {
        double x = lx - output->offset_x, y = ly - output->offset_y;
        if (!pick_view_map(now->projection, now->pick_surface, &x, &y)) return grab;
    }
    return now;
}

static const struct hit *current_grab(struct server *server, const struct hit *grab) {
    return grab_at(server, grab, server->cursor->x, server->cursor->y);
}

static uint32_t time_msec(void) {
    return (uint32_t)(now_nanoseconds() / 1000000);
}

/* The pointer in HIT's content coordinates; with CLAMP, kept inside the content, as a
 * page held by a press sees it. */
static bool content_point(struct server *server, const struct hit *hit, bool clamp, double *cx,
                          double *cy) {
    double x, y;
    if (!input_pointer_output(server, &x, &y) || !hit_content(hit, x, y, cx, cy)) return false;
    if (clamp) {
        const struct wlr_box *b = &hit->content_bounds;
        *cx = CLAMP(*cx, (double)b->x, b->x + b->width - 1e-6);
        *cy = CLAMP(*cy, (double)b->y, b->y + b->height - 1e-6);
    }
    return true;
}

/* Pointer motion for HIT's client; with GRAB, to the surface its press went to,
 * wherever the pointer is. */
static void deliver_motion(struct server *server, const struct hit *hit, bool grab) {
    struct input *in = input_of(server);
    double cx, cy;
    if (!content_point(server, hit, grab && hit->page, &cx, &cy)) return;
    if (hit->page) {
        web_page_pointer_motion(hit->page, cx, cy);
        return;
    }
    if (!hit->window || !window_presentable(hit->window)) return;
    double sx, sy;
    struct wlr_surface *surface;
    int ox, oy;
    if (grab && in->grab_surface &&
        window_surface_offset(hit->window, in->grab_surface, &ox, &oy)) {
        surface = in->grab_surface;
        sx = cx - ox;
        sy = cy - oy;
    } else {
        surface = window_surface_at(hit->window, cx, cy, &sx, &sy);
    }
    if (!surface) return;
    if (surface != server->seat->pointer_state.focused_surface)
        wlr_seat_pointer_notify_enter(server->seat, surface, sx, sy);
    wlr_seat_pointer_notify_motion(server->seat, time_msec(), sx, sy);
}

static bool same_client(const struct hit *a, const struct hit *b) {
    return a->window == b->window && a->page == b->page;
}

/* Move pointer focus to HIT's client, or clear it. */
static void set_hovered(struct server *server, const struct hit *hit) {
    struct input *in = input_of(server);
    bool changed = in->has_hovered != (hit != NULL) || (hit && !same_client(&in->hovered, hit));
    if (changed) {
        /* A newly entered client sets its own cursor. */
        in->client_cursor_set = false;
        in->client_cursor = NULL;
        in->client_cursor_shape = NULL;
        if (in->has_hovered && in->hovered.page) web_page_pointer_leave(in->hovered.page);
    }
    if (in->has_hovered) clear_hit(&in->hovered);
    in->has_hovered = hit != NULL;
    if (hit) copy_hit(&in->hovered, hit);
    /* Away from windows no client keeps the pointer; entering one moves it there. */
    if ((!hit || !hit->window) && !drag_active(server) && !client_grab(in) &&
        server->seat->pointer_state.focused_surface)
        wlr_seat_pointer_notify_clear_focus(server->seat);
}

static bool contains_node(const struct node *parent, const struct node *child) {
    if (!child || child->state != NODE_LIVE) return false;
    for (const struct node *at = child; at; at = at->parent)
        if (at == parent) return true;
    return false;
}

void input_refresh_feedback(struct server *server) {
    struct input *in = input_of(server);
    const struct seat_state *seat = &server->seat_state;
    if (!in || !server->scene.interactions.length) return;
    bool changed = false;
    VEC_FOR(&server->scene.interactions, struct node *, slot) {
        struct node *node = *slot;
        bool focus = false;
        if (!seat->keyboard_grabbed && !seat->locked) {
            if (node->kind == KIND_WEB && seat->focused_page)
                focus = web_node_page(node) == seat->focused_page;
            if (node->kind == KIND_WINDOW && seat->focused && !seat->focused_page)
                focus = node_prop(node, PROP_WINDOW)->id == (int64_t)seat->focused->id;
        }
        bool hover = node_pointer_feedback(node) &&
                     contains_node(node, in->primary ? in->over_press : in->entered);
        if (in->primary && !contains_node(node, in->primary)) hover = false;
        changed |= scene_feedback(&server->scene, node, hover, hover && in->primary, focus);
    }
    if (changed) scene_changed(server);
}

static void primary_target(struct server *server, struct node *node) {
    struct input *in = input_of(server);
    set_ref(&in->primary, node);
    set_ref(&in->over_press, node);
    input_refresh_feedback(server);
}

/* Report one decision on a real release, without subscribing the director
 * to every input sample or to the frames of the settling animation. */
static void end_progress(struct server *server, struct node *binding, bool cancelled) {
    struct progress_release decision;
    if (!scene_progress_end(&server->scene, binding, cancelled, now_seconds(), &decision)) return;
    scene_changed(server);
    struct event event;
    if (cancelled || !event_begin(server, &event, binding, EVENT_SNAP)) return;
    json_key(&event.writer, "value");
    json_number(&event.writer, decision.value);
    json_key(&event.writer, "destination");
    json_number(&event.writer, decision.destination);
    event_end(server, &event);
}

static void end_pointer_progress(struct server *server, bool cancelled) {
    struct input *in = input_of(server);
    end_progress(server, in->progress_binding, cancelled);
    set_ref(&in->progress_binding, NULL);
}

/* Send pointerleave and pointerenter as the topmost node under the pointer changes;
 * each names the other, so the director can tell which ancestors the pointer crossed. */
static void set_entered(struct server *server, struct node *node) {
    struct input *in = input_of(server);
    struct node *old = in->entered;
    if (old == node) return;
    if (old) node_ref(old);
    set_ref(&in->entered, node);
    input_refresh_feedback(server);
    struct event event;
    if (old && old->state == NODE_LIVE && event_begin(server, &event, old, EVENT_POINTERLEAVE)) {
        json_key(&event.writer, "to");
        if (node) json_int(&event.writer, node->id);
        else json_null(&event.writer);
        if (in->warping) {
            json_key(&event.writer, "warped");
            json_bool(&event.writer, true);
        }
        pointer_payload(server, &event.writer, NULL);
        event_end(server, &event);
    }
    if (node && event_begin(server, &event, node, EVENT_POINTERENTER)) {
        json_key(&event.writer, "from");
        if (old) json_int(&event.writer, old->id);
        else json_null(&event.writer);
        if (in->warping) {
            json_key(&event.writer, "warped");
            json_bool(&event.writer, true);
        }
        pointer_payload(server, &event.writer, NULL);
        event_end(server, &event);
    }
    if (old) node_unref(old);
}

/* Whether a pointer button pressed on WINDOW is still held. */
static bool input_window_pressed(struct server *server, struct window *window) {
    struct input *in = input_of(server);
    for (int i = 0; i < in->button_count; i++) {
        if (in->buttons[i].kind == BUTTON_CLIENT && in->buttons[i].hit.window == window)
            return true;
    }
    return false;
}

/* The manipulation lost what it moved or where: the rest of the press goes to whoever
 * started it, so a binding that heard its press still hears the release. With STOP it
 * ends where it is, telling nobody, as a pan whose output is gone. */
static void manipulation_lost(struct server *server, bool stop) {
    struct input *in = input_of(server);
    struct node *source = in->manipulation->source;
    if (source) node_ref(source);
    if (stop) {
        manipulation_free(in->manipulation);
        in->manipulation = NULL;
    } else {
        manipulation_end(server);
    }
    if (source && source->state == NODE_LIVE) {
        set_ref(&in->capture, source);
        for (int i = 0; i < in->button_count; i++) {
            if (in->buttons[i].kind == BUTTON_MANIPULATION) in->buttons[i].kind = BUTTON_CAPTURE;
        }
    }
    if (source) node_unref(source);
}

static void input_update_cursor(struct server *server);

static void pointer_moved(struct server *server) {
    struct input *in = input_of(server);
    if (in->primary) {
        struct hit *hit = pick(server, node_input_target);
        struct node *over = hit ? hit->node : NULL;
        if (in->over_press != over) {
            set_ref(&in->over_press, over);
            input_refresh_feedback(server);
        }
    }
    if (in->progress_binding) {
        double x = server->cursor->x, y = server->cursor->y;
        if (scene_progress_update(&server->scene, in->progress_binding, x - in->progress_x,
                                  y - in->progress_y, now_seconds()))
            scene_changed(server);
        in->progress_x = x;
        in->progress_y = y;
    }
    if (in->manipulation && in->manipulation->node && in->manipulation->node->state != NODE_LIVE)
        manipulation_lost(server, false);
    if (in->manipulation) {
        manipulation_update(server);
    } else if (in->capture) {
        emit_capture(server, EVENT_POINTERMOVE, -1);
    } else if (client_grab(in) && !drag_active(server)) {
        deliver_motion(server, current_grab(server, client_grab(in)), true);
    } else {
        struct hit *hit = pick_edges(server, node_input_target, &in->border_edges);
        set_entered(server, hit ? hit->node : NULL);
        /* On a resize border the window's node is entered, its client not. */
        if (in->border_edges) {
            set_hovered(server, NULL);
        } else if (hit && (hit->window || hit->page)) {
            set_hovered(server, hit);
            deliver_motion(server, hit, false);
        } else {
            set_hovered(server, NULL);
            if (hit && !in->warping) emit_pointer(server, hit->node, EVENT_POINTERMOVE, -1, hit);
        }
    }
    input_update_cursor(server);
    sync_constraint(server);
}

void input_repick(struct server *server, struct output *output) {
    struct input *in = input_of(server);
    double x, y;
    if (input_pointer_output(server, &x, &y) != output) return;
    if (in->capture || in->manipulation || in->button_count) return;
    struct hit *hit = pick_edges(server, node_input_target, &in->border_edges);
    bool client = hit && (hit->window || hit->page) && !in->border_edges;
    bool entering = client && !(in->has_hovered && same_client(&in->hovered, hit));
    /* A camera move can change the client pixel under a stationary cursor.
     * Only send motion when that pixel changes, avoiding a redraw loop. */
    bool moved = false;
    if (client && !entering && (hit->projection || in->hovered.projection)) {
        double ax, ay, bx, by;
        moved = hit_content(hit, x, y, &bx, &by) &&
                (!hit_content(&in->hovered, x, y, &ax, &ay) ||
                 wl_fixed_from_double(ax) != wl_fixed_from_double(bx) ||
                 wl_fixed_from_double(ay) != wl_fixed_from_double(by));
    }
    set_entered(server, hit ? hit->node : NULL);
    set_hovered(server, client ? hit : NULL);
    if (entering || moved) deliver_motion(server, hit, false);
    input_update_cursor(server);
    sync_constraint(server);
}

static void revalidate_pointer(struct server *server) {
    struct input *in = input_of(server);
    if (in->capture || in->manipulation || client_grab(in)) return;
    pointer_moved(server);
}

/* A client is gone: buttons pressed on it and hovering it end. True when it was hovered. */
static bool forget_client(struct input *in, struct window *window, struct web_page *page) {
    for (int i = 0; i < in->button_count;) {
        struct hit *hit = &in->buttons[i].hit;
        if (in->buttons[i].kind == BUTTON_CLIENT && hit->window == window && hit->page == page) {
            clear_hit(hit);
            in->buttons[i] = in->buttons[--in->button_count];
        } else {
            i++;
        }
    }
    if (!client_grab(in)) in->grab_surface = NULL;
    if (!in->has_hovered || in->hovered.window != window || in->hovered.page != page) return false;
    clear_hit(&in->hovered);
    in->has_hovered = false;
    return true;
}

static void release(struct server *server, uint32_t code);

void input_forget_window(struct server *server, struct window *window) {
    struct input *in = input_of(server);
    stop_touch_fling(in);
    for (int i = 0; i < in->wake_count;) {
        if (in->wakes[i].window == window) in->wakes[i] = in->wakes[--in->wake_count];
        else i++;
    }
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active &&
            (in->touch_slots[i].hit.window == window ||
             (in->touch_slots[i].has_wheel_hit && in->touch_slots[i].wheel_hit.window == window))) {
            bool was_dragging = in->touch_slots[i].dragging;
            clear_hit(&in->touch_slots[i].hit);
            if (in->touch_slots[i].has_wheel_hit) clear_hit(&in->touch_slots[i].wheel_hit);
            in->touch_slots[i] = (struct touch_slot){0};
            if (was_dragging) release(server, BTN_LEFT);
        }
    }
    /* An unmapped surface keeps the seat's focus until it is destroyed. */
    if (forget_client(in, window, NULL) && !drag_active(server))
        wlr_seat_pointer_notify_clear_focus(server->seat);
}

void input_forget_page(struct server *server, struct web_page *page) {
    struct input *in = input_of(server);
    stop_touch_fling_target(in, NULL, page);
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active &&
            (in->touch_slots[i].hit.page == page ||
             (in->touch_slots[i].has_wheel_hit && in->touch_slots[i].wheel_hit.page == page))) {
            bool was_dragging = in->touch_slots[i].dragging;
            clear_hit(&in->touch_slots[i].hit);
            if (in->touch_slots[i].has_wheel_hit) clear_hit(&in->touch_slots[i].wheel_hit);
            in->touch_slots[i] = (struct touch_slot){0};
            if (was_dragging) release(server, BTN_LEFT);
        }
    }
    forget_client(in, NULL, page);
    if (in->keyboard_page == page) in->keyboard_page = NULL;
}

void input_node_dead(struct server *server, struct node *node) {
    struct input *in = input_of(server);
    if (!in) return;
    if (in->entered == node) set_ref(&in->entered, NULL);
    if (in->primary == node) set_ref(&in->primary, NULL);
    if (in->over_press == node) set_ref(&in->over_press, NULL);
    if (in->progress_binding == node) set_ref(&in->progress_binding, NULL);
}

static void arm_idle(struct server *server);
static void configure_defaults(struct server *server);

void input_release_director(struct server *server) {
    struct input *in = input_of(server);
    end_pointer_progress(server, true);
    end_progress(server, in->gesture, true);
    if (in->capture) {
        set_ref(&in->capture, NULL);
        for (int i = 0; i < in->button_count;) {
            if (in->buttons[i].kind == BUTTON_CAPTURE)
                in->buttons[i] = in->buttons[--in->button_count];
            else i++;
        }
    }
    set_ref(&in->gesture, NULL);
    in->touch_pinch.active = false;
    set_ref(&in->entered, NULL);
    primary_target(server, NULL);
    /* What the director held goes back to clients, and input behaves as by default. */
    server->seat_state.input_watched = false;
    input_grab_keyboard(server, false);
    in->idle_watch_count = 0;
    arm_idle(server);
    input_inhibit_idle(server, false);
    configure_defaults(server);
}

/* Bindings. */

static bool modifiers_match(const struct node *node, uint32_t held) {
    return node_prop(node, PROP_MODIFIERS)->modifiers == held;
}

static struct node *find_binding(struct server *server, enum node_kind kind,
                                 bool (*predicate)(const struct node *node, const void *data),
                                 const void *data) {
    if (!link_connected(server) || server->seat_state.locked) return NULL;
    VEC_FOR(&server->bindings, struct node *, slot) {
        struct node *node = *slot;
        if (node->kind == kind && modifiers_match(node, server->seat_state.modifiers) &&
            (!predicate || predicate(node, data)))
            return node;
    }
    return NULL;
}

static bool button_matches(const struct node *node, const void *data) {
    return node_prop(node, PROP_BUTTON)->id == *(const uint32_t *)data;
}

static struct button *add_button(struct input *in, uint32_t code, enum button_kind kind) {
    for (int i = 0; i < in->button_count; i++) {
        if (in->buttons[i].code == code) {
            if (in->buttons[i].kind == BUTTON_CLIENT) clear_hit(&in->buttons[i].hit);
            in->buttons[i].kind = kind;
            return &in->buttons[i];
        }
    }
    if (in->button_count == (int)ARRAY_LENGTH(in->buttons)) return NULL;
    struct button *button = &in->buttons[in->button_count++];
    *button = (struct button){.code = code, .kind = kind};
    return button;
}

/* Start ACTION natively for HIT under the pointer; NULL when it cannot. */
static struct manipulation *begin_action(struct server *server, int action, struct hit *hit) {
    double x, y;
    struct output *output = input_pointer_output(server, &x, &y);
    switch (action) {
    case ACTION_PAN: return output ? manipulation_begin_pan(server, output) : NULL;
    case ACTION_MOVE: {
        struct node *target = hit ? move_target(hit->node) : NULL;
        return target ? manipulation_begin_move(server, target) : NULL;
    }
    case ACTION_RESIZE: {
        struct node *node = hit && hit->window ? hit->node : NULL;
        if (!node) return NULL;
        bool native = node_bool(node, PROP_RESIZABLE);
        if (!native && !node_bool(node, PROP_RESIZE_REQUEST)) return NULL;
        double lx, ly;
        if (!hit_local(hit, x, y, false, &lx, &ly)) return NULL;
        return manipulation_begin_resize(
            server, node, hit->window, resize_edges(lx, ly, hit->width, hit->height), !native);
    }
    default: return NULL;
    }
}

/* Route button CODE's release to MANIPULATION, or SOURCE's captured events. */
static void start_pointer_target(struct server *server, uint32_t code, struct node *source,
                                 struct manipulation *manipulation) {
    struct input *in = input_of(server);
    if (manipulation) {
        if (source) node_ref(source);
        manipulation->source = source;
        add_button(in, code, BUTTON_MANIPULATION);
    } else {
        set_ref(&in->capture, source);
        add_button(in, code, BUTTON_CAPTURE);
    }
}

static void press_binding(struct server *server, struct node *binding, uint32_t code) {
    if (scene_progress_begin(&server->scene, binding, now_seconds())) {
        struct input *in = input_of(server);
        set_ref(&in->progress_binding, binding);
        in->progress_button = code;
        in->progress_x = server->cursor->x;
        in->progress_y = server->cursor->y;
        scene_changed(server);
    }
    /* A binding pressed on a resize border acts on the border's window. */
    uint32_t edges;
    struct hit *hit = pick_edges(server, node_input_target, &edges);
    struct window *window = hit ? hit->window : NULL;
    uint64_t window_id = window ? window->id : 0;
    struct hit copy;
    if (hit) copy_hit(&copy, hit);
    set_hovered(server, NULL);
    start_pointer_target(
        server, code, binding,
        begin_action(server, node_choice(binding, PROP_ACTION), hit ? &copy : NULL));
    if (hit) clear_hit(&copy);
    struct event event;
    if (event_begin(server, &event, binding, EVENT_DOWN)) {
        json_key(&event.writer, "button");
        json_int(&event.writer, code);
        json_key(&event.writer, "window");
        if (window_id) json_int(&event.writer, (int64_t)window_id);
        else json_null(&event.writer);
        pointer_payload(server, &event.writer, NULL);
        event_end(server, &event);
    }
}

/* A button for HIT's client; with GRAB, to the surface the grab holds. */
static void deliver_button(struct server *server, const struct hit *hit, uint32_t code,
                           bool pressed, bool grab) {
    deliver_motion(server, hit, grab);
    if (hit->page) {
        double cx, cy;
        if (content_point(server, hit, true, &cx, &cy))
            web_page_pointer_button(hit->page, cx, cy, code, pressed);
        return;
    }
    wlr_seat_pointer_notify_button(server->seat, time_msec(), code,
                                   pressed ? WL_POINTER_BUTTON_STATE_PRESSED
                                           : WL_POINTER_BUTTON_STATE_RELEASED);
}

/* A press on the resize border of HIT's window: the left button resizes it by EDGES. */
static void press_border(struct server *server, const struct hit *hit, uint32_t edges,
                         uint32_t code) {
    if (code != BTN_LEFT) return;
    set_hovered(server, NULL);
    bool native = node_bool(hit->node, PROP_RESIZABLE);
    struct manipulation *manipulation =
        manipulation_begin_resize(server, hit->node, hit->window, edges, !native);
    if (manipulation) start_pointer_target(server, code, NULL, manipulation);
}

static void press_scene(struct server *server, uint32_t code) {
    struct input *in = input_of(server);
    uint32_t edges = 0;
    struct hit *hit = pick_edges(server, node_input_target, in->touch_press ? NULL : &edges);
    if (!hit) return;
    /* Focusing a window or starting a manipulation can rebuild the display. */
    struct hit copy;
    copy_hit(&copy, hit);
    hit = &copy;
    if (edges) {
        press_border(server, &copy, edges, code);
        clear_hit(&copy);
        return;
    }
    if (code == BTN_LEFT) {
        for (struct node *at = hit->node; at; at = at->parent) {
            if (!node_pointer_feedback(at)) continue;
            primary_target(server, hit->node);
            break;
        }
    }
    if (hit->window || hit->page) {
        if (hit->window) {
            if (window_focusable(hit->window)) focus_window(server, hit->window);
        } else if (node_bool(hit->node, PROP_FOCUSABLE)) {
            focus_page(server, hit->page);
        }
        struct button *button = add_button(in, code, BUTTON_CLIENT);
        if (button) copy_hit(&button->hit, &copy);
        set_hovered(server, &copy);
        deliver_button(server, &copy, code, true, false);
        if (copy.window) in->grab_surface = server->seat->pointer_state.focused_surface;
        emit_client_pointerdown(server, &copy, (int)code, 0, 0, false);
        clear_hit(&copy);
        return;
    }
    struct node *node = hit->node;
    struct manipulation *manipulation = NULL;
    /* Locked, the camera stays where the lock's picture has it; and nothing of a picture no
     * director holds the lock over moves. */
    struct seat_state *state = &server->seat_state;
    if (node->kind == KIND_BACKGROUND) {
        double x, y;
        struct output *output = input_pointer_output(server, &x, &y);
        if (node_bool(node, PROP_PAN) && output && !state->locked)
            manipulation = manipulation_begin_pan(server, output);
    } else if (!state->locked || state->lock_held) {
        struct node *target = move_target(node);
        if (target) manipulation = manipulation_begin_move(server, target);
    }
    set_hovered(server, NULL);
    start_pointer_target(server, code, node, manipulation);
    emit_pointer(server, node, EVENT_POINTERDOWN, (int)code, &copy);
    clear_hit(&copy);
}

static void press(struct server *server, uint32_t code) {
    struct input *in = input_of(server);
    if (in->manipulation) {
        add_button(in, code, BUTTON_MANIPULATION);
    } else if (in->capture) {
        add_button(in, code, BUTTON_CAPTURE);
        emit_capture(server, EVENT_POINTERDOWN, (int)code);
    } else if (in->button_count) {
        /* Further buttons follow the window that already holds the grab. */
        struct hit *grab = client_grab(in);
        if (grab) {
            struct hit copy;
            copy_hit(&copy, current_grab(server, grab));
            struct button *button = add_button(in, code, BUTTON_CLIENT);
            if (button) copy_hit(&button->hit, &copy);
            deliver_button(server, &copy, code, true, true);
            clear_hit(&copy);
        }
    } else {
        double now = now_seconds();
        double px = server->cursor->x, py = server->cursor->y;
        if (in->last_press_button == code && now - in->last_press_time <= MULTI_CLICK_TIME &&
            hypot(px - in->last_press_x, py - in->last_press_y) <= MULTI_CLICK_DISTANCE) {
            in->click_count++;
        } else {
            in->click_count = 1;
        }
        in->last_press_time = now;
        in->last_press_button = code;
        in->last_press_x = px;
        in->last_press_y = py;
        struct node *binding = find_binding(server, KIND_POINTER_BINDING, button_matches, &code);
        if (binding) press_binding(server, binding, code);
        else press_scene(server, code);
    }
}

static void release(struct server *server, uint32_t code) {
    struct input *in = input_of(server);
    if (code == BTN_LEFT && in->primary) primary_target(server, NULL);
    if (in->progress_binding && in->progress_button == code) end_pointer_progress(server, false);
    struct button target = {0};
    bool found = false;
    for (int i = 0; i < in->button_count; i++) {
        if (in->buttons[i].code == code) {
            target = in->buttons[i];
            in->buttons[i] = in->buttons[--in->button_count];
            found = true;
            break;
        }
    }
    if (found && target.kind == BUTTON_MANIPULATION) {
        if (!in->button_count && in->manipulation) {
            struct node *source = in->manipulation->source;
            if (source) node_ref(source);
            manipulation_end(server);
            if (source) {
                emit_pointer(server, source, pointer_event_name(source, EVENT_POINTERUP), (int)code,
                             NULL);
                node_unref(source);
            }
        }
    } else if (found && target.kind == BUTTON_CAPTURE) {
        emit_capture(server, EVENT_POINTERUP, (int)code);
        if (!in->button_count) set_ref(&in->capture, NULL);
    } else if (found && target.kind == BUTTON_CLIENT) {
        bool live = target.hit.page || (target.hit.window && window_presentable(target.hit.window));
        if (live) deliver_button(server, current_grab(server, &target.hit), code, false, true);
        clear_hit(&target.hit);
        if (!client_grab(in)) in->grab_surface = NULL;
    } else if (drag_active(server) || server->seat->pointer_state.focused_surface) {
        wlr_seat_pointer_notify_button(server->seat, time_msec(), code,
                                       WL_POINTER_BUTTON_STATE_RELEASED);
    }
    /* The seat counts a button down until it hears it let go, and passes a press of a button
     * it counts down to no one: whatever became of the press (its window hidden, the session
     * locked), the seat hears of the release. Locked, no client does. */
    struct wlr_seat_pointer_state *seat = &server->seat->pointer_state;
    for (size_t i = 0; i < seat->button_count; i++) {
        if (seat->buttons[i].button != code) continue;
        wlr_seat_pointer_notify_button(server->seat, time_msec(), code,
                                       WL_POINTER_BUTTON_STATE_RELEASED);
        break;
    }
    if (!in->button_count) revalidate_pointer(server);
}

/* Shortcuts. */

void input_install_shortcuts(struct server *server) {
    struct input *in = input_of(server);
    VEC_FOR(&in->shortcuts, struct shortcut, shortcut) node_unref(shortcut->node);
    vec_clear(&in->shortcuts);
    VEC_FOR(&server->shortcuts, struct node *, slot) {
        struct node *node = *slot;
        const char *key = node_string(node, PROP_KEY);
        if (!key) continue;
        struct shortcut *shortcut = vec_push(&in->shortcuts);
        node_ref(node);
        shortcut->node = node;
        snprintf(shortcut->key, sizeof shortcut->key, "%s", key);
        unsigned code;
        int end = 0;
        if (key[0] >= '0' && key[0] <= '9' && !key[1])
            shortcut->physical = key[0] == '0' ? KEY_0 : KEY_1 + (uint32_t)(key[0] - '1');
        /* "code:N" names xkb keycode N, the number xkbcli and xev show: evdev N - 8. */
        else if (sscanf(key, "code:%u%n", &code, &end) == 1 && !key[end] && code > 8 &&
                 code < 8 + KEY_MAX)
            shortcut->physical = code - 8;
        shortcut->modifiers = node_prop(node, PROP_MODIFIERS)->modifiers;
        shortcut->repeat = node_bool(node, PROP_REPEAT);
        shortcut->while_locked = node_bool(node, PROP_WHILE_LOCKED);
    }
}

/* The shortcut a key press matches; later declarations win, so duplicates never tie. SYMS
 * are the key's keysyms with the modifiers held and without them, so Shift+Tab matches
 * "Shift+Tab" as well as "ISO_Left_Tab". LOCKED, only those that run while locked match. */
static struct shortcut *match_shortcut(struct input *in, uint32_t keycode, const xkb_keysym_t *syms,
                                       int count, uint32_t modifiers, bool locked) {
    char names[16][64];
    count = MIN(count, 16);
    for (int s = 0; s < count; s++) xkb_keysym_get_name(syms[s], names[s], sizeof names[s]);
    for (size_t i = in->shortcuts.length; i-- > 0;) {
        struct shortcut *shortcut = vec_at(&in->shortcuts, i);
        if (shortcut->modifiers != modifiers || (locked && !shortcut->while_locked)) continue;
        if (shortcut->physical) {
            if (shortcut->physical == keycode) return shortcut;
            continue;
        }
        for (int s = 0; s < count; s++) {
            if (!strcasecmp(names[s], shortcut->key)) return shortcut;
        }
    }
    return NULL;
}

static void emit_simple(struct server *server, struct node *node, enum event_name name) {
    struct event event;
    if (event_begin(server, &event, node, name)) event_end(server, &event);
}

/* A key to the director holding the keyboard. */
static void send_key(struct server *server, uint32_t keycode, const struct key_names *names,
                     bool pressed, bool repeat) {
    struct message message;
    message_begin(&message, "key");
    json_key(&message.writer, "key");
    json_string(&message.writer, names->name);
    json_key(&message.writer, "text");
    json_string(&message.writer, names->text);
    json_key(&message.writer, "code");
    json_int(&message.writer, keycode);
    json_key(&message.writer, "pressed");
    json_bool(&message.writer, pressed);
    json_key(&message.writer, "repeat");
    json_bool(&message.writer, repeat);
    json_key(&message.writer, "modifiers");
    modifiers_write(server->seat_state.modifiers, &message.writer);
    message_send(server, &message, NULL);
}

static int repeat_fired(void *data) {
    struct server *server = data;
    struct input *in = input_of(server);
    if (!link_connected(server)) return 0;
    if (in->repeating) emit_simple(server, in->repeating, EVENT_PRESS);
    else if (in->repeating_grab)
        send_key(server, in->repeat_keycode, &in->repeat_names, true, true);
    else return 0;
    if (in->settings.repeat_rate > 0)
        wl_event_source_timer_update(in->repeat_timer, MAX(1, 1000 / in->settings.repeat_rate));
    return 0;
}

static void stop_repeat(struct input *in) {
    set_ref(&in->repeating, NULL);
    in->repeating_grab = false;
    if (in->repeat_timer) wl_event_source_timer_update(in->repeat_timer, 0);
}

static void start_repeat(struct server *server, uint32_t keycode) {
    struct input *in = input_of(server);
    in->repeat_keycode = keycode;
    if (in->settings.repeat_rate <= 0) return;
    if (!in->repeat_timer)
        in->repeat_timer = wl_event_loop_add_timer(server->loop, repeat_fired, server);
    wl_event_source_timer_update(in->repeat_timer, MAX(1, in->settings.repeat_delay));
}

/* Whether the director hears what is typed: locked, only once it holds the lock, so a world
 * come back to a locked session that grabs or watches before it locks hears no password
 * typed at the picture left behind. Its grab stands, and serves from its lock on. */
static bool lock_heard(struct server *server) {
    return !server->seat_state.locked || server->seat_state.lock_held;
}

/* True when a shortcut, or the director holding the keyboard, took the key, or the lock
 * held it back. A key keeps going where its press went until it is released. */
static bool take_key(struct server *server, uint32_t keycode, const xkb_keysym_t *syms, int count,
                     const struct key_names *names, bool pressed) {
    struct input *in = input_of(server);
    struct pressed_key *held = NULL;
    size_t held_index = 0;
    for (size_t i = 0; i < in->pressed.length; i++) {
        struct pressed_key *key = vec_at(&in->pressed, i);
        if (key->keycode == keycode) {
            held = key;
            held_index = i;
        }
    }
    if (!pressed) {
        if (!held) return false;
        struct node *node = held->shortcut;
        bool grabbed = held->grabbed, held_back = held->held_back;
        vec_remove(&in->pressed, held_index);
        if (in->repeat_keycode == keycode) stop_repeat(in);
        if (grabbed) {
            if (link_connected(server)) send_key(server, keycode, names, false, false);
            return true;
        }
        if (held_back) return true;
        if (!node) return false;
        emit_simple(server, node, EVENT_RELEASE);
        node_unref(node);
        return true;
    }
    if (held) {
        /* A key the backend repeats itself. */
        if (held->grabbed) {
            if (link_connected(server)) send_key(server, keycode, names, true, true);
            return true;
        }
        if (held->held_back) return true;
        if (!held->shortcut) return false;
        if (held->repeat) emit_simple(server, held->shortcut, EVENT_PRESS);
        return true;
    }
    bool connected = link_connected(server), locked = server->seat_state.locked;
    struct shortcut *shortcut =
        connected ? match_shortcut(in, keycode, syms, count, server->seat_state.modifiers, locked)
                  : NULL;
    struct pressed_key *key = vec_push(&in->pressed);
    *key = (struct pressed_key){.keycode = keycode};
    if (!shortcut) {
        if (!connected || !server->seat_state.keyboard_grabbed || !lock_heard(server)) {
            /* Locked, what neither a shortcut nor the lock's own grab takes goes nowhere. */
            key->held_back = locked;
            return locked;
        }
        key->grabbed = true;
        send_key(server, keycode, names, true, false);
        if (names->repeats) {
            stop_repeat(in);
            in->repeating_grab = true;
            in->repeat_names = *names;
            start_repeat(server, keycode);
        }
        return true;
    }
    node_ref(shortcut->node);
    key->shortcut = shortcut->node;
    key->repeat = shortcut->repeat;
    emit_simple(server, shortcut->node, EVENT_PRESS);
    if (shortcut->repeat) {
        stop_repeat(in);
        set_ref(&in->repeating, shortcut->node);
        start_repeat(server, keycode);
    }
    return true;
}

/* A watching director hears of every key and button press, scroll and gesture start,
 * which go on to their targets as ever, e.g. to close an overlay at any input. */
static void notify_watcher(struct server *server, const char *kind, const char *key,
                           int64_t button) {
    if (!server->seat_state.input_watched || !link_connected(server) || !lock_heard(server))
        return;
    struct message message;
    message_begin(&message, "input");
    json_key(&message.writer, "kind");
    json_string(&message.writer, kind);
    if (key) {
        json_key(&message.writer, "key");
        json_string(&message.writer, key);
    }
    if (button >= 0) {
        json_key(&message.writer, "button");
        json_int(&message.writer, button);
    }
    message_send(server, &message, NULL);
}

void input_grab_keyboard(struct server *server, bool grab) {
    struct input *in = input_of(server);
    if (server->seat_state.keyboard_grabbed == grab) return;
    server->seat_state.keyboard_grabbed = grab;
    if (!grab && in->repeating_grab) stop_repeat(in);
    /* Clients and pages lose the keyboard while the director holds it, and get it back. */
    keyboard_sync_focus(server);
}

void input_inject_text(struct server *server, const char *utf8, size_t length) {
    if (!utf8 || !length || !server->seat_state.keyboard_grabbed || !link_connected(server) ||
        !lock_heard(server))
        return;
    struct key_names names = {0};
    snprintf(names.name, sizeof names.name, "Unicode");
    size_t copy = MIN(length, sizeof names.text - 1);
    memcpy(names.text, utf8, copy);
    names.text[copy] = '\0';
    send_key(server, 0, &names, true, false);
    send_key(server, 0, &names, false, false);
}

/* The lock. */

/* While the session is locked the seat holds these grabs, which pass nothing on: input
 * that would reach a client by any path reaches none, and no client gains focus. */
static void lock_pointer_enter(struct wlr_seat_pointer_grab *grab, struct wlr_surface *surface,
                               double sx, double sy) {}
static void lock_pointer_clear_focus(struct wlr_seat_pointer_grab *grab) {}
static void lock_pointer_motion(struct wlr_seat_pointer_grab *grab, uint32_t time, double sx,
                                double sy) {}
static uint32_t lock_pointer_button(struct wlr_seat_pointer_grab *grab, uint32_t time,
                                    uint32_t button, enum wl_pointer_button_state state) {
    return 0;
}
static void lock_pointer_axis(struct wlr_seat_pointer_grab *grab, uint32_t time,
                              enum wl_pointer_axis orientation, double value, int32_t discrete,
                              enum wl_pointer_axis_source source,
                              enum wl_pointer_axis_relative_direction direction) {}
static void lock_pointer_frame(struct wlr_seat_pointer_grab *grab) {}
static void lock_pointer_cancel(struct wlr_seat_pointer_grab *grab) {}

static const struct wlr_pointer_grab_interface LOCK_POINTER = {
    .enter = lock_pointer_enter,
    .clear_focus = lock_pointer_clear_focus,
    .motion = lock_pointer_motion,
    .button = lock_pointer_button,
    .axis = lock_pointer_axis,
    .frame = lock_pointer_frame,
    .cancel = lock_pointer_cancel,
};

static void lock_keyboard_enter(struct wlr_seat_keyboard_grab *grab, struct wlr_surface *surface,
                                const uint32_t keycodes[], size_t count,
                                const struct wlr_keyboard_modifiers *modifiers) {}
static void lock_keyboard_clear_focus(struct wlr_seat_keyboard_grab *grab) {}
static void lock_keyboard_key(struct wlr_seat_keyboard_grab *grab, uint32_t time, uint32_t key,
                              uint32_t state) {}
static void lock_keyboard_modifiers(struct wlr_seat_keyboard_grab *grab,
                                    const struct wlr_keyboard_modifiers *modifiers) {}
static void lock_keyboard_cancel(struct wlr_seat_keyboard_grab *grab) {}

static const struct wlr_keyboard_grab_interface LOCK_KEYBOARD = {
    .enter = lock_keyboard_enter,
    .clear_focus = lock_keyboard_clear_focus,
    .key = lock_keyboard_key,
    .modifiers = lock_keyboard_modifiers,
    .cancel = lock_keyboard_cancel,
};

static uint32_t lock_touch_down(struct wlr_seat_touch_grab *grab, uint32_t time,
                                struct wlr_touch_point *point) {
    return 0;
}
static uint32_t lock_touch_up(struct wlr_seat_touch_grab *grab, uint32_t time,
                              struct wlr_touch_point *point) {
    return 0;
}
static void lock_touch_point(struct wlr_seat_touch_grab *grab, uint32_t time,
                             struct wlr_touch_point *point) {}
static void lock_touch_frame(struct wlr_seat_touch_grab *grab) {}
static void lock_touch_cancel(struct wlr_seat_touch_grab *grab) {}
static void lock_touch_wl_cancel(struct wlr_seat_touch_grab *grab,
                                 struct wlr_seat_client *client) {}

static const struct wlr_touch_grab_interface LOCK_TOUCH = {
    .down = lock_touch_down,
    .up = lock_touch_up,
    .motion = lock_touch_point,
    .enter = lock_touch_point,
    .frame = lock_touch_frame,
    .cancel = lock_touch_cancel,
    .wl_cancel = lock_touch_wl_cancel,
    .clear_focus = lock_touch_point,
};

/* End whatever grab a client holds (a drag, a popup's), take the clients' focus, and hold
 * the seat with the lock's grabs. */
static void hold_seat(struct server *server) {
    struct input *in = input_of(server);
    struct wlr_seat *seat = server->seat;
    if (seat->pointer_state.grab != &in->lock_pointer) wlr_seat_pointer_end_grab(seat);
    if (seat->keyboard_state.grab != &in->lock_keyboard) wlr_seat_keyboard_end_grab(seat);
    if (seat->touch_state.grab != &in->lock_touch) wlr_seat_touch_end_grab(seat);
    /* Fingers down on clients are cancelled, each client once. */
    struct wlr_seat_client *clients[TOUCH_SLOT_COUNT];
    int count = 0;
    struct wlr_touch_point *point;
    wl_list_for_each(point, &seat->touch_state.touch_points, link) {
        bool known = !point->client;
        for (int i = 0; i < count && !known; i++) known = clients[i] == point->client;
        if (!known && count < TOUCH_SLOT_COUNT) clients[count++] = point->client;
    }
    for (int i = 0; i < count; i++) wlr_seat_touch_notify_cancel(seat, clients[i]);
    wlr_seat_pointer_clear_focus(seat);
    wlr_seat_keyboard_clear_focus(seat);
    if (seat->pointer_state.grab != &in->lock_pointer)
        wlr_seat_pointer_start_grab(seat, &in->lock_pointer);
    if (seat->keyboard_state.grab != &in->lock_keyboard)
        wlr_seat_keyboard_start_grab(seat, &in->lock_keyboard);
    if (seat->touch_state.grab != &in->lock_touch) wlr_seat_touch_start_grab(seat, &in->lock_touch);
}

static void relock(void *data) {
    struct server *server = data;
    input_of(server)->relock = NULL;
    if (server->seat_state.locked) hold_seat(server);
}

/* A client's grab began while locked, e.g. a popup's on a serial from before: the lock's
 * grabs take the seat back before the loop reads more input. */
static void grab_began(struct input *in, const void *grab) {
    if (!in->server->seat_state.locked || in->relock || grab == &in->lock_pointer ||
        grab == &in->lock_keyboard || grab == &in->lock_touch)
        return;
    in->relock = wl_event_loop_add_idle(in->server->loop, relock, in->server);
}

static void handle_pointer_grab_begin(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, pointer_grab_begin);
    grab_began(in, data);
}

static void handle_keyboard_grab_begin(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, keyboard_grab_begin);
    grab_began(in, data);
}

static void handle_touch_grab_begin(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, touch_grab_begin);
    grab_began(in, data);
}

static void end_touch_pinch(struct server *server, bool cancelled);
static void cancel_slot_for_pinch(struct server *server, struct touch_slot *slot, uint32_t ts);

void input_set_locked(struct server *server, bool locked) {
    struct input *in = input_of(server);
    struct seat_state *state = &server->seat_state;
    if (state->locked == locked) return;
    if (locked) {
        /* What clients hold ends: fingers on them, buttons pressed on them, hovering them. */
        stop_touch_fling(in);
        if (in->touch_pinch.active) end_touch_pinch(server, true);
        for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
            struct touch_slot *slot = &in->touch_slots[i];
            if (slot->active && !slot->consumed &&
                (slot->is_client || slot->hit.window || slot->hit.page))
                cancel_slot_for_pinch(server, slot, time_msec());
        }
        /* A drag is cancelled, not dropped where the pointer happens to be. */
        if (drag_active(server)) wlr_seat_pointer_end_grab(server->seat);
        /* A button held on a client is let go for it now, while it still has the pointer:
         * its release later reaches no one, and the seat must not count it down. */
        for (int i = 0; i < in->button_count;) {
            struct button *button = &in->buttons[i];
            if (button->kind != BUTTON_CLIENT) {
                i++;
                continue;
            }
            bool live = button->hit.page ||
                        (button->hit.window && window_presentable(button->hit.window));
            if (live)
                deliver_button(server, current_grab(server, &button->hit), button->code, false,
                               true);
            clear_hit(&button->hit);
            *button = in->buttons[--in->button_count];
        }
        /* A gesture a client follows ends for it, cancelled. */
        uint32_t now = time_msec();
        struct wlr_pointer_gestures_v1 *gestures = server->pointer_gestures;
        if (in->client_gesture == 1 + GESTURE_SWIPE)
            wlr_pointer_gestures_v1_send_swipe_end(gestures, server->seat, now, true);
        else if (in->client_gesture == 1 + GESTURE_PINCH)
            wlr_pointer_gestures_v1_send_pinch_end(gestures, server->seat, now, true);
        else if (in->client_gesture == 1 + GESTURE_HOLD)
            wlr_pointer_gestures_v1_send_hold_end(gestures, server->seat, now, true);
        in->client_gesture = 0;
        in->grab_surface = NULL;
        end_pointer_progress(server, true);
        end_progress(server, in->gesture, true);
        primary_target(server, NULL);
        state->locked = true;
        set_hovered(server, NULL);
        hold_seat(server);
    } else {
        state->locked = false;
        struct wlr_seat *seat = server->seat;
        if (seat->pointer_state.grab == &in->lock_pointer) wlr_seat_pointer_end_grab(seat);
        if (seat->keyboard_state.grab == &in->lock_keyboard) wlr_seat_keyboard_end_grab(seat);
        if (seat->touch_state.grab == &in->lock_touch) wlr_seat_touch_end_grab(seat);
    }
    wlr_log(WLR_INFO, "session %s", locked ? "locked" : "unlocked");
    input_check_idle_inhibitors(server, NULL);
    /* The keyboard leaves clients and pages, or goes back to them; so does the pointer. */
    keyboard_sync_focus(server);
    double x, y;
    struct output *output = input_pointer_output(server, &x, &y);
    if (output && !locked) input_repick(server, output);
    input_update_cursor(server);
    sync_constraint(server);
    windows_sync_fallback(server);
    invalidate_displays(server);
}

/* Keys sent to clients. */

static void wake_window(struct server *server, struct window *window);

/* The keycode that types KEYSYM in LAYOUT of KEYMAP, at the lowest level that has it, and
 * the modifiers that level needs. */
static bool find_keycode(struct xkb_keymap *keymap, xkb_layout_index_t layout, xkb_keysym_t keysym,
                         xkb_keycode_t *out, xkb_mod_mask_t *needs) {
    xkb_keycode_t min = xkb_keymap_min_keycode(keymap), max = xkb_keymap_max_keycode(keymap);
    for (xkb_level_index_t level = 0; level < 8; level++) {
        for (xkb_keycode_t code = MAX(min, 9); code <= max; code++) {
            if (layout >= xkb_keymap_num_layouts_for_key(keymap, code) ||
                level >= xkb_keymap_num_levels_for_key(keymap, code, layout))
                continue;
            const xkb_keysym_t *syms;
            int count = xkb_keymap_key_get_syms_by_level(keymap, code, layout, level, &syms);
            bool found = false;
            for (int i = 0; i < count; i++) found = found || syms[i] == keysym;
            if (!found) continue;
            xkb_mod_mask_t masks[4];
            size_t mask_count =
                xkb_keymap_key_get_mods_for_level(keymap, code, layout, level, masks, 4);
            /* A level no modifiers reach, e.g. one only a lock gets to, is no use. */
            if (level > 0 && !mask_count) continue;
            *out = code;
            *needs = mask_count ? masks[0] : 0;
            return true;
        }
    }
    return false;
}

bool input_send_keys(struct server *server, struct window *window, const char *key,
                     uint32_t modifiers, struct protocol_error *error) {
    struct seat_state *state = &server->seat_state;
    struct wlr_seat *seat = server->seat;
    if (state->locked) return protocol_fail(error, "The session is locked.");
    if (!window) window = state->focused;
    if (!window || !window_presentable(window))
        return protocol_fail(error, "No window to send keys to.");
    struct wlr_keyboard *keyboard = wlr_seat_get_keyboard(seat);
    if (!keyboard || !keyboard->keymap) return protocol_fail(error, "There is no keyboard.");
    xkb_keysym_t keysym = xkb_keysym_from_name(key, XKB_KEYSYM_NO_FLAGS);
    if (keysym == XKB_KEY_NoSymbol)
        keysym = xkb_keysym_from_name(key, XKB_KEYSYM_CASE_INSENSITIVE);
    if (keysym == XKB_KEY_NoSymbol) return protocol_fail(error, "Unknown key %s.", key);
    /* A letter names its key, as in "Ctrl+V": Shift comes with it only when named. */
    if (key[0] && !key[1]) keysym = xkb_keysym_to_lower(keysym);
    /* The keymap the client has is the seat keyboard's: the key is found in its active layout,
     * else its first. */
    xkb_layout_index_t layout = keyboard->modifiers.group;
    xkb_keycode_t code;
    xkb_mod_mask_t mask;
    if (!find_keycode(keyboard->keymap, layout, keysym, &code, &mask)) {
        layout = 0;
        if (!find_keycode(keyboard->keymap, layout, keysym, &code, &mask))
            return protocol_fail(error, "No key types %s in the keymap.", key);
    }
    static const char *const NAMES[MODIFIER_COUNT] = {XKB_MOD_NAME_SHIFT, XKB_MOD_NAME_CTRL,
                                                      XKB_MOD_NAME_ALT, XKB_MOD_NAME_LOGO};
    for (int i = 0; i < MODIFIER_COUNT; i++) {
        if (!(modifiers & 1u << i)) continue;
        xkb_mod_index_t index = xkb_keymap_mod_get_index(keyboard->keymap, NAMES[i]);
        if (index != XKB_MOD_INVALID) mask |= 1u << index;
    }
    /* The client sees exactly these modifiers for the key, whatever is held: none latched or
     * locked, so Caps Lock changes nothing. */
    struct wlr_keyboard_modifiers sent = {.depressed = mask, .group = layout};
    uint32_t keycode = code - 8;
    uint32_t time = time_msec();
    if (seat->keyboard_state.focused_surface == window->surface) {
        /* A client that has the keyboard hears the key between two changes of modifiers, and
         * keeps it: leaving and entering again would offer it the selection anew, and a
         * paste it began would be dropped. A key it was told is held, and that is the one
         * sent, is released first; its own release later goes to no one. A key a shortcut
         * took was never sent. */
        VEC_FOR(&input_of(server)->pressed, struct pressed_key, held) {
            if (held->keycode != keycode || held->shortcut || held->grabbed || held->held_back)
                continue;
            wlr_seat_keyboard_send_key(seat, time, keycode, WL_KEYBOARD_KEY_STATE_RELEASED);
            held->held_back = true;
        }
        wlr_seat_keyboard_send_modifiers(seat, &sent);
        wlr_seat_keyboard_send_key(seat, time, keycode, WL_KEYBOARD_KEY_STATE_PRESSED);
        wlr_seat_keyboard_send_key(seat, time, keycode, WL_KEYBOARD_KEY_STATE_RELEASED);
        wlr_seat_keyboard_send_modifiers(seat, &keyboard->modifiers);
    } else {
        /* One that has not gets the keyboard for the key alone, told of nothing held, and
         * whoever has it gets it back, told what is held now. */
        wlr_seat_keyboard_clear_focus(seat);
        wlr_seat_keyboard_enter(seat, window->surface, NULL, 0, &sent);
        wlr_seat_keyboard_send_key(seat, time, keycode, WL_KEYBOARD_KEY_STATE_PRESSED);
        wlr_seat_keyboard_send_key(seat, time, keycode, WL_KEYBOARD_KEY_STATE_RELEASED);
        wlr_seat_keyboard_clear_focus(seat);
        keyboard_sync_focus(server);
    }
    wake_window(server, window);
    return true;
}

/* Idle. */

static void send_idle(struct server *server, const struct idle_watch *watch) {
    if (!link_connected(server)) return;
    struct message message;
    message_begin(&message, "idle");
    json_key(&message.writer, "seconds");
    json_number(&message.writer, watch->seconds);
    json_key(&message.writer, "idle");
    json_bool(&message.writer, watch->idle);
    message_send(server, &message, NULL);
}

/* Arm the idle timer for the nearest threshold not yet reached, if any. */
static void arm_idle(struct server *server) {
    struct input *in = input_of(server);
    double due = -1;
    for (int i = 0; i < in->idle_watch_count; i++) {
        const struct idle_watch *watch = &in->idle_watches[i];
        double at = in->last_input + watch->seconds;
        if (!watch->idle && (due < 0 || at < due)) due = at;
    }
    if (due < 0 || in->idle_inhibited) {
        if (in->idle_armed) wl_event_source_timer_update(in->idle_timer, 0);
        in->idle_armed = false;
        return;
    }
    in->idle_armed = true;
    /* At most a day at a time, as thresholds reach past what an int of milliseconds holds:
     * a timer that fires early arms itself again. */
    double wait = CLAMP(ceil((due - now_seconds()) * 1000), 1, 86400000);
    int ms = (int)wait;
    wl_event_source_timer_update(in->idle_timer, ms);
}

/* Thresholds the time since the last input reached become idle; input since the timer was
 * armed just arms it again. */
static int idle_fired(void *data) {
    struct server *server = data;
    struct input *in = input_of(server);
    in->idle_armed = false;
    double quiet = now_seconds() - in->last_input;
    for (int i = 0; i < in->idle_watch_count && !in->idle_inhibited; i++) {
        struct idle_watch *watch = &in->idle_watches[i];
        if (watch->idle || quiet + 1e-3 < watch->seconds) continue;
        watch->idle = true;
        send_idle(server, watch);
    }
    arm_idle(server);
    return 0;
}

/* Idle starts over: thresholds reached are left. With INPUT, the idle notifier's clients
 * hear of it too. */
static void idle_restart(struct server *server, bool input) {
    struct input *in = input_of(server);
    if (input) wlr_idle_notifier_v1_notify_activity(server->idle_notifier, server->seat);
    in->last_input = now_seconds();
    bool left = false;
    for (int i = 0; i < in->idle_watch_count; i++) {
        struct idle_watch *watch = &in->idle_watches[i];
        if (!watch->idle) continue;
        watch->idle = false;
        send_idle(server, watch);
        left = true;
    }
    /* Input only stamps the time while the timer runs: it sees the stamp when it fires. */
    if (left || (in->idle_watch_count && !in->idle_armed && !in->idle_inhibited))
        arm_idle(server);
}

/* Any input from the seat's devices. */
static void input_activity(struct server *server) {
    idle_restart(server, true);
    outputs_wake(server);
}

/* A key, button or finger let go: activity, which wakes no output, as letting go of the key
 * that powered them off would at once. */
static void input_release_activity(struct server *server) {
    idle_restart(server, true);
}

bool input_watch_idle(struct server *server, const struct json_value *seconds,
                      struct protocol_error *error) {
    struct input *in = input_of(server);
    if (!seconds || seconds->type != JSON_ARRAY || seconds->array.count > IDLE_WATCH_MOST)
        return protocol_fail(error, "idle-watch requires seconds, %d at most.", IDLE_WATCH_MOST);
    struct idle_watch watches[IDLE_WATCH_MOST];
    int count = 0;
    for (size_t i = 0; i < seconds->array.count; i++) {
        const struct json_value *value = &seconds->array.items[i];
        if (value->type != JSON_NUMBER || !(value->number > 0) || value->number > 1e7)
            return protocol_fail(error, "Idle thresholds are positive seconds.");
        watches[count++] = (struct idle_watch){.seconds = value->number};
    }
    /* Thresholds watched before keep their state; new ones start from the last input. */
    for (int i = 0; i < count; i++) {
        for (int j = 0; j < in->idle_watch_count; j++) {
            if (in->idle_watches[j].seconds == watches[i].seconds)
                watches[i].idle = in->idle_watches[j].idle;
        }
    }
    memcpy(in->idle_watches, watches, sizeof watches);
    in->idle_watch_count = count;
    /* One already reached is told at once. */
    idle_fired(server);
    return true;
}

static void send_idle_inhibited(struct server *server) {
    if (!link_connected(server)) return;
    struct message message;
    message_begin(&message, "idle-inhibited");
    json_key(&message.writer, "inhibited");
    json_bool(&message.writer, input_of(server)->windows_inhibit);
    message_send(server, &message, NULL);
}

void input_check_idle_inhibitors(struct server *server, struct wlr_idle_inhibitor_v1 *leaving) {
    struct input *in = input_of(server);
    if (!in) return;
    bool inhibited = false;
    struct wlr_idle_inhibitor_v1 *inhibitor;
    wl_list_for_each(inhibitor, &server->idle_inhibit->inhibitors, link) {
        /* Not while the session is locked, nor for a surface that is not mapped. */
        if (inhibitor == leaving || !inhibitor->surface->mapped || server->seat_state.locked)
            continue;
        /* A window's surface inhibits while an output shows the window; any other (a
         * cursor's, a drag icon's) never does. */
        struct wlr_surface *root = wlr_surface_get_root_surface(inhibitor->surface);
        bool shown = false;
        struct window *window;
        wl_list_for_each(window, &server->windows, link) {
            if (window->surface == root) shown = window_presentable(window) && window->outputs;
        }
        if (shown) inhibited = true;
    }
    if (inhibited != in->windows_inhibit) {
        in->windows_inhibit = inhibited;
        send_idle_inhibited(server);
    }
    inhibited = inhibited || in->director_inhibits;
    if (inhibited == in->idle_inhibited) return;
    in->idle_inhibited = inhibited;
    wlr_idle_notifier_v1_set_inhibited(server->idle_notifier, inhibited);
    /* Inhibited, nothing idles; let go, idle starts counting from now, as after input. */
    idle_restart(server, false);
}

static void handle_inhibitor_destroy(struct wl_listener *listener, void *data) {
    struct idle_inhibitor *watch = wl_container_of(listener, watch, destroy);
    wl_list_remove(&watch->destroy.link);
    input_check_idle_inhibitors(watch->server, watch->inhibitor);
    free(watch);
}

static void handle_new_inhibitor(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, new_inhibitor);
    struct idle_inhibitor *watch = xcalloc(1, sizeof *watch);
    watch->server = in->server;
    watch->inhibitor = data;
    watch->destroy.notify = handle_inhibitor_destroy;
    wl_signal_add(&watch->inhibitor->events.destroy, &watch->destroy);
    input_check_idle_inhibitors(in->server, NULL);
}

void input_describe_idle(struct server *server, struct json_writer *writer) {
    json_key(writer, "idle-inhibited");
    json_bool(writer, input_of(server)->windows_inhibit);
}

void input_inhibit_idle(struct server *server, bool inhibit) {
    struct input *in = input_of(server);
    if (!in || in->director_inhibits == inhibit) return;
    in->director_inhibits = inhibit;
    input_check_idle_inhibitors(server, NULL);
}

/* Settings. */

/* A key hides the cursor until the pointer moves, unless the pointer is busy. */
static void hide_for_key(struct server *server) {
    struct input *in = input_of(server);
    if (!in->settings.hide_cursor_on_key || in->key_hidden || in->button_count ||
        in->manipulation || in->capture || drag_active(server))
        return;
    in->key_hidden = true;
    input_update_cursor(server);
}

/* The pointer moved or pressed: a cursor a key hid shows again. */
static void unhide_cursor(struct server *server) {
    struct input *in = input_of(server);
    if (!in->key_hidden) return;
    in->key_hidden = false;
    input_update_cursor(server);
}

static bool setting_bool(const struct json_value *message, const char *name, bool *out,
                         struct protocol_error *error) {
    const struct json_value *value = json_given(message, name);
    if (!value) return true;
    if (value->type != JSON_TRUE && value->type != JSON_FALSE)
        return protocol_fail(error, "%s requires a boolean.", name);
    *out = value->type == JSON_TRUE;
    return true;
}

static bool setting_number(const struct json_value *message, const char *name, double low,
                           double high, double *out, struct protocol_error *error) {
    const struct json_value *value = json_given(message, name);
    if (!value) return true;
    if (value->type != JSON_NUMBER || !(value->number >= low && value->number <= high))
        return protocol_fail(error, "%s requires a number from %g to %g.", name, low, high);
    *out = value->number;
    return true;
}

/* NAME, an object of `natural-scroll` and `scroll-factor` for a class of pointers. */
static bool scroll_settings(const struct json_value *message, const char *name, bool *natural,
                            double *factor, struct protocol_error *error) {
    const struct json_value *object = json_given(message, name);
    if (!object) return true;
    if (object->type != JSON_OBJECT) return protocol_fail(error, "%s requires an object.", name);
    return setting_bool(object, "natural-scroll", natural, error) &&
           setting_number(object, "scroll-factor", 0.01, 100, factor, error);
}

static void lock_numlock(struct wlr_keyboard *keyboard);
static void configure_pointer(const struct input_settings *settings,
                              struct wlr_input_device *device);
static void apply_settings(struct server *server, bool numlock);

bool input_configure(struct server *server, const struct json_value *message,
                     struct protocol_error *error) {
    struct input *in = input_of(server);
    struct input_settings settings = in->settings;
    double rate = settings.repeat_rate, delay = settings.repeat_delay;
    if (!setting_number(message, "repeat-rate", 0, 1000, &rate, error) ||
        !setting_number(message, "repeat-delay", 0, 10000, &delay, error) ||
        !setting_number(message, "scroll-factor", 0.01, 100, &settings.scroll_factor, error) ||
        !setting_bool(message, "hide-cursor-on-key", &settings.hide_cursor_on_key, error) ||
        !setting_bool(message, "natural-scroll", &settings.natural_scroll, error) ||
        !setting_bool(message, "tap-to-click", &settings.tap_to_click, error) ||
        !setting_bool(message, "clickfinger", &settings.clickfinger, error) ||
        !setting_bool(message, "numlock", &settings.numlock, error) ||
        !scroll_settings(message, "touchpad", &settings.natural_scroll, &settings.scroll_factor,
                         error) ||
        !scroll_settings(message, "mouse", &settings.mouse_natural_scroll,
                         &settings.mouse_scroll_factor, error))
        return false;
    settings.repeat_rate = (int)lround(rate);
    settings.repeat_delay = (int)lround(delay);
    bool numlock = settings.numlock && !in->settings.numlock;
    in->settings = settings;
    apply_settings(server, numlock);
    return true;
}

/* The settings as they are without a world's, but for Num Lock, which is the user's now. */
static void configure_defaults(struct server *server) {
    struct input *in = input_of(server);
    bool numlock = in->settings.numlock;
    in->settings = DEFAULT_SETTINGS;
    in->settings.numlock = numlock;
    apply_settings(server, false);
}

/* Give devices there are the settings; with NUMLOCK, turn Num Lock on. */
static void apply_settings(struct server *server, bool numlock) {
    struct input *in = input_of(server);
    const struct input_settings settings = in->settings;
    struct keyboard *keyboard;
    wl_list_for_each(keyboard, &server->keyboards, link) {
        struct wlr_keyboard *wlr_keyboard = keyboard->wlr_keyboard;
        if (wlr_input_device_get_virtual_keyboard(&wlr_keyboard->base)) continue;
        wlr_keyboard_set_repeat_info(wlr_keyboard, settings.repeat_rate, settings.repeat_delay);
        /* Num Lock goes on as the setting does, then is the user's to turn off. */
        if (numlock) lock_numlock(wlr_keyboard);
    }
    struct pointer_device *pd;
    wl_list_for_each(pd, &in->pointer_devices, link) configure_pointer(&in->settings, pd->device);
    if (!settings.hide_cursor_on_key) unhide_cursor(server);
}

/* Keyboards. */

static uint32_t stage_modifiers(uint32_t wlr) {
    uint32_t out = 0;
    if (wlr & WLR_MODIFIER_SHIFT) out |= MOD_SHIFT;
    if (wlr & WLR_MODIFIER_CTRL) out |= MOD_CONTROL;
    if (wlr & WLR_MODIFIER_ALT) out |= MOD_ALT;
    if (wlr & WLR_MODIFIER_LOGO) out |= MOD_LOGO;
    return out;
}

static void set_modifiers(struct server *server, uint32_t modifiers) {
    if (modifiers == server->seat_state.modifiers) return;
    server->seat_state.modifiers = modifiers;
    /* The director hears when held modifiers change, e.g. to end a switcher as they are let go. */
    struct message message;
    message_begin(&message, "modifiers");
    json_key(&message.writer, "seat");
    json_string(&message.writer, "seat0");
    json_key(&message.writer, "modifiers");
    modifiers_write(modifiers, &message.writer);
    message_send(server, &message, NULL);
}

/* Ctrl+Alt+F1..F12 switch virtual terminals on a real seat, before anything else hears
 * of them: the way out of a session that is stuck, locked or not. */
static bool switch_terminal(struct server *server, const xkb_keysym_t *syms, int count) {
    if (!server->session) return false;
    for (int i = 0; i < count; i++) {
        if (syms[i] >= XKB_KEY_XF86Switch_VT_1 && syms[i] <= XKB_KEY_XF86Switch_VT_12) {
            wlr_session_change_vt(server->session, syms[i] - XKB_KEY_XF86Switch_VT_1 + 1);
            return true;
        }
    }
    return false;
}

static void handle_key(struct wl_listener *listener, void *data) {
    struct keyboard *keyboard = wl_container_of(listener, keyboard, key);
    struct server *server = keyboard->server;
    struct wlr_keyboard_key_event *event = data;
    const xkb_keysym_t *syms = NULL;
    int count =
        keyboard->wlr_keyboard->xkb_state
            ? xkb_state_key_get_syms(keyboard->wlr_keyboard->xkb_state, event->keycode + 8, &syms)
            : 0;
    bool pressed = event->state == WL_KEYBOARD_KEY_STATE_PRESSED;
    struct key_names names = {0};
    if (count > 0) xkb_keysym_get_name(syms[0], names.name, sizeof names.name);
    struct xkb_state *xkb = keyboard->wlr_keyboard->xkb_state;
    if (xkb) {
        xkb_state_key_get_utf8(xkb, event->keycode + 8, names.text, sizeof names.text);
        names.repeats = xkb_keymap_key_repeats(xkb_state_get_keymap(xkb), event->keycode + 8);
    }
    /* Shortcuts also match the key's keysyms at its first level, so a chord names the key as
     * printed on it, whatever level its modifiers choose: Super+Shift+minus, not
     * Super+underscore, and Alt+Print, which the usual keymaps make Sys_Req. Only Shift, Caps
     * Lock, Control, Alt and Super fall back so: AltGr+q on a German layout is @, not q, and
     * with Num Lock on the keypad's 1 is KP_1, not KP_End. */
    xkb_keysym_t match[16];
    int match_count = 0;
    for (int i = 0; i < count && match_count < 8; i++) match[match_count++] = syms[i];
    if (xkb) {
        struct xkb_keymap *keymap = xkb_state_get_keymap(xkb);
        xkb_mod_mask_t chord = 0;
        static const char *const CHORD_MODS[] = {XKB_MOD_NAME_SHIFT, XKB_MOD_NAME_CAPS,
                                                 XKB_MOD_NAME_CTRL, XKB_MOD_NAME_ALT,
                                                 XKB_MOD_NAME_LOGO};
        for (size_t i = 0; i < sizeof CHORD_MODS / sizeof *CHORD_MODS; i++) {
            xkb_mod_index_t index = xkb_keymap_mod_get_index(keymap, CHORD_MODS[i]);
            if (index != XKB_MOD_INVALID) chord |= 1u << index;
        }
        /* The modifiers held that chose the key's level. */
        xkb_mod_mask_t consumed =
            xkb_state_key_get_consumed_mods2(xkb, event->keycode + 8, XKB_CONSUMED_MODE_XKB) &
            xkb_state_serialize_mods(xkb, XKB_STATE_MODS_EFFECTIVE);
        xkb_layout_index_t layout = xkb_state_key_get_layout(xkb, event->keycode + 8);
        const xkb_keysym_t *base;
        int base_count = layout == XKB_LAYOUT_INVALID || !consumed || (consumed & ~chord)
                             ? 0
                             : xkb_keymap_key_get_syms_by_level(keymap, event->keycode + 8,
                                                                layout, 0, &base);
        for (int i = 0; i < base_count && match_count < 16; i++) match[match_count++] = base[i];
    }
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: key %s %s at=%.4f (event %u ms)", names.name,
                pressed ? "pressed" : "released", now_seconds(), event->time_msec);
    if (pressed) input_activity(server);
    else input_release_activity(server);
    if (pressed && switch_terminal(server, syms, count)) {
        struct pressed_key *key = vec_push(&input_of(server)->pressed);
        *key = (struct pressed_key){.keycode = event->keycode, .held_back = true};
        return;
    }
    if (pressed) {
        notify_watcher(server, "key", names.name, -1);
        hide_for_key(server);
    }
    if (take_key(server, event->keycode, match, match_count, &names, pressed)) return;
    /* While the director holds the keyboard, keys pressed before reach no one; nor do they
     * while the session is locked. */
    if (server->seat_state.keyboard_grabbed || server->seat_state.locked) return;
    struct web_page *page = server->seat_state.focused_page;
    if (page) {
        web_page_key(page, event->keycode, syms, count, pressed,
                     wlr_keyboard_get_modifiers(keyboard->wlr_keyboard));
        return;
    }
    wlr_seat_set_keyboard(server->seat, keyboard->wlr_keyboard);
    wlr_seat_keyboard_notify_key(server->seat, event->time_msec, event->keycode, event->state);
}

static void handle_modifiers(struct wl_listener *listener, void *data) {
    struct keyboard *keyboard = wl_container_of(listener, keyboard, modifiers);
    struct server *server = keyboard->server;
    uint32_t modifiers = wlr_keyboard_get_modifiers(keyboard->wlr_keyboard);
    set_modifiers(server, stage_modifiers(modifiers));
    if (server->seat_state.focused_page && !server->seat_state.keyboard_grabbed &&
        !server->seat_state.locked)
        web_page_modifiers(server->seat_state.focused_page, modifiers);
    wlr_seat_set_keyboard(server->seat, keyboard->wlr_keyboard);
    wlr_seat_keyboard_notify_modifiers(server->seat, &keyboard->wlr_keyboard->modifiers);
}

static void update_capabilities(struct server *server);

static void handle_keyboard_destroy(struct wl_listener *listener, void *data) {
    struct keyboard *keyboard = wl_container_of(listener, keyboard, destroy);
    struct server *server = keyboard->server;
    wl_list_remove(&keyboard->key.link);
    wl_list_remove(&keyboard->modifiers.link);
    wl_list_remove(&keyboard->destroy.link);
    wl_list_remove(&keyboard->link);
    free(keyboard);
    /* A keyboard leaving with keys held releases them, but its modifiers stay in the
     * seat's state: what remains holds the modifiers now. */
    uint32_t modifiers = 0;
    struct keyboard *other;
    wl_list_for_each(other, &server->keyboards, link)
        modifiers |= stage_modifiers(wlr_keyboard_get_modifiers(other->wlr_keyboard));
    set_modifiers(server, modifiers);
    if (server->input) update_capabilities(server);
}

static bool is_terminal_app_id(const char *app_id) {
    if (!app_id || !app_id[0]) return false;
    static const char *const exact[] = {
        "foot", "footclient", "kitty", "alacritty", "Alacritty", "wezterm",
        "org.wezfurlong.wezterm", "ghostty", "com.mitchellh.ghostty",
        "xterm", "konsole", "gnome-terminal", "org.gnome.Terminal",
        "tilix", "st", "urxvt", "rio",
    };
    for (size_t i = 0; i < sizeof exact / sizeof exact[0]; i++) {
        if (!strcmp(app_id, exact[i])) return true;
    }
    return !strncmp(app_id, "foot", 4);
}

static const char *focused_input_kind(struct server *server) {
    struct seat_state *state = &server->seat_state;
    if (state->keyboard_grabbed) return "text";
    if (state->focused_page || state->locked) return "none";
    struct window *window = state->focused;
    if (window && window_presentable(window) && is_terminal_app_id(window->app_id)) {
        return "terminal";
    }
    return "none";
}

/* Give the keyboard to the focused page, else the focused window; locked, to neither. */
void keyboard_sync_focus(struct server *server) {
    struct input *in = input_of(server);
    struct seat_state *state = &server->seat_state;
    input_refresh_feedback(server);
    remote_input_kind(server, focused_input_kind(server));
    bool held = state->keyboard_grabbed || state->locked;
    struct web_page *page = held ? NULL : state->focused_page;
    if (page != in->keyboard_page) {
        if (in->keyboard_page) web_page_focus(in->keyboard_page, false);
        in->keyboard_page = page;
        if (page) web_page_focus(page, true);
    }
    struct window *window = state->focused;
    struct wlr_surface *surface =
        !page && !held && window && window_presentable(window) ? window->surface : NULL;
    if (surface == server->seat->keyboard_state.focused_surface) return;
    if (!surface) {
        wlr_seat_keyboard_notify_clear_focus(server->seat);
        return;
    }
    struct wlr_keyboard *keyboard = wlr_seat_get_keyboard(server->seat);
    if (!keyboard) {
        wlr_seat_keyboard_notify_enter(server->seat, surface, NULL, 0, NULL);
        return;
    }
    /* Keys a shortcut or the director took, or the lock held back, are never released to
     * clients, so the client is not told of them. */
    uint32_t keycodes[WLR_KEYBOARD_KEYS_CAP];
    size_t count = 0;
    for (size_t i = 0; i < keyboard->num_keycodes; i++) {
        bool taken = false;
        VEC_FOR(&in->pressed, struct pressed_key, key) {
            if (key->keycode == keyboard->keycodes[i] &&
                (key->shortcut || key->grabbed || key->held_back))
                taken = true;
        }
        if (!taken) keycodes[count++] = keyboard->keycodes[i];
    }
    wlr_seat_keyboard_notify_enter(server->seat, surface, keycodes, count, &keyboard->modifiers);
}

void focus_page(struct server *server, struct web_page *page) {
    if (page == server->seat_state.focused_page) return;
    server->seat_state.focused_page = page;
    keyboard_sync_focus(server);
}

static void lock_numlock(struct wlr_keyboard *keyboard) {
    if (!keyboard->keymap) return;
    xkb_mod_index_t num = xkb_keymap_mod_get_index(keyboard->keymap, XKB_MOD_NAME_NUM);
    if (num == XKB_MOD_INVALID) return;
    struct wlr_keyboard_modifiers *held = &keyboard->modifiers;
    wlr_keyboard_notify_modifiers(keyboard, held->depressed, held->latched,
                                  held->locked | 1u << num, held->group);
}

static void add_keyboard(struct server *server, struct wlr_input_device *device) {
    struct wlr_keyboard *wlr_keyboard = wlr_keyboard_from_input_device(device);
    struct keyboard *keyboard = xcalloc(1, sizeof *keyboard);
    keyboard->server = server;
    keyboard->wlr_keyboard = wlr_keyboard;
    /* A virtual keyboard brings its own keymap; others use XKB_DEFAULT_* from the environment. */
    if (!wlr_input_device_get_virtual_keyboard(device)) {
        struct xkb_context *context = xkb_context_new(XKB_CONTEXT_NO_FLAGS);
        struct xkb_keymap *keymap =
            xkb_keymap_new_from_names(context, NULL, XKB_KEYMAP_COMPILE_NO_FLAGS);
        if (!keymap) {
            /* A layout from the environment that does not compile falls back to US. */
            wlr_log(WLR_ERROR, "keyboard layout from XKB_DEFAULT_* does not compile; using us");
            struct xkb_rule_names us = {.rules = "evdev", .layout = "us"};
            keymap = xkb_keymap_new_from_names(context, &us, XKB_KEYMAP_COMPILE_NO_FLAGS);
        }
        if (keymap) wlr_keyboard_set_keymap(wlr_keyboard, keymap);
        xkb_keymap_unref(keymap);
        xkb_context_unref(context);
        struct input_settings *settings = &input_of(server)->settings;
        wlr_keyboard_set_repeat_info(wlr_keyboard, settings->repeat_rate, settings->repeat_delay);
        if (settings->numlock) lock_numlock(wlr_keyboard);
    }
    keyboard->key.notify = handle_key;
    wl_signal_add(&wlr_keyboard->events.key, &keyboard->key);
    keyboard->modifiers.notify = handle_modifiers;
    wl_signal_add(&wlr_keyboard->events.modifiers, &keyboard->modifiers);
    keyboard->destroy.notify = handle_keyboard_destroy;
    wl_signal_add(&device->events.destroy, &keyboard->destroy);
    wlr_seat_set_keyboard(server->seat, wlr_keyboard);
    wl_list_insert(&server->keyboards, &keyboard->link);
}

/* Touchpads start as GNOME sets them up, unless the world says otherwise: tap to click,
 * natural scrolling, and a pause while typing. Mice scroll as the world says, by default
 * not naturally. */
static void configure_pointer(const struct input_settings *settings,
                              struct wlr_input_device *device) {
    struct libinput_device *handle = wlr_libinput_get_device_handle(device);
    if (libinput_device_config_tap_get_finger_count(handle) == 0 &&
        libinput_device_config_scroll_has_natural_scroll(handle))
        libinput_device_config_scroll_set_natural_scroll_enabled(handle,
                                                                 settings->mouse_natural_scroll);
    if (libinput_device_config_tap_get_finger_count(handle) > 0) {
        libinput_device_config_tap_set_enabled(handle, settings->tap_to_click
                                                           ? LIBINPUT_CONFIG_TAP_ENABLED
                                                           : LIBINPUT_CONFIG_TAP_DISABLED);
        if (libinput_device_config_scroll_has_natural_scroll(handle))
            libinput_device_config_scroll_set_natural_scroll_enabled(handle,
                                                                     settings->natural_scroll);
        if (libinput_device_config_dwt_is_available(handle))
            libinput_device_config_dwt_set_enabled(handle, LIBINPUT_CONFIG_DWT_ENABLED);
    }
    /* Clickpads click with as many fingers as are down instead of by where they press. */
    if (libinput_device_config_click_get_methods(handle) & LIBINPUT_CONFIG_CLICK_METHOD_CLICKFINGER)
        libinput_device_config_click_set_method(
            handle, settings->clickfinger
                        ? LIBINPUT_CONFIG_CLICK_METHOD_CLICKFINGER
                        : libinput_device_config_click_get_default_method(handle));
}

static void handle_pointer_device_destroy(struct wl_listener *listener, void *data) {
    struct pointer_device *pd = wl_container_of(listener, pd, destroy);
    wl_list_remove(&pd->destroy.link);
    wl_list_remove(&pd->link);
    free(pd);
}

static void add_pointer(struct server *server, struct wlr_input_device *device) {
    struct input *in = input_of(server);
    if (wlr_input_device_is_libinput(device)) {
        configure_pointer(&in->settings, device);
        struct pointer_device *pd = xcalloc(1, sizeof *pd);
        pd->device = device;
        pd->destroy.notify = handle_pointer_device_destroy;
        wl_signal_add(&device->events.destroy, &pd->destroy);
        wl_list_insert(&in->pointer_devices, &pd->link);
    }
    wlr_cursor_attach_input_device(server->cursor, device);
}

static void update_capabilities(struct server *server) {
    struct input *in = input_of(server);
    uint32_t caps = WL_SEAT_CAPABILITY_POINTER;
    if (!wl_list_empty(&server->keyboards)) caps |= WL_SEAT_CAPABILITY_KEYBOARD;
    if (in && !wl_list_empty(&in->touch_devices)) caps |= WL_SEAT_CAPABILITY_TOUCH;
    wlr_seat_set_capabilities(server->seat, caps);
}

static void handle_touch_device_destroy(struct wl_listener *listener, void *data) {
    struct touch_device *td = wl_container_of(listener, td, destroy);
    struct server *server = td->server;
    wl_list_remove(&td->destroy.link);
    wl_list_remove(&td->link);
    free(td);
    if (server->input) update_capabilities(server);
}

static void add_touch_device(struct server *server, struct wlr_input_device *device) {
    struct input *in = input_of(server);
    struct touch_device *td = xcalloc(1, sizeof *td);
    td->server = server;
    td->device = device;
    td->destroy.notify = handle_touch_device_destroy;
    wl_signal_add(&device->events.destroy, &td->destroy);
    wl_list_insert(&in->touch_devices, &td->link);
    wlr_cursor_attach_input_device(server->cursor, device);
}

void input_add_device(struct server *server, struct wlr_input_device *device) {
    switch (device->type) {
    case WLR_INPUT_DEVICE_KEYBOARD: add_keyboard(server, device); break;
    case WLR_INPUT_DEVICE_POINTER: add_pointer(server, device); break;
    case WLR_INPUT_DEVICE_TOUCH: add_touch_device(server, device); break;
    default: break;
    }
    update_capabilities(server);
}

static void handle_new_input(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, new_input);
    input_add_device(server, data);
}

/* Virtual devices, for test drivers on headless sessions, and on a real seat for
 * proscenium-drive alone, which plays a computer-use agent's input. */

static void handle_virtual_keyboard(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, virtual_keyboard);
    struct wlr_virtual_keyboard_v1 *keyboard = data;
    add_keyboard(in->server, &keyboard->keyboard.base);
    update_capabilities(in->server);
}

static void handle_virtual_pointer(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, virtual_pointer);
    struct wlr_virtual_pointer_v1_new_pointer_event *event = data;
    wlr_cursor_attach_input_device(in->server->cursor, &event->new_pointer->pointer.base);
}

/* Whether CLIENT runs the executable at PATH. */
static bool client_runs(const struct wl_client *client, const char *path) {
    pid_t pid;
    wl_client_get_credentials((struct wl_client *)client, &pid, NULL, NULL);
    char link[32], exe[PATH_MAX];
    snprintf(link, sizeof(link), "/proc/%d/exe", (int)pid);
    ssize_t length = readlink(link, exe, sizeof(exe) - 1);
    if (length < 0) return false;
    exe[length] = '\0';
    return !strcmp(exe, path);
}

static bool filter_virtual_devices(const struct wl_client *client, const struct wl_global *global,
                                   void *data) {
    struct input *in = data;
    if (global != in->virtual_keyboard_global && global != in->virtual_pointer_global) return true;
    return in->drive[0] && client_runs(client, in->drive);
}

void input_enable_virtual_devices(struct server *server, bool drive_only) {
    struct input *in = input_of(server);
    struct wlr_virtual_keyboard_manager_v1 *keyboards =
        wlr_virtual_keyboard_manager_v1_create(server->wl_display);
    in->virtual_keyboard.notify = handle_virtual_keyboard;
    wl_signal_add(&keyboards->events.new_virtual_keyboard, &in->virtual_keyboard);
    struct wlr_virtual_pointer_manager_v1 *pointers =
        wlr_virtual_pointer_manager_v1_create(server->wl_display);
    in->virtual_pointer.notify = handle_virtual_pointer;
    wl_signal_add(&pointers->events.new_virtual_pointer, &in->virtual_pointer);
    in->virtual_devices = true;
    if (!drive_only) return;

    in->virtual_keyboard_global = keyboards->global;
    in->virtual_pointer_global = pointers->global;
    /* The drive beside this binary; a rebuilt binary still names its old directory. */
    char self[PATH_MAX];
    ssize_t length = readlink("/proc/self/exe", self, sizeof(self) - 1);
    if (length > 0) {
        self[length] = '\0';
        int n = snprintf(in->drive, sizeof(in->drive), "%s/proscenium-drive", dirname(self));
        if (n < 0 || (size_t)n >= sizeof(in->drive)) in->drive[0] = '\0';
    }
    wl_display_set_global_filter(server->wl_display, filter_virtual_devices, in);
}

/* Pointer. */

static bool locked(struct server *server) {
    struct input *in = input_of(server);
    return in->constraint && in->constraint->type == WLR_POINTER_CONSTRAINT_V1_LOCKED;
}

/* Whether a confined pointer may go to layout point (X, Y): within the confining
 * region, on the output it is on. */
static bool confines(struct server *server, double lx, double ly) {
    struct input *in = input_of(server);
    const struct hit *hit = client_grab(in)   ? client_grab(in)
                            : in->has_hovered ? &in->hovered
                                              : NULL;
    double x, y;
    struct output *output = input_pointer_output(server, &x, &y);
    int ox, oy;
    if (!hit || !hit->window || !output ||
        !window_surface_offset(hit->window, in->constraint->surface, &ox, &oy))
        return true;
    if (output_at(server, lx, ly) != output) return false;
    double cx, cy;
    if (!hit_content(hit, lx - output->offset_x, ly - output->offset_y, &cx, &cy)) return false;
    return pixman_region32_contains_point(&in->constraint->region, (int)floor(cx - ox),
                                          (int)floor(cy - oy), NULL);
}

/* The drag icon follows the pointer: the output it is on draws again, and the one it left. */
static void drag_frames(struct server *server) {
    struct input *in = input_of(server);
    double x, y;
    struct output *output = input_pointer_output(server, &x, &y);
    if (output) output_request_frame(output);
    if (in->drag_output && in->drag_output != output) output_request_frame(in->drag_output);
    in->drag_output = output;
}

/* The input time of the motion being handled, for the trace; 0 for none. */
static uint32_t motion_event_ms;

static void after_motion(struct server *server) {
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: pointer at %.0f,%.0f at=%.4f (event %u ms)", server->cursor->x,
                server->cursor->y, now_seconds(), motion_event_ms);
    motion_event_ms = 0;
    pointer_moved(server);
    /* Only the output under the pointer (and the one it just left) sees pointer motion. */
    struct input *in = input_of(server);
    struct output *cur = output_at(server, server->cursor->x, server->cursor->y);
    struct output *prev = in ? in->pointer_shader_output : NULL;
    if (prev && prev != cur && display_pointer_shaders(prev)) {
        display_invalidate(prev);
        output_request_frame(prev);
    }
    if (cur && display_pointer_shaders(cur)) {
        display_invalidate(cur);
        output_request_frame(cur);
    }
    if (in) in->pointer_shader_output = cur;
    if (drag_active(server)) drag_frames(server);
}

void input_warp_pointer(struct server *server, struct output *output, double x, double y) {
    struct input *in = input_of(server);
    wlr_cursor_warp_closest(server->cursor, NULL, output->offset_x + x, output->offset_y + y);
    in->warping = true;
    after_motion(server);
    in->warping = false;
}

/* Warp to the middle of NODE on OUTPUT, where it is headed; true when that is done, or
 * the pointer is on OUTPUT in its box already. */
static bool warp_to_node(struct server *server, struct output *output, const struct node *node) {
    struct mat3 to_output, to_local;
    double width, height, x, y;
    const struct hit *hit;
    if (input_surface_hit(output, node, &hit)) {
        if (!hit || !mat3_invert(hit->inverse, &to_output)) return false;
        if (input_pointer_output(server, &x, &y) == output &&
            pick_view_accepts(hit->projection, hit->pick_surface, x, y) && hit_accepts(hit, x, y))
            return true;
        mat3_apply(to_output, hit->width / 2, hit->height / 2, &x, &y);
        if (!pick_view_project(hit->projection, hit->pick_surface, &x, &y) ||
            !hit_accepts(hit, x, y))
            return false;
        input_warp_pointer(server, output, x, y);
        return true;
    }
    if (!node_heading_frame(server, output, node, &to_output, &width, &height)) return false;
    if (input_pointer_output(server, &x, &y) == output && mat3_invert(to_output, &to_local)) {
        double lx, ly;
        mat3_apply(to_local, x, y, &lx, &ly);
        if (lx >= 0 && lx <= width && ly >= 0 && ly <= height) return true;
    }
    /* To its middle, or the middle of what of it the output shows; nowhere, when the
     * output shows none of its box. */
    double left = INFINITY, top = INFINITY, right = -INFINITY, bottom = -INFINITY;
    for (int corner = 0; corner < 4; corner++) {
        mat3_apply(to_output, corner & 1 ? width : 0, corner & 2 ? height : 0, &x, &y);
        left = MIN(left, x);
        right = MAX(right, x);
        top = MIN(top, y);
        bottom = MAX(bottom, y);
    }
    mat3_apply(to_output, width / 2, height / 2, &x, &y);
    if (!(x >= 0 && x < output->width && y >= 0 && y < output->height)) {
        left = MAX(left, 0);
        top = MAX(top, 0);
        right = MIN(right, output->width);
        bottom = MIN(bottom, output->height);
        if (!(left < right && top < bottom)) return false;
        x = (left + right) / 2;
        y = (top + bottom) / 2;
    }
    input_warp_pointer(server, output, x, y);
    return true;
}

void input_warp_to_window(struct server *server, struct window *window) {
    struct node *node = window->nodes.length ? *(struct node **)vec_at(&window->nodes, 0) : NULL;
    if (!node || node->state != NODE_LIVE) return;
    double x, y;
    struct output *here = input_pointer_output(server, &x, &y), *output;
    if (here && warp_to_node(server, here, node)) return;
    wl_list_for_each(output, &server->outputs, link) {
        if (output != here && warp_to_node(server, output, node)) return;
    }
}

/* Agents. */

/* How long a window an agent sent input keeps drawing where no output shows it, and how
 * often it is told to (ms). */
#define AGENT_WAKE_SECONDS 1.5
#define AGENT_WAKE_INTERVAL 16

static int wake_fired(void *data) {
    struct server *server = data;
    struct input *in = input_of(server);
    double now = now_seconds();
    struct timespec when;
    clock_gettime(CLOCK_MONOTONIC, &when);
    for (int i = 0; i < in->wake_count;) {
        if (in->wakes[i].until <= now) {
            in->wakes[i] = in->wakes[--in->wake_count];
            continue;
        }
        /* One an output shows already hears of every frame it draws. */
        struct window *window = in->wakes[i].window;
        if (!window->outputs) window_send_frame_done(window, &when);
        i++;
    }
    if (in->wake_count) wl_event_source_timer_update(in->wake_timer, AGENT_WAKE_INTERVAL);
    return 0;
}

/* WINDOW keeps drawing a while, shown or not. */
static void wake_window(struct server *server, struct window *window) {
    struct input *in = input_of(server);
    int i = 0;
    while (i < in->wake_count && in->wakes[i].window != window) i++;
    if (i == in->wake_count) {
        /* Full, the one that ends soonest makes room. */
        if (in->wake_count == (int)ARRAY_LENGTH(in->wakes)) {
            i = 0;
            for (int j = 1; j < in->wake_count; j++)
                if (in->wakes[j].until < in->wakes[i].until) i = j;
        } else {
            in->wake_count++;
        }
        in->wakes[i].window = window;
    }
    in->wakes[i].until = now_seconds() + AGENT_WAKE_SECONDS;
    if (!in->wake_timer) in->wake_timer = wl_event_loop_add_timer(server->loop, wake_fired, server);
    wl_event_source_timer_update(in->wake_timer, 1);
}

bool input_inject(struct server *server, struct window *window, const struct injected *events,
                  int count, struct protocol_error *error) {
    struct input *in = input_of(server);
    if (server->seat_state.locked) return protocol_fail(error, "The session is locked.");
    if (!window_presentable(window))
        return protocol_fail(error, "Window %llu shows nothing.", (unsigned long long)window->id);
    if (in->button_count || in->manipulation || in->capture || drag_active(server))
        return protocol_fail(error, "The pointer is busy.");
    struct wlr_seat *seat = server->seat;
    struct wlr_box bounds = window_bounds(window);
    /* The surface the first button down went to, which motion goes to until all are up. */
    struct wlr_surface *held = NULL;
    int ox = 0, oy = 0;
    uint32_t down[8];
    int down_count = 0;
    bool entered = false;
    for (int i = 0; i < count; i++) {
        const struct injected *event = &events[i];
        uint32_t time = time_msec();
        if (event->kind == INJECT_MOTION) {
            double x = bounds.x + event->x, y = bounds.y + event->y, sx = x - ox, sy = y - oy;
            struct wlr_surface *surface = held ? held : window_surface_at(window, x, y, &sx, &sy);
            if (!surface) continue;
            if (surface != seat->pointer_state.focused_surface)
                wlr_seat_pointer_notify_enter(seat, surface, sx, sy);
            wlr_seat_pointer_notify_motion(seat, time, sx, sy);
            entered = true;
        } else if (!entered) {
            /* A button or the wheel goes where the last motion entered. */
            continue;
        } else if (event->kind == INJECT_BUTTON) {
            int j = 0;
            while (j < down_count && down[j] != event->button) j++;
            if (event->pressed) {
                if (j < down_count || down_count == (int)ARRAY_LENGTH(down)) continue;
                if (!down_count) {
                    if (window_focusable(window)) focus_window(server, window);
                    held = seat->pointer_state.focused_surface;
                    if (held && !window_surface_offset(window, held, &ox, &oy)) held = NULL;
                }
                down[down_count++] = event->button;
            } else {
                if (j == down_count) continue;
                down[j] = down[--down_count];
                if (!down_count) held = NULL;
            }
            wlr_seat_pointer_notify_button(seat, time, event->button,
                                           event->pressed ? WL_POINTER_BUTTON_STATE_PRESSED
                                                          : WL_POINTER_BUTTON_STATE_RELEASED);
        } else {
            wlr_seat_pointer_notify_axis(seat, time, WL_POINTER_AXIS_VERTICAL_SCROLL,
                                         event->notches * 15, (int32_t)lround(event->notches * 120),
                                         WL_POINTER_AXIS_SOURCE_WHEEL,
                                         WL_POINTER_AXIS_RELATIVE_DIRECTION_IDENTICAL);
        }
        wlr_seat_pointer_notify_frame(seat);
    }
    /* Nothing stays down, and the pointer goes back to what is under the real one, which
     * has not moved: no motion reaches the director for it. */
    for (int j = 0; j < down_count; j++) {
        wlr_seat_pointer_notify_button(seat, time_msec(), down[j],
                                       WL_POINTER_BUTTON_STATE_RELEASED);
        wlr_seat_pointer_notify_frame(seat);
    }
    set_hovered(server, NULL);
    wlr_seat_pointer_notify_clear_focus(seat);
    double px, py;
    struct output *output = input_pointer_output(server, &px, &py);
    if (output) input_repick(server, output);
    wake_window(server, window);
    return true;
}

static void handle_motion(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_motion);
    struct wlr_pointer_motion_event *event = data;
    wlr_relative_pointer_manager_v1_send_relative_motion(
        server->relative_pointer, server->seat, (uint64_t)event->time_msec * 1000, event->delta_x,
        event->delta_y, event->unaccel_dx, event->unaccel_dy);
    struct input *in = input_of(server);
    double dx = event->delta_x, dy = event->delta_y;
    if (in->constraint && in->constraint->type == WLR_POINTER_CONSTRAINT_V1_CONFINED) {
        /* Along the region's edge the pointer slides on the axis still allowed. */
        double x = server->cursor->x, y = server->cursor->y;
        if (!confines(server, x + dx, y + dy)) {
            if (confines(server, x + dx, y)) dy = 0;
            else if (confines(server, x, y + dy)) dx = 0;
            else dx = dy = 0;
        }
    }
    if (!locked(server) && (dx || dy))
        wlr_cursor_move(server->cursor, &event->pointer->base, dx, dy);
    input_activity(server);
    in->key_hidden = false;
    motion_event_ms = event->time_msec;
    after_motion(server);
}

static void handle_motion_absolute(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_motion_absolute);
    struct wlr_pointer_motion_absolute_event *event = data;
    if (!input_of(server)->constraint)
        wlr_cursor_warp_absolute(server->cursor, &event->pointer->base, event->x, event->y);
    input_activity(server);
    input_of(server)->key_hidden = false;
    motion_event_ms = event->time_msec;
    after_motion(server);
}

static void handle_button(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_button);
    struct wlr_pointer_button_event *event = data;
    stop_touch_fling(input_of(server));
    bool pressed = event->state == WL_POINTER_BUTTON_STATE_PRESSED;
    if (trace_motion())
        wlr_log(WLR_INFO, "trace: button %u %s at=%.4f (event %u ms)", event->button,
                pressed ? "pressed" : "released", now_seconds(), event->time_msec);
    if (pressed) input_activity(server);
    else input_release_activity(server);
    input_of(server)->key_hidden = false;
    if (pressed) notify_watcher(server, "button", NULL, event->button);
    if (drag_active(server)) {
        wlr_seat_pointer_notify_button(server->seat, event->time_msec, event->button, event->state);
        struct input *in = input_of(server);
        for (int i = 0; i < in->button_count; i++) {
            if (in->buttons[i].code == event->button) {
                if (in->buttons[i].kind == BUTTON_CLIENT) clear_hit(&in->buttons[i].hit);
                in->buttons[i] = in->buttons[--in->button_count];
                break;
            }
        }
    } else if (pressed) {
        press(server, event->button);
    } else {
        release(server, event->button);
    }
    /* Presses start and end moves and captures, which change the cursor and focus. */
    input_update_cursor(server);
    sync_constraint(server);
}

static const char *axis_source(enum wl_pointer_axis_source source) {
    switch (source) {
    case WL_POINTER_AXIS_SOURCE_FINGER: return "finger";
    case WL_POINTER_AXIS_SOURCE_CONTINUOUS: return "continuous";
    case WL_POINTER_AXIS_SOURCE_WHEEL_TILT: return "wheel-tilt";
    default: return "wheel";
    }
}

static void axis_fields(struct json_writer *w, struct wlr_pointer_axis_event *event) {
    json_key(w, "orientation");
    json_string(w, event->orientation == WL_POINTER_AXIS_HORIZONTAL_SCROLL ? "horizontal"
                                                                           : "vertical");
    json_key(w, "delta");
    json_number(w, event->delta);
    json_key(w, "discrete");
    json_int(w, event->delta_discrete);
    json_key(w, "source");
    json_string(w, axis_source(event->source));
}

static void axis_action(struct server *server, int action, struct wlr_pointer_axis_event *event) {
    /* Locked, the camera stays where the lock's picture has it. */
    if (event->delta == 0 || server->seat_state.locked) return;
    bool vertical = event->orientation == WL_POINTER_AXIS_VERTICAL_SCROLL;
    if (action == ACTION_ZOOM && vertical)
        wheel_zoom(server, event->delta, event->source == WL_POINTER_AXIS_SOURCE_WHEEL);
    else wheel_pan(server, !vertical, event->delta);
}

static bool wheel_target(const struct node *node) {
    return node_receives(node, EVENT_WHEEL) ||
           (node->kind == KIND_BACKGROUND && node_bool(node, PROP_PAN));
}

/* Ensure HIT's client surface has pointer focus without emitting spurious motion. */
static void ensure_pointer_enter(struct server *server, const struct hit *hit, bool grab) {
    struct input *in = input_of(server);
    double cx, cy;
    if (hit->page || !content_point(server, hit, false, &cx, &cy)) return;
    if (!hit->window || !window_presentable(hit->window)) return;
    double sx, sy;
    struct wlr_surface *surface;
    int ox, oy;
    if (grab && in->grab_surface &&
        window_surface_offset(hit->window, in->grab_surface, &ox, &oy)) {
        surface = in->grab_surface;
        sx = cx - ox;
        sy = cy - oy;
    } else {
        surface = window_surface_at(hit->window, cx, cy, &sx, &sy);
    }
    if (!surface || surface == server->seat->pointer_state.focused_surface) return;
    wlr_seat_pointer_notify_enter(server->seat, surface, sx, sy);
}

static bool is_remote_axis(const struct wlr_pointer_axis_event *event) {
    if (!event->pointer) return true;
    return event->pointer->impl && event->pointer->impl->name &&
           !strcmp(event->pointer->impl->name, "proscenium-remote-pointer");
}

/* Scroll EVENT FACTOR times as far: both its distance and its notches in 120ths (which
 * clients add up to whole notches). */
static void scale_axis(struct wlr_pointer_axis_event *event, double factor) {
    event->delta *= factor;
    event->delta_discrete = (int32_t)lround(event->delta_discrete * factor);
}

/* The factor a window node replaces the world's with for EVENT's kind of scrolling (fingers
 * or anything else); 0 for none. */
static double window_scroll_factor(const struct node *node,
                                   const struct wlr_pointer_axis_event *event) {
    if (!node || node->kind != KIND_WINDOW) return 0;
    enum prop_key key =
        event->source == WL_POINTER_AXIS_SOURCE_FINGER ? PROP_SCROLL_TOUCHPAD : PROP_SCROLL_MOUSE;
    return node->props[key].given ? node->props[key].number : 0;
}

static void dispatch_axis(struct server *server, struct wlr_pointer_axis_event *event) {
    struct input *in = input_of(server);
    if (event->delta) notify_watcher(server, "wheel", NULL, -1);
    struct node *binding = find_binding(server, KIND_WHEEL_BINDING, NULL, NULL);
    struct event message;
    if (binding) {
        int action = node_choice(binding, PROP_ACTION);
        if (action == ACTION_ZOOM || action == ACTION_PAN) axis_action(server, action, event);
        if (event_begin(server, &message, binding, EVENT_WHEEL)) {
            axis_fields(&message.writer, event);
            json_key(&message.writer, "window");
            struct window *window = window_under(server);
            if (window) json_int(&message.writer, (int64_t)window->id);
            else json_null(&message.writer);
            pointer_payload(server, &message.writer, NULL);
            event_end(server, &message);
        }
        return;
    }
    const struct hit *grab = client_grab(in);
    const struct hit *hit = grab ? current_grab(server, grab) : pick(server, wheel_target);
    if (!hit) return;
    if (hit->window || hit->page) {
        struct hit copy;
        copy_hit(&copy, hit);
        /* The wheel may pass through compositor nodes, or a resize border, to a client: it
         * is hovered now, and shows its cursor until the pointer next moves. */
        if (!grab && !(in->has_hovered && same_client(&in->hovered, &copy)))
            set_hovered(server, &copy);
        if (!grab && in->border_edges) {
            in->border_edges = 0;
            input_update_cursor(server);
        }
        if (copy.page) {
            deliver_motion(server, &copy, grab != NULL);
            double cx, cy;
            if (content_point(server, &copy, grab != NULL, &cx, &cy))
                web_page_pointer_axis(
                    copy.page, cx, cy, event->orientation == WL_POINTER_AXIS_HORIZONTAL_SCROLL,
                    event->delta,
                    event->relative_direction == WL_POINTER_AXIS_RELATIVE_DIRECTION_INVERTED);
        } else {
            ensure_pointer_enter(server, &copy, grab != NULL);
            /* The window's own factor replaces the world's for a device's scrolling. */
            double own = in->axis_raw ? window_scroll_factor(copy.node, event) : 0;
            if (own > 0) {
                event->delta = in->axis_raw->delta;
                event->delta_discrete = in->axis_raw->delta_discrete;
                scale_axis(event, own);
            }
            double delta = event->delta;
            /* Remote continuous deltas are in logical px; X11 scrolls ~120px/notch while Wayland GTK/browsers scroll ~84px/15 units. */
            if (delta != 0 && event->delta_discrete == 0 &&
                event->source == WL_POINTER_AXIS_SOURCE_FINGER && is_remote_axis(event)) {
                double per_notch = copy.window->type == WINDOW_XWAYLAND ? 120.0 : 84.0;
                delta *= 15.0 / per_notch;
            }
            wlr_seat_pointer_notify_axis(server->seat, event->time_msec, event->orientation, delta,
                                         event->delta_discrete, event->source,
                                         event->relative_direction);
        }
        clear_hit(&copy);
        sync_constraint(server);
        return;
    }
    if (hit->node->kind == KIND_BACKGROUND && node_bool(hit->node, PROP_PAN))
        axis_action(server, ACTION_PAN, event);
    if (event_begin(server, &message, hit->node, EVENT_WHEEL)) {
        axis_fields(&message.writer, event);
        pointer_payload(server, &message.writer, hit);
        event_end(server, &message);
    }
    sync_constraint(server);
}

static void handle_axis(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_axis);
    stop_touch_fling(input_of(server));
    input_activity(server);
    const struct wlr_pointer_axis_event *raw = data;
    struct wlr_pointer_axis_event event = *raw;
    /* Touchpads and mice scroll by the world's factors; a remote viewer's come scaled. */
    struct input *in = input_of(server);
    if (!is_remote_axis(&event)) {
        bool fingers = event.source == WL_POINTER_AXIS_SOURCE_FINGER;
        in->axis_raw = raw;
        scale_axis(&event, fingers ? in->settings.scroll_factor
                                   : in->settings.mouse_scroll_factor);
    }
    dispatch_axis(server, &event);
    in->axis_raw = NULL;
}

static void handle_frame(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_frame);
    wlr_seat_pointer_notify_frame(server->seat);
}

/* Touch: native wl_touch to Wayland clients, pointer/scroll emulation fallback elsewhere. */

static bool has_two_finger_pinch_binding(struct server *server);
static bool gesture_begin(struct server *server, int gesture, uint32_t fingers);
static void gesture_update(struct server *server, uint32_t fingers, double dx, double dy,
                           double scale, double rotation);
static void gesture_end(struct server *server, uint32_t fingers, bool cancelled);

static struct touch_slot *find_touch_slot(struct input *in, int32_t id) {
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active && in->touch_slots[i].id == id) return &in->touch_slots[i];
    }
    return NULL;
}

static struct touch_slot *alloc_touch_slot(struct input *in, int32_t id) {
    struct touch_slot *existing = find_touch_slot(in, id);
    if (existing) {
        clear_hit(&existing->hit);
        existing->active = false;
        return existing;
    }
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (!in->touch_slots[i].active) return &in->touch_slots[i];
    }
    return NULL;
}

static bool surface_accepts_touch(struct server *server, struct wlr_surface *surface) {
    if (!surface || !surface->resource) return false;
    struct wlr_seat_client *sc =
        wlr_seat_client_for_wl_client(server->seat, wl_resource_get_client(surface->resource));
    return sc && !wl_list_empty(&sc->touches);
}

static int touch_scroll_axes(const struct hit *hit) {
    if (!hit) return 0;
    if (hit->node->props[PROP_SCROLL_AXIS].given) {
        switch (node_choice(hit->node, PROP_SCROLL_AXIS)) {
        case SCROLL_AXIS_NONE: return 0;
        case SCROLL_AXIS_VERTICAL: return 1;
        case SCROLL_AXIS_HORIZONTAL: return 2;
        default: return 3;
        }
    }
    if (hit->window || hit->page) return 3;
    if (move_target(hit->node) != NULL) return 0;
    if (hit->node->kind == KIND_BACKGROUND && node_bool(hit->node, PROP_PAN)) return 0;
    for (const struct node *cur = hit->node->parent; cur; cur = cur->parent) {
        if (cur->props[PROP_SCROLL_AXIS].given) {
            switch (node_choice(cur, PROP_SCROLL_AXIS)) {
            case SCROLL_AXIS_NONE: return 0;
            case SCROLL_AXIS_VERTICAL: return 1;
            case SCROLL_AXIS_HORIZONTAL: return 2;
            default: return 3;
            }
        }
        if (node_handles(cur, EVENT_WHEEL)) return 3;
    }
    return 0;
}

static void clear_touch_slot(struct touch_slot *slot) {
    if (!slot) return;
    clear_hit(&slot->hit);
    if (slot->has_wheel_hit) clear_hit(&slot->wheel_hit);
    *slot = (struct touch_slot){0};
}

static bool any_slot_dragging(const struct input *in) {
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active && in->touch_slots[i].dragging) return true;
    }
    return false;
}

static void start_slot_drag(struct server *server, struct touch_slot *slot, double lx, double ly,
                            bool with_feedback) {
    struct input *in = input_of(server);
    if (!slot || !slot->active || slot->dragging || any_slot_dragging(in)) return;
    if (in->touch_emu.hold_armed && in->touch_emu.hold_id == slot->id) {
        in->touch_emu.hold_armed = false;
        if (in->touch_emu.hold_timer) wl_event_source_timer_update(in->touch_emu.hold_timer, 0);
    }
    slot->dragging = true;
    slot->drag_feedback = with_feedback;
    wlr_cursor_warp(server->cursor, NULL, slot->start_x, slot->start_y);
    after_motion(server);
    in->touch_press = true;
    press(server, BTN_LEFT);
    in->touch_press = false;
    if (hypot(lx - slot->start_x, ly - slot->start_y) > 0.5) {
        wlr_cursor_warp(server->cursor, NULL, lx, ly);
        after_motion(server);
    }
    input_update_cursor(server);
    wlr_seat_pointer_notify_frame(server->seat);
    if (with_feedback) remote_touch_feedback(server, "drag-start");
}

static int touch_hold_fired(void *data) {
    struct server *server = data;
    struct input *in = input_of(server);
    if (!in->touch_emu.hold_armed) return 0;
    in->touch_emu.hold_armed = false;
    struct touch_slot *slot = find_touch_slot(in, in->touch_emu.hold_id);
    if (!slot || slot->is_client || slot->scrolling || slot->dragging) return 0;
    start_slot_drag(server, slot, slot->last_x, slot->last_y, true);
    return 0;
}

static void emit_hit_axis(struct server *server, const struct hit *hit, double lx, double ly,
                          enum wl_pointer_axis orientation, double delta, uint32_t ts) {
    if (!hit) return;
    const struct hit *cur = grab_at(server, hit, lx, ly);
    if (cur->page) {
        if (delta == 0) return;
        struct output *output = output_at(server, lx, ly);
        if (!output) return;
        double cx, cy;
        if (!hit_content(cur, lx - output->offset_x, ly - output->offset_y, &cx, &cy)) return;
        web_page_pointer_axis(cur->page, cx, cy, orientation == WL_POINTER_AXIS_HORIZONTAL_SCROLL,
                              delta, false);
        return;
    }
    if (cur->window && window_presentable(cur->window)) {
        wlr_cursor_warp(server->cursor, NULL, lx, ly);
        ensure_pointer_enter(server, cur, false);
        double scaled = delta;
        if (scaled != 0) {
            double per_notch = cur->window->type == WINDOW_XWAYLAND ? 120.0 : 84.0;
            scaled *= 15.0 / per_notch;
        }
        wlr_seat_pointer_notify_axis(server->seat, ts, orientation, scaled, 0,
                                     WL_POINTER_AXIS_SOURCE_FINGER,
                                     WL_POINTER_AXIS_RELATIVE_DIRECTION_IDENTICAL);
        wlr_seat_pointer_notify_frame(server->seat);
        return;
    }
    if (cur->node) {
        struct wlr_pointer_axis_event axis = {
            .pointer = NULL,
            .time_msec = ts,
            .source = WL_POINTER_AXIS_SOURCE_FINGER,
            .orientation = orientation,
            .relative_direction = WL_POINTER_AXIS_RELATIVE_DIRECTION_IDENTICAL,
            .delta = delta,
            .delta_discrete = 0,
        };
        if (cur->node->kind == KIND_BACKGROUND && node_bool(cur->node, PROP_PAN))
            axis_action(server, ACTION_PAN, &axis);
        struct event message;
        if (event_begin(server, &message, cur->node, EVENT_WHEEL)) {
            axis_fields(&message.writer, &axis);
            pointer_payload(server, &message.writer, cur);
            event_end(server, &message);
        }
    }
}

static void add_touch_fling(struct input *in, const struct hit *hit, double x, double y, double vx,
                            double vy) {
    struct touch_fling *dst = NULL;
    for (int i = 0; i < 4; i++) {
        if (in->touch_emu.flings[i].active &&
            ((hit->page && in->touch_emu.flings[i].hit.page == hit->page &&
              hypot(in->touch_emu.flings[i].x - x, in->touch_emu.flings[i].y - y) < 160.0) ||
             (hit->window && in->touch_emu.flings[i].hit.window == hit->window))) {
            dst = &in->touch_emu.flings[i];
            clear_hit(&dst->hit);
            break;
        }
    }
    if (!dst) {
        for (int i = 0; i < 4; i++) {
            if (!in->touch_emu.flings[i].active) {
                dst = &in->touch_emu.flings[i];
                break;
            }
        }
    }
    if (!dst) {
        dst = &in->touch_emu.flings[0];
        clear_hit(&dst->hit);
    }
    dst->active = true;
    copy_hit(&dst->hit, hit);
    dst->x = x;
    dst->y = y;
    dst->vx = vx;
    dst->vy = vy;
    dst->last_at = now_seconds();
    if (in->touch_emu.fling_timer) wl_event_source_timer_update(in->touch_emu.fling_timer, 16);
}

static int touch_fling_tick(void *data) {
    struct server *server = data;
    struct input *in = input_of(server);
    double now = now_seconds();
    bool any = false;
    uint32_t ts = time_msec();
    for (int i = 0; i < 4; i++) {
        struct touch_fling *f = &in->touch_emu.flings[i];
        if (!f->active) continue;
        double dt = CLAMP(now - f->last_at, 0.004, 0.032);
        f->last_at = now;
        double decay = exp(-dt / 0.26);
        f->vx *= decay;
        f->vy *= decay;
        if (hypot(f->vx, f->vy) < 35.0) {
            clear_hit(&f->hit);
            f->active = false;
            continue;
        }
        double sdx = f->vx * dt;
        double sdy = f->vy * dt;
        if (sdy != 0)
            emit_hit_axis(server, &f->hit, f->x, f->y, WL_POINTER_AXIS_VERTICAL_SCROLL, sdy, ts);
        if (sdx != 0)
            emit_hit_axis(server, &f->hit, f->x, f->y, WL_POINTER_AXIS_HORIZONTAL_SCROLL, sdx, ts);
        any = true;
    }
    if (any && in->touch_emu.fling_timer) wl_event_source_timer_update(in->touch_emu.fling_timer, 16);
    return 0;
}

static void end_emulated_slot(struct server *server, struct touch_slot *slot, bool cancelled,
                              uint32_t ts) {
    struct input *in = input_of(server);
    if (!slot || !slot->active) return;
    if (in->touch_emu.hold_armed && in->touch_emu.hold_id == slot->id) {
        in->touch_emu.hold_armed = false;
        if (in->touch_emu.hold_timer) wl_event_source_timer_update(in->touch_emu.hold_timer, 0);
    }
    if (slot->drag_feedback) remote_touch_feedback(server, "drag-end");

    const struct hit *scroll_target = slot->has_wheel_hit ? &slot->wheel_hit : &slot->hit;
    if (slot->dragging) {
        release(server, BTN_LEFT);
        input_update_cursor(server);
        wlr_seat_pointer_notify_frame(server->seat);
    } else if (slot->scrolling) {
        bool wants_compositor_fling =
            !cancelled &&
            (scroll_target->page ||
             (scroll_target->window && scroll_target->window->type == WINDOW_XWAYLAND)) &&
            slot->last_move_at > 0 && now_seconds() - slot->last_move_at < 0.08;
        double vx = slot->vel_x, vy = slot->vel_y;
        double speed = hypot(vx, vy);
        if (wants_compositor_fling && speed >= 160.0) {
            if (speed > 2800.0) {
                double scale = 2800.0 / speed;
                vx *= scale;
                vy *= scale;
            }
            add_touch_fling(in, scroll_target, slot->start_x, slot->start_y, vx, vy);
            return;
        }
        if (slot->sent_v)
            emit_hit_axis(server, scroll_target, slot->last_x, slot->last_y,
                          WL_POINTER_AXIS_VERTICAL_SCROLL, 0, ts);
        if (slot->sent_h)
            emit_hit_axis(server, scroll_target, slot->last_x, slot->last_y,
                          WL_POINTER_AXIS_HORIZONTAL_SCROLL, 0, ts);
    } else if (!cancelled) {
        in->touch_emu.last_tap_at = now_seconds();
        in->touch_emu.last_tap_x = slot->last_x;
        in->touch_emu.last_tap_y = slot->last_y;
        if (slot->hit.page) {
            struct output *output = output_at(server, slot->last_x, slot->last_y);
            if (output) {
                const struct hit *cur = grab_at(server, &slot->hit, slot->last_x, slot->last_y);
                if (cur && cur->page) {
                    double cx, cy;
                    if (!hit_content(cur, slot->last_x - output->offset_x,
                                     slot->last_y - output->offset_y, &cx, &cy))
                        return;
                    if (cur->node && node_bool(cur->node, PROP_FOCUSABLE))
                        focus_page(server, cur->page);
                    web_page_pointer_motion(cur->page, cx, cy);
                    web_page_pointer_button(cur->page, cx, cy, BTN_LEFT, true);
                    web_page_pointer_button(cur->page, cx, cy, BTN_LEFT, false);
                    emit_client_pointerdown(server, cur, BTN_LEFT, slot->last_x, slot->last_y, true);
                }
            }
        } else {
            wlr_cursor_warp(server->cursor, NULL, slot->last_x, slot->last_y);
            after_motion(server);
            in->touch_press = true;
            press(server, BTN_LEFT);
            in->touch_press = false;
            release(server, BTN_LEFT);
            wlr_seat_pointer_notify_frame(server->seat);
        }
    }
}

static void cancel_slot_for_pinch(struct server *server, struct touch_slot *slot, uint32_t ts) {
    struct input *in = input_of(server);
    if (!slot || !slot->active) return;
    if (in->touch_emu.hold_armed && in->touch_emu.hold_id == slot->id) {
        in->touch_emu.hold_armed = false;
        if (in->touch_emu.hold_timer) wl_event_source_timer_update(in->touch_emu.hold_timer, 0);
    }
    stop_touch_fling(in);
    if (slot->is_client) {
        struct wlr_touch_point *pt = wlr_seat_touch_get_point(server->seat, slot->id);
        if (pt && pt->client) wlr_seat_touch_notify_cancel(server->seat, pt->client);
        slot->is_client = false;
    } else if (slot->dragging) {
        /* End a pan drag quietly without launching a fling into the pinch. */
        if (in->manipulation && in->manipulation->kind == MANIPULATION_PAN)
            in->manipulation->sample_count = 0;
        if (slot->drag_feedback) remote_touch_feedback(server, "drag-end");
        slot->dragging = false;
        slot->drag_feedback = false;
        release(server, BTN_LEFT);
        input_update_cursor(server);
        wlr_seat_pointer_notify_frame(server->seat);
    } else if (slot->scrolling) {
        const struct hit *target = slot->has_wheel_hit ? &slot->wheel_hit : &slot->hit;
        if (slot->sent_v)
            emit_hit_axis(server, target, slot->last_x, slot->last_y,
                          WL_POINTER_AXIS_VERTICAL_SCROLL, 0, ts);
        if (slot->sent_h)
            emit_hit_axis(server, target, slot->last_x, slot->last_y,
                          WL_POINTER_AXIS_HORIZONTAL_SCROLL, 0, ts);
        slot->scrolling = false;
        slot->sent_v = slot->sent_h = false;
    }
    clear_hit(&slot->hit);
    if (slot->has_wheel_hit) {
        clear_hit(&slot->wheel_hit);
        slot->has_wheel_hit = false;
    }
    slot->consumed = true;
}

static void end_touch_pinch(struct server *server, bool cancelled) {
    struct input *in = input_of(server);
    if (!in->touch_pinch.active) return;
    in->touch_pinch.active = false;
    gesture_end(server, 2, cancelled);
}

static void handle_touch_down(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_touch_down);
    input_activity(server);
    struct input *in = input_of(server);
    struct wlr_touch_down_event *event = data;
    double lx, ly;
    wlr_cursor_absolute_to_layout_coords(server->cursor, &event->touch->base, event->x, event->y,
                                         &lx, &ly);
    struct output *output = output_at(server, lx, ly);
    if (!output) return;
    double ox = lx - output->offset_x, oy = ly - output->offset_y;

    /* A 3rd finger landing during a 2-finger touch pinch cancels it cleanly. */
    if (in->touch_pinch.active) {
        end_touch_pinch(server, true);
        struct touch_slot *slot = alloc_touch_slot(in, event->touch_id);
        if (slot) {
            clear_touch_slot(slot);
            slot->active = true;
            slot->id = event->touch_id;
            slot->consumed = true;
            slot->start_x = slot->last_x = lx;
            slot->start_y = slot->last_y = ly;
        }
        return;
    }

    /* On worlds that bind a 2-finger pinch (canvas, rooms, meta, trellis), a second finger
     * promotes into a native compositor pinch-zoom + simultaneous two-finger pan. */
    int active_count = 0;
    struct touch_slot *first = NULL;
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active && in->touch_slots[i].id != event->touch_id) {
            active_count++;
            first = &in->touch_slots[i];
        }
    }
    if (active_count == 1 && first && has_two_finger_pinch_binding(server)) {
        struct touch_slot *slot = alloc_touch_slot(in, event->touch_id);
        if (!slot) return;
        clear_touch_slot(slot);
        slot->active = true;
        slot->id = event->touch_id;
        slot->consumed = true;
        slot->start_x = slot->last_x = lx;
        slot->start_y = slot->last_y = ly;
        cancel_slot_for_pinch(server, first, event->time_msec);
        double cx = (first->last_x + slot->last_x) * 0.5;
        double cy = (first->last_y + slot->last_y) * 0.5;
        double ddx = slot->last_x - first->last_x;
        double ddy = slot->last_y - first->last_y;
        double dist = fmax(hypot(ddx, ddy), 8.0);
        double angle = atan2(ddy, ddx) * (180.0 / M_PI);
        wlr_cursor_warp(server->cursor, NULL, cx, cy);
        if (gesture_begin(server, GESTURE_PINCH, 2)) {
            in->touch_pinch.active = true;
            in->touch_pinch.ids[0] = first->id;
            in->touch_pinch.ids[1] = slot->id;
            in->touch_pinch.start_dist = dist;
            in->touch_pinch.last_cx = cx;
            in->touch_pinch.last_cy = cy;
            in->touch_pinch.last_angle = angle;
        }
        return;
    }

    /* Always pick the actual target directly under this finger so two thumbs on
     * different panes (or two sub-panes inside a <Web> page) operate independently. */
    struct hit *hit = pick_at(server, lx, ly, node_input_target);
    if (hit && hit->window) stop_touch_fling_target(in, hit->window, NULL);
    else if (hit && hit->page) {
        /* Stop only flings near this finger so two sub-panes inside the same <Web> can coast independently. */
        bool any = false;
        for (int i = 0; i < 4; i++) {
            struct touch_fling *f = &in->touch_emu.flings[i];
            if (!f->active) continue;
            if (f->hit.page == hit->page && hypot(f->x - lx, f->y - ly) < 160.0) {
                clear_hit(&f->hit);
                f->active = false;
            } else {
                any = true;
            }
        }
        if (!any && in->touch_emu.fling_timer)
            wl_event_source_timer_update(in->touch_emu.fling_timer, 0);
    }

    if (hit && hit->window && hit->window->type == WINDOW_XDG &&
        window_presentable(hit->window)) {
        double cx, cy, sx, sy;
        if (!hit_content(hit, ox, oy, &cx, &cy)) return;
        struct wlr_surface *surface = window_surface_at(hit->window, cx, cy, &sx, &sy);
        if (surface_accepts_touch(server, surface)) {
            struct touch_slot *slot = alloc_touch_slot(in, event->touch_id);
            if (!slot) return;
            clear_touch_slot(slot);
            slot->active = true;
            slot->id = event->touch_id;
            slot->is_client = true;
            slot->start_x = slot->last_x = lx;
            slot->start_y = slot->last_y = ly;
            copy_hit(&slot->hit, hit);
            if (window_focusable(slot->hit.window)) focus_window(server, slot->hit.window);
            emit_client_pointerdown(server, &slot->hit, BTN_LEFT, lx, ly, true);
            wlr_seat_touch_notify_down(server->seat, surface, event->time_msec, event->touch_id,
                                       sx, sy);
            return;
        }
    }

    struct touch_slot *slot = alloc_touch_slot(in, event->touch_id);
    if (!slot) return;
    clear_touch_slot(slot);
    slot->active = true;
    slot->id = event->touch_id;
    slot->is_client = false;
    if (hit) copy_hit(&slot->hit, hit);
    struct hit *whit = pick_at(server, lx, ly, wheel_target);
    if (whit) {
        copy_hit(&slot->wheel_hit, whit);
        slot->has_wheel_hit = true;
    }
    slot->start_x = slot->last_x = lx;
    slot->start_y = slot->last_y = ly;
    slot->scroll_axes = touch_scroll_axes(hit);
    slot->axis_lock = 0;

    int active_emu = 0;
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active && !in->touch_slots[i].is_client &&
            !in->touch_slots[i].consumed)
            active_emu++;
    }
    if (active_emu >= 2 && in->touch_emu.hold_armed) {
        /* Second finger landed: disarm long-press drag so dual-pane scrolling stays clean. */
        in->touch_emu.hold_armed = false;
        if (in->touch_emu.hold_timer) wl_event_source_timer_update(in->touch_emu.hold_timer, 0);
    }

    if (active_emu == 1 && !any_slot_dragging(in)) {
        wlr_cursor_warp(server->cursor, NULL, lx, ly);
        after_motion(server);
        wlr_seat_pointer_notify_frame(server->seat);

        double now = now_seconds();
        if (slot->scroll_axes == 0) {
            /* On a drawing <Web> (scrollAxis="none") inside a pinchable world, wait for 4px of
             * motion before pressing BTN_LEFT so a 2-finger pinch never leaves a stray dot. */
            if (!(slot->hit.page && has_two_finger_pinch_binding(server)))
                start_slot_drag(server, slot, lx, ly, false);
        } else if (now - in->touch_emu.last_tap_at < 0.32 &&
                   hypot(lx - in->touch_emu.last_tap_x, ly - in->touch_emu.last_tap_y) < 34.0) {
            in->touch_emu.last_tap_at = 0;
            start_slot_drag(server, slot, lx, ly, true);
        } else if (in->touch_emu.hold_timer) {
            in->touch_emu.hold_armed = true;
            in->touch_emu.hold_id = slot->id;
            wl_event_source_timer_update(in->touch_emu.hold_timer, TOUCH_HOLD_MS);
        }
    }
}

static void handle_touch_motion(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_touch_motion);
    input_activity(server);
    struct input *in = input_of(server);
    struct wlr_touch_motion_event *event = data;
    struct touch_slot *slot = find_touch_slot(in, event->touch_id);
    if (!slot) return;
    double lx, ly;
    wlr_cursor_absolute_to_layout_coords(server->cursor, &event->touch->base, event->x, event->y,
                                         &lx, &ly);

    if (in->touch_pinch.active) {
        slot->last_x = lx;
        slot->last_y = ly;
        struct touch_slot *s0 = find_touch_slot(in, in->touch_pinch.ids[0]);
        struct touch_slot *s1 = find_touch_slot(in, in->touch_pinch.ids[1]);
        if (!s0 || !s1) return;
        double cx = (s0->last_x + s1->last_x) * 0.5;
        double cy = (s0->last_y + s1->last_y) * 0.5;
        double ddx = s1->last_x - s0->last_x;
        double ddy = s1->last_y - s0->last_y;
        double dist = fmax(hypot(ddx, ddy), 8.0);
        double angle = atan2(ddy, ddx) * (180.0 / M_PI);
        double mdx = cx - in->touch_pinch.last_cx;
        double mdy = cy - in->touch_pinch.last_cy;
        double scale = dist / in->touch_pinch.start_dist;
        double turn = angle - in->touch_pinch.last_angle;
        if (turn > 180.0) turn -= 360.0;
        if (turn < -180.0) turn += 360.0;
        /* Zoom around previous midpoint, then pan by midpoint delta so both fingertips stay locked. */
        wlr_cursor_warp(server->cursor, NULL, in->touch_pinch.last_cx, in->touch_pinch.last_cy);
        gesture_update(server, 2, mdx, mdy, scale, turn);
        wlr_cursor_warp(server->cursor, NULL, cx, cy);
        in->touch_pinch.last_cx = cx;
        in->touch_pinch.last_cy = cy;
        in->touch_pinch.last_angle = angle;
        return;
    }

    if (slot->consumed) {
        slot->last_x = lx;
        slot->last_y = ly;
        return;
    }

    if (slot->is_client) {
        slot->last_x = lx;
        slot->last_y = ly;
        struct wlr_touch_point *pt = wlr_seat_touch_get_point(server->seat, event->touch_id);
        struct output *output = output_at(server, lx, ly);
        if (!output) return;
        if (in->drag && in->drag->grab_type == WLR_DRAG_GRAB_KEYBOARD_TOUCH &&
            in->drag->touch_id == event->touch_id) {
            wlr_cursor_warp(server->cursor, NULL, lx, ly);
            drag_frames(server);
            struct hit *dhit = pick_at(server, lx, ly, no_node);
            if (dhit && dhit->window && window_presentable(dhit->window)) {
                double cx, cy, sx, sy;
                if (!hit_content(dhit, lx - output->offset_x, ly - output->offset_y, &cx, &cy))
                    return;
                struct wlr_surface *surface = window_surface_at(dhit->window, cx, cy, &sx, &sy);
                if (surface) {
                    if (!pt || pt->focus_surface != surface)
                        wlr_seat_touch_point_focus(server->seat, surface, event->time_msec,
                                                   event->touch_id, sx, sy);
                    wlr_seat_touch_notify_motion(server->seat, event->time_msec, event->touch_id,
                                                 sx, sy);
                } else {
                    wlr_seat_touch_point_clear_focus(server->seat, event->time_msec,
                                                     event->touch_id);
                }
            } else {
                wlr_seat_touch_point_clear_focus(server->seat, event->time_msec, event->touch_id);
            }
            return;
        }
        if (!pt || !pt->surface || !slot->hit.window || !window_presentable(slot->hit.window))
            return;
        double cx, cy;
        /* A touch can be on another output than the mouse. */
        const struct hit *cur = grab_at(server, &slot->hit, lx, ly);
        if (!hit_content(cur, lx - output->offset_x, ly - output->offset_y, &cx, &cy)) return;
        int sox, soy;
        if (!window_surface_offset(slot->hit.window, pt->surface, &sox, &soy)) return;
        wlr_seat_touch_notify_motion(server->seat, event->time_msec, event->touch_id, cx - sox,
                                     cy - soy);
        return;
    }

    double dx = lx - slot->last_x;
    double dy = ly - slot->last_y;
    slot->last_x = lx;
    slot->last_y = ly;

    if (slot->dragging) {
        wlr_cursor_warp(server->cursor, NULL, lx, ly);
        after_motion(server);
        wlr_seat_pointer_notify_frame(server->seat);
        return;
    }

    double tdx = lx - slot->start_x;
    double tdy = ly - slot->start_y;
    if (slot->scroll_axes == 0) {
        if (hypot(tdx, tdy) >= 4.0 && !any_slot_dragging(in))
            start_slot_drag(server, slot, lx, ly, false);
        return;
    }
    if (!slot->scrolling && hypot(tdx, tdy) >= TOUCH_SCROLL_SLOP) {
        if (in->touch_emu.hold_armed && in->touch_emu.hold_id == slot->id) {
            in->touch_emu.hold_armed = false;
            if (in->touch_emu.hold_timer) wl_event_source_timer_update(in->touch_emu.hold_timer, 0);
        }
        double ax = fabs(tdx), ay = fabs(tdy);
        bool cross_axis =
            (slot->scroll_axes == 2 && ay >= ax) ||
            (slot->scroll_axes == 1 && ax >= ay * 1.15);
        if (cross_axis && !any_slot_dragging(in)) {
            start_slot_drag(server, slot, lx, ly, true);
            return;
        }
        slot->scrolling = true;
        if (slot->hit.window || slot->hit.page) {
            const struct hit *cur = grab_at(server, &slot->hit, lx, ly);
            emit_client_pointerdown(server, cur, BTN_LEFT, lx, ly, true);
        }
        if (slot->scroll_axes == 1) slot->axis_lock = 1;
        else if (slot->scroll_axes == 2) slot->axis_lock = 2;
        else if (ay >= ax * 1.35) slot->axis_lock = 1;
        else if (ax >= ay * 1.35) slot->axis_lock = 2;
        else slot->axis_lock = 3;
    }
    if (slot->scrolling) {
        if (slot->axis_lock == 1) dx = 0;
        else if (slot->axis_lock == 2) dy = 0;
        double sdx = -dx, sdy = -dy;
        double now = now_seconds();
        double dt = slot->last_move_at > 0 ? now - slot->last_move_at : 0;
        if (dt >= 0.002 && dt < 0.09) {
            double ivx = sdx / dt, ivy = sdy / dt;
            slot->vel_x = slot->vel_x * 0.45 + ivx * 0.55;
            slot->vel_y = slot->vel_y * 0.45 + ivy * 0.55;
        } else if (dt >= 0.09) {
            slot->vel_x = 0;
            slot->vel_y = 0;
        }
        slot->last_move_at = now;
        const struct hit *target = slot->has_wheel_hit ? &slot->wheel_hit : &slot->hit;
        if (sdy != 0) {
            slot->sent_v = true;
            emit_hit_axis(server, target, slot->start_x, slot->start_y,
                          WL_POINTER_AXIS_VERTICAL_SCROLL, sdy, event->time_msec);
        }
        if (sdx != 0) {
            slot->sent_h = true;
            emit_hit_axis(server, target, slot->start_x, slot->start_y,
                          WL_POINTER_AXIS_HORIZONTAL_SCROLL, sdx, event->time_msec);
        }
    }
}

static void handle_touch_up(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_touch_up);
    input_release_activity(server);
    struct input *in = input_of(server);
    struct wlr_touch_up_event *event = data;
    struct touch_slot *slot = find_touch_slot(in, event->touch_id);
    if (!slot) return;
    if (in->touch_pinch.active &&
        (slot->id == in->touch_pinch.ids[0] || slot->id == in->touch_pinch.ids[1])) {
        end_touch_pinch(server, false);
        clear_touch_slot(slot);
        return;
    }
    if (slot->consumed) {
        clear_touch_slot(slot);
        return;
    }
    if (slot->is_client) {
        wlr_seat_touch_notify_up(server->seat, event->time_msec, event->touch_id);
    } else {
        end_emulated_slot(server, slot, false, event->time_msec);
    }
    clear_touch_slot(slot);
}

static void handle_touch_cancel(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_touch_cancel);
    struct input *in = input_of(server);
    struct wlr_touch_cancel_event *event = data;
    struct touch_slot *slot = find_touch_slot(in, event->touch_id);
    if (!slot) return;
    if (in->touch_pinch.active &&
        (slot->id == in->touch_pinch.ids[0] || slot->id == in->touch_pinch.ids[1])) {
        end_touch_pinch(server, true);
        clear_touch_slot(slot);
        return;
    }
    if (slot->consumed) {
        clear_touch_slot(slot);
        return;
    }
    if (slot->is_client) {
        struct wlr_touch_point *pt = wlr_seat_touch_get_point(server->seat, event->touch_id);
        if (pt && pt->client) wlr_seat_touch_notify_cancel(server->seat, pt->client);
    } else {
        end_emulated_slot(server, slot, true, event->time_msec);
    }
    clear_touch_slot(slot);
}

static void handle_touch_frame(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_touch_frame);
    wlr_seat_touch_notify_frame(server->seat);
}

/* Gestures. */

struct gesture_match {
    int gesture;
    uint32_t fingers;
};

static bool gesture_matches(const struct node *node, const void *data) {
    const struct gesture_match *match = data;
    return node_choice(node, PROP_GESTURE) == match->gesture &&
           node_prop(node, PROP_FINGERS)->id == match->fingers;
}

static void gesture_fields(struct json_writer *w, uint32_t fingers, double dx, double dy,
                           double scale, double rotation, bool cancelled) {
    json_key(w, "fingers");
    json_int(w, fingers);
    json_key(w, "dx");
    json_number(w, dx);
    json_key(w, "dy");
    json_number(w, dy);
    json_key(w, "scale");
    json_number(w, scale);
    json_key(w, "rotation");
    json_number(w, rotation);
    json_key(w, "cancelled");
    json_bool(w, cancelled);
}

static bool has_two_finger_pinch_binding(struct server *server) {
    struct gesture_match match = {GESTURE_PINCH, 2};
    return find_binding(server, KIND_GESTURE_BINDING, gesture_matches, &match) != NULL;
}

/* True when a binding took the gesture; otherwise the client under the pointer gets it. */
static bool gesture_begin(struct server *server, int gesture, uint32_t fingers) {
    struct input *in = input_of(server);
    notify_watcher(server, "gesture", NULL, -1);
    struct gesture_match match = {gesture, fingers};
    struct node *binding = find_binding(server, KIND_GESTURE_BINDING, gesture_matches, &match);
    set_ref(&in->gesture, binding);
    in->gesture_taken = binding != NULL;
    in->gesture_scale = 1.0;
    if (!binding) return false;
    if (scene_progress_begin(&server->scene, binding, now_seconds())) scene_changed(server);
    int action = node_choice(binding, PROP_ACTION);
    if (action == ACTION_PAN || action == ACTION_ZOOM) gesture_manipulation_begin(server, action);
    struct event event;
    if (event_begin(server, &event, binding, EVENT_BEGIN)) {
        gesture_fields(&event.writer, fingers, 0, 0, 1, 0, false);
        pointer_payload(server, &event.writer, NULL);
        event_end(server, &event);
    }
    return true;
}

static void gesture_update(struct server *server, uint32_t fingers, double dx, double dy,
                           double scale, double rotation) {
    struct input *in = input_of(server);
    if (scale > 0) in->gesture_scale = scale;
    if (scene_progress_update(&server->scene, in->gesture, dx, dy, now_seconds()))
        scene_changed(server);
    if (in->gesture_manipulation) gesture_manipulation_update(server, dx, dy, scale);
    struct event event;
    if (in->gesture && event_begin(server, &event, in->gesture, EVENT_UPDATE)) {
        gesture_fields(&event.writer, fingers, dx, dy, scale, rotation, false);
        event_end(server, &event);
    }
}

static void gesture_end(struct server *server, uint32_t fingers, bool cancelled) {
    struct input *in = input_of(server);
    if (in->gesture_manipulation) gesture_manipulation_end(server, cancelled);
    end_progress(server, in->gesture, cancelled);
    struct event event;
    if (in->gesture && event_begin(server, &event, in->gesture, EVENT_END)) {
        gesture_fields(&event.writer, fingers, 0, 0, in->gesture_scale, 0, cancelled);
        event_end(server, &event);
    }
    set_ref(&in->gesture, NULL);
    in->gesture_taken = false;
    in->gesture_scale = 1.0;
}

static void handle_swipe_begin(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, swipe_begin);
    input_activity(server);
    struct wlr_pointer_swipe_begin_event *event = data;
    if (gesture_begin(server, GESTURE_SWIPE, event->fingers)) return;
    input_of(server)->client_gesture = 1 + GESTURE_SWIPE;
    wlr_pointer_gestures_v1_send_swipe_begin(server->pointer_gestures, server->seat,
                                             event->time_msec, event->fingers);
}

static void handle_swipe_update(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, swipe_update);
    input_activity(server);
    struct wlr_pointer_swipe_update_event *event = data;
    if (input_of(server)->gesture_taken)
        gesture_update(server, event->fingers, event->dx, event->dy, 1, 0);
    else
        wlr_pointer_gestures_v1_send_swipe_update(server->pointer_gestures, server->seat,
                                                  event->time_msec, event->dx, event->dy);
}

static void handle_swipe_end(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, swipe_end);
    struct wlr_pointer_swipe_end_event *event = data;
    if (input_of(server)->gesture_taken) {
        gesture_end(server, 0, event->cancelled);
        return;
    }
    input_of(server)->client_gesture = 0;
    wlr_pointer_gestures_v1_send_swipe_end(server->pointer_gestures, server->seat,
                                           event->time_msec, event->cancelled);
}

static void handle_pinch_begin(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, pinch_begin);
    input_activity(server);
    struct wlr_pointer_pinch_begin_event *event = data;
    if (gesture_begin(server, GESTURE_PINCH, event->fingers)) return;
    input_of(server)->client_gesture = 1 + GESTURE_PINCH;
    wlr_pointer_gestures_v1_send_pinch_begin(server->pointer_gestures, server->seat,
                                             event->time_msec, event->fingers);
}

static void handle_pinch_update(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, pinch_update);
    input_activity(server);
    struct wlr_pointer_pinch_update_event *event = data;
    if (input_of(server)->gesture_taken)
        gesture_update(server, event->fingers, event->dx, event->dy, event->scale, event->rotation);
    else
        wlr_pointer_gestures_v1_send_pinch_update(server->pointer_gestures, server->seat,
                                                  event->time_msec, event->dx, event->dy,
                                                  event->scale, event->rotation);
}

static void handle_pinch_end(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, pinch_end);
    struct wlr_pointer_pinch_end_event *event = data;
    if (input_of(server)->gesture_taken) {
        gesture_end(server, 0, event->cancelled);
        return;
    }
    input_of(server)->client_gesture = 0;
    wlr_pointer_gestures_v1_send_pinch_end(server->pointer_gestures, server->seat,
                                           event->time_msec, event->cancelled);
}

static void handle_hold_begin(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, hold_begin);
    input_activity(server);
    struct wlr_pointer_hold_begin_event *event = data;
    if (gesture_begin(server, GESTURE_HOLD, event->fingers)) return;
    input_of(server)->client_gesture = 1 + GESTURE_HOLD;
    wlr_pointer_gestures_v1_send_hold_begin(server->pointer_gestures, server->seat,
                                            event->time_msec, event->fingers);
}

static void handle_hold_end(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, hold_end);
    struct wlr_pointer_hold_end_event *event = data;
    if (input_of(server)->gesture_taken) {
        gesture_end(server, 0, event->cancelled);
        return;
    }
    input_of(server)->client_gesture = 0;
    wlr_pointer_gestures_v1_send_hold_end(server->pointer_gestures, server->seat,
                                          event->time_msec, event->cancelled);
}

/* Client requests. */

static struct touch_slot *find_window_touch_slot(struct input *in, struct window *window) {
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active && in->touch_slots[i].is_client &&
            !in->touch_slots[i].consumed && in->touch_slots[i].hit.window == window)
            return &in->touch_slots[i];
    }
    return NULL;
}

void input_client_move_request(struct server *server, struct window *window, struct node *node,
                               bool move, uint32_t edges) {
    struct input *in = input_of(server);
    /* Only while a pointer button or touch pressed on the window is held: a request racing
     * release, or one from a client no one pressed, would glue the window to the pointer. */
    if (!node || in->manipulation || in->capture) return;
    bool pointer_pressed = input_window_pressed(server, window);
    struct touch_slot *tslot = pointer_pressed ? NULL : find_window_touch_slot(in, window);
    if (!pointer_pressed && (!tslot || in->touch_pinch.active || any_slot_dragging(in))) return;
    if (tslot) wlr_cursor_warp(server->cursor, NULL, tslot->last_x, tslot->last_y);
    enum event_name event = move ? EVENT_MOVEREQUEST : EVENT_RESIZEREQUEST;
    enum button_kind kind;
    struct manipulation *manipulation = NULL;
    /* Client-side title bars and edges move and resize natively. */
    if (move && node_bool(node, PROP_MOVABLE)) {
        manipulation = manipulation_begin_move(server, node);
        kind = BUTTON_MANIPULATION;
    } else if (!move &&
               (node_bool(node, PROP_RESIZABLE) || node_bool(node, PROP_RESIZE_REQUEST))) {
        manipulation = manipulation_begin_resize(server, node, window, edges,
                                                 !node_bool(node, PROP_RESIZABLE));
        kind = BUTTON_MANIPULATION;
    } else if (node_handles(node, event) && link_connected(server)) {
        /* Otherwise the request continues as a capture on the window node, so the
         * director reuses its ordinary drag handling. */
        kind = BUTTON_CAPTURE;
        set_ref(&in->capture, node);
    } else {
        return;
    }
    if (kind == BUTTON_MANIPULATION && !manipulation) return;
    if (tslot) {
        struct wlr_touch_point *pt = wlr_seat_touch_get_point(server->seat, tslot->id);
        if (pt && pt->client) wlr_seat_touch_notify_cancel(server->seat, pt->client);
        tslot->is_client = false;
        tslot->dragging = true;
        tslot->drag_feedback = false;
        add_button(in, BTN_LEFT, kind);
    } else {
        for (int i = 0; i < in->button_count; i++) {
            if (in->buttons[i].kind == BUTTON_CLIENT) clear_hit(&in->buttons[i].hit);
            in->buttons[i].kind = kind;
        }
    }
    in->grab_surface = NULL;
    set_hovered(server, NULL);
    if (kind == BUTTON_CAPTURE) {
        struct event message;
        if (event_begin(server, &message, node, event)) {
            if (!move) {
                json_key(&message.writer, "edges");
                json_int(&message.writer, edges);
            }
            pointer_payload(server, &message.writer, capture_hit(server));
            event_end(server, &message);
        }
    }
    input_update_cursor(server);
}

/* Cursors. */

static const char *const *shape_names(int shape) {
    static const char *const names[CURSOR_COUNT][4] = {
        [CURSOR_DEFAULT] = {"default", "left_ptr"},
        [CURSOR_POINTER] = {"pointer", "hand2"},
        [CURSOR_TEXT] = {"text", "xterm"},
        [CURSOR_CROSSHAIR] = {"crosshair", "cross"},
        [CURSOR_MOVE] = {"move", "fleur"},
        [CURSOR_GRAB] = {"grab", "openhand"},
        [CURSOR_GRABBING] = {"grabbing", "closedhand", "fleur"},
        [CURSOR_NOT_ALLOWED] = {"not-allowed", "crossed_circle"},
        [CURSOR_HELP] = {"help", "question_arrow"},
        [CURSOR_WAIT] = {"wait", "watch"},
        [CURSOR_PROGRESS] = {"progress", "left_ptr_watch"},
        [CURSOR_ZOOM_IN] = {"zoom-in"},
        [CURSOR_ZOOM_OUT] = {"zoom-out"},
        [CURSOR_EW_RESIZE] = {"ew-resize", "sb_h_double_arrow"},
        [CURSOR_NS_RESIZE] = {"ns-resize", "sb_v_double_arrow"},
        [CURSOR_NWSE_RESIZE] = {"nwse-resize", "bd_double_arrow"},
        [CURSOR_NESW_RESIZE] = {"nesw-resize", "fd_double_arrow"},
    };
    return names[shape];
}

static int node_cursor(const struct node *node) {
    for (; node; node = node->parent) {
        if (node->props[PROP_CURSOR].given) return node->props[PROP_CURSOR].choice;
    }
    return CURSOR_DEFAULT;
}

/* Resize shape for xdg_toplevel EDGES: top 1, bottom 2, left 4, right 8. */
static int edge_cursor(uint32_t edges) {
    switch (edges) {
    case 5:
    case 10: return CURSOR_NWSE_RESIZE;
    case 6:
    case 9: return CURSOR_NESW_RESIZE;
    case 1:
    case 2: return CURSOR_NS_RESIZE;
    default: return CURSOR_EW_RESIZE;
    }
}

/* An image of nothing, for a cursor that is hidden. */
struct clear_cursor {
    struct wlr_buffer base;
    uint32_t pixels[64 * 64];
};

static void clear_cursor_destroy(struct wlr_buffer *buffer) {
    struct clear_cursor *cursor = wl_container_of(buffer, cursor, base);
    wlr_buffer_finish(buffer);
    free(cursor);
}

static bool clear_cursor_begin_access(struct wlr_buffer *buffer, uint32_t flags, void **data,
                                      uint32_t *format, size_t *stride) {
    struct clear_cursor *cursor = wl_container_of(buffer, cursor, base);
    if (flags & WLR_BUFFER_DATA_PTR_ACCESS_WRITE) return false;
    *data = cursor->pixels;
    *format = DRM_FORMAT_ARGB8888;
    *stride = sizeof cursor->pixels[0] * 64;
    return true;
}

static void clear_cursor_end_access(struct wlr_buffer *buffer) {}

static const struct wlr_buffer_impl clear_cursor_impl = {
    .destroy = clear_cursor_destroy,
    .begin_data_ptr_access = clear_cursor_begin_access,
    .end_data_ptr_access = clear_cursor_end_access,
};

/* Hide the cursor. When all outputs use software cursors, unsetting the image marks the cursor
 * hidden without drawing a transparent quad or damaging the frame. On outputs with a hardware
 * cursor plane, show an image of nothing instead: a cursor plane left disabled goes into every
 * atomic commit disabled, and msm reports such a plane busy for a moment after each page flip,
 * failing commits with EBUSY. */
static void hide_cursor(struct server *server) {
    struct input *in = input_of(server);
    bool needs_clear = false;
    struct output *output;
    wl_list_for_each(output, &server->outputs, link) {
        if (output->wlr_output->software_cursor_locks == 0) {
            needs_clear = true;
            break;
        }
    }
    if (!needs_clear) {
        wlr_cursor_unset_image(server->cursor);
        return;
    }
    if (!in->clear_cursor) {
        struct clear_cursor *cursor = xcalloc(1, sizeof *cursor);
        wlr_buffer_init(&cursor->base, &clear_cursor_impl, 64, 64);
        in->clear_cursor = &cursor->base;
    }
    wlr_cursor_set_buffer(server->cursor, in->clear_cursor, 0, 0, 1);
}

static void show_shape(struct server *server, int shape) {
    struct input *in = input_of(server);
    remote_cursor(server, shape == CURSOR_NONE ? "none" : shape_names(shape)[0]);
    if (shape == CURSOR_NONE) {
        if (!in->shown_hidden) hide_cursor(server);
        in->shown_hidden = true;
        in->shown_name = NULL;
        in->shown_surface = NULL;
        return;
    }
    /* The theme's name for each shape is looked up once. */
    const char *name = in->shape_names[shape];
    if (!name) {
        const char *const *names = shape_names(shape);
        for (int i = 0; i < 4 && names[i] && !name; i++) {
            if (wlr_xcursor_manager_get_xcursor(server->xcursor_manager, names[i], 1))
                name = names[i];
        }
        /* Without even a default the cursor shows nothing, but an image of it. */
        if (!name && !wlr_xcursor_manager_get_xcursor(server->xcursor_manager, "default", 1)) {
            wlr_log(WLR_ERROR, "the cursor theme has no %s cursor, nor a default", names[0]);
            name = "";
        }
        in->shape_names[shape] = name = name ? name : "default";
    }
    if (!*name) {
        if (!in->shown_hidden) hide_cursor(server);
        in->shown_hidden = true;
        in->shown_name = NULL;
        in->shown_surface = NULL;
        return;
    }
    if (in->shown_name == name && !in->shown_hidden && !in->shown_surface) return;
    wlr_cursor_set_xcursor(server->cursor, server->xcursor_manager, name);
    in->shown_name = name;
    in->shown_hidden = false;
    in->shown_surface = NULL;
}

/* The cursor shape may have changed: after presses, captures and manipulations, and as
 * the pointer moves. */
static void input_update_cursor(struct server *server) {
    struct input *in = input_of(server);
    struct hit *client = client_grab(in);
    if (!client && in->has_hovered) client = &in->hovered;
    if (in->key_hidden && !in->button_count && !in->manipulation && !in->capture &&
        !drag_active(server)) {
        show_shape(server, CURSOR_NONE);
    } else if (in->manipulation) {
        show_shape(server, in->manipulation->kind == MANIPULATION_RESIZE
                               ? edge_cursor(in->manipulation->edges)
                               : CURSOR_GRABBING);
    } else if (in->capture) {
        show_shape(server, node_cursor(in->capture));
    } else if (in->border_edges && !client_grab(in)) {
        show_shape(server, edge_cursor(in->border_edges));
    } else if (client && client->window && in->client_cursor_set &&
               !server->seat_state.locked) {
        /* Over a client the pointer shows the cursor that client set. */
        /* Remote viewers draw named shapes themselves; a client's own image shows as the default. */
        remote_cursor(server, in->client_cursor_shape ? in->client_cursor_shape
                              : in->client_cursor  ? "default"
                                                   : "none");
        if (in->client_cursor_shape &&
            !wlr_xcursor_manager_get_xcursor(server->xcursor_manager, in->client_cursor_shape, 1)) {
            /* A shape the theme lacks shows as wlroots would show it, in the default's place. */
            show_shape(server, CURSOR_DEFAULT);
        } else if (in->client_cursor_shape) {
            if (in->shown_name != in->client_cursor_shape || in->shown_surface || in->shown_hidden)
                wlr_cursor_set_xcursor(server->cursor, server->xcursor_manager,
                                       in->client_cursor_shape);
            in->shown_name = in->client_cursor_shape;
            in->shown_surface = NULL;
            in->shown_hidden = false;
        } else if (in->client_cursor && wlr_surface_has_buffer(in->client_cursor)) {
            /* A cursor surface without a buffer would switch the cursor plane off: it shows
             * as hidden until the client commits one. */
            if (in->shown_surface != in->client_cursor)
                wlr_cursor_set_surface(server->cursor, in->client_cursor, in->hotspot_x,
                                       in->hotspot_y);
            in->shown_surface = in->client_cursor;
            in->shown_name = NULL;
            in->shown_hidden = false;
        } else {
            in->cursor_unbuffered = in->client_cursor != NULL;
            show_shape(server, CURSOR_NONE);
        }
    } else if (client) {
        show_shape(server, node_cursor(client->node));
    } else {
        show_shape(server, node_cursor(in->entered));
    }
}

static void handle_request_cursor(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, request_cursor);
    struct input *in = input_of(server);
    struct wlr_seat_pointer_request_set_cursor_event *event = data;
    if (event->seat_client != server->seat->pointer_state.focused_client) return;
    in->client_cursor_set = true;
    in->client_cursor = event->surface;
    in->client_cursor_shape = NULL;
    in->hotspot_x = event->hotspot_x;
    in->hotspot_y = event->hotspot_y;
    in->shown_surface = NULL;
    input_update_cursor(server);
}

static void handle_cursor_shape(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, cursor_shape_request);
    struct input *in = input_of(server);
    struct wlr_cursor_shape_manager_v1_request_set_shape_event *event = data;
    if (event->seat_client != server->seat->pointer_state.focused_client) return;
    in->client_cursor_set = true;
    in->client_cursor = NULL;
    in->client_cursor_shape = wlr_cursor_shape_v1_name(event->shape);
    input_update_cursor(server);
}

void input_surface_committed(struct server *server, struct wlr_surface *surface) {
    struct input *in = input_of(server);
    if (in->drag && in->drag->icon && in->drag->icon->surface == surface) drag_frames(server);
    /* A cursor surface that lost or gained its buffer: hidden or shown again. */
    if (surface != in->client_cursor) return;
    bool buffered = wlr_surface_has_buffer(surface);
    if ((in->shown_surface == surface && !buffered) || (in->cursor_unbuffered && buffered)) {
        in->cursor_unbuffered = false;
        input_update_cursor(server);
    }
}

void input_surface_destroyed(struct server *server, struct wlr_surface *surface) {
    struct input *in = input_of(server);
    if (in->grab_surface == surface) in->grab_surface = NULL;
    if (in->client_cursor == surface) in->client_cursor = NULL;
    if (in->shown_surface == surface) {
        /* wlroots unsets the cursor's image with its surface, leaving no image on the plane:
         * something else is shown first. */
        in->shown_surface = NULL;
        input_update_cursor(server);
    }
    displays_forget_surface(server, surface);
}

/* Drag and drop. */

static void handle_drag_destroy(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, drag_destroy);
    wl_list_remove(&in->drag_destroy.link);
    in->drag = NULL;
    request_frames(in->server);
}

static void handle_request_start_drag(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, request_start_drag);
    struct wlr_seat_request_start_drag_event *event = data;
    struct wlr_touch_point *point = NULL;
    if (wlr_seat_validate_pointer_grab_serial(server->seat, event->origin, event->serial))
        wlr_seat_start_pointer_drag(server->seat, event->drag, event->serial);
    else if (wlr_seat_validate_touch_grab_serial(server->seat, event->origin, event->serial,
                                                 &point))
        wlr_seat_start_touch_drag(server->seat, event->drag, event->serial, point);
    else wlr_data_source_destroy(event->drag->source);
}

static void handle_start_drag(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, start_drag);
    struct input *in = input_of(server);
    struct wlr_drag *drag = data;
    in->drag = drag;
    in->drag_destroy.notify = handle_drag_destroy;
    wl_signal_add(&drag->events.destroy, &in->drag_destroy);
}

bool input_drag_icon(struct server *server, struct output *output, struct wlr_surface **icon,
                     double *x, double *y) {
    struct input *in = input_of(server);
    if (server->seat_state.locked || !in->drag || !in->drag->icon ||
        !in->drag->icon->surface->mapped)
        return false;
    double px, py;
    if (input_pointer_output(server, &px, &py) != output) return false;
    *icon = in->drag->icon->surface;
    *x = px;
    *y = py;
    return true;
}

/* Pointer constraints: a locked pointer stays where it is while its client reads
 * motion, a confined one stays in a region. Only the constraint of the surface with
 * pointer focus is active. */

static void handle_constraint_destroy(struct wl_listener *listener, void *data) {
    struct input *in = wl_container_of(listener, in, constraint_destroy);
    wl_list_remove(&in->constraint_destroy.link);
    in->constraint = NULL;
}

static void sync_constraint(struct server *server) {
    struct input *in = input_of(server);
    struct wlr_surface *focused = server->seat->pointer_state.focused_surface;
    struct wlr_pointer_constraint_v1 *wanted =
        focused ? wlr_pointer_constraints_v1_constraint_for_surface(server->pointer_constraints,
                                                                    focused, server->seat)
                : NULL;
    if (wanted == in->constraint) return;
    if (in->constraint) {
        wl_list_remove(&in->constraint_destroy.link);
        wlr_pointer_constraint_v1_send_deactivated(in->constraint);
    }
    in->constraint = wanted;
    if (!wanted) return;
    in->constraint_destroy.notify = handle_constraint_destroy;
    wl_signal_add(&wanted->events.destroy, &in->constraint_destroy);
    wlr_pointer_constraint_v1_send_activated(wanted);
}

static void handle_new_constraint(struct wl_listener *listener, void *data) {
    struct server *server = wl_container_of(listener, server, new_constraint);
    sync_constraint(server);
}

void input_init(struct server *server) {
    struct input *in = xcalloc(1, sizeof *in);
    in->server = server;
    vec_init(&in->shortcuts, sizeof(struct shortcut));
    vec_init(&in->pressed, sizeof(struct pressed_key));
    wl_list_init(&in->touch_devices);
    wl_list_init(&in->pointer_devices);
    in->settings = DEFAULT_SETTINGS;
    in->last_input = now_seconds();
    in->idle_timer = wl_event_loop_add_timer(server->loop, idle_fired, server);
    in->touch_emu.hold_timer = wl_event_loop_add_timer(server->loop, touch_hold_fired, server);
    in->touch_emu.fling_timer = wl_event_loop_add_timer(server->loop, touch_fling_tick, server);
    server->input = in;

    server->seat = wlr_seat_create(server->wl_display, "seat0");
    server->cursor = wlr_cursor_create();
    wlr_cursor_attach_output_layout(server->cursor, server->output_layout);
    const char *theme = getenv("XCURSOR_THEME");
    const char *size_text = getenv("XCURSOR_SIZE");
    int size = size_text ? atoi(size_text) : 24;
    server->xcursor_manager =
        wlr_xcursor_manager_create(theme, size >= 8 && size <= 256 ? size : 24);
    wlr_xcursor_manager_load(server->xcursor_manager, 1);
    /* Until the pointer first moves the cursor shows nothing, never no image. */
    hide_cursor(server);
    in->shown_hidden = true;

    struct wlr_cursor_shape_manager_v1 *shapes =
        wlr_cursor_shape_manager_v1_create(server->wl_display, 1);
    server->cursor_shape_request.notify = handle_cursor_shape;
    wl_signal_add(&shapes->events.request_set_shape, &server->cursor_shape_request);

    server->new_input.notify = handle_new_input;
    wl_signal_add(&server->backend->events.new_input, &server->new_input);
    server->cursor_motion.notify = handle_motion;
    wl_signal_add(&server->cursor->events.motion, &server->cursor_motion);
    server->cursor_motion_absolute.notify = handle_motion_absolute;
    wl_signal_add(&server->cursor->events.motion_absolute, &server->cursor_motion_absolute);
    server->cursor_button.notify = handle_button;
    wl_signal_add(&server->cursor->events.button, &server->cursor_button);
    server->cursor_axis.notify = handle_axis;
    wl_signal_add(&server->cursor->events.axis, &server->cursor_axis);
    server->cursor_frame.notify = handle_frame;
    wl_signal_add(&server->cursor->events.frame, &server->cursor_frame);
    server->cursor_touch_down.notify = handle_touch_down;
    wl_signal_add(&server->cursor->events.touch_down, &server->cursor_touch_down);
    server->cursor_touch_up.notify = handle_touch_up;
    wl_signal_add(&server->cursor->events.touch_up, &server->cursor_touch_up);
    server->cursor_touch_motion.notify = handle_touch_motion;
    wl_signal_add(&server->cursor->events.touch_motion, &server->cursor_touch_motion);
    server->cursor_touch_cancel.notify = handle_touch_cancel;
    wl_signal_add(&server->cursor->events.touch_cancel, &server->cursor_touch_cancel);
    server->cursor_touch_frame.notify = handle_touch_frame;
    wl_signal_add(&server->cursor->events.touch_frame, &server->cursor_touch_frame);
    server->swipe_begin.notify = handle_swipe_begin;
    wl_signal_add(&server->cursor->events.swipe_begin, &server->swipe_begin);
    server->swipe_update.notify = handle_swipe_update;
    wl_signal_add(&server->cursor->events.swipe_update, &server->swipe_update);
    server->swipe_end.notify = handle_swipe_end;
    wl_signal_add(&server->cursor->events.swipe_end, &server->swipe_end);
    server->pinch_begin.notify = handle_pinch_begin;
    wl_signal_add(&server->cursor->events.pinch_begin, &server->pinch_begin);
    server->pinch_update.notify = handle_pinch_update;
    wl_signal_add(&server->cursor->events.pinch_update, &server->pinch_update);
    server->pinch_end.notify = handle_pinch_end;
    wl_signal_add(&server->cursor->events.pinch_end, &server->pinch_end);
    server->hold_begin.notify = handle_hold_begin;
    wl_signal_add(&server->cursor->events.hold_begin, &server->hold_begin);
    server->hold_end.notify = handle_hold_end;
    wl_signal_add(&server->cursor->events.hold_end, &server->hold_end);
    server->request_cursor.notify = handle_request_cursor;
    wl_signal_add(&server->seat->events.request_set_cursor, &server->request_cursor);
    server->request_start_drag.notify = handle_request_start_drag;
    wl_signal_add(&server->seat->events.request_start_drag, &server->request_start_drag);
    server->start_drag.notify = handle_start_drag;
    wl_signal_add(&server->seat->events.start_drag, &server->start_drag);
    server->new_constraint.notify = handle_new_constraint;
    wl_signal_add(&server->pointer_constraints->events.new_constraint, &server->new_constraint);
    in->new_inhibitor.notify = handle_new_inhibitor;
    wl_signal_add(&server->idle_inhibit->events.new_inhibitor, &in->new_inhibitor);
    in->lock_pointer.interface = &LOCK_POINTER;
    in->lock_keyboard.interface = &LOCK_KEYBOARD;
    in->lock_touch.interface = &LOCK_TOUCH;
    in->pointer_grab_begin.notify = handle_pointer_grab_begin;
    wl_signal_add(&server->seat->events.pointer_grab_begin, &in->pointer_grab_begin);
    in->keyboard_grab_begin.notify = handle_keyboard_grab_begin;
    wl_signal_add(&server->seat->events.keyboard_grab_begin, &in->keyboard_grab_begin);
    in->touch_grab_begin.notify = handle_touch_grab_begin;
    wl_signal_add(&server->seat->events.touch_grab_begin, &in->touch_grab_begin);
    update_capabilities(server);
}

void input_detach_backend(struct server *server) {
    if (!input_of(server)) return;
    wl_list_remove(&server->new_input.link);
    wl_list_init(&server->new_input.link);
}

void input_finish(struct server *server) {
    struct input *in = input_of(server);
    if (!in) return;
    struct wl_listener *listeners[] = {
        &server->new_input,
        &server->cursor_motion,
        &server->cursor_motion_absolute,
        &server->cursor_button,
        &server->cursor_axis,
        &server->cursor_frame,
        &server->cursor_touch_down,
        &server->cursor_touch_up,
        &server->cursor_touch_motion,
        &server->cursor_touch_cancel,
        &server->cursor_touch_frame,
        &server->swipe_begin,
        &server->swipe_update,
        &server->swipe_end,
        &server->pinch_begin,
        &server->pinch_update,
        &server->pinch_end,
        &server->hold_begin,
        &server->hold_end,
        &server->request_cursor,
        &server->request_start_drag,
        &server->start_drag,
        &server->new_constraint,
        &server->cursor_shape_request,
    };
    for (size_t i = 0; i < ARRAY_LENGTH(listeners); i++) wl_list_remove(&listeners[i]->link);
    if (in->virtual_devices) {
        wl_list_remove(&in->virtual_keyboard.link);
        wl_list_remove(&in->virtual_pointer.link);
    }
    if (in->drag) wl_list_remove(&in->drag_destroy.link);
    if (in->constraint) wl_list_remove(&in->constraint_destroy.link);
    wl_list_remove(&in->new_inhibitor.link);
    wl_list_remove(&in->pointer_grab_begin.link);
    wl_list_remove(&in->keyboard_grab_begin.link);
    wl_list_remove(&in->touch_grab_begin.link);
    if (in->relock) wl_event_source_remove(in->relock);
    if (in->idle_timer) wl_event_source_remove(in->idle_timer);
    struct pointer_device *pd, *tmp_pd;
    wl_list_for_each_safe(pd, tmp_pd, &in->pointer_devices, link) {
        wl_list_remove(&pd->destroy.link);
        wl_list_remove(&pd->link);
        free(pd);
    }
    wlr_buffer_drop(in->clear_cursor);
    if (in->has_hovered) clear_hit(&in->hovered);
    for (int i = 0; i < in->button_count; i++) {
        if (in->buttons[i].kind == BUTTON_CLIENT) clear_hit(&in->buttons[i].hit);
    }
    set_ref(&in->entered, NULL);
    set_ref(&in->capture, NULL);
    set_ref(&in->primary, NULL);
    set_ref(&in->over_press, NULL);
    set_ref(&in->progress_binding, NULL);
    set_ref(&in->gesture, NULL);
    stop_repeat(in);
    if (in->repeat_timer) wl_event_source_remove(in->repeat_timer);
    if (in->wake_timer) wl_event_source_remove(in->wake_timer);
    stop_touch_fling(in);
    if (in->touch_emu.hold_timer) wl_event_source_remove(in->touch_emu.hold_timer);
    if (in->touch_emu.fling_timer) wl_event_source_remove(in->touch_emu.fling_timer);
    for (int i = 0; i < TOUCH_SLOT_COUNT; i++) {
        if (in->touch_slots[i].active) clear_touch_slot(&in->touch_slots[i]);
    }
    struct touch_device *td, *tmp_td;
    wl_list_for_each_safe(td, tmp_td, &in->touch_devices, link) {
        wl_list_remove(&td->destroy.link);
        wl_list_remove(&td->link);
        free(td);
    }
    if (in->manipulation) manipulation_free(in->manipulation);
    if (in->gesture_manipulation) manipulation_free(in->gesture_manipulation);
    VEC_FOR(&in->shortcuts, struct shortcut, shortcut) node_unref(shortcut->node);
    vec_finish(&in->shortcuts);
    VEC_FOR(&in->pressed, struct pressed_key, key)
        if (key->shortcut) node_unref(key->shortcut);
    vec_finish(&in->pressed);
    free(in);
    server->input = NULL;
}

/* Manipulations live with the input state. */
void input_forget_output(struct server *server, struct output *output) {
    struct input *in = input_of(server);
    if (in->drag_output == output) in->drag_output = NULL;
    if (in->pointer_shader_output == output) in->pointer_shader_output = NULL;
    /* A move or resize ends where it got to; a pan simply stops. */
    if (in->manipulation && in->manipulation->output == output)
        manipulation_lost(server, in->manipulation->kind == MANIPULATION_PAN);
    if (in->gesture_manipulation && in->gesture_manipulation->output == output) {
        manipulation_free(in->gesture_manipulation);
        in->gesture_manipulation = NULL;
    }
}

struct manipulation **input_manipulation_slot(struct server *server, bool gesture) {
    struct input *in = input_of(server);
    return gesture ? &in->gesture_manipulation : &in->manipulation;
}
