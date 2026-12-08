/**
 * Draws a subtle normalized 0..1000 coordinate grid onto raw RGBA screenshot buffers
 * so vision models can read exact (x, y) coordinates visually regardless of DPI or scale.
 */

const DIGITS: Record<string, readonly string[]> = {
  "0": [".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": [".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####"],
  "3": [".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###."],
  "4": ["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
  "5": ["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
  "6": ["..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."],
  "7": ["#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."],
  "8": [".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
  "9": [".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."],
};

/** Overlays a non-destructive 0..1000 coordinate grid and edge labels onto a copy of PIXELS (RGBA). */
export function overlayCoordGrid(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(pixels);
  if (width < 32 || height < 32) return out;

  const blendPixel = (x: number, y: number, r: number, g: number, b: number, alpha: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const i = (y * width + x) * 4;
    const inv = 1 - alpha;
    out[i] = Math.round(out[i]! * inv + r * alpha);
    out[i + 1] = Math.round(out[i + 1]! * inv + g * alpha);
    out[i + 2] = Math.round(out[i + 2]! * inv + b * alpha);
    out[i + 3] = 255;
  };

  const fillRect = (x0: number, y0: number, w: number, h: number, r: number, g: number, b: number, alpha: number) => {
    const startX = Math.max(0, x0);
    const startY = Math.max(0, y0);
    const endX = Math.min(width, x0 + w);
    const endY = Math.min(height, y0 + h);
    const inv = 1 - alpha;
    for (let y = startY; y < endY; y++) {
      let idx = (y * width + startX) * 4;
      for (let x = startX; x < endX; x++) {
        out[idx] = Math.round(out[idx]! * inv + r * alpha);
        out[idx + 1] = Math.round(out[idx + 1]! * inv + g * alpha);
        out[idx + 2] = Math.round(out[idx + 2]! * inv + b * alpha);
        out[idx + 3] = 255;
        idx += 4;
      }
    }
  };

  // Primary grid lines at multiples of 100 (paired dark + light 1px lines for contrast on any wallpaper).
  for (let v = 100; v <= 900; v += 100) {
    const gx = Math.round((v / 1000) * (width - 1));
    fillRect(gx - 1, 0, 1, height, 0, 0, 0, 0.28);
    fillRect(gx, 0, 1, height, 255, 255, 255, 0.34);

    const gy = Math.round((v / 1000) * (height - 1));
    fillRect(0, gy - 1, width, 1, 0, 0, 0, 0.28);
    fillRect(0, gy, width, 1, 255, 255, 255, 0.34);
  }

  // Edge midpoint ticks at 50, 150, ..., 950.
  const tickLen = Math.max(8, Math.round(Math.min(width, height) * 0.012));
  for (let v = 50; v <= 950; v += 100) {
    const tx = Math.round((v / 1000) * (width - 1));
    fillRect(tx - 1, 0, 1, tickLen, 0, 0, 0, 0.45);
    fillRect(tx, 0, 1, tickLen, 255, 255, 255, 0.55);
    fillRect(tx - 1, height - tickLen, 1, tickLen, 0, 0, 0, 0.45);
    fillRect(tx, height - tickLen, 1, tickLen, 255, 255, 255, 0.55);

    const ty = Math.round((v / 1000) * (height - 1));
    fillRect(0, ty - 1, tickLen, 1, 0, 0, 0, 0.45);
    fillRect(0, ty, tickLen, 1, 255, 255, 255, 0.55);
    fillRect(width - tickLen, ty - 1, tickLen, 1, 0, 0, 0, 0.45);
    fillRect(width - tickLen, ty, tickLen, 1, 255, 255, 255, 0.55);
  }

  const scale = Math.max(2, Math.round(width / 540));
  const charW = 5 * scale;
  const charH = 7 * scale;
  const gap = scale;
  const padX = scale * 2;
  const padY = scale;

  const drawLabel = (cx: number, cy: number, text: string) => {
    const textW = text.length * charW + Math.max(0, text.length - 1) * gap;
    const pillW = textW + padX * 2;
    const pillH = charH + padY * 2;
    const x0 = Math.max(2, Math.min(width - pillW - 2, Math.round(cx - pillW / 2)));
    const y0 = Math.max(2, Math.min(height - pillH - 2, Math.round(cy - pillH / 2)));

    fillRect(x0, y0, pillW, pillH, 0, 0, 0, 0.72);
    let cursorX = x0 + padX;
    const textY = y0 + padY;
    for (let c = 0; c < text.length; c++) {
      const glyph = DIGITS[text[c]!];
      if (glyph) {
        for (let row = 0; row < 7; row++) {
          const line = glyph[row]!;
          for (let col = 0; col < 5; col++) {
            if (line[col] === "#") {
              for (let sy = 0; sy < scale; sy++) {
                for (let sx = 0; sx < scale; sx++) {
                  blendPixel(cursorX + col * scale + sx, textY + row * scale + sy, 255, 240, 120, 1.0);
                }
              }
            }
          }
        }
      }
      cursorX += charW + gap;
    }
  };

  for (let v = 100; v <= 900; v += 100) {
    const label = String(v);
    const pillH = charH + padY * 2;
    const pillW = label.length * charW + Math.max(0, label.length - 1) * gap + padX * 2;

    const gx = Math.round((v / 1000) * (width - 1));
    drawLabel(gx, 4 + pillH / 2, label);
    drawLabel(gx, height - 4 - pillH / 2, label);

    const gy = Math.round((v / 1000) * (height - 1));
    drawLabel(4 + pillW / 2, gy, label);
    drawLabel(width - 4 - pillW / 2, gy, label);
  }

  return out;
}
