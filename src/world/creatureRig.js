// World-map creature rigs. Every creature (Husk Scuttler included) is built from its own original painting,
// sliced into overlapping painted parts (see moreRigs.js). The old top-down, code-drawn Scuttler rig is gone.
import { MORE_PART_URLS, TYPED, buildTypedRig, tickTypedRig } from './moreRigs.js';

export const RIG_PART_URLS = { ...MORE_PART_URLS };

export const hasCreatureRig = (type) => TYPED.has(type);
export const RIG_CAP = 8;          // full rig ticks per frame (on-screen + close)
export const RIG_MIN_ZOOM = 0.48;  // below this, fall back to the flat cr-<type> billboard

export function buildCreatureRig(scene, type, seed = 1) {
  return buildTypedRig(scene, type, seed);
}

export function hideCreatureRig(rig) {
  if (!rig || !rig.shown && !rig.g0.visible) return;
  rig.shown = false;
  for (const p of rig.parts) if (p.active) p.setVisible(false);
  if (rig.g0.active) { rig.g0.clear(); rig.g0.setVisible(false); }
  if (rig.gGlow.active) { rig.gGlow.clear(); rig.gGlow.setVisible(false); }
}

export function tickCreatureRig(rig, o) {
  return tickTypedRig(rig, o);
}

export function destroyCreatureRig(rig) {
  if (!rig) return;
  for (const p of rig.parts) if (p?.active) p.destroy();
  if (rig.g0?.active) rig.g0.destroy();
  if (rig.gGlow?.active) rig.gGlow.destroy();
}
