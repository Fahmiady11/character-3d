import { ANIM_PRESETS } from '../anim';
import type { CharacterConfig } from '../config';
import type { MaterialMode } from '../parts/materials';
import { POSE_PRESETS } from '../pose';
import { editorStore, useEditor } from '../store/editorStore';
import { useAnimThumb, useDebouncedValue } from '../thumbs';
import { previewStore } from './previewStore';
import { ThumbCard } from './ThumbCard';

const setHover = (clip: string | null) => previewStore.getState().setHoverClip(clip);

function AnimCard({ id, label, active, config, mode }: {
  id: string; label: string; active: boolean; config: CharacterConfig; mode: MaterialMode;
}) {
  const t = useAnimThumb(config, id, mode);
  return (
    <ThumbCard label={label} active={active} url={t.failed ? null : t.url} pending={t.pending} className="anim-card"
      role="radio" ariaChecked={active}
      // Hover previews the clip in the main viewport; leaving reverts unless it was clicked.
      onMouseEnter={() => setHover(id)}
      onMouseLeave={() => { if (previewStore.getState().hoverClip === id) setHover(null); }}
      onClick={() => { setHover(null); editorStore.getState().setAnim({ clip: id, playing: true, mode: 'animate' }); }} />
  );
}

export function AnimationBar() {
  const anim = useEditor((s) => s.anim);
  const live = useEditor((s) => s.config);
  const mode = useEditor((s) => s.previewMode);
  // Lowest-priority thumbnails: wait a bit longer than part cards before re-rendering.
  const config = useDebouncedValue(live, 600);
  const pose = useEditor((s) => s.config.pose.preset);
  const setAnim = editorStore.getState().setAnim;
  const playing = anim.playing && anim.mode === 'animate';
  return (
    <footer className="anim-bar">
      <div className="segmented mode-toggle" role="radiogroup" aria-label="Preview mode">
        <button type="button" role="radio" aria-checked={anim.mode === 'pose'} className={anim.mode === 'pose' ? 'active' : ''}
          title={`Show the static pose (${POSE_PRESETS[pose].label})`} onClick={() => setAnim({ mode: 'pose' })}>Pose</button>
        <button type="button" role="radio" aria-checked={anim.mode === 'animate'} className={anim.mode === 'animate' ? 'active' : ''}
          title="Play the selected animation" onClick={() => setAnim({ mode: 'animate', playing: true })}>Animate</button>
      </div>
      <button type="button" className="play-btn" title={playing ? 'Pause' : 'Play'}
        onClick={() => setAnim(playing ? { playing: false } : { playing: true, mode: 'animate' })}>
        {playing ? '❚❚' : '▶'}
      </button>
      <div className="clip-list" role="radiogroup" aria-label="Animation">
        {ANIM_PRESETS.map((a) => (
          <AnimCard key={a.id} id={a.id} label={a.label} active={anim.mode === 'animate' && anim.clip === a.id} config={config} mode={mode} />
        ))}
      </div>
      <label className="speed">
        <span>Speed</span>
        <input type="range" min={0.1} max={2} step={0.05} value={anim.speed}
          onChange={(e) => setAnim({ speed: Number(e.target.value) })} />
        <span className="slider-value">{anim.speed.toFixed(2)}×</span>
      </label>
    </footer>
  );
}
