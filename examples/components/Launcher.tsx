import { useState } from "react";
import { Rect, scale, Screen, Shortcut, spring, Web, type OutputInfo } from "proscenium";
import { launchApplication, useApplications } from "../lib/system/applications.js";
import launcherPage from "../pages/launcher/index.tsx?url";
import type {
  LauncherMessage,
  LauncherProps as LauncherPageProps,
} from "../pages/launcher/index.js";

const appear = spring({ duration: 0.22 });
const size = { width: 640, height: 420 };

interface LauncherProps {
  output?: OutputInfo;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * The application launcher on Super+D. It stays mounted, so it opens instantly;
 * a hidden page costs nothing.
 */
export function Launcher({ output, open: controlledOpen, onOpenChange }: LauncherProps) {
  const applications = useApplications();
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean | ((current: boolean) => boolean)) => {
    const value = typeof next === "function" ? next(open) : next;
    if (onOpenChange) onOpenChange(value);
    else setInternalOpen(value);
  };
  const pageProps: LauncherPageProps = { applications, shown: open };

  function handleMessage(message: LauncherMessage) {
    if (message.name === "launch") launchApplication(message.value);
    setOpen(false);
  }

  const width = output ? Math.min(size.width, Math.max(280, output.width - 24)) : size.width;
  const height = output ? Math.min(size.height, Math.max(240, output.height - 96)) : size.height;

  return (
    <>
      <Shortcut keys="Super+D" onPress={() => setOpen((current) => !current)} />
      {output && (
        <Screen output={output.name}>
          {open && (
            <Rect
              width={output.width}
              height={output.height}
              onPointerDown={() => setOpen(false)}
            />
          )}
          <Web
            src={launcherPage}
            props={pageProps}
            autoFocus
            interactive={open}
            x={(output.width - width) / 2}
            y={Math.max(56, (output.height - height) * 0.35)}
            width={width}
            height={height}
            radius={16}
            blur={28}
            border={{ width: 1, color: "#ffffff22" }}
            shadow={{ color: "#00000080", blur: 48, y: 16 }}
            opacity={open ? 1 : 0}
            transform={scale(open ? 1 : 0.96)}
            transition={appear}
            onMessage={(name, value) => handleMessage({ name, value } as LauncherMessage)}
          />
        </Screen>
      )}
    </>
  );
}
