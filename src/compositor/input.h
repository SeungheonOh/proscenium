/*
 * Seat input routing, resolved synchronously against the last presented hit
 * list, so clients never wait for the director. Windows and pages receive their
 * input directly; compositor-drawn nodes and bindings turn it into director
 * events. A node or binding receiving a press captures the pointer until every
 * button is released, as DOM pointer capture does.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "compositor/server.h"

struct wlr_surface;

void input_init(struct server *server);
/* Stop hearing of new devices, before the backend goes. */
void input_detach_backend(struct server *server);
void input_finish(struct server *server);
/* Offer virtual pointers and keyboards, as test drivers use: to every client, or with
 * DRIVE_ONLY to the proscenium-drive beside this binary alone. */
void input_enable_virtual_devices(struct server *server, bool drive_only);
/* Attach DEVICE, a keyboard or a pointer, as the backend's own devices are. */
struct wlr_input_device;
void input_add_device(struct server *server, struct wlr_input_device *device);

/* The output under the pointer and the pointer's output-logical coordinates. */
struct output *input_pointer_output(struct server *server, double *x, double *y);
void input_clamp_pointer(struct server *server);
void input_center_pointer(struct server *server, struct output *output);
/* Move the pointer to output-logical (X, Y) on OUTPUT. What it is over now is entered,
 * hovered and left as after motion, but hears no pointermove of it: a warp is not the user
 * moving the mouse. A capture or a manipulation under way follows it as motion. */
void input_warp_pointer(struct server *server, struct output *output, double x, double y);
/* Warp the pointer to the middle of where WINDOW is headed, unless it is in its box already. */
void input_warp_to_window(struct server *server, struct window *window);
/* Input settings from a `set-input` MESSAGE; fields it leaves out stay as they are. */
bool input_configure(struct server *server, const struct json_value *message,
                     struct protocol_error *error);
/* The thresholds of seconds without input the director hears `idle` of, replacing those before. */
bool input_watch_idle(struct server *server, const struct json_value *seconds,
                      struct protocol_error *error);
/* Idle inhibitors or the windows showing them changed; LEAVING is one going away. */
struct wlr_idle_inhibitor_v1;
void input_check_idle_inhibitors(struct server *server, struct wlr_idle_inhibitor_v1 *leaving);
/* The director inhibits idling, or lets go, as a window's inhibitor does: idle counts from
 * when the last inhibitor lets go. A director that goes away lets go. */
void input_inhibit_idle(struct server *server, bool inhibit);
/* The welcome's idle fields. */
void input_describe_idle(struct server *server, struct json_writer *writer);

/* A pointer event an agent sends a window, for input_inject. */
struct injected {
    enum { INJECT_MOTION, INJECT_BUTTON, INJECT_WHEEL } kind;
    /* Motion: where, in the window's own logical pixels from its top left. */
    double x, y;
    /* Button: its evdev code, and whether it goes down or up. */
    uint32_t button;
    bool pressed;
    /* Wheel: notches, down positive. */
    double notches;
};
/* Pointer EVENTS an agent sends straight to WINDOW, shown or not and wherever the real
 * pointer is: the seat's pointer enters the window's surface under each point for them
 * and goes back to what the real pointer is over after. A press focuses the window.
 * Either way the window keeps drawing a while, as a shared one does, so what the agent
 * did, or typed, reaches its pixels where no output shows it. Refused while the real
 * pointer holds a button, a grab or a drag. */
bool input_inject(struct server *server, struct window *window, const struct injected *events,
                  int count, struct protocol_error *error);
/* After the scene moves under a still pointer, update enter and leave.
 * A projected client also receives motion when the mapped pixel changes. */
void input_repick(struct server *server, struct output *output);
/* Replace the shortcut table from the scene's shortcut nodes. */
void input_install_shortcuts(struct server *server);
/* Reconcile newly committed interaction targets with the current seat. */
void input_refresh_feedback(struct server *server);
/* Drop captures and gestures owned by a director that went away. */
void input_release_director(struct server *server);
/* While GRAB, keys no shortcut takes go to the director instead of clients and pages. */
void input_grab_keyboard(struct server *server, bool grab);
/* Lock or unlock the session: locked, no client hears input from any device or holds the
 * keyboard or pointer, bindings and all but `whileLocked` shortcuts stand down, and keys
 * neither take go nowhere. Ctrl+Alt+Fn still switches terminals. */
void input_set_locked(struct server *server, bool locked);
/* Press and release KEY, a keysym name, with exactly MODIFIERS (enum modifier bits) held,
 * for WINDOW or else the focused window, wherever the keyboard is; then what is really held
 * goes back to whoever has the keyboard. Refused while locked. */
bool input_send_keys(struct server *server, struct window *window, const char *key,
                     uint32_t modifiers, struct protocol_error *error);
/* Forward UTF-8 text (e.g. mobile keyboard/IME) directly to a keyboard-grabbed director. */
void input_inject_text(struct server *server, const char *utf8, size_t length);
void input_forget_window(struct server *server, struct window *window);
void input_forget_page(struct server *server, struct web_page *page);
void input_node_dead(struct server *server, struct node *node);
/* A client asked to move or resize WINDOW, presented by NODE. */
void input_client_move_request(struct server *server, struct window *window, struct node *node,
                               bool move, uint32_t edges);
/* A surface that is no window's committed: a cursor or a drag icon may have changed. */
void input_surface_committed(struct server *server, struct wlr_surface *surface);
void input_surface_destroyed(struct server *server, struct wlr_surface *surface);
/* The drag icon to draw on OUTPUT and where, in output-logical pixels. */
bool input_drag_icon(struct server *server, struct output *output, struct wlr_surface **icon,
                     double *x, double *y);
/* Where the pointer's or the gesture's manipulation is kept. */
struct manipulation **input_manipulation_slot(struct server *server, bool gesture);

/* Node targets. */
/* NODE or its nearest ancestor that direct manipulation may move. */
struct node *move_target(const struct node *node);
/* Whether NODE takes the pointer instead of passing it through. */
bool node_input_target(const struct node *node);

/* manip.c: native manipulations driven by the pointer or a gesture. */
enum manipulation_kind {
    MANIPULATION_PAN,
    MANIPULATION_ZOOM,
    MANIPULATION_MOVE,
    MANIPULATION_RESIZE,
};

struct manipulation {
    enum manipulation_kind kind;
    struct output *output;
    struct node *node;     /* referenced */
    struct window *window; /* referenced */
    /* xdg_toplevel resize edges: top 1, bottom 2, left 4, right 8. */
    uint32_t edges;
    /* A resize the director lays out itself: the node stays as declared, and the box the
     * pointer asks for goes to the director. */
    bool request;
    double box[4];
    double origin_x, origin_y, origin_width, origin_height;
    /* The UI surface that took this grab, for projected moves and resizes. */
    struct pick_view *projection;
    uint32_t pick_surface;
    /* The pointer at the start, in the node's parent space; on its own plane for resizes. */
    double anchor_x, anchor_y;
    /* For resizes: the node's local matrix then, and output points onto its plane then. */
    struct mat4 frame;
    struct mat3 to_local;
    /* Previous screen point for pans, or pinch scale for zooms. */
    double last_x, last_y;
    /* Recent (time, x, y) screen samples, newest last. */
    double samples[32][3];
    int sample_count;
    /* The binding or node whose press started it, told about the release. */
    struct node *source; /* referenced */
};

struct manipulation *manipulation_begin_pan(struct server *server, struct output *output);
struct manipulation *manipulation_begin_move(struct server *server, struct node *node);
/* With REQUEST, the resize is only asked of the director: see struct manipulation. */
struct manipulation *manipulation_begin_resize(struct server *server, struct node *node,
                                               struct window *window, uint32_t edges,
                                               bool request);
void manipulation_update(struct server *server);
void manipulation_end(struct server *server);
void manipulation_free(struct manipulation *manipulation);
/* Whether NODE is inside a UI surface. Sets HIT to its current projection
 * on OUTPUT, or NULL while the surface is hidden or no longer pickable. */
bool input_surface_hit(struct output *output, const struct node *node, const struct hit **hit);
/* OUTPUT is going away: manipulations on it end, their buttons captured by whoever
 * started them. */
void input_forget_output(struct server *server, struct output *output);
/* Where NODE is headed on OUTPUT, not where it shows: its local plane to OUTPUT's logical
 * pixels and its size. False when it shows on another output alone. */
bool node_heading_frame(struct server *server, struct output *output, const struct node *node,
                        struct mat3 *to_output, double *width, double *height);
/* Resize from the corner nearest a node-local point, as Hyprland and sway do. */
uint32_t resize_edges(double local_x, double local_y, double width, double height);
void wheel_zoom(struct server *server, double delta, bool wheel);
void wheel_pan(struct server *server, bool horizontal, double delta);
void gesture_manipulation_begin(struct server *server, int action);
void gesture_manipulation_update(struct server *server, double dx, double dy, double scale);
void gesture_manipulation_end(struct server *server, bool cancelled);
