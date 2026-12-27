# Your first stage

Open two terminals, then move one by editing a single line of React.

[Install Proscenium](./installation.md) and `foot`, then save this as `~/hello.tsx`. React and the SDK are built in.

```tsx {8}
import {
  Background, Shortcut, Window,
  launch, useWindowIds,
} from "proscenium";

export default function Stage() {
  const ids = useWindowIds();
  const offset = 48;
  const open = () => launch(["foot"]);

  return (
    <>
      <Background fill="#393448" />
      <Shortcut keys="F8" onPress={open} />
      {ids.map((id, i) => (
        <Window key={id} window={id}
          x={32 + i * offset}
          y={32 + i * 48}
          width={460} height={320}
          radius={10} />
      ))}
    </>
  );
}
```

## Open two windows

Run the stage inside your desktop with the command for your installation.

**Omarchy package**

```sh
~/.local/bin/proscenium --script ~/hello.tsx
```

**Source build** from the repository root

```sh
build/meson/proscenium --script ~/hello.tsx
```

Focus the new window and press `F8` twice. Run `echo hello` in the second terminal. If nothing opens, [check the display and terminal](./troubleshooting.md#no-terminal).

## Move the second terminal

Change `const offset = 48` to `const offset = 480` and save. The terminals now sit side by side on a display at least 972 pixels wide. The second still shows `hello`.

<StageGallery offsets />

`useWindowIds()` lists the open windows. In `x={32 + i * offset}` the first terminal has index 0, so it stays at 32. The second has index 1, so it moves from 80 to 512.

A syntax error leaves the last working layout on screen. Fix the error shown in the launch terminal and save again.

Next, [add drag and resize](../guide/input.md) or [tile the windows automatically](../guide/layout.md).
