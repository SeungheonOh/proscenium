# Motion and response curves

For working examples see [Animate a window](guide/animation.md). The [SDK](../sdk/src/motion.ts) describes springs, tweens, sampled curves, decay and instant changes. It samples JavaScript easing functions and [keyframe tracks](../sdk/src/animation.ts) before sending them to the compositor. [`motion.c`](../src/core/motion.c) evaluates motion at presentation time.

## Proposal for custom dynamics

The prototype below explored a `dynamic()` helper and a `response` message. Neither ships in the SDK or director protocol.

A custom spring can run in JavaScript on every tick. Can it also run at display speed when JavaScript is busy? For a linear system, two precomputed curves suffice.

- `D(t)` starts one unit from the target with zero velocity.
- `V(t)` starts at the target with unit velocity.

Given initial displacement `d = value − target` and speed `v`, sample the curves and their slopes.

```text
position(t) = target + d D(t)  + v V(t)
velocity(t) =          d D′(t) + v V′(t)
```

On interruption, sample both values and retarget. Any other state, such as acceleration, must be initialized again. A tween that ignores incoming speed has `V = 0`. A speed limit, clamp or collision can break linearity.

## Building a response

1. Simulate both initial states toward zero at 8,000 steps per second. Sample positions at 240 Hz by default (30–1,000 Hz allowed). Compute slopes by central differences.
2. Also simulate `(−2, 0)` and `(1, 1)`. Reject results differing from `−2D` and `D + V` by more than `10⁻⁶`. These probes catch common violations of linearity.
3. Trim once both curves stay within `10⁻⁵` of zero, measured relative to the peak for `V`. Reject motions that fail to settle within ten seconds.
4. Share equal responses by content ID. Send the rate and two equal-length arrays of finite value/slope pairs before first use and again after resynchronization.

The compositor can convert each pair of adjacent samples into a cubic Hermite segment. For segment length `h`, values `y0` and `y1`, and slopes `s0` and `s1`, use normalized time `u` from 0 to 1.

```text
c0 = y0
c1 = h s0
c2 = 3(y1 − y0) − h(2 s0 + s1)
c3 = 2(y0 − y1) + h(s0 + s1)
y  = ((c3 u + c2) u + c1) u + c0
```

## Prototype results

These historical measurements compare interrupted moves against the corresponding direct simulation, sampled every millisecond.

| Simulation at 240 Hz | Samples | Settled after | Max position difference |
| --- | ---: | ---: | ---: |
| Euler spring, stiffness 800 | 132 | 0.55 s | 0.008 px |
| Three-stage follower, 50 ms | 207 | 0.86 s | 0.010 px |

The Euler integrator itself differed from the exact spring by 1.08 px. A close match to a simulation preserves its errors too. Sampling rate for stiff systems and reclaiming unused definitions remain open questions.

[Original prototype and benchmarks](https://github.com/SeungheonOh/proscenium/blob/998159be16d29554d47829a377d75876056c81b4/docs/MOTION.md#measured)
