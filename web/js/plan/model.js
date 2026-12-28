// Datenmodell eines Plans (= Inhalt der .plan-Dateien) und der Goalie-Check.
//
// plan = {
//   id, schema, name, date: 'JJJJ-MM-TT' | '', teamId | null, tags: [Tag-IDs],
//   startTime: 'HH:MM' | '', iceTime: Minuten | null, notes,
//   isTemplate: bool, items: [{ id, drillId, minutes, note, targets?, box? }], createdAt, updatedAt
// }

import { LINE_STYLES, countShots, isGoalieSurface, uid } from '../drill/model.js';

export const PLAN_SCHEMA = 1;

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function newPlan(fields = {}) {
  const now = new Date().toISOString();
  return {
    id: uid(),
    schema: PLAN_SCHEMA,
    name: 'Neuer Plan',
    date: todayIso(),
    teamId: null,
    tags: [],
    startTime: '',
    iceTime: 60,
    notes: '',
    isTemplate: false,
    items: [],
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

export const newItem = (drill) => ({ id: uid(), drillId: drill.id, minutes: drill.duration || 10, note: '' });

const copyItems = (items) => items.map((it) => ({ ...it, id: uid() }));

/** Vorlage aus einem Plan (ohne Datum und Team). */
export function templateFromPlan(plan) {
  return newPlan({
    name: plan.name, date: '', teamId: null, tags: [...(plan.tags ?? [])], startTime: plan.startTime, iceTime: plan.iceTime,
    notes: plan.notes, isTemplate: true, items: copyItems(plan.items),
  });
}

/** Neuer Plan aus einer Vorlage (Datum heute). */
export function planFromTemplate(template) {
  return newPlan({
    name: template.name, tags: [...(template.tags ?? [])], startTime: template.startTime, iceTime: template.iceTime,
    notes: template.notes, items: copyItems(template.items),
  });
}

export function duplicatePlan(plan) {
  return newPlan({ ...structuredClone(plan), id: uid(), name: `${plan.name} (Kopie)`, items: copyItems(plan.items),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
}

export const totalMinutes = (plan) => plan.items.reduce((sum, it) => sum + (Number(it.minutes) || 0), 0);

/** Uhrzeit 'HH:MM' plus Minuten. */
export function addMinutes(time, minutes) {
  if (!/^\d{1,2}:\d{2}$/.test(time ?? '')) return '';
  const [h, m] = time.split(':').map(Number);
  const t = (h * 60 + m + minutes) % (24 * 60);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

// ── Goalie-Check ────────────────────────────────────────────────────────

const GOALIE_LINE_IDS = new Set(LINE_STYLES.filter((l) => l.group === 'goalie').map((l) => l.id));

/** Hat der Drill echte Goalie-Arbeit (Fokus, Goalie-Fläche, Positionen, Goalie-Bewegungen)? */
export function hasGoalieWork(drill) {
  if ((drill.goalie?.focus?.length ?? 0) > 0) return true;
  return drill.steps.some((s) => isGoalieSurface(s.surface)
    || s.objects.some((o) => o.type === 'goalie' || (o.type === 'line' && GOALIE_LINE_IDS.has(o.style))));
}

/** Schüsse pro Durchgang: Eingabe im Drill, sonst gezählt aus Shot-Linien und Schützen. */
export const shotsPerRep = (drill) => drill.goalie?.shots ?? countShots(drill);

/**
 * Goalie-Belastung eines Plan-Eintrags.
 * Durchgänge = Minuten ÷ (Belastung + Pause), sonst geschätzt: 1 Durchgang pro Minute.
 */
export function itemGoalieLoad(item, drill) {
  const perRep = shotsPerRep(drill);
  const work = Number(drill.goalie?.work) || 0;
  const rest = Number(drill.goalie?.rest) || 0;
  const minutes = Number(item.minutes) || 0;
  const exact = work + rest > 0;
  const reps = exact ? Math.max(1, Math.floor((minutes * 60) / (work + rest))) : minutes;
  return {
    goalieWork: hasGoalieWork(drill),
    perRep,
    reps,
    shots: perRep * reps,
    estimated: !exact && perRep > 0,
    focus: drill.goalie?.focus ?? [],
  };
}

/**
 * Bewertung des ganzen Trainings aus Goalie-Sicht.
 * level: 'none' (kein Goalie-Drill) | 'ok' | 'warn'
 */
export function goalieCheck(plan, drillsById) {
  const rows = plan.items
    .map((item) => ({ item, drill: drillsById.get(item.drillId) }))
    .filter((r) => r.drill)
    .map((r) => ({ ...r, load: itemGoalieLoad(r.item, r.drill) }))
    .filter((r) => r.load.goalieWork || r.load.perRep > 0);

  const total = totalMinutes(plan);
  const shots = rows.reduce((s, r) => s + r.load.shots, 0);
  const workRows = rows.filter((r) => r.load.goalieWork);
  const shotRows = rows.filter((r) => r.load.perRep > 0);
  const goalieMinutes = rows.reduce((s, r) => s + (Number(r.item.minutes) || 0), 0);
  const workMinutes = workRows.reduce((s, r) => s + (Number(r.item.minutes) || 0), 0);
  const focus = [...new Set(workRows.flatMap((r) => r.load.focus))];
  const estimated = rows.some((r) => r.load.estimated);

  const warnings = [];
  if (!rows.length) {
    return { level: 'none', rows, shots, goalieMinutes, workMinutes, focus, estimated, warnings,
      summary: 'Kein Drill mit Goalie-Arbeit oder Schüssen.' };
  }
  if (shotRows.length && !workRows.length) {
    warnings.push('Nur Zielscheibe: Der Goalie fängt nur Schüsse. Plan mindestens einen Drill mit Goalie-Fokus ein (z. B. Skating, Positioning, Rebound Control).');
  } else if (shotRows.length >= 3 && workMinutes < goalieMinutes * 0.25) {
    warnings.push('Fast nur Zielscheibe: Kaum Zeit mit Goalie-Fokus im Verhältnis zu den Schuss-Drills.');
  }
  if (total >= 30 && goalieMinutes < total * 0.25) {
    warnings.push(`Wenig Arbeit für den Goalie: nur ${goalieMinutes} von ${total} Minuten mit Goalie-Beteiligung.`);
  }
  if (shots > 250) {
    warnings.push(`Sehr viele Schüsse (${estimated ? 'ca. ' : ''}${shots}). Auf Pausen und Qualität achten.`);
  }
  const summary = `${estimated ? 'ca. ' : ''}${shots} Schüsse · ${goalieMinutes} Min. mit Goalie · ${workMinutes} Min. Goalie-Fokus`;
  return { level: warnings.length ? 'warn' : 'ok', rows, shots, goalieMinutes, workMinutes, focus, estimated, warnings, summary };
}
