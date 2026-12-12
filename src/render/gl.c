#include "render/gl.h"

#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl3.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <wlr/util/log.h>

#include "core/util.h"

GLuint gl_create_texture(int width, int height, const void *pixels, GLenum format) {
    GLuint texture = 0;
    glGenTextures(1, &texture);
    if (!texture) return 0;
    glBindTexture(GL_TEXTURE_2D, texture);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    gl_upload_texture(texture, width, height, pixels, format);
    return texture;
}

void gl_upload_texture(GLuint texture, int width, int height, const void *pixels, GLenum format) {
    glBindTexture(GL_TEXTURE_2D, texture);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
    /* GLES requires the internal format to match the pixel format. */
    glTexImage2D(GL_TEXTURE_2D, 0, (GLint)format, width, height, 0, format, GL_UNSIGNED_BYTE,
                 pixels);
    glBindTexture(GL_TEXTURE_2D, 0);
}

void gl_delete_texture(GLuint texture) {
    if (texture) glDeleteTextures(1, &texture);
}

struct render_target *render_target_create(int width, int height, bool mipmapped) {
    struct render_target *target = xcalloc(1, sizeof(*target));
    *target = (struct render_target){.width = width, .height = height};
    target->texture = gl_create_texture(width, height, NULL, GL_RGBA);
    if (!target->texture) {
        wlr_log(WLR_ERROR, "Cannot create a %dx%d render target texture", width, height);
        free(target);
        return NULL;
    }
    if (mipmapped) {
        glBindTexture(GL_TEXTURE_2D, target->texture);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
        glBindTexture(GL_TEXTURE_2D, 0);
    }
    GLint previous = 0;
    glGetIntegerv(GL_FRAMEBUFFER_BINDING, &previous);
    glGenFramebuffers(1, &target->framebuffer);
    glBindFramebuffer(GL_FRAMEBUFFER, target->framebuffer);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, target->texture, 0);
    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    glBindFramebuffer(GL_FRAMEBUFFER, (GLuint)previous);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        wlr_log(WLR_ERROR, "Render target %dx%d is incomplete (0x%x)", width, height, status);
        render_target_destroy(target);
        return NULL;
    }
    return target;
}

void render_target_destroy(struct render_target *target) {
    if (!target) return;
    if (target->framebuffer) glDeleteFramebuffers(1, &target->framebuffer);
    gl_delete_texture(target->texture);
    free(target);
}

void render_target_generate_mipmaps(const struct render_target *target) {
    glBindTexture(GL_TEXTURE_2D, target->texture);
    glGenerateMipmap(GL_TEXTURE_2D);
    glBindTexture(GL_TEXTURE_2D, 0);
}

void gl_save_binding(struct gl_binding *saved) {
    glGetIntegerv(GL_FRAMEBUFFER_BINDING, &saved->framebuffer);
    glGetIntegerv(GL_VIEWPORT, saved->viewport);
}

void gl_restore_binding(const struct gl_binding *saved) {
    glBindFramebuffer(GL_FRAMEBUFFER, (GLuint)saved->framebuffer);
    glViewport(saved->viewport[0], saved->viewport[1], saved->viewport[2], saved->viewport[3]);
}

void render_target_bind(const struct render_target *target, struct gl_binding *saved) {
    if (saved) gl_save_binding(saved);
    glBindFramebuffer(GL_FRAMEBUFFER, target->framebuffer);
    glViewport(0, 0, target->width, target->height);
}

void render_target_bind_offset(const struct render_target *target, int x, int y, int buffer_width,
                               int buffer_height, struct gl_binding *saved) {
    gl_save_binding(saved);
    glBindFramebuffer(GL_FRAMEBUFFER, target->framebuffer);
    glViewport(-x, -y, buffer_width, buffer_height);
}

void gl_copy_framebuffer(const struct render_target *target, int x, int y, int width, int height,
                         int source_x, int source_y) {
    /* The read buffer has no alpha when the output is (XRGB, as nested and most DRM outputs
     * are): NVIDIA refuses to expand it into the RGBA target, "unable to up-convert the
     * component count". Reading RGBA asks for the same pixels in the form every driver takes
     * (alpha 1), and it is only paid where such an output is copied from. */
    GLint read_format = GL_RGBA;
    /* Both the format query and the readback that replaces the copy are ES3. */
    if (gl_readback_supported()) glGetIntegerv(GL_IMPLEMENTATION_COLOR_READ_FORMAT, &read_format);
    glBindTexture(GL_TEXTURE_2D, target->texture);
    if (read_format == GL_RGBA) {
        glCopyTexSubImage2D(GL_TEXTURE_2D, 0, x, y, source_x, source_y, width, height);
    } else {
        size_t stride = (size_t)width * 4;
        uint8_t *pixels = xmalloc(stride * height);
        gl_read_pixels(source_x, source_y, width, height, pixels);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 4);
        glTexSubImage2D(GL_TEXTURE_2D, 0, x, y, width, height, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
        free(pixels);
    }
    glBindTexture(GL_TEXTURE_2D, 0);
}

void gl_read_pixels(int x, int y, int width, int height, void *pixels) {
    GLint alignment = 4;
    glGetIntegerv(GL_PACK_ALIGNMENT, &alignment);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(x, y, width, height, GL_RGBA, GL_UNSIGNED_BYTE, pixels);
    glPixelStorei(GL_PACK_ALIGNMENT, alignment);
}

bool gl_readback_supported(void) {
    static int major = -1;
    if (major < 0) {
        const char *version = (const char *)glGetString(GL_VERSION);
        if (!version) return false;
        if (sscanf(version, "OpenGL ES %d", &major) != 1) major = 0;
    }
    return major >= 3;
}

/* A sync file signalled once the commands so far are done, or -1 where EGL makes none. */
static int native_fence(void) {
    static PFNEGLCREATESYNCKHRPROC create;
    static PFNEGLDESTROYSYNCKHRPROC destroy;
    static PFNEGLDUPNATIVEFENCEFDANDROIDPROC dup_fd;
    static int usable = -1;
    EGLDisplay display = eglGetCurrentDisplay();
    if (usable < 0) {
        const char *vendor = (const char *)glGetString(GL_VENDOR);
        const char *extensions = display ? eglQueryString(display, EGL_EXTENSIONS) : NULL;
        usable = !(vendor && strstr(vendor, "freedreno")) && extensions &&
                 strstr(extensions, "EGL_ANDROID_native_fence_sync") &&
                 strstr(extensions, "EGL_KHR_fence_sync");
        if (usable) {
            create = (PFNEGLCREATESYNCKHRPROC)eglGetProcAddress("eglCreateSyncKHR");
            destroy = (PFNEGLDESTROYSYNCKHRPROC)eglGetProcAddress("eglDestroySyncKHR");
            dup_fd = (PFNEGLDUPNATIVEFENCEFDANDROIDPROC)eglGetProcAddress(
                "eglDupNativeFenceFDANDROID");
            usable = create && destroy && dup_fd;
        }
    }
    if (!usable || display == EGL_NO_DISPLAY) return -1;
    EGLSyncKHR sync = create(display, EGL_SYNC_NATIVE_FENCE_ANDROID, NULL);
    if (sync == EGL_NO_SYNC_KHR) return -1;
    /* The fence's file exists once its commands reach the GPU. */
    glFlush();
    int fd = dup_fd(display, sync);
    destroy(display, sync);
    return fd == EGL_NO_NATIVE_FENCE_FD_ANDROID ? -1 : fd;
}

bool gl_readback_start(struct gl_readback *readback, int x, int y, int width, int height) {
    *readback = (struct gl_readback){.fd = -1, .size = (size_t)width * height * 4};
    glGenBuffers(1, &readback->buffer);
    if (!readback->buffer) return false;
    GLint alignment = 4;
    glGetIntegerv(GL_PACK_ALIGNMENT, &alignment);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glBindBuffer(GL_PIXEL_PACK_BUFFER, readback->buffer);
    glBufferData(GL_PIXEL_PACK_BUFFER, (GLsizeiptr)readback->size, NULL, GL_STREAM_READ);
    glReadPixels(x, y, width, height, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
    glBindBuffer(GL_PIXEL_PACK_BUFFER, 0);
    glPixelStorei(GL_PACK_ALIGNMENT, alignment);
    readback->fence = glFenceSync(GL_SYNC_GPU_COMMANDS_COMPLETE, 0);
    readback->fd = native_fence();
    glFlush();
    if (readback->fence) return true;
    gl_readback_release(readback);
    return false;
}

const void *gl_readback_map(struct gl_readback *readback) {
    if (readback->mapped) return readback->mapped;
    if (!readback->fence) return NULL;
    /* At most a second: pixels that take longer are not coming. */
    GLenum status =
        glClientWaitSync(readback->fence, GL_SYNC_FLUSH_COMMANDS_BIT, 1000000000);
    if (status != GL_ALREADY_SIGNALED && status != GL_CONDITION_SATISFIED) return NULL;
    glBindBuffer(GL_PIXEL_PACK_BUFFER, readback->buffer);
    readback->mapped =
        glMapBufferRange(GL_PIXEL_PACK_BUFFER, 0, (GLsizeiptr)readback->size, GL_MAP_READ_BIT);
    glBindBuffer(GL_PIXEL_PACK_BUFFER, 0);
    return readback->mapped;
}

void gl_readback_release(struct gl_readback *readback) {
    if (readback->mapped) {
        glBindBuffer(GL_PIXEL_PACK_BUFFER, readback->buffer);
        glUnmapBuffer(GL_PIXEL_PACK_BUFFER);
        glBindBuffer(GL_PIXEL_PACK_BUFFER, 0);
    }
    if (readback->fence) glDeleteSync(readback->fence);
    if (readback->buffer) glDeleteBuffers(1, &readback->buffer);
    if (readback->fd >= 0) close(readback->fd);
    *readback = (struct gl_readback){.fd = -1};
}
