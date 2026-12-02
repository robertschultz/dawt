const MAX_DEVICE_SCALE = 1.8;
const MAX_RENDER_PIXELS = 4_500_000;

export function renderPixelRatio(width, height, deviceScale) {
  const preferred = Math.min(deviceScale || 1, MAX_DEVICE_SCALE);
  const budgetRatio = Math.sqrt(MAX_RENDER_PIXELS / (width * height));
  return Math.min(preferred, Math.max(1, Math.floor(budgetRatio * 100) / 100));
}
