import { memo, useEffect, useState, type MutableRefObject, type ReactNode } from "react";
import {
  defaultDropAnimationSideEffects,
  DragOverlay,
  useDndContext,
  type DropAnimation,
} from "@dnd-kit/core";
import { COLUMNS, type BoardState, type Task } from "@/lib/kanban-data";
import { TaskCardBody } from "./TaskCard";
import { DragTilt } from "./DragTilt";

// Aterrizaje de la tarjeta en su hueco al soltarla: corto y sin rebote.
const DROP_ANIMATION: DropAnimation = {
  duration: 180,
  easing: "cubic-bezier(0.25, 1, 0.5, 1)",
  sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: "0" } } }),
};

/** Lo que se ve "en vuelo" al arrastrar. Vive aparte del tablero a propósito:
 * así agarrar y soltar solo repintan esto, no el tablero entero. */
export const BoardDragOverlay = memo(function BoardDragOverlay({
  board,
  selected,
  ranks,
  overlayApi,
  dropSlide,
}: {
  board: BoardState;
  selected: Set<string>;
  ranks: Map<string, number>;
  /** El calendario deja aquí lo suyo (barras, tarjetas del día). */
  overlayApi: MutableRefObject<((node: ReactNode) => void) | null>;
  /** Si la tarjeta que se suelta debe aterrizar animada en su hueco. */
  dropSlide: MutableRefObject<boolean>;
}) {
  const { active } = useDndContext();
  const [calOverlay, setCalOverlay] = useState<ReactNode>(null);
  useEffect(() => {
    overlayApi.current = setCalOverlay;
    return () => {
      overlayApi.current = null;
    };
  }, [overlayApi]);

  const id = active ? String(active.id) : null;
  let activeTask: Task | undefined;
  if (id) for (const c of COLUMNS) activeTask ??= board[c.id].find((t) => t.id === id);

  return (
    <DragOverlay
      dropAnimation={dropSlide.current ? DROP_ANIMATION : null}
      style={{ willChange: "transform" }}
    >
      {activeTask ? (
        <DragTilt>
          <CardStack
            task={activeTask}
            rank={ranks.get(activeTask.id)}
            groupSize={selected.has(activeTask.id) && selected.size > 1 ? selected.size : 1}
          />
        </DragTilt>
      ) : calOverlay ? (
        <DragTilt>{calOverlay}</DragTilt>
      ) : null}
    </DragOverlay>
  );
});

/** La tarjeta arrastrada; el resto del grupo viaja apilado debajo. */
const CardStack = memo(function CardStack({
  task,
  rank,
  groupSize,
}: {
  task: Task;
  rank: number | undefined;
  groupSize: number;
}) {
  const layers = Math.min(groupSize - 1, 3);
  return (
    <div className="relative w-[320px] cursor-grabbing">
      {Array.from({ length: layers }, (_, i) => layers - i).map((depth) => (
        <div
          key={depth}
          aria-hidden
          className="absolute inset-0 rounded-lg border border-primary/40 bg-card shadow-sm"
          style={{
            transform: `translate(${depth * 4}px, ${depth * 4}px) rotate(${depth * 0.6}deg)`,
            opacity: 1 - depth * 0.18,
          }}
        />
      ))}
      <div className="relative">
        <TaskCardBody task={task} rank={rank} dragging />
      </div>
      {groupSize > 1 && (
        <div className="absolute -top-2 -left-2 z-10 grid size-6 place-items-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground shadow-sm">
          {groupSize}
        </div>
      )}
    </div>
  );
});
