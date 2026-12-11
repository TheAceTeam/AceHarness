import { useEffect, useRef, useState } from 'react';
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUp, Play, RotateCcw } from 'lucide-react';
import { createDeerSprite, deerSpriteSize } from './hero-deer.js';
import { useCopy } from '../locale.js';
import css from './deer-runner.css';

const width = 640;
const height = 220;
const lane = 174;
const firstObstacle = 545;
const bestKey = 'aceflow:deer-runner-best';
const trackColors = {
  light: { ground: '#e6e2d7', line: '#777161', obstacle: '#a58d6d', outline: '#675742' },
  dark: { ground: '#292346', line: '#8272bc', obstacle: '#544580', outline: '#a28ad8' },
};

type Phase = 'ready' | 'running' | 'finished';
type Obstacle = { x: number; width: number; height: number };
type Run = { elapsed: number; lift: number; velocity: number; obstacles: Obstacle[] };

function newRun(): Run {
  return { elapsed: 0, lift: 0, velocity: 0, obstacles: [{ x: firstObstacle, width: 25, height: 32 }] };
}

function advance(run: Run, delta: number) {
  run.elapsed += delta;
  const speed = Math.min(460, 235 + run.elapsed * 5);
  if (run.lift > 0 || run.velocity > 0) {
    run.lift = Math.max(0, run.lift + run.velocity * delta);
    run.velocity = run.lift > 0 ? run.velocity - 1180 * delta : 0;
  }
  for (const obstacle of run.obstacles) obstacle.x -= speed * delta;
  const first = run.obstacles[0];
  if (first && first.x + first.width < 0) run.obstacles.shift();
  const last = run.obstacles.at(-1);
  if (!last || last.x < width - speed * 1.12) {
    run.obstacles.push({
      x: width + 30 + Math.random() * speed * .45,
      width: 20 + Math.random() * 14,
      height: 22 + Math.random() * 20,
    });
  }
  return run.obstacles.some((obstacle) =>
    obstacle.x < 126 && obstacle.x + obstacle.width > 91 && run.lift + 7 < obstacle.height);
}

function drawTrack(context: CanvasRenderingContext2D, run: Run, sprite: HTMLCanvasElement, colors: typeof trackColors.dark) {
  context.clearRect(0, 0, width, height);
  context.fillStyle = colors.ground;
  context.fillRect(0, lane + 1, width, height - lane);
  context.fillStyle = colors.line;
  context.fillRect(0, lane, width, 1);
  const offset = (run.elapsed * 105) % 32;
  for (let x = -offset; x < width; x += 32) context.fillRect(x, lane + 17, 11, 1);
  for (const obstacle of run.obstacles) {
    const top = lane - obstacle.height;
    context.fillStyle = colors.obstacle;
    context.beginPath();
    context.moveTo(obstacle.x, lane);
    context.lineTo(obstacle.x + 3, top + 12);
    context.lineTo(obstacle.x + obstacle.width * .53, top);
    context.lineTo(obstacle.x + obstacle.width - 4, top + 10);
    context.lineTo(obstacle.x + obstacle.width, lane);
    context.closePath();
    context.fill();
    context.strokeStyle = colors.outline;
    context.lineWidth = 1;
    context.stroke();
  }
  context.drawImage(sprite, 35, lane - 84 - run.lift, 155, 86);
}

function readBest() {
  try { return Math.max(0, Number(localStorage.getItem(bestKey)) || 0); }
  catch { return 0; }
}

export function DeerRunner({ close }: { close(): void }) {
  const { t, locale } = useCopy();
  const canvas = useRef<HTMLCanvasElement>(null);
  const game = useRef<HTMLDivElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const run = useRef(newRun());
  const [phase, setPhase] = useState<Phase>('ready');
  const [score, setScore] = useState(0);
  const [best, setBest] = useState(readBest);
  const scoreFormat = new Intl.NumberFormat(locale);

  function start() {
    run.current = newRun();
    setScore(0);
    setPhase('running');
    game.current?.focus();
  }

  function jump() {
    const active = run.current;
    if (phase === 'running' && active.lift === 0 && active.velocity === 0) active.velocity = 408;
  }

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    const sprite = document.createElement('canvas');
    sprite.width = deerSpriteSize.width;
    sprite.height = deerSpriteSize.height;
    const spriteContext = sprite.getContext('2d');
    if (!context || !spriteContext) return;
    const drawDeer = createDeerSprite(spriteContext);
    if (!drawDeer) return;

    const active = run.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const render = () => {
      const scheme = document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light';
      const stride = phase === 'running' && !reduced.matches ? active.elapsed * 2.4 : .17;
      drawDeer(stride, 0, stride, scheme);
      drawTrack(context, active, sprite, trackColors[scheme]);
    };
    render();
    const observer = new MutationObserver(render);
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
    if (phase !== 'running') return () => observer.disconnect();

    let frame = 0;
    let last: number | undefined;
    let shown = 0;
    function tick(now: number) {
      const delta = document.hidden || last === undefined ? 0 : Math.min((now - last) / 1000, .034);
      last = now;
      const hit = advance(active, delta);
      const points = Math.floor(active.elapsed * 10);
      if (shown !== points) {
        shown = points;
        setScore(points);
      }
      render();
      if (hit) {
        setBest(Math.max(points, best));
        try { localStorage.setItem(bestKey, String(Math.max(points, best))); } catch { /* Keep the in-memory score. */ }
        setPhase('finished');
        return;
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [phase, best]);

  useEffect(() => {
    if (phase !== 'running') startButton.current?.focus({ preventScroll: true });
  }, [phase]);

  return <Modal open title={t('deer.title')} closeLabel={t('deer.close')} onClose={close}
    className="af-deer-game-dialog" contentClassName="af-deer-game-content">
    <style>{css}</style>
    <div ref={game} className="af-deer-game" tabIndex={-1} onKeyDown={(event) => {
      if (phase === 'running' && (event.key === ' ' || event.key === 'ArrowUp')) {
        event.preventDefault();
        if (!event.repeat) jump();
      }
    }}>
      <div className="af-deer-game-scores">
        <span>{t('deer.score', { score: scoreFormat.format(score) })}</span>
        <span>{t('deer.best', { score: scoreFormat.format(best) })}</span>
      </div>
      <div className="af-deer-game-track" onPointerDown={() => { if (phase === 'running') { game.current?.focus(); jump(); } }}>
        <canvas ref={canvas} width={width} height={height} aria-hidden="true" />
        {phase !== 'running' && <div className="af-deer-game-overlay">
          {phase === 'finished' && <strong role="status">{t('deer.finished')}</strong>}
          <Button ref={startButton} type="button" variant="primary" icon={phase === 'ready' ? <Play size={15} /> : <RotateCcw size={15} />}
            onClick={start}>{phase === 'ready' ? t('deer.start') : t('deer.replay')}</Button>
        </div>}
      </div>
      <div className="af-deer-game-controls">
        <p>{t('deer.controls')}</p>
        {phase === 'running' && <Button type="button" variant="outline" size="sm" icon={<ArrowUp size={14} />} onClick={jump}>
          {t('deer.jump')}
        </Button>}
      </div>
    </div>
  </Modal>;
}
