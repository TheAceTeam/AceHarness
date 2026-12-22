import {
  AmbientLight, BoxGeometry, CapsuleGeometry, Color, DirectionalLight, Group, IcosahedronGeometry,
  Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, SphereGeometry, TorusGeometry, TubeGeometry,
  Vector3, WebGLRenderer, type BufferGeometry,
} from 'three';

const selector = "[data-slot='sidebar'] nav[class*='_panelList'] button[class*='_panelRow']:not([aria-haspopup])";
const glyphs = [
  '[data-icon="dsw-icon-plugin-pinwheel-outline-regular"]', '.lucide-layout-dashboard',
  '[data-icon="dsw-icon-clock-outline-regular"]', '.lucide-bot', '.lucide-workflow', '.lucide-activity',
];
// DSH exposes the localized panel label on the button, but not the panel id.
// dshmarket renders its own inline SVG without a Lucide class.
const marketLabels = new Set(['插件市场', 'Plugin Market', 'プラグインマーケット', 'Магазин плагинов']);
const palettes = [
  ['#7954ce', '#d7b2ff'], ['#146eae', '#77ceff'], ['#a85518', '#ffc678'],
  ['#087d6a', '#71ecbf'], ['#ac3c73', '#ff9bc7'], ['#4747b6', '#a7afff'],
] as const;
const marketPalette = ['#187a79', '#a4efdc'] as const;
const iconSize = 80;
const units = 31;

function shortcutIndex(button: HTMLButtonElement) {
  if (marketLabels.has(button.getAttribute('aria-label')?.trim() ?? '')) return 6;
  return glyphs.findIndex((glyph) => button.querySelector(glyph));
}

function buildIcon(index: number, palette: readonly [string, string], resources: Set<{ dispose(): void }>) {
  const group = new Group();
  const material = new MeshStandardMaterial({ color: palette[1], metalness: .31, roughness: .33 });
  const trim = new MeshStandardMaterial({ color: palette[0], metalness: .19, roughness: .38 });
  resources.add(material).add(trim);
  function piece(geometry: BufferGeometry, x: number, y: number, z: number, main = true) {
    resources.add(geometry);
    const mesh = new Mesh(geometry, main ? material : trim);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  }
  function link(from: readonly [number, number, number], to: readonly [number, number, number], radius: number, main = true) {
    const start = new Vector3(...from);
    const end = new Vector3(...to);
    const mid = start.clone().lerp(end, .5);
    const mesh = piece(new CapsuleGeometry(radius, Math.max(0, start.distanceTo(end) - 2 * radius), 4, 8), mid.x, mid.y, mid.z, main);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), end.sub(start).normalize());
  }
  switch (index) {
    case 0:
      piece(new IcosahedronGeometry(.79, 0), 0, 0, 0).scale.set(.95, 1.12, .8);
      piece(new TorusGeometry(.96, .065, 8, 40), 0, 0, 0, false).rotation.set(.5, .4, .6);
      piece(new SphereGeometry(.14, 12, 8), .69, .57, .33);
      break;
    case 1:
      for (const x of [-.45, .45]) for (const y of [-.45, .45]) {
        const tile = piece(new BoxGeometry(.66, .66, .35), x, y, x === y ? .18 : 0, x === y);
        tile.rotation.z = x === y ? -.06 : 0;
      }
      break;
    case 2:
      piece(new TorusGeometry(.74, .14, 12, 40), 0, 0, 0);
      piece(new TorusGeometry(.75, .085, 8, 40), 0, 0, -.17, false);
      link([0, 0, .11], [0, .47, .11], .075);
      link([0, 0, .11], [.36, -.19, .11], .075);
      break;
    case 3:
      piece(new BoxGeometry(1.43, 1.05, .62), 0, -.15, 0);
      for (const x of [-.31, .31]) {
        piece(new BoxGeometry(.24, .18, .13), x, -.1, .35, false);
        piece(new SphereGeometry(.15, 12, 8), x * 2.55, -.14, 0, false);
      }
      link([0, .28, 0], [0, .75, 0], .074, false);
      piece(new SphereGeometry(.16, 12, 8), 0, .76, 0);
      break;
    case 4:
      link([-.62, .42, -.14], [.59, -.42, .2], .12, false);
      piece(new BoxGeometry(.68, .64, .48), -.62, .43, -.15);
      piece(new BoxGeometry(.71, .66, .48), .58, -.42, .19);
      break;
    case 5: {
      const wave = [[-.92, 0, 0], [-.51, 0, .06], [-.22, .63, .12], [.15, -.57, .11], [.47, 0, .06], [.91, 0, 0]] as const;
      for (let i = 1; i < wave.length; i++) link(wave[i - 1], wave[i], .095);
      piece(new SphereGeometry(.125, 12, 8), .92, 0, 0, false);
      break;
    }
    case 6: {
      piece(new BoxGeometry(1.18, .72, .48), 0, -.18, 0);
      piece(new BoxGeometry(1.32, .16, .68), 0, .44, .02, false);
      const awningPositions = [-.48, -.16, .16, .48];
      for (const [index, x] of awningPositions.entries()) {
        const awning = piece(new BoxGeometry(.3, .17, .66), x, .34, .02, index % 2 === 0);
        awning.rotation.z = x * .08;
      }
      for (const x of [-.52, .52]) {
        link([x, .29, .12], [x, -.42, .12], .055, false);
      }
      piece(new BoxGeometry(1.3, .12, .58), 0, -.48, .05, false);
      piece(new BoxGeometry(.78, .11, .16), 0, .12, .28, false);
      for (const x of [-.32, 0, .32]) {
        const display = piece(new BoxGeometry(.19, .26, .13), x, -.05, .31, x !== 0);
        display.rotation.z = x * .12;
      }
      piece(new SphereGeometry(.075, 10, 8), 0, .57, .07);
      break;
    }
  }
  return { group, material, trim };
}

type CanvasLayer = { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
type Point = { x: number; y: number; energy: number };

function addCanvas(parent: HTMLElement, className: string): CanvasLayer | undefined {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return;
  canvas.className = className;
  canvas.setAttribute('aria-hidden', 'true');
  parent.append(canvas);
  return { canvas, context };
}

function clearCanvas({ canvas, context }: CanvasLayer, width: number, height: number, dpr: number) {
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
}

function drawParticles(context: CanvasRenderingContext2D, time: number, width: number, height: number, points: Point[], light: boolean) {
  const rail = width < 75;
  const span = rail ? height : width;
  const crossSpan = rail ? width : height;
  const count = rail ? 36 : 64;
  for (let i = 0; i < count; i++) {
    const phase = (i * .618034 + time * (.07 + (i % 5) * .024)) % 1;
    const along = phase * span;
    const wave = phase * (4 + i % 3) + time * .65 + i * 2.4;
    const across = crossSpan * (.24 + (i % 3) * .25) + Math.sin(wave) * (2 + i % 11);
    let x = rail ? across : along;
    let y = rail ? along : across;
    let pull = 0;
    for (const point of points) {
      const influence = point.energy * Math.exp(-((x - point.x) ** 2 + (y - point.y) ** 2) / 780);
      x += (point.x - x) * influence * .42;
      y += (point.y - y) * influence * .42;
      pull = Math.max(pull, influence);
    }
    const palette = palettes[(i + Math.floor(phase * 2)) % palettes.length];
    context.strokeStyle = context.fillStyle = palette[light ? 0 : 1];
    context.lineWidth = i % 9 ? .65 : 1.05;
    const trail = 1.2 + (i % 5) * .9 + pull * 7;
    const bend = Math.cos(wave) * 1.35;
    context.globalAlpha = Math.sin(Math.PI * phase) ** 1.45 * (.31 + pull * .52);
    context.beginPath();
    context.moveTo(x - (rail ? bend : trail), y - (rail ? trail : bend));
    context.lineTo(x, y);
    context.stroke();
    context.globalAlpha *= 1.3;
    context.fillRect(x, y - .5, i % 9 ? 1 : 1.6, 1);
  }
  context.globalAlpha = 1;
}

export function registerShortcutArt() {
  let renderer: WebGLRenderer | undefined;
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (context) renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  } catch { /* Keep the native icons when WebGL is unavailable. */ }
  const gl = renderer;
  gl?.setSize(iconSize, iconSize, false);
  gl?.setClearColor(0, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(36, 1, .1, 20);
  camera.position.set(0, 0, 4.4);
  const ambient = new AmbientLight('#e9f2ff', 1.8);
  const key = new DirectionalLight('#fff4e5', 3.1);
  key.position.set(-3, 4, 4);
  const rim = new DirectionalLight('#b8d8ff', 2.25);
  rim.position.set(3, -1, -2);
  scene.add(ambient, key, rim);
  const tint = new Color();
  const resources = new Set<{ dispose(): void }>();
  const icons = gl
    ? [...palettes.map((palette, index) => buildIcon(index, palette, resources)), buildIcon(6, marketPalette, resources)]
    : [];
  // One strip per mesh. Idle motion traverses the same 17 real 3D poses
  // in both directions. Populate only the poses actually shown.
  const strips = icons.map(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 17 * iconSize;
    canvas.height = iconSize;
    return { context: canvas.getContext('2d'), cached: new Set<number>() };
  });
  let lastLight: boolean | undefined;
  const events = new AbortController();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  type Field = CanvasLayer & { points: Point[] };
  const fields = new Map<HTMLElement, Field>();
  const tiles = new Map<HTMLButtonElement, { layer?: CanvasLayer; field: Field; index: number; energy: number; paint?: string }>();
  let frame = 0;
  let last = 0;
  let needsSync = true;

  function sync() {
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(selector));
    for (const [button, tile] of tiles) {
      if (buttons.includes(button) && tile.index === shortcutIndex(button)) continue;
      tile.layer?.canvas.remove();
      delete button.dataset.aceflowMesh;
      tiles.delete(button);
    }
    for (const [nav, field] of fields) {
      if (nav.isConnected && nav.querySelector(selector)) continue;
      field.canvas.remove();
      fields.delete(nav);
    }
    for (const button of buttons) {
      if (tiles.has(button)) continue;
      const nav = button.closest<HTMLElement>("nav[class*='_panelList']");
      if (!nav) continue;
      let field = fields.get(nav);
      if (!field) {
        const layer = addCanvas(nav, 'af-shortcut-field');
        if (!layer) continue;
        field = { ...layer, points: [] };
        fields.set(nav, field);
      }
      const index = shortcutIndex(button);
      const layer = gl && index >= 0 ? addCanvas(button, 'af-shortcut-art') : undefined;
      tiles.set(button, { layer, field, index, energy: 0 });
    }
  }

  function draw(timestamp: number) {
    frame = 0;
    if (document.hidden) return;
    if (needsSync) {
      needsSync = false;
      sync();
    }
    if (timestamp - last < 40 && !motion.matches) {
      if (tiles.size) frame = requestAnimationFrame(draw);
      return;
    }
    last = timestamp;
    const time = motion.matches ? 0 : timestamp / 1000;
    const light = !document.body.hasAttribute('data-ds-dark-theme');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (lastLight !== light) {
      for (const strip of strips) strip.cached.clear();
      lastLight = light;
    }
    let moving = false;
    for (const field of fields.values()) field.points.length = 0;
    for (const [button, tile] of tiles) {
      const { layer, index, field } = tile;
      const source = button.closest('[data-sidebar-drawer][data-sidebar-collapsed]');
      if (source || !button.clientWidth || !button.clientHeight || button.closest('[inert]') || getComputedStyle(button).visibility === 'hidden') continue;
      const active = button.matches(':hover, :focus-visible');
      const selected = button.matches('[aria-current=page]');
      tile.energy += (Number(active) - tile.energy) * (motion.matches ? 1 : .19);
      if (!active && tile.energy < .04) tile.energy = 0;
      if (tile.energy || selected) {

        const bounds = button.getBoundingClientRect();
        const fieldBounds = field.canvas.getBoundingClientRect();
        field.points.push({ x: bounds.left - fieldBounds.left + bounds.width / 2,
          y: bounds.top - fieldBounds.top + bounds.height / 2, energy: tile.energy || .35 });
      }
      const icon = icons[index];
      if (!gl || !icon || !layer || gl.getContext().isContextLost()) {
        delete button.dataset.aceflowMesh;
        tile.paint = undefined;
        continue;
      }
      const width = layer.canvas.clientWidth;
      const height = layer.canvas.clientHeight;
      const phase = time * 1.45 + index * .94;
      const pose = Math.round(Math.sin(phase) * 8) + 8;
      const strip = strips[index];
      const atlas = tile.energy ? null : strip.context;
      const paint = [light, width, height, dpr, pose].join(':');
      if (!tile.energy && tile.paint === paint) continue;
      tile.paint = tile.energy ? undefined : paint;
      clearCanvas(layer, width, height, dpr);
      const x = (width - units) / 2;
      const y = (height - units) / 2;
      if (atlas && strip.cached.has(pose)) {
        layer.context.drawImage(atlas.canvas, pose * iconSize, 0, iconSize, iconSize, x, y, units, units);
        continue;
      }
      const palette = index === 6 ? marketPalette : palettes[index];
      const { group, material, trim } = icon;
      material.color.set(palette[light ? 0 : 1]);
      trim.color.copy(tint.set(palette[light ? 1 : 0]));
      ambient.intensity = light ? 1.5 : 2.15;
      const idle = (pose - 8) / 8;
      const turn = idle * .36 + Math.sin(phase * 2.1) * tile.energy * .58;
      group.rotation.set(.17 + idle * .13, -.34 + turn, -.08 + idle * .06);
      group.scale.setScalar(1 + tile.energy * .14);
      group.position.y = idle * (.105 + tile.energy * .08);
      scene.add(group);
      gl.render(scene, camera);
      scene.remove(group);
      if (atlas) {
        atlas.clearRect(pose * iconSize, 0, iconSize, iconSize);
        atlas.drawImage(gl.domElement, pose * iconSize, 0);
        strip.cached.add(pose);
      }
      layer.context.drawImage(gl.domElement, x, y, units, units);
      if (button.dataset.aceflowMesh !== 'true') button.dataset.aceflowMesh = 'true';
    }
    for (const [nav, field] of fields) {
      const width = field.canvas.clientWidth;
      const height = field.canvas.clientHeight;
      if (!width || !height || nav.closest('[inert], [data-sidebar-drawer][data-sidebar-collapsed]') || getComputedStyle(nav).visibility === 'hidden') continue;

      moving = true;
      clearCanvas(field, width, height, dpr);
      drawParticles(field.context, time, width, height, field.points, light);
    }
    if (moving && !motion.matches) frame = requestAnimationFrame(draw);
  }

  function refresh() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  const observer = new MutationObserver((changes) => {
    needsSync ||= changes.some((change) => {
      if (change.target instanceof Element && change.target.closest(selector)) return true;
      return change.type === 'childList' && [...Array.from(change.addedNodes), ...Array.from(change.removedNodes)].some((node) =>
        node instanceof Element && (node.matches(selector) || node.querySelector(selector) !== null));
    });
    if (needsSync || changes.some(change => change.type === 'attributes' && change.attributeName !== 'aria-label')) refresh();
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true,
    attributeFilter: ['aria-label', 'data-sidebar-collapsed', 'data-sidebar-drawer', 'data-ds-dark-theme', 'aria-current'] });
  document.addEventListener('visibilitychange', refresh, { signal: events.signal });
  const interact = (event: Event) => {
    if (event.target instanceof Element && event.target.closest(selector)) refresh();
  };
  document.addEventListener('focusin', interact, { signal: events.signal });
  document.addEventListener('focusout', interact, { signal: events.signal });
  document.addEventListener('pointerover', interact, { signal: events.signal, passive: true });
  document.addEventListener('pointerout', interact, { signal: events.signal, passive: true });
  window.addEventListener('resize', refresh, { signal: events.signal, passive: true });
  motion.addEventListener('change', refresh, { signal: events.signal });
  refresh();
  return () => {
    events.abort();
    observer.disconnect();
    cancelAnimationFrame(frame);
    for (const [button, tile] of tiles) {
      tile.layer?.canvas.remove();
      delete button.dataset.aceflowMesh;
    }
    for (const field of fields.values()) field.canvas.remove();
    for (const resource of resources) resource.dispose();
    gl?.dispose();
  };
}
