import { NONE, type SlotId } from '../config';
import { useEditor, editorStore } from '../store/editorStore';

export const SLOT_LABEL: Record<SlotId, string> = {
  body: 'Body type', head: 'Head shape', face: 'Face', skin: 'Skin', proportions: 'Proportions', hands: 'Hands',
  pose: 'Pose', hair: 'Hair', hat: 'Hat', glasses: 'Glasses', top: 'Top', outer: 'Outer', bottom: 'Bottom',
  shoes: 'Shoes', back: 'Back', handheld: 'Handheld',
};

const SLOT_ICON: Record<SlotId, string> = {
  body: '🧍', head: '🙂', face: '👀', skin: '🎨', proportions: '📏', hands: '✋', pose: '🕺',
  hair: '💇', hat: '🧢', glasses: '👓', top: '👕', outer: '🧥', bottom: '👖',
  shoes: '👟', back: '🎒', handheld: '🗡️',
};

const GROUPS: { title: string; slots: SlotId[] }[] = [
  { title: 'Body', slots: ['body', 'head', 'face', 'skin', 'proportions', 'hands', 'pose'] },
  { title: 'Clothing', slots: ['top', 'outer', 'bottom', 'shoes'] },
  { title: 'Accessories', slots: ['hair', 'hat', 'glasses', 'back', 'handheld'] },
];

export function SlotList() {
  const active = useEditor((s) => s.activeSlot);
  const config = useEditor((s) => s.config);
  return (
    <nav className="slot-list" aria-label="Slots">
      {GROUPS.map((g) => (
        <section key={g.title}>
          <h3>{g.title}</h3>
          {g.slots.map((slot) => {
            const sel = (config as unknown as Record<string, { preset?: string }>)[slot];
            const empty = sel?.preset === NONE;
            return (
              <button
                key={slot}
                type="button"
                className={`slot-item${active === slot ? ' active' : ''}${empty ? ' empty' : ''}`}
                onClick={() => editorStore.getState().setActiveSlot(slot)}
                title={empty ? `${SLOT_LABEL[slot]} (empty)` : SLOT_LABEL[slot]}
              >
                <span className="slot-icon" aria-hidden>{SLOT_ICON[slot]}</span>
                <span>{SLOT_LABEL[slot]}</span>
                {!empty && sel?.preset && <span className="slot-dot" aria-hidden />}
              </button>
            );
          })}
        </section>
      ))}
    </nav>
  );
}
