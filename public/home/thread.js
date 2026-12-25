// Paint once at a fixed resolution. The paths meet at the centers of the
// client marks (30%, 70%) and at the OrgX hub, independent of viewport size.
(() => {
  const canvas = document.querySelector('.flow canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.width / 2;
  ctx.scale(2, 2);
  ctx.translate(0, canvas.height / 4);
  const ink = ctx.createLinearGradient(0, 0, width, 0);
  for (const [at, color] of [
    [0, '#ff8a56'], [.3, '#ffc380'], [.46, '#c6ff45'],
    [.58, '#61f6b0'], [.7, '#47ebf9'], [1, '#677bff'],
  ]) ink.addColorStop(at, color);
  ctx.strokeStyle = ctx.fillStyle = ink;

  // A pair of twisted ribbons. Use the same seed on every paint.
  let seed = 38;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 48; i++) {
      const t = i / 47;
      const rise = (16 + t * 138) * side;
      const spread = (1 - t) * 94;
      ctx.beginPath();
      ctx.moveTo(0, -rise);
      ctx.bezierCurveTo(110, rise * 1.5, 158 + spread * .6, -rise * 1.05, 270, 0);
      ctx.bezierCurveTo(317 + spread * .8, rise * 1.35, 375 - spread * .28, -rise * .83, 450, 0);
      ctx.bezierCurveTo(522 + spread * .35, rise * .88, 583 - spread * .8, -rise * 1.23, 630, 0);
      ctx.bezierCurveTo(742 - spread * .6, rise * 1.24, 790, -rise * 1.45, width, rise);
      ctx.lineWidth = i % 13 === 0 ? 1.4 : .7;
      ctx.globalAlpha = i % 13 === 0 ? .67 : .09 + .25 * t;
      ctx.stroke();
      if (i % 4 === 0) {
        ctx.setLineDash([1.7, 45 + random() * 68]);
        ctx.lineWidth = 2;
        ctx.globalAlpha = .9;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }
  for (let i = 0; i < 950; i++) {
    const x = random() * width;
    const y = (random() - .5) * 278 * random();
    ctx.globalAlpha = random() * .73;
    ctx.beginPath();
    ctx.arc(x, y, random() ** 3 + .17, 0, 2 * Math.PI);
    ctx.fill();
  }
})();
