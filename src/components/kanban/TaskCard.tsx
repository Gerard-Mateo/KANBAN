import { memo } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Check, GripVertical, Minus, Plus, History } from "lucide-react";
import { cn } from "@/lib/utils";
import { tagsForTask, type Task, type TaskGoal } from "@/lib/kanban-data";
import { colorOf, typeChipStyle, useCustomTypes, type CustomType } from "@/lib/custom-types";

// Solo los tipos neutros llevan clase fija; el resto (incluidos Video y Guion)
// se pinta con su propio tono para que cada tipo se distinga.
const toneClass: Record<string, string> = {
  module: "bg-secondary text-muted-foreground",
  other: "bg-secondary text-muted-foreground",
};

// Los clics en los botones de la meta no deben seleccionar, arrastrar ni abrir la tarea.
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

/** Colores de la barra: el tono del tipo, o el color principal si el tipo es neutro. */
function barColors(tone: string | undefined, customTypes: CustomType[]) {
  if (!tone || toneClass[tone]) {
    return {
      fill: "linear-gradient(90deg, color-mix(in oklch, var(--primary) 55%, transparent), var(--primary))",
      glow: "color-mix(in oklch, var(--primary) 45%, transparent)",
      track: "color-mix(in oklch, var(--primary) 14%, transparent)",
      text: "var(--primary)",
    };
  }
  const { hue, chroma } = colorOf(tone, customTypes);
  return {
    fill: `linear-gradient(90deg, oklch(0.52 ${chroma} ${hue}), oklch(0.76 ${chroma} ${hue}))`,
    glow: `oklch(0.72 ${chroma} ${hue} / 0.45)`,
    track: `oklch(0.32 ${(chroma * 0.45).toFixed(4)} ${hue} / 0.55)`,
    text: `oklch(0.84 ${chroma} ${hue})`,
  };
}

function GoalBar({
  goal,
  tone,
  onStep,
}: {
  goal: TaskGoal;
  tone: string | undefined;
  onStep?: ((delta: 1 | -1) => void) | undefined;
}) {
  const customTypes = useCustomTypes();
  const c = barColors(tone, customTypes);
  const pct = Math.min(100, (goal.current / goal.target) * 100);
  const complete = goal.current >= goal.target;
  const stepButton =
    "grid size-5 place-items-center rounded-full border border-border/60 text-muted-foreground transition-[color,border-color,opacity] hover:border-foreground/40 hover:text-foreground";
  const guard = {
    onPointerDown: stop,
    onKeyDown: stop,
    onDoubleClick: stop,
    onContextMenu: stop,
  };
  return (
    <div className="mt-3 flex items-center gap-2.5">
      <div
        className="relative h-[3px] flex-1 overflow-hidden rounded-full"
        style={{ background: c.track }}
      >
        <div
          className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-500 ease-out"
          style={{
            width: `${pct}%`,
            background: c.fill,
            boxShadow: complete ? `0 0 10px ${c.glow}` : `0 0 6px ${c.glow}`,
          }}
        />
      </div>
      <span
        className="text-[11px] font-semibold tabular-nums tracking-tight"
        style={{ color: c.text }}
      >
        {goal.current}
        <span className="font-medium text-muted-foreground">/{goal.target}</span>
      </span>
      {onStep && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Restar uno"
            disabled={goal.current === 0}
            onClick={(e) => {
              e.stopPropagation();
              onStep(-1);
            }}
            {...guard}
            className={cn(stepButton, "opacity-0 group-hover:opacity-100 disabled:!opacity-0")}
          >
            <Minus className="size-3" strokeWidth={2.5} />
          </button>
          <button
            type="button"
            aria-label="Sumar uno"
            disabled={complete}
            onClick={(e) => {
              e.stopPropagation();
              onStep(1);
            }}
            {...guard}
            className={cn(stepButton, "disabled:opacity-30")}
          >
            <Plus className="size-3" strokeWidth={2.5} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Prioridad por posición en la columna: la primera tarjeta es la más
 * importante y la más "loca" (borde neón que gira); cada fila de abajo se
 * calma un poco, hasta que a partir de la sexta ya no lleva nada. */
const PRIORITY: {
  ring: string;
  glow: number;
  tint: number;
  spin?: boolean;
  badge: string;
}[] = [
  {
    ring: "conic-gradient(from var(--prio-angle), oklch(0.72 0.29 340), oklch(0.78 0.2 45), oklch(0.9 0.19 100), oklch(0.82 0.16 195), oklch(0.68 0.25 290), oklch(0.72 0.29 340))",
    glow: 14,
    tint: 0.1,
    spin: true,
    badge: "linear-gradient(90deg, oklch(0.7 0.28 340), oklch(0.78 0.2 45))",
  },
  {
    ring: "linear-gradient(135deg, oklch(0.7 0.27 345), oklch(0.77 0.19 40))",
    glow: 10,
    tint: 0.07,
    badge: "linear-gradient(90deg, oklch(0.68 0.25 350), oklch(0.75 0.19 40))",
  },
  {
    ring: "linear-gradient(135deg, oklch(0.74 0.2 35), oklch(0.82 0.17 70))",
    glow: 6,
    tint: 0.05,
    badge: "oklch(0.72 0.19 45)",
  },
  {
    ring: "linear-gradient(135deg, oklch(0.78 0.15 65 / 0.8), oklch(0.82 0.13 85 / 0.6))",
    glow: 0,
    tint: 0.03,
    badge: "oklch(0.7 0.14 70 / 0.8)",
  },
  {
    ring: "linear-gradient(135deg, oklch(0.75 0.11 80 / 0.45), oklch(0.75 0.08 90 / 0.25))",
    glow: 0,
    tint: 0,
    badge: "oklch(0.6 0.08 80 / 0.7)",
  },
];

function PriorityFx({ rank }: { rank: number }) {
  const p = PRIORITY[rank];
  if (!p) return null;
  return (
    <>
      {p.glow > 0 && (
        <span
          aria-hidden
          className={cn("prio-glow", p.spin && "prio-spin")}
          style={{ background: p.ring, filter: `blur(${p.glow}px)` }}
        />
      )}
      <span
        aria-hidden
        className={cn("prio-ring", p.spin && "prio-spin")}
        style={{ background: p.ring }}
      />
      {p.tint > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit]"
          style={{
            background: `radial-gradient(120% 90% at 0% 0%, oklch(0.7 0.25 ${rank === 2 ? 40 : 345} / ${p.tint}), transparent 70%)`,
          }}
        />
      )}
      <span
        title={`Prioridad ${rank + 1} · arrastra para cambiar el orden`}
        className="absolute -top-2 left-3 z-10 rounded-full px-1.5 py-px text-[9px] font-bold tracking-wide text-white shadow-sm"
        style={{ background: p.badge }}
      >
        #{rank + 1}
      </span>
    </>
  );
}

export function TaskCardBody({
  task,
  dragging,
  selected,
  rank,
  onGoalStep,
}: {
  task: Task;
  dragging?: boolean;
  selected?: boolean;
  /** Posición en la columna (0 = la más importante); sin ella no hay color de prioridad. */
  rank?: number | undefined;
  onGoalStep?: ((task: Task, delta: 1 | -1) => void) | undefined;
}) {
  const customTypes = useCustomTypes();
  const tags = tagsForTask(task);
  return (
    <div
      className={cn(
        "group relative flex cursor-default select-none gap-2 rounded-lg border border-border bg-card p-3",
        "shadow-[0_1px_2px_oklch(0_0_0_/_0.5)] transition-[box-shadow,border-color] duration-150",
        !dragging && "hover:shadow-[0_2px_10px_oklch(0_0_0_/_0.6)]",
        selected && "border-primary bg-primary/[0.04]",
        dragging &&
          "cursor-grabbing border-primary shadow-[0_18px_40px_-8px_oklch(0_0_0_/_0.8),0_4px_12px_oklch(0_0_0_/_0.5)]",
      )}
    >
      {rank !== undefined && <PriorityFx rank={rank} />}
      {selected && (
        <span className="absolute -top-1.5 -right-1.5 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground">
          <Check className="size-2.5" strokeWidth={3} />
        </span>
      )}
      <GripVertical className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/0 transition-colors group-hover:text-muted-foreground/60" />
      <div className="min-w-0 flex-1">
        <p className="cursor-default text-sm leading-snug text-card-foreground">{task.title}</p>
        <div className="mt-2 flex flex-wrap gap-1">
          {tags.map((tag) => (
            <span
              key={tag.label}
              className={cn(
                "rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                toneClass[tag.tone],
              )}
              style={toneClass[tag.tone] ? undefined : typeChipStyle(tag.tone, customTypes)}
            >
              {tag.label}
            </span>
          ))}
          {task.redefinitions?.length ? (
            <span
              title={`Redefinida. Antes: ${task.redefinitions[task.redefinitions.length - 1]!.title}`}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border/70 ring-inset"
            >
              <History className="size-3" />
              Redefinida
              {task.redefinitions.length > 1 && ` ×${task.redefinitions.length}`}
            </span>
          ) : null}
        </div>
        {task.goal && (
          <GoalBar
            goal={task.goal}
            tone={tags[0]?.tone}
            onStep={onGoalStep && ((delta) => onGoalStep(task, delta))}
          />
        )}
      </div>
    </div>
  );
}

function SortableTaskCardInner({
  task,
  onContextMenu,
  selected,
  onSelect,
  onOpen,
  onGoalStep,
  rank,
}: {
  task: Task;
  rank?: number | undefined;
  onContextMenu?: ((task: Task, e: React.MouseEvent) => void) | undefined;
  selected?: boolean;
  onSelect?: ((task: Task, e: React.MouseEvent) => void) | undefined;
  onOpen?: ((task: Task) => void) | undefined;
  onGoalStep?: ((task: Task, delta: 1 | -1) => void) | undefined;
}) {
  // La tarjeta que viaja es el DragOverlay, que sigue al puntero 1:1; aquí
  // las vecinas se apartan con una transición corta y suave (en vez de
  // saltar) y el hueco que deja la arrastrada se ve como una ranura.
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { type: "task" },
    animateLayoutChanges: () => false,
    transition: { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        willChange: "transform",
      }}
      className={cn(
        "touch-none",
        isDragging &&
          "rounded-lg bg-primary/[0.06] outline-2 outline-primary/45 outline-dashed [&>*]:opacity-0",
      )}
      onClick={(e) => {
        if (!onSelect) return;
        e.stopPropagation();
        onSelect(task, e);
      }}
      onDoubleClick={(e) => {
        if (!onOpen) return;
        e.stopPropagation();
        onOpen(task);
      }}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(task, e);
      }}
      {...attributes}
      {...listeners}
    >
      <TaskCardBody task={task} selected={selected ?? false} rank={rank} onGoalStep={onGoalStep} />
    </div>
  );
}

export const SortableTaskCard = memo(SortableTaskCardInner);
