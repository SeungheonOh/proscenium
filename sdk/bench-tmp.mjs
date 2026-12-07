// Temporary micro-benchmark (removed afterwards): a 200-node mount, its layout and send, and a 2-prop update.
import { createElement as h } from "react";
import { Box, Rect, Text } from "./dist/components.js";
import { Container, createRoot, reconciler } from "./dist/host.js";

let sent = 0, bytes = 0;
const container = new Container({ send: (ops) => { sent += ops.length; bytes += JSON.stringify({ type: "commit", ops }).length; }, measure: (reqs) => queueMicrotask(() => container.receiveMeasurements(reqs.map((r) => ({ key: r.key, width: 10 * String(r.props.text).length, height: 16 })))) });
const root = createRoot(container, (e) => { throw e; });
const render = (el) => { reconciler.updateContainerSync(el, root, null, null); reconciler.flushSyncWork(); container.flush(); };
const style = { flexDirection: "row", alignItems: "center", gap: 8, paddingX: 10, height: 28 };
const row = (i, hover) => h(Box, { key: i, ...style, fill: hover === i ? "#334455" : "#00000000", radius: 0, transition: { default: { type: "spring", stiffness: 400, damping: 40 } } },
  h(Rect, { width: 14, height: 14, fill: "#ff0000", radius: 2 }),
  h(Text, { fontSize: 13, color: "#ffffff", flexGrow: 1 }, `Row number ${i}`),
  h(Text, { fontSize: 11, color: "#999999" }, `detail ${i % 7}`),
  h(Box, { width: 4, height: 4, fill: "#ffffff" }));
const tree = (show, hover = -1) => h(Box, { x: 100, y: 100, width: 400, flexDirection: "column", padding: 8 }, show ? Array.from({ length: 40 }, (_, i) => row(i, hover)) : null);
const time = (f) => { const t = performance.now(); f(); return performance.now() - t; };
render(tree(false));
// warm measurements (text cache) and JIT
for (let i = 0; i < 30; i++) { render(tree(true)); await new Promise((r) => setTimeout(r, 0)); render(tree(false)); }
const mounts = [], hovers = [];
for (let i = 0; i < 40; i++) {
  mounts.push(time(() => render(tree(true))));
  for (let k = 0; k < 5; k++) hovers.push(time(() => render(tree(true, k))));
  render(tree(false));
}
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
console.log(`mount 200 nodes: median ${med(mounts).toFixed(2)} ms; hover (2 props): median ${med(hovers).toFixed(3)} ms; ops ${sent}`);
