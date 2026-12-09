# Motion, Transforms, Shaders & Layouts (`proscenium`)

## Motion & Keyframes

```ts
export type CubicBezier = [number, number, number, number];
export type EasingFunction = (progress: number) => number;
export type Easing = "linear" | "ease" | "ease-in" | "ease-out" | "ease-in-out" | CubicBezier | EasingFunction;

export type Motion =
  | { type: "spring"; stiffness: number; damping: number; mass: number; delay?: number; velocity?: number }
  | { type: "tween"; duration: number; ease: CubicBezier | null; delay?: number; repeat?: number | "forever" }
  | { type: "curve"; duration: number; points: number[]; delay?: number; repeat?: number | "forever" }
  | { type: "decay"; duration: number; delay?: number; rest?: number }
  | { type: "instant" };
```

### Builders

- **`spring(options?: SpringOptions): Motion`**: Defaults `stiffness = 170, damping = 26, mass = 1`. Passing `duration` (plus optional `bounce` in `-1..1`) computes matching `stiffness` and `damping`. `velocity` overrides starting speed; `delay` holds before start.
- **`tween(duration: number, ease?: Easing, options?: { delay?: number; repeat?: number }): Motion`**: `duration <= 0` returns `instant`. Passing an `EasingFunction` samples it into a `"curve"` at 120 Hz (`16..511` samples). `repeat: Infinity` converts to `"forever"`.
- **`decay(timeConstant = 0.325, options?: { delay?: number; rest?: number }): Motion`**: Exponential momentum decay settling within `rest`.
- **`instant`**: Immediate snap (`{ type: "instant" }`).
- **`ease`**: Presets `{ anticipate(overshoot?), back(overshoot?), bounce, elastic(period?), steps(count) }`.

### Keyframes (`Animation`)

```ts
export interface AnimatableValues {
  x: number; y: number; width: number; height: number;
  transform: Transform;
  opacity: number; radius: number; blur: number; dim: number;
  fill: Color; color: Color;
  borderWidth: number; borderColor: Color; borderAngle: number; fillAngle: number;
  shadowColor: Color; shadowBlur: number; shadowX: number; shadowY: number; shadowSpread: number;
}

export type Keyframes<V> = readonly V[] | ((progress: number) => V);

export interface AnimationTiming {
  duration?: number; // seconds (default 0.5)
  delay?: number;
  ease?: Easing;
  iterations?: number; // Infinity loops continuously
  direction?: "normal" | "reverse" | "alternate" | "alternate-reverse";
  composite?: "replace" | "add";
  offsets?: readonly number[];
  key?: string | number; // change to replay
}
```

## 3D Transforms

```ts
export type TransformFunction = readonly [name: string, ...parameters: number[]];
export type Transform = TransformFunction | readonly TransformFunction[];

translate(x: number, y?: number, z?: number): TransformFunction
translateZ(z: number): TransformFunction
scale(x: number, y?: number, z?: number): TransformFunction
rotate(degrees: number): TransformFunction            // Z rotation
rotateZ(degrees: number): TransformFunction
rotateX(degrees: number): TransformFunction
rotateY(degrees: number): TransformFunction
rotate3d(x: number, y: number, z: number, degrees: number): TransformFunction
skew(x: number, y?: number): TransformFunction
perspective(distance: number): TransformFunction
matrix3d(...values: number[]): TransformFunction      // requires 16 values
```

Angles in helper arguments are degrees and convert to radians on the wire. Lists apply last function first around `(originX, originY)` and compose as 4×4 matrices down the scene tree.

## Shaders (`paintShader`, `filterShader`, `effectShader`)

```ts
export type Sides = readonly [number, number, number, number]; // left, top, right, bottom
export type UniformValue = number | readonly [number, number] | readonly [number, number, number, number] | Color;
export type UniformComponent = string | { uniform: string; component?: number };

export interface BoundForm {
  pad?: number | Sides;
  pixel?: number | Sides;
  radius?: number | Sides;
  uniforms?: Record<string, number | Sides | readonly Sides[]>;
  floor?: Record<string, number>;
}
export type Bound = BoundForm | readonly BoundForm[];

export interface Region { inset?: Bound; when?: UniformComponent | readonly UniformComponent[]; }
```

### Stage Definitions

- **`paintShader(definition: PaintDefinition): Shader`**: Requires `vec4 paint(vec2 position)` returning premultiplied RGBA. Optional `reads`: `{ time?: boolean; pointer?: boolean; output?: boolean; backdrop?: boolean | { blur: string } }`, `extent?: Bound`, `opaque?: Region`, `hole?: Region`, `uniforms?: Record<string, 1 | 2 | 4>`, `gate?: UniformComponent | readonly UniformComponent[]`.
- **`filterShader(definition: FilterDefinition): Shader`**: Requires `vec4 filter(vec4 color, vec2 position)` modifying node content color. Optional `reads`: `{ time?: boolean; pointer?: boolean; output?: boolean }`, `opaque?: true | { when?: ... }`.
- **`effectShader(definition: EffectDefinition): Shader`**: Requires `vec4 effect(vec2 position)` sampling offscreen subtree via `content(position)`. Optional `reads`: `{ time?: boolean; pointer?: boolean; output?: boolean; backdrop?: boolean; local?: boolean }`, `extent?: Bound`.

**Shading use object** (`shaders={[...]}`):

```ts
export interface Shading {
  id: string;
  shader: Shader;
  uniforms?: Record<string, UniformValue>;
  transition?: Motion | { default?: Motion; [uniform: string]: Motion | undefined };
  layer?: "under" | "over"; // paintShader only (default "under")
  area?: "box" | "output";  // paintShader / effectShader
  time?: boolean;           // false pauses shader clock
}
```

Built-in standard shaders exported for composition: `boxPaint`, `boxShadow`, `backdropBlur`, `dimFilter`, `planePaint`.

## Pure Layout Functions

```ts
export interface Area { x: number; y: number; width: number; height: number; }
export interface Placement<K> extends Area { key: K; }
export interface GapOptions { gap?: number; outer?: number; }

export interface MasterOptions extends GapOptions {
  ratio?: number;   // default 0.55
  masters?: number; // default 1
  side?: "left" | "right" | "top" | "bottom";
}

export interface ColumnOptions extends GapOptions {
  width?: number;   // fraction <= 1 of area, or pixels (default 0.5)
  scroll?: number;
}

inset(area: Area, amount: number): Area
dwindle<K>(keys: readonly K[], area: Area, options?: GapOptions & { ratio?: number }): Placement<K>[]
masterStack<K>(keys: readonly K[], area: Area, options?: MasterOptions): Placement<K>[]
columns<Key>(keys: readonly Key[], area: Area, options?: ColumnOptions & { focused?: Key }): { placements: Placement<Key>[]; scroll: number }
grid<K>(keys: readonly K[], area: Area, options?: GapOptions): Placement<K>[]
```
