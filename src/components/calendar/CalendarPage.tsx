import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  useDndMonitor,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove } from "@dnd-kit/sortable";
import { ChevronLeft, ChevronRight, Copy, Maximize2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { COLUMNS, type BoardState } from "@/lib/kanban-data";
import { useCustomTypes, type CustomType } from "@/lib/custom-types";
import {
  addDays,
  diffDays,
  fromIso,
  layoutWeek,
  monthWeeks,
  rangeDays,
  replaceDays,
  runsOf,
  toIso,
  todayIso,
  weekOf,
  type IsoDay,
  type WeekSegment,
} from "@/lib/calendar";
import {
  barColors,
  cap,
  dayAt,
  dayList,
  doneUnplanned,
  edgeShadow,
  runKey,
  STATUS_LABEL,
  WEEKDAYS,
  type Item,
} from "./calendar-ui";
import { StatusCheck } from "./StatusCheck";
import { DayCardBody, DayView, type OccDrag } from "./DayView";
import { isCalendarDrag } from "./calendar-dnd";

type View = "month" | "week" | "day";
type RunRef = { taskId: string; run: IsoDay[] };

type DragData =
  /** Una tarjeta del tablero de abajo que se suelta en un día. */
  | { kind: "task"; taskId: string }
  | {
      kind: "run";
      taskId: string;
      run: IsoDay[];
      /** Primer día del tramo visible en esa semana y cuántos días se ven. */
      firstShown: IsoDay;
      shownDays: number;
      /** dnd-kit aún no ha medido la barra al empezar: se mide aquí. */
      measure: () => DOMRect | null;
    }
  | OccDrag;

/** Lo que se arrastra: el día del tramo que quedó bajo el puntero y, si era
 * parte de una selección, todo el grupo que viaja con él. */
type Drag = DragData & {
  grabDay: IsoDay | null;
  width: number | null;
  /** Tramos seleccionados que se mueven juntos (incluye el arrastrado). */
  runs: RunRef[] | null;
  /** Tarjetas del tablero seleccionadas que se sueltan juntas. */
  taskIds: string[] | null;
};

type Resize = { taskId: string; run: IsoDay[]; edge: "start" | "end"; base: IsoDay[] };
type Box = { left: number; top: number; right: number; bottom: number };

// Claves nuevas: el planificador abre en la vista de semana por defecto.
const VIEW_KEY = "kanban-planner-view";
const HEIGHT_KEY = "kanban-planner-calendar-height";

// Medidas de la rejilla: cabecera del día y alto de cada carril de barras.
const SIZES = {
  month: { head: 26, lane: 22, more: 18 },
  week: { head: 40, lane: 30, more: 18 },
} as const;
const LANE_GAP = 3;
/** Cuánto más ancho es el día enfocado que los demás en la vista de semana. */
const FOCUS_SPAN = 2.2;
const MIN_HEIGHT = 220;
const isTyping = (el: Element | null) =>
  !!el?.closest("input, textarea, select, [contenteditable='true']");

function monthLabel(anchor: IsoDay) {
  return cap(fromIso(anchor).toLocaleDateString("es", { month: "long", year: "numeric" }));
}

function weekLabel(week: IsoDay[]) {
  const a = fromIso(week[0]!);
  const b = fromIso(week[week.length - 1]!);
  const month = (d: Date) => d.toLocaleDateString("es", { month: "short" }).replace(".", "");
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()} – ${b.getDate()} ${month(b)} ${b.getFullYear()}`
    : `${a.getDate()} ${month(a)} – ${b.getDate()} ${month(b)} ${b.getFullYear()}`;
}

function byTask(runs: RunRef[]): Map<string, IsoDay[]> {
  const out = new Map<string, IsoDay[]>();
  for (const r of runs) out.set(r.taskId, [...(out.get(r.taskId) ?? []), ...r.run]);
  return out;
}

const HINTS: Record<View, string> = {
  month:
    "Arrastra tarjetas del tablero a un día · clic en un día para acercarte · estira las barras por sus bordes · Ctrl al soltar copia",
  week: "Arrastra tarjetas del tablero a un día · suelta una barra en el tablero para quitarla · Supr quita lo seleccionado",
  day: "Arrastra tarjetas del tablero o a otro día de la semana · ← → cambian de día",
};

/** El calendario del planificador. Vive dentro del DndContext del tablero:
 * escucha sus arrastres con useDndMonitor y le pasa su vista "en vuelo" por
 * `onOverlay` para que haya un solo DragOverlay. */
export const CalendarPage = memo(function CalendarPage({
  board,
  active,
  boardSelected,
  onOverlay,
  onSetDays,
  onOpenTask,
  onToggleDone,
  onStartPomodoro,
  onSetDayOrder,
}: {
  board: BoardState;
  /** Si la pestaña está a la vista (los atajos de teclado solo valen entonces). */
  active: boolean;
  /** Tarjetas seleccionadas en el tablero: viajan juntas al soltarlas en un día. */
  boardSelected: Set<string>;
  onOverlay: (node: ReactNode) => void;
  /** Debe ser estable (useCallback): lo usa el estirado mientras dura. */
  onSetDays: (taskId: string, days: IsoDay[]) => void;
  onOpenTask: (taskId: string) => void;
  /** La casilla de una barra: marca la tarea como hecha o la devuelve. */
  onToggleDone: (taskId: string) => void;
  onStartPomodoro: (taskId: string) => void;
  /** Guarda el orden de las tareas de un día (de arriba abajo). */
  onSetDayOrder: (day: IsoDay, taskIds: string[]) => void;
}) {
  const customTypes = useCustomTypes();
  const today = todayIso();
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState<IsoDay>(today);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [copy, setCopy] = useState(false);
  const copyRef = useRef(false);
  const justDragged = useRef(false);
  const [resize, setResize] = useState<Resize | null>(null);
  const [viewportH, setViewportH] = useState(900);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [marquee, setMarquee] = useState<Box | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  /** Alto elegido para la rejilla (null = automático, según la pantalla). */
  const [savedH, setSavedH] = useState<number | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === "month" || saved === "day") setView(saved);
      const h = Number(localStorage.getItem(HEIGHT_KEY));
      if (h >= MIN_HEIGHT) setSavedH(h);
    } catch {
      /* sin almacenamiento: vista de semana */
    }
    const onResize = () => setViewportH(window.innerHeight);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // El calendario ocupa ~la mitad de la pantalla para que el tablero asome
  // debajo; el borde de abajo se arrastra para cambiarlo.
  const gridH = Math.max(
    MIN_HEIGHT,
    Math.min(savedH ?? Math.round(viewportH * 0.46), Math.round(viewportH * 0.85)),
  );

  function startHeightDrag(e: React.PointerEvent) {
    e.preventDefault();
    e.stopPropagation();
    const y0 = e.clientY;
    const h0 = gridH;
    let last = h0;
    const move = (ev: PointerEvent) => {
      last = Math.round(
        Math.min(window.innerHeight * 0.85, Math.max(MIN_HEIGHT, h0 + ev.clientY - y0)),
      );
      setSavedH(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
      try {
        localStorage.setItem(HEIGHT_KEY, String(last));
      } catch {
        /* no pasa nada si no se recuerda */
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    document.body.style.cursor = "ns-resize";
  }

  function changeView(next: View) {
    setView(next);
    if (next === "day") setSelected(new Set());
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* no pasa nada si no se recuerda */
    }
  }

  const items = useMemo<Item[]>(
    () => COLUMNS.flatMap((c) => board[c.id].map((task) => ({ task, col: c.id }))),
    [board],
  );
  const byId = useMemo(() => new Map(items.map((i) => [i.task.id, i])), [items]);
  // Lo planificado y, aparte, lo terminado un día que no estaba planificado.
  const scheduled = useMemo(
    () => [
      ...items.filter((i) => i.task.days?.length),
      ...items.filter((i) => doneUnplanned(i)).map((i) => ({ ...i, unplanned: true as const })),
    ],
    [items],
  );
  const daysOf = (id: string) => byId.get(id)?.task.days ?? [];

  const anchorDate = fromIso(anchor);
  const grid = view === "day" ? "week" : view;
  const weeks =
    view === "month"
      ? monthWeeks(anchorDate.getFullYear(), anchorDate.getMonth())
      : // La semana es laboral: sábado y domingo no se muestran.
        [weekOf(anchor).slice(0, 5)];
  const sizes = SIZES[grid];
  // En el mes caben tantos carriles como deja la altura de la pantalla; el
  // resto se resume en puntitos y se ve completo en la vista de semana.
  const rowPx = view === "month" ? Math.max(84, (gridH - 28) / weeks.length) : gridH;
  const laneCap =
    view === "month"
      ? Math.max(1, Math.floor((rowPx - sizes.head - sizes.more - 6) / (sizes.lane + LANE_GAP)))
      : Infinity;

  const showingToday =
    view === "day"
      ? anchor === today
      : view === "week"
        ? weekOf(anchor).includes(today)
        : anchor.slice(0, 7) === today.slice(0, 7);

  function shift(dir: 1 | -1) {
    if (view === "day") setAnchor(addDays(anchor, dir));
    else if (view === "week") setAnchor(addDays(anchor, 7 * dir));
    else setAnchor(toIso(new Date(anchorDate.getFullYear(), anchorDate.getMonth() + dir, 1)));
  }

  function openDay(day: IsoDay) {
    setAnchor(day);
    changeView("day");
  }

  /* ------------------------------ Selección ------------------------------ */
  // Como en el tablero: clic selecciona una, Ctrl+clic suma o quita, arrastrar
  // en vacío dibuja un rectángulo y doble clic abre los detalles.

  const selectedRuns = useMemo<RunRef[]>(
    () =>
      scheduled.flatMap((i) =>
        runsOf(i.task.days ?? [])
          .filter((r) => selected.has(runKey(i.task.id, r[0]!)))
          .map((run) => ({ taskId: i.task.id, run })),
      ),
    [scheduled, selected],
  );
  function selectClick(key: string, e: React.MouseEvent) {
    // El segundo clic de un doble clic no debe deshacer la selección.
    if (justDragged.current || e.detail > 1) return;
    const additive = e.ctrlKey || e.metaKey;
    setSelected((prev) => {
      if (additive) {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }
      if (prev.size === 1 && prev.has(key)) return new Set();
      return new Set([key]);
    });
  }

  function removeRuns(runs: RunRef[]) {
    for (const [taskId, days] of byTask(runs))
      onSetDays(taskId, replaceDays(daysOf(taskId), days, []));
  }

  function moveRuns(runs: RunRef[], delta: number, keep: boolean) {
    for (const [taskId, days] of byTask(runs))
      onSetDays(
        taskId,
        replaceDays(
          daysOf(taskId),
          keep ? [] : days,
          days.map((d) => addDays(d, delta)),
        ),
      );
  }

  // Rectángulo de selección: arranca en un hueco (no en una barra ni un botón).
  // Si el ratón no se mueve es un clic: en un día, acerca la vista a ese día.
  const press = useRef<{
    x: number;
    y: number;
    base: Set<string>;
    target: HTMLElement;
    additive: boolean;
    moved: boolean;
  } | null>(null);
  const onDayClick = useRef<(day: IsoDay) => void>(() => {});
  onDayClick.current = (day) => {
    if (view === "month") {
      setAnchor(day);
      changeView("week");
    } else if (view === "week") setAnchor(day);
  };

  function handleMouseDown(e: React.MouseEvent) {
    if (e.button !== 0 || view === "day") return;
    const target = e.target as HTMLElement;
    if (
      target.closest(
        "[data-sel-key], button, input, textarea, select, a, label, [role='dialog'], [role='menu'], [role='columnheader'], [role='separator']",
      )
    )
      return;
    // Clic sobre una barra de desplazamiento: no es un hueco para seleccionar.
    const { offsetX, offsetY } = e.nativeEvent;
    if (
      (target.clientWidth && offsetX > target.clientWidth) ||
      (target.clientHeight && offsetY > target.clientHeight)
    )
      return;
    const additive = e.ctrlKey || e.metaKey;
    press.current = {
      x: e.clientX,
      y: e.clientY,
      base: additive ? new Set(selected) : new Set(),
      target,
      additive,
      moved: false,
    };
  }

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const p = press.current;
      if (!p) return;
      if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
      p.moved = true;
      const box = {
        left: Math.min(p.x, e.clientX),
        right: Math.max(p.x, e.clientX),
        top: Math.min(p.y, e.clientY),
        bottom: Math.max(p.y, e.clientY),
      };
      setMarquee(box);
      const hit = new Set(p.base);
      rootRef.current?.querySelectorAll<HTMLElement>("[data-sel-key]").forEach((el) => {
        const r = el.getBoundingClientRect();
        const key = el.dataset["selKey"];
        if (
          key &&
          r.right >= box.left &&
          r.left <= box.right &&
          r.bottom >= box.top &&
          r.top <= box.bottom
        )
          hit.add(key);
      });
      setSelected(hit);
    };
    const onUp = () => {
      const p = press.current;
      press.current = null;
      if (!p) return;
      if (p.moved) {
        setMarquee(null);
        return;
      }
      if (!p.additive) setSelected(new Set());
      const day = p.target.closest<HTMLElement>("[data-day]")?.dataset["day"];
      if (day) onDayClick.current(day);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  // Atajos de la pestaña: Esc limpia, Supr quita del calendario lo
  // seleccionado y las flechas cambian de mes, semana o día.
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (isTyping(document.activeElement) || document.querySelector("[role='dialog']")) return;
    if (e.ctrlKey || e.metaKey || e.altKey || resize) return;
    // Solo Supr: Retroceso es de la búsqueda al vuelo del tablero de abajo.
    if (e.key === "Escape") setSelected(new Set());
    else if (e.key === "Delete" && selectedRuns.length > 0) {
      e.preventDefault();
      removeRuns(selectedRuns);
      setSelected(new Set());
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      shift(e.key === "ArrowLeft" ? -1 : 1);
    }
  };
  useEffect(() => {
    if (!active) return;
    const handler = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [active]);

  /* ------------------------------ Arrastrar ------------------------------ */

  // Ctrl (o Cmd) al soltar copia en vez de mover; se sigue en vivo para que
  // la etiqueta "Copiar" aparezca en cuanto se pulsa.
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const sync = (e: KeyboardEvent | PointerEvent) => {
      const on = e.ctrlKey || e.metaKey;
      copyRef.current = on;
      setCopy(on);
    };
    window.addEventListener("keydown", sync);
    window.addEventListener("keyup", sync);
    window.addEventListener("pointermove", sync);
    return () => {
      window.removeEventListener("keydown", sync);
      window.removeEventListener("keyup", sync);
      window.removeEventListener("pointermove", sync);
    };
  }, [dragging]);

  /** Días que recibirían las tareas al soltarlas sobre `day`. */
  function targetDays(d: Drag, day: IsoDay): IsoDay[] {
    if (d.kind !== "run" || !d.grabDay) return [day];
    const delta = diffDays(day, d.grabDay);
    return (d.runs ?? [{ taskId: d.taskId, run: d.run }]).flatMap((r) =>
      r.run.map((x) => addDays(x, delta)),
    );
  }

  function handleDragStart(e: DragStartEvent) {
    const raw = e.active.data.current;
    // Una tarjeta del tablero: se suelta en un día (con su selección).
    const id = String(e.active.id);
    const data: DragData | undefined = isCalendarDrag(raw)
      ? (raw as DragData)
      : byId.has(id)
        ? { kind: "task", taskId: id }
        : undefined;
    if (!data) return;
    const pointer = e.activatorEvent as PointerEvent;
    let grabDay: IsoDay | null = null;
    let width: number | null = null;
    let runs: RunRef[] | null = null;
    let taskIds: string[] | null = null;
    if (data.kind === "run") {
      const rect = data.measure();
      if (rect) {
        // Qué día de la barra se agarró (el que está bajo el puntero, porque en
        // la semana el día enfocado es más ancho): el tramo se mueve desde ahí.
        width = rect.width;
        const under = dayAt(pointer.clientX, pointer.clientY);
        if (under && data.run.includes(under)) grabDay = under;
        else {
          const col = Math.floor(((pointer.clientX - rect.left) / rect.width) * data.shownDays);
          grabDay = addDays(data.firstShown, Math.min(data.shownDays - 1, Math.max(0, col)));
        }
      }
      if (selected.has(runKey(data.taskId, data.run[0]!)) && selectedRuns.length > 1)
        runs = selectedRuns;
    } else if (data.kind === "task") {
      if (boardSelected.has(data.taskId) && boardSelected.size > 1) taskIds = [...boardSelected];
    } else {
      width = data.measure()?.width ?? null;
    }
    copyRef.current = pointer.ctrlKey || pointer.metaKey;
    setCopy(copyRef.current);
    setDrag({ ...data, grabDay, width, runs, taskIds });
  }

  // El clic que llega justo después de soltar (o de estirar, si el puntero
  // acaba encima de la barra) no debe seleccionar ni abrir nada.
  function swallowClick() {
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 0);
  }

  function finishDrag() {
    setDrag(null);
    setOverId(null);
    swallowClick();
  }

  function handleDragEnd(e: DragEndEvent) {
    const d = drag;
    finishDrag();
    if (!d || !e.over) return;
    const over = String(e.over.id);
    const keep = copyRef.current;
    // Soltar una barra o tarjeta del día sobre el tablero la quita del calendario.
    if (over === "pool") {
      if (d.kind === "run") removeRuns(d.runs ?? [{ taskId: d.taskId, run: d.run }]);
      else if (d.kind === "occ") onSetDays(d.taskId, replaceDays(daysOf(d.taskId), [d.day], []));
      return;
    }
    if (d.kind === "occ" && over.startsWith("occ:")) {
      // Reordenar dentro del día: se guarda el orden completo del día.
      const ids = dayList(items, d.day).map((i) => i.task.id);
      const from = ids.indexOf(d.taskId);
      const to = ids.indexOf(over.slice(4));
      if (from >= 0 && to >= 0 && from !== to) onSetDayOrder(d.day, arrayMove(ids, from, to));
      return;
    }
    if (!over.startsWith("day:")) return;
    const day = over.slice(4);
    if (d.kind === "task") {
      for (const id of d.taskIds ?? [d.taskId]) onSetDays(id, replaceDays(daysOf(id), [], [day]));
      return;
    }
    if (d.kind === "occ") {
      if (day !== d.day)
        onSetDays(d.taskId, replaceDays(daysOf(d.taskId), keep ? [] : [d.day], [day]));
      return;
    }
    const delta = diffDays(day, d.grabDay ?? d.run[0]!);
    if (delta === 0) return;
    const runs = d.runs ?? [{ taskId: d.taskId, run: d.run }];
    moveRuns(runs, delta, keep);
    // Lo seleccionado sigue seleccionado en su nuevo sitio.
    if (!keep)
      setSelected((prev) => {
        const next = new Set(prev);
        for (const r of runs)
          if (next.delete(runKey(r.taskId, r.run[0]!)))
            next.add(runKey(r.taskId, addDays(r.run[0]!, delta)));
        return next;
      });
  }

  const preview = useMemo(() => {
    if (!drag || !overId?.startsWith("day:")) return null;
    return new Set(targetDays(drag, overId.slice(4)));
  }, [drag, overId]);

  // Las barras que se van de su sitio se atenúan mientras se arrastran.
  const movingKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!drag || copy || drag.kind !== "run") return keys;
    for (const r of drag.runs ?? [{ taskId: drag.taskId, run: drag.run }])
      keys.add(runKey(r.taskId, r.run[0]!));
    return keys;
  }, [drag, copy]);
  useDndMonitor({
    onDragStart: handleDragStart,
    onDragOver: (e) => setOverId(e.over ? String(e.over.id) : null),
    onDragEnd: handleDragEnd,
    onDragCancel: finishDrag,
  });

  /* ------------------------------- Estirar ------------------------------- */
  // Los bordes de una barra se estiran a otros días como en cualquier
  // calendario; el cambio se aplica en vivo y Escape lo deshace.

  function startResize(e: React.PointerEvent, taskId: string, run: IsoDay[], edge: Resize["edge"]) {
    e.preventDefault();
    e.stopPropagation();
    const task = byId.get(taskId)?.task;
    if (task) setResize({ taskId, run, edge, base: task.days ?? [] });
  }

  useEffect(() => {
    if (!resize) return;
    const fixed = resize.edge === "end" ? resize.run[0]! : resize.run[resize.run.length - 1]!;
    let last: IsoDay | null = null;
    const onMove = (e: PointerEvent) => {
      const day = dayAt(e.clientX, e.clientY);
      if (!day || day === last) return;
      last = day;
      // El borde fijo no se cruza: al encoger, el tramo se queda en un día.
      const moving =
        resize.edge === "end" ? (day < fixed ? fixed : day) : day > fixed ? fixed : day;
      onSetDays(resize.taskId, replaceDays(resize.base, resize.run, rangeDays(fixed, moving)));
    };
    const onUp = () => {
      swallowClick();
      setResize(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      onSetDays(resize.taskId, resize.base);
      setResize(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKeyDown);
    document.body.style.cursor = "ew-resize";
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.cursor = "";
    };
  }, [resize, onSetDays]);

  const openTask = (id: string) => {
    if (!justDragged.current) onOpenTask(id);
  };

  const activeItem = drag ? byId.get(drag.taskId) : undefined;
  const groupSize = drag ? (drag.runs?.length ?? drag.taskIds?.length ?? 1) : 1;

  // Lo que se ve "en vuelo" mientras se arrastra algo del calendario; las
  // tarjetas del tablero las dibuja el propio tablero.
  const overlay =
    drag && activeItem && drag.kind !== "task" ? (
      <div
        className="relative cursor-grabbing"
        style={drag.width ? { width: drag.width } : undefined}
      >
        {/* El resto del grupo viaja apilado debajo, como en el tablero. */}
        {Array.from({ length: Math.min(groupSize - 1, 3) }, (_, i) => i + 1)
          .reverse()
          .map((depth) => (
            <div
              key={depth}
              aria-hidden
              className="absolute inset-0 rounded-md border border-primary/40 bg-card"
              style={{
                transform: `translate(${depth * 4}px, ${depth * 4}px)`,
                opacity: 1 - depth * 0.2,
              }}
            />
          ))}
        <div className="relative">
          {drag.kind === "occ" ? (
            <DayCardBody item={activeItem} day={drag.day} customTypes={customTypes} lifted />
          ) : (
            <BarBody
              item={activeItem}
              customTypes={customTypes}
              height={sizes.lane}
              detailed={view === "week"}
              lifted
            />
          )}
        </div>
        {groupSize > 1 && (
          <span className="absolute -top-2 -left-2 z-10 grid size-5 place-items-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground shadow">
            {groupSize}
          </span>
        )}
        {copy && (
          <span className="absolute -top-2.5 -right-2 z-10 inline-flex items-center gap-1 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground shadow">
            <Copy className="size-2.5" /> Copiar
          </span>
        )}
      </div>
    ) : null;
  const onOverlayRef = useRef(onOverlay);
  onOverlayRef.current = onOverlay;
  useLayoutEffect(() => {
    onOverlayRef.current(overlay);
    // `overlay` es nuevo en cada render: basta con lo que lo cambia.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, copy, activeItem, view, customTypes]);

  return (
    <div
      ref={rootRef}
      data-calendar-root
      className="select-none"
      onMouseDown={handleMouseDown}
      onClick={(e) => e.stopPropagation()}
    >
      <div>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => shift(-1)}
              aria-label="Anterior"
              title="Anterior (←)"
              className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchor(today)}
              disabled={showingToday}
              className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-secondary disabled:opacity-40"
            >
              Hoy
            </button>
            <button
              type="button"
              onClick={() => shift(1)}
              aria-label="Siguiente"
              title="Siguiente (→)"
              className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <h2 className="min-w-48 text-lg font-semibold tracking-tight text-foreground">
            {view === "month"
              ? monthLabel(anchor)
              : view === "week"
                ? weekLabel(weeks[0]!)
                : cap(
                    anchorDate.toLocaleDateString("es", {
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    }),
                  )}
          </h2>
          <div
            role="radiogroup"
            aria-label="Vista del calendario"
            className="flex items-center gap-0.5 rounded-lg bg-secondary p-0.5"
          >
            {(
              [
                ["month", "Mes"],
                ["week", "Semana"],
                ["day", "Día"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={view === v}
                onClick={() => changeView(v)}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  view === v
                    ? "bg-card text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {selected.size > 0 && view !== "day" && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 py-0.5 pr-1 pl-2.5 text-xs font-medium text-primary">
              {selected.size} seleccionada(s)
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                aria-label="Quitar selección"
                className="grid size-4 place-items-center rounded-full hover:bg-primary/20"
              >
                <X className="size-3" />
              </button>
            </span>
          )}
          <p className="ml-auto hidden max-w-[46rem] text-right text-[11px] text-muted-foreground lg:block">
            {HINTS[view]}
          </p>
        </div>

        {view === "day" ? (
          <DayView
            day={anchor}
            today={today}
            items={items}
            customTypes={customTypes}
            preview={preview}
            draggingTaskId={drag?.kind === "occ" && !copy ? drag.taskId : null}
            onGoto={setAnchor}
            onOpenTask={openTask}
            onToggleDone={onToggleDone}
            onStartPomodoro={onStartPomodoro}
            onSetDays={onSetDays}
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card/40">
            {view === "month" && (
              <div className="grid grid-cols-7 border-b border-border bg-card/60">
                {WEEKDAYS.map((d) => (
                  <div
                    key={d}
                    className="px-2 py-1.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase"
                  >
                    {d}
                  </div>
                ))}
              </div>
            )}
            {weeks.map((week) => (
              <WeekRow
                key={week[0]}
                week={week}
                view={grid}
                month={anchorDate.getMonth()}
                today={today}
                focusDay={view === "week" ? anchor : null}
                items={scheduled}
                rowPx={rowPx}
                laneCap={laneCap}
                preview={preview}
                selected={selected}
                movingKeys={movingKeys}
                customTypes={customTypes}
                onSelect={selectClick}
                onOpen={openTask}
                onOpenDay={openDay}
                onToggleDone={onToggleDone}
                onRemove={(taskId, run) => removeRuns([{ taskId, run }])}
                onResizeStart={startResize}
                onShowWeek={(day) => {
                  setAnchor(day);
                  changeView("week");
                }}
              />
            ))}
          </div>
        )}

        {view !== "day" && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Cambiar el alto del calendario"
            title="Arrastra para cambiar el alto del calendario"
            onPointerDown={startHeightDrag}
            className="group/resize flex h-3 cursor-ns-resize items-center justify-center"
          >
            <span className="h-1 w-10 rounded-full bg-border transition-colors group-hover/resize:bg-muted-foreground" />
          </div>
        )}
      </div>

      {marquee && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-40 rounded-sm border border-primary/60 bg-primary/10"
          style={{
            left: marquee.left,
            top: marquee.top,
            width: marquee.right - marquee.left,
            height: marquee.bottom - marquee.top,
          }}
        />
      )}
    </div>
  );
});

/* --------------------------------- Semana -------------------------------- */

type ResizeStart = (
  e: React.PointerEvent,
  taskId: string,
  run: IsoDay[],
  edge: Resize["edge"],
) => void;

function WeekRow({
  week,
  view,
  month,
  today,
  focusDay,
  items,
  rowPx,
  laneCap,
  preview,
  selected,
  movingKeys,
  customTypes,
  onSelect,
  onOpen,
  onOpenDay,
  onToggleDone,
  onRemove,
  onResizeStart,
  onShowWeek,
}: {
  week: IsoDay[];
  view: "month" | "week";
  month: number;
  today: IsoDay;
  /** El día enfocado de la semana: más ancho y con acceso a su vista de día. */
  focusDay: IsoDay | null;
  items: Item[];
  rowPx: number;
  laneCap: number;
  preview: Set<IsoDay> | null;
  selected: Set<string>;
  movingKeys: Set<string>;
  customTypes: CustomType[];
  onSelect: (key: string, e: React.MouseEvent) => void;
  onOpen: (id: string) => void;
  onOpenDay: (day: IsoDay) => void;
  onToggleDone: (id: string) => void;
  onRemove: (taskId: string, run: IsoDay[]) => void;
  onResizeStart: ResizeStart;
  onShowWeek: (day: IsoDay) => void;
}) {
  const sizes = SIZES[view];
  const { segments, lanes } = layoutWeek(
    items,
    (i) => (i.unplanned ? [doneUnplanned(i)!] : i.task.days),
    week,
    (i, day) => i.task.dayOrder?.[day] ?? Number.POSITIVE_INFINITY,
  );
  const shown = Math.min(lanes, laneCap);
  const hiddenPerDay = week.map((_, c) =>
    segments
      .filter((s) => s.lane >= laneCap && s.startCol <= c && s.endCol >= c)
      .map((s) => s.item),
  );

  // Ancho de cada día, para decidir cuántos puntitos caben.
  const rowRef = useRef<HTMLDivElement>(null);
  const [colWidth, setColWidth] = useState(180);
  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const ro = new ResizeObserver(
      ([entry]) => entry && setColWidth(entry.contentRect.width / week.length),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, [week.length]);

  return (
    <div
      ref={rowRef}
      className="relative grid border-b border-border last:border-b-0"
      style={{
        gridTemplateColumns: `repeat(${week.length}, minmax(0, 1fr))`,
        // En la semana, el día enfocado se ensancha (con transición) para leer
        // mejor sus tareas.
        ...(focusDay && week.includes(focusDay)
          ? {
              gridTemplateColumns: week
                .map((d) => `minmax(0, ${d === focusDay ? FOCUS_SPAN : 1}fr)`)
                .join(" "),
              transition: "grid-template-columns 320ms cubic-bezier(0.2, 0.8, 0.2, 1)",
            }
          : {}),
        gridTemplateRows: `${sizes.head}px repeat(${shown}, ${sizes.lane}px) minmax(${sizes.more}px, 1fr)`,
        rowGap: LANE_GAP,
        minHeight: rowPx,
      }}
    >
      {week.map((day, c) => (
        <DayCell
          key={day}
          day={day}
          col={c}
          view={view}
          outside={view === "month" && fromIso(day).getMonth() !== month}
          isToday={day === today}
          focused={day === focusDay}
          highlighted={preview?.has(day) ?? false}
          onOpenDay={onOpenDay}
        />
      ))}

      {segments
        .filter((s) => s.lane < laneCap)
        .map((s) => {
          const key = runKey(s.item.task.id, s.run[0]!);
          return (
            <RunBar
              key={`${s.item.task.id}:${s.run[0]}`}
              seg={s}
              selKey={key}
              week={week}
              view={view}
              customTypes={customTypes}
              selected={selected.has(key)}
              dimmed={movingKeys.has(key)}
              onSelect={onSelect}
              onOpen={onOpen}
              onToggleDone={onToggleDone}
              onRemove={onRemove}
              onResizeStart={onResizeStart}
            />
          );
        })}

      {hiddenPerDay.map((hidden, c) =>
        hidden.length > 0 ? (
          <HiddenDots
            key={c}
            items={hidden}
            width={colWidth - 16}
            customTypes={customTypes}
            onClick={() => onShowWeek(week[c]!)}
            style={{ gridColumn: c + 1, gridRow: shown + 2 }}
          />
        ) : null,
      )}
    </div>
  );
}

const DOT = 7;
const DOT_GAP = 3;
/** Separación mínima entre fichas apiladas antes de pasar a la cápsula. */
const MIN_STEP = 3.5;
const COUNT_PX = 22;

/** Las tareas que no caben en el día: un puntito por tarea en el color de su
 * tipo. Si no hay sitio, los puntitos se apilan como fichas de póker; y si ni
 * así caben, se funden en una cápsula con el reparto de colores y el total. */
function HiddenDots({
  items,
  width,
  customTypes,
  onClick,
  style,
}: {
  items: Item[];
  width: number;
  customTypes: CustomType[];
  onClick: () => void;
  style: CSSProperties;
}) {
  // Agrupados por color: así las fichas y la cápsula leen por tipo.
  const dots = items
    .map((item) => ({ item, color: barColors(item.task, customTypes).accent }))
    .sort((a, b) => a.color.localeCompare(b.color));
  const n = dots.length;
  const mode =
    n * DOT + (n - 1) * DOT_GAP <= width
      ? "dots"
      : DOT + (n - 1) * MIN_STEP <= width
        ? "stack"
        : "capsule";
  const step = mode === "dots" ? DOT + DOT_GAP : (width - DOT) / Math.max(1, n - 1);
  const titles = items.map((i) => `• ${i.task.title || "(sin título)"}`).join("\n");

  const groups: { color: string; count: number }[] = [];
  for (const d of dots) {
    const last = groups[groups.length - 1];
    if (last?.color === d.color) last.count += 1;
    else groups.push({ color: d.color, count: 1 });
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${n} tarea(s) más · clic para ver la semana\n${titles}`}
      aria-label={`${n} tarea(s) más; ver la semana`}
      style={style}
      className="group/more relative z-10 mx-1.5 flex h-[18px] items-center self-start justify-self-start rounded-full outline-none focus-visible:ring-1 focus-visible:ring-primary"
    >
      {mode === "capsule" ? (
        <span className="flex items-center gap-1.5">
          <span
            className="flex h-1.5 overflow-hidden rounded-full transition-[height] group-hover/more:h-2"
            style={{ width: Math.max(24, width - COUNT_PX - 6), gap: 2 }}
          >
            {groups.map((g) => (
              <span
                key={g.color}
                style={{ flexGrow: g.count, flexBasis: 0, minWidth: 3, backgroundColor: g.color }}
              />
            ))}
          </span>
          <span className="text-[10px] font-semibold text-muted-foreground tabular-nums group-hover/more:text-foreground">
            {n}
          </span>
        </span>
      ) : (
        <span className="relative block" style={{ width: DOT + (n - 1) * step, height: DOT }}>
          {dots.map((d, i) => (
            <span
              key={d.item.task.id}
              className="absolute top-0 rounded-full transition-transform duration-150 group-hover/more:scale-125"
              style={{
                left: i * step,
                width: DOT,
                height: DOT,
                zIndex: i,
                backgroundColor: d.color,
                opacity: d.item.col === "done" ? 0.45 : 1,
                // Al apilarse, un aro del color del fondo separa cada ficha.
                boxShadow: mode === "stack" ? "0 0 0 1.5px var(--background)" : undefined,
                transitionDelay: `${Math.min(i, 20) * 12}ms`,
              }}
            />
          ))}
        </span>
      )}
    </button>
  );
}

function DayCell({
  day,
  col,
  view,
  outside,
  isToday,
  focused,
  highlighted,
  onOpenDay,
}: {
  day: IsoDay;
  col: number;
  view: "month" | "week";
  outside: boolean;
  isToday: boolean;
  focused: boolean;
  highlighted: boolean;
  onOpenDay: (day: IsoDay) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `day:${day}` });
  const date = fromIso(day);
  const weekend = col >= 5;
  const number = (
    <span
      className={cn(
        "inline-grid h-6 min-w-6 place-items-center rounded-full px-1 text-sm font-semibold tabular-nums transition-colors",
        isToday ? "bg-primary text-primary-foreground" : "text-foreground",
      )}
    >
      {date.getDate()}
    </span>
  );
  return (
    <div
      ref={setNodeRef}
      data-day={day}
      style={{ gridColumn: col + 1, gridRow: "1 / -1" }}
      className={cn(
        "px-2 pt-1.5 transition-colors",
        col < 6 && "border-r border-border",
        view === "month" ? "cursor-zoom-in" : !focused && "cursor-pointer",
        weekend && "bg-background/40",
        outside && "bg-background/70",
        focused && "bg-primary/[0.04]",
        (highlighted || isOver) && "bg-primary/10 shadow-[inset_0_0_0_1px_var(--primary)]",
      )}
    >
      {view === "month" ? (
        <span
          className={cn(
            "inline-grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-medium tabular-nums",
            isToday
              ? "bg-primary text-primary-foreground"
              : outside
                ? "text-muted-foreground/40"
                : "text-muted-foreground",
          )}
        >
          {date.getDate()}
        </span>
      ) : (
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
            {WEEKDAYS[col]}
          </span>
          {focused ? (
            // En el día enfocado, su número abre la vista de día.
            <button
              type="button"
              onClick={() => onOpenDay(day)}
              title="Ver este día"
              className="group/day inline-flex items-center gap-1 rounded-full outline-none focus-visible:ring-1 focus-visible:ring-primary"
            >
              <span className="rounded-full ring-primary/60 transition-shadow group-hover/day:ring-2">
                {number}
              </span>
              <span className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors group-hover/day:bg-secondary group-hover/day:text-foreground">
                <Maximize2 className="size-3" /> Ver día
              </span>
            </button>
          ) : (
            number
          )}
        </div>
      )}
    </div>
  );
}

/* --------------------------------- Barras -------------------------------- */

// Las barras se repintan con cada arrastre (useDraggable); su contenido no.
const BarBody = memo(function BarBody({
  item,
  customTypes,
  height,
  detailed,
  lifted,
  continuesBefore = false,
  continuesAfter = false,
  onToggleDone,
}: {
  item: Item;
  customTypes: CustomType[];
  height: number;
  detailed: boolean;
  lifted?: boolean;
  continuesBefore?: boolean;
  continuesAfter?: boolean;
  onToggleDone?: ((taskId: string) => void) | undefined;
}) {
  const { task, col } = item;
  const { style, accent } = barColors(task, customTypes);
  const done = col === "done";
  return (
    <div
      className={cn(
        "flex h-full items-center gap-1.5 overflow-hidden px-2 text-[11px] leading-none font-medium",
        continuesBefore ? "rounded-l-none" : "rounded-l-md",
        continuesAfter ? "rounded-r-none" : "rounded-r-md",
      )}
      style={{ ...style, height, boxShadow: edgeShadow(accent, !continuesBefore, !!lifted) }}
    >
      <StatusCheck
        col={col}
        accent={accent}
        size={height >= 28 ? 18 : 15}
        onToggle={onToggleDone && (() => onToggleDone(task.id))}
      />
      <span className={cn("truncate", done && "line-through opacity-60")}>
        {task.title || "(sin título)"}
      </span>
      {detailed && (
        <span className="ml-auto shrink-0 text-[10px] font-normal opacity-60">
          {STATUS_LABEL[col]}
        </span>
      )}
    </div>
  );
});

function RunBar({
  seg,
  selKey,
  week,
  view,
  customTypes,
  selected,
  dimmed,
  onSelect,
  onOpen,
  onToggleDone,
  onRemove,
  onResizeStart,
}: {
  seg: WeekSegment<Item>;
  selKey: string;
  week: IsoDay[];
  view: "month" | "week";
  customTypes: CustomType[];
  selected: boolean;
  dimmed: boolean;
  onSelect: (key: string, e: React.MouseEvent) => void;
  onOpen: (id: string) => void;
  onToggleDone: (id: string) => void;
  onRemove: (taskId: string, run: IsoDay[]) => void;
  onResizeStart: ResizeStart;
}) {
  const { task, unplanned } = seg.item;
  const firstShown = week[seg.startCol]!;
  const shownDays = seg.endCol - seg.startCol + 1;
  const node = useRef<HTMLDivElement | null>(null);
  const data: DragData = {
    kind: "run",
    taskId: task.id,
    run: seg.run,
    firstShown,
    shownDays,
    measure: () => node.current?.getBoundingClientRect() ?? null,
  };
  // Las hechas sin planificar solo se muestran: no se arrastran ni se estiran.
  const { setNodeRef, attributes, listeners } = useDraggable({
    id: `${unplanned ? "done" : "run"}:${task.id}:${seg.run[0]}:${firstShown}`,
    data,
    disabled: !!unplanned,
  });
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const handle =
    "absolute inset-y-0 z-10 w-2 cursor-ew-resize opacity-0 transition-opacity group-hover:opacity-100 after:absolute after:inset-y-1 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:bg-current";

  return (
    <div
      ref={(el) => {
        node.current = el;
        setNodeRef(el);
      }}
      {...attributes}
      {...listeners}
      data-sel-key={unplanned ? undefined : selKey}
      title={
        unplanned
          ? `${task.title}\nHecha este día sin estar planificada · doble clic abre los detalles`
          : `${task.title} · ${seg.run.length} día(s)\nClic selecciona · doble clic abre los detalles`
      }
      onClick={(e) => !unplanned && onSelect(selKey, e)}
      onDoubleClick={() => onOpen(task.id)}
      onKeyDown={(e) => e.key === "Enter" && onOpen(task.id)}
      style={{
        gridColumn: `${seg.startCol + 1} / ${seg.endCol + 2}`,
        gridRow: seg.lane + 2,
      }}
      className={cn(
        "group relative z-10 min-w-0 rounded-md outline-none focus-visible:ring-1 focus-visible:ring-primary",
        unplanned
          ? "cursor-default opacity-80 outline-1 -outline-offset-1 outline-dashed outline-white/25"
          : "cursor-grab active:cursor-grabbing",
        seg.continuesBefore ? "ml-0" : "ml-1",
        seg.continuesAfter ? "mr-0" : "mr-1",
        selected && "ring-2 ring-primary ring-offset-1 ring-offset-background",
        dimmed && "opacity-35",
      )}
    >
      <BarBody
        item={seg.item}
        customTypes={customTypes}
        height={SIZES[view].lane}
        detailed={view === "week"}
        continuesBefore={seg.continuesBefore}
        continuesAfter={seg.continuesAfter}
        onToggleDone={onToggleDone}
      />
      {!unplanned && !seg.continuesBefore && (
        <span
          aria-hidden
          className={cn(handle, "left-0")}
          onPointerDown={(e) => onResizeStart(e, task.id, seg.run, "start")}
          onClick={stop}
        />
      )}
      {!unplanned && !seg.continuesAfter && (
        <span
          aria-hidden
          className={cn(handle, "right-0")}
          onPointerDown={(e) => onResizeStart(e, task.id, seg.run, "end")}
          onClick={stop}
        />
      )}
      {!unplanned && (
        <button
          type="button"
          aria-label="Quitar del calendario"
          title={seg.run.length > 1 ? `Quitar estos ${seg.run.length} días` : "Quitar este día"}
          onPointerDown={stop}
          onDoubleClick={stop}
          onClick={(e) => {
            e.stopPropagation();
            onRemove(task.id, seg.run);
          }}
          className="absolute top-1/2 right-2.5 z-20 grid size-4 -translate-y-1/2 place-items-center rounded-full bg-background/80 text-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-background"
        >
          <X className="size-2.5" />
        </button>
      )}
    </div>
  );
}
