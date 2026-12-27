import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

const HOLD_MS = 350;
const MOVE_TOLERANCE = 10;

export function useMediaHold() {
  const [holding, setHolding] = useState(false);
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    cancel: () => void;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const suppressTap = useRef(false);

  const finish = useCallback(() => {
    if (!press.current) return;
    window.removeEventListener("blur", press.current.cancel);
    clearTimeout(press.current.timer);
    press.current = null;
    setHolding(false);
  }, []);

  useEffect(() => finish, [finish]);

  function start(event: PointerEvent<HTMLElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    finish();
    suppressTap.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    window.addEventListener("blur", finish);
    press.current = {
      cancel: finish,
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        suppressTap.current = true;
        setHolding(true);
      }, HOLD_MS),
    };
  }

  function move(event: PointerEvent<HTMLElement>) {
    const origin = press.current;
    if (!origin || origin.id !== event.pointerId) return;
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_TOLERANCE) {
      suppressTap.current = true;
      finish();
    }
  }

  function end(event: PointerEvent<HTMLElement>) {
    if (press.current?.id === event.pointerId) finish();
  }

  return {
    holding,
    suppressTap,
    handlers: {
      onPointerDown: start,
      onPointerMove: move,
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
    },
  };
}
