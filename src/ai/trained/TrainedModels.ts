import type { Objective } from '../../types/types';
import { readModel, type TrainedModel } from './Model';

// The trained commanders the site ships (public/models/<objective>.model, written by
// ml/export.py), read once per page and kept: a match starts with the model at hand, so the
// commander is attached like any other layer.

// The objectives a commander was trained for (elimination: none yet)
export const TRAINED_OBJECTIVES: readonly Objective[] = ['control', 'base'];

export type TrainedState =
  | { state: 'none' } // no commander for this objective
  | { state: 'loading' }
  | { state: 'ready'; model: TrainedModel }
  | { state: 'failed'; reason: string };

const models = new Map<Objective, TrainedState>();
const listeners = new Set<() => void>();

export function onTrainedChange(fn: () => void): void {
  listeners.add(fn);
}

export function trainedState(objective: Objective): TrainedState {
  if (!TRAINED_OBJECTIVES.includes(objective)) return { state: 'none' };
  return models.get(objective) ?? { state: 'loading' };
}

// The model of an objective when it has been read, or null
export function trainedModel(objective: Objective): TrainedModel | null {
  const s = models.get(objective);
  return s?.state === 'ready' ? s.model : null;
}

// Starts reading an objective's model (once; again after a failure)
export function loadTrained(objective: Objective): void {
  if (!TRAINED_OBJECTIVES.includes(objective)) return;
  const now = models.get(objective);
  if (now && now.state !== 'failed') return;
  models.set(objective, { state: 'loading' });
  const set = (s: TrainedState) => {
    models.set(objective, s);
    for (const fn of listeners) fn();
  };
  fetch(`${import.meta.env.BASE_URL}models/${objective}.model`)
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      set({ state: 'ready', model: readModel(await res.arrayBuffer()) });
    })
    .catch((err: unknown) =>
      set({ state: 'failed', reason: err instanceof Error ? err.message : String(err) })
    );
}
