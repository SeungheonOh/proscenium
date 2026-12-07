/* The render thread: see renderthread.h. */
#ifndef _GNU_SOURCE
#define _GNU_SOURCE /* pthread_setname_np */
#endif
#include "render/renderthread.h"

#include <EGL/eglext.h>
#include <GLES2/gl2.h>
#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <sys/eventfd.h>
#include <unistd.h>
#include <wlr/util/log.h>

#include "core/util.h"

struct job {
    struct job *next;
    void (*run)(void *data);
    void (*done)(void *data);
    void *data;
    /* For render_thread_run: set once it ran, under the lock. */
    bool waited, finished;
    /* The main context's fence the job waits on first; EGL_NO_SYNC_KHR for none. */
    EGLSyncKHR fence;
};

struct render_thread {
    EGLDisplay display;
    EGLContext context;
    pthread_t thread;
    pthread_mutex_t lock;
    pthread_cond_t wake, ran;
    struct job *queue, *queue_tail;
    struct job *finished, *finished_tail;
    /* Jobs queued, and whether one runs. */
    int queued;
    bool running;
    bool stopping;
    /* Its context became current, or the EGL error why not: set before the first job runs. */
    bool current;
    EGLint current_error;
    int fd;
    /* The main context's newest fence, for the next job queued. */
    EGLSyncKHR fence;
    /* Fences, where EGL has them (KHR_fence_sync and KHR_wait_sync); NULL without. */
    PFNEGLCREATESYNCKHRPROC create_sync;
    PFNEGLDESTROYSYNCKHRPROC destroy_sync;
    PFNEGLWAITSYNCKHRPROC wait_sync;
    PFNEGLDUPNATIVEFENCEFDANDROIDPROC dup_native_fence;
};

static void push(struct job **head, struct job **tail, struct job *job) {
    job->next = NULL;
    if (*tail) (*tail)->next = job;
    else *head = job;
    *tail = job;
}

static struct job *pop(struct job **head, struct job **tail) {
    struct job *job = *head;
    if (!job) return NULL;
    *head = job->next;
    if (!*head) *tail = NULL;
    return job;
}

static void nothing(void *data) {
    (void)data;
}

static void *thread_main(void *argument) {
    struct render_thread *thread = argument;
    thread->current =
        eglMakeCurrent(thread->display, EGL_NO_SURFACE, EGL_NO_SURFACE, thread->context);
    if (!thread->current) thread->current_error = eglGetError();
    pthread_mutex_lock(&thread->lock);
    for (;;) {
        while (!thread->queue && !thread->stopping) pthread_cond_wait(&thread->wake, &thread->lock);
        struct job *job = pop(&thread->queue, &thread->queue_tail);
        if (!job) break;
        thread->queued--;
        thread->running = true;
        pthread_mutex_unlock(&thread->lock);
        if (job->fence != EGL_NO_SYNC_KHR) {
            /* The GPU waits; the thread goes on recording. */
            thread->wait_sync(thread->display, job->fence, 0);
            thread->destroy_sync(thread->display, job->fence);
        }
        stall_begin(STALL_RENDER);
        job->run(job->data);
        stall_end(STALL_RENDER, "a render thread job");
        pthread_mutex_lock(&thread->lock);
        thread->running = false;
        if (job->waited) {
            job->finished = true;
            pthread_cond_broadcast(&thread->ran);
        } else {
            bool wake = !thread->finished;
            push(&thread->finished, &thread->finished_tail, job);
            if (wake) {
                uint64_t one = 1;
                ssize_t written = write(thread->fd, &one, sizeof one);
                (void)written;
            }
        }
    }
    pthread_mutex_unlock(&thread->lock);
    eglMakeCurrent(thread->display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    eglReleaseThread();
    return NULL;
}

/* A context sharing SHARE's objects, made as wlroots makes its own: GLES of the same
 * version and GPU priority, without a config, and asking for the same reset behaviour
 * when the driver has it, as contexts sharing objects must. */
static EGLContext share_context(EGLDisplay display, EGLContext share, const char *extensions) {
    EGLint version = 2, priority = 0;
    eglQueryContext(display, share, EGL_CONTEXT_CLIENT_VERSION, &version);
    if (strstr(extensions, "EGL_IMG_context_priority"))
        eglQueryContext(display, share, EGL_CONTEXT_PRIORITY_LEVEL_IMG, &priority);
    bool robust = strstr(extensions, "EGL_EXT_create_context_robustness");
    for (int attempt = robust ? 0 : 1; attempt < 2; attempt++) {
        EGLint attribs[8];
        int n = 0;
        attribs[n++] = EGL_CONTEXT_CLIENT_VERSION;
        attribs[n++] = version;
        if (attempt == 0) {
            attribs[n++] = EGL_CONTEXT_OPENGL_RESET_NOTIFICATION_STRATEGY_EXT;
            attribs[n++] = EGL_LOSE_CONTEXT_ON_RESET_EXT;
        }
        if (priority) {
            attribs[n++] = EGL_CONTEXT_PRIORITY_LEVEL_IMG;
            attribs[n++] = priority;
        }
        attribs[n++] = EGL_NONE;
        EGLContext context = eglCreateContext(display, EGL_NO_CONFIG_KHR, share, attribs);
        if (context != EGL_NO_CONTEXT) return context;
    }
    return EGL_NO_CONTEXT;
}

struct render_thread *render_thread_create(EGLDisplay display, EGLContext share) {
    if (!eglBindAPI(EGL_OPENGL_ES_API)) return NULL;
    const char *extensions = eglQueryString(display, EGL_EXTENSIONS);
    if (!extensions) extensions = "";
    EGLContext context = share_context(display, share, extensions);
    if (context == EGL_NO_CONTEXT) {
        wlr_log(WLR_INFO, "render thread: no context sharing wlroots' (0x%x)", eglGetError());
        return NULL;
    }
    int fd = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK);
    if (fd < 0) {
        eglDestroyContext(display, context);
        return NULL;
    }
    struct render_thread *thread = xcalloc(1, sizeof *thread);
    thread->display = display;
    thread->context = context;
    thread->fd = fd;
    thread->fence = EGL_NO_SYNC_KHR;
    if (strstr(extensions, "EGL_KHR_fence_sync") && strstr(extensions, "EGL_KHR_wait_sync")) {
        thread->create_sync = (PFNEGLCREATESYNCKHRPROC)eglGetProcAddress("eglCreateSyncKHR");
        thread->destroy_sync = (PFNEGLDESTROYSYNCKHRPROC)eglGetProcAddress("eglDestroySyncKHR");
        thread->wait_sync = (PFNEGLWAITSYNCKHRPROC)eglGetProcAddress("eglWaitSyncKHR");
    }
    if (!thread->create_sync || !thread->destroy_sync || !thread->wait_sync)
        thread->create_sync = NULL;
    if (thread->create_sync && thread->destroy_sync &&
        strstr(extensions, "EGL_ANDROID_native_fence_sync"))
        thread->dup_native_fence =
            (PFNEGLDUPNATIVEFENCEFDANDROIDPROC)eglGetProcAddress("eglDupNativeFenceFDANDROID");
    pthread_mutex_init(&thread->lock, NULL);
    pthread_cond_init(&thread->wake, NULL);
    pthread_cond_init(&thread->ran, NULL);
    /* Signals stay with the main thread, which handles them. */
    sigset_t all, previous;
    sigfillset(&all);
    pthread_sigmask(SIG_SETMASK, &all, &previous);
    int error = pthread_create(&thread->thread, NULL, thread_main, thread);
    pthread_sigmask(SIG_SETMASK, &previous, NULL);
    if (error) {
        wlr_log(WLR_ERROR, "render thread: cannot start: %s", strerror(error));
        eglDestroyContext(display, context);
        close(fd);
        free(thread);
        return NULL;
    }
    pthread_setname_np(thread->thread, "render");
    /* A first job sees whether the context is current there; drawing without one cannot. */
    render_thread_run(thread, nothing, NULL, __func__);
    if (!thread->current) {
        wlr_log(WLR_ERROR, "render thread: cannot make its context current (0x%x)",
                thread->current_error);
        render_thread_destroy(thread);
        return NULL;
    }
    return thread;
}

void render_thread_destroy(struct render_thread *thread) {
    if (!thread) return;
    pthread_mutex_lock(&thread->lock);
    thread->stopping = true;
    pthread_cond_broadcast(&thread->wake);
    pthread_mutex_unlock(&thread->lock);
    pthread_join(thread->thread, NULL);
    render_thread_dispatch(thread);
    if (thread->fence != EGL_NO_SYNC_KHR) thread->destroy_sync(thread->display, thread->fence);
    eglDestroyContext(thread->display, thread->context);
    pthread_mutex_destroy(&thread->lock);
    pthread_cond_destroy(&thread->wake);
    pthread_cond_destroy(&thread->ran);
    close(thread->fd);
    free(thread);
}

/* A fence after the current context's commands so far, flushed to the GPU so it can
 * signal; EGL_NO_SYNC_KHR when there are no fences, after the commands completed. */
static EGLSyncKHR new_fence(struct render_thread *thread) {
    EGLSyncKHR fence = thread->create_sync
                           ? thread->create_sync(thread->display, EGL_SYNC_FENCE_KHR, NULL)
                           : EGL_NO_SYNC_KHR;
    if (fence == EGL_NO_SYNC_KHR) glFinish();
    else glFlush();
    return fence;
}

void render_thread_fence_main(struct render_thread *thread) {
    if (thread->fence != EGL_NO_SYNC_KHR) thread->destroy_sync(thread->display, thread->fence);
    thread->fence = new_fence(thread);
}

EGLSyncKHR render_thread_fence_create(struct render_thread *thread) {
    return new_fence(thread);
}

void render_thread_fence_wait(struct render_thread *thread, EGLSyncKHR fence) {
    if (!thread || fence == EGL_NO_SYNC_KHR) return;
    if (thread->wait_sync) thread->wait_sync(thread->display, fence, 0);
    if (thread->destroy_sync) thread->destroy_sync(thread->display, fence);
}

void render_thread_fence_destroy(struct render_thread *thread, EGLSyncKHR fence) {
    if (!thread || fence == EGL_NO_SYNC_KHR) return;
    if (thread->destroy_sync) thread->destroy_sync(thread->display, fence);
}

int render_thread_export_fence_fd(struct render_thread *thread) {
    if (thread && thread->dup_native_fence && thread->create_sync && thread->destroy_sync) {
        EGLSyncKHR sync =
            thread->create_sync(thread->display, EGL_SYNC_NATIVE_FENCE_ANDROID, NULL);
        if (sync != EGL_NO_SYNC_KHR) {
            glFlush();
            int fd = thread->dup_native_fence(thread->display, sync);
            thread->destroy_sync(thread->display, sync);
            if (fd != EGL_NO_NATIVE_FENCE_FD_ANDROID && fd >= 0) return fd;
        }
    }
    glFinish();
    return -1;
}

static void enqueue(struct render_thread *thread, struct job *job) {
    job->fence = thread->fence;
    thread->fence = EGL_NO_SYNC_KHR;
    pthread_mutex_lock(&thread->lock);
    push(&thread->queue, &thread->queue_tail, job);
    thread->queued++;
    pthread_cond_signal(&thread->wake);
    pthread_mutex_unlock(&thread->lock);
}

int render_thread_jobs(struct render_thread *thread) {
    pthread_mutex_lock(&thread->lock);
    int jobs = thread->queued + thread->running;
    pthread_mutex_unlock(&thread->lock);
    return jobs;
}

/* Milliseconds of waiting past which the main thread, and with it input, is held up enough
 * to log. */
#define LONG_WAIT 8.0

void render_thread_run(struct render_thread *thread, void (*run)(void *data), void *data,
                       const char *who) {
    struct job job = {.run = run, .data = data, .waited = true};
    struct timespec start, end;
    clock_gettime(CLOCK_MONOTONIC, &start);
    int ahead = render_thread_jobs(thread);
    enqueue(thread, &job);
    pthread_mutex_lock(&thread->lock);
    while (!job.finished) pthread_cond_wait(&thread->ran, &thread->lock);
    pthread_mutex_unlock(&thread->lock);
    clock_gettime(CLOCK_MONOTONIC, &end);
    double waited = (end.tv_sec - start.tv_sec) * 1e3 + (end.tv_nsec - start.tv_nsec) / 1e6;
    if (waited <= LONG_WAIT) return;
    /* A line a second at most, saying how many it stands for. */
    static time_t logged_at;
    static int unlogged;
    if (end.tv_sec == logged_at) {
        unlogged++;
        return;
    }
    logged_at = end.tv_sec;
    wlr_log(WLR_INFO,
            "render thread: %s waited %.1f ms, behind %d job%s (%d more over %.0f ms since the "
            "last line)",
            who, waited, ahead, ahead == 1 ? "" : "s", unlogged, LONG_WAIT);
    unlogged = 0;
}

void render_thread_queue(struct render_thread *thread, void (*run)(void *data),
                         void (*done)(void *data), void *data) {
    struct job *job = xcalloc(1, sizeof *job);
    *job = (struct job){.run = run, .done = done, .data = data};
    enqueue(thread, job);
}

int render_thread_fd(const struct render_thread *thread) {
    return thread->fd;
}

void render_thread_dispatch(struct render_thread *thread) {
    uint64_t count;
    while (read(thread->fd, &count, sizeof count) < 0 && errno == EINTR) continue;
    for (;;) {
        pthread_mutex_lock(&thread->lock);
        struct job *job = pop(&thread->finished, &thread->finished_tail);
        pthread_mutex_unlock(&thread->lock);
        if (!job) return;
        if (job->done) job->done(job->data);
        free(job);
    }
}
