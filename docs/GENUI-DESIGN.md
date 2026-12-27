# How cards render and reconnect

[Apps and agents](GENUI.md) send [UI messages](guide/ui-protocol.md) to the stage. The stage owns the controls and placement. A client owns the lifetime of its cards and decides how to handle custom actions.

## Add a control

1. Describe the component's props and actions in [`catalog.ts`](../sdk/src/genui/catalog.ts). Keep the schema and the name used by clients in sync.
2. Render the element in [`render.tsx`](../sdk/src/genui/render.tsx). Read bound values from the state store and dispatch named actions. Use the existing [text field](../sdk/src/ui/TextField.tsx) for editable text. It handles caret placement, selection, keyboard input and scrolling.
3. Add an example to [the gallery](../examples/genui/demos/gallery.ts). With a stage running, check the control in a floating card, a narrow dock and on the canvas.

```sh
node examples/genui/run.mjs examples/genui/demos/gallery.ts all
```

## Preserve edits

[`Surface`](../sdk/src/genui/surface.ts) stores the element tree and live state separately. Patching a label leaves unrelated input alone. An incoming spec with a `state` field replaces live state. Leave `/_ui` available for unbound controls and countdowns.

[`host.ts`](../examples/genui/host.ts) batches user edits for 120 ms and flushes before sending an action. The event's `seen` value counts lines the host has processed. For example, if the host reports `seen: 8` and the app already sent a new count on line 9, the client must preserve that later write when applying the event.

[`client.ts`](../examples/genui/client.ts) reopens cards on reconnect, then replays edits. It combines adjacent state writes or patch batches. After more than 48 change records, the client requests a snapshot and keeps only edits sent after that request. Card IDs are scoped to a connection.

## Move a card

[`Surfaces.tsx`](../examples/genui/Surfaces.tsx) places screen cards on the first output. Docks reserve work area. A canvas card uses world coordinates and follows the camera. During a drag, `layoutId` lets the destination pick up the moving card's position. [`SurfaceCard.tsx`](../examples/genui/SurfaceCard.tsx) aligns the title and content with a 14-unit inset. The full and slim title bars are 34 and 32 units high.

To refresh a card in place, omit `mode` and `place` when reopening its ID. Supplying either can move it. Only the assistant connection can attach inline cards to a message in [chat](../examples/genui/Chat.tsx).
