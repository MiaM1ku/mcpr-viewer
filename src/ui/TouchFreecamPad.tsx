import React, { useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

interface TouchFreecamPadProps {
  onMove: (forward: number, right: number, up: number) => void;
}

const MAX_RADIUS = 34;

/**
 * Translucent two-thumb Freecam flight controller for phones & tablets:
 * - Left: circular thumbstick (forward/back + strafe)
 * - Right: altitude up/down hold buttons
 * Drag anywhere else on the canvas to look around.
 */
export const TouchFreecamPad: React.FC<TouchFreecamPadProps> = ({ onMove }) => {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const stickIdRef = useRef<number | null>(null);
  const vecRef = useRef({ forward: 0, right: 0, up: 0 });
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const emit = () => {
    onMove(vecRef.current.forward, vecRef.current.right, vecRef.current.up);
  };

  const updateStickFromPoint = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > MAX_RADIUS) {
      dx = (dx / len) * MAX_RADIUS;
      dy = (dy / len) * MAX_RADIUS;
    }
    setKnob({ x: dx, y: dy });
    vecRef.current.right = dx / MAX_RADIUS;
    vecRef.current.forward = -dy / MAX_RADIUS;
    emit();
  };

  const resetStick = () => {
    stickIdRef.current = null;
    setKnob({ x: 0, y: 0 });
    vecRef.current.forward = 0;
    vecRef.current.right = 0;
    emit();
  };

  const setUp = (val: number) => {
    vecRef.current.up = val;
    emit();
  };

  return (
    <>
      {/* Left virtual thumbstick */}
      <div
        ref={baseRef}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          stickIdRef.current = e.pointerId;
          updateStickFromPoint(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (stickIdRef.current !== e.pointerId) return;
          e.stopPropagation();
          updateStickFromPoint(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (stickIdRef.current !== e.pointerId) return;
          e.stopPropagation();
          resetStick();
        }}
        onPointerCancel={resetStick}
        className="pointer-events-auto relative flex h-24 w-24 touch-none items-center justify-center rounded-full border border-white/20 bg-slate-950/55 backdrop-blur-sm"
      >
        <div
          className="h-10 w-10 rounded-full border border-amber-300/70 bg-amber-400/50 shadow-lg"
          style={{
            transform: `translate(${knob.x}px, ${knob.y}px)`,
          }}
        />
      </div>

      {/* Right Up / Down flight buttons */}
      <div className="pointer-events-auto flex flex-col gap-2">
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setUp(1);
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            setUp(0);
          }}
          onPointerCancel={() => setUp(0)}
          aria-label="Fly up"
          className="flex h-11 w-11 touch-none items-center justify-center rounded-full border border-white/20 bg-slate-950/65 text-amber-300 active:bg-amber-500/35 backdrop-blur-sm"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
        <button
          type="button"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setUp(-1);
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            setUp(0);
          }}
          onPointerCancel={() => setUp(0)}
          aria-label="Fly down"
          className="flex h-11 w-11 touch-none items-center justify-center rounded-full border border-white/20 bg-slate-950/65 text-amber-300 active:bg-amber-500/35 backdrop-blur-sm"
        >
          <ArrowDown className="h-5 w-5" />
        </button>
      </div>
    </>
  );
};
