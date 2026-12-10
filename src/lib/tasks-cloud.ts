import { supabase } from "@/integrations/supabase/client";
import { USE_LOCAL_MYSQL, localApi } from "./local-db";
import { normalizeDays } from "./calendar";
import {
  COLUMNS,
  normalizeDayOrder,
  normalizeRedefinitions,
  normalizeSteps,
  type BoardState,
  type ColumnId,
  type MoveEvent,
  type TagTone,
  type Task,
} from "./kanban-data";

const emptyBoard = (): BoardState => ({ todo: [], doing: [], done: [] });

type TaskRow = {
  id: string;
  title: string | null;
  column_id: string;
  position: number;
  type: string | null;
  history: unknown;
  created_at: string | null;
  goal_target?: number | null;
  goal_current?: number | null;
  planned_days?: unknown;
  redefinitions?: unknown;
  day_order?: unknown;
  steps?: unknown;
  description?: string | null;
};

async function fetchTaskRows(): Promise<TaskRow[]> {
  if (USE_LOCAL_MYSQL) return localApi<TaskRow[]>("GET", "/tasks");
  const { data, error } = await supabase
    .from("tasks")
    .select("*")
    .order("position", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function loadBoard(): Promise<BoardState> {
  const board = emptyBoard();
  for (const row of await fetchTaskRows()) {
    const col = row.column_id as ColumnId;
    if (!board[col]) continue;
    const task: Task = {
      id: row.id,
      title: row.title ?? "",
      createdAt: row.created_at ? new Date(row.created_at).getTime() : undefined,
      type: (row.type as TagTone | null) ?? undefined,
      history: Array.isArray(row.history) ? (row.history as unknown as MoveEvent[]) : [],
      ...(row.goal_target
        ? { goal: { target: row.goal_target, current: row.goal_current ?? 0 } }
        : {}),
    };
    const days = normalizeDays(row.planned_days);
    if (days.length) task.days = days;
    const redefinitions = normalizeRedefinitions(row.redefinitions);
    if (redefinitions.length) task.redefinitions = redefinitions;
    const dayOrder = normalizeDayOrder(row.day_order);
    if (Object.keys(dayOrder).length) task.dayOrder = dayOrder;
    const steps = normalizeSteps(row.steps);
    if (steps.length) task.steps = steps;
    if (typeof row.description === "string" && row.description.trim())
      task.description = row.description;
    board[col].push(task);
  }
  restoreUnsynced(board);
  return board;
}

export async function countTasks(): Promise<number> {
  if (USE_LOCAL_MYSQL) return (await fetchTaskRows()).length;
  const { count, error } = await supabase
    .from("tasks")
    .select("id", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}

// Columnas que llegaron con migraciones posteriores (metas, días del
// calendario, redefiniciones, pasos, descripción): solo viajan si alguna tarea las usa, y si la
// nube aún no tiene la migración se guarda sin ellas en vez de fallar.
const LATE_COLUMNS = [
  ["goal_target", "goal_current"],
  ["planned_days"],
  ["redefinitions"],
  ["day_order"],
  ["steps"],
  ["description"],
] as const;

type LateField = "goal" | "days" | "redefinitions" | "dayOrder" | "steps" | "description";
// Qué campo de la tarea guarda cada grupo de columnas y cómo se llama para el aviso.
const LATE_FIELDS: Record<string, { field: LateField; label: string }> = {
  goal_target: { field: "goal", label: "metas" },
  planned_days: { field: "days", label: "días del calendario" },
  redefinitions: { field: "redefinitions", label: "redefiniciones" },
  day_order: { field: "dayOrder", label: "orden del día" },
  steps: { field: "steps", label: "pasos" },
  description: { field: "description", label: "descripciones" },
};

// Respaldo en este navegador de lo que la nube no pudo guardar (le falta la
// migración). Se vuelve a poner al cargar y se borra cuando la nube ya lo acepta,
// así nunca se pierde en silencio.
const UNSYNCED_KEY = "kanban:unsynced-fields:v1";
type UnsyncedEntry = { c?: number; t: string; f: Partial<Pick<Task, LateField>> };

function readUnsynced(): UnsyncedEntry[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(UNSYNCED_KEY) : null;
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as UnsyncedEntry[]) : [];
  } catch {
    return [];
  }
}

function writeUnsynced(tasks: Task[], fields: LateField[]) {
  try {
    if (!fields.length) return localStorage.removeItem(UNSYNCED_KEY);
    // Lo que ya estaba respaldado y no está en el tablero actual (otra pestaña
    // que cargó antes, por ejemplo) se conserva.
    const entries: UnsyncedEntry[] = [];
    for (const task of tasks) {
      const f: UnsyncedEntry["f"] = {};
      for (const name of fields) {
        const value = task[name];
        if (value !== undefined) (f as Record<string, unknown>)[name] = value;
      }
      if (Object.keys(f).length)
        entries.push({ ...(task.createdAt ? { c: task.createdAt } : {}), t: task.title, f });
    }
    localStorage.setItem(UNSYNCED_KEY, JSON.stringify(entries));
  } catch {
    // Sin almacenamiento local no hay respaldo; el aviso sigue mostrándose.
  }
}

function restoreUnsynced(board: BoardState) {
  const entries = readUnsynced();
  if (!entries.length) return;
  const tasks = COLUMNS.flatMap((col) => board[col.id]);
  const byCreated = new Map(tasks.filter((t) => t.createdAt).map((t) => [t.createdAt!, t]));
  const byTitle = new Map(tasks.map((t) => [t.title, t]));
  for (const entry of entries) {
    const task = (entry.c !== undefined && byCreated.get(entry.c)) || byTitle.get(entry.t);
    if (!task) continue;
    for (const [name, value] of Object.entries(entry.f) as [LateField, unknown][]) {
      const current = task[name];
      const empty =
        current === undefined ||
        (Array.isArray(current) && current.length === 0) ||
        (typeof current === "object" && !Array.isArray(current) && !Object.keys(current).length);
      if (empty && value !== undefined) (task as Record<string, unknown>)[name] = value;
    }
  }
}

/** Lo que la nube no guardó en el último guardado (le falta la migración). */
export type SaveResult = { unsynced: string[] };

/** Reemplaza el tablero completo del usuario en la nube. */
export async function saveBoard(userId: string, board: BoardState): Promise<SaveResult> {
  const tasks = COLUMNS.flatMap((col) => board[col.id]);
  const hasGoals = tasks.some((t) => t.goal);
  const hasDays = tasks.some((t) => t.days?.length);
  const hasRedefinitions = tasks.some((t) => t.redefinitions?.length);
  const hasDayOrder = tasks.some((t) => t.dayOrder && Object.keys(t.dayOrder).length);
  const hasSteps = tasks.some((t) => t.steps?.length);
  const hasDescriptions = tasks.some((t) => t.description);
  let rows = COLUMNS.flatMap((col) =>
    board[col.id].map((task, index) => ({
      user_id: userId,
      title: task.title,
      column_id: col.id,
      position: index,
      type: task.type ?? null,
      history: (task.history ?? []) as unknown as never,
      ...(task.createdAt ? { created_at: new Date(task.createdAt).toISOString() } : {}),
      ...(hasGoals
        ? { goal_target: task.goal?.target ?? null, goal_current: task.goal?.current ?? 0 }
        : {}),
      ...(hasDays ? { planned_days: task.days ?? [] } : {}),
      ...(hasRedefinitions
        ? { redefinitions: (task.redefinitions ?? []) as unknown as never }
        : {}),
      ...(hasDayOrder ? { day_order: (task.dayOrder ?? {}) as unknown as never } : {}),
      ...(hasSteps ? { steps: (task.steps ?? []) as unknown as never } : {}),
      ...(hasDescriptions ? { description: task.description ?? "" } : {}),
    })),
  );

  const finish = (dropped: string[]): SaveResult => {
    const fields = dropped.map((c) => LATE_FIELDS[c]).filter((x) => x !== undefined);
    writeUnsynced(
      tasks,
      fields.map((x) => x.field),
    );
    return { unsynced: fields.map((x) => x.label) };
  };
  const sent = new Set(Object.keys(rows[0] ?? {}));

  if (USE_LOCAL_MYSQL) {
    // La API dice qué columnas guarda. Una API vieja (arrancada antes de una
    // actualización) no lo dice y descartaría lo nuevo sin avisar.
    const res = await localApi<{ columns?: string[] }>("PUT", "/tasks", { user_id: userId, rows });
    const stored = new Set(res?.columns ?? []);
    return finish(
      LATE_COLUMNS.map((group) => group[0] as string).filter((c) => sent.has(c) && !stored.has(c)),
    );
  }
  const { error: delError } = await supabase.from("tasks").delete().eq("user_id", userId);
  if (delError) throw delError;
  if (rows.length === 0) return finish([]);
  const dropped: string[] = [];
  for (let attempt = 0; ; attempt++) {
    const { error } = await supabase.from("tasks").insert(rows);
    if (!error) return finish(dropped);
    // PGRST204: la nube no conoce una columna; se quita su grupo y se reintenta.
    const missing =
      error.code === "PGRST204" && attempt < LATE_COLUMNS.length
        ? LATE_COLUMNS.find((group) => group.some((c) => error.message.includes(`'${c}'`)))
        : undefined;
    if (!missing) throw error;
    dropped.push(missing[0]);
    const drop = new Set<string>(missing);
    rows = rows.map(
      (r) => Object.fromEntries(Object.entries(r).filter(([k]) => !drop.has(k))) as typeof r,
    );
  }
}
