import { useEffect, useRef } from 'react';

const width = 400;
const height = 220;
const strideSeconds = 1.35;
const tau = Math.PI * 2;

type LegPose = [kneeX: number, kneeY: number, hockX: number, hockY: number, hoofX: number, hoofY: number];

const hindFarStride: LegPose[] = [
  [16, 37, -13, 65, -8, 78],
  [-4, 34, -34, 60, -29, 74],
  [-23, 24, -56, 53, -58, 64],
  [-24, 20, -44, 31, -42, 42],
  [8, 22, -12, 40, -12, 51],
  [26, 26, 6, 48, 16, 64],
];

const hindNearStride: LegPose[] = [
  [18, 38, -11, 67, -6, 80],
  [-2, 35, -32, 62, -27, 76],
  [-21, 25, -53, 55, -55, 66],
  [-22, 21, -42, 34, -40, 45],
  [10, 23, -9, 43, -9, 54],
  [28, 27, 9, 51, 19, 67],
];

const frontFarStride: LegPose[] = [
  [18, 31, 35, 58, 42, 72],
  [5, 37, 2, 69, 7, 80],
  [-16, 34, -29, 64, -27, 75],
  [-18, 27, -49, 36, -57, 43],
  [-4, 24, -30, 20, -40, 21],
  [17, 22, 26, 48, 31, 57],
];

const frontNearStride: LegPose[] = [
  [20, 33, 37, 61, 44, 75],
  [7, 39, 5, 72, 10, 83],
  [-14, 36, -27, 67, -25, 78],
  [-16, 29, -46, 39, -54, 46],
  [-2, 26, -27, 23, -37, 24],
  [19, 24, 29, 51, 34, 60],
];

const torso = new Path2D('M84 116 Q63 106 67 87 Q70 75 89 73 Q106 68 131 74 Q156 82 176 76 Q191 67 208 74 Q221 81 219 97 Q214 119 192 123 Q167 122 153 112 Q127 113 111 123 Q93 129 84 116Z');
const neck = new Path2D('M184 83 Q202 62 215 42 Q224 25 239 32 Q245 37 242 50 Q227 60 220 82 L215 98 Q202 104 184 83Z');
const head = new Path2D('M227 45 Q225 33 234 25 Q239 22 252 26 L261 36 L278 43 Q284 47 281 52 L268 55 L255 50 L250 56 Q242 61 236 55Z');
const ears = new Path2D('M237 31 Q217 26 212 14 Q229 13 243 26Z M245 28 Q249 13 259 15 Q260 24 253 33Z');
const antlers = new Path2D('M240 28 Q232 21 225 13 Q214 7 203 8 Q187 11 174 5 M220 13 Q213 5 213 1 M206 9 Q200 3 199 0 M190 9 L182 0 M240 26 Q236 15 230 9 Q221 4 220 0 M234 16 Q244 10 245 2 M244 9 L254 3 M231 11 Q232 6 230 2');
const tail = new Path2D('M79 82 Q57 75 49 79 Q57 90 76 93Z');

function poseAt(poses: LegPose[], progress: number) {
  const position = (progress % 1) * poses.length;
  const frame = Math.floor(position);
  const count = poses.length;
  const previous = poses[(frame - 1 + count) % count];
  const left = poses[frame];
  const right = poses[(frame + 1) % count];
  const next = poses[(frame + 2) % count];
  const fraction = position - frame;
  const squared = fraction * fraction;
  const cubed = squared * fraction;
  return left.map((value, index) => {
    const following = right[index];
    return .5 * (
      2 * value
      + (-previous[index] + following) * fraction
      + (2 * previous[index] - 5 * value + 4 * following - next[index]) * squared
      + (-previous[index] + 3 * value - 3 * following + next[index]) * cubed
    );
  }) as LegPose;
}

function drawLeg(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  pose: LegPose,
  color: string,
  widthAtHip: number,
  poseScale: number,
  upperLength: number,
  lowerLength: number,
  hoofLength: number,
) {
  const [kneeOffsetX, kneeOffsetY, hockOffsetX, hockOffsetY, hoofOffsetX, hoofOffsetY] = pose;
  const kneeLocalX = kneeOffsetX * poseScale;
  const kneeLocalY = kneeOffsetY * poseScale;
  const hockLocalX = hockOffsetX * poseScale;
  const hockLocalY = hockOffsetY * poseScale;
  const hoofLocalX = hoofOffsetX * poseScale;
  const hoofLocalY = hoofOffsetY * poseScale;
  let resolvedHockX = hockLocalX;
  let resolvedHockY = hockLocalY;
  const hockDistance = Math.hypot(resolvedHockX, resolvedHockY);
  const minimumReach = Math.abs(upperLength - lowerLength) + .01;
  const maximumReach = upperLength + lowerLength - .01;
  const reach = Math.max(minimumReach, Math.min(maximumReach, hockDistance));
  if (hockDistance > 0 && reach !== hockDistance) {
    resolvedHockX *= reach / hockDistance;
    resolvedHockY *= reach / hockDistance;
  }

  const targetAngle = Math.atan2(resolvedHockY, resolvedHockX);
  const kneeCosine = (upperLength ** 2 + reach ** 2 - lowerLength ** 2) / (2 * upperLength * reach);
  const kneeAngle = targetAngle + Math.acos(Math.max(-1, Math.min(1, kneeCosine)));
  const kneeX = x + Math.cos(kneeAngle) * upperLength;
  const kneeY = y + Math.sin(kneeAngle) * upperLength;
  const hockX = x + resolvedHockX;
  const hockY = y + resolvedHockY;
  const hoofAngle = Math.atan2(hoofLocalY - hockLocalY, hoofLocalX - hockLocalX);
  const hoofX = hockX + Math.cos(hoofAngle) * hoofLength;
  const hoofY = hockY + Math.sin(hoofAngle) * hoofLength;
  context.strokeStyle = color;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.lineWidth = widthAtHip;
  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(kneeX, kneeY);
  context.stroke();
  context.lineWidth = widthAtHip * .55;
  context.beginPath();
  context.moveTo(kneeX, kneeY);
  context.lineTo(hockX, hockY);
  context.lineTo(hoofX, hoofY);
  context.stroke();
  context.lineWidth = widthAtHip * .62;
  context.beginPath();
  context.moveTo(hoofX - 1, hoofY);
  context.lineTo(hoofX + 6, hoofY + 2);
  context.stroke();
}

const deerColors = {
  dark: { farLeg: '#6d68b8', body: '#a9a1ff', hindLeg: '#9d97f7', frontLeg: '#beb3ff', neck: '#b6aaff', head: '#c6baff', antlers: '#c9c1ff' },
  light: { farLeg: '#786b97', body: '#56408b', hindLeg: '#6548a0', frontLeg: '#6b4da5', neck: '#63479a', head: '#563c8e', antlers: '#49327a' },
};

function drawDeer(context: CanvasRenderingContext2D, seconds: number, dots: CanvasPattern, waveStrength: number, waveTime: number, colors: typeof deerColors.dark) {
  const phase = seconds / strideSeconds % 1;
  const gait = phase * tau;
  const surge = Math.sin(seconds * .44) * 10;
  context.clearRect(0, 0, width, height);
  context.save();
  context.translate(195 + surge, 108 - 5 * Math.sin(gait));
  context.rotate(.064 * Math.sin(gait + .45));
  context.translate(-158, -84);

  // The close-timed hind pair pushes first. The fore pair follows after flight.
  drawLeg(context, 78, 108, poseAt(hindFarStride, phase), colors.farLeg, 14, .9, 30, 38, 10);
  drawLeg(context, 188, 108, poseAt(frontFarStride, phase + .45), colors.farLeg, 12, .82, 25, 32, 9);
  context.fillStyle = colors.body;
  context.fill(tail);
  context.fill(torso);
  drawLeg(context, 108, 109, poseAt(hindNearStride, phase + .08), colors.hindLeg, 17, .9, 30, 38, 10);
  drawLeg(context, 212, 109, poseAt(frontNearStride, phase + .53), colors.frontLeg, 14, .82, 25, 32, 9);
  context.fillStyle = colors.neck;
  context.fill(neck);

  context.save();
  context.translate(238, 49);
  context.rotate(-.09 * Math.sin(gait + .55));
  context.translate(-238, -49);
  context.fillStyle = colors.head;
  context.fill(head);
  context.fill(ears);
  context.lineWidth = 3.2;
  context.strokeStyle = colors.antlers;
  context.stroke(antlers);
  context.restore();
  context.restore();

  context.globalCompositeOperation = 'destination-in';
  context.fillStyle = dots;
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = 'source-over';
  if (waveStrength > .01) drawWaveFilledLowerSilhouette(context, waveTime, waveStrength);
}

function softWaveColor(hue: number): [number, number, number] {
  const sector = hue / 60;
  const saturation = .62;
  const lightness = .62;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation * 255;
  const secondary = chroma * (1 - Math.abs(sector % 2 - 1));
  const match = lightness * 255 - chroma / 2;
  if (sector < 1) return [chroma + match, secondary + match, match];
  if (sector < 2) return [secondary + match, chroma + match, match];
  if (sector < 3) return [match, chroma + match, secondary + match];
  if (sector < 4) return [match, secondary + match, chroma + match];
  if (sector < 5) return [secondary + match, match, chroma + match];
  return [chroma + match, match, secondary + match];
}

function drawWaveFilledLowerSilhouette(context: CanvasRenderingContext2D, seconds: number, strength: number) {
  const image = context.getImageData(0, 0, width, height);
  const pixels = image.data;
  const waveBase = 114;
  const waveAmplitude = 10;
  const waveNumber = .066;
  const waveSpeed = 1.25;
  const colorWaveNumber = .009;
  const colorWaveSpeed = .09;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      if (pixels[index + 3] < 32) continue;

      const boundaryY = waveBase + waveAmplitude * Math.sin(x * waveNumber - seconds * waveSpeed);
      if (y < boundaryY) continue;

      const colorPhase = x * colorWaveNumber - seconds * colorWaveSpeed + y * .0015;
      const hue = 194 + 24 * Math.sin(colorPhase);
      const [red, green, blue] = softWaveColor(hue);
      pixels[index] = Math.round(pixels[index] * (1 - strength) + red * strength);
      pixels[index + 1] = Math.round(pixels[index + 1] * (1 - strength) + green * strength);
      pixels[index + 2] = Math.round(pixels[index + 2] * (1 - strength) + blue * strength);
    }
  }

  context.putImageData(image, 0, 0);
}

export function createDeerSprite(context: CanvasRenderingContext2D) {
  const cell = document.createElement('canvas');
  cell.width = 4;
  cell.height = 4;
  const stamp = cell.getContext('2d');
  if (!stamp) return;
  stamp.fillStyle = '#fff';
  stamp.fillRect(0, 0, 2, 2);
  const dots = context.createPattern(cell, 'repeat');
  if (!dots) return;
  return (seconds: number, waveStrength = 0, waveTime = seconds, scheme: keyof typeof deerColors = 'dark') =>
    drawDeer(context, seconds, dots, waveStrength, waveTime, deerColors[scheme]);
}

export const deerSpriteSize = { width, height };

export function HeroDeer({ paused }: { paused: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const context = ref.current?.getContext('2d');
    if (!context) return;
    const draw = createDeerSprite(context);
    if (!draw) return;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    let start: number | undefined;
    let waveStrength = 0;

    function scheme() {
      return document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light';
    }

    function drawStatic() {
      draw?.(.17, 1, 0, scheme());
    }

    function animate(now: number) {
      start ??= now;
      waveStrength += (1 - waveStrength) * .11;
      if (Math.abs(1 - waveStrength) < .008) waveStrength = 1;
      const elapsed = (now - start) / 1000;
      draw?.(elapsed, waveStrength, elapsed, scheme());
      frame = requestAnimationFrame(animate);
    }

    function startMotion() {
      cancelAnimationFrame(frame);
      if (paused || reducedMotion.matches) {
        waveStrength = 1;
        drawStatic();
      } else {
        frame = requestAnimationFrame(animate);
      }
    }

    const theme = new MutationObserver(() => {
      if (paused || reducedMotion.matches) drawStatic();
    });
    theme.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
    startMotion();
    reducedMotion.addEventListener('change', startMotion);
    return () => {
      cancelAnimationFrame(frame);
      theme.disconnect();
      reducedMotion.removeEventListener('change', startMotion);
    };
  }, [paused]);

  return <canvas className="af-hero-deer" ref={ref} width={width} height={height} aria-hidden="true"
  />;
}
