// Estimate bias once per connection. Do not learn a held tilt as the new
// vertical. The display can be inclined, so only normalize gravity's length.
export function calibrate() {
  const g = 9.80665;
  let n = 0;
  const mean = [0, 0, 0, 0, 0, 0];
  let scale = 0;
  return ({ accel, gyro, angle }) => {
    if (!scale) {
      const axes = [...accel, ...gyro];
      if (Math.abs(Math.hypot(...accel) - g) > 1 || Math.hypot(...gyro) > 6 ||
          (n && axes.some((v, i) => Math.abs(v - mean[i]) > (i < 3 ? .16 : .55)))) {
        n = 0;
        return;
      }
      ++n;
      axes.forEach((v, i) => { mean[i] += (v - mean[i]) / n; });
      if (n < 30) return;
      scale = g / Math.hypot(mean[0], mean[1], mean[2]);
    }
    return {
      accel: accel.map(v => v * scale),
      gyro: gyro.map((v, i) => v - mean[i + 3]),
      angle,
    };
  };
}
