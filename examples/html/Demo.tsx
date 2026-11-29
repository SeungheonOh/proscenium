// A component written for the web: elements and inline styles only. The world
// shows it as scene nodes (examples/html.tsx) and Chromium shows the very same
// module as a page (examples/pages/html-demo), and the two look alike.
import { useState, type CSSProperties } from "react";

const card: CSSProperties = {
  width: 340, padding: 20, borderRadius: 16, backgroundColor: "#ffffff", border: "1px solid #d8dee9",
  boxShadow: "0 12px 32px rgba(15, 23, 42, 0.18)", fontFamily: "Noto Sans", fontSize: 14, color: "#1f2937",
};
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 12 };
const avatar: CSSProperties = {
  width: 44, height: 44, borderRadius: 22, background: "linear-gradient(135deg, #6366f1, #ec4899)",
  display: "flex", alignItems: "center", justifyContent: "center", color: "#ffffff", fontWeight: 700, fontSize: 16,
};
const badge: CSSProperties = {
  position: "absolute", right: 16, top: 16, padding: "2px 8px", borderRadius: 10, backgroundColor: "#dcfce7",
  color: "#166534", fontSize: 11, fontWeight: 600,
};
const button: CSSProperties = {
  padding: "8px 14px", borderRadius: 8, fontWeight: 600, fontSize: 13, cursor: "pointer",
  transition: "background-color 0.15s ease, transform 0.15s ease",
};

function Button({ primary, children, onClick }: { primary?: boolean; children: string; onClick?: () => void }) {
  const [hover, setHover] = useState(false);
  const [down, setDown] = useState(false);
  const background = primary ? (hover ? "#4338ca" : "#4f46e5") : hover ? "#e5e7eb" : "#f3f4f6";
  return (
    <button
      style={{ ...button, backgroundColor: background, color: primary ? "#ffffff" : "#111827",
               transform: down ? "scale(0.96)" : "scale(1)" }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => { setHover(false); setDown(false); }}
      onMouseDown={() => setDown(true)}
      onMouseUp={() => setDown(false)}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export default function Demo() {
  const [count, setCount] = useState(3);
  return (
    <div style={{ ...card, position: "relative" }}>
      <div style={badge}>Online</div>
      <div style={row}>
        <div style={avatar}>SO</div>
        <div style={{ flex: 1 }}>
          <h2 style={{ fontSize: 17, fontWeight: 700, color: "#0f172a" }}>Seungheon Oh</h2>
          <span style={{ color: "#64748b", fontSize: 12 }}>Proscenium · web elements</span>
        </div>
      </div>
      <p style={{ marginTop: 14, lineHeight: 1.5 }}>
        This card is <b>one component</b>, drawn here by the compositor and by Chromium. It has{" "}
        <span style={{ color: "#4f46e5", fontWeight: 600 }}>{count} unread</span> messages and wraps
        its text the same way on both sides.
      </p>
      <div style={{ display: "flex", gap: 6, marginTop: 14 }}>
        {["#ef4444", "#f59e0b", "#10b981", "#3b82f6"].map((color) => (
          <div key={color} style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: color }} />
        ))}
      </div>
      <div style={{ ...row, marginTop: 16, justifyContent: "flex-end", gap: 8 }}>
        <Button onClick={() => setCount(0)}>Mark read</Button>
        <Button primary onClick={() => setCount(count + 1)}>New message</Button>
      </div>
    </div>
  );
}
