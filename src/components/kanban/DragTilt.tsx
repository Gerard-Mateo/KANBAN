import { useEffect, useRef, type ReactNode } from "react";

/** Máxima inclinación (grados) y cuánto se inclina por px/ms de velocidad. */
const MAX_TILT = 6;
const TILT_PER_SPEED = 7;
const LIFT_SCALE = 1.035;

/** Envuelve lo que se ve "en vuelo" al arrastrar: se levanta un poco al
 * agarrarlo y se inclina con la velocidad horizontal del ratón, con un muelle
 * (como una tarjeta física colgando del puntero). Al soltar vuelve recta. */
export function DragTilt({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let lastX: number | null = null;
    let lastT = 0;
    let target = 0;
    let rot = 0;
    let vel = 0;
    let scale = 1;
    let scaleTarget = LIFT_SCALE;
    let frame = 0;

    const onMove = (e: PointerEvent) => {
      const now = performance.now();
      if (lastX !== null) {
        const dt = Math.max(8, now - lastT);
        const speed = (e.clientX - lastX) / dt;
        target = Math.max(-MAX_TILT, Math.min(MAX_TILT, speed * TILT_PER_SPEED));
      }
      lastX = e.clientX;
      lastT = now;
    };
    const onUp = () => {
      target = 0;
      scaleTarget = 1;
    };
    // Muelle amortiguado: sigue al objetivo con un pequeño rebote, y el
    // objetivo se relaja a 0 en cuanto el ratón se para.
    const tick = () => {
      vel = (vel + (target - rot) * 0.16) * 0.74;
      rot += vel;
      scale += (scaleTarget - scale) * 0.22;
      target *= 0.9;
      el.style.transform = `rotate(${rot.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  return (
    <div ref={ref} style={{ transformOrigin: "50% 30%", willChange: "transform" }}>
      {children}
    </div>
  );
}
