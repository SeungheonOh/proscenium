// Web elements as scene nodes: one component (html/Demo.tsx), written with
// <div>, <span> and inline styles, drawn by the compositor on the left and by
// Chromium on the right.
import { Background, Screen, Text, Web, useOutputs } from "proscenium";
import Demo from "./html/Demo.tsx";
import page from "./pages/html-demo/index.tsx?url";

export default function World() {
  const output = useOutputs()[0];
  if (!output) return null;
  const half = Math.floor(output.width / 2);
  return (
    <>
      <Background fill="#eef2f7" />
      <Screen output={output.name}>
        <Text x={24} y={output.height - 32} size={12} color="#64748b">scene nodes</Text>
        <Text x={half + 24} y={output.height - 32} size={12} color="#64748b">Chromium</Text>
        <div style={{ left: 0, top: 0, width: half, padding: 24 }}>
          <Demo />
        </div>
        <Web src={page} x={half} y={0} width={half} height={output.height - 48} />
      </Screen>
    </>
  );
}
