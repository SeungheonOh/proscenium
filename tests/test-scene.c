/* Wire values and motion across stage commits, without a display or renderer. */
#include "ui/scene.h"

#include <math.h>
#include <stdio.h>

#define CHECK(expr)                                                                                \
    do {                                                                                           \
        if (!(expr)) {                                                                             \
            fprintf(stderr, "FAIL %s:%d: %s %s\n", __FILE__, __LINE__, #expr, error.message);      \
            exit(1);                                                                               \
        }                                                                                          \
    } while (0)

#define TWEEN "\"transition\":{\"x\":{\"type\":\"tween\",\"duration\":1,\"ease\":null}}"

static struct protocol_error error;

/* A null kind updates an existing node. */
static void declare(struct scene *scene, int id, const char *kind, const char *props) {
    struct json_document document;
    CHECK(json_parse(props, strlen(props), &document, error.message, sizeof error.message));
    if (kind) {
        struct json_value type = {.type = JSON_STRING, .string = {(char *)kind, strlen(kind)}};
        CHECK(scene_create_node(scene, id, &type, document.root, scene->shown_at, &error));
        CHECK(scene_insert(scene, 0, id, 0, &error));
    } else {
        CHECK(scene_update(scene, id, document.root, scene->shown_at, &error));
    }
    json_document_finish(&document);
}

static double x(struct scene *scene, int id) {
    return node_number(scene_node(scene, id), PROP_X, -1);
}

/* A rejected edit owns any partially decoded declarations until cleanup. */
static void test_rejected_edit(void) {
    struct scene scene;
    scene_init(&scene);
    declare(&scene, 1, "group", "{\"x\":3}");
    scene_finish_commit(&scene, 0);
    const char *invalid[] = {
        "{\"x\":7," TWEEN ",\"shaders\":[{}]}",
        "{\"x\":9,\"layoutId\":\"new\",\"transition\":{\"x\":false}}",
        "{\"x\":11,\"shaders\":[],\"opacity\":\"wrong\"}",
        "{\"x\":13,\"interaction\":{\"hover\":{\"x\":42},\"press\":{\"visible\":false}}}",
        "{\"x\":14,\"interaction\":{\"progress\":{\"id\":\"a\"}}}",
        "{\"x\":15,\"interaction\":{\"progress\":{\"id\":\"a\\u0000b\",\"to\":{\"x\":42}}}}",
    };
    for (size_t i = 0; i < ARRAY_LENGTH(invalid); i++) {
        struct json_document doc;
        struct protocol_error failure = {0};
        CHECK(
            json_parse(invalid[i], strlen(invalid[i]), &doc, error.message, sizeof error.message));
        CHECK(!scene_update(&scene, 1, doc.root, 0, &failure));
        CHECK(failure.message[0] && x(&scene, 1) == 3 && !scene.active.length);
        json_document_finish(&doc);
    }
    declare(&scene, 1, NULL, "{\"x\":18,\"shaders\":[]}");
    scene_finish_commit(&scene, 0);
    CHECK(x(&scene, 1) == 18 && !scene.active.length);
    scene_finish(&scene);
}

static bool test_screen_space(void *data, const char *name, struct mat3 *out) {
    CHECK(!strcmp(name, "right"));
    *out = mat3_translation(600, 0);
    return true;
}

static void test_window_handover(void) {
    struct scene scene;
    scene_init(&scene);
    scene.screen_space = test_screen_space;
    declare(&scene, 1, "window", "{\"window\":1,\"x\":120}");
    declare(&scene, 2, "window", "{\"window\":2,\"x\":360}");
    declare(&scene, 3, "group", "{\"layoutId\":\"chip\",\"x\":10," TWEEN "}");
    CHECK(scene_insert(&scene, 1, 3, 0, &error));
    scene_finish_commit(&scene, 0);
    declare(&scene, 3, NULL, "{\"x\":110}");
    scene_finish_commit(&scene, 0);
    scene_advance(&scene, 0.5, 0);
    CHECK(scene_remove(&scene, 1, 3, &error));
    declare(&scene, 4, "group",
            "{\"layoutId\":\"chip\",\"transition\":{\"x\":{\"type\":\"spring\"}}}");
    CHECK(scene_insert(&scene, 2, 4, 0, &error));
    scene_finish_commit(&scene, 0.5);
    /* An omitted x targets zero, starting from the old position and velocity. */
    struct node *chip = scene_node(&scene, 4);
    CHECK(fabs(x(&scene, 4) + 180) < 1e-6);
    CHECK(node_target(chip, PROP_X, 99) == 0);
    CHECK(fabs(chip->channels[PROP_X].items->start_velocity - 100) < 1e-6);
    CHECK(scene_remove(&scene, 2, 4, &error));
    declare(&scene, 5, "screen", "{\"output\":\"right\",\"x\":30}");
    declare(&scene, 6, "group", "{\"layoutId\":\"chip\",\"x\":10," TWEEN "}");
    CHECK(scene_insert(&scene, 5, 6, 0, &error));
    scene_finish_commit(&scene, 0.5);
    CHECK(fabs(x(&scene, 6) + 450) < 1e-6);
    scene_finish(&scene);
}

static void test_feedback(void) {
    struct scene scene;
    scene_init(&scene);
    declare(
        &scene, 1, "group",
        "{\"x\":0," TWEEN ",\"interaction\":{\"hover\":{\"x\":20,\"opacity\":0.8},"
        "\"press\":{\"x\":10,\"transform\":[[\"scale\",0.9,0.9,1]]},\"focus\":{\"opacity\":0.6}}}");
    scene_finish_commit(&scene, 0);
    struct node *node = scene_node(&scene, 1);
    CHECK(node_pointer_feedback(node));
    CHECK(scene_feedback(&scene, node, true, false, false));
    CHECK(!scene_feedback(&scene, node, true, false, false));
    CHECK(node_target(node, PROP_X, -1) == 20);
    CHECK(node_number(node, PROP_OPACITY, 0) == 0.8);
    scene_advance(&scene, 0.25, 0);
    CHECK(fabs(x(&scene, 1) - 5) < 1e-6);
    CHECK(scene_feedback(&scene, node, true, true, true));
    CHECK(node_target(node, PROP_X, -1) == 10 && node_number(node, PROP_OPACITY, 0) == 0.6);
    CHECK(node_matrix(node, 1, 1).m[0] == 0.9);
    /* Updating the resting value during a press should leave the press intact. */
    declare(&scene, 1, NULL, "{\"x\":50,\"opacity\":0.3}");
    CHECK(node_target(node, PROP_X, -1) == 10 && node_number(node, PROP_OPACITY, 0) == 0.6);
    CHECK(scene_feedback(&scene, node, true, false, false));
    CHECK(node_target(node, PROP_X, -1) == 20 && node_number(node, PROP_OPACITY, 0) == 0.8);
    CHECK(node_matrix(node, 1, 1).m[0] == 1);
    scene_advance(&scene, 0.5, 0.25);
    double before = x(&scene, 1);
    declare(&scene, 1, NULL, "{\"x\":51}");
    scene_advance(&scene, 0.75, 0.5);
    CHECK(fabs(x(&scene, 1) - before - 3.75) < 1e-6);
    declare(&scene, 1, NULL, "{\"interaction\":null}");
    CHECK(!node_pointer_feedback(node) && !scene.interactions.length);
    CHECK(node_target(node, PROP_X, -1) == 51 && node_number(node, PROP_OPACITY, 0) == 0.3);
    scene_finish(&scene);
}

static void test_feedback_exit(void) {
    struct scene scene;
    scene_init(&scene);
    declare(&scene, 1, "group",
            "{\"x\":40," TWEEN ",\"initial\":{\"x\":0},\"interaction\":{\"hover\":{\"x\":80}},"
            "\"exit\":{\"x\":100,\"transition\":{\"x\":{\"type\":\"tween\",\"duration\":0.5,"
            "\"ease\":null}}}}");
    struct node *node = scene_node(&scene, 1);
    scene_finish_commit(&scene, 0);
    scene_advance(&scene, 0.5, 0);
    CHECK(fabs(x(&scene, 1) - 20) < 1e-6);
    CHECK(scene_feedback(&scene, node, true, false, false));
    scene_advance(&scene, 1, 0.5);
    CHECK(fabs(x(&scene, 1) - 50) < 1e-6);
    CHECK(scene_remove(&scene, 0, 1, &error));
    scene_finish_commit(&scene, 1);
    CHECK(!scene_feedback(&scene, node, false, false, false));
    scene_advance(&scene, 1.25, 1);
    CHECK(fabs(node_number(node, PROP_X, -1) - 75) < 1e-6);
    scene_advance(&scene, 1.6, 1.25);
    CHECK(!scene.interactions.length && !scene.active.length && !scene.exiting.length);
    scene_finish(&scene);
}

static void test_progress(void) {
    struct scene scene;
    scene_init(&scene);
    struct shaders shaders;
    shaders_init(&shaders);
    scene.shaders = &shaders;
    const char *shader =
        "{\"id\":\"paint\",\"stage\":\"paint\",\"source\":\"\",\"uniforms\":{\"amount\":1}}";
    struct json_document doc;
    struct shader *defined;
    CHECK(json_parse(shader, strlen(shader), &doc, error.message, sizeof error.message));
    CHECK(shaders_define(&shaders, doc.root, &defined, &error));
    json_document_finish(&doc);

    declare(&scene, 1, "group",
            "{\"x\":10,\"interaction\":{\"progress\":{\"id\":\"page\",\"to\":{\"x\":110,"
            "\"transform\":[[\"scale\",2,2,1]],\"shaders\":{\"box\":{\"amount\":1}}}},"
            "\"hover\":{\"shaders\":{\"box\":{\"amount\":0.1}}}},"
            "\"shaders\":[{\"id\":\"box\",\"shader\":\"paint\",\"uniforms\":{\"amount\":0.2}}]}");
    declare(&scene, 2, "group",
            "{\"interaction\":{\"progress\":{\"id\":\"page\",\"to\":{\"opacity\":0}}}}");
    declare(&scene, 3, "gesture-binding",
            "{\"gesture\":\"swipe\","
            "\"interaction\":{\"id\":\"page\",\"axis\":\"y\",\"distance\":-200}}");
    scene_finish_commit(&scene, 0);
    struct node *first = scene_node(&scene, 1), *second = scene_node(&scene, 2);
    struct node *binding = scene_node(&scene, 3);
    CHECK(scene_progress_begin(&scene, binding, 1));
    CHECK(scene_progress_update(&scene, binding, 50, -80, 1.02));
    CHECK(fabs(x(&scene, 1) - 50) < 1e-6);
    CHECK(fabs(node_matrix(first, 1, 1).m[0] - 1.4) < 1e-6);
    CHECK(fabs(node_number(second, PROP_OPACITY, 0) - 0.6) < 1e-6);
    CHECK(fabs(first->shadings[0].channels->value - 0.52) < 1e-6);
    CHECK(scene_feedback(&scene, first, true, false, false));
    CHECK(fabs(first->shadings[0].channels->value - 0.1) < 1e-6);
    CHECK(scene_feedback(&scene, first, false, false, false));
    CHECK(fabs(first->shadings[0].channels->value - 0.52) < 1e-6);
    /* A fast swipe below halfway carries to 1. Both nodes share a single spring. */
    CHECK(scene_progress_end(&scene, binding, false, 1.03, NULL));
    CHECK(scene_settling(&scene) && scene.active.length == 1);
    scene_advance(&scene, 0.03, 0);
    double at = x(&scene, 1);
    CHECK(at > 50 && at < 110);
    CHECK(fabs(at + 100 * node_number(second, PROP_OPACITY, 0) - 110) < 1e-6);
    /* Reversing mid-flight starts from the displayed value, cancellation
     * resumes its destination, and a paused drag has no stale momentum. */
    CHECK(scene_progress_begin(&scene, binding, 2) && x(&scene, 1) == at);
    CHECK(scene_progress_update(&scene, binding, 0, 100, 2.03));
    CHECK(x(&scene, 1) < at);
    CHECK(scene_progress_end(&scene, binding, true, 2.04, NULL));
    scene_advance(&scene, 3, 0.03);
    CHECK(x(&scene, 1) == 110 && !scene_settling(&scene));
    /* A second input device can take over at the other endpoint. */
    declare(&scene, 4, "pointer-binding", "{\"interaction\":{\"id\":\"page\",\"distance\":100}}");
    scene_finish_commit(&scene, 3);
    struct node *pointer = scene_node(&scene, 4);
    CHECK(scene_progress_begin(&scene, pointer, 3));
    CHECK(x(&scene, 1) == 110);
    CHECK(scene_progress_update(&scene, pointer, -60, 0, 3.03));
    CHECK(fabs(x(&scene, 1) - 50) < 1e-6);
    CHECK(scene_progress_end(&scene, pointer, false, 3.4, NULL));
    scene_advance(&scene, 6, 3);
    CHECK(x(&scene, 1) == 10 && node_number(second, PROP_OPACITY, 0) == 1);
    /* A new declaration replaces the actual shader channels. */
    declare(&scene, 1, NULL,
            "{\"shaders\":[{\"id\":\"box\",\"shader\":\"paint\",\"uniforms\":{\"amount\":0.4}}]}");
    CHECK(scene_progress_begin(&scene, binding, 4));
    CHECK(scene_progress_update(&scene, binding, 0, -100, 4.03));
    CHECK(fabs(first->shadings[0].channels->value - 0.7) < 1e-6);
    CHECK(scene_remove(&scene, 0, 3, &error));
    CHECK(scene_remove(&scene, 0, 4, &error));
    scene_finish_commit(&scene, 6);
    CHECK(x(&scene, 1) == 10 && first->shadings[0].channels->value == 0.4);
    scene_finish(&scene);
    shaders_finish(&shaders, NULL);
}

static void test_progress_handover(void) {
    struct scene scene;
    scene_init(&scene);
    const char *driver = "{\"interaction\":{\"id\":\"tray\",\"distance\":100}}";
    declare(&scene, 1, "group",
            "{\"interaction\":{\"progress\":{\"id\":\"tray\",\"to\":{\"x\":100}}}}");
    declare(&scene, 2, "gesture-binding", driver);
    declare(&scene, 3, "pointer-binding", driver);
    scene_finish_commit(&scene, 0);
    struct node *swipe = scene_node(&scene, 2);
    CHECK(scene_progress_begin(&scene, swipe, 0));
    CHECK(scene_progress_update(&scene, swipe, 65, 0, 0.1));
    CHECK(scene_progress_end(&scene, swipe, false, 0.3, NULL));
    scene_advance(&scene, 0.04, 0);
    double moving = x(&scene, 1);
    CHECK(moving > 65 && moving < 100);
    CHECK(scene_remove(&scene, 0, 2, &error));
    scene_finish_commit(&scene, 0.04);
    CHECK(x(&scene, 1) == moving);
    scene_advance(&scene, 3, 0.04);
    CHECK(x(&scene, 1) == 100 && !scene_settling(&scene));

    /* A keyed replacement keeps the settled stop. Taking the binding away
     * mid-drag cancels back to that stop on the surviving driver. */
    CHECK(scene_remove(&scene, 0, 3, &error));
    declare(&scene, 4, "pointer-binding", driver);
    scene_finish_commit(&scene, 3);
    CHECK(x(&scene, 1) == 100);
    struct node *pointer = scene_node(&scene, 4);
    CHECK(scene_progress_begin(&scene, pointer, 3));
    CHECK(scene_progress_update(&scene, pointer, -70, 0, 3.1));
    declare(&scene, 5, "gesture-binding", driver);
    declare(&scene, 4, NULL, "{\"interaction\":null}");
    scene_finish_commit(&scene, 3);
    CHECK(fabs(x(&scene, 1) - 30) < 1e-6);
    scene_advance(&scene, 6, 3);
    CHECK(x(&scene, 1) == 100);
    CHECK(scene_remove(&scene, 0, 5, &error));
    scene_finish_commit(&scene, 6);
    CHECK(x(&scene, 1) == 0 && !scene_settling(&scene));
    scene_finish(&scene);
}

/* A release curve may overshoot. Re-grabbing must neither jump the
 * content nor interpret that overshoot as motion in the opposite direction. */
static void test_progress_overshoot(void) {
    struct scene scene;
    scene_init(&scene);
    declare(&scene, 1, "group",
            "{\"interaction\":{\"progress\":{\"id\":\"slide\",\"to\":{\"x\":100}}}}");
    declare(&scene, 2, "pointer-binding",
            "{\"interaction\":{\"id\":\"slide\",\"distance\":100},"
            "\"transition\":{\"default\":{\"type\":\"curve\",\"duration\":1,"
            "\"points\":[0,1.5,1]}}}");
    scene_finish_commit(&scene, 0);
    struct node *binding = scene_node(&scene, 2);
    struct progress_release release;
    for (int i = 0; i < 2; i++) {
        double start = 2 * i;
        double direction = i ? -1 : 1;
        CHECK(scene_progress_begin(&scene, binding, start));
        CHECK(scene_progress_update(&scene, binding, 60 * direction, 0, start + 0.01));
        CHECK(scene_progress_end(&scene, binding, false, start + 0.02, NULL));
        scene_advance(&scene, start + 0.5, start);
        double at = x(&scene, 1);
        CHECK(fabs(at - (i ? -20 : 120)) < 1e-6);
        CHECK(scene_progress_begin(&scene, binding, start + 0.5));
        CHECK(scene_progress_update(&scene, binding, direction, 0, start + 0.51));
        CHECK(x(&scene, 1) == at);
        CHECK(scene_progress_update(&scene, binding, -direction, 0, start + 0.52));
        CHECK(fabs(x(&scene, 1) - (at - direction)) < 1e-6);
        CHECK(scene_progress_end(&scene, binding, false, start + 0.7, &release));
        CHECK(release.value == 1 - i && release.destination == 1 - i);
        scene_advance(&scene, start + 2, start + 0.5);
        CHECK(x(&scene, 1) == 100 * (1 - i));
    }
    scene_finish(&scene);
}

static void test_progress_snap(void) {
    struct scene scene;
    scene_init(&scene);
    declare(&scene, 1, "group",
            "{\"interaction\":{\"progress\":{\"id\":\"tray\",\"to\":{\"x\":100}}}}");
    declare(&scene, 2, "pointer-binding",
            "{\"interaction\":{\"id\":\"tray\",\"distance\":100,\"snap\":{\"points\":[0,0.4,1],"
            "\"threshold\":0.25,\"projection\":0}}}");
    scene_finish_commit(&scene, 0);
    struct node *binding = scene_node(&scene, 2);
    /* A quick flick cannot skip the middle stop when projection is zero. */
    CHECK(scene_progress_begin(&scene, binding, 0));
    CHECK(scene_progress_update(&scene, binding, 14, 0, 0.01));
    struct progress_release decision;
    CHECK(scene_progress_end(&scene, binding, false, 0.02, &decision));
    CHECK(fabs(decision.value - 0.14) < 1e-6 && decision.destination == 0.4);
    CHECK(!scene_progress_end(&scene, binding, false, 0.03, &decision));
    scene_advance(&scene, 3, 0);
    CHECK(x(&scene, 1) == 40);
    /* Each interval has its own cutoff. From .4 the next one is .55. */
    CHECK(scene_progress_begin(&scene, binding, 3));
    CHECK(scene_progress_update(&scene, binding, 13, 0, 3.05));
    CHECK(scene_progress_end(&scene, binding, false, 3.25, NULL));
    scene_advance(&scene, 6, 3);
    CHECK(x(&scene, 1) == 40);
    CHECK(scene_progress_begin(&scene, binding, 6));
    CHECK(scene_progress_update(&scene, binding, 16, 0, 6.05));
    CHECK(scene_progress_end(&scene, binding, false, 6.06, NULL));
    scene_advance(&scene, 9, 6);
    CHECK(x(&scene, 1) == 100);
    /* Hot changes preserve a held binding and use the current release rule. */
    CHECK(scene_progress_begin(&scene, binding, 9));
    CHECK(scene_progress_update(&scene, binding, -20, 0, 9.05));
    declare(&scene, 2, NULL,
            "{\"interaction\":{\"id\":\"tray\",\"distance\":100,"
            "\"snap\":{\"projection\":0.3}}}");
    scene_finish_commit(&scene, 9);
    CHECK(x(&scene, 1) == 80);
    CHECK(scene_progress_end(&scene, binding, false, 9.06, NULL));
    scene_advance(&scene, 12, 9);
    CHECK(x(&scene, 1) == 0);

    const char *bad[] = {"false",
                         "{\"points\":[0,0.5,0.5,1]}",
                         "{\"points\":[0.1,1]}",
                         "{\"points\":[0,0.5]}",
                         "{\"points\":[0,\"a\",1]}",
                         "{\"points\":[]}",
                         "{\"threshold\":0}",
                         "{\"threshold\":1.1}",
                         "{\"projection\":-1}",
                         "{\"projection\":true}",
                         "{\"unknown\":1}"};
    for (size_t i = 0; i < ARRAY_LENGTH(bad); i++) {
        char text[256];
        snprintf(text, sizeof text, "{\"interaction\":{\"id\":\"tray\",\"snap\":%s}}", bad[i]);
        struct json_document doc;
        struct protocol_error failure = {0};
        CHECK(json_parse(text, strlen(text), &doc, error.message, sizeof error.message));
        CHECK(!scene_update(&scene, 2, doc.root, 12, &failure) && failure.message[0]);
        json_document_finish(&doc);
    }
    CHECK(scene_progress_begin(&scene, binding, 12));
    CHECK(scene_progress_update(&scene, binding, 55, 0, 12.05));
    CHECK(fabs(x(&scene, 1) - 55) < 1e-6);
    scene_finish(&scene);
}

static void test_handover(void) {
    struct scene scene;
    scene_init(&scene);
    declare(&scene, 1, "group", "{\"x\":12,\"layoutId\":\"panel\"}");
    declare(&scene, 2, "group", "{\"x\":27,\"layoutId\":\"panel\"}");
    declare(&scene, 3, "window", "{\"x\":45,\"window\":9}");
    scene_finish_commit(&scene, 0);

    /* Reversed creation order and recycled node ids. A window's implicit identity
     * can become explicit. Only the first removal and first claim of a name count. */
    scene_clear(&scene);
    declare(&scene, 1, "group", "{\"x\":100,\"layoutId\":\"window:9\"," TWEEN "}");
    declare(&scene, 2, "group", "{\"x\":100,\"layoutId\":\"panel\"," TWEEN "}");
    declare(&scene, 3, "group", "{\"x\":100,\"layoutId\":\"panel\"," TWEEN "}");
    scene_finish_commit(&scene, 0);
    CHECK(x(&scene, 1) == 45);
    CHECK(x(&scene, 2) == 12);
    CHECK(x(&scene, 3) == 100);
    scene_advance(&scene, 0.5, 0);
    CHECK(fabs(x(&scene, 2) - 56) < 1e-6);
    scene_clear(&scene);
    scene_finish_commit(&scene, 0.5);
    scene_advance(&scene, 2, 1.99);
    CHECK(!scene.active.length && !scene.begun.length);
    scene_finish(&scene);
}

static void test_retarget(void) {
    struct scene scene;
    scene_init(&scene);
    declare(&scene, 1, "group", "{\"x\":0}");
    declare(&scene, 2, "group", "{\"x\":0}");
    scene_finish_commit(&scene, 0);
    declare(&scene, 1, NULL, "{\"x\":50," TWEEN "}");
    declare(&scene, 1, NULL, "{\"x\":10,\"transition\":null}");
    declare(&scene, 1, NULL, "{\"x\":110," TWEEN "}");
    scene_finish_commit(&scene, 0);
    CHECK(scene.active.length == 1 && scene.fresh.length == 1);
    scene_advance(&scene, 1.125, 1);
    CHECK(fabs(x(&scene, 1) - 22.5) < 1e-6);
    declare(&scene, 2, NULL, "{\"x\":100," TWEEN "}");
    scene_finish_commit(&scene, scene.shown_at);
    scene_advance(&scene, 1.25, 1.125);
    CHECK(scene.begun.length == 2);
    scene_delay_starts(&scene, 1, 0.125);
    CHECK(scene.begun.length == 1);
    scene_restart_starts(&scene, 1.125);
    CHECK(scene.fresh.length == 1 && !scene.begun.length);
    scene_advance(&scene, 1.375, 1.25);
    CHECK(fabs(x(&scene, 1) - 35) < 1e-6);
    CHECK(fabs(x(&scene, 2) - 12.5) < 1e-6);
    scene_advance(&scene, 3, 2.99);
    CHECK(x(&scene, 1) == 110 && x(&scene, 2) == 100);
    CHECK(!scene.active.length && !scene.fresh.length && !scene.begun.length);
    scene_finish(&scene);
}

/* Ended channels, retargeted channels and an endless layer can all share a node. */
static void test_mixed_motion(void) {
    struct scene scene;
    scene_init(&scene);
    declare(&scene, 1, "group", "{\"x\":0,\"y\":0,\"opacity\":1}");
    scene_finish_commit(&scene, 0);
    struct node *node = scene_node(&scene, 1);
    declare(&scene, 1, NULL,
            "{\"x\":40,\"y\":80,\"transition\":{"
            "\"x\":{\"type\":\"tween\",\"duration\":1,\"ease\":null},"
            "\"y\":{\"type\":\"tween\",\"duration\":2,\"ease\":null}},"
            "\"animate\":[{\"id\":\"pulse\",\"property\":\"opacity\","
            "\"keyframes\":[0,1],\"duration\":1,\"iterations\":\"forever\"}]}");
    scene_finish_commit(&scene, 0);
    scene_advance(&scene, 0.5, 0);
    CHECK(scene_settling(&scene));
    CHECK(fabs(x(&scene, 1) - 20) < 1e-6);
    CHECK(fabs(node_number(node, PROP_Y, -1) - 20) < 1e-6);
    CHECK(node_number(node, PROP_OPACITY, -1) > 0 && node_number(node, PROP_OPACITY, -1) < 1);
    scene_advance(&scene, 1.25, 1.24);
    CHECK(x(&scene, 1) == 40 && scene_settling(&scene));
    CHECK(fabs(node_number(node, PROP_Y, -1) - 50) < 1e-6);
    declare(&scene, 1, NULL, "{\"x\":80,\"y\":null}");
    scene_finish_commit(&scene, 1.25);
    scene_advance(&scene, 1.75, 1.25);
    CHECK(fabs(x(&scene, 1) - 60) < 1e-6);
    CHECK(scene_settling(&scene));
    scene_advance(&scene, 3.5, 3.49);
    CHECK(x(&scene, 1) == 80 && !scene_settling(&scene));
    CHECK(scene.active.length == 1);
    double opacity = node_number(node, PROP_OPACITY, -1);
    scene_advance(&scene, 3.75, 3.74);
    CHECK(node_number(node, PROP_OPACITY, -1) > opacity);
    declare(&scene, 1, NULL, "{\"animate\":[]}");
    scene_finish_commit(&scene, 3.75);
    scene_advance(&scene, 4, 3.99);
    CHECK(node_number(node, PROP_OPACITY, -1) == 1 && !scene.active.length);
    scene_finish(&scene);
}

/* The protocol consumes a single, length-bounded message and owns its decoded strings. */
static void test_wire_values(void) {
    struct json_document doc;
    char err[160];
    CHECK(json_parse("4e3999", 3, &doc, err, sizeof err));
    CHECK(doc.root->type == JSON_NUMBER && !doc.root->integer && doc.root->number == 4000);
    json_document_finish(&doc);

    char message[] = "[\"行\\n\\uD83D\\uDE80\\u0000z\",-0,-999999999999999,9007199254740992]";
    CHECK(json_parse(message, strlen(message), &doc, err, sizeof err));
    memset(message, 0, sizeof message);
    CHECK(doc.root->type == JSON_ARRAY && doc.root->array.count == 4);
    const struct json_value *items = doc.root->array.items;
    const char text[] = "行\n🚀\0z";
    CHECK(items[0].type == JSON_STRING && items[0].string.length == sizeof text - 1);
    CHECK(!memcmp(items[0].string.chars, text, sizeof text));
    CHECK(items[1].integer && items[1].number == 0 && signbit(items[1].number));
    CHECK(items[2].integer && items[2].number == -999999999999999.0);
    CHECK(items[3].integer && items[3].number == 9007199254740992.0);
    json_document_finish(&doc);

    const char *bad[] = {
        "1e-309",       "9007199254740994", "\"\xc0\xaf\"",           "\"a\\t\xed\xa0\x80\"",
        "\"a\\uD800\"", "\"a\nb\"",         "{\"x\":1,\"\\u0078\":2}"};
    for (size_t i = 0; i < ARRAY_LENGTH(bad); i++)
        CHECK(!json_parse(bad[i], strlen(bad[i]), &doc, err, sizeof err));

    struct strbuf out;
    struct json_writer w;
    strbuf_init(&out);
    json_writer_init(&w, &out);
    json_array_begin(&w);
    json_int(&w, INT64_MIN);
    json_int(&w, INT64_MAX);
    json_number(&w, -0.0);
    json_number(&w, 12345678901234.25);
    json_number(&w, -42);
    json_array_end(&w);
    CHECK(!strcmp(out.data,
                  "[-9223372036854775808,9223372036854775807,-0,12345678901234.250000,-42]"));
    strbuf_finish(&out);
}

int main(void) {
    test_wire_values();
    test_rejected_edit();
    test_handover();
    test_window_handover();
    test_feedback();
    test_feedback_exit();
    test_progress();
    test_progress_handover();
    test_progress_snap();
    test_progress_overshoot();
    test_retarget();
    test_mixed_motion();
    return 0;
}
