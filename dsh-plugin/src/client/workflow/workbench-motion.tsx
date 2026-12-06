import { useEffect, useRef } from 'react';

/** Draw the workbench's motion at the same time scale across refresh rates. */
export function WorkbenchMotion({ running }: { running: number }) {
  const surface = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = surface.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const palette = matchMedia('(prefers-color-scheme: dark)');
    let frame = 0;
    let visible = true;
    let width = 0;
    let height = 0;
    let scale = 1;
    const start = performance.now();
    const tracks = [
      { a: .43, b: .23, angle: -.38, hue: 235 },
      { a: .35, b: .28, angle: .54, hue: 166 },
      { a: .27, b: .16, angle: -.09, hue: 205 },
    ];
    function draw(now: number) {
      if (!context || !canvas || !width || !height) return;
      const moving = running > 0 && !reduceMotion.matches && visible && !document.hidden;
      const time = moving ? (now - start) / 1000 : 0;
      const dark = getComputedStyle(canvas).colorScheme.includes('dark');
      const centerX = width * .67;
      const centerY = height * .48;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      context.save();
      context.translate(centerX, centerY);
      for (const { a, b, angle, hue } of tracks) {
        const x = width * a;
        const y = height * b;
        context.save();
        context.rotate(angle);
        context.beginPath();
        context.ellipse(0, 0, x, y, 0, 0, Math.PI * 2);
        context.strokeStyle = `hsla(${hue},75%,${dark ? 75 : 45}%,.22)`;
        context.stroke();
        for (let index = 0; index < Math.min(9, running + 2); index++) {
          const phase = index * 2.399 + time * (1.05 + b) + angle * 6;
          const alpha = .34 + .5 * (1 + Math.sin(phase)) / 2;
          if (moving) {
            context.beginPath();
            context.ellipse(0, 0, x, y, 0, phase - .2, phase);
            context.strokeStyle = `hsla(${hue},85%,${dark ? 75 : 43}%,${alpha * .5})`;
            context.stroke();
          }
          context.beginPath();
          context.arc(Math.cos(phase) * x, Math.sin(phase) * y, index % 3 === 0 ? 2 : 1.1, 0, Math.PI * 2);
          context.fillStyle = `hsla(${hue},84%,${dark ? 78 : 44}%,${alpha})`;
          context.fill();
        }
        context.restore();
      }
      context.restore();
      if (moving) frame = requestAnimationFrame(draw);
    }
    function redraw() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    }
    const resize = new ResizeObserver(([entry]) => {
      ({ width, height } = entry.contentRect);
      scale = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      redraw();
    });
    const intersection = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; redraw(); });
    const theme = new MutationObserver(redraw);
    theme.observe(document.documentElement, { subtree: false, attributes: true });
    theme.observe(document.body, { attributes: true, attributeFilter: ['style', 'class', 'data-ds-dark-theme'] });
    resize.observe(canvas);
    intersection.observe(canvas);
    reduceMotion.addEventListener('change', redraw);
    palette.addEventListener('change', redraw);
    document.addEventListener('visibilitychange', redraw);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      theme.disconnect();
      reduceMotion.removeEventListener('change', redraw);
      palette.removeEventListener('change', redraw);
      document.removeEventListener('visibilitychange', redraw);
    };
  }, [running]);
  return <canvas className="af-dashboard-flow-field" ref={surface} aria-hidden />;
}
