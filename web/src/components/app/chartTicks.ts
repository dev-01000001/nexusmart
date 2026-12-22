// Pure axis-tick and left-padding helpers for LineChart and BarChart.

/** Round axis ticks covering [minVal, maxVal]. Every series is a count or whole VND, so steps are integers >= 1. */
export function computeRoundTicks(minVal: number, maxVal: number, count = 4): number[] {
  const loBound = minVal;
  let hiBound = maxVal;
  if (hiBound <= loBound) {
    hiBound = loBound + 1;
  }
  const rawStep = (hiBound - loBound) / count;
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rawStep && Number.isInteger(s)) ?? 1;
  const lo = Math.floor(loBound / step) * step;
  let hi = Math.ceil(hiBound / step) * step;
  if (hi <= hiBound) hi += step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step * 0.01; v += step) {
    ticks.push(Number(v.toFixed(6)));
  }
  return ticks;
}

export function computeChartLeftPad(labels: readonly string[]): number {
  const maxTickChars = Math.max(...labels.map((label) => label.length), 3);
  return Math.max(52, maxTickChars * 8 + 18);
}
