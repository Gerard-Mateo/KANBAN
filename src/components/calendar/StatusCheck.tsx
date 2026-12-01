import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ColumnId } from "@/lib/kanban-data";

const SPARKS = 10;
const BURST_MS = 700;

/** Casilla redonda en el color del tipo, como los estados de Linear: vacía es
 * Por hacer, media llena es En progreso y llena con ✓ es Hecha. Con `onToggle`
 * es un botón: el ✓ se insinúa siempre para que se vea que se puede marcar,
 * brilla al pasar por encima de la barra y al marcarla hace "pop" con una
 * onda y chispas. */
export function StatusCheck({
  col,
  accent,
  size = 13,
  onToggle,
}: {
  col: ColumnId;
  accent: string;
  size?: number;
  onToggle?: (() => void) | undefined;
}) {
  const done = col === "done";
  const [pop, setPop] = useState(0);
  const [justDone, setJustDone] = useState(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const interactive = !!onToggle;
  const ring = size >= 16 ? 2 : 1.5;
  const style: CSSProperties & Record<"--check-accent" | "--check-ring", string> = {
    "--check-accent": accent,
    "--check-ring": `${ring}px`,
    width: size,
    height: size,
    // En el botón el aro lo pone la clase, para que el hover pueda sumarle brillo.
    ...(interactive ? {} : { boxShadow: `inset 0 0 0 ${ring}px ${accent}` }),
    backgroundColor: done
      ? accent
      : interactive
        ? `color-mix(in oklch, ${accent} 16%, transparent)`
        : "transparent",
  };

  const inner = (
    <>
      {col === "doing" && (
        <span
          aria-hidden
          className="absolute rounded-full"
          style={{
            inset: size >= 16 ? 4 : 2.5,
            background: `conic-gradient(${accent} 0 50%, transparent 50% 100%)`,
          }}
        />
      )}
      <Check
        aria-hidden
        strokeWidth={3.5}
        className={cn(
          "relative size-[72%] transition-[opacity,transform] duration-150",
          done
            ? "scale-100 opacity-100"
            : interactive
              ? // El ✓ se insinúa: así se entiende que es una casilla para marcar.
                cn(
                  "group-hover/check:scale-110 group-hover/check:opacity-100",
                  // En progreso ya se ve medio llena: el ✓ solo aparece al pasar.
                  col === "doing" ? "scale-50 opacity-0" : "scale-90 opacity-45",
                )
              : "scale-50 opacity-0",
          justDone && "status-check-draw",
        )}
        style={{ color: done ? "var(--background)" : accent }}
      />
    </>
  );
  const base =
    "relative grid shrink-0 place-items-center rounded-full transition-[background-color,box-shadow,transform] duration-200";
  if (!onToggle) {
    return (
      <span aria-hidden className={base} style={style}>
        {inner}
      </span>
    );
  }

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  function toggle(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    setPop((n) => n + 1);
    if (!done) {
      // Onda y chispas sobre la página: no las recorta la barra y siguen
      // aunque la tarjeta salte al grupo de hechas y se vuelva a montar.
      const r = e.currentTarget.getBoundingClientRect();
      spawnBurst(r.left + r.width / 2, r.top + r.height / 2, size, accent);
      setJustDone(true);
      timers.current.push(setTimeout(() => setJustDone(false), BURST_MS));
    }
    onToggle?.();
  }

  return (
    <>
      <button
        key={pop}
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? "Marcar como pendiente" : "Marcar como hecha"}
        title={done ? "Hecha · clic para devolverla" : "Clic para marcarla como hecha"}
        onPointerDown={stop}
        onMouseDown={stop}
        onKeyDown={stop}
        onDoubleClick={stop}
        onClick={toggle}
        className={cn(
          base,
          // Zona de clic más grande que el círculo.
          "group/check status-check-hint cursor-pointer shadow-[inset_0_0_0_var(--check-ring)_var(--check-accent)] outline-none before:absolute before:-inset-2 before:content-['']",
          "hover:scale-[1.18] focus-visible:ring-2 focus-visible:ring-primary active:scale-90",
          !done &&
            "hover:shadow-[inset_0_0_0_var(--check-ring)_var(--check-accent),0_0_0_3px_color-mix(in_oklch,var(--check-accent)_35%,transparent),0_0_12px_var(--check-accent)]",
          pop > 0 && "status-check-pop",
        )}
        style={style}
      >
        {inner}
      </button>
    </>
  );
}

function spawnBurst(x: number, y: number, size: number, accent: string) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: `${x}px`,
    top: `${y}px`,
    width: "0",
    height: "0",
    zIndex: "100",
    pointerEvents: "none",
  });
  const ring = document.createElement("span");
  ring.className = "status-check-ring absolute top-0 left-0 rounded-full";
  Object.assign(ring.style, {
    width: `${size}px`,
    height: `${size}px`,
    boxShadow: `0 0 0 2.5px ${accent}, 0 0 14px ${accent}`,
  });
  host.appendChild(ring);
  const dist = size * 1.9 + 10;
  for (let i = 0; i < SPARKS; i++) {
    const big = i % 2 === 0;
    const spark = document.createElement("span");
    spark.className = "status-check-spark absolute top-0 left-0 rounded-full";
    Object.assign(spark.style, {
      width: `${big ? 5 : 3.5}px`,
      height: `${big ? 5 : 3.5}px`,
      background: big ? accent : "white",
      boxShadow: `0 0 6px ${accent}`,
    });
    spark.style.setProperty("--spark-angle", `${(360 / SPARKS) * i + 8}deg`);
    spark.style.setProperty("--spark-dist", `${big ? dist : dist * 0.75}px`);
    host.appendChild(spark);
  }
  document.body.appendChild(host);
  setTimeout(() => host.remove(), BURST_MS);
}
