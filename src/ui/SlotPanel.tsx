import type { ReactNode } from 'react';
import {
  BODY_FRAMES, BODY_TYPES, GESTURE_IDS, HAND_SIDES, HEAD_SHAPES, MESH_SLOTS, NONE, NORMAL_STRENGTH_RANGE, OPTIONAL_SLOTS, POSE_IDS,
  PROPORTION_RANGE, ROUGHNESS_RANGE, SKIN_ROUGHNESS, SKIN_SWATCHES, SOCKET_IDS, dominantFrame, effectiveMorphWeights, isAccessorySlot,
  regionRoughness, syncFrameDefaultHair, syncFrameDefaultTop,
  type AccessorySlotId, type CharacterConfig, type GestureId, type HandSide, type MeshSlotId, type MorphMix, type PoseId,
  type Proportions, type SlotId, type SocketId,
} from '../config';
import { GESTURE_LABEL, handheldSide } from '../hands';
import { POSE_PRESETS } from '../pose';
import type { MaterialMode } from '../parts/materials';
import { useDebouncedValue, useFaceCardThumb, useGestureThumb, usePartThumb, usePoseThumb } from '../thumbs';
import { ThumbCard } from './ThumbCard';
import { getPreset, listPresets } from '../parts/registry';
import { editorStore, useEditor, type GizmoMode } from '../store/editorStore';
import { SLOT_LABEL } from './SlotList';
import { expressionOptions, faceFeatureOptions, type FaceFeatureId } from './faceBridge';
import { previewStore, usePreview } from './previewStore';

const store = () => editorStore.getState();
const endDrag = () => store().endCoalesce();
const MAX_COLORS = 4;


const PROPORTION_LABEL: Record<keyof Proportions, string> = {
  height: 'Height', bodyWidth: 'Body width', armLength: 'Arm length', legLength: 'Leg length', headSize: 'Head size',
};

const SOCKET_LABEL: Record<SocketId, string> = {
  'head-top': 'Head top', face: 'Face', back: 'Back', hand_L: 'Left hand', hand_R: 'Right hand',
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="panel-section">
      <h4>{title}</h4>
      {children}
    </section>
  );
}

function Slider(props: {
  label: string; value: number; min: number; max: number; step: number; coalesce: string;
  format?: (v: number) => string; onChange: (v: number) => void;
}) {
  const { label, value, min, max, step, coalesce, format, onChange } = props;
  return (
    <label className="slider">
      <span className="slider-label">{label}</span>
      <input
        type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={endDrag} onKeyUp={endDrag}
        data-coalesce={coalesce}
      />
      <span className="slider-value">{format ? format(value) : value.toFixed(2)}</span>
    </label>
  );
}

function ColorInput({ value, onChange, title }: { value: string; onChange: (v: string) => void; title?: string }) {
  return (
    <input
      type="color" className="color-input" value={value} title={title}
      onChange={(e) => onChange(e.target.value)} onBlur={endDrag}
    />
  );
}

function PartCard({ config, slot, id, label, active, mode }: {
  config: CharacterConfig; slot: MeshSlotId; id: string; label: string; active: boolean; mode: MaterialMode;
}) {
  const t = usePartThumb(config, slot, id, mode);
  return (
    <ThumbCard label={label} active={active} url={t.failed ? null : t.url} pending={t.pending}
      onClick={() => store().update((d) => { d[slot].preset = id; })} />
  );
}

function PresetGrid({ slot }: { slot: MeshSlotId }) {
  const current = useEditor((s) => s.config[slot].preset);
  const live = useEditor((s) => s.config);
  const mode = useEditor((s) => s.previewMode);
  // Re-render thumbnails ~300 ms after the last config change (colour/skin/slider drags).
  const config = useDebouncedValue(live, 300);
  const optional = (OPTIONAL_SLOTS as readonly MeshSlotId[]).includes(slot);
  const presets = listPresets(slot);
  const options = [...(optional ? [{ id: NONE as string, label: 'None' }] : []), ...presets.map((p) => ({ id: p.id, label: p.label }))];
  return (
    <div className="preset-grid thumbs">
      {options.map((o) => (
        <PartCard key={o.id} config={config} slot={slot} id={o.id} label={o.label} active={current === o.id} mode={mode} />
      ))}
      {presets.length === 0 && <p className="hint">No presets available yet.</p>}
      {current !== NONE && !presets.some((p) => p.id === current) && (
        <p className="hint warn">Preset “{current}” is not available.</p>
      )}
    </div>
  );
}

function ColorList({ slot }: { slot: MeshSlotId }) {
  const colors = useEditor((s) => s.config[slot].colors);
  const set = (i: number, c: string) =>
    store().update((d) => { d[slot].colors[i] = c; }, { coalesce: `color:${slot}:${i}` });
  return (
    <div className="color-list">
      {colors.length === 0 && <p className="hint">Uses the skin colour.</p>}
      {colors.map((c, i) => (
        <div key={i} className="color-row">
          <ColorInput value={c} onChange={(v) => set(i, v)} title={i === 0 ? 'Primary' : `Colour ${i + 1}`} />
          <span className="color-label">{i === 0 ? 'Primary' : i === 1 ? 'Secondary' : `Colour ${i + 1}`}</span>
          <button type="button" className="icon-btn" title="Remove colour"
            onClick={() => store().update((d) => { d[slot].colors.splice(i, 1); d[slot].roughness?.splice(i, 1); })}>×</button>
        </div>
      ))}
      {colors.length < MAX_COLORS && (
        <button type="button" className="link-btn"
          onClick={() => store().update((d) => { d[slot].colors.push(colors[colors.length - 1] ?? '#c8a07a'); })}>
          + Add colour
        </button>
      )}
    </div>
  );
}

const deg = (r: number) => Math.round((r * 180) / Math.PI);

function Placement({ slot }: { slot: AccessorySlotId }) {
  const sel = useEditor((s) => s.config[slot]);
  const gizmo = useEditor((s) => s.gizmoMode);
  const upd = (key: string, fn: (a: typeof sel) => void) =>
    store().update((d) => fn(d[slot]), { coalesce: `${slot}:${key}` });
  const axes = ['X', 'Y', 'Z'] as const;
  return (
    <>
      <Section title="Socket">
        <select value={sel.socket} onChange={(e) => store().update((d) => { d[slot].socket = e.target.value as SocketId; })}>
          {SOCKET_IDS.map((s) => <option key={s} value={s}>{SOCKET_LABEL[s]}</option>)}
        </select>
      </Section>
      <Section title="Gizmo">
        <div className="segmented">
          {(['translate', 'rotate', 'scale'] as GizmoMode[]).map((m) => (
            <button key={m} type="button" className={gizmo === m ? 'active' : ''} onClick={() => store().setGizmoMode(gizmo === m ? 'off' : m)}>
              {m === 'translate' ? 'Move' : m === 'rotate' ? 'Rotate' : 'Scale'}
            </button>
          ))}
        </div>
      </Section>
      <Section title="Offset (m)">
        {axes.map((a, i) => (
          <Slider key={a} label={a} min={-0.4} max={0.4} step={0.005} value={sel.offset[i]!} coalesce={`off${i}`}
            onChange={(v) => upd(`off${i}`, (s) => { s.offset[i] = v; })} />
        ))}
      </Section>
      <Section title="Rotation (°)">
        {axes.map((a, i) => (
          <Slider key={a} label={a} min={-180} max={180} step={1} value={deg(sel.rotation[i]!)} coalesce={`rot${i}`}
            format={(v) => `${v}°`}
            onChange={(v) => upd(`rot${i}`, (s) => { s.rotation[i] = (v * Math.PI) / 180; })} />
        ))}
      </Section>
      <Section title="Scale">
        <Slider label="×" min={0.2} max={3} step={0.01} value={sel.scale} coalesce="scale"
          onChange={(v) => upd('scale', (s) => { s.scale = v; })} />
        <button type="button" className="link-btn"
          onClick={() => store().update((d) => { Object.assign(d[slot], { offset: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }); })}>
          Reset placement
        </button>
      </Section>
    </>
  );
}

const colorLabel = (i: number) => (i === 0 ? 'Primary' : i === 1 ? 'Secondary' : `Colour ${i + 1}`);

/**
 * GGX roughness per colour region + normal-map strength (Q66). Stored in the selection (`roughness[i]`,
 * `normalStrength`), applied to the preview materials and exported (roughnessFactor / normalTexture.scale).
 */
function SurfaceControls({ slot }: { slot: MeshSlotId }) {
  const sel = useEditor((s) => s.config[slot]);
  const presetRough = getPreset(slot, sel.preset)?.roughness;
  return (
    <>
      {sel.colors.map((_, i) => (
        <Slider key={i} label={`${colorLabel(i)} roughness`} {...ROUGHNESS_RANGE} value={regionRoughness(slot, sel, i, presetRough)}
          coalesce={`rough${i}`}
          onChange={(v) => store().update((d) => {
            const r = d[slot].roughness ? [...d[slot].roughness!] : [];
            r[i] = v;
            d[slot].roughness = r;
          }, { coalesce: `roughness:${slot}:${i}` })} />
      ))}
      <Slider label="Normal strength" {...NORMAL_STRENGTH_RANGE} value={sel.normalStrength ?? 1} coalesce="normalStrength"
        onChange={(v) => store().update((d) => { d[slot].normalStrength = v; }, { coalesce: `normalStrength:${slot}` })} />
      {(sel.roughness !== undefined || sel.normalStrength !== undefined) && (
        <button type="button" className="link-btn"
          onClick={() => store().update((d) => { delete d[slot].roughness; delete d[slot].normalStrength; })}>
          Reset surface
        </button>
      )}
    </>
  );
}

/** Skin roughness (every skin region) + body normal strength. */
function SkinSurface() {
  const rough = useEditor((s) => s.config.skin.roughness);
  const ns = useEditor((s) => s.config.body.normalStrength);
  return (
    <Section title="Skin surface">
      <Slider label="Roughness" {...ROUGHNESS_RANGE} value={rough ?? SKIN_ROUGHNESS} coalesce="skinRough"
        onChange={(v) => store().update((d) => { d.skin.roughness = v; }, { coalesce: 'skin.roughness' })} />
      <Slider label="Normal strength" {...NORMAL_STRENGTH_RANGE} value={ns ?? 1} coalesce="bodyNormal"
        onChange={(v) => store().update((d) => { d.body.normalStrength = v; }, { coalesce: 'body.normalStrength' })} />
    </Section>
  );
}

function MeshSlotPanel({ slot }: { slot: MeshSlotId }) {
  const preset = useEditor((s) => s.config[slot].preset);
  return (
    <>
      <Section title="Style"><PresetGrid slot={slot} /></Section>
      {preset !== NONE && <Section title="Colours"><ColorList slot={slot} /></Section>}
      {preset !== NONE && <Section title="Surface"><SurfaceControls slot={slot} /></Section>}
      {preset !== NONE && isAccessorySlot(slot) && <Placement slot={slot} />}
    </>
  );
}

function SkinPanel() {
  const skin = useEditor((s) => s.config.skin);
  return (
    <>
    <Section title="Skin colour">
      <div className="skin-chips" role="radiogroup" aria-label="Skin swatches">
        {SKIN_SWATCHES.map((sw) => (
          <button key={sw.id} type="button" role="radio" aria-checked={sw.id === skin.swatch}
            className={`skin-chip${sw.id === skin.swatch ? ' active' : ''}`} title={`${sw.label} ${sw.color}`}
            onClick={() => store().update((d) => { d.skin = { ...d.skin, color: sw.color, swatch: sw.id }; })}>
            <span className="skin-dot" style={{ background: sw.color }} aria-hidden />
            <span>{sw.label}</span>
          </button>
        ))}
      </div>
      <div className="color-row">
        <ColorInput value={skin.color}
          onChange={(c) => store().update((d) => { d.skin = { color: c, ...(d.skin.roughness !== undefined ? { roughness: d.skin.roughness } : {}) }; }, { coalesce: 'skin' })} />
        <span className="color-label">Custom</span>
      </div>
    </Section>
    <SkinSurface />
    </>
  );
}

const titleCase = (s: string) => s.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function Chips<T extends string>({ ids, active, label, onPick }: {
  ids: readonly T[]; active: string; label?: (id: T) => string; onPick: (id: T) => void;
}) {
  return (
    <div className="segmented wrap">
      {ids.map((id) => (
        <button key={id} type="button" className={active === id ? 'active' : ''} onClick={() => onPick(id)}>
          {label ? label(id) : titleCase(id)}
        </button>
      ))}
    </div>
  );
}

/** Morph preset chips + blend sliders (Q47). Moving a slider switches the mix to `custom`. */
function MorphPanel<T extends string>({ title, ids, mix, edit }: {
  title: string; ids: readonly T[]; mix: MorphMix<T>; edit: (fn: (m: MorphMix<T>) => void, coalesce?: string) => void;
}) {
  const eff = effectiveMorphWeights(mix, ids);
  return (
    <>
      <Section title={title}>
        <Chips ids={ids} active={mix.preset} onPick={(id) => edit((m) => { m.preset = id; m.weights = {}; })} />
      </Section>
      <Section title="Blend">
        {ids.slice(1).map((id) => (
          <Slider key={id} label={titleCase(id)} min={0} max={1} step={0.01} value={eff[id] ?? 0} coalesce={`morph.${id}`}
            onChange={(v) => edit((m) => {
              if (m.preset !== 'custom') {
                m.weights = { ...eff };
                m.preset = 'custom';
              }
              m.weights[id] = v;
            }, `morph.${title}.${id}`)} />
        ))}
      </Section>
    </>
  );
}

function BodyPanel() {
  const mix = useEditor((s) => s.config.body.type);
  const frame = useEditor((s) => s.config.body.frame);
  return (
    <>
      <MorphPanel title="Body frame" ids={BODY_FRAMES} mix={frame}
        edit={(fn, coalesce) => store().update((d) => {
          const prev = dominantFrame(d.body.frame);
          fn(d.body.frame);
          syncFrameDefaultHair(d, prev);   // untouched default hair follows the frame (boy / girl ref)
          syncFrameDefaultTop(d, prev);    // ... and so does the untouched default tee (girl: pocket tee)
        }, coalesce ? { coalesce } : undefined)} />
      <MorphPanel title="Body type" ids={BODY_TYPES} mix={mix}
        edit={(fn, coalesce) => store().update((d) => fn(d.body.type), coalesce ? { coalesce } : undefined)} />
      <SkinSurface />
    </>
  );
}

function HeadPanel() {
  const mix = useEditor((s) => s.config.head.shape);
  return <MorphPanel title="Head shape" ids={HEAD_SHAPES} mix={mix}
    edit={(fn, coalesce) => store().update((d) => fn(d.head.shape), coalesce ? { coalesce } : undefined)} />;
}

function GestureCard({ config, side, gesture, active, mode }: {
  config: CharacterConfig; side: HandSide; gesture: GestureId; active: boolean; mode: MaterialMode;
}) {
  const t = useGestureThumb(config, side, gesture, mode);
  return (
    <ThumbCard label={GESTURE_LABEL[gesture]} active={active} url={t.failed ? null : t.url} pending={t.pending}
      className="gesture-card" onClick={() => store().setGesture(side, gesture)} />
  );
}

const SIDE_LABEL: Record<HandSide, string> = { L: 'Left hand', R: 'Right hand' };

function HandsPanel() {
  const live = useEditor((s) => s.config);
  const mode = useEditor((s) => s.previewMode);
  const mirror = useEditor((s) => s.handUi.mirror);
  const override = useEditor((s) => s.handUi.gripOverride);
  const config = useDebouncedValue(live, 300);
  const holding = handheldSide(live);
  // Mirrored: one grid (the right hand's cards) drives both hands.
  const sides: HandSide[] = mirror ? ['R'] : [...HAND_SIDES];
  return (
    <>
      <Section title="Options">
        <label className="check">
          <input type="checkbox" checked={mirror} onChange={(e) => store().setHandMirror(e.target.checked)} />
          <span>Same for both hands</span>
        </label>
        {holding && (
          <p className="hint">
            {SIDE_LABEL[holding]} holds the {getPreset('handheld', live.handheld.preset)?.label ?? live.handheld.preset}: {override[holding]
              ? 'grip overridden by your pick.'
              : <>auto <b>Grip</b> (pick another gesture to override).</>}
          </p>
        )}
      </Section>
      {sides.map((side) => (
        <Section key={side} title={mirror ? 'Both hands' : SIDE_LABEL[side] + (holding === side && !override[side] ? ' · auto grip' : '')}>
          <div className="preset-grid thumbs">
            {GESTURE_IDS.map((g) => (
              <GestureCard key={g} config={config} side={side} gesture={g} active={live.hands[side].gesture === g} mode={mode} />
            ))}
          </div>
        </Section>
      ))}
      <p className="hint">Gestures layer over any animation; exported as <code>hand_L_*</code> / <code>hand_R_*</code> clips
        and <code>hand-pose-helper.js</code>.</p>
    </>
  );
}

function PoseCard({ config, id, active, mode }: { config: CharacterConfig; id: PoseId; active: boolean; mode: MaterialMode }) {
  const t = usePoseThumb(config, id, mode);
  return (
    <ThumbCard label={POSE_PRESETS[id].label} active={active} url={t.failed ? null : t.url} pending={t.pending}
      onClick={() => {
        store().update((d) => { d.pose.preset = id; });
        store().setAnim({ mode: 'pose' });
      }} />
  );
}

function PosePanel() {
  const live = useEditor((s) => s.config);
  const pose = live.pose.preset;
  const animMode = useEditor((s) => s.anim.mode);
  const mode = useEditor((s) => s.previewMode);
  const config = useDebouncedValue(live, 300);
  return (
    <>
    <Section title="Pose">
      <div className="preset-grid thumbs">
        {POSE_IDS.map((id) => <PoseCard key={id} config={config} id={id} active={pose === id && animMode === 'pose'} mode={mode} />)}
      </div>
      <p className="hint">
        {animMode === 'pose'
          ? 'Showing the pose. Pick an animation (or "Animate" below) to play it instead.'
          : `Animation is playing — pick a pose to show "${POSE_PRESETS[pose].label}".`}
        {' '}Exported as a one-frame <code>pose_{pose}</code> clip.
      </p>
    </Section>
    <CustomPoseSection />
    </>
  );
}

/** Custom pose (Q68b): drag hands / feet in the viewport (two-bone IK), saved in the config, exported as pose_custom. */
function CustomPoseSection() {
  const editing = usePreview((s) => s.poseEdit);
  const ik = useEditor((s) => s.config.pose.ik);
  const animMode = useEditor((s) => s.anim.mode);
  const n = ik ? Object.keys(ik).length : 0;
  return (
    <Section title="Custom pose">
      <label className="check">
        <input type="checkbox" checked={editing} onChange={(e) => {
          previewStore.getState().setPoseEdit(e.target.checked);
          if (e.target.checked && animMode !== 'pose') store().setAnim({ mode: 'pose' });
        }} />
        <span>Drag hands &amp; feet (IK handles)</span>
      </label>
      {editing && <p className="hint">Click a dot on a wrist or ankle, then drag the arrows. Feet stay planted unless you move them.</p>}
      {n > 0 && (
        <>
          <p className="hint">{n} adjusted {n === 1 ? 'limb' : 'limbs'} · exported as an extra <code>pose_custom</code> clip.</p>
          <button type="button" className="link-btn" onClick={() => store().update((d) => { delete d.pose.ik; })}>Reset custom pose</button>
        </>
      )}
    </Section>
  );
}

function ProportionsPanel() {
  const p = useEditor((s) => s.config.proportions);
  return (
    <Section title="Proportions">
      {(Object.keys(PROPORTION_RANGE) as (keyof Proportions)[]).map((k) => (
        <Slider key={k} label={PROPORTION_LABEL[k]} {...PROPORTION_RANGE[k]} value={p[k]} coalesce={k}
          onChange={(v) => store().update((d) => { d.proportions[k] = v; }, { coalesce: `proportions.${k}` })} />
      ))}
      <button type="button" className="link-btn"
        onClick={() => store().update((d) => { for (const k of Object.keys(d.proportions) as (keyof Proportions)[]) d.proportions[k] = 1; })}>
        Reset proportions
      </button>
    </Section>
  );
}

const FEATURES: { id: FaceFeatureId; label: string }[] = [
  { id: 'eyes', label: 'Eyes' }, { id: 'brows', label: 'Brows' }, { id: 'mouth', label: 'Mouth' }, { id: 'cheeks', label: 'Cheeks' },
];

function FaceFeatureCard({ feature, id, label }: { feature: FaceFeatureId; id: string; label: string }) {
  const face = useEditor((s) => s.config.face);
  const skin = useEditor((s) => s.config.skin.color);
  const cand = face[feature].preset === id ? face : { ...face, [feature]: { ...face[feature], preset: id } };
  const config = useDebouncedValue(useEditor((s) => s.config), 300);
  const mode = useEditor((s) => s.previewMode);
  // 3D head render when the body has the 3D face (Q67), else the 2D atlas drawing
  const url = useFaceCardThumb({ ...config, skin: { ...config.skin, color: skin } }, { ...cand, expression: 'neutral' }, mode);
  return (
    <ThumbCard label={label} active={face[feature].preset === id} url={url} className="face-card"
      onClick={() => store().update((d) => { d.face[feature].preset = id; })} />
  );
}

function ExpressionCard({ id, label }: { id: string; label: string }) {
  const face = useEditor((s) => s.config.face);
  const skin = useEditor((s) => s.config.skin.color);
  const config = useDebouncedValue(useEditor((s) => s.config), 300);
  const mode = useEditor((s) => s.previewMode);
  const url = useFaceCardThumb({ ...config, skin: { ...config.skin, color: skin } }, { ...face, expression: id }, mode);
  return (
    <ThumbCard label={label} active={face.expression === id} url={url} className="face-card"
      onClick={() => store().update((d) => { d.face.expression = id; })} />
  );
}

function FacePanel() {
  const face = useEditor((s) => s.config.face);
  return (
    <>
      {FEATURES.map(({ id, label }) => (
        <Section key={id} title={label}>
          <div className="preset-grid thumbs">
            {faceFeatureOptions(id, face[id].preset).map((o) => (
              <FaceFeatureCard key={o.id} feature={id} id={o.id} label={o.label} />
            ))}
          </div>
          <div className="color-row">
            <ColorInput value={face[id].color}
              onChange={(c) => store().update((d) => { d.face[id].color = c; }, { coalesce: `face.${id}.color` })} />
            <span className="color-label">Colour</span>
          </div>
        </Section>
      ))}
      <Section title="Preview expression">
        <div className="preset-grid thumbs">
          {expressionOptions(face.expression).map((o) => <ExpressionCard key={o.id} id={o.id} label={o.label} />)}
        </div>
        <p className="hint">Expressions are switched at runtime with face-helper.js.</p>
      </Section>
    </>
  );
}

function body(slot: SlotId) {
  if (slot === 'skin') return <SkinPanel />;
  if (slot === 'proportions') return <ProportionsPanel />;
  if (slot === 'face') return <FacePanel />;
  if (slot === 'body') return <BodyPanel />;
  if (slot === 'head') return <HeadPanel />;
  if (slot === 'hands') return <HandsPanel />;
  if (slot === 'pose') return <PosePanel />;
  if ((MESH_SLOTS as readonly SlotId[]).includes(slot)) return <MeshSlotPanel slot={slot as MeshSlotId} />;
  return null;
}

export function SlotPanel() {
  const slot = useEditor((s) => s.activeSlot);
  return (
    <aside className="slot-panel">
      <h2>{SLOT_LABEL[slot]}</h2>
      {body(slot)}
    </aside>
  );
}
