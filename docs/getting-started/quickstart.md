# Your first stage

Arrange two terminals in a stack, then move them apart by editing one line. You’ll need [Proscenium](./installation.md) and the `foot` terminal.

## Create a stage

Save this as `~/hello.tsx`. The director supplies the React runtime and the `proscenium` import.

```tsx
import { Background, Shortcut, Window, launch, useWindowIds } from "proscenium";

export default function Stage() {
  const ids = useWindowIds();
  const offset = 48;

  return (
    <>
      <Background fill="#16202a" />
      <Shortcut keys="F8" onPress={() => launch(["foot"])} />
      {ids.map((id, i) => (
        <Window key={id} window={id}
          x={32 + i * offset} y={32 + i * 48}
          width={460} height={320} />
      ))}
    </>
  );
}
```

## Open two windows

Run the command for your installation from your current desktop.

**Omarchy package**

```sh
~/.local/bin/proscenium --script ~/hello.tsx
```

**Source build**, from the checkout

```sh
build/meson/proscenium --script ~/hello.tsx
```

Focus the dark background and press **F8** twice. Type `echo hello` in the second terminal. If nothing opens, [check the display and terminal](./troubleshooting.md#no-terminal).

## Move the second terminal

Change `const offset = 48` to `const offset = 480` and save. On an output at least 972 pixels wide, the two terminals now fit side by side. The second still shows `hello`.

`useWindowIds()` lists the open windows. The first has index 0, so its left edge stays at 32. The second has index 1, so its left edge moves from 80 to 512.

A syntax error leaves the last working version on screen. Check the launch terminal for the error, fix it and save again.

Next, [add drag and resize](../guide/input.md) or [tile the windows automatically](../guide/layout.md).
