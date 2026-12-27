# Director protocol v3

Start with the [connection handshake](protocol/overview.md). The compositor and SDK share a versioned JSON protocol.

| Task | Reference | Implementation |
| --- | --- | --- |
| Connect and negotiate features | [Handshake](protocol/overview.md) | [SDK socket](../sdk/src/connection.ts), [compositor socket](../src/stage/link.c) |
| Handle requests and replies | [Messages](protocol/messages.md) | [Message types](../sdk/src/protocol.ts), [session](../sdk/src/session.ts), [state](../sdk/src/store.ts) |
| Update nodes and subscribe to events | [Scene operations](protocol/scene-ops.md) | [React host](../sdk/src/host.ts), [scene](../src/ui/scene.c), [properties](../src/ui/props.c) |

## Motions

[Transitions](protocol/scene-ops.md#motions) and [keyframes](protocol/scene-ops.md#keyframes) use different wire formats. The SDK encodes them in [motion.ts](../sdk/src/motion.ts) and [animation.ts](../sdk/src/animation.ts). The compositor samples both in [motion.c](../src/core/motion.c).

## Shaders

[Shader definitions and uses](protocol/scene-ops.md#shaders) map to [shader.ts](../sdk/src/shader.ts) and [shader.c](../src/ui/shader.c). The SDK also turns fills, borders, shadows, blur and dimming into shader uses in [props.ts](../sdk/src/props.ts).

## Changing the protocol

1. Add the wire type to [protocol.ts](../sdk/src/protocol.ts). Handle new messages in `dispatch` in [link.c](../src/stage/link.c).
2. For a property, update `enum prop_key` in [props.h](../src/ui/props.h), `PROP_SPECS` and `KINDS` in [props.c](../src/ui/props.c), and the SDK writer in [props.ts](../sdk/src/props.ts).
3. Advertise compatible extensions in `welcome.features` and check support before sending. For incompatible changes, update `PROTOCOL_VERSION` in [link.h](../src/stage/link.h) and [protocol.ts](../sdk/src/protocol.ts) together.
4. Update the relevant reference page and add an [SDK test](../sdk/test) or [headless test](../tests/headless.sh).
