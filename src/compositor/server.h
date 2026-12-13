/*
 * The compositor's shared state. One `struct server` lives for the whole run;
 * every module reaches the others through it.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>
#include <pixman.h>
#include <wayland-server-core.h>
#include <wlr/util/box.h>

#include "core/geometry.h"
#include "ui/scene.h"
#include "core/util.h"

struct wlr_surface;
struct wlr_output;
struct wlr_buffer;
struct wlr_texture;
struct wlr_xdg_toplevel;
struct wlr_xdg_toplevel_decoration_v1;
struct wlr_xwayland_surface;
struct renderer;
struct link;
struct media;
struct web;
struct web_page;
struct display;
struct camera;
struct input;
struct shares;
struct captures;
struct client_textures;
struct remote;
struct clipboard;
struct json_writer;

/* A client surface to draw, as one of a window's surfaces in content coordinates. */
struct surface_draw {
    struct wlr_surface *surface;
    /* Locked while held by a snapshot, so its texture survives the client. */
    struct wlr_buffer *buffer;
    struct wlr_texture *texture;
    /* Position in the window's content coordinates, and size in logical pixels. */
    int x, y, width, height;
    /* The buffer's source box (viewporter crop) and transform. */
    struct wlr_fbox source;
    int transform;
    bool opaque_whole;
    /* A single opaque rectangle the client declared, in surface coordinates. */
    bool opaque_box_valid;
    struct wlr_box opaque_box;
    /* A popup's, or a surface of one: drawn past the window's box. */
    bool popup;
};

enum window_type {
    WINDOW_XDG,
    WINDOW_XWAYLAND,
};

/* States a window's client is told of. */
enum window_state {
    WINDOW_FULLSCREEN,
    WINDOW_MAXIMIZED,
    WINDOW_ACTIVATED,
    WINDOW_RESIZING,
};

/* A client toplevel the director can place. */
struct window {
    struct server *server;
    struct wl_list link; /* server.windows */
    int references;
    uint64_t id;
    enum window_type type;
    struct wlr_xdg_toplevel *toplevel;
    struct wlr_xdg_toplevel_decoration_v1 *decoration;
    struct wlr_xwayland_surface *xsurface;
    struct wlr_surface *surface;
    bool mapped, alive;
    char *title, *app_id;
    struct window *parent;
    int min_width, min_height, max_width, max_height;

    /* Live director nodes presenting it, by id; the first configures it. */
    struct vec nodes; /* struct node * (referenced) */
    struct node *fallback;
    /* Last size and states sent, so each is sent once. */
    bool configured;
    int configured_width, configured_height;
    bool sent_fullscreen, sent_maximized, sent_activated;
    uint32_t sent_tiled;
    bool states_known;
    /* Outputs whose last frame showed it (bit per output index). */
    uint32_t outputs;
    double preferred_scale; /* Last scale sent to its surfaces. */
    uint64_t commit_count;
    /* The metadata last reported to the director. */
    struct strbuf report;
    /* What display items take from the surfaces besides their pixels. */
    uint64_t geometry;
    /* The last frame, kept while an exit animation may show it after the client
     * unmapped: retained buffers and the bounds they had. */
    struct vec snapshot; /* struct surface_draw */
    struct wlr_box snapshot_bounds;
    uint64_t snapshot_commit;
    /* Withdrawn with its last frame held, that frame still shows on the nodes
     * presenting the window, for a moment at most: the director removes them as
     * soon as it hears, and their exit animation goes on from the same frame. */
    bool bridging;
    struct wl_event_source *bridge_end;
    /* The frame from before a resize, fading out under the new one while the box
     * presenting the window still moves to its new size: retained buffers, the bounds
     * they had, and the box's size when the new frame came. */
    struct vec fade; /* struct surface_draw */
    struct wlr_box fade_bounds;
    double fade_from_width, fade_from_height;
    struct wl_event_source *fade_release;
    /* A crossfade the director asked for runs on the clock instead: when it began and
     * how long it takes, in seconds (0 for none), and the timer that keeps frames coming. */
    double fade_start, fade_duration;
    struct wl_event_source *fade_tick;
    /* A commit of its surface whose buffer wlroots would upload whole, held back until a
     * frame has just started drawing (wlr_surface_lock_pending's sequence; 0 for none), in
     * server.held_commits while it waits, since HELD_AT (now_seconds). */
    uint32_t held_commit;
    struct wl_list held_link;
    double held_at;
    /* A whole upload under way: when its commit began to apply (now_nanoseconds; 0 for none)
     * and its pixels, for server.copy_cost. */
    int64_t copy_from;
    int64_t copy_pixels;

    /* xdg toplevels'; X11 windows listen through their xsurface. */
    struct wl_listener map, unmap, commit, destroy, request_move, request_resize, request_maximize,
        request_fullscreen, request_minimize, set_title, set_app_id, set_parent;
};

/* What lies under a pointer: a node, and the client or page it shows if any. */
struct hit {
    struct node *node;
    struct window *window; /* referenced */
    struct web_page *page;
    /* Output-logical point to node-local point, and to its parent's space. */
    struct mat3 inverse, parent_inverse;
    bool has_parent_inverse;
    /* Unsized hits accept the whole plane, as a background's does. */
    double width, height, radius;
    bool sized;
    /* Node-local to client content coordinates, and the content's bounds. */
    struct mat3 content;
    struct wlr_box content_bounds;
    /* Output-logical rectangle outside which clipping ancestors hide the node. */
    bool clipped;
    struct box clip;
    /* Borrowed from the display list while picking. */
    const struct box_clip *masks;
    /* A projected hit's transforms and clip start in its UI surface's pixels.
     * The viewport itself uses surface 0. Grabs retain the view. */
    struct pick_view *projection;
    uint32_t pick_surface;
};

/* A frame of an output built and not yet committed, drawing into BUFFER; FINISHED once the
 * renderer is done with it. TRIED: when its first commit was tried (now_nanoseconds), 0
 * before; a failed commit may be tried again. */
struct output_frame {
    struct display_frame *frame;
    struct wlr_buffer *buffer;
    int64_t started, tried;
    bool finished;
    /* The moment of motion it shows. */
    double time;
    /* When it was drawn (now_nanoseconds), for the trace. */
    int64_t drawn;
    /* Started late (PROSCENIUM_LATE_START): the commit after which it misses the vblank it
     * was started for (now_nanoseconds), 0 when not known. */
    int64_t deadline;
    bool late;
    /* Started late: how long before its vblank it started, as frame_lead had it. */
    int64_t lead;
};

struct output {
    struct server *server;
    struct wl_list link; /* server.outputs */
    struct wlr_output *wlr_output;
    int index;
    /* Outputs' logical layout coordinates (auto-row by default, or custom 2D placement). */
    double offset_x, offset_y;
    double width, height; /* logical */
    bool custom_position;
    bool manually_disabled;
    struct camera *camera;
    struct display *display;
    /* Reserved by the director's reserve nodes, in logical pixels. */
    double reserve_top, reserve_right, reserve_bottom, reserve_left;
    /* A frame is wanted; one is being built; another was asked for meanwhile; a failed
     * frame waits for the pace timer to try again. */
    bool frame_requested, building, next_frame, retrying;
    /* A frame was asked for and is not yet rendered: picking keeps to the hits of the
     * frame on screen until it is. */
    bool awaiting_frame;
    /* Frame pacing: the last vblank, the refresh, and what frames cost. */
    int64_t vblank, refresh, target_vblank;
    /* The moment the newest frame built shows motion at (seconds, as now_seconds()). */
    double sampled_at;
    int64_t frame_cost, gpu_cost;
    /* Nanoseconds from a frame's start until it is drawn, with a render thread: the peak,
     * decaying, as frame_cost. */
    int64_t draw_cost;
    int streak;
    /* PROSCENIUM_LATE_START: until when frames start pipelined, as without it, to make room
     * for a long job (outputs_room_for_long_job) or new nodes, or after missing vblanks
     * (late_paused_until, for late_pause); the last misses, as a ring; whether the newest
     * frame started while one before it had yet to show. */
    int64_t pipelined_until, late_paused_until, late_pause, late_misses[3];
    int late_miss_next;
    bool ahead;
    struct wl_event_source *pace_timer, *idle_frame;
    /* An output with no vblank of its own keeps a beat: frames start a refresh apart by the
     * clock. BEAT is when the last one was due; ON_BEAT, that the frame starting is on it. */
    bool timed, on_beat;
    int64_t beat;
    int beat_fd;
    struct wl_event_source *beat_source;
    /* Frames dropped in a row for a failed commit, which back the retries off. */
    int failures;
    /* The first of FRAMES failed to commit RECOMMITS times and is committed again, as it is. */
    int recommits;
    /* A commit waits for the commit timer (a re-commit, or one held back after a flip). */
    bool commit_due;
    int commit_fd;
    struct wl_event_source *commit_source;
    /* When the last flip was, and the last commit took (now_nanoseconds). */
    int64_t flipped, committed;
    struct gpu_timer *gpu_timer;
    bool gpu_timer_checked;
    /* Frames built and not yet committed, oldest first: a finished one waits for the flip
     * before it. With a render thread, one builds while the one before draws. */
    struct output_frame frames[2];
    int frame_count;
    /* Going: frames drawn now are freed, not shown. */
    bool closing;
    /* True on Qualcomm msm DRM outputs (software cursor locks, no FB_DAMAGE_CLIPS). */
    bool is_msm;
    /* Powered off (DPMS): disabled, its mode, place and size kept, so nothing lays out anew.
     * A commit that fails to make it so is tried again by POWER_TIMER, backing off. */
    bool power_off;
    /* Input powers it on again; when false, only the director does. */
    bool wake_on_input;
    int power_failures;
    struct wl_event_source *power_timer;
    /* Where it lay when the director took the lock, whose picture covers it as it was: while
     * the session is locked, it draws clients only if it was there and has not changed. */
    bool lock_covered;
    double lock_place[5];
    struct wl_listener frame, request_state, destroy, present, needs_frame, damage, commit;
};

/* Focus and modifiers of the one seat; pointer routing lives in input.c. */
struct seat_state {
    struct window *focused;
    struct vec history; /* struct window *, most recent first */
    struct web_page *focused_page;
    uint32_t modifiers; /* enum modifier bits */
    /* The director holds the keyboard: keys no shortcut takes go to it, not to clients. */
    bool keyboard_grabbed;
    /* The director hears of every press, scroll and gesture start, which go on as ever. */
    bool input_watched;
    /* The session is locked: no client hears input or holds the keyboard until a director
     * holding the lock unlocks it. It outlasts the director that locked it. */
    bool locked;
    /* The connected director holds the lock, having locked or locked again since it
     * connected. Locked without one, no client's pixels are drawn. */
    bool lock_held;
};

struct server {
    struct wl_display *wl_display;
    struct wl_event_loop *loop;
    const char *socket;
    struct wlr_backend *backend;
    struct wlr_session *session;
    struct wlr_renderer *wlr_renderer;
    struct wlr_allocator *allocator;
    struct wlr_compositor *compositor;
    struct wlr_output_layout *output_layout;
    struct wlr_xdg_shell *xdg_shell;
    struct wlr_xdg_activation_v1 *activation;
    struct wlr_seat *seat;
    struct wlr_cursor *cursor;
    struct wlr_xcursor_manager *xcursor_manager;
    struct wlr_relative_pointer_manager_v1 *relative_pointer;
    struct wlr_pointer_constraints_v1 *pointer_constraints;
    struct wlr_pointer_gestures_v1 *pointer_gestures;
    struct wlr_idle_notifier_v1 *idle_notifier;
    struct wlr_idle_inhibit_manager_v1 *idle_inhibit;
    struct wlr_output_power_manager_v1 *output_power;
    struct wlr_output_manager_v1 *output_manager;
    struct wlr_xwayland *xwayland;

    struct wl_list outputs;   /* struct output */
    struct wl_list windows;   /* struct window */
    /* Windows with a commit held back, oldest first (struct window.held_link); the timer
     * lets them go when no frame comes to. */
    struct wl_list held_commits;
    struct wl_event_source *held_timer;
    /* What a whole upload of a client's buffer costs the loop, in nanoseconds a pixel: the
     * peak of those measured, decaying (window.c). */
    double copy_cost;
    /* Large rasters going up a slice a frame (content.c). */
    struct wl_list slicing;
    struct wl_event_source *slice_timer;
    /* Starts shader builds one at a time while nothing moves, on drivers that cannot build
     * them on threads of their own (display.c). */
    struct wl_event_source *shader_start_timer;
    struct wl_list keyboards; /* struct keyboard */
    struct wl_list xsurfaces; /* struct xsurface */
    struct wl_list pages;     /* struct stage_page */
    struct idmap windows_by_id;
    /* Windows that left but whose last frame an exiting node still shows. */
    struct idmap departed;
    uint64_t next_window_id;
    struct seat_state seat_state;

    /* The director's scene, and the cascade shown while it has none. */
    struct scene scene;
    struct scene fallback;
    /* Shaders the director defined, for either scene. */
    struct shaders shaders;
    struct vec cameras, bindings, shortcuts, reserves; /* struct node * of the scene */
    struct vec preloads; /* struct node *: images whose pictures stay loaded */
    double advanced_at;
    char instance[32];

    struct renderer *renderer;
    /* Where the renderer draws, unless NULL (PROSCENIUM_RENDER_THREAD=0, output buffers
     * that are not dma-bufs, or no renderer on a context sharing wlroots'): then the main
     * thread draws in wlroots' context. */
    struct render_thread *render_thread;
    struct wl_event_source *render_source;
    struct link *link;
    struct media *media;
    struct wl_event_source *media_source;
    /* Text rasters the media worker is making, by raster slot. */
    struct idmap text_jobs;
    /* What is uploaded where the renderer draws (content.c): rasters by slot, and the
     * glyph atlas; uploads waiting for the next frame; this frame's time left for
     * rasterizing text and glyphs. */
    struct idmap rasters;
    struct atlas *atlas;
    struct vec pending_uploads;
    double text_spare;
    struct web *web;
    struct input *input;
    struct shares *share;
    struct remote *remote;
    struct clipboard *clipboard;
    /* Screenshots on their way to the director (capture.c). */
    struct captures *captures;
    /* The renderer surfaces make their textures with (content.c). */
    struct client_textures *client_textures;

    /* Options. */
    bool damage_debug;
    /* PROSCENIUM_CHECK: compare every frame with a full redraw. */
    bool check;
    bool screen_sharing;
    /* Suppresses intermediate handle_commit -> output_changed work while applying a batch. */
    bool configuring_outputs;

    struct wl_listener new_output, output_power_set_mode, output_manager_apply, output_manager_test,
        new_input, new_xdg_toplevel,
        new_xdg_popup, new_decoration, activation_request, cursor_motion, cursor_motion_absolute, cursor_button, cursor_axis,
        cursor_frame, cursor_touch_down, cursor_touch_up, cursor_touch_motion,
        cursor_touch_cancel, cursor_touch_frame, swipe_begin, swipe_update, swipe_end,
        pinch_begin, pinch_update, pinch_end, hold_begin, hold_end, request_cursor,
        request_set_selection, request_set_primary_selection, request_start_drag, start_drag,
        new_constraint, xwayland_ready, xwayland_new_surface, cursor_shape_request, new_surface;
};

/* Windows. */
struct window *window_create(struct server *server, enum window_type type);
void window_ref(struct window *window);
void window_unref(struct window *window);
struct window *window_by_id(struct server *server, uint64_t id);
/* Content bounds: the xdg geometry, or the root surface; the last frame's once gone. */
struct wlr_box window_bounds(struct window *window);
bool window_presentable(struct window *window);
/* The surfaces to draw now, in paint order; the snapshot for a window that left. None
 * while the session is locked and no director holds the lock. */
void window_surfaces(struct window *window, struct vec *out);
/* Where SURFACE, one of WINDOW's, lies in its content coordinates; false when it is not. */
bool window_surface_offset(struct window *window, struct wlr_surface *surface, int *x, int *y);
void window_mapped(struct window *window);
void window_unmapped(struct window *window);
void window_destroyed(struct window *window);
/* The client committed COMMITTED, or (NULL) the window gained or lost a surface: damage,
 * geometry, snapshots and outputs follow. */
void window_committed(struct window *window, struct wlr_surface *committed);
void window_configure(struct window *window);
void window_set_resizing(struct window *window, bool resizing);
void window_close(struct window *window);
void window_send_frame_done(struct window *window, const struct timespec *now);
/* A request from the client, delivered to the window's node as an event, or applied. */
void window_request(struct window *window, enum event_name event, bool value, uint32_t edges);
/* Tell the director of the window's metadata, if it changed since last told. */
void window_report(struct window *window);
void windows_sync_fallback(struct server *server);
void window_set_outputs(struct window *window, uint32_t outputs);
/* Update memberships and preferred scales after a layout change or before removing an output. */
void windows_sync_outputs(struct server *server, const struct output *removed);
void window_release_snapshot(struct window *window);
/* A surface of WINDOW is about to apply a commit, or to go: its frame is held when the
 * commit replaces it with one of a new size mid-resize, or withdraws it before an exit. */
void window_client_commit(struct window *window, struct wlr_surface *surface);
/* A frame has just started drawing: a held commit may be applied now. */
void windows_frame_started(struct server *server);
void window_surface_destroying(struct window *window);
/* How far WINDOW's crossfade has come, 0..1; 1 when none runs. */
double window_fade_progress(struct window *window);
/* Keep the frame WINDOW shows now under what its client draws next, which fades in
 * over SECONDS: for a client about to change its whole look in one frame. */
void window_crossfade(struct window *window, double seconds);
/* The crossfade is over: its frame goes once this frame is drawn. */
void window_fade_finished(struct window *window);
/* The surface at content point (X, Y) and the point within it, or NULL. */
struct wlr_surface *window_surface_at(struct window *window, double x, double y, double *sx,
                                      double *sy);
void windows_sweep_departed(struct server *server);
/* The window NODE presents, alive or departed. */
struct window *window_for_node(struct server *server, const struct node *node);
bool window_natural_size(struct window *window, double *width, double *height);
/* The largest scale of the outputs showing the window; 0 on none. */
double window_scale(struct window *window);

/* Focus. */
void focus_window(struct server *server, struct window *window);
void focus_page(struct server *server, struct web_page *page);
bool window_focusable(struct window *window);
void keyboard_sync_focus(struct server *server);

/* xdg.c */
void xdg_init(struct server *server);
void xdg_finish(struct server *server);

/* xwayland.c */
typedef void (*wlr_surface_iterator_func_t)(struct wlr_surface *surface, int sx, int sy,
                                            void *data);
void xwayland_init(struct server *server);
void xwayland_finish(struct server *server);
struct window *xwayland_window_of(struct wlr_xwayland_surface *xsurface);
/* Override-redirect children of WINDOW, in its content coordinates. */
void xwayland_child_surfaces(struct window *window, wlr_surface_iterator_func_t iterator,
                             void *data);
struct wlr_surface *xwayland_surface_at(struct window *window, double x, double y, double *sx,
                                        double *sy);
void xwayland_configure(struct window *window, int width, int height);
void xwayland_set_state(struct window *window, enum window_state state, bool value);

/* clipboard.c */
void clipboard_init(struct server *server);
void clipboard_finish(struct server *server);

/* Outputs. */
void outputs_init(struct server *server);
void outputs_finish(struct server *server);
struct output *output_by_name(struct server *server, const char *name);
struct output *output_first(struct server *server);
struct output *output_at(struct server *server, double layout_x, double layout_y);
void output_request_frame(struct output *output);
/* Seconds of one refresh of OUTPUT. */
double output_refresh_seconds(struct output *output);
/* When the loop must be free again for OUTPUT's next frame to show on time (now_nanoseconds'
 * clock; INT64_MAX when none is wanted): how long work that cannot be split may take now. */
int64_t output_free_until(struct output *output);
bool outputs_room_for_long_job(struct server *server);
/* Nodes came into the scene: with PROSCENIUM_LATE_START, the frames that first show them start
 * pipelined, as without it. */
void outputs_scene_grew(struct server *server);
bool outputs_still(struct server *server);
bool output_starts_late(struct output *output);
/* Around drawing a frame of OUTPUT, where the renderer draws: its GPU timer. */
void output_draw_begin(struct output *output);
void output_draw_end(struct output *output);
void request_frames(struct server *server);
void output_describe(struct output *output, struct json_writer *writer);
const char *output_name(struct output *output);
void outputs_update_reservations(struct server *server);
bool output_configure(struct server *server, const struct json_value *message,
                      struct protocol_error *error);
/* Power OUTPUT, or every output when NULL, on or off (DPMS); off, WAKE_ON_INPUT says
 * whether input powers it on again. */
void outputs_set_power(struct server *server, struct output *output, bool on,
                       bool wake_on_input);
/* Input came: the outputs powered off with wake_on_input power on. */
void outputs_wake(struct server *server);
/* The director has taken the lock: each output as it lies now is covered by its picture. */
void outputs_cover_lock(struct server *server);
/* Whether OUTPUT may draw clients' pixels: locked, only one the lock's picture covers. */
bool output_shows_clients(struct output *output);
/* SIGUSR1: log how every output's frames stand, then repaint them whole. */
void outputs_dump(struct server *server);

/* The scene. */
void scene_changed(struct server *server);
void invalidate_displays(struct server *server);
/*
 * Sample motion at TIME, the moment the frame sampling it shows, and keep frames coming
 * while anything moves. Motion that commits started since the frame before starts a
 * REFRESH before TIME, so its first frame shows it a frame along. Returns when that motion
 * started, or 0 when none did (server_delay_starts).
 */
double server_advance(struct server *server, double time, double refresh);
/* The moment commits change motion at: the one the newest frame shows, which motion
 * started now starts from. The first frame that shows the change sets its start. */
double server_commit_time(struct server *server);
/* Motion that started at AT (server_advance's) starts BY seconds later: the frame that
 * first showed it went out late, or not at all. */
void server_delay_starts(struct server *server, double at, double by);
/* Motion that started at AT starts with the next frame instead: that frame was not shown. */
void server_restart_starts(struct server *server, double at);
/* The scene's clock: now, or, while a frame on its way shows a later moment, that moment.
 * Motion outside commits (cameras, fades) starts on it, so a change made between two
 * frames starts from what the second shows, never from a moment before it. */
double server_time(struct server *server);
/* stage.c: rebuild everything indexed from the scene after it or the windows changed. */
void stage_reindex(struct server *server);
/* The size a node draws at: sized nodes their size, windows their natural one. */
void node_size(struct server *server, const struct node *node, double *width, double *height);

/* Director link. */
bool link_connected(struct server *server);
/* Which director is connected: a number of its own, never reused; 0 when none. */
uint64_t link_director_serial(struct server *server);

/* main.c */
/* Make the compositor's EGL context current; false when it cannot be. */
bool server_gl_current(struct server *server);
/*
 * Run JOB(DATA) where the renderer draws, and wait for it: on the render thread, after
 * fencing what the main context did so far, or here in the main context. A long wait is
 * logged as WHO's: the caller's name.
 */
void server_render_for(struct server *server, void (*job)(void *data), void *data,
                       const char *who);
#define server_render(server, job, data) server_render_for(server, job, data, __func__)
