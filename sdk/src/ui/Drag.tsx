import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Box, Rect } from "../components.js";
import type { Color } from "../color.js";
import type { StagePointerEvent } from "../events.js";
import type { Rectangle } from "../store.js";
import { StyleSheet } from "./styles.js";
import { makeStyles, useTheme } from "./theme.js";
import { Icon, Label, Pill, Row, Surface } from "./views.js";

export interface ActiveDrag<T = unknown> {
  kind: string;
  id: string;
  label: string;
  icon?: string;
  iconTint?: Color;
  payload: T;
  startX: number;
  startY: number;
  x: number;
  y: number;
}

export interface DropTargetMatch {
  id: string;
  rect: Rectangle;
  relX: number;
  relY: number;
  previewRect?: Rectangle;
  hint?: string;
  insertX?: number;
  insertIndex?: number;
}

export interface DropZoneConfig {
  id: string;
  rect: Rectangle | null;
  priority?: number;
  accepts: (drag: ActiveDrag) => boolean;
  evaluate?: (
    drag: ActiveDrag,
    x: number,
    y: number,
    rect: Rectangle,
  ) => Omit<DropTargetMatch, "id" | "rect" | "relX" | "relY"> | null;
  onDrop: (drag: ActiveDrag, match: DropTargetMatch) => void;
}

export interface DragVisualState {
  activeDrag: ActiveDrag | null;
  hoveredTarget: DropTargetMatch | null;
}

interface DragStore {
  registerZone: (id: string, config: DropZoneConfig) => void;
  unregisterZone: (id: string) => void;
  startDrag: <T>(drag: ActiveDrag<T>) => void;
  moveDrag: (x: number, y: number) => void;
  endDrag: (x: number, y: number, cancelled: boolean) => void;
  cancelDrag: () => void;
  getOverlayState: () => DragVisualState;
  getActiveDragId: () => string | null;
  subscribeOverlay: (listener: () => void) => () => void;
  subscribeActiveId: (listener: () => void) => () => void;
}

const DragStoreContext = createContext<DragStore | null>(null);

function containsPoint(rect: Rectangle, x: number, y: number): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    x >= rect.x &&
    y >= rect.y &&
    x <= rect.x + rect.width &&
    y <= rect.y + rect.height
  );
}

function sameRect(a: Rectangle | undefined, b: Rectangle | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function sameMatch(a: DropTargetMatch | null, b: DropTargetMatch | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.hint === b.hint &&
    a.insertX === b.insertX &&
    a.insertIndex === b.insertIndex &&
    sameRect(a.previewRect, b.previewRect)
  );
}

/**
 * Provides cross-pane drag-and-drop state without re-rendering children during pointer motion.
 * Only `<DragOverlay>` re-renders on pointer moves, while drag sources update only on start/end.
 */
export function DragProvider({ children }: { children?: ReactNode }) {
  const zonesRef = useRef(new Map<string, DropZoneConfig>());
  const stateRef = useRef<DragVisualState>({ activeDrag: null, hoveredTarget: null });
  const overlayListeners = useRef(new Set<() => void>());
  const activeIdListeners = useRef(new Set<() => void>());

  const emitOverlay = () => {
    for (const listener of overlayListeners.current) listener();
  };

  const emitActiveId = () => {
    for (const listener of activeIdListeners.current) listener();
  };

  const evaluateAt = (drag: ActiveDrag, x: number, y: number): DropTargetMatch | null => {
    const candidates: { config: DropZoneConfig; rect: Rectangle; priority: number; area: number }[] = [];
    for (const config of zonesRef.current.values()) {
      const rect = config.rect;
      if (!rect || !containsPoint(rect, x, y)) continue;
      if (!config.accepts(drag)) continue;
      candidates.push({
        config,
        rect,
        priority: config.priority ?? 0,
        area: rect.width * rect.height,
      });
    }
    candidates.sort((a, b) => b.priority - a.priority || a.area - b.area);
    for (const candidate of candidates) {
      const relX = x - candidate.rect.x;
      const relY = y - candidate.rect.y;
      const evaluated = candidate.config.evaluate
        ? candidate.config.evaluate(drag, x, y, candidate.rect)
        : {};
      if (evaluated === null) continue;
      return {
        id: candidate.config.id,
        rect: candidate.rect,
        relX,
        relY,
        ...evaluated,
      };
    }
    return null;
  };

  const store = useMemo<DragStore>(() => ({
    registerZone: (id, config) => {
      zonesRef.current.set(id, config);
    },
    unregisterZone: (id) => {
      zonesRef.current.delete(id);
    },
    startDrag: (drag) => {
      const hoveredTarget = evaluateAt(drag, drag.x, drag.y);
      stateRef.current = { activeDrag: drag, hoveredTarget };
      emitActiveId();
      emitOverlay();
    },
    moveDrag: (x, y) => {
      const cur = stateRef.current.activeDrag;
      if (!cur) return;
      const nextDrag: ActiveDrag = { ...cur, x, y };
      const hoveredTarget = evaluateAt(nextDrag, x, y);
      const changedMatch = !sameMatch(stateRef.current.hoveredTarget, hoveredTarget);
      stateRef.current = {
        activeDrag: nextDrag,
        hoveredTarget: changedMatch ? hoveredTarget : stateRef.current.hoveredTarget,
      };
      emitOverlay();
    },
    endDrag: (x, y, cancelled) => {
      const cur = stateRef.current.activeDrag;
      if (!cur) return;
      const finalDrag: ActiveDrag = { ...cur, x, y };
      const match = cancelled ? null : evaluateAt(finalDrag, x, y);
      stateRef.current = { activeDrag: null, hoveredTarget: null };
      emitActiveId();
      emitOverlay();
      if (!cancelled && match) {
        const zone = zonesRef.current.get(match.id);
        zone?.onDrop(finalDrag, match);
      }
    },
    cancelDrag: () => {
      if (!stateRef.current.activeDrag) return;
      stateRef.current = { activeDrag: null, hoveredTarget: null };
      emitActiveId();
      emitOverlay();
    },
    getOverlayState: () => stateRef.current,
    getActiveDragId: () => stateRef.current.activeDrag?.id ?? null,
    subscribeOverlay: (listener) => {
      overlayListeners.current.add(listener);
      return () => overlayListeners.current.delete(listener);
    },
    subscribeActiveId: (listener) => {
      activeIdListeners.current.add(listener);
      return () => activeIdListeners.current.delete(listener);
    },
  }), []);

  return createElement(DragStoreContext.Provider, { value: store }, children);
}

export function useDragContext(): DragVisualState {
  const store = useContext(DragStoreContext);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!store) return;
    return store.subscribeOverlay(() => setTick((t) => t + 1));
  }, [store]);
  return store ? store.getOverlayState() : { activeDrag: null, hoveredTarget: null };
}

export function useDropZone(config: DropZoneConfig): void {
  const store = useContext(DragStoreContext);
  const latest = useRef(config);
  latest.current = config;

  useEffect(() => {
    if (!store) return;
    store.registerZone(config.id, {
      get id() {
        return latest.current.id;
      },
      get rect() {
        return latest.current.rect;
      },
      get priority() {
        return latest.current.priority;
      },
      accepts: (drag) => latest.current.accepts(drag),
      evaluate: (drag, x, y, rect) =>
        latest.current.evaluate ? latest.current.evaluate(drag, x, y, rect) : {},
      onDrop: (drag, match) => latest.current.onDrop(drag, match),
    });
    return () => store.unregisterZone(config.id);
  }, [store, config.id]);
}

export interface UseDraggableOptions<T> {
  kind: string;
  id: string;
  label: string;
  icon?: string;
  iconTint?: Color;
  payload: T;
  disabled?: boolean;
  /** Pointer travel in px before click promotes into a drag. Defaults to 6. */
  threshold?: number;
  onPress?: () => void;
  onSecondaryPress?: (event: StagePointerEvent) => void;
}

export interface DraggableHandlers {
  onPointerDown: (event: StagePointerEvent) => void;
  onPointerMove: (event: StagePointerEvent) => void;
  onPointerUp: (event: StagePointerEvent) => void;
}

const LEFT_BUTTON = 272;
const RIGHT_BUTTON = 273;

function insideBox(event: StagePointerEvent): boolean {
  const box = event.currentTarget.layout;
  return (
    box !== null &&
    event.localX >= 0 &&
    event.localY >= 0 &&
    event.localX <= box.width &&
    event.localY <= box.height
  );
}

/**
 * Turns any element into a threshold-gated drag source while keeping short clicks/taps as `onPress`
 * and right-clicks as `onSecondaryPress`.
 */
export function useDraggable<T>(opts: UseDraggableOptions<T>): {
  dragging: boolean;
  handlers: DraggableHandlers;
} {
  const store = useContext(DragStoreContext);
  const [dragging, setDragging] = useState(false);
  const latest = useRef(opts);
  latest.current = opts;
  const sessionRef = useRef<{
    active: boolean;
    started: boolean;
    startX: number;
    startY: number;
  }>({ active: false, started: false, startX: 0, startY: 0 });

  useEffect(() => {
    if (!store) return;
    return store.subscribeActiveId(() => {
      const isMe = store.getActiveDragId() === latest.current.id;
      setDragging((prev) => (prev === isMe ? prev : isMe));
    });
  }, [store, opts.id]);

  useEffect(() => {
    return () => {
      if (sessionRef.current.started) {
        store?.cancelDrag();
      }
      sessionRef.current.active = false;
      sessionRef.current.started = false;
    };
  }, [store]);

  const handlers: DraggableHandlers = useMemo(() => ({
    onPointerDown: (event) => {
      const cur = latest.current;
      if (cur.disabled) return;
      const button = event.button ?? LEFT_BUTTON;
      if (button === RIGHT_BUTTON) {
        cur.onSecondaryPress?.(event);
        return;
      }
      if (button !== LEFT_BUTTON) return;
      sessionRef.current = {
        active: true,
        started: false,
        startX: event.screenX,
        startY: event.screenY,
      };
    },
    onPointerMove: (event) => {
      const sess = sessionRef.current;
      const cur = latest.current;
      if (!sess.active || cur.disabled || !store) return;
      if (!sess.started) {
        const dist = Math.hypot(event.screenX - sess.startX, event.screenY - sess.startY);
        if (dist < (cur.threshold ?? 6)) return;
        sess.started = true;
        store.startDrag({
          kind: cur.kind,
          id: cur.id,
          label: cur.label,
          icon: cur.icon,
          iconTint: cur.iconTint,
          payload: cur.payload,
          startX: sess.startX,
          startY: sess.startY,
          x: event.screenX,
          y: event.screenY,
        });
      } else {
        store.moveDrag(event.screenX, event.screenY);
      }
    },
    onPointerUp: (event) => {
      const sess = sessionRef.current;
      const cur = latest.current;
      if (!sess.active) return;
      const wasStarted = sess.started;
      sess.active = false;
      sess.started = false;
      if (wasStarted) {
        store?.endDrag(event.screenX, event.screenY, false);
      } else if (!cur.disabled && insideBox(event)) {
        cur.onPress?.();
      }
    },
  }), [store]);

  return { dragging, handlers };
}

const useOverlayStyles = makeStyles(({ colors, radii }) =>
  StyleSheet.create({
    preview: {
      position: "absolute",
      fill: colors.accentSoft,
      border: { width: 2, color: colors.accent },
      radius: radii.md,
      alignItems: "center",
      justifyContent: "center",
    },
    insertBar: {
      position: "absolute",
      width: 3,
      fill: colors.accent,
      radius: 2,
    },
    ghost: {
      position: "absolute",
      height: 30,
      paddingX: 10,
      gap: 7,
      radius: radii.md,
      flexDirection: "row",
      alignItems: "center",
      border: { width: 1, color: colors.accentLine },
    },
  }),
);

/**
 * Floating drop previews, tab insertion line, and drag ghost pill.
 * Mount inside a sibling overlay `<Screen>` above `<Web>` and `<Window>` surfaces.
 */
export function DragOverlay({ bounds }: { bounds: Rectangle }) {
  const theme = useTheme();
  const styles = useOverlayStyles();
  const { activeDrag, hoveredTarget } = useDragContext();

  if (!activeDrag) return null;

  const ghostW = 196;
  const ghostH = 30;
  const ghostX = Math.max(
    bounds.x + 8,
    Math.min(Math.round(activeDrag.x - ghostW / 2), bounds.x + bounds.width - ghostW - 8),
  );
  const aboveY = Math.round(activeDrag.y - ghostH - 14);
  const ghostY =
    aboveY >= bounds.y + 8
      ? aboveY
      : Math.min(Math.round(activeDrag.y + 18), bounds.y + bounds.height - ghostH - 8);

  return (
    <Box
      x={bounds.x}
      y={bounds.y}
      width={bounds.width}
      height={bounds.height}
      position="absolute"
      interactive={false}
    >
      {hoveredTarget?.previewRect && (
        <Box
          style={styles.preview}
          x={hoveredTarget.previewRect.x - bounds.x}
          y={hoveredTarget.previewRect.y - bounds.y}
          width={hoveredTarget.previewRect.width}
          height={hoveredTarget.previewRect.height}
          radius={hoveredTarget.insertX !== undefined ? 4 : undefined}
          interactive={false}
        >
          {hoveredTarget.hint && hoveredTarget.insertX === undefined && (
            <Pill variant="ink" height={26} interactive={false}>
              <Label variant="strong" tone="inverse" style={{ size: 11.5 }}>
                {hoveredTarget.hint}
              </Label>
            </Pill>
          )}
        </Box>
      )}

      {hoveredTarget?.insertX !== undefined && (
        <Rect
          style={styles.insertBar}
          x={Math.round(hoveredTarget.insertX - bounds.x - 1.5)}
          y={Math.round((hoveredTarget.previewRect?.y ?? hoveredTarget.rect.y) - bounds.y + 3)}
          height={Math.max(12, (hoveredTarget.previewRect?.height ?? hoveredTarget.rect.height) - 6)}
          interactive={false}
        />
      )}

      <Surface
        variant="card"
        style={styles.ghost}
        x={ghostX - bounds.x}
        y={ghostY - bounds.y}
        interactive={false}
      >
        <Row gap={6} alignItems="center" interactive={false}>
          {activeDrag.icon && (
            <Icon
              src={activeDrag.icon}
              size={13}
              tint={activeDrag.iconTint ?? theme.colors.accent}
            />
          )}
          <Label variant="strong" tone="ink" style={{ size: 12 }} maxLines={1}>
            {activeDrag.label}
          </Label>
          {hoveredTarget?.hint && (
            <Label variant="caption" tone="accent" style={{ size: 10.5 }} maxLines={1}>
              {`· ${hoveredTarget.hint}`}
            </Label>
          )}
        </Row>
      </Surface>
    </Box>
  );
}
