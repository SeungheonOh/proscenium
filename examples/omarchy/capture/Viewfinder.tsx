import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Rect,
  instant,
  paintShader,
  translate,
  useCamera,
  useKeyboardGrab,
  type Rectangle,
  type Shading,
  type StageKeyEvent,
  type StagePointerEvent,
} from "proscenium";
import { useMeta } from "../../meta/MetaProvider.js";
import { config } from "../config.js";
import { dockMetrics } from "../DesktopDock.js";
import { shownBoxes } from "../Grouping.js";
import { Expand, RevealSlot } from "../Reveal.js";
import { useSession, type CaptureMode } from "../session.js";
import { alpha, measureMonospace, useLook, type Look } from "../style.js";
import {
  clearTaken,
  oneFrameMs,
  record,
  setRecordingAudio,
  shoot,
  takeColor,
  takeQr,
  takeText,
  useCapture,
  type RecordingAudio,
} from "../system/capture.js";
import { Button, Card, Keycap, Label, type GlyphName } from "../ui.js";

const modes: readonly CaptureMode[] = ["picture", "recording", "color", "text", "qr"];

const modeLabels: Record<CaptureMode, { label: string; icon: GlyphName }> = {
  picture: { label: "Picture", icon: "camera" },
  recording: { label: "Recording", icon: "circle" },
  color: { label: "Color", icon: "eyedropper" },
  text: { label: "Text", icon: "textScan" },
  qr: { label: "QR Code", icon: "qrcode" },
};

const audioLabels: Record<RecordingAudio, string> = {
  none: "No audio",
  desktop: "Desktop audio",
  microphone: "Desktop + mic",
};

const loupeCells = 19;
const dragSlop = 6;

const viewfinder = paintShader({
  uniforms: { hole: 4, shade: 4, line: 4, held: 1, band: 1, aim: 2, cross: 1, loupe: 2, cell: 1, lens: 1, show: 1 },
  reads: { backdrop: true },
  gate: { uniform: "show" },
  source: `
const float cells = ${loupeCells}.0;

vec4 paint(vec2 position) {
  vec3 seen = backdrop(position).rgb;
  vec2 half_size = hole.zw * 0.5;
  vec2 inside = half_size - abs(position - hole.xy - half_size);
  float out_by = -min(inside.x, inside.y);
  float outside = clamp(out_by / pixel + 0.5, 0.0, 1.0);
  float grey = dot(seen, vec3(0.2126, 0.7152, 0.0722));
  vec3 color = mix(seen, mix(mix(seen, vec3(grey), 0.68), shade.rgb, shade.a), outside);

  vec2 off = abs(position - aim - 0.5 * pixel);
  float hair = clamp(1.0 - min(off.x, off.y) / pixel, 0.0, 1.0) * cross * 0.34;
  color = mix(color, line.rgb, hair * line.a);

  float corner = step(max(inside.x, inside.y), 12.0 + band);
  float outer = outside * clamp((mix(1.0, 2.0, corner) - out_by) / pixel + 0.5, 0.0, 1.0);
  float inner = (1.0 - outside) * clamp((band * mix(1.0, 2.0, corner) + out_by) / pixel + 0.5, 0.0, 1.0);
  float edge = mix(outer, inner, step(0.5, band)) * held * line.a;
  color = mix(color, line.rgb, edge);

  vec2 at = position - loupe;
  float side = cells * cell;
  if (lens > 0.0 && at.x >= -1.0 && at.y >= -1.0 && at.x < side + 1.0 && at.y < side + 1.0) {
    vec3 glass;
    if (at.x < 0.0 || at.y < 0.0 || at.x >= side || at.y >= side) {
      glass = line.rgb;
    } else {
      vec2 which = floor(at / cell) - floor(cells * 0.5);
      glass = backdrop((floor(aim / pixel) + 0.5 + which) * pixel).rgb;
      vec2 within = fract(at / cell) * cell / pixel;
      float block = cell / pixel;
      float light = dot(glass, vec3(0.2126, 0.7152, 0.0722));
      float rule = max(step(within.x, 1.0), step(within.y, 1.0));
      glass = mix(glass, vec3(step(light, 0.5)), rule * 0.14);
      if (which == vec2(0.0)) {
        float ring = max(max(step(within.x, 1.0), step(block - 1.0, within.x)), max(step(within.y, 1.0), step(block - 1.0, within.y)));
        glass = mix(glass, line.rgb, ring);
      }
    }
    color = mix(color, glass, lens);
  }
  return vec4(mix(seen, color, show), 1.0);
}
`,
});

function windowAt(
  x: number,
  y: number,
  windows: readonly number[],
  toScreen: (box: Rectangle) => Rectangle,
  screen: Rectangle,
): Rectangle | null {
  let found: Rectangle | null = null;
  for (const id of windows) {
    const box = shownBoxes.get(id);
    if (!box) continue;
    const on = toScreen(box);
    if (x < on.x || y < on.y || x >= on.x + on.width || y >= on.y + on.height) continue;
    if (on.x + on.width <= 0 || on.y + on.height <= 0 || on.x >= screen.width || on.y >= screen.height) continue;
    if (!found || on.width * on.height < found.width * found.height) found = on;
  }
  return found;
}

function onScreen(box: Rectangle, screen: Rectangle): Rectangle {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  return {
    x,
    y,
    width: Math.min(screen.width, Math.round(box.x + box.width)) - x,
    height: Math.min(screen.height, Math.round(box.y + box.height)) - y,
  };
}

function buttonWidth(look: Look, label: string): number {
  return measureMonospace(label, look.type.body) + look.px(14) + look.space.md + 2 * look.size.controlPadX + look.px(6);
}

function hintWidth(look: Look, keys: string, does: string): number {
  const cap = Math.max(look.px(18), measureMonospace(keys, look.type.caption) + 2 * look.space.md);
  return cap + (does ? look.space.md + measureMonospace(does, look.type.small) : 0);
}

function Hint({ keys, does, compact }: { keys: string; does: string; compact?: boolean }) {
  const look = useLook();
  return (
    <Box
      flexDirection="row"
      alignItems="center"
      gap={look.space.md}
      flexShrink={0}
      transition={{ x: look.motion.resize }}
    >
      <Keycap>{keys}</Keycap>
      {!compact && (
        <Label role="small" tone="text">
          {does}
        </Label>
      )}
    </Box>
  );
}

export function Chooser({ mode }: { mode: CaptureMode }) {
  const session = useSession();
  const look = useLook();
  const camera = useCamera(session.output.name);
  const screen: Rectangle = { x: 0, y: 0, width: session.output.width, height: session.output.height };
  const meta = useMeta();
  const targetOut = meta.primaryOutput ?? meta.outputs[0];
  const room = targetOut ? meta.enteredRoom(targetOut) : null;
  const showing = room === null ? [] : meta.windowsOf(room);
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [dragged, setDragged] = useState<Rectangle | null>(null);
  const [hovered, setHovered] = useState<Rectangle | null>(null);
  const [aim, setAim] = useState<{ x: number; y: number } | null>(null);
  const [taking, setTaking] = useState<{ area: Rectangle | null } | null>(null);

  const dispatched = useRef(false);
  useEffect(() => {
    if (!taking || dispatched.current) return;
    dispatched.current = true;
    session.close();
    const { area } = taking;
    const go = {
      picture: () => shoot(session, area),
      recording: () => record(session, area),
      color: () => area && takeColor(session, area),
      text: () => takeText(session, area),
      qr: () => takeQr(session, area),
    }[mode];
    setTimeout(() => void go(), oneFrameMs);
  }, [taking]);

  const { audio } = useCapture();
  const framing = mode !== "color";
  useEffect(() => {
    clearTaken();
  }, []);

  const zoom = camera?.zoom ?? 1;
  const border = Math.round(config.border * zoom);
  const toScreen = (box: Rectangle): Rectangle => {
    const [cx, cy] = [camera?.x ?? screen.width / 2, camera?.y ?? screen.height / 2];
    const x = Math.round((box.x - cx) * zoom + screen.width / 2) - border;
    const y = Math.round((box.y - cy) * zoom + screen.height / 2) - border;
    return {
      x,
      y,
      width: Math.round((box.x + box.width - cx) * zoom + screen.width / 2) + border - x,
      height: Math.round((box.y + box.height - cy) * zoom + screen.height / 2) + border - y,
    };
  };

  const take = (area: Rectangle | null) => setTaking({ area });
  const cycle = (step: number) => modes[(modes.indexOf(mode) + step + modes.length) % modes.length]!;
  const nextAudio = (): RecordingAudio => (audio === "none" ? "desktop" : audio === "desktop" ? "microphone" : "none");

  useKeyboardGrab((event: StageKeyEvent) => {
    if (!event.pressed) return;
    if (event.key === "Return" || event.key === "KP_Enter") {
      if (framing) take(null);
    } else if (event.key === "Tab" || event.key === "ISO_Left_Tab") {
      session.open({
        kind: "capture",
        mode: cycle(event.modifiers.includes("shift") || event.key === "ISO_Left_Tab" ? -1 : 1),
      });
    } else if (mode === "recording" && event.key.toLowerCase() === "a" && !event.repeat) {
      setRecordingAudio(nextAudio());
    }
  });

  const areaTo = (event: StagePointerEvent): Rectangle | null => {
    if (!start) return null;
    const [x0, y0, x1, y1] = [start.x, start.y, event.screenX, event.screenY].map(Math.round) as [
      number,
      number,
      number,
      number,
    ];
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
  };

  function point(event: StagePointerEvent) {
    const area = areaTo(event);
    setAim({ x: Math.round(event.screenX), y: Math.round(event.screenY) });
    if (!framing) return;
    if (area && Math.max(area.width, area.height) >= dragSlop) setDragged(area);
    else if (!start) setHovered(windowAt(event.screenX, event.screenY, showing, toScreen, screen));
  }

  const margin = look.size.edgeMargin;
  const pad = look.size.toolbarPad;
  const gap = look.size.toolbarGap;
  const toolbarHeight = look.size.control + 2 * pad + 2 * look.size.cardBorder;
  const dock =
    session.dock.visibility === "always" || (session.dock.visibility === "first-app" && showing.length === 0);
  const toolbarTop = screen.height - toolbarHeight - margin - (dock && !look.touch ? dockMetrics(look).cell : 0);

  const cell = look.px(6);
  const side = loupeCells * cell;
  const beside = look.px(20);
  const loupe = aim && {
    x: aim.x + beside + side + 1 > screen.width - margin ? aim.x - beside - side : aim.x + beside,
    y: aim.y + beside + side + 1 > toolbarTop - margin ? aim.y - beside - side : aim.y + beside,
  };

  const hole = framing ? (dragged ?? hovered) : null;
  const ink = mode === "recording" ? look.color.red : look.color.accent;
  const veil = useMemo<Shading>(
    () => ({
      id: "viewfinder",
      shader: viewfinder,
      uniforms: {
        hole: hole ? [hole.x, hole.y, hole.width, hole.height] : [screen.width / 2, screen.height / 2, 0, 0],
        shade: look.color.scrim,
        line: ink,
        held: hole ? 1 : 0,
        band: hole && !dragged ? border : 0,
        aim: aim ? [aim.x, aim.y] : [0, 0],
        cross: aim && !dragged ? 1 : 0,
        loupe: loupe ? [loupe.x, loupe.y] : [0, 0],
        cell,
        lens: loupe ? 1 : 0,
        show: 1,
      },
      transition: { default: look.motion.quick, hole: dragged ? instant : look.motion.layout, aim: instant, loupe: instant },
    }),
    [hole, aim, dragged !== null, look, ink, cell, loupe?.x, loupe?.y, screen.width, screen.height, border],
  );

  const unseen = { shaders: { viewfinder: { show: 0 } } };
  const lowered = { opacity: 0, transform: translate(0, look.px(10)) };
  const size = hole && `${Math.round(hole.width)} × ${Math.round(hole.height)}`;
  const tagHeight = look.px(22);
  const tagWidth = size ? measureMonospace(size, look.type.small) + 2 * look.size.tooltipPadX : 0;
  const clearance = look.space.md + (hole && !dragged ? 0 : 2);
  const within = 2 * border + look.space.md;
  const outside =
    hole &&
    (hole.y - clearance - tagHeight >= look.barHeight + margin
      ? "above"
      : hole.y + hole.height + clearance + tagHeight <= toolbarTop - margin
        ? "below"
        : null);
  const tag = hole && {
    x: Math.max(margin, Math.min(outside ? hole.x - (dragged ? 2 : 0) : hole.x + within, screen.width - margin - tagWidth)),
    y:
      outside === "above"
        ? hole.y - clearance - tagHeight
        : outside === "below"
          ? hole.y + hole.height + clearance
          : Math.max(hole.y, look.barHeight) + within,
  };

  const audioBtnWidth = buttonWidth(look, audioLabels.microphone);
  const modesWidth = modes.reduce((sum, each) => sum + buttonWidth(look, modeLabels[each].label), 0) + (modes.length - 1) * gap;
  const sepRoom = 1 + 2 * look.space.md + 2 * gap;
  const baseHintsFull =
    hintWidth(look, framing ? "Return" : "Click", framing ? "Screen" : "Copy hex") +
    hintWidth(look, "Tab", modeLabels[cycle(1)].label) +
    hintWidth(look, "Esc", "Close") +
    2 * gap;
  const recordingExtrasFull = audioBtnWidth + gap + hintWidth(look, "A", "Sound") + gap;
  const recordingExtrasCompact = audioBtnWidth + gap + hintWidth(look, "A", "") + gap;
  const fullWidth = 2 * (pad + look.size.cardBorder) + modesWidth + sepRoom + recordingExtrasFull + baseHintsFull;
  const compactHints = fullWidth > screen.width - 2 * margin;
  const recordingExtrasWidth = compactHints ? recordingExtrasCompact : recordingExtrasFull;

  const framingKeys = framing ? "Return" : "Click";
  const framingDoes = compactHints ? "" : framing ? "Screen" : "Copy hex";
  const framingHintWidth = hintWidth(look, framingKeys, framingDoes);

  return (
    <>
      <Rect
        width={screen.width}
        height={screen.height}
        cursor="crosshair"
        shaders={[veil]}
        initial={unseen}
        exit={taking ? undefined : unseen}
        onPointerDown={(event) => {
          setStart({ x: event.screenX, y: event.screenY });
          setDragged(null);
        }}
        onPointerEnter={point}
        onPointerMove={point}
        onPointerUp={(event) => {
          const area = areaTo(event);
          setStart(null);
          if (!framing) take({ x: Math.round(event.screenX), y: Math.round(event.screenY), width: 1, height: 1 });
          else if (area && Math.max(area.width, area.height) >= dragSlop) take(onScreen(area, screen));
          else if (hovered) take(onScreen(hovered, screen));
        }}
        onPointerLeave={() => !start && setAim(null)}
      />
      {tag && size && (
        <Card
          variant="tooltip"
          x={tag.x}
          y={tag.y}
          width={tagWidth}
          height={tagHeight}
          border={{ width: 1, color: alpha(ink, 0.6) }}
          alignItems="center"
          justifyContent="center"
          interactive={false}
          exit={taking ? undefined : { opacity: 0 }}
          transition={{ default: dragged ? instant : look.motion.layout, opacity: look.motion.control, border: look.motion.control }}
        >
          <Label role="small" tone="bright">
            {size}
          </Label>
        </Card>
      )}
      <Box
        x={0}
        y={toolbarTop}
        width={screen.width}
        height={toolbarHeight}
        flexDirection="row"
        justifyContent="center"
        interactive={false}
        initial={lowered}
        exit={taking ? undefined : { ...lowered, transition: look.motion.popupOut }}
        transition={{ default: look.motion.popupIn }}
      >
        <Card
          variant="menu"
          height={toolbarHeight}
          maxWidth={screen.width - 2 * margin}
          padding={pad + look.size.cardBorder}
          clip
          flexDirection="row"
          alignItems="center"
          transition={{ default: look.motion.resize, fill: look.motion.theme, border: look.motion.theme }}
          onPointerDown={() => {}}
        >
          <Box flexDirection="row" alignItems="center" gap={gap} flexShrink={0}>
            {modes.map((each) => (
              <Box key={each} flexShrink={0} transition={{ x: look.motion.resize }}>
                <Button
                  icon={modeLabels[each].icon}
                  label={modeLabels[each].label}
                  width={buttonWidth(look, modeLabels[each].label)}
                  active={mode === each}
                  onPress={() => session.open({ kind: "capture", mode: each })}
                />
              </Box>
            ))}
          </Box>
          <Rect
            width={1}
            height={look.px(16)}
            flexShrink={0}
            fill={look.color.hairline}
            marginLeft={look.space.md + gap}
            marginRight={look.space.md + gap}
            transition={{ x: look.motion.resize, fill: look.motion.theme }}
          />
          <Expand open={mode === "recording"} axis="x" size={recordingExtrasWidth} motion={look.motion.resize}>
            <Box flexDirection="row" alignItems="center" gap={gap} paddingRight={gap} flexShrink={0}>
              <Button
                icon={audio === "none" ? "volumeOff" : audio === "desktop" ? "volumeHigh" : "microphone"}
                label={audioLabels[audio]}
                width={audioBtnWidth}
                onPress={() => setRecordingAudio(nextAudio())}
              />
              <Hint keys="A" does="Sound" compact={compactHints} />
            </Box>
          </Expand>
          <Box flexDirection="row" alignItems="center" gap={gap} flexShrink={0}>
            <RevealSlot
              contentKey={framing ? "frame" : "color"}
              width={framingHintWidth}
              height={look.size.control}
              align="center"
              motion={look.motion.resize}
            >
              <Hint keys={framingKeys} does={framing ? "Screen" : "Copy hex"} compact={compactHints} />
            </RevealSlot>
            <Hint keys="Tab" does={modeLabels[cycle(1)].label} compact={compactHints} />
            <Hint keys="Esc" does="Close" compact={compactHints} />
          </Box>
        </Card>
      </Box>
    </>
  );
}
