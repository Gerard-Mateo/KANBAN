import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Check,
  CornerDownRight,
  GripVertical,
  ListChecks,
  Minus,
  Plus,
  Target,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  newStepId,
  splitStepText,
  toggleStep,
  withStepGoal,
  type TaskGoal,
  type TaskStep,
} from "@/lib/kanban-data";
import { StatusCheck } from "@/components/calendar/StatusCheck";

// Los clics dentro de la tarjeta no deben seleccionarla, arrastrarla ni abrirla.
const stop = (e: React.SyntheticEvent) => e.stopPropagation();
const guard = {
  onPointerDown: stop,
  onMouseDown: stop,
  onKeyDown: stop,
  onDoubleClick: stop,
  onContextMenu: stop,
};

const ACCENT = "var(--primary)";

/** Resumen de los pasos en la tarjeta del tablero: cuántos van, y el
 * siguiente con su casilla para marcarlo sin abrir nada. */
export function CardSteps({
  steps,
  onStep,
  onAdd,
}: {
  steps: TaskStep[];
  /** Sin delta marca el paso; con delta suma o resta uno a su meta. */
  onStep?: ((stepId: string, delta?: 1 | -1) => void) | undefined;
  onAdd?: (() => void) | undefined;
}) {
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const segmented = steps.length <= 12;
  return (
    <div className="mt-2.5">
      <div className="flex items-center gap-2">
        <ListChecks className="size-3.5 shrink-0 text-muted-foreground" />
        {segmented ? (
          <div className="flex flex-1 gap-[3px]" aria-hidden>
            {steps.map((s) => (
              <span
                key={s.id}
                className={cn(
                  "h-[3px] flex-1 rounded-full transition-colors duration-300",
                  s.done ? "bg-primary" : s === next ? "bg-primary/35" : "bg-border",
                )}
              />
            ))}
          </div>
        ) : (
          <div
            className="relative h-[3px] flex-1 overflow-hidden rounded-full bg-border"
            aria-hidden
          >
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-300"
              style={{ width: `${(done / steps.length) * 100}%` }}
            />
          </div>
        )}
        <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
          {done}/{steps.length}
        </span>
        {onAdd && (
          <button
            type="button"
            aria-label="Añadir paso"
            title="Añadir un paso"
            onClick={(e) => {
              e.stopPropagation();
              onAdd();
            }}
            {...guard}
            className="grid size-5 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,color,background-color] group-hover:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100"
          >
            <Plus className="size-3" strokeWidth={2.5} />
          </button>
        )}
      </div>
      {next ? (
        <div className="mt-1.5 flex items-center gap-2 pl-0.5">
          <StatusCheck
            col="todo"
            accent={ACCENT}
            size={14}
            onToggle={onStep && (() => onStep(next.id))}
          />
          <span className="min-w-0 flex-1 truncate text-xs text-foreground/85" title={next.title}>
            <span className="text-muted-foreground">Siguiente · </span>
            {next.title}
          </span>
          {next.goal && (
            <>
              <span className="shrink-0 text-[11px] font-semibold tabular-nums text-primary">
                {next.goal.current}
                <span className="font-medium text-muted-foreground">/{next.goal.target}</span>
              </span>
              {onStep && (
                <button
                  type="button"
                  aria-label="Sumar uno al paso"
                  title="Sumar uno"
                  onClick={(e) => {
                    e.stopPropagation();
                    onStep(next.id, 1);
                  }}
                  {...guard}
                  className="grid size-5 shrink-0 place-items-center rounded-full border border-border/60 text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                >
                  <Plus className="size-3" strokeWidth={2.5} />
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <p className="mt-1.5 flex items-center gap-1.5 pl-0.5 text-xs text-muted-foreground">
          <Check className="size-3.5 text-primary" strokeWidth={3} />
          Todos los pasos hechos
        </p>
      )}
    </div>
  );
}

/** Lista de pasos en los detalles de la tarea, como una línea de trabajo:
 * marcar, renombrar, quitar, reordenar arrastrando e intercalar uno nuevo
 * entre dos (con el + que aparece entre ellos, o Enter al final de uno). */
export function StepsEditor({
  steps,
  onChange,
  autoFocusNew,
}: {
  steps: TaskStep[];
  onChange: (steps: TaskStep[]) => void;
  /** Abre con el cursor en "Añadir paso". */
  autoFocusNew?: boolean;
}) {
  // Dónde se está escribiendo un paso nuevo (índice en la lista); null = al final.
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [focusNew, setFocusNew] = useState(!!autoFocusNew);
  const [focusStep, setFocusStep] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const at = insertAt ?? steps.length;
  const nextId = steps.find((s) => !s.done)?.id;

  // Uno o varios pasos (pegados de una lista) en el hueco donde se escribe.
  function add(titles: string[]) {
    if (!titles.length) return;
    const added = titles.map((title): TaskStep => ({ id: newStepId(), title, done: false }));
    onChange([...steps.slice(0, at), ...added, ...steps.slice(at)]);
    // Sigue escribiendo justo debajo de lo que acabas de añadir.
    setInsertAt(insertAt === null ? null : at + added.length);
    setFocusNew(true);
  }
  // Una lista pegada dentro de un paso: los demás entran justo debajo de él.
  // Si ese paso estaba vacío, el primero de la lista ocupa su lugar.
  function insertAfter(i: number, titles: string[], replace: boolean) {
    if (!titles.length) return;
    const [first, ...others] = titles;
    const rest = replace ? others : titles;
    const added = rest.map((title): TaskStep => ({ id: newStepId(), title, done: false }));
    const current = replace ? { ...steps[i]!, title: first! } : steps[i]!;
    onChange([...steps.slice(0, i), current, ...added, ...steps.slice(i + 1)]);
    setFocusStep((added[added.length - 1] ?? current).id);
  }
  function update(id: string, patch: Partial<TaskStep>) {
    onChange(steps.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }
  function replace(id: string, step: TaskStep) {
    onChange(steps.map((s) => (s.id === id ? step : s)));
  }
  function remove(i: number) {
    onChange(steps.filter((_, j) => j !== i));
    const prev = steps[i - 1];
    if (prev) setFocusStep(prev.id);
  }
  function move(i: number, dir: 1 | -1) {
    const j = i + dir;
    if (j < 0 || j >= steps.length) return;
    onChange(arrayMove(steps, i, j));
    setFocusStep(steps[i]!.id);
  }
  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const from = steps.findIndex((s) => s.id === active.id);
    const to = steps.findIndex((s) => s.id === over.id);
    if (from >= 0 && to >= 0) onChange(arrayMove(steps, from, to));
  }

  const newInput = (
    <NewStepInput
      key="new"
      inline={insertAt !== null}
      focus={focusNew}
      onFocused={() => setFocusNew(false)}
      onAdd={add}
      onCancel={() => setInsertAt(null)}
    />
  );

  const done = steps.filter((s) => s.done).length;

  return (
    <div className="mb-4">
      <div className="mb-1.5 flex items-baseline gap-2">
        <label className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
          Pasos
        </label>
        {steps.length > 0 ? (
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {done} de {steps.length}
          </span>
        ) : (
          <span className="text-[11px] text-muted-foreground/70">
            Divide la tarea en pasos y añade más según vayan apareciendo
          </span>
        )}
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={steps.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <ol className="relative">
            {steps.map((step, i) => (
              <li key={step.id}>
                {insertAt === i && newInput}
                <StepRow
                  step={step}
                  index={i}
                  last={i === steps.length - 1 && insertAt === null}
                  isNext={step.id === nextId}
                  focus={focusStep === step.id}
                  onFocused={() => setFocusStep(null)}
                  onToggle={() => replace(step.id, toggleStep(step))}
                  onGoal={(goal) => replace(step.id, withStepGoal(step, goal))}
                  onRename={(title) => update(step.id, { title })}
                  onRemove={() => remove(i)}
                  onMove={(dir) => move(i, dir)}
                  onInsertAfter={() => {
                    setInsertAt(i + 1);
                    setFocusNew(true);
                  }}
                  onPasteMany={(titles, replace) => insertAfter(i, titles, replace)}
                />
              </li>
            ))}
            {at === steps.length && <li>{newInput}</li>}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  );
}

function StepRow({
  step,
  index,
  last,
  isNext,
  focus,
  onFocused,
  onToggle,
  onGoal,
  onRename,
  onRemove,
  onMove,
  onInsertAfter,
  onPasteMany,
}: {
  step: TaskStep;
  index: number;
  last: boolean;
  isNext: boolean;
  focus: boolean;
  onFocused: () => void;
  onToggle: () => void;
  onGoal: (goal: TaskGoal | undefined) => void;
  onRename: (title: string) => void;
  onRemove: () => void;
  onMove: (dir: 1 | -1) => void;
  onInsertAfter: () => void;
  onPasteMany: (titles: string[], replaceThis: boolean) => void;
}) {
  const [title, setTitle] = useState(step.title);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [focusTarget, setFocusTarget] = useState(false);
  useEffect(() => setTitle(step.title), [step.title]);
  // Los pasos largos se leen enteros: el campo crece con su texto.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [title]);
  useEffect(() => {
    if (!focus) return;
    inputRef.current?.focus();
    onFocused();
  }, [focus, onFocused]);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: step.id,
  });

  const commit = () => {
    const t = title.trim();
    if (!t) setTitle(step.title);
    else if (t !== step.title) onRename(t);
  };

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("group/step relative", isDragging && "z-10 opacity-80")}
    >
      {/* Línea que une cada paso con el siguiente, como un flujo de trabajo. */}
      {!last && (
        <span
          aria-hidden
          className={cn(
            "absolute top-[27px] bottom-[-9px] left-[33px] w-[2px] rounded-full",
            step.done ? "bg-primary/70" : "bg-muted-foreground/35",
          )}
        />
      )}
      <div
        className={cn(
          "relative flex items-start gap-1.5 rounded-lg py-1 pr-1 transition-colors",
          isNext ? "bg-primary/[0.07]" : "hover:bg-card/60",
        )}
      >
        <button
          type="button"
          aria-label="Arrastrar para reordenar"
          className="mt-1 grid size-5 shrink-0 cursor-grab place-items-center text-muted-foreground/0 transition-colors group-hover/step:text-muted-foreground/60 active:cursor-grabbing"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-3.5" />
        </button>
        <span className="mt-1.5 shrink-0">
          <StatusCheck
            col={step.done ? "done" : "todo"}
            accent={ACCENT}
            size={16}
            onToggle={onToggle}
          />
        </span>
        <span className="mt-[7px] w-4 shrink-0 text-center text-[10px] leading-4 tabular-nums text-muted-foreground/70">
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <textarea
            rows={1}
            ref={inputRef}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={commit}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text");
              if (!/[\n;]/.test(pasted)) return;
              e.preventDefault();
              onPasteMany(splitStepText(pasted), !title.trim());
            }}
            onKeyDown={(e) => {
              if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                e.preventDefault();
                commit();
                onMove(e.key === "ArrowUp" ? -1 : 1);
              } else if (e.key === "Enter") {
                e.preventDefault();
                commit();
                onInsertAfter();
              } else if (e.key === "Backspace" && title === "") {
                e.preventDefault();
                onRemove();
              } else if (e.key === "Escape") {
                e.stopPropagation();
                setTitle(step.title);
                e.currentTarget.blur();
              }
            }}
            aria-label={`Paso ${index + 1}`}
            className={cn(
              "block w-full resize-none overflow-hidden rounded-md bg-transparent px-1.5 py-1 text-sm leading-5 outline-none focus:bg-card/80 focus:ring-1 focus:ring-accent/50",
              step.done
                ? "text-muted-foreground line-through decoration-muted-foreground/50"
                : "text-card-foreground",
            )}
          />
          {step.goal && (
            <StepGoal
              goal={step.goal}
              focusTarget={focusTarget}
              onFocused={() => setFocusTarget(false)}
              onChange={onGoal}
            />
          )}
        </div>
        {isNext && (
          <span className="mt-1.5 shrink-0 rounded px-1.5 py-px text-[10px] font-semibold text-primary">
            Siguiente
          </span>
        )}
        {!step.goal && (
          <button
            type="button"
            onClick={() => {
              onGoal({ target: 10, current: 0 });
              setFocusTarget(true);
            }}
            aria-label="Añadir meta a este paso"
            title="Meta medible para este paso (p. ej. 10 palabras clave)"
            className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,color,background-color] group-hover/step:opacity-100 hover:bg-secondary hover:text-foreground focus-visible:opacity-100"
          >
            <Target className="size-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={onRemove}
          aria-label="Quitar paso"
          title="Quitar paso"
          className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,color,background-color] group-hover/step:opacity-100 hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      </div>
      {/* Intercalar: un + entre este paso y el siguiente. */}
      <button
        type="button"
        onClick={onInsertAfter}
        aria-label="Insertar un paso aquí"
        title="Insertar un paso aquí"
        className="absolute -bottom-2 left-[26px] z-10 grid size-4 place-items-center rounded-full border border-border bg-card text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover/step:opacity-100 hover:border-primary hover:text-primary focus-visible:opacity-100"
      >
        <Plus className="size-2.5" strokeWidth={3} />
      </button>
    </div>
  );
}

/** Meta medible de un paso: barra, − llevo / meta +, y quitar. */
function StepGoal({
  goal,
  focusTarget,
  onFocused,
  onChange,
}: {
  goal: TaskGoal;
  focusTarget: boolean;
  onFocused: () => void;
  onChange: (goal: TaskGoal | undefined) => void;
}) {
  const targetRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusTarget) return;
    targetRef.current?.focus();
    targetRef.current?.select();
    onFocused();
  }, [focusTarget, onFocused]);

  const set = (patch: Partial<TaskGoal>) => {
    const next = { ...goal, ...patch };
    if (Number.isFinite(next.target) && Number.isFinite(next.current)) onChange(next);
  };
  const pct = Math.min(100, (goal.current / goal.target) * 100);
  const btn =
    "grid size-5 shrink-0 place-items-center rounded-full border border-border/60 text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:opacity-30 disabled:hover:border-border/60 disabled:hover:text-muted-foreground";
  const num =
    "w-9 rounded-md border border-transparent bg-transparent px-1 py-0.5 text-center text-xs tabular-nums text-card-foreground outline-none hover:border-border/70 focus:border-accent/60 focus:bg-card/80 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

  return (
    <div className="flex items-center gap-1.5 px-1.5 pt-0.5 pb-1 text-xs text-muted-foreground">
      <div className="relative h-[3px] w-20 shrink-0 overflow-hidden rounded-full bg-border">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-primary transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
      <button
        type="button"
        aria-label="Restar uno"
        disabled={goal.current <= 0}
        onClick={() => set({ current: goal.current - 1 })}
        className={btn}
      >
        <Minus className="size-3" strokeWidth={2.5} />
      </button>
      <input
        type="number"
        min={0}
        max={goal.target}
        value={goal.current}
        onChange={(e) => set({ current: e.target.valueAsNumber })}
        aria-label="Llevo"
        className={num}
      />
      <span>de</span>
      <input
        ref={targetRef}
        type="number"
        min={1}
        value={goal.target}
        onChange={(e) => set({ target: e.target.valueAsNumber })}
        aria-label="Meta del paso"
        className={num}
      />
      <button
        type="button"
        aria-label="Sumar uno"
        disabled={goal.current >= goal.target}
        onClick={() => set({ current: goal.current + 1 })}
        className={btn}
      >
        <Plus className="size-3" strokeWidth={2.5} />
      </button>
      <button
        type="button"
        onClick={() => onChange(undefined)}
        className="ml-1 text-[11px] text-muted-foreground opacity-0 underline-offset-2 transition-opacity group-hover/step:opacity-100 hover:text-destructive hover:underline focus-visible:opacity-100"
      >
        Quitar meta
      </button>
    </div>
  );
}

function NewStepInput({
  inline,
  focus,
  onFocused,
  onAdd,
  onCancel,
}: {
  /** Se está intercalando entre dos pasos (no al final). */
  inline: boolean;
  focus: boolean;
  onFocused: () => void;
  onAdd: (titles: string[]) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  // Tras Enter el campo se mueve debajo del paso nuevo; el blur que eso
  // provoca no debe volver a añadirlo ni cerrar el hueco.
  const justAdded = useRef(false);
  useEffect(() => {
    if (!focus) return;
    justAdded.current = false;
    ref.current?.focus();
    onFocused();
  }, [focus, onFocused]);

  return (
    <div
      className={cn(
        "flex items-center gap-1.5 rounded-lg py-1 pr-1",
        inline && "my-1 bg-primary/[0.05] ring-1 ring-primary/30",
      )}
    >
      <span className="grid size-5 shrink-0 place-items-center">
        {inline && <CornerDownRight className="size-3.5 text-primary/70" />}
      </span>
      <span className="grid size-4 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/50 text-muted-foreground">
        <Plus className="size-2.5" strokeWidth={3} />
      </span>
      <span className="w-4 shrink-0" />
      <input
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        // Pegar una lista (una por línea o con ;) la convierte en pasos seguidos.
        onPaste={(e) => {
          const pasted = e.clipboardData.getData("text");
          if (!/[\n;]/.test(pasted)) return;
          e.preventDefault();
          const el = e.currentTarget;
          const start = el.selectionStart ?? text.length;
          const end = el.selectionEnd ?? text.length;
          const parts = splitStepText(text.slice(0, start) + pasted + text.slice(end));
          if (!parts.length) return;
          justAdded.current = true;
          onAdd(parts);
          setText("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const parts = splitStepText(text);
            if (!parts.length) return;
            justAdded.current = true;
            onAdd(parts);
            setText("");
          } else if (e.key === "Escape" && (inline || text)) {
            e.stopPropagation();
            setText("");
            onCancel();
            if (!inline) e.currentTarget.blur();
          }
        }}
        onBlur={() => {
          if (justAdded.current) {
            justAdded.current = false;
            return;
          }
          const parts = splitStepText(text);
          if (parts.length) {
            onAdd(parts);
            setText("");
          }
          if (inline) onCancel();
        }}
        placeholder={
          inline
            ? "Paso intermedio… (Enter)"
            : "Añadir paso… (o pega una lista: uno por línea o con ;)"
        }
        className="min-w-0 flex-1 rounded-md bg-transparent px-1.5 py-1 text-sm text-card-foreground outline-none placeholder:text-muted-foreground/60 focus:bg-card/80 focus:ring-1 focus:ring-accent/50"
      />
    </div>
  );
}
