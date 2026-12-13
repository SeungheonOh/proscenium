project(
  'proscenium',
  'c',
  version: '0.1.0',
  meson_version: '>=1.3',
  default_options: ['c_std=gnu17', 'warning_level=2', 'buildtype=debugoptimized'],
)

cc = meson.get_compiler('c')
add_project_arguments(
  '-DWLR_USE_UNSTABLE',
  '-Wno-unused-parameter',
  '-Wno-missing-field-initializers',
  '-Wno-sign-compare',
  language: 'c',
)

wlroots = dependency('wlroots-0.20')
wayland_server = dependency('wayland-server')
xkbcommon = dependency('xkbcommon')
libinput = dependency('libinput')
pixman = dependency('pixman-1')
egl = dependency('egl')
glesv2 = dependency('glesv2')
xcb = dependency('xcb')
xcb_icccm = dependency('xcb-icccm')
glib = dependency('glib-2.0')
gobject = dependency('gobject-2.0')
gio = dependency('gio-2.0')
gio_unix = dependency('gio-unix-2.0')
threads = dependency('threads')
math = cc.find_library('m')

# Development packages the system may lack come from scripts/fetch-deps, which
# unpacks them under build/deps/root; installed ones take precedence.
deps_include = meson.project_source_root() / 'build/deps/root/usr/include'

pango = dependency('pangocairo', required: false)
if pango.found()
  media_deps = [pango, dependency('cairo'), dependency('gdk-pixbuf-2.0')]
else
  media_deps = [
    declare_dependency(
      compile_args: [
        '-isystem', deps_include / 'pango-1.0',
        '-isystem', deps_include / 'cairo',
        '-isystem', deps_include / 'harfbuzz',
        '-isystem', deps_include / 'gdk-pixbuf-2.0',
      ],
      link_args: [
        '-l:libpangocairo-1.0.so.0',
        '-l:libpango-1.0.so.0',
        '-l:libcairo.so.2',
        '-l:libgdk_pixbuf-2.0.so.0',
      ],
      dependencies: [glib, gobject, gio],
    ),
  ]
endif

pipewire = dependency('libpipewire-0.3', required: false)
if not pipewire.found()
  pipewire = declare_dependency(
    compile_args: [
      '-isystem', deps_include / 'pipewire-0.3',
      '-isystem', deps_include / 'spa-0.2',
      '-D_REENTRANT',
    ],
    link_args: ['-l:libpipewire-0.3.so.0'],
  )
endif

# Remote access encodes with libavcodec (VA-API, NVENC, V4L2 or x264) and serves HTTPS with OpenSSL.
remote_deps = [
  dependency('libavcodec'), dependency('libavutil'), dependency('libswscale'), dependency('openssl'),
]

compositor_deps = [
  wlroots, wayland_server, xkbcommon, libinput, pixman, egl, glesv2, xcb, xcb_icccm,
  glib, gio, gio_unix, pipewire, threads, math,
] + media_deps + remote_deps

# The remote viewer's page and client bundle, built into the binary.
python = find_program('python3')
remote_page = custom_target(
  'remote-page.h',
  input: 'data/remote.html',
  output: 'remote-page.h',
  command: [python, files('scripts/embed-file'), 'remote_page', '@INPUT@', '@OUTPUT@'],
)
remote_client_js = custom_target(
  'remote-client.h',
  input: 'data/remote-client.js',
  output: 'remote-client.h',
  command: [python, files('scripts/embed-file'), 'remote_client_js', '@INPUT@', '@OUTPUT@'],
)
remote_icon_192 = custom_target(
  'remote-icon-192.h',
  input: 'data/remote-icon-192.png',
  output: 'remote-icon-192.h',
  command: [python, files('scripts/embed-file'), 'remote_icon_192_png', '@INPUT@', '@OUTPUT@'],
)
remote_icon_512 = custom_target(
  'remote-icon-512.h',
  input: 'data/remote-icon-512.png',
  output: 'remote-icon-512.h',
  command: [python, files('scripts/embed-file'), 'remote_icon_512_png', '@INPUT@', '@OUTPUT@'],
)

core_sources = files(
  'src/core/geometry.c',
  'src/core/json.c',
  'src/core/motion.c',
  'src/core/util.c',
)

ui_sources = files(
  'src/ui/instances.c',
  'src/ui/media.c',
  'src/ui/props.c',
  'src/ui/scene.c',
  'src/ui/shader.c',
)

render_sources = files(
  'src/render/gl.c',
  'src/render/gpu.c',
  'src/render/render.c',
  'src/render/renderthread.c',
)

compositor_sources = files(
  'src/compositor/clipboard.c',
  'src/compositor/input.c',
  'src/compositor/main.c',
  'src/compositor/manip.c',
  'src/compositor/output.c',
  'src/compositor/window.c',
  'src/compositor/xdg.c',
  'src/compositor/xwayland.c',
)

stage_sources = files(
  'src/stage/camera.c',
  'src/stage/capture.c',
  'src/stage/content.c',
  'src/stage/display.c',
  'src/stage/link.c',
  'src/stage/picking.c',
  'src/stage/viewport.c',
  'src/stage/stage.c',
)

remote_sources = files(
  'src/remote/remote.c',
  'src/remote/screencast.c',
  'src/remote/share.c',
  'src/remote/stream.c',
)

web_sources = files(
  'src/web/web.c',
  'src/web/webnode.c',
)

sources = core_sources + ui_sources + render_sources + compositor_sources + stage_sources + remote_sources + web_sources

# Server headers of protocols wlroots implements and leaves the header of to us.
wayland_scanner = find_program('wayland-scanner', native: true)
server_protocols = []
foreach name : ['wlr-output-power-management-unstable-v1']
  server_protocols += custom_target(
    name + '-protocol.h',
    input: 'protocols' / name + '.xml',
    output: name + '-protocol.h',
    command: [wayland_scanner, 'server-header', '@INPUT@', '@OUTPUT@'],
  )
endforeach

executable(
  'proscenium',
  sources, server_protocols, remote_page, remote_client_js, remote_icon_192, remote_icon_512,
  include_directories: include_directories('src', 'web'),
  dependencies: compositor_deps,
  install: true,
)

# Chromium for web nodes builds with CMake against CEF; see web/CMakeLists.txt.
cmake = find_program('cmake', required: get_option('web'))
if cmake.found()
  web_build = meson.current_build_dir() / 'web'
  custom_target(
    'proscenium-web-helper',
    output: 'proscenium-web-helper.stamp',
    command: [
      'sh', '-c',
      '"$0" -S "$1" -B "$2" -G Ninja -DCMAKE_BUILD_TYPE=Release >/dev/null'
        + ' && "$0" --build "$2" && touch "$3"',
      cmake, meson.project_source_root() / 'web', web_build, '@OUTPUT@',
    ],
    build_by_default: get_option('web').enabled(),
    build_always_stale: true,
    console: true,
  )
endif

# Native tests run with meson test.
# test-web needs the helper (-Dweb=enabled): `build/meson/test-web HELPER`.
test_include = include_directories('src')
gbm = dependency('gbm', required: false)

test_render = executable(
  'test-render',
  'tests/test-render.c', 'src/render/render.c', 'src/ui/instances.c', 'src/render/gl.c',
  'src/core/geometry.c', 'src/core/util.c',
  include_directories: test_include,
  dependencies: [wlroots, egl, glesv2, gbm, math],
  build_by_default: false,
)
test('render', test_render)
# Mesa can also exercise the renderer without instanced arrays on a GLES 3 host.
test('render-gles2', test_render,
  env: ['MESA_GLES_VERSION_OVERRIDE=2.0', 'MESA_EXTENSION_OVERRIDE=-GL_EXT_instanced_arrays'],
  is_parallel: false,
)

test_scene = executable(
  'test-scene',
  'tests/test-scene.c', 'src/ui/scene.c', 'src/ui/props.c', 'src/ui/shader.c',
  core_sources,
  include_directories: test_include,
  dependencies: [wlroots, glib, math],
  build_by_default: false,
)
test('scene', test_scene)

test_gpu = executable(
  'test-gpu',
  'tests/test-gpu.c', 'src/render/gpu.c', 'src/render/gl.c',
  'src/core/geometry.c', 'src/core/util.c',
  include_directories: test_include,
  dependencies: [wlroots, egl, glesv2, gbm, math],
  build_by_default: false,
)
test('gpu', test_gpu, is_parallel: false)

test_picking = executable(
  'test-picking',
  'tests/test-picking.c', 'src/stage/picking.c', 'src/core/geometry.c', 'src/core/util.c',
  include_directories: test_include,
  dependencies: [wayland_server, math],
  build_by_default: false,
)
test('picking', test_picking)

test_media = executable(
  'test-media',
  'tests/test-media.c', 'src/ui/media.c', 'src/core/util.c',
  include_directories: test_include,
  dependencies: [wlroots, threads, math] + media_deps,
  build_by_default: false,
)
test('media', test_media)

# The portal bridge owns a bus name, so it runs on a session bus of its own.
test_screencast = executable(
  'test-screencast',
  'tests/test-screencast.c', 'src/remote/screencast.c', 'src/core/util.c',
  include_directories: test_include,
  dependencies: [wlroots, glib, gio, gio_unix, pipewire, threads],
  build_by_default: false,
)
dbus_run_session = find_program('dbus-run-session', required: false)
if dbus_run_session.found()
  test('screencast', dbus_run_session, args: ['--', test_screencast], timeout: 120)
endif

executable(
  'test-web',
  'tests/test-web.c', 'src/web/web.c', 'src/core/json.c', 'src/core/geometry.c', 'src/core/util.c',
  include_directories: [test_include, include_directories('web')],
  dependencies: [wlroots, wayland_server, xkbcommon, egl, glesv2, gbm, threads, math],
  # Built with the helper, so the two never disagree on web/protocol.h.
  build_by_default: get_option('web').enabled(),
)

# proscenium-drive plays scripted input into headless sessions (tests/headless.sh).
wayland_client = dependency('wayland-client')
drive_protocols = []
foreach name : ['wlr-virtual-pointer-unstable-v1', 'virtual-keyboard-unstable-v1']
  xml = 'tests/protocols' / name + '.xml'
  drive_protocols += custom_target(
    name + '-client-header',
    input: xml,
    output: name + '-client-protocol.h',
    command: [wayland_scanner, 'client-header', '@INPUT@', '@OUTPUT@'],
  )
  drive_protocols += custom_target(
    name + '-code',
    input: xml,
    output: name + '-protocol.c',
    command: [wayland_scanner, 'private-code', '@INPUT@', '@OUTPUT@'],
  )
endforeach
executable('proscenium-drive', 'tests/drive.c', drive_protocols,
           dependencies: [wayland_client, xkbcommon])
