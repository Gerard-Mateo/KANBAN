import { closestCenter, pointerWithin, type CollisionDetection } from "@dnd-kit/core";
import type { OccDrag } from "./DayView";

/** Ids de los destinos del calendario (días, tarjetas del día y el tablero
 * entero como zona de "quitar del calendario"). */
export const isCalendarDropId = (id: string) =>
  id === "pool" || id.startsWith("day:") || id.startsWith("occ:") || id.startsWith("strip");

/** ¿Lo que se arrastra es algo del calendario (barra o tarjeta del día)? */
export const isCalendarDrag = (data: unknown) =>
  !!data && typeof data === "object" && "kind" in data;

/** Colisiones cuando se arrastra algo del calendario: solo cuentan sus destinos.
 * Las tarjetas del día son destino (para reordenarlas) solo cuando se arrastra
 * otra tarjeta de su mismo día y grupo; sobre la tira de la semana o el tablero
 * de abajo mandan esos. */
export const calendarCollision: CollisionDetection = (args) => {
  const data = args.active.data.current as Partial<OccDrag> | undefined;
  const hits = pointerWithin({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => isCalendarDropId(String(c.id))),
  }).filter((h) => !String(h.id).startsWith("occ:"));
  if (data?.kind !== "occ") return hits;
  const home = `day:${data.day}`;
  const elsewhere = hits.filter((h) => h.id !== home);
  if (elsewhere.length > 0) return elsewhere;
  if (!hits.some((h) => h.id === home)) return [];
  const group = args.droppableContainers.filter((c) => {
    const d = c.data.current as Partial<OccDrag> | undefined;
    return d?.kind === "occ" && d.group === data.group;
  });
  return closestCenter({ ...args, droppableContainers: group });
};
