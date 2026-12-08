/*
 * The remote access thread: one poll loop serving HTTP, HTTPS and WebSocket
 * viewers, and the H.264 encoder they share. Everything but the public
 * functions at the end runs on the thread; those only swap buffers and queue
 * events under a short lock.
 *
 * Viewer protocol, over the WebSocket at /ws:
 *   server -> viewer, text:   {"type":"config","codec":"avc1.PPCCLL","width":W,"height":H,"encoder":NAME}
 *                             before the first keyframe of each configuration;
 *                             {"type":"cursor","name":CSS} as the pointer's shape changes
 *   server -> viewer, binary: [1][key][server][float64 ms] then one access unit in Annex B,
 *                             where server (16 bits, tenths of a millisecond) is how long the
 *                             frame took here from capture to sending: queueing, conversion
 *                             and encoding;
 *                             text {"type":"pong","id":N} answering a ping
 *   viewer -> server, binary: [type][flag][fingers][0] then 32-bit little-endian fields:
 *                             1 motion (x, y floats 0..1), 2 button (flag down, evdev code),
 *                             3 scroll (flag notches, dx, dy floats), 4 key (flag down,
 *                             evdev code), 5 release all, 6 keyframe wanted,
 *                             7 swipe (flag phase, dx, dy), 8 pinch (flag phase, scale,
 *                             rotation, dx, dy), 9 ping (id, an unsigned 32 bits)
 */
#define _GNU_SOURCE
#include "remote/stream.h"
#include "core/json.h"
#include "core/util.h"

#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <ifaddrs.h>
#include <linux/sockios.h>
#include <math.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/eventfd.h>
#include <sys/ioctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <arpa/inet.h>
#include <unistd.h>

#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext.h>
#include <libavutil/hwcontext_drm.h>
#include <libavutil/imgutils.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>

#ifndef DRM_FORMAT_R8
#define DRM_FORMAT_R8 0x20203852u
#endif
#ifndef DRM_FORMAT_GR88
#define DRM_FORMAT_GR88 0x38385247u
#endif
#ifndef DRM_FORMAT_MOD_INVALID
#define DRM_FORMAT_MOD_INVALID ((1ULL << 56) - 1)
#endif
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <openssl/ssl.h>
#include <openssl/x509v3.h>
#include <wlr/util/log.h>

#include "remote-client.h"
#include "remote-icon-192.h"
#include "remote-icon-512.h"
#include "remote-page.h"

#define MAX_CLIENTS 16
/* Longest HTTP request head, and largest message a viewer may send. */
#define MAX_REQUEST 16384
#define MAX_MESSAGE 65536
/* Unsent bytes the kernel may hold per viewer: more would add latency the backlog check cannot see. */
#define UNSENT_LIMIT (64 * 1024)
/* Shortest time between keyframes asked for by viewers that fell behind. */
#define KEY_INTERVAL 0.5
/* Seconds of video a viewer may have queued before it skips to the next keyframe. */
#define BACKLOG_SECONDS 0.15
/* Progressive idle refinement: re-encode the held static frame so CBR residuals sharpen text. */
#define SHARP_REFRESH_MAX 2
#define SHARP_REFRESH_FIRST_DELAY 0.16
#define SHARP_REFRESH_STEP_DELAY 0.18

/* What the viewer page is called until a director names it. */
#define DEFAULT_NAME "Proscenium Remote"
#define DEFAULT_SHORT_NAME "Proscenium"

/* The web manifest between its names and its icons. */
static const char manifest_middle[] =
    ",\"description\":\"Remote desktop and agent workbench viewer\","
    "\"start_url\":\"./\",\"scope\":\"./\",\"display\":\"standalone\","
    "\"display_override\":[\"standalone\",\"fullscreen\"],"
    "\"orientation\":\"any\",\"background_color\":\"#090b10\",\"theme_color\":\"#090b10\","
    "\"icons\":[";

static const char service_worker_js[] =
    "self.addEventListener('install',()=>self.skipWaiting());\n"
    "self.addEventListener('activate',(e)=>e.waitUntil(self.clients.claim()));\n"
    "self.addEventListener('fetch',(e)=>{\n"
    "  if(e.request.method!=='GET')return;\n"
    "  const url=new URL(e.request.url);\n"
    "  if(url.origin!==self.location.origin||url.pathname.endsWith('/ws'))return;\n"
    "  e.respondWith(fetch(e.request));\n"
    "});\n";

enum message_type {
    INPUT_MOTION = 1, INPUT_BUTTON, INPUT_SCROLL, INPUT_KEY, INPUT_RELEASE, INPUT_KEYFRAME,
    INPUT_SWIPE, INPUT_PINCH, INPUT_PING, INPUT_TOUCH,
};

struct bytes {
    uint8_t *data;
    size_t length, offset, capacity;
};

static void bytes_append(struct bytes *b, const void *data, size_t length) {
    if (b->offset && b->offset == b->length) b->offset = b->length = 0;
    if (b->length + length > b->capacity) {
        /* Reclaim what was sent before growing. */
        if (b->offset) {
            memmove(b->data, b->data + b->offset, b->length - b->offset);
            b->length -= b->offset;
            b->offset = 0;
        }
        if (b->length + length > b->capacity) {
            b->capacity = MAX(b->length + length, b->capacity * 2);
            b->data = xrealloc(b->data, b->capacity);
        }
    }
    memcpy(b->data + b->length, data, length);
    b->length += length;
}

static size_t bytes_pending(const struct bytes *b) {
    return b->length - b->offset;
}

static void bytes_consume(struct bytes *b, size_t length) {
    b->offset += length;
    if (b->offset == b->length) b->offset = b->length = 0;
}

enum client_state { CLIENT_NEW, CLIENT_HTTP, CLIENT_SOCKET };

struct client {
    int fd;
    SSL *ssl;
    enum client_state state;
    struct bytes in, out;
    /* A TLS read wants the socket writable before it can go on. */
    bool read_wants_write;
    bool close_after_flush, dead;
    /* The configuration the viewer decodes with; it takes no frame until its keyframe. */
    int generation;
    bool needs_key, paused;
    int max_width, max_height, fps, bitrate;
    uint32_t id;
    int wanted_width, wanted_height;
    double wanted_scale;
    bool wants_resize;
    double last_input_at;
    double last_rx;
    /* Multiplayer presence & viewer posture/keyboard state. */
    char name[32];
    char color[16];
    char posture[20];
    char touch_mode[12];
    double cursor_x, cursor_y;
    bool has_cursor;
    bool pressing;
    bool compact;
    bool keyboard_open;
    int keyboard_height;
    int fold_split_y;
};

struct hw_pool {
    uint64_t id;
    int width, height;
    AVBufferRef *frames_ctx;
    AVFrame *va_frames[STREAM_HW_SLOTS];
    uint32_t in_use_mask;
    int refs;
};

struct encoder {
    const char *name;
    AVCodecContext *context;
    AVBufferRef *device, *frames;
    AVFrame *frame, *hardware;
    AVPacket *packet;
    struct hw_pool *hw_pool;
    bool zero_copy;
    /* Into the encoder's format from `input`, unless they are the same. */
    struct SwsContext *scale;
    enum stream_format input;
    int width, height;
    int requested_bitrate, actual_bitrate_kbps, fps;
    int64_t last_pts;
    /* The newest parameter sets, Annex B, put before keyframes that come without them. */
    uint8_t headers[512];
    size_t headers_length;
    char codec[32];
};

struct stream {
    pthread_t thread;
    int listen_fd, wake_fd, event_fd;
    SSL_CTX *tls;
    int port, bitrate, fps;
    char url[64];
    char token[256];
    char origins[1024];
    char drm_node[128];

    pthread_mutex_t hw_lock;
    AVBufferRef *vaapi_device;
    bool vaapi_unavailable;

    pthread_mutex_t lock;
    /* Under the lock: the newest frame not yet taken, a spare buffer, events for the owner,
     * output metadata, and clipboard updates. */
    uint8_t *pending, *spare;
    int pending_width, pending_height;
    enum stream_format pending_format;
    size_t pending_size;
    /* Zero-copy VA-API surface pool shared between compositor tap and encoder thread. */
    uint64_t hw_pool_seq;
    struct hw_pool *current_hw_pool;
    struct hw_pool *pending_hw_pool;
    int pending_hw_slot;
    bool vaapi_failed;
    /* When the pending frame was pushed, and the work frame (now_seconds). */
    double pending_at;
    size_t spare_size;
    struct stream_event *events;
    size_t event_count, event_capacity;
    char cursor[32];
    bool cursor_changed, quit;
    char input_kind[16];
    bool input_kind_changed;
    char touch_feedback[24];
    bool touch_feedback_changed;
    struct stream_output_info shared_outputs[STREAM_MAX_OUTPUTS];
    int shared_output_count;
    char shared_active[64];
    bool outputs_changed;
    char *shared_clipboard;
    size_t shared_clipboard_length;
    bool clipboard_changed;
    char info_encoder[32], info_codec[32];
    int info_width, info_height;
    bool info_zero_copy;
    /* What the viewer page calls itself, its icons (the smaller first; one serves as both,
     * and without any they are Proscenium's), and a hash of it all that its URLs carry
     * past caches. */
    char name[STREAM_NAME_BYTES], short_name[STREAM_NAME_BYTES];
    struct stream_icon icons[2];
    uint32_t identity_version;

    /* The thread's own. */
    struct client clients[MAX_CLIENTS];
    int client_count, viewers, active_viewers;
    int effective_max_w, effective_max_h, effective_fps, effective_bitrate;
    uint32_t next_client_id;
    uint32_t controller_id;
    uint32_t size_owner_id;
    bool size_locked;
    int last_resized_w, last_resized_h;
    double last_peers_broadcast;
    bool peers_dirty;
    double last_resized_scale;
    double adaptive_scale;
    double last_congestion_at;
    double last_recovery_at;
    double last_bitrate_change_at;
    struct stream_output_info outputs[STREAM_MAX_OUTPUTS];
    int output_count;
    char active_output[64];
    uint8_t *work;
    int work_width, work_height;
    enum stream_format work_format;
    double work_at;
    size_t work_size;
    struct hw_pool *work_hw_pool;
    int work_hw_slot;
    bool work_is_hw;
    bool have_frame;
    struct encoder *encoder;
    /* Encoders that failed to open or encode, by index in `candidates`. */
    uint32_t failed;
    int generation;
    char config[512];
    char decoder_sig[96];
    /* A keyframe is wanted, and when the last forced one was. */
    bool key_wanted;
    double key_at;
    /* Idle sharp-refresh state for static-frame text clarity. */
    bool sharp_refresh_enabled;
    double last_frame_at;
    double last_sharp_at;
    int sharp_passes;
    char cursor_shown[32];
    char input_kind_shown[16];
    double started_at;
};

static void hw_pool_destroy(struct hw_pool *pool) {
    if (!pool) return;
    for (int i = 0; i < STREAM_HW_SLOTS; i++) {
        av_frame_free(&pool->va_frames[i]);
    }
    av_buffer_unref(&pool->frames_ctx);
    free(pool);
}

static struct hw_pool *hw_pool_unref_locked(struct hw_pool *pool) {
    if (!pool) return NULL;
    return --pool->refs == 0 ? pool : NULL;
}

/* Events for the owner. */

static void post(struct stream *stream, const struct stream_event *event) {
    pthread_mutex_lock(&stream->lock);
    if (stream->event_count == stream->event_capacity) {
        stream->event_capacity = MAX(16, stream->event_capacity * 2);
        stream->events = xrealloc(stream->events, stream->event_capacity * sizeof *stream->events);
    }
    stream->events[stream->event_count++] = *event;
    pthread_mutex_unlock(&stream->lock);
    uint64_t one = 1;
    if (write(stream->event_fd, &one, sizeof one) < 0) {
        /* The counter only saturates; the owner drains it. */
    }
}

/* TLS: a self-signed certificate made once and kept. */

static char *certificate_path(void) {
    const char *state = getenv("XDG_STATE_HOME");
    const char *home = getenv("HOME");
    char directory[1024];
    if (state && *state) snprintf(directory, sizeof directory, "%s/proscenium", state);
    else if (home && *home) snprintf(directory, sizeof directory, "%s/.local/state/proscenium", home);
    else return NULL;
    /* Make each level; existing ones are fine. */
    for (char *slash = strchr(directory + 1, '/'); slash; slash = strchr(slash + 1, '/')) {
        *slash = '\0';
        mkdir(directory, 0700);
        *slash = '/';
    }
    mkdir(directory, 0700);
    char *path;
    return asprintf(&path, "%s/remote.pem", directory) < 0 ? NULL : path;
}

static void build_san_list(struct strbuf *san) {
    strbuf_puts(san, "DNS:localhost,IP:127.0.0.1,IP:::1");
    char host[128] = "";
    if (gethostname(host, sizeof host) == 0 && host[0] && strcasecmp(host, "localhost")) {
        bool ok = true;
        for (const char *p = host; *p && ok; p++)
            ok = isalnum((unsigned char)*p) || *p == '-' || *p == '.';
        if (ok) strbuf_printf(san, ",DNS:%s", host);
    }
    struct ifaddrs *list = NULL;
    if (getifaddrs(&list) < 0) return;
    for (struct ifaddrs *a = list; a; a = a->ifa_next) {
        if (!a->ifa_addr) continue;
        if (a->ifa_addr->sa_family == AF_INET) {
            char ip[INET_ADDRSTRLEN];
            inet_ntop(AF_INET, &((struct sockaddr_in *)a->ifa_addr)->sin_addr, ip, sizeof ip);
            if (strncmp(ip, "127.", 4)) strbuf_printf(san, ",IP:%s", ip);
        } else if (a->ifa_addr->sa_family == AF_INET6) {
            const struct in6_addr *addr = &((struct sockaddr_in6 *)a->ifa_addr)->sin6_addr;
            if (IN6_IS_ADDR_LOOPBACK(addr) || IN6_IS_ADDR_LINKLOCAL(addr)) continue;
            char ip[INET6_ADDRSTRLEN];
            inet_ntop(AF_INET6, addr, ip, sizeof ip);
            strbuf_printf(san, ",IP:%s", ip);
        }
    }
    freeifaddrs(list);
}

static bool make_certificate(const char *path) {
    EVP_PKEY *key = EVP_EC_gen("P-256");
    X509 *cert = X509_new();
    bool made = false;
    if (!key || !cert) goto done;
    X509_set_version(cert, 2);
    uint64_t serial;
    RAND_bytes((unsigned char *)&serial, sizeof serial);
    ASN1_INTEGER_set_uint64(X509_get_serialNumber(cert), serial >> 1);
    X509_gmtime_adj(X509_getm_notBefore(cert), -3600);
    X509_gmtime_adj(X509_getm_notAfter(cert), 10L * 365 * 24 * 3600);
    X509_set_pubkey(cert, key);
    X509_NAME *name = X509_get_subject_name(cert);
    X509_NAME_add_entry_by_txt(name, "CN", MBSTRING_ASC, (const unsigned char *)"proscenium", -1,
                               -1, 0);
    X509_set_issuer_name(cert, name);
    X509V3_CTX v3;
    X509V3_set_ctx_nodb(&v3);
    X509V3_set_ctx(&v3, cert, cert, NULL, NULL, 0);
    struct strbuf san;
    strbuf_init(&san);
    build_san_list(&san);
    X509_EXTENSION *alt = X509V3_EXT_conf_nid(NULL, &v3, NID_subject_alt_name, san.data);
    strbuf_finish(&san);
    if (!alt)
        alt = X509V3_EXT_conf_nid(NULL, &v3, NID_subject_alt_name, "DNS:localhost,IP:127.0.0.1");
    if (alt) {
        X509_add_ext(cert, alt, -1);
        X509_EXTENSION_free(alt);
    }
    if (!X509_sign(cert, key, EVP_sha256())) goto done;
    int fd = open(path, O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC, 0600);
    if (fd < 0) goto done;
    FILE *file = fdopen(fd, "w");
    if (!file) {
        close(fd);
        goto done;
    }
    made = PEM_write_PrivateKey(file, key, NULL, NULL, 0, NULL, NULL) && PEM_write_X509(file, cert);
    made = fclose(file) == 0 && made;
done:
    X509_free(cert);
    EVP_PKEY_free(key);
    return made;
}

static SSL_CTX *make_tls(const struct stream_options *options) {
    const char *cert_path = options->cert_path && *options->cert_path ? options->cert_path : NULL;
    const char *key_path = options->key_path && *options->key_path ? options->key_path : NULL;
    char *generated = NULL;
    if (!cert_path || !key_path) {
        generated = certificate_path();
        if (!generated) return NULL;
        if (access(generated, R_OK) != 0 && !make_certificate(generated)) {
            wlr_log(WLR_ERROR, "remote: cannot make a certificate at %s; https is off", generated);
            free(generated);
            return NULL;
        }
        cert_path = generated;
        key_path = generated;
    }
    SSL_CTX *tls = SSL_CTX_new(TLS_server_method());
    if (tls && SSL_CTX_use_certificate_chain_file(tls, cert_path) == 1 &&
        SSL_CTX_use_PrivateKey_file(tls, key_path, SSL_FILETYPE_PEM) == 1) {
        SSL_CTX_set_min_proto_version(tls, TLS1_2_VERSION);
        SSL_CTX_set_mode(tls, SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER);
        free(generated);
        return tls;
    }
    wlr_log(WLR_ERROR, "remote: cannot load the certificate at %s; https is off", cert_path);
    SSL_CTX_free(tls);
    free(generated);
    return NULL;
}

/* Viewer connections. */

/* > 0 bytes, 0 at the end, -1 to wait, -2 on error. */
static ssize_t client_read(struct client *c, void *buffer, size_t size) {
    if (c->ssl) {
        int n = SSL_read(c->ssl, buffer, (int)MIN(size, (size_t)INT32_MAX));
        if (n > 0) return n;
        switch (SSL_get_error(c->ssl, n)) {
        case SSL_ERROR_WANT_READ: return -1;
        case SSL_ERROR_WANT_WRITE: c->read_wants_write = true; return -1;
        case SSL_ERROR_ZERO_RETURN: return 0;
        default: ERR_clear_error(); return -2;
        }
    }
    ssize_t n = recv(c->fd, buffer, size, 0);
    if (n >= 0) return n;
    return errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR ? -1 : -2;
}

static ssize_t client_write(struct client *c, const void *data, size_t size) {
    if (c->ssl) {
        int n = SSL_write(c->ssl, data, (int)MIN(size, (size_t)INT32_MAX));
        if (n > 0) return n;
        switch (SSL_get_error(c->ssl, n)) {
        case SSL_ERROR_WANT_READ:
        case SSL_ERROR_WANT_WRITE: return -1;
        default: ERR_clear_error(); return -2;
        }
    }
    ssize_t n = send(c->fd, data, size, MSG_NOSIGNAL);
    if (n >= 0) return n;
    return errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR ? -1 : -2;
}

static void flush(struct client *c) {
    if (c->dead) return;
    while (bytes_pending(&c->out)) {
        ssize_t n = client_write(c, c->out.data + c->out.offset, bytes_pending(&c->out));
        if (n == -1) return;
        if (n < 0) {
            c->dead = true;
            return;
        }
        bytes_consume(&c->out, (size_t)n);
    }
    if (c->close_after_flush) c->dead = true;
}

static void send_frame(struct client *c, uint8_t opcode, const void *data, size_t length) {
    uint8_t head[10];
    size_t size;
    head[0] = 0x80 | opcode;
    if (length < 126) {
        head[1] = (uint8_t)length;
        size = 2;
    } else if (length < 65536) {
        head[1] = 126;
        head[2] = (uint8_t)(length >> 8);
        head[3] = (uint8_t)length;
        size = 4;
    } else {
        head[1] = 127;
        for (int i = 0; i < 8; i++) head[2 + i] = (uint8_t)((uint64_t)length >> (56 - 8 * i));
        size = 10;
    }
    bytes_append(&c->out, head, size);
    bytes_append(&c->out, data, length);
}

static void send_text(struct client *c, const char *text) {
    send_frame(c, 0x1, text, strlen(text));
}

/* The value of header NAME in the request head, without surrounding blanks, in OUT. */
static bool header(const char *head, const char *name, char *out, size_t size) {
    size_t name_length = strlen(name);
    for (const char *line = strstr(head, "\r\n"); line; line = strstr(line, "\r\n")) {
        line += 2;
        if (strncasecmp(line, name, name_length) || line[name_length] != ':') continue;
        const char *value = line + name_length + 1;
        while (*value == ' ' || *value == '\t') value++;
        const char *end = strstr(value, "\r\n");
        if (!end) return false;
        while (end > value && (end[-1] == ' ' || end[-1] == '\t')) end--;
        size_t length = MIN((size_t)(end - value), size - 1);
        memcpy(out, value, length);
        out[length] = '\0';
        return true;
    }
    return false;
}

static bool contains_token(const char *list, const char *token) {
    size_t length = strlen(token);
    for (const char *p = list; (p = strcasestr(p, token)); p += length) {
        bool starts = p == list || p[-1] == ',' || p[-1] == ' ';
        bool ends = !p[length] || p[length] == ',' || p[length] == ' ';
        if (starts && ends) return true;
    }
    return false;
}

static bool origin_allowed(const struct stream *stream, const char *origin) {
    if (!origin || !*origin) return true;
    if (!stream->origins[0] || !strcmp(stream->origins, "*")) return true;
    size_t length = strlen(origin);
    const char *p = stream->origins;
    while (*p) {
        while (*p == ' ' || *p == ',') p++;
        const char *end = p;
        while (*end && *end != ',') end++;
        const char *trim = end;
        while (trim > p && trim[-1] == ' ') trim--;
        if ((size_t)(trim - p) == length && strncasecmp(p, origin, length) == 0) return true;
        p = *end ? end + 1 : end;
    }
    return false;
}

static void respond_http(const struct stream *stream, struct client *c, const char *origin,
                         const char *status, const char *type, const char *extra_headers,
                         const void *body, size_t length, bool head_only) {
    struct strbuf head;
    strbuf_init(&head);
    strbuf_printf(&head, "HTTP/1.1 %s\r\n", status);
    if (type && *type) strbuf_printf(&head, "Content-Type: %s\r\n", type);
    strbuf_printf(&head, "Content-Length: %zu\r\nCache-Control: no-store\r\nConnection: close\r\n",
                  length);
    if (!origin || !*origin) {
        if (!stream->origins[0] || !strcmp(stream->origins, "*"))
            strbuf_puts(&head, "Access-Control-Allow-Origin: *\r\n");
    } else if (origin_allowed(stream, origin)) {
        strbuf_printf(&head, "Access-Control-Allow-Origin: %s\r\nVary: Origin\r\n", origin);
    }
    if (extra_headers && *extra_headers) strbuf_puts(&head, extra_headers);
    strbuf_puts(&head,
                "Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n"
                "Access-Control-Allow-Headers: Authorization, Content-Type\r\n"
                "Access-Control-Allow-Private-Network: true\r\n"
                "Access-Control-Max-Age: 600\r\n\r\n");
    bytes_append(&c->out, head.data, head.length);
    strbuf_finish(&head);
    if (length && !head_only) bytes_append(&c->out, body, length);
    c->close_after_flush = true;
}

static void respond_cors(const struct stream *stream, struct client *c, const char *origin,
                         const char *status, const char *type, const void *body, size_t length) {
    respond_http(stream, c, origin, status, type, NULL, body, length, false);
}

static bool token_matches(const char *expected, const char *got) {
    size_t len = strlen(expected);
    return strlen(got) == len && CRYPTO_memcmp(expected, got, len) == 0;
}

static int hex_digit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static bool query_param(const char *query, const char *name, char *out, size_t size) {
    if (!query || !*query) return false;
    size_t nlen = strlen(name);
    for (const char *p = query; *p;) {
        const char *amp = strchr(p, '&');
        const char *end = amp ? amp : p + strlen(p);
        const char *eq = memchr(p, '=', (size_t)(end - p));
        if (eq && (size_t)(eq - p) == nlen && !strncmp(p, name, nlen)) {
            size_t j = 0;
            for (const char *v = eq + 1; v < end && j + 1 < size; v++) {
                if (*v == '%' && v + 2 < end) {
                    int h1 = hex_digit(v[1]), h2 = hex_digit(v[2]);
                    if (h1 >= 0 && h2 >= 0) {
                        out[j++] = (char)((h1 << 4) | h2);
                        v += 2;
                        continue;
                    }
                }
                out[j++] = *v == '+' ? ' ' : *v;
            }
            out[j] = '\0';
            return true;
        }
        p = amp ? amp + 1 : end;
    }
    return false;
}

static bool request_authorized(const struct stream *stream, const char *head, const char *query,
                               char *ws_protocol_out, size_t ws_protocol_size) {
    char protocols[512] = "";
    bool has_proto = header(head, "Sec-WebSocket-Protocol", protocols, sizeof protocols);
    if (ws_protocol_out && ws_protocol_size) {
        ws_protocol_out[0] = '\0';
        if (has_proto && contains_token(protocols, "proscenium.v2"))
            snprintf(ws_protocol_out, ws_protocol_size, "proscenium.v2");
    }
    if (!stream->token[0]) return true;
    char auth[512] = "";
    if (header(head, "Authorization", auth, sizeof auth) && !strncasecmp(auth, "Bearer ", 7)) {
        if (token_matches(stream->token, auth + 7)) return true;
    }
    char qtoken[256] = "";
    if (query_param(query, "token", qtoken, sizeof qtoken) && token_matches(stream->token, qtoken))
        return true;
    if (has_proto) {
        const char *p = protocols;
        while (*p) {
            while (*p == ' ' || *p == ',') p++;
            const char *end = p;
            while (*end && *end != ',') end++;
            const char *trim = end;
            while (trim > p && trim[-1] == ' ') trim--;
            if ((size_t)(trim - p) > 5 && !strncmp(p, "auth.", 5)) {
                char candidate[256];
                size_t len = MIN((size_t)(trim - (p + 5)), sizeof candidate - 1);
                memcpy(candidate, p + 5, len);
                candidate[len] = '\0';
                if (token_matches(stream->token, candidate)) return true;
            }
            p = *end ? end + 1 : end;
        }
    }
    return false;
}

static void write_outputs_json(struct json_writer *w, const struct stream_output_info *outputs,
                               int count, const char *active) {
    json_key(w, "activeOutput");
    json_string(w, active ? active : "");
    json_key(w, "outputs");
    json_array_begin(w);
    for (int i = 0; i < count; i++) {
        json_object_begin(w);
        json_key(w, "name");
        json_string(w, outputs[i].name);
        json_key(w, "width");
        json_int(w, outputs[i].width);
        json_key(w, "height");
        json_int(w, outputs[i].height);
        json_key(w, "scale");
        json_number(w, outputs[i].scale);
        json_key(w, "resizable");
        json_bool(w, outputs[i].resizable);
        json_object_end(w);
    }
    json_array_end(w);
}

static void send_outputs(struct stream *stream, struct client *c) {
    struct strbuf out;
    strbuf_init(&out);
    struct json_writer w;
    json_writer_init(&w, &out);
    json_object_begin(&w);
    json_key(&w, "type");
    json_string(&w, "outputs");
    write_outputs_json(&w, stream->outputs, stream->output_count, stream->active_output);
    json_object_end(&w);
    if (c) {
        send_text(c, out.data);
    } else {
        for (int i = 0; i < stream->client_count; i++) {
            if (stream->clients[i].state == CLIENT_SOCKET && !stream->clients[i].dead &&
                !stream->clients[i].close_after_flush)
                send_text(&stream->clients[i], out.data);
        }
    }
    strbuf_finish(&out);
}

static const char *const PEER_PALETTE[8] = {
    "#ff4f00", "#0ea5e9", "#10b981", "#a855f7", "#f59e0b", "#ec4899", "#14b8a6", "#6366f1",
};

static int collect_peers(const struct stream *stream, struct stream_peer out[STREAM_MAX_PEERS]) {
    int count = 0;
    for (int i = 0; i < stream->client_count && count < STREAM_MAX_PEERS; i++) {
        const struct client *c = &stream->clients[i];
        if (c->state != CLIENT_SOCKET || c->dead || c->close_after_flush || c->paused) continue;
        struct stream_peer *p = &out[count++];
        p->id = c->id;
        snprintf(p->name, sizeof p->name, "%s", c->name);
        snprintf(p->color, sizeof p->color, "%s", c->color);
        snprintf(p->posture, sizeof p->posture, "%s", c->posture[0] ? c->posture : "desktop");
        snprintf(p->touch_mode, sizeof p->touch_mode, "%s",
                 c->touch_mode[0] ? c->touch_mode : "direct");
        p->x = c->cursor_x;
        p->y = c->cursor_y;
        p->has_cursor = c->has_cursor;
        p->pressing = c->pressing;
        p->is_controller = c->id != 0 && c->id == stream->controller_id;
        p->compact = c->compact;
        p->keyboard_open = c->keyboard_open;
        p->keyboard_height = c->keyboard_height;
        p->fold_split_y = c->fold_split_y;
    }
    return count;
}

static void broadcast_peers(struct stream *stream, bool force) {
    struct stream_peer peers[STREAM_MAX_PEERS];
    int count = collect_peers(stream, peers);
    /* Skip high-frequency cursor-move broadcasts when only a single unnamed viewer is connected. */
    if (!force && count <= 1 && (count == 0 || strncmp(peers[0].name, "Guest ", 6) == 0)) {
        stream->peers_dirty = false;
        return;
    }
    double now = now_seconds();
    if (!force && now - stream->last_peers_broadcast < 0.008) {
        stream->peers_dirty = true;
        return;
    }
    stream->last_peers_broadcast = now;
    stream->peers_dirty = false;

    /* 1. Notify the compositor / React Director so GPU cursors & presence hooks update live. */
    struct stream_peer *copy = NULL;
    if (count > 0) {
        copy = xmalloc((size_t)count * sizeof *copy);
        memcpy(copy, peers, (size_t)count * sizeof *copy);
    }
    post(stream, &(struct stream_event){
                     .type = STREAM_EVENT_PEERS,
                     .peers = copy,
                     .peer_count = count,
                 });

    /* 2. Serialize the peers array once, then wrap with each connected viewer's selfId. */
    struct strbuf peers_json;
    strbuf_init(&peers_json);
    struct json_writer pw;
    json_writer_init(&pw, &peers_json);
    json_array_begin(&pw);
    for (int k = 0; k < count; k++) {
        const struct stream_peer *p = &peers[k];
        json_object_begin(&pw);
        json_key(&pw, "id");
        json_int(&pw, (int64_t)p->id);
        json_key(&pw, "name");
        json_string(&pw, p->name);
        json_key(&pw, "color");
        json_string(&pw, p->color);
        json_key(&pw, "x");
        json_number(&pw, p->x);
        json_key(&pw, "y");
        json_number(&pw, p->y);
        json_key(&pw, "hasCursor");
        json_bool(&pw, p->has_cursor);
        json_key(&pw, "pressing");
        json_bool(&pw, p->pressing);
        json_key(&pw, "isController");
        json_bool(&pw, p->is_controller);
        json_key(&pw, "posture");
        json_string(&pw, p->posture);
        json_key(&pw, "touchMode");
        json_string(&pw, p->touch_mode);
        json_key(&pw, "compact");
        json_bool(&pw, p->compact);
        json_key(&pw, "keyboardOpen");
        json_bool(&pw, p->keyboard_open);
        json_key(&pw, "keyboardHeight");
        json_int(&pw, p->keyboard_height);
        json_key(&pw, "foldSplitY");
        json_int(&pw, p->fold_split_y);
        json_object_end(&pw);
    }
    json_array_end(&pw);

    for (int i = 0; i < stream->client_count; i++) {
        struct client *c = &stream->clients[i];
        if (c->state != CLIENT_SOCKET || c->dead || c->close_after_flush) continue;
        struct strbuf out;
        strbuf_init(&out);
        strbuf_printf(&out, "{\"type\":\"peers\",\"selfId\":%u,\"peers\":%s}", c->id,
                      peers_json.data ? peers_json.data : "[]");
        send_text(c, out.data);
        strbuf_finish(&out);
    }
    strbuf_finish(&peers_json);
}

static void send_session(struct stream *stream, struct client *single) {
    for (int i = 0; i < stream->client_count; i++) {
        struct client *c = &stream->clients[i];
        if (single && c != single) continue;
        if (c->state != CLIENT_SOCKET || c->dead || c->close_after_flush) continue;
        char text[256];
        snprintf(text, sizeof text,
                 "{\"type\":\"session\",\"clientId\":%u,\"viewers\":%d,\"activeViewers\":%d,"
                 "\"sizeLocked\":%s,\"sizeOwnerId\":%u,\"isController\":%s}",
                 c->id, stream->viewers, stream->active_viewers,
                 stream->size_locked ? "true" : "false", stream->size_owner_id,
                 (c->id != 0 && c->id == stream->controller_id) ? "true" : "false");
        send_text(c, text);
    }
}

static struct client *find_client_by_id(struct stream *stream, uint32_t id) {
    if (!id) return NULL;
    for (int i = 0; i < stream->client_count; i++) {
        struct client *c = &stream->clients[i];
        if (c->state == CLIENT_SOCKET && !c->dead && !c->close_after_flush && c->id == id) return c;
    }
    return NULL;
}

static void maybe_apply_resize(struct stream *stream, const struct client *c) {
    if (stream->size_locked || !c || !c->wants_resize) return;
    if (stream->size_owner_id != 0 && c->id != stream->size_owner_id) return;
    if (c->wanted_width < 320 || c->wanted_height < 320) return;
    if (c->wanted_width == stream->last_resized_w && c->wanted_height == stream->last_resized_h &&
        fabs(c->wanted_scale - stream->last_resized_scale) < 0.01)
        return;
    stream->last_resized_w = c->wanted_width;
    stream->last_resized_h = c->wanted_height;
    stream->last_resized_scale = c->wanted_scale;
    post(stream, &(struct stream_event){.type = STREAM_EVENT_RESIZE,
                                        .width = c->wanted_width,
                                        .height = c->wanted_height,
                                        .scale = c->wanted_scale});
}

static void ensure_controller(struct stream *stream) {
    struct client *cur = find_client_by_id(stream, stream->controller_id);
    if (cur && !cur->paused) return;
    struct client *best = NULL;
    for (int i = 0; i < stream->client_count; i++) {
        struct client *c = &stream->clients[i];
        if (c->state != CLIENT_SOCKET || c->dead || c->close_after_flush || c->paused) continue;
        if (!best || c->last_input_at > best->last_input_at) best = c;
    }
    uint32_t next_id = best ? best->id : 0;
    if (next_id != stream->controller_id) {
        stream->controller_id = next_id;
        if (best) maybe_apply_resize(stream, best);
    }
}

static void note_client_activity(struct stream *stream, struct client *c) {
    if (!c || c->state != CLIENT_SOCKET || c->dead || c->close_after_flush) return;
    c->last_input_at = now_seconds();
    if (!c->paused && c->id != stream->controller_id) {
        stream->controller_id = c->id;
        maybe_apply_resize(stream, c);
        send_session(stream, NULL);
    }
}

static void recompute_viewers_and_quality(struct stream *stream) {
    int active = 0;
    int max_w = 0, max_h = 0, fps = 0, bitrate = 0;
    for (int i = 0; i < stream->client_count; i++) {
        const struct client *c = &stream->clients[i];
        if (c->state != CLIENT_SOCKET || c->dead || c->close_after_flush || c->paused) continue;
        active++;
        if (c->max_width > max_w) max_w = c->max_width;
        if (c->max_height > max_h) max_h = c->max_height;
        if (c->fps > fps) fps = c->fps;
        if (c->bitrate > bitrate) bitrate = c->bitrate;
    }
    if (active > 0) {
        max_w = max_w > 0 ? CLAMP(max_w, 320, 2560) & ~15 : 2560;
        max_h = max_h > 0 ? CLAMP(max_h, 320, 1600) & ~15 : 1600;
        fps = fps > 0 ? CLAMP(fps, 10, stream->fps) : stream->fps;
        bitrate = bitrate > 0 ? CLAMP(bitrate, 500, 40000) : stream->bitrate;
        if (max_w != stream->effective_max_w || max_h != stream->effective_max_h ||
            fps != stream->effective_fps || bitrate != stream->effective_bitrate) {
            int prev_bitrate = stream->effective_bitrate;
            /* Avoid double-penalizing when the client's own adaptive bitrate already stepped down. */
            if (prev_bitrate > 0 && bitrate > 0 && bitrate < prev_bitrate &&
                stream->adaptive_scale < 0.999) {
                stream->adaptive_scale =
                    MIN(1.0, stream->adaptive_scale * ((double)prev_bitrate / (double)bitrate));
            }
            stream->effective_max_w = max_w;
            stream->effective_max_h = max_h;
            stream->effective_fps = fps;
            stream->effective_bitrate = bitrate;
            post(stream, &(struct stream_event){.type = STREAM_EVENT_QUALITY,
                                                .max_width = max_w,
                                                .max_height = max_h,
                                                .fps = fps,
                                                .bitrate = bitrate});
        }
    } else {
        stream->effective_max_w = 2560;
        stream->effective_max_h = 1600;
        stream->effective_fps = stream->fps;
        stream->effective_bitrate = stream->bitrate;
        stream->adaptive_scale = 1.0;
        stream->last_resized_w = stream->last_resized_h = 0;
        stream->last_resized_scale = 0;
    }
    if (active != stream->active_viewers) {
        stream->active_viewers = active;
        post(stream, &(struct stream_event){.type = STREAM_EVENT_VIEWERS, .viewers = active});
    }
    bool owner_dropped = false;
    if (stream->size_owner_id != 0 && !find_client_by_id(stream, stream->size_owner_id)) {
        stream->size_owner_id = 0;
        owner_dropped = true;
    }
    ensure_controller(stream);
    if (owner_dropped) {
        struct client *ctrl = find_client_by_id(stream, stream->controller_id);
        if (ctrl) maybe_apply_resize(stream, ctrl);
    }
    send_session(stream, NULL);
    broadcast_peers(stream, true);
}

/* Ask for a keyframe: at once for a viewer that just joined, else no sooner than KEY_INTERVAL
 * after the last, so a viewer that keeps falling behind cannot flood the link with them. */
static void request_key(struct stream *stream, bool now) {
    stream->key_wanted = true;
    if (now) stream->key_at = -INFINITY;
}

static bool key_due(const struct stream *stream) {
    return stream->key_wanted && now_seconds() - stream->key_at >= KEY_INTERVAL;
}

static void upgraded(struct stream *stream, struct client *c) {
    c->state = CLIENT_SOCKET;
    c->generation = -1;
    c->needs_key = true;
    c->paused = false;
    c->max_width = c->max_height = c->fps = c->bitrate = 0;
    c->id = ++stream->next_client_id;
    snprintf(c->name, sizeof c->name, "Guest %u", c->id);
    snprintf(c->color, sizeof c->color, "%s", PEER_PALETTE[(c->id - 1) % 8]);
    snprintf(c->posture, sizeof c->posture, "desktop");
    snprintf(c->touch_mode, sizeof c->touch_mode, "direct");
    c->cursor_x = 0.5;
    c->cursor_y = 0.5;
    c->has_cursor = false;
    c->pressing = false;
    c->compact = false;
    c->keyboard_open = false;
    c->keyboard_height = 0;
    c->fold_split_y = 0;
    c->wanted_width = c->wanted_height = 0;
    c->wanted_scale = 1.0;
    c->wants_resize = false;
    c->last_input_at = 0;
    stream->viewers++;
    if (stream->cursor_shown[0]) {
        char text[96];
        snprintf(text, sizeof text, "{\"type\":\"cursor\",\"name\":\"%s\"}", stream->cursor_shown);
        send_text(c, text);
    }
    if (stream->input_kind_shown[0]) {
        char text[64];
        snprintf(text, sizeof text, "{\"type\":\"input\",\"kind\":\"%s\"}", stream->input_kind_shown);
        send_text(c, text);
    }
    if (stream->output_count > 0) send_outputs(stream, c);
    recompute_viewers_and_quality(stream);
    request_key(stream, true);
    wlr_log(WLR_INFO, "remote: a viewer joined (%d watching, %d active)", stream->viewers,
            stream->active_viewers);
}

static void handle_info(struct stream *stream, struct client *c, const char *origin,
                        bool authorized) {
    struct strbuf out;
    strbuf_init(&out);
    struct json_writer w;
    json_writer_init(&w, &out);
    json_object_begin(&w);
    json_key(&w, "version");
    json_int(&w, 2);
    json_key(&w, "authRequired");
    json_bool(&w, stream->token[0] != '\0');
    json_key(&w, "authenticated");
    json_bool(&w, authorized);
    if (authorized) {
        pthread_mutex_lock(&stream->lock);
        struct stream_output_info outputs[STREAM_MAX_OUTPUTS];
        int count = stream->shared_output_count;
        memcpy(outputs, stream->shared_outputs, (size_t)count * sizeof *outputs);
        char active[64], enc[32], codec[32];
        snprintf(active, sizeof active, "%s", stream->shared_active);
        snprintf(enc, sizeof enc, "%s", stream->info_encoder);
        snprintf(codec, sizeof codec, "%s", stream->info_codec);
        int width = stream->info_width, height = stream->info_height;
        bool zero_copy = stream->info_zero_copy;
        pthread_mutex_unlock(&stream->lock);

        write_outputs_json(&w, outputs, count, active);
        json_key(&w, "fps");
        json_int(&w, stream->effective_fps > 0 ? stream->effective_fps : stream->fps);
        json_key(&w, "encoder");
        if (enc[0]) json_string(&w, enc);
        else json_null(&w);
        json_key(&w, "zeroCopy");
        json_bool(&w, zero_copy);
        json_key(&w, "codec");
        if (codec[0]) json_string(&w, codec);
        else json_null(&w);
        json_key(&w, "width");
        json_int(&w, width);
        json_key(&w, "height");
        json_int(&w, height);
        json_key(&w, "capabilities");
        json_object_begin(&w);
        json_key(&w, "resize");
        json_bool(&w, true);
        json_key(&w, "text");
        json_bool(&w, true);
        json_key(&w, "clipboard");
        json_bool(&w, true);
        json_key(&w, "outputs");
        json_bool(&w, true);
        json_key(&w, "quality");
        json_bool(&w, true);
        json_key(&w, "multiplayer");
        json_bool(&w, true);
        json_object_end(&w);
    }
    json_object_end(&w);
    respond_cors(stream, c, origin, "200 OK", "application/json; charset=utf-8", out.data,
                 out.length);
    strbuf_finish(&out);
}

/* TEXT as HTML text, or as a quoted attribute's value. */
static void put_html(struct strbuf *out, const char *text) {
    for (; *text; text++) {
        switch (*text) {
        case '&': strbuf_puts(out, "&amp;"); break;
        case '<': strbuf_puts(out, "&lt;"); break;
        case '>': strbuf_puts(out, "&gt;"); break;
        case '"': strbuf_puts(out, "&quot;"); break;
        case '\'': strbuf_puts(out, "&#39;"); break;
        default: strbuf_putc(out, *text);
        }
    }
}

/* The viewer page, with its name for each @NAME@ and its identity's version for each @ICON@. */
static void respond_page(struct stream *stream, struct client *c, const char *origin,
                         bool head_only) {
    char name[STREAM_NAME_BYTES];
    pthread_mutex_lock(&stream->lock);
    memcpy(name, stream->name, sizeof name);
    uint32_t version = stream->identity_version;
    pthread_mutex_unlock(&stream->lock);

    struct strbuf page;
    strbuf_init(&page);
    const char *from = remote_page;
    for (const char *at; (at = strchr(from, '@'));) {
        strbuf_append(&page, from, (size_t)(at - from));
        from = at + 6;
        if (!strncmp(at, "@NAME@", 6)) put_html(&page, name);
        else if (!strncmp(at, "@ICON@", 6)) strbuf_printf(&page, "%08x", version);
        else {
            strbuf_putc(&page, '@');
            from = at + 1;
        }
    }
    strbuf_puts(&page, from);
    respond_http(stream, c, origin, "200 OK", "text/html; charset=utf-8", NULL, page.data,
                 page.length, head_only);
    strbuf_finish(&page);
}

/* The web manifest: the page's names, and each icon as it is and as a maskable one. */
static void respond_manifest(struct stream *stream, struct client *c, const char *origin,
                             bool head_only) {
    char name[STREAM_NAME_BYTES], short_name[STREAM_NAME_BYTES];
    int sizes[2] = {192, 512};
    pthread_mutex_lock(&stream->lock);
    memcpy(name, stream->name, sizeof name);
    memcpy(short_name, stream->short_name, sizeof short_name);
    if (stream->icons[0].data) {
        sizes[0] = stream->icons[0].size;
        sizes[1] = stream->icons[stream->icons[1].data ? 1 : 0].size;
    }
    uint32_t version = stream->identity_version;
    pthread_mutex_unlock(&stream->lock);

    struct strbuf out;
    strbuf_init(&out);
    struct json_writer w;
    json_writer_init(&w, &out);
    json_object_begin(&w);
    json_key(&w, "id");
    json_string(&w, "./");
    json_key(&w, "name");
    json_string(&w, name);
    json_key(&w, "short_name");
    json_string(&w, short_name);
    strbuf_puts(&out, manifest_middle);
    for (int i = 0; i < 4; i++) {
        strbuf_printf(&out,
                      "%s{\"src\":\"./icon-%d.png?v=%08x\",\"sizes\":\"%dx%d\","
                      "\"type\":\"image/png\",\"purpose\":\"%s\"}",
                      i ? "," : "", i < 2 ? 192 : 512, version, sizes[i / 2], sizes[i / 2],
                      i % 2 ? "maskable" : "any");
    }
    strbuf_puts(&out, "]}");
    respond_http(stream, c, origin, "200 OK", "application/manifest+json; charset=utf-8", NULL,
                 out.data, out.length, head_only);
    strbuf_finish(&out);
}

/* The page's small icon or its LARGE one: the director's, or Proscenium's. */
static void respond_icon(struct stream *stream, struct client *c, const char *origin, bool large,
                         bool head_only) {
    const void *png = large ? remote_icon_512_png : remote_icon_192_png;
    size_t length = large ? sizeof remote_icon_512_png - 1 : sizeof remote_icon_192_png - 1;
    /* The lock keeps a director's icon while its bytes are copied. */
    pthread_mutex_lock(&stream->lock);
    const struct stream_icon *icon = &stream->icons[large && stream->icons[1].data ? 1 : 0];
    if (icon->data) {
        png = icon->data;
        length = icon->length;
    }
    respond_http(stream, c, origin, "200 OK", "image/png", NULL, png, length, head_only);
    pthread_mutex_unlock(&stream->lock);
}

static void handle_request(struct stream *stream, struct client *c, char *head) {
    char method[16], raw_path[1024];
    if (sscanf(head, "%15s %1023s", method, raw_path) != 2) {
        respond_cors(stream, c, NULL, "400 Bad Request", "text/plain", "", 0);
        return;
    }
    char origin[256] = "";
    header(head, "Origin", origin, sizeof origin);
    if (!strcmp(method, "OPTIONS")) {
        if (origin[0] && !origin_allowed(stream, origin)) {
            respond_cors(stream, c, origin, "403 Forbidden", "text/plain", "", 0);
            return;
        }
        respond_cors(stream, c, origin, "204 No Content", NULL, "", 0);
        return;
    }
    bool head_only = !strcmp(method, "HEAD");
    if (strcmp(method, "GET") && !head_only) {
        respond_cors(stream, c, origin, "405 Method Not Allowed", "text/plain", "", 0);
        return;
    }
    char *query = strchr(raw_path, '?');
    if (query) *query++ = '\0';
    if (!strcmp(raw_path, "/ws")) {
        if (origin[0] && !origin_allowed(stream, origin)) {
            respond_cors(stream, c, origin, "403 Forbidden", "text/plain", "", 0);
            return;
        }
        char ws_proto[64] = "";
        if (!request_authorized(stream, head, query, ws_proto, sizeof ws_proto)) {
            respond_cors(stream, c, origin, "401 Unauthorized", "text/plain", "unauthorized", 12);
            return;
        }
        char upgrade[64], connection[128], key[64];
        if (!header(head, "Upgrade", upgrade, sizeof upgrade) ||
            strcasecmp(upgrade, "websocket") ||
            !header(head, "Connection", connection, sizeof connection) ||
            !contains_token(connection, "upgrade") ||
            !header(head, "Sec-WebSocket-Key", key, sizeof key)) {
            respond_cors(stream, c, origin, "400 Bad Request", "text/plain", "", 0);
            return;
        }
        char joined[128];
        int n = snprintf(joined, sizeof joined, "%s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", key);
        unsigned char digest[SHA_DIGEST_LENGTH];
        SHA1((const unsigned char *)joined, (size_t)n, digest);
        char accept[64];
        EVP_EncodeBlock((unsigned char *)accept, digest, SHA_DIGEST_LENGTH);
        char response[384];
        if (ws_proto[0]) {
            n = snprintf(response, sizeof response,
                         "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
                         "Connection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n"
                         "Sec-WebSocket-Protocol: %s\r\n\r\n",
                         accept, ws_proto);
        } else {
            n = snprintf(response, sizeof response,
                         "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
                         "Connection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n",
                         accept);
        }
        bytes_append(&c->out, response, (size_t)n);
        upgraded(stream, c);
        return;
    }
    if (!strcmp(raw_path, "/api/info")) {
        if (origin[0] && !origin_allowed(stream, origin)) {
            respond_cors(stream, c, origin, "403 Forbidden", "text/plain", "", 0);
            return;
        }
        handle_info(stream, c, origin, request_authorized(stream, head, query, NULL, 0));
        return;
    }
    if (!strcmp(raw_path, "/") || !strcmp(raw_path, "/index.html")) {
        respond_page(stream, c, origin, head_only);
        return;
    }
    if (!strcmp(raw_path, "/remote.js") || !strcmp(raw_path, "/embed.js")) {
        respond_http(stream, c, origin, "200 OK", "application/javascript; charset=utf-8", NULL,
                     remote_client_js, sizeof remote_client_js - 1, head_only);
        return;
    }
    if (!strcmp(raw_path, "/manifest.webmanifest")) {
        respond_manifest(stream, c, origin, head_only);
        return;
    }
    if (!strcmp(raw_path, "/sw.js")) {
        respond_http(stream, c, origin, "200 OK", "application/javascript; charset=utf-8",
                     "Service-Worker-Allowed: /\r\n", service_worker_js,
                     sizeof service_worker_js - 1, head_only);
        return;
    }
    bool small = !strcmp(raw_path, "/icon-192.png") || !strcmp(raw_path, "/apple-touch-icon.png");
    if (small || !strcmp(raw_path, "/icon-512.png")) {
        respond_icon(stream, c, origin, !small, head_only);
        return;
    }
    respond_cors(stream, c, origin, "404 Not Found", "text/plain", "", 0);
}

static float read_float(const uint8_t *p) {
    uint32_t bits = (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
    float value;
    memcpy(&value, &bits, sizeof value);
    return isfinite(value) ? value : 0;
}

static uint16_t read_u16(const uint8_t *p) {
    return (uint16_t)p[0] | (uint16_t)p[1] << 8;
}

static uint32_t read_u32(const uint8_t *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}

static void handle_input(struct stream *stream, struct client *c, const uint8_t *m, size_t length) {
    if (length < 12) return;
    struct stream_event event = {0};
    bool intentional = false;
    bool peer_changed = false;
    bool peer_immediate = false;
    /* Check whether another peer currently owns an active button/touch drag before mutating
     * this client's pressing state so a blocked click never stalls the active dragger. */
    bool other_pressing = false;
    for (int i = 0; i < stream->client_count; i++) {
        const struct client *o = &stream->clients[i];
        if (o != c && o->state == CLIENT_SOCKET && !o->dead && o->pressing) {
            other_pressing = true;
            break;
        }
    }

    switch (m[0]) {
    case INPUT_MOTION:
        event.type = STREAM_EVENT_MOTION;
        event.x = CLAMP(read_float(m + 4), 0, 1);
        event.y = CLAMP(read_float(m + 8), 0, 1);
        c->cursor_x = event.x;
        c->cursor_y = event.y;
        c->has_cursor = true;
        peer_changed = true;
        break;
    case INPUT_BUTTON:
        event.type = STREAM_EVENT_BUTTON;
        event.code = read_u32(m + 4);
        event.pressed = m[1];
        /* BTN_MOUSE to BTN_TASK. */
        if (event.code < 0x110 || event.code > 0x117) return;
        intentional = event.pressed;
        if (event.code == 0x110 && (!other_pressing || !event.pressed)) {
            c->pressing = event.pressed;
            peer_changed = true;
            peer_immediate = true;
        }
        break;
    case INPUT_SCROLL:
        event.type = STREAM_EVENT_SCROLL;
        event.discrete = m[1];
        event.dt_ms = read_u16(m + 2);
        event.dx = CLAMP(read_float(m + 4), -10000, 10000);
        event.dy = CLAMP(read_float(m + 8), -10000, 10000);
        intentional = event.dx != 0 || event.dy != 0;
        break;
    case INPUT_TOUCH:
        if (m[1] > STREAM_CANCEL) return;
        event.type = STREAM_EVENT_TOUCH;
        event.phase = m[1];
        event.touch_id = m[2];
        event.dt_ms = m[3];
        event.x = CLAMP(read_float(m + 4), 0, 1);
        event.y = CLAMP(read_float(m + 8), 0, 1);
        c->cursor_x = event.x;
        c->cursor_y = event.y;
        c->has_cursor = true;
        if (!other_pressing || (event.phase != STREAM_BEGIN && event.phase != STREAM_UPDATE)) {
            c->pressing = event.phase == STREAM_BEGIN || event.phase == STREAM_UPDATE;
        }
        peer_changed = true;
        peer_immediate = event.phase != STREAM_UPDATE;
        intentional = event.phase == STREAM_BEGIN;
        break;
    case INPUT_KEY:
        event.type = STREAM_EVENT_KEY;
        event.code = read_u32(m + 4);
        event.pressed = m[1];
        /* Keys, not buttons: below BTN_MISC, or KEY_OK and above. */
        if (event.code == 0 || (event.code >= 0x100 && event.code < 0x160) || event.code > 0x2ff)
            return;
        intentional = event.pressed;
        break;
    case INPUT_RELEASE:
        event.type = STREAM_EVENT_RELEASE;
        if (c->pressing) {
            c->pressing = false;
            peer_changed = true;
            peer_immediate = true;
        }
        break;
    case INPUT_SWIPE:
    case INPUT_PINCH:
        if (m[1] > STREAM_CANCEL || m[2] < 2 || m[2] > 5) return;
        event.phase = m[1];
        event.fingers = m[2];
        intentional = event.phase == STREAM_BEGIN;
        if (m[0] == INPUT_SWIPE) {
            event.type = STREAM_EVENT_SWIPE;
            event.dx = CLAMP(read_float(m + 4), -10000, 10000);
            event.dy = CLAMP(read_float(m + 8), -10000, 10000);
        } else {
            if (length < 20) return;
            event.type = STREAM_EVENT_PINCH;
            event.scale = CLAMP(read_float(m + 4), 0.01, 100);
            event.rotation = CLAMP(read_float(m + 8), -360, 360);
            event.dx = CLAMP(read_float(m + 12), -10000, 10000);
            event.dy = CLAMP(read_float(m + 16), -10000, 10000);
        }
        break;
    case INPUT_KEYFRAME: request_key(stream, false); return;
    default: return;
    }
    if (intentional) note_client_activity(stream, c);
    if (peer_changed) broadcast_peers(stream, peer_immediate);

    if (other_pressing && (event.type == STREAM_EVENT_MOTION || event.type == STREAM_EVENT_BUTTON ||
                           event.type == STREAM_EVENT_TOUCH))
        return;
    if (event.type == STREAM_EVENT_BUTTON && event.pressed && c->has_cursor) {
        post(stream, &(struct stream_event){
                         .type = STREAM_EVENT_MOTION,
                         .x = c->cursor_x,
                         .y = c->cursor_y,
                     });
    }
    post(stream, &event);
}

static void apply_client_quality(struct stream *stream, struct client *c,
                                 const struct json_value *root) {
    int64_t val = 0;
    if (json_integer(json_given(root, "maxWidth"), 320, 3840, &val)) c->max_width = (int)val;
    if (json_integer(json_given(root, "maxHeight"), 320, 2160, &val)) c->max_height = (int)val;
    if (json_integer(json_given(root, "fps"), 10, 240, &val)) c->fps = (int)val;
    if (json_integer(json_given(root, "bitrate"), 500, 40000, &val)) c->bitrate = (int)val;
    recompute_viewers_and_quality(stream);
}

static void handle_control(struct stream *stream, struct client *c, const uint8_t *m,
                           size_t length) {
    struct json_document doc = {0};
    char err[128];
    if (!json_parse((const char *)m, length, &doc, err, sizeof err) || !doc.root ||
        doc.root->type != JSON_OBJECT) {
        json_document_finish(&doc);
        return;
    }
    const struct json_value *type = json_given(doc.root, "type");
    if (!type || type->type != JSON_STRING) {
        json_document_finish(&doc);
        return;
    }
    if (json_is_string(type, "viewport")) {
        int64_t w = 0, h = 0;
        const struct json_value *sv = json_given(doc.root, "scale");
        double scale = sv && sv->type == JSON_NUMBER && isfinite(sv->number) ? sv->number : 1.0;
        if (json_integer(json_given(doc.root, "width"), 320, 3840, &w) &&
            json_integer(json_given(doc.root, "height"), 320, 2160, &h)) {
            c->wanted_width = (int)w;
            c->wanted_height = (int)h;
            c->wanted_scale = CLAMP(scale, 1.0, 3.0);
            c->wants_resize = true;
            ensure_controller(stream);
            if (stream->size_owner_id != 0) {
                if (c->id == stream->size_owner_id) maybe_apply_resize(stream, c);
            } else if (c->id == stream->controller_id) {
                maybe_apply_resize(stream, c);
            }
        } else {
            c->wants_resize = false;
        }
        apply_client_quality(stream, c, doc.root);
    } else if (json_is_string(type, "quality")) {
        apply_client_quality(stream, c, doc.root);
    } else if (json_is_string(type, "lockSize")) {
        const struct json_value *ov = json_given(doc.root, "ownerId");
        int64_t owner_val = 0;
        if (ov && json_integer(ov, 0, UINT32_MAX, &owner_val)) {
            uint32_t next_owner = (uint32_t)owner_val;
            struct client *owner = next_owner ? find_client_by_id(stream, next_owner) : NULL;
            if (next_owner && !owner) next_owner = 0;
            stream->size_owner_id = next_owner;
            stream->size_locked = false;
            if (owner) {
                maybe_apply_resize(stream, owner);
            } else {
                struct client *ctrl = find_client_by_id(stream, stream->controller_id);
                if (ctrl) maybe_apply_resize(stream, ctrl);
            }
            send_session(stream, NULL);
        } else {
            const struct json_value *lv = json_given(doc.root, "locked");
            bool locked = lv && lv->type == JSON_TRUE;
            if (locked != stream->size_locked || stream->size_owner_id != 0) {
                stream->size_locked = locked;
                stream->size_owner_id = 0;
                if (!locked) {
                    struct client *ctrl = find_client_by_id(stream, stream->controller_id);
                    if (ctrl) maybe_apply_resize(stream, ctrl);
                }
                send_session(stream, NULL);
            }
        }
    } else if (json_is_string(type, "text")) {
        const struct json_value *tv = json_given(doc.root, "text");
        if (tv && tv->type == JSON_STRING && tv->string.length > 0 && tv->string.length <= 4096) {
            note_client_activity(stream, c);
            char *copy = xmalloc(tv->string.length + 1);
            memcpy(copy, tv->string.chars, tv->string.length);
            copy[tv->string.length] = '\0';
            post(stream, &(struct stream_event){.type = STREAM_EVENT_TEXT,
                                                .text = copy,
                                                .text_length = tv->string.length});
        }
    } else if (json_is_string(type, "output")) {
        const struct json_value *nv = json_given(doc.root, "name");
        if (nv && nv->type == JSON_STRING && nv->string.length > 0) {
            struct stream_event ev = {.type = STREAM_EVENT_OUTPUT};
            size_t len = MIN(nv->string.length, sizeof ev.name - 1);
            memcpy(ev.name, nv->string.chars, len);
            ev.name[len] = '\0';
            post(stream, &ev);
        }
    } else if (json_is_string(type, "clipboard")) {
        const struct json_value *tv = json_given(doc.root, "text");
        if (tv && tv->type == JSON_STRING && tv->string.length <= 65536) {
            char *copy = xmalloc(tv->string.length + 1);
            memcpy(copy, tv->string.chars, tv->string.length);
            copy[tv->string.length] = '\0';
            post(stream, &(struct stream_event){.type = STREAM_EVENT_CLIPBOARD,
                                                .text = copy,
                                                .text_length = tv->string.length});
        }
    } else if (json_is_string(type, "pause")) {
        const struct json_value *pv = json_given(doc.root, "paused");
        bool paused = pv && pv->type == JSON_TRUE;
        if (paused != c->paused) {
            c->paused = paused;
            if (!paused) {
                c->needs_key = true;
                request_key(stream, true);
            }
            recompute_viewers_and_quality(stream);
        }
    } else if (json_is_string(type, "presence")) {
        const struct json_value *nv = json_given(doc.root, "name");
        if (nv && nv->type == JSON_STRING && nv->string.length > 0) {
            size_t len = MIN(nv->string.length, sizeof c->name - 1);
            memcpy(c->name, nv->string.chars, len);
            c->name[len] = '\0';
        }
        const struct json_value *cv = json_given(doc.root, "color");
        if (cv && cv->type == JSON_STRING && cv->string.length >= 4 &&
            cv->string.length < sizeof c->color && cv->string.chars[0] == '#') {
            memcpy(c->color, cv->string.chars, cv->string.length);
            c->color[cv->string.length] = '\0';
        }
        broadcast_peers(stream, true);
    } else if (json_is_string(type, "viewer")) {
        bool changed = false;
        const struct json_value *pv = json_given(doc.root, "posture");
        if (pv && pv->type == JSON_STRING) {
            const char *valid = NULL;
            if (json_is_string(pv, "desktop")) valid = "desktop";
            else if (json_is_string(pv, "mobile-cover")) valid = "mobile-cover";
            else if (json_is_string(pv, "mobile-unfolded")) valid = "mobile-unfolded";
            else if (json_is_string(pv, "fold-tabletop")) valid = "fold-tabletop";
            else if (json_is_string(pv, "fold-book")) valid = "fold-book";
            if (valid && strcmp(c->posture, valid)) {
                snprintf(c->posture, sizeof c->posture, "%s", valid);
                changed = true;
            }
        }
        const struct json_value *tm = json_given(doc.root, "touchMode");
        if (tm && tm->type == JSON_STRING) {
            const char *valid = NULL;
            if (json_is_string(tm, "direct")) valid = "direct";
            else if (json_is_string(tm, "trackpad")) valid = "trackpad";
            if (valid && strcmp(c->touch_mode, valid)) {
                snprintf(c->touch_mode, sizeof c->touch_mode, "%s", valid);
                changed = true;
            }
        }
        const struct json_value *cv = json_given(doc.root, "compact");
        if (cv && (cv->type == JSON_TRUE || cv->type == JSON_FALSE)) {
            bool val = cv->type == JSON_TRUE;
            if (c->compact != val) {
                c->compact = val;
                changed = true;
            }
        }
        const struct json_value *ko = json_given(doc.root, "keyboardOpen");
        if (ko && (ko->type == JSON_TRUE || ko->type == JSON_FALSE)) {
            bool val = ko->type == JSON_TRUE;
            if (c->keyboard_open != val) {
                c->keyboard_open = val;
                changed = true;
            }
        }
        int64_t iv = 0;
        if (json_integer(json_given(doc.root, "keyboardHeight"), 0, 4096, &iv)) {
            if (c->keyboard_height != (int)iv) {
                c->keyboard_height = (int)iv;
                changed = true;
            }
        }
        if (json_integer(json_given(doc.root, "foldSplitY"), 0, 4096, &iv)) {
            if (c->fold_split_y != (int)iv) {
                c->fold_split_y = (int)iv;
                changed = true;
            }
        }
        if (changed) broadcast_peers(stream, true);
    }
    json_document_finish(&doc);
}

/* Take whole WebSocket messages from the viewer's input. */
static void read_messages(struct stream *stream, struct client *c) {
    for (;;) {
        const uint8_t *p = c->in.data + c->in.offset;
        size_t available = bytes_pending(&c->in);
        if (available < 2) return;
        uint8_t opcode = p[0] & 0x0f;
        bool masked = p[1] & 0x80;
        uint64_t length = p[1] & 0x7f;
        size_t head = 2;
        if (length == 126) {
            if (available < 4) return;
            length = (uint64_t)p[2] << 8 | p[3];
            head = 4;
        } else if (length == 127) {
            if (available < 10) return;
            length = 0;
            for (int i = 0; i < 8; i++) length = length << 8 | p[2 + i];
            head = 10;
        }
        /* Viewers mask what they send, and send nothing large. */
        if (!masked || length > MAX_MESSAGE) {
            c->dead = true;
            return;
        }
        if (available < head + 4 + length) return;
        uint8_t stack_buf[4096];
        uint8_t *message = length <= sizeof stack_buf ? stack_buf : xmalloc((size_t)length);
        const uint8_t *mask = p + head;
        for (size_t i = 0; i < length; i++) message[i] = p[head + 4 + i] ^ mask[i & 3];
        bytes_consume(&c->in, head + 4 + (size_t)length);
        switch (opcode) {
        case 0x1: handle_control(stream, c, message, (size_t)length); break;
        case 0x2:
            if (length >= 8 && message[0] == INPUT_PING) {
                char pong[64];
                snprintf(pong, sizeof pong, "{\"type\":\"pong\",\"id\":%u}", read_u32(message + 4));
                send_text(c, pong);
            } else {
                handle_input(stream, c, message, (size_t)length);
            }
            break;
        case 0x8:
            send_frame(c, 0x8, message, MIN((size_t)length, 2));
            c->close_after_flush = true;
            if (message != stack_buf) free(message);
            return;
        case 0x9: send_frame(c, 0xA, message, (size_t)length); break;
        default: break;
        }
        if (message != stack_buf) free(message);
    }
}

static void client_readable(struct stream *stream, struct client *c) {
    if (c->state == CLIENT_NEW) {
        /* A TLS handshake starts with a handshake record; anything else is plain HTTP. */
        uint8_t first;
        ssize_t n = recv(c->fd, &first, 1, MSG_PEEK);
        if (n == 0 || (n < 0 && errno != EAGAIN && errno != EWOULDBLOCK)) {
            c->dead = true;
            return;
        }
        if (n < 0) return;
        if (first == 0x16) {
            if (!stream->tls || !(c->ssl = SSL_new(stream->tls))) {
                c->dead = true;
                return;
            }
            SSL_set_fd(c->ssl, c->fd);
            SSL_set_accept_state(c->ssl);
        }
        c->state = CLIENT_HTTP;
    }
    uint8_t buffer[16384];
    for (;;) {
        ssize_t n = client_read(c, buffer, sizeof buffer);
        if (n == -1) break;
        if (n <= 0) {
            c->dead = true;
            return;
        }
        c->last_rx = now_seconds();
        if (c->close_after_flush) continue;
        bytes_append(&c->in, buffer, (size_t)n);
        if (c->state == CLIENT_HTTP) {
            if (bytes_pending(&c->in) > MAX_REQUEST) {
                c->dead = true;
                return;
            }
            uint8_t zero = 0;
            bytes_append(&c->in, &zero, 1);
            c->in.length--;
            char *head = (char *)c->in.data + c->in.offset;
            char *end = strstr(head, "\r\n\r\n");
            if (!end) continue;
            end[2] = '\0';
            size_t used = (size_t)(end + 4 - head);
            handle_request(stream, c, head);
            bytes_consume(&c->in, used);
        }
        if (c->state == CLIENT_SOCKET) read_messages(stream, c);
        if (c->dead) return;
    }
}

static void drop(struct stream *stream, struct client *c) {
    bool was_socket = c->state == CLIENT_SOCKET;
    if (was_socket) stream->viewers--;
    if (c->ssl) SSL_free(c->ssl);
    close(c->fd);
    free(c->in.data);
    free(c->out.data);
    *c = stream->clients[--stream->client_count];
    stream->clients[stream->client_count] = (struct client){0};
    if (was_socket) {
        post(stream, &(struct stream_event){.type = STREAM_EVENT_RELEASE});
        recompute_viewers_and_quality(stream);
        wlr_log(WLR_INFO, "remote: a viewer left (%d watching, %d active)", stream->viewers,
                stream->active_viewers);
    }
}

static void accept_clients(struct stream *stream) {
    for (;;) {
        int fd = accept4(stream->listen_fd, NULL, NULL, SOCK_NONBLOCK | SOCK_CLOEXEC);
        if (fd < 0) return;
        if (stream->client_count == MAX_CLIENTS) {
            close(fd);
            continue;
        }
        int one = 1, unsent = UNSENT_LIMIT;
        setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
        setsockopt(fd, IPPROTO_TCP, TCP_NOTSENT_LOWAT, &unsent, sizeof unsent);
#ifdef TCP_USER_TIMEOUT
        int timeout_ms = 10000;
        setsockopt(fd, IPPROTO_TCP, TCP_USER_TIMEOUT, &timeout_ms, sizeof timeout_ms);
#endif
        stream->clients[stream->client_count++] = (struct client){
            .fd = fd,
            .last_rx = now_seconds(),
        };
    }
}

static size_t client_queued_bytes(const struct client *c) {
    size_t queued = bytes_pending(&c->out);
    int outq = 0;
    if (ioctl(c->fd, TIOCOUTQ, &outq) == 0 && outq > 0) queued += (size_t)outq;
    return queued;
}

/* Encoding. */

static const char *const candidates[] = {
    "h264_vaapi", "h264_nvenc", "h264_v4l2m2m", "libx264", "libopenh264",
};
#define CANDIDATES (int)(sizeof candidates / sizeof *candidates)

static void close_encoder(struct stream *stream, struct encoder *e) {
    if (!e) return;
    avcodec_free_context(&e->context);
    av_buffer_unref(&e->frames);
    av_buffer_unref(&e->device);
    av_frame_free(&e->frame);
    av_frame_free(&e->hardware);
    av_packet_free(&e->packet);
    sws_freeContext(e->scale);
    if (e->hw_pool) {
        pthread_mutex_lock(&stream->lock);
        struct hw_pool *dead = hw_pool_unref_locked(e->hw_pool);
        pthread_mutex_unlock(&stream->lock);
        hw_pool_destroy(dead);
    }
    free(e);
}

static void release_work_hw(struct stream *stream) {
    if (!stream->work_hw_pool) return;
    pthread_mutex_lock(&stream->lock);
    if (stream->work_hw_slot >= 0 && stream->work_hw_slot < STREAM_HW_SLOTS)
        stream->work_hw_pool->in_use_mask &= ~(1u << stream->work_hw_slot);
    struct hw_pool *dead = hw_pool_unref_locked(stream->work_hw_pool);
    pthread_mutex_unlock(&stream->lock);
    stream->work_hw_pool = NULL;
    stream->work_hw_slot = -1;
    stream->work_is_hw = false;
    hw_pool_destroy(dead);
}

/* The software format NAME takes frames in: NV12 if it can, else planar 4:2:0. */
static enum AVPixelFormat input_format(const AVCodec *codec) {
    const void *formats = NULL;
    int count = 0;
    if (avcodec_get_supported_config(NULL, codec, AV_CODEC_CONFIG_PIX_FORMAT, 0, &formats, &count) <
            0 ||
        !formats)
        return AV_PIX_FMT_YUV420P;
    const enum AVPixelFormat *list = formats;
    for (int i = 0; i < count; i++) {
        if (list[i] == AV_PIX_FMT_NV12) return AV_PIX_FMT_NV12;
    }
    return AV_PIX_FMT_YUV420P;
}

static void populate_encoder_options(const char *name, AVCodecContext *c, AVDictionary **options) {
    if (!strcmp(name, "h264_vaapi")) {
        av_dict_set(options, "async_depth", "1", 0);
        av_dict_set(options, "rc_mode", "CBR", 0);
    } else if (!strcmp(name, "h264_nvenc")) {
        av_dict_set(options, "preset", "p1", 0);
        av_dict_set(options, "tune", "ull", 0);
        av_dict_set(options, "zerolatency", "1", 0);
        av_dict_set(options, "rc", "cbr", 0);
        av_dict_set(options, "delay", "0", 0);
    } else if (!strcmp(name, "libx264")) {
        av_dict_set(options, "preset", "ultrafast", 0);
        av_dict_set(options, "tune", "zerolatency", 0);
        long cores = sysconf(_SC_NPROCESSORS_ONLN);
        c->thread_count = (int)CLAMP(cores / 2, 1, 8);
    } else if (!strcmp(name, "h264_v4l2m2m")) {
        av_dict_set(options, "num_output_buffers", "2", 0);
        av_dict_set(options, "num_capture_buffers", "4", 0);
    }
}

static bool init_encoder_context(struct encoder *e, const AVCodec *codec, int width, int height,
                                 int target_fps, int bitrate, enum AVPixelFormat software,
                                 int profile, int level) {
    AVCodecContext *c = e->context = avcodec_alloc_context3(codec);
    if (!c) return false;
    c->width = width;
    c->height = height;
    c->time_base = (AVRational){1, 1000};
    c->framerate = (AVRational){target_fps, 1};
    /* Keyframes when a viewer needs one; between, one every ten seconds. */
    c->gop_size = target_fps * 10;
    c->max_b_frames = 0;
    c->flags |= AV_CODEC_FLAG_LOW_DELAY;
    c->bit_rate = bitrate;
    c->rc_max_rate = bitrate;
    c->rc_buffer_size = bitrate / 4;
    c->profile = profile;
    c->level = level;
    c->color_range = AVCOL_RANGE_MPEG;
    c->colorspace = AVCOL_SPC_BT709;
    c->color_primaries = AVCOL_PRI_BT709;
    c->color_trc = AVCOL_TRC_BT709;
    if (!strcmp(e->name, "h264_vaapi")) {
        c->hw_frames_ctx = av_buffer_ref(e->frames);
        c->pix_fmt = AV_PIX_FMT_VAAPI;
    } else {
        c->pix_fmt = software;
    }
    AVDictionary *options = NULL;
    populate_encoder_options(e->name, c, &options);
    int error = avcodec_open2(c, codec, &options);
    av_dict_free(&options);
    if (error < 0) {
        if (profile == AV_PROFILE_UNKNOWN && level == AV_LEVEL_UNKNOWN) {
            char reason[128];
            av_strerror(error, reason, sizeof reason);
            wlr_log(WLR_INFO, "remote: %s cannot encode %dx%d: %s", e->name, width, height, reason);
        }
        avcodec_free_context(&e->context);
        return false;
    }
    return true;
}

static struct encoder *open_encoder(struct stream *stream, int index, int width, int height,
                                    int target_kbps) {
    const char *name = candidates[index];
    const AVCodec *codec = avcodec_find_encoder_by_name(name);
    if (!codec) return NULL;
    struct encoder *e = xcalloc(1, sizeof *e);
    e->name = name;
    e->width = width;
    e->height = height;
    int req_bitrate = stream->effective_bitrate > 0 ? stream->effective_bitrate : stream->bitrate;
    int target_fps = CLAMP(stream->effective_fps > 0 ? stream->effective_fps : stream->fps, 1, 240);
    e->requested_bitrate = req_bitrate;
    e->actual_bitrate_kbps = target_kbps;
    e->fps = target_fps;
    e->last_pts = -1;
    int bitrate = target_kbps * 1000;
    enum AVPixelFormat software = input_format(codec);
    bool vaapi = !strcmp(name, "h264_vaapi");
    if (vaapi) {
        software = AV_PIX_FMT_NV12;
        if (stream->work_is_hw && stream->work_hw_pool && stream->work_hw_pool->width == width &&
            stream->work_hw_pool->height == height) {
            pthread_mutex_lock(&stream->hw_lock);
            if (stream->vaapi_device) e->device = av_buffer_ref(stream->vaapi_device);
            pthread_mutex_unlock(&stream->hw_lock);
            if (!e->device) goto fail;
            e->frames = av_buffer_ref(stream->work_hw_pool->frames_ctx);
            if (!e->frames) goto fail;
            pthread_mutex_lock(&stream->lock);
            stream->work_hw_pool->refs++;
            e->hw_pool = stream->work_hw_pool;
            pthread_mutex_unlock(&stream->lock);
            e->zero_copy = true;
        } else {
            const char *node = stream->drm_node[0] ? stream->drm_node : NULL;
            pthread_mutex_lock(&stream->hw_lock);
            if (stream->vaapi_device) e->device = av_buffer_ref(stream->vaapi_device);
            pthread_mutex_unlock(&stream->hw_lock);
            if (!e->device &&
                av_hwdevice_ctx_create(&e->device, AV_HWDEVICE_TYPE_VAAPI, node, NULL, 0) < 0) {
                wlr_log(WLR_INFO, "remote: no VA-API device for %s", name);
                goto fail;
            }
            e->frames = av_hwframe_ctx_alloc(e->device);
            AVHWFramesContext *frames = (AVHWFramesContext *)e->frames->data;
            frames->format = AV_PIX_FMT_VAAPI;
            frames->sw_format = AV_PIX_FMT_NV12;
            frames->width = width;
            frames->height = height;
            frames->initial_pool_size = 4;
            if (av_hwframe_ctx_init(e->frames) < 0) goto fail;
        }
    }
    /* Prefer Constrained Baseline Level 4.2 (avc1.42e02a) for universal mobile MediaCodec HW
     * decoding, falling back gracefully if an encoder requires higher level or auto profile. */
    if (!init_encoder_context(e, codec, width, height, target_fps, bitrate, software,
                              AV_PROFILE_H264_CONSTRAINED_BASELINE, 42) &&
        !init_encoder_context(e, codec, width, height, target_fps, bitrate, software,
                              AV_PROFILE_H264_CONSTRAINED_BASELINE, AV_LEVEL_UNKNOWN) &&
        !init_encoder_context(e, codec, width, height, target_fps, bitrate, software,
                              AV_PROFILE_UNKNOWN, AV_LEVEL_UNKNOWN)) {
        goto fail;
    }
    AVCodecContext *c = e->context;
    if (!e->zero_copy) {
        e->frame = av_frame_alloc();
        e->frame->format = software;
        e->frame->width = width;
        e->frame->height = height;
        e->frame->color_range = AVCOL_RANGE_MPEG;
        e->frame->colorspace = AVCOL_SPC_BT709;
        e->frame->color_primaries = AVCOL_PRI_BT709;
        e->frame->color_trc = AVCOL_TRC_BT709;
        if (av_frame_get_buffer(e->frame, 0) < 0) goto fail;
        if (vaapi) e->hardware = av_frame_alloc();
    }
    e->packet = av_packet_alloc();
    e->input = -1;
    if (c->extradata_size > 0 && (size_t)c->extradata_size <= sizeof e->headers &&
        c->extradata[0] == 0) {
        memcpy(e->headers, c->extradata, (size_t)c->extradata_size);
        e->headers_length = (size_t)c->extradata_size;
    }
    stream->last_bitrate_change_at = now_seconds();
    return e;
fail:
    close_encoder(stream, e);
    return NULL;
}

/* Start codes and NAL units in Annex B. */
static const uint8_t *next_nal(const uint8_t *p, const uint8_t *end, size_t *code_length) {
    for (; p + 3 <= end; p++) {
        if (p[0] == 0 && p[1] == 0) {
            if (p[2] == 1) {
                *code_length = 3;
                return p;
            }
            if (p + 4 <= end && p[2] == 0 && p[3] == 1) {
                *code_length = 4;
                return p;
            }
        }
    }
    return end;
}

/* Note parameter sets in DATA; whether it holds an SPS and an IDR slice. */
static void scan_packet(struct encoder *e, const uint8_t *data, size_t length, bool *has_sps,
                        bool *has_idr) {
    const uint8_t *end = data + length;
    size_t code;
    const uint8_t *nal = next_nal(data, end, &code);
    size_t headers = 0;
    uint8_t found[sizeof e->headers];
    *has_sps = *has_idr = false;
    while (nal < end) {
        const uint8_t *body = nal + code;
        size_t next_code;
        const uint8_t *next = next_nal(body, end, &next_code);
        int type = body < end ? body[0] & 0x1f : 0;
        if (type == 5) *has_idr = true;
        if (type == 7 || type == 8) {
            if (type == 7) {
                *has_sps = true;
                if (body + 4 <= end)
                    snprintf(e->codec, sizeof e->codec, "avc1.%02x%02x%02x", body[1], body[2],
                             body[3]);
            }
            size_t size = (size_t)(next - nal);
            if (headers + size <= sizeof found) {
                memcpy(found + headers, nal, size);
                headers += size;
            }
        }
        nal = next;
        code = next_code;
    }
    if (*has_sps && headers) {
        memcpy(e->headers, found, headers);
        e->headers_length = headers;
    }
}

static const struct stream_output_info *find_active_output(const struct stream *stream) {
    for (int i = 0; i < stream->output_count; i++) {
        if (!strcmp(stream->outputs[i].name, stream->active_output)) return &stream->outputs[i];
    }
    return stream->output_count > 0 ? &stream->outputs[0] : NULL;
}

static void deliver(struct stream *stream, struct encoder *e, const AVPacket *packet) {
    bool has_sps, has_idr;
    scan_packet(e, packet->data, (size_t)packet->size, &has_sps, &has_idr);
    bool key = (packet->flags & AV_PKT_FLAG_KEY) || has_idr;
    if (!e->codec[0] && e->headers_length) {
        bool ignored_sps, ignored_idr;
        scan_packet(e, e->headers, e->headers_length, &ignored_sps, &ignored_idr);
    }
    if (key && e->codec[0]) {
        const struct stream_output_info *out_info = find_active_output(stream);
        struct strbuf cfg;
        strbuf_init(&cfg);
        struct json_writer w;
        json_writer_init(&w, &cfg);
        json_object_begin(&w);
        json_key(&w, "type");
        json_string(&w, "config");
        json_key(&w, "codec");
        json_string(&w, e->codec);
        json_key(&w, "width");
        json_int(&w, e->width);
        json_key(&w, "height");
        json_int(&w, e->height);
        json_key(&w, "encoder");
        json_string(&w, e->name);
        json_key(&w, "zeroCopy");
        json_bool(&w, e->zero_copy);
        json_key(&w, "fps");
        json_int(&w, e->fps);
        json_key(&w, "bitrate");
        json_int(&w, e->context->bit_rate / 1000);
        if (out_info) {
            json_key(&w, "output");
            json_string(&w, out_info->name);
            json_key(&w, "logicalWidth");
            json_int(&w, out_info->width);
            json_key(&w, "logicalHeight");
            json_int(&w, out_info->height);
            json_key(&w, "scale");
            json_number(&w, out_info->scale);
            json_key(&w, "resizable");
            json_bool(&w, out_info->resizable);
        }
        json_object_end(&w);
        if (strcmp(cfg.data, stream->config)) {
            char sig[96];
            snprintf(sig, sizeof sig, "%s:%dx%d", e->codec, e->width, e->height);
            bool decoder_changed = strcmp(sig, stream->decoder_sig) != 0;
            snprintf(stream->config, sizeof stream->config, "%s", cfg.data);
            if (decoder_changed) {
                snprintf(stream->decoder_sig, sizeof stream->decoder_sig, "%s", sig);
                stream->generation++;
            } else {
                /* Metadata-only change (e.g. bitrate/fps/scale): update live viewers without
                 * bumping decoder generation or dropping delta frames. */
                for (int i = 0; i < stream->client_count; i++) {
                    struct client *c = &stream->clients[i];
                    if (c->state == CLIENT_SOCKET && !c->dead && !c->close_after_flush &&
                        !c->paused && c->generation == stream->generation) {
                        send_text(c, stream->config);
                    }
                }
            }
            pthread_mutex_lock(&stream->lock);
            snprintf(stream->info_encoder, sizeof stream->info_encoder, "%s", e->name);
            snprintf(stream->info_codec, sizeof stream->info_codec, "%s", e->codec);
            stream->info_width = e->width;
            stream->info_height = e->height;
            stream->info_zero_copy = e->zero_copy;
            pthread_mutex_unlock(&stream->lock);
        }
        strbuf_finish(&cfg);
    }
    bool prepend = key && !has_sps && e->headers_length;
    size_t length = 12 + (prepend ? e->headers_length : 0) + (size_t)packet->size;
    uint8_t *message = xmalloc(length);
    message[0] = 1;
    message[1] = key;
    /* A keyframe the viewer waited for on a still screen repeats an old frame: no server time. */
    double held = stream->work_at > 0 ? 1e4 * (now_seconds() - stream->work_at) : 0;
    uint16_t server = (uint16_t)CLAMP(held, 0, 65535);
    message[2] = (uint8_t)server;
    message[3] = (uint8_t)(server >> 8);
    double ms = 1000 * (now_seconds() - stream->started_at);
    memcpy(message + 4, &ms, sizeof ms);
    size_t at = 12;
    if (prepend) {
        memcpy(message + at, e->headers, e->headers_length);
        at += e->headers_length;
    }
    memcpy(message + at, packet->data, (size_t)packet->size);
    /* BACKLOG_SECONDS of video at the target rate, in bytes: how much a viewer may have queued. */
    size_t backlog = MAX((size_t)32768, (size_t)(BACKLOG_SECONDS * e->context->bit_rate / 8));
    bool congested = false, heavy_queue = false;
    for (int i = 0; i < stream->client_count; i++) {
        struct client *c = &stream->clients[i];
        if (c->state != CLIENT_SOCKET || c->dead || c->close_after_flush || c->paused) continue;
        size_t queued = client_queued_bytes(c);
        if (queued > (backlog * 7) / 10) heavy_queue = true;
        if (!key) {
            if (c->needs_key || c->generation != stream->generation) continue;
            if (queued > backlog) {
                /* Behind: skip to the next keyframe rather than fall further back. */
                c->needs_key = true;
                request_key(stream, false);
                congested = true;
                continue;
            }
        } else {
            if (queued > backlog + length) {
                c->needs_key = true;
                request_key(stream, false);
                congested = true;
                continue;
            }
            if (c->generation != stream->generation) {
                send_text(c, stream->config);
                c->generation = stream->generation;
            }
            c->needs_key = false;
        }
        send_frame(c, 0x2, message, length);
    }
    double now = now_seconds();
    if (congested || heavy_queue) {
        if (now - stream->last_congestion_at >= 2.0) {
            double factor = congested ? 0.72 : 0.85;
            stream->adaptive_scale = MAX(0.30, stream->adaptive_scale * factor);
            stream->last_congestion_at = now;
            stream->last_recovery_at = now;
        }
    } else if (stream->adaptive_scale < 0.999 && now - stream->last_recovery_at >= 4.5 &&
               now - stream->last_congestion_at >= 4.5) {
        stream->adaptive_scale = MIN(1.0, stream->adaptive_scale + 0.12);
        stream->last_recovery_at = now;
    }
    free(message);
}

/* Put the work frame, in whatever format it came, into the encoder's input frame. */
static bool fill_frame(struct stream *stream, struct encoder *e) {
    enum stream_format input = stream->work_format;
    int width = e->width, height = e->height;
    const uint8_t *source[4] = {0};
    int stride[4] = {0};
    if (input == STREAM_I420) {
        source[0] = stream->work;
        source[1] = source[0] + (size_t)width * height;
        source[2] = source[1] + (size_t)width * height / 4;
        stride[0] = width;
        stride[1] = stride[2] = width / 2;
    } else {
        source[0] = stream->work;
        stride[0] = width * 4;
    }
    enum AVPixelFormat from = input == STREAM_I420 ? AV_PIX_FMT_YUV420P : AV_PIX_FMT_RGBA;
    if (from == e->frame->format) {
        av_image_copy2(e->frame->data, e->frame->linesize, (uint8_t *const *)source, stride, from,
                       width, height);
        return true;
    }
    if (e->input != input) {
        sws_freeContext(e->scale);
        e->scale = sws_getContext(width, height, from, width, height, e->frame->format, SWS_POINT,
                                  NULL, NULL, NULL);
        if (!e->scale) return false;
        /* Limited-range BT.709, as the stream says. */
        const int *bt709 = sws_getCoefficients(SWS_CS_ITU709);
        sws_setColorspaceDetails(e->scale, bt709, input == STREAM_RGBA, bt709, 0, 0, 1 << 16,
                                 1 << 16);
        e->input = input;
    }
    sws_scale(e->scale, source, stride, 0, height, e->frame->data, e->frame->linesize);
    return true;
}

static bool encode(struct stream *stream, bool force_key) {
    struct encoder *e = stream->encoder;
    int64_t pts = (int64_t)(1000 * (now_seconds() - stream->started_at));
    e->last_pts = pts = MAX(pts, e->last_pts + 1);
    AVFrame *frame = NULL;
    if (stream->work_is_hw && e->zero_copy && e->hw_pool == stream->work_hw_pool &&
        stream->work_hw_slot >= 0 && stream->work_hw_slot < STREAM_HW_SLOTS) {
        frame = stream->work_hw_pool->va_frames[stream->work_hw_slot];
    } else {
        if (!e->frame || av_frame_make_writable(e->frame) < 0 || !fill_frame(stream, e)) return false;
        frame = e->frame;
        if (e->hardware) {
            av_frame_unref(e->hardware);
            if (av_hwframe_get_buffer(e->frames, e->hardware, 0) < 0 ||
                av_hwframe_transfer_data(e->hardware, e->frame, 0) < 0)
                return false;
            frame = e->hardware;
        }
    }
    frame->pts = pts;
    frame->pict_type = force_key ? AV_PICTURE_TYPE_I : AV_PICTURE_TYPE_NONE;
    if (force_key) frame->flags |= AV_FRAME_FLAG_KEY;
    else frame->flags &= ~AV_FRAME_FLAG_KEY;
    int error = avcodec_send_frame(e->context, frame);
    if (error < 0) {
        char reason[128];
        av_strerror(error, reason, sizeof reason);
        wlr_log(WLR_ERROR, "remote: %s failed: %s", e->name, reason);
        return false;
    }
    while ((error = avcodec_receive_packet(e->context, e->packet)) == 0) {
        deliver(stream, e, e->packet);
        av_packet_unref(e->packet);
    }
    return error == AVERROR(EAGAIN) || error == AVERROR_EOF;
}

/* Encode the newest frame, opening an encoder for its size first if needed. */
static void encode_current(struct stream *stream) {
    if (!stream->have_frame || stream->active_viewers == 0) return;
    int width = stream->work_width, height = stream->work_height;
    int req_bitrate = stream->effective_bitrate > 0 ? stream->effective_bitrate : stream->bitrate;
    int target_fps = CLAMP(stream->effective_fps > 0 ? stream->effective_fps : stream->fps, 1, 240);
    int base_kbps = req_bitrate > 0
                        ? req_bitrate
                        : (int)CLAMP((double)width * height * target_fps / 12000.0, 2000, 40000);
    double scale = CLAMP(stream->adaptive_scale > 0 ? stream->adaptive_scale : 1.0, 0.30, 1.0);
    int target_kbps = CLAMP((int)lround(base_kbps * scale), 600, 40000);
    struct encoder *e = stream->encoder;
    bool need_reopen = false;
    if (e) {
        if (e->width != width || e->height != height || e->fps != target_fps) {
            need_reopen = true;
        } else if (stream->work_is_hw && (!e->zero_copy || e->hw_pool != stream->work_hw_pool)) {
            need_reopen = true;
        } else if (!stream->work_is_hw && e->zero_copy) {
            need_reopen = true;
        } else {
            int diff = abs(target_kbps - e->actual_bitrate_kbps);
            double since = now_seconds() - stream->last_bitrate_change_at;
            bool sharp_drop =
                target_kbps < e->actual_bitrate_kbps && diff >= MAX(300, e->actual_bitrate_kbps / 4);
            bool meaningful = diff >= MAX(250, e->actual_bitrate_kbps / 6);
            if ((sharp_drop && since >= 1.5) || (meaningful && since >= 2.5)) {
                need_reopen = true;
            }
        }
    }
    if (need_reopen) {
        close_encoder(stream, e);
        stream->encoder = e = NULL;
    }
    const char *forced = getenv("PROSCENIUM_REMOTE_ENCODER");
    for (;;) {
        if (!stream->encoder) {
            for (int i = 0; i < CANDIDATES && !stream->encoder; i++) {
                if (stream->failed & (1u << i)) continue;
                if (forced && *forced && strcmp(forced, candidates[i])) continue;
                /* Zero-copy frames hold VA-API surfaces; only h264_vaapi can consume them directly. */
                if (stream->work_is_hw && strcmp(candidates[i], "h264_vaapi")) continue;
                stream->encoder = open_encoder(stream, i, width, height, target_kbps);
                if (!stream->encoder) {
                    stream->failed |= 1u << i;
                } else {
                    wlr_log(WLR_INFO, "remote: encoding %dx%d @ %d kbps with %s%s", width, height,
                            target_kbps, candidates[i],
                            stream->encoder->zero_copy ? " (zero-copy DMA-BUF)" : "");
                }
            }
            if (!stream->encoder) {
                if (stream->work_is_hw) {
                    /* VA-API could not encode the zero-copy pool: signal remote.c to fall back cleanly. */
                    pthread_mutex_lock(&stream->lock);
                    stream->vaapi_failed = true;
                    pthread_mutex_unlock(&stream->lock);
                    release_work_hw(stream);
                    stream->have_frame = false;
                    return;
                }
                if (!(stream->failed & (1u << 31)))
                    wlr_log(WLR_ERROR, "remote: no H.264 encoder works%s%s",
                            forced ? " of PROSCENIUM_REMOTE_ENCODER=" : "", forced ? forced : "");
                stream->failed |= 1u << 31;
                return;
            }
            /* A new encoder starts with a keyframe for everyone. */
            request_key(stream, true);
        }
        bool key = key_due(stream);
        if (key) {
            stream->key_wanted = false;
            stream->key_at = now_seconds();
        }
        if (encode(stream, key)) return;
        /* It broke while encoding: the next one takes over. */
        bool was_vaapi = !strcmp(stream->encoder->name, "h264_vaapi");
        for (int i = 0; i < CANDIDATES; i++) {
            if (candidates[i] == stream->encoder->name) stream->failed |= 1u << i;
        }
        close_encoder(stream, stream->encoder);
        stream->encoder = NULL;
        if (was_vaapi && stream->work_is_hw) {
            pthread_mutex_lock(&stream->lock);
            stream->vaapi_failed = true;
            pthread_mutex_unlock(&stream->lock);
            release_work_hw(stream);
            stream->have_frame = false;
            return;
        }
    }
}

static bool take_frame(struct stream *stream) {
    struct hw_pool *dead = NULL;
    pthread_mutex_lock(&stream->lock);
    bool taken = false;
    if (stream->pending_hw_pool != NULL) {
        if (stream->work_hw_pool) {
            if (stream->work_hw_slot >= 0 && stream->work_hw_slot < STREAM_HW_SLOTS)
                stream->work_hw_pool->in_use_mask &= ~(1u << stream->work_hw_slot);
            dead = hw_pool_unref_locked(stream->work_hw_pool);
        }
        stream->work_hw_pool = stream->pending_hw_pool;
        stream->work_hw_slot = stream->pending_hw_slot;
        stream->work_is_hw = true;
        stream->work_width = stream->pending_width;
        stream->work_height = stream->pending_height;
        stream->work_at = stream->pending_at;
        stream->pending_hw_pool = NULL;
        stream->pending_hw_slot = -1;
        stream->have_frame = true;
        taken = true;
    } else if (stream->pending != NULL) {
        if (stream->work_hw_pool) {
            if (stream->work_hw_slot >= 0 && stream->work_hw_slot < STREAM_HW_SLOTS)
                stream->work_hw_pool->in_use_mask &= ~(1u << stream->work_hw_slot);
            dead = hw_pool_unref_locked(stream->work_hw_pool);
            stream->work_hw_pool = NULL;
            stream->work_hw_slot = -1;
        }
        stream->work_is_hw = false;
        size_t size = stream->pending_size;
        if (stream->work) {
            free(stream->spare);
            stream->spare = stream->work;
            stream->spare_size = stream->work_size;
        }
        stream->work = stream->pending;
        stream->work_size = size;
        stream->work_width = stream->pending_width;
        stream->work_height = stream->pending_height;
        stream->work_format = stream->pending_format;
        stream->work_at = stream->pending_at;
        stream->pending = NULL;
        stream->have_frame = true;
        taken = true;
    }
    pthread_mutex_unlock(&stream->lock);
    hw_pool_destroy(dead);
    if (taken) {
        stream->last_frame_at = now_seconds();
        stream->last_sharp_at = 0;
        stream->sharp_passes = 0;
    }
    return taken;
}

static double sharp_refresh_due_at(const struct stream *stream) {
    if (!stream->sharp_refresh_enabled || !stream->have_frame || stream->active_viewers == 0 ||
        !stream->encoder || stream->sharp_passes >= SHARP_REFRESH_MAX || stream->last_frame_at <= 0)
        return 0;
    return stream->sharp_passes == 0 ? stream->last_frame_at + SHARP_REFRESH_FIRST_DELAY
                                     : stream->last_sharp_at + SHARP_REFRESH_STEP_DELAY;
}

static bool clients_uncongested(const struct stream *stream) {
    if (!stream->encoder || !stream->encoder->context) return false;
    size_t backlog =
        MAX((size_t)32768, (size_t)(BACKLOG_SECONDS * stream->encoder->context->bit_rate / 8));
    size_t limit = backlog / 4;
    for (int i = 0; i < stream->client_count; i++) {
        const struct client *c = &stream->clients[i];
        if (c->state != CLIENT_SOCKET || c->dead || c->close_after_flush || c->paused) continue;
        if (c->needs_key || client_queued_bytes(c) > limit) return false;
    }
    return true;
}

static void update_cursor(struct stream *stream) {
    pthread_mutex_lock(&stream->lock);
    bool changed = stream->cursor_changed;
    if (changed) snprintf(stream->cursor_shown, sizeof stream->cursor_shown, "%s", stream->cursor);
    stream->cursor_changed = false;
    pthread_mutex_unlock(&stream->lock);
    if (!changed) return;
    char text[96];
    snprintf(text, sizeof text, "{\"type\":\"cursor\",\"name\":\"%s\"}", stream->cursor_shown);
    for (int i = 0; i < stream->client_count; i++) {
        if (stream->clients[i].state == CLIENT_SOCKET) send_text(&stream->clients[i], text);
    }
}

static void update_input_kind(struct stream *stream) {
    pthread_mutex_lock(&stream->lock);
    bool changed = stream->input_kind_changed;
    if (changed) {
        snprintf(stream->input_kind_shown, sizeof stream->input_kind_shown, "%s", stream->input_kind);
    }
    stream->input_kind_changed = false;
    pthread_mutex_unlock(&stream->lock);
    if (!changed || !stream->input_kind_shown[0]) return;
    char text[64];
    snprintf(text, sizeof text, "{\"type\":\"input\",\"kind\":\"%s\"}", stream->input_kind_shown);
    for (int i = 0; i < stream->client_count; i++) {
        if (stream->clients[i].state == CLIENT_SOCKET) send_text(&stream->clients[i], text);
    }
}

static void update_touch_feedback(struct stream *stream) {
    char kind[24];
    pthread_mutex_lock(&stream->lock);
    bool changed = stream->touch_feedback_changed;
    if (changed) snprintf(kind, sizeof kind, "%s", stream->touch_feedback);
    stream->touch_feedback_changed = false;
    pthread_mutex_unlock(&stream->lock);
    if (!changed || !kind[0]) return;
    char text[64];
    snprintf(text, sizeof text, "{\"type\":\"touch\",\"kind\":\"%s\"}", kind);
    for (int i = 0; i < stream->client_count; i++) {
        if (stream->clients[i].state == CLIENT_SOCKET) send_text(&stream->clients[i], text);
    }
}

static void update_shared_state(struct stream *stream) {
    bool outputs_changed = false;
    bool clipboard_changed = false;
    char *clip = NULL;
    size_t clip_len = 0;
    pthread_mutex_lock(&stream->lock);
    if (stream->outputs_changed) {
        stream->output_count = stream->shared_output_count;
        memcpy(stream->outputs, stream->shared_outputs,
               (size_t)stream->output_count * sizeof *stream->outputs);
        snprintf(stream->active_output, sizeof stream->active_output, "%s", stream->shared_active);
        stream->outputs_changed = false;
        outputs_changed = true;
    }
    if (stream->clipboard_changed) {
        clip = stream->shared_clipboard;
        clip_len = stream->shared_clipboard_length;
        stream->shared_clipboard = NULL;
        stream->shared_clipboard_length = 0;
        stream->clipboard_changed = false;
        clipboard_changed = true;
    }
    pthread_mutex_unlock(&stream->lock);
    if (outputs_changed) send_outputs(stream, NULL);
    if (clipboard_changed && clip && clip_len) {
        struct strbuf msg;
        strbuf_init(&msg);
        struct json_writer w;
        json_writer_init(&w, &msg);
        json_object_begin(&w);
        json_key(&w, "type");
        json_string(&w, "clipboard");
        json_key(&w, "text");
        json_string_n(&w, clip, clip_len);
        json_object_end(&w);
        for (int i = 0; i < stream->client_count; i++) {
            if (stream->clients[i].state == CLIENT_SOCKET && !stream->clients[i].dead &&
                !stream->clients[i].close_after_flush)
                send_text(&stream->clients[i], msg.data);
        }
        strbuf_finish(&msg);
    }
    free(clip);
}

static void *run(void *data) {
    struct stream *stream = data;
    /* Encoding yields to the compositor: this thread and the encoder's, which inherit it,
     * run at a lower priority, so a busy encoder never makes the session itself stutter. */
    setpriority(PRIO_PROCESS, (id_t)gettid(), 5);
    struct pollfd fds[2 + MAX_CLIENTS];
    for (;;) {
        fds[0] = (struct pollfd){.fd = stream->wake_fd, .events = POLLIN};
        fds[1] = (struct pollfd){.fd = stream->listen_fd, .events = POLLIN};
        for (int i = 0; i < stream->client_count; i++) {
            struct client *c = &stream->clients[i];
            short events = POLLIN;
            if (bytes_pending(&c->out) || c->read_wants_write) events |= POLLOUT;
            fds[2 + i] = (struct pollfd){.fd = c->fd, .events = events};
        }
        int count = 2 + stream->client_count;
        /* A keyframe asked for by a viewer that fell behind waits out the interval,
         * and connected viewers are swept for keepalive timeouts at least every 2s. */
        int timeout = stream->client_count > 0 ? 2000 : -1;
        if (stream->key_wanted && stream->have_frame && stream->active_viewers) {
            int key_wait = MAX(0, (int)ceil(1000 * (stream->key_at + KEY_INTERVAL - now_seconds())));
            timeout = timeout < 0 ? key_wait : MIN(timeout, key_wait);
        }
        double sharp_at = sharp_refresh_due_at(stream);
        if (sharp_at > 0) {
            int sharp_wait = MAX(0, (int)ceil(1000 * (sharp_at - now_seconds())));
            timeout = timeout < 0 ? sharp_wait : MIN(timeout, sharp_wait);
        }
        if (stream->peers_dirty) timeout = timeout < 0 ? 16 : MIN(timeout, 16);
        if (poll(fds, (nfds_t)count, timeout) < 0 && errno != EINTR) break;
        if (fds[0].revents & POLLIN) {
            uint64_t value;
            if (read(stream->wake_fd, &value, sizeof value) < 0) {
                /* Nothing was written since the last read. */
            }
        }
        pthread_mutex_lock(&stream->lock);
        bool quit = stream->quit;
        pthread_mutex_unlock(&stream->lock);
        if (quit) break;
        if (fds[1].revents & POLLIN) accept_clients(stream);
        int polled = count - 2;
        for (int i = 0; i < polled && i < stream->client_count; i++) {
            struct client *c = &stream->clients[i];
            short revents = fds[2 + i].revents;
            if (revents & (POLLIN | POLLHUP | POLLERR)) client_readable(stream, c);
            /* A TLS read that waited for the socket to drain may go on now too. */
            if ((revents & POLLOUT) && c->read_wants_write) {
                c->read_wants_write = false;
                client_readable(stream, c);
            }
        }
        update_cursor(stream);
        update_input_kind(stream);
        update_touch_feedback(stream);
        update_shared_state(stream);
        if (stream->peers_dirty && now_seconds() - stream->last_peers_broadcast >= 0.004)
            broadcast_peers(stream, true);
        /* A new frame, or the last again as a keyframe / idle sharp-refresh on a still screen. */
        if (take_frame(stream)) {
            encode_current(stream);
        } else if (key_due(stream) && stream->have_frame) {
            stream->work_at = 0;
            encode_current(stream);
        } else {
            double sharp_due = sharp_refresh_due_at(stream);
            double now_s = now_seconds();
            if (sharp_due > 0 && now_s >= sharp_due) {
                if (clients_uncongested(stream)) {
                    stream->work_at = 0;
                    encode_current(stream);
                }
                stream->sharp_passes++;
                stream->last_sharp_at = now_s;
            }
        }
        double now = now_seconds();
        for (int i = 0; i < stream->client_count; i++) {
            struct client *c = &stream->clients[i];
            double limit = c->state == CLIENT_SOCKET ? 15.0 : 30.0;
            if (!c->dead && now - c->last_rx > limit) {
                wlr_log(WLR_INFO, "remote: dropping unresponsive client after %.0fs",
                        now - c->last_rx);
                c->dead = true;
            }
            flush(c);
        }
        for (int i = stream->client_count - 1; i >= 0; i--) {
            if (stream->clients[i].dead) drop(stream, &stream->clients[i]);
        }
        /* With nobody watching the encoder lets the GPU go. */
        if (stream->active_viewers == 0 && (stream->encoder || stream->work_hw_pool)) {
            close_encoder(stream, stream->encoder);
            stream->encoder = NULL;
            if (stream->work_is_hw) stream->have_frame = false;
            release_work_hw(stream);
            stream->config[0] = '\0';
            stream->decoder_sig[0] = '\0';
            stream->last_frame_at = 0;
            stream->last_sharp_at = 0;
            stream->sharp_passes = 0;
            pthread_mutex_lock(&stream->lock);
            stream->info_encoder[0] = '\0';
            stream->info_codec[0] = '\0';
            stream->info_width = stream->info_height = 0;
            stream->info_zero_copy = false;
            pthread_mutex_unlock(&stream->lock);
        }
    }
    while (stream->client_count) {
        stream->clients[0].state = CLIENT_HTTP;
        drop(stream, &stream->clients[0]);
    }
    close_encoder(stream, stream->encoder);
    stream->encoder = NULL;
    release_work_hw(stream);
    return NULL;
}

/* Listening. */

static int listen_on(const char *address, int port) {
    struct addrinfo hints = {.ai_family = AF_UNSPEC, .ai_socktype = SOCK_STREAM,
                             .ai_flags = AI_PASSIVE | AI_NUMERICSERV};
    struct addrinfo *found;
    char service[16];
    snprintf(service, sizeof service, "%d", port);
    bool any = !address || !*address;
    if (any) hints.ai_family = AF_INET6;
    int error = getaddrinfo(any ? NULL : address, service, &hints, &found);
    if (error) {
        wlr_log(WLR_ERROR, "remote: cannot resolve %s: %s", address, gai_strerror(error));
        return -1;
    }
    int fd = -1;
    for (struct addrinfo *a = found; a && fd < 0; a = a->ai_next) {
        fd = socket(a->ai_family, a->ai_socktype | SOCK_NONBLOCK | SOCK_CLOEXEC, a->ai_protocol);
        if (fd < 0) continue;
        int one = 1, zero = 0;
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
        /* Every interface means IPv4 too. */
        if (a->ai_family == AF_INET6 && any)
            setsockopt(fd, IPPROTO_IPV6, IPV6_V6ONLY, &zero, sizeof zero);
        if (bind(fd, a->ai_addr, a->ai_addrlen) < 0 || listen(fd, 16) < 0) {
            wlr_log_errno(WLR_ERROR, "remote: cannot listen on port %d", port);
            close(fd);
            fd = -1;
        }
    }
    freeaddrinfo(found);
    return fd;
}

/* Name in the log where viewers on other machines can connect. */
static void log_addresses(int port) {
    struct ifaddrs *list;
    if (getifaddrs(&list) < 0) return;
    for (struct ifaddrs *a = list; a; a = a->ifa_next) {
        if (!a->ifa_addr || a->ifa_addr->sa_family != AF_INET) continue;
        char text[INET_ADDRSTRLEN];
        inet_ntop(AF_INET, &((struct sockaddr_in *)a->ifa_addr)->sin_addr, text, sizeof text);
        if (!strncmp(text, "127.", 4)) continue;
        wlr_log(WLR_INFO, "remote: viewers on %s open https://%s:%d/", a->ifa_name, text, port);
    }
    freeifaddrs(list);
}

struct stream *stream_create(const struct stream_options *options) {
    int fd = listen_on(options->address, options->port);
    if (fd < 0) return NULL;
    struct stream *stream = xcalloc(1, sizeof *stream);
    stream->listen_fd = fd;
    stream->port = options->port;
    stream->bitrate = options->bitrate;
    stream->fps = CLAMP(options->fps > 0 ? options->fps : 60, 1, 240);
    stream->effective_max_w = 2560;
    stream->effective_max_h = 1600;
    stream->effective_fps = stream->fps;
    stream->effective_bitrate = stream->bitrate;
    stream->adaptive_scale = 1.0;
    const char *sr_env = getenv("PROSCENIUM_REMOTE_SHARP_REFRESH");
    stream->sharp_refresh_enabled = !(sr_env && !strcmp(sr_env, "0"));
    stream->pending_hw_slot = -1;
    stream->work_hw_slot = -1;
    if (options->token && *options->token)
        snprintf(stream->token, sizeof stream->token, "%s", options->token);
    if (options->origins && *options->origins)
        snprintf(stream->origins, sizeof stream->origins, "%s", options->origins);
    if (options->drm_node && *options->drm_node)
        snprintf(stream->drm_node, sizeof stream->drm_node, "%s", options->drm_node);
    stream->started_at = now_seconds();
    snprintf(stream->url, sizeof stream->url, "http://localhost:%d/", options->port);
    pthread_mutex_init(&stream->lock, NULL);
    pthread_mutex_init(&stream->hw_lock, NULL);
    stream_set_identity(stream, NULL, NULL, NULL, 0);
    stream->wake_fd = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    stream->event_fd = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    stream->tls = make_tls(options);
    if (stream->wake_fd < 0 || stream->event_fd < 0 ||
        pthread_create(&stream->thread, NULL, run, stream) != 0) {
        wlr_log(WLR_ERROR, "remote: cannot start its thread");
        if (stream->wake_fd >= 0) close(stream->wake_fd);
        if (stream->event_fd >= 0) close(stream->event_fd);
        SSL_CTX_free(stream->tls);
        close(fd);
        pthread_mutex_destroy(&stream->hw_lock);
        pthread_mutex_destroy(&stream->lock);
        free(stream);
        return NULL;
    }
    if (stream->tls) log_addresses(options->port);
    return stream;
}

static void wake(struct stream *stream) {
    uint64_t one = 1;
    if (write(stream->wake_fd, &one, sizeof one) < 0) {
        /* The counter only saturates; the thread drains it. */
    }
}

void stream_event_finish(struct stream_event *event) {
    if (!event) return;
    free(event->text);
    event->text = NULL;
    event->text_length = 0;
    free(event->peers);
    event->peers = NULL;
    event->peer_count = 0;
}

void stream_destroy(struct stream *stream) {
    if (!stream) return;
    pthread_mutex_lock(&stream->lock);
    stream->quit = true;
    pthread_mutex_unlock(&stream->lock);
    wake(stream);
    pthread_join(stream->thread, NULL);
    close(stream->listen_fd);
    close(stream->wake_fd);
    close(stream->event_fd);
    SSL_CTX_free(stream->tls);
    if (stream->pending_hw_pool) {
        struct hw_pool *dead = hw_pool_unref_locked(stream->pending_hw_pool);
        stream->pending_hw_pool = NULL;
        hw_pool_destroy(dead);
    }
    if (stream->current_hw_pool) {
        struct hw_pool *dead = hw_pool_unref_locked(stream->current_hw_pool);
        stream->current_hw_pool = NULL;
        hw_pool_destroy(dead);
    }
    av_buffer_unref(&stream->vaapi_device);
    free(stream->pending);
    free(stream->spare);
    free(stream->work);
    free(stream->shared_clipboard);
    for (int i = 0; i < 2; i++) free(stream->icons[i].data);
    for (size_t i = 0; i < stream->event_count; i++) stream_event_finish(&stream->events[i]);
    free(stream->events);
    pthread_mutex_destroy(&stream->hw_lock);
    pthread_mutex_destroy(&stream->lock);
    free(stream);
}

int stream_get_fd(struct stream *stream) {
    return stream->event_fd;
}

bool stream_next_event(struct stream *stream, struct stream_event *event) {
    pthread_mutex_lock(&stream->lock);
    bool any = stream->event_count > 0;
    if (any) {
        *event = stream->events[0];
        memmove(stream->events, stream->events + 1, --stream->event_count * sizeof *event);
    } else {
        uint64_t value;
        if (read(stream->event_fd, &value, sizeof value) < 0) {
            /* Already drained. */
        }
    }
    pthread_mutex_unlock(&stream->lock);
    return any;
}

void stream_push_frame(struct stream *stream, uint8_t **pixels, enum stream_format format,
                       int width, int height, double at) {
    size_t size = stream_frame_size(format, width, height);
    struct hw_pool *dead_hw = NULL;
    pthread_mutex_lock(&stream->lock);
    if (stream->pending_hw_pool) {
        if (stream->pending_hw_slot >= 0 && stream->pending_hw_slot < STREAM_HW_SLOTS)
            stream->pending_hw_pool->in_use_mask &= ~(1u << stream->pending_hw_slot);
        dead_hw = hw_pool_unref_locked(stream->pending_hw_pool);
        stream->pending_hw_pool = NULL;
        stream->pending_hw_slot = -1;
    }
    uint8_t *previous = stream->pending;
    size_t previous_size = stream->pending_size;
    stream->pending = *pixels;
    stream->pending_width = width;
    stream->pending_height = height;
    stream->pending_format = format;
    stream->pending_size = size;
    stream->pending_at = at;
    /* Back goes a buffer of the same size: the frame it replaced, or the spare. */
    uint8_t *back = NULL;
    if (previous && previous_size == size) back = previous;
    else free(previous);
    if (!back && stream->spare && stream->spare_size == size) {
        back = stream->spare;
        stream->spare = NULL;
    }
    pthread_mutex_unlock(&stream->lock);
    hw_pool_destroy(dead_hw);
    *pixels = back ? back : xmalloc(size);
    wake(stream);
}

static void close_hw_slot_descs(struct stream_hw_slot_desc slots[STREAM_HW_SLOTS]) {
    for (int i = 0; i < STREAM_HW_SLOTS; i++) {
        if (slots[i].y.fd >= 0) close(slots[i].y.fd);
        if (slots[i].uv.fd >= 0) close(slots[i].uv.fd);
        slots[i].y.fd = slots[i].uv.fd = -1;
    }
}

bool stream_hw_configure(struct stream *stream, int width, int height, uint64_t *pool_id,
                         struct stream_hw_slot_desc slots[STREAM_HW_SLOTS]) {
    if (!stream || width < 16 || height < 16 || (width & 1) || (height & 1)) return false;
    for (int i = 0; i < STREAM_HW_SLOTS; i++) {
        slots[i] = (struct stream_hw_slot_desc){.y = {.fd = -1}, .uv = {.fd = -1}};
    }
    const char *zc_env = getenv("PROSCENIUM_REMOTE_ZEROCOPY");
    if (zc_env && !strcmp(zc_env, "0")) return false;
    const char *forced = getenv("PROSCENIUM_REMOTE_ENCODER");
    if (forced && *forced && strcmp(forced, "h264_vaapi")) return false;
    if (!avcodec_find_encoder_by_name("h264_vaapi")) return false;

    pthread_mutex_lock(&stream->lock);
    bool vaapi_failed = stream->vaapi_failed;
    pthread_mutex_unlock(&stream->lock);
    if (vaapi_failed) return false;

    pthread_mutex_lock(&stream->hw_lock);
    if (stream->vaapi_unavailable) {
        pthread_mutex_unlock(&stream->hw_lock);
        return false;
    }
    if (!stream->vaapi_device) {
        const char *node = stream->drm_node[0] ? stream->drm_node : NULL;
        if (av_hwdevice_ctx_create(&stream->vaapi_device, AV_HWDEVICE_TYPE_VAAPI, node, NULL, 0) <
            0) {
            stream->vaapi_unavailable = true;
            pthread_mutex_unlock(&stream->hw_lock);
            return false;
        }
    }
    AVBufferRef *dev_ref = av_buffer_ref(stream->vaapi_device);
    pthread_mutex_unlock(&stream->hw_lock);
    if (!dev_ref) return false;

    struct hw_pool *pool = xcalloc(1, sizeof *pool);
    pool->width = width;
    pool->height = height;
    pool->frames_ctx = av_hwframe_ctx_alloc(dev_ref);
    av_buffer_unref(&dev_ref);
    if (!pool->frames_ctx) goto fail;

    AVHWFramesContext *fctx = (AVHWFramesContext *)pool->frames_ctx->data;
    fctx->format = AV_PIX_FMT_VAAPI;
    fctx->sw_format = AV_PIX_FMT_NV12;
    fctx->width = width;
    fctx->height = height;
    fctx->initial_pool_size = STREAM_HW_SLOTS + 4;
    if (av_hwframe_ctx_init(pool->frames_ctx) < 0) goto fail;

    for (int i = 0; i < STREAM_HW_SLOTS; i++) {
        pool->va_frames[i] = av_frame_alloc();
        AVFrame *drm_frame = av_frame_alloc();
        if (!pool->va_frames[i] || !drm_frame) {
            av_frame_free(&drm_frame);
            goto fail;
        }
        if (av_hwframe_get_buffer(pool->frames_ctx, pool->va_frames[i], 0) < 0) {
            av_frame_free(&drm_frame);
            goto fail;
        }
        pool->va_frames[i]->color_range = AVCOL_RANGE_MPEG;
        pool->va_frames[i]->colorspace = AVCOL_SPC_BT709;
        pool->va_frames[i]->color_primaries = AVCOL_PRI_BT709;
        pool->va_frames[i]->color_trc = AVCOL_TRC_BT709;
        drm_frame->format = AV_PIX_FMT_DRM_PRIME;
        if (av_hwframe_map(drm_frame, pool->va_frames[i], AV_HWFRAME_MAP_READ) < 0) {
            av_frame_free(&drm_frame);
            goto fail;
        }

        const AVDRMFrameDescriptor *desc = (const AVDRMFrameDescriptor *)drm_frame->data[0];
        if (!desc) {
            av_frame_free(&drm_frame);
            goto fail;
        }

        const AVDRMPlaneDescriptor *py = NULL, *puv = NULL;
        uint32_t y_fmt = DRM_FORMAT_R8, uv_fmt = DRM_FORMAT_GR88;
        if (desc->nb_layers == 2 && desc->layers[0].nb_planes >= 1 &&
            desc->layers[1].nb_planes >= 1) {
            py = &desc->layers[0].planes[0];
            puv = &desc->layers[1].planes[0];
            y_fmt = desc->layers[0].format;
            uv_fmt = desc->layers[1].format;
        } else if (desc->nb_layers == 1 && desc->layers[0].nb_planes == 2) {
            py = &desc->layers[0].planes[0];
            puv = &desc->layers[0].planes[1];
        } else {
            av_frame_free(&drm_frame);
            goto fail;
        }
        if (y_fmt != DRM_FORMAT_R8 || uv_fmt != DRM_FORMAT_GR88 ||
            py->object_index < 0 || py->object_index >= desc->nb_objects ||
            puv->object_index < 0 || puv->object_index >= desc->nb_objects) {
            av_frame_free(&drm_frame);
            goto fail;
        }

        const AVDRMObjectDescriptor *oy = &desc->objects[py->object_index];
        const AVDRMObjectDescriptor *ouv = &desc->objects[puv->object_index];
        int y_fd = fcntl(oy->fd, F_DUPFD_CLOEXEC, 0);
        int uv_fd = fcntl(ouv->fd, F_DUPFD_CLOEXEC, 0);
        if (y_fd < 0 || uv_fd < 0) {
            if (y_fd >= 0) close(y_fd);
            if (uv_fd >= 0) close(uv_fd);
            av_frame_free(&drm_frame);
            goto fail;
        }
        slots[i].y = (struct stream_hw_plane){
            .fd = y_fd,
            .format = y_fmt,
            .modifier = oy->format_modifier,
            .width = width,
            .height = height,
            .offset = (int)py->offset,
            .pitch = (int)py->pitch,
        };
        slots[i].uv = (struct stream_hw_plane){
            .fd = uv_fd,
            .format = uv_fmt,
            .modifier = ouv->format_modifier,
            .width = width / 2,
            .height = height / 2,
            .offset = (int)puv->offset,
            .pitch = (int)puv->pitch,
        };
        /* Release temporary DRM mapping now that fds are dup'd, so va_frames[i] refcount returns to 1. */
        av_frame_free(&drm_frame);
    }

    struct hw_pool *old_dead = NULL;
    pthread_mutex_lock(&stream->lock);
    pool->id = ++stream->hw_pool_seq;
    pool->refs = 1;
    old_dead = hw_pool_unref_locked(stream->current_hw_pool);
    stream->current_hw_pool = pool;
    *pool_id = pool->id;
    pthread_mutex_unlock(&stream->lock);
    hw_pool_destroy(old_dead);
    return true;

fail:
    close_hw_slot_descs(slots);
    hw_pool_destroy(pool);
    return false;
}

bool stream_push_hw_frame(struct stream *stream, uint64_t pool_id, int slot_index, int width,
                          int height, double at) {
    if (!stream || !pool_id || slot_index < 0 || slot_index >= STREAM_HW_SLOTS) return false;
    struct hw_pool *dead = NULL;
    bool accepted = false;
    pthread_mutex_lock(&stream->lock);
    struct hw_pool *pool = stream->current_hw_pool;
    if (pool && pool->id == pool_id && !stream->vaapi_failed && pool->width == width &&
        pool->height == height) {
        if (stream->pending_hw_pool) {
            if (stream->pending_hw_slot >= 0 && stream->pending_hw_slot < STREAM_HW_SLOTS)
                stream->pending_hw_pool->in_use_mask &= ~(1u << stream->pending_hw_slot);
            dead = hw_pool_unref_locked(stream->pending_hw_pool);
        }
        if (stream->pending) {
            free(stream->pending);
            stream->pending = NULL;
        }
        pool->refs++;
        pool->in_use_mask |= 1u << slot_index;
        stream->pending_hw_pool = pool;
        stream->pending_hw_slot = slot_index;
        stream->pending_width = width;
        stream->pending_height = height;
        stream->pending_at = at;
        accepted = true;
    }
    pthread_mutex_unlock(&stream->lock);
    hw_pool_destroy(dead);
    if (accepted) wake(stream);
    return accepted;
}

uint32_t stream_hw_in_use_mask(struct stream *stream, uint64_t pool_id) {
    if (!stream || !pool_id) return 0;
    pthread_mutex_lock(&stream->lock);
    uint32_t mask = 0;
    struct hw_pool *pool = stream->current_hw_pool;
    if (pool && pool->id == pool_id) {
        mask = pool->in_use_mask;
        for (int i = 0; i < STREAM_HW_SLOTS; i++) {
            if (pool->va_frames[i] && pool->va_frames[i]->buf[0] &&
                av_buffer_get_ref_count(pool->va_frames[i]->buf[0]) > 1) {
                mask |= 1u << i;
            }
        }
    }
    pthread_mutex_unlock(&stream->lock);
    return mask;
}

void stream_set_cursor(struct stream *stream, const char *name) {
    pthread_mutex_lock(&stream->lock);
    if (strcmp(stream->cursor, name)) {
        snprintf(stream->cursor, sizeof stream->cursor, "%s", name);
        stream->cursor_changed = true;
    }
    bool should_wake = stream->cursor_changed && stream->active_viewers > 0;
    pthread_mutex_unlock(&stream->lock);
    if (should_wake) wake(stream);
}

void stream_set_input_kind(struct stream *stream, const char *kind) {
    if (!stream || !kind || !kind[0]) return;
    pthread_mutex_lock(&stream->lock);
    if (strcmp(stream->input_kind, kind)) {
        snprintf(stream->input_kind, sizeof stream->input_kind, "%s", kind);
        stream->input_kind_changed = true;
    }
    bool should_wake = stream->input_kind_changed && stream->active_viewers > 0;
    pthread_mutex_unlock(&stream->lock);
    if (should_wake) wake(stream);
}

void stream_set_touch_feedback(struct stream *stream, const char *kind) {
    if (!stream || !kind || !kind[0]) return;
    pthread_mutex_lock(&stream->lock);
    snprintf(stream->touch_feedback, sizeof stream->touch_feedback, "%s", kind);
    stream->touch_feedback_changed = true;
    pthread_mutex_unlock(&stream->lock);
    wake(stream);
}

void stream_set_outputs(struct stream *stream, const struct stream_output_info *outputs, int count,
                        const char *active) {
    int clamped = CLAMP(count, 0, STREAM_MAX_OUTPUTS);
    pthread_mutex_lock(&stream->lock);
    stream->shared_output_count = clamped;
    if (clamped) memcpy(stream->shared_outputs, outputs, (size_t)clamped * sizeof *outputs);
    snprintf(stream->shared_active, sizeof stream->shared_active, "%s", active ? active : "");
    stream->outputs_changed = true;
    pthread_mutex_unlock(&stream->lock);
    wake(stream);
}

void stream_set_clipboard(struct stream *stream, const char *text, size_t length) {
    if (!text || !length || length > 65536) return;
    char *copy = xmalloc(length + 1);
    memcpy(copy, text, length);
    copy[length] = '\0';
    pthread_mutex_lock(&stream->lock);
    free(stream->shared_clipboard);
    stream->shared_clipboard = copy;
    stream->shared_clipboard_length = length;
    stream->clipboard_changed = true;
    pthread_mutex_unlock(&stream->lock);
    wake(stream);
}

void stream_set_identity(struct stream *stream, const char *name, const char *short_name,
                         const struct stream_icon *icons, int count) {
    uint64_t hash = 0;
    if (name) {
        hash = hash_bytes(HASH_SEED, name, strlen(name));
        hash = hash_bytes(hash, short_name, strlen(short_name));
        for (int i = 0; i < count; i++) hash = hash_bytes(hash, icons[i].data, icons[i].length);
    }
    pthread_mutex_lock(&stream->lock);
    snprintf(stream->name, sizeof stream->name, "%s", name ? name : DEFAULT_NAME);
    snprintf(stream->short_name, sizeof stream->short_name, "%s",
             name ? short_name : DEFAULT_SHORT_NAME);
    for (int i = 0; i < 2; i++) {
        free(stream->icons[i].data);
        stream->icons[i] = i < count ? icons[i] : (struct stream_icon){0};
    }
    stream->identity_version = (uint32_t)(hash ^ hash >> 32);
    pthread_mutex_unlock(&stream->lock);
}

const char *stream_local_url(struct stream *stream) {
    return stream->url;
}
