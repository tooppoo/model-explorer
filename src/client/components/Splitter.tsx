import { createSignal } from "solid-js";
import { t } from "../i18n";

export const DETAIL_WIDTH = 440;
const MIN_WIDTH = 320;
const MAX_SHARE = 0.7;
const KEY_STEP = 24;

const clamp = (w: number) => Math.round(Math.min(Math.max(w, MIN_WIDTH), Math.max(MIN_WIDTH, window.innerWidth * MAX_SHARE)));

/**
 * The divider between the graph and the detail pane. Dragging it, or the arrow keys, resizes the pane;
 * a double click restores the default. The width lives in the app's --detail-width, so it survives view switches.
 */
export function Splitter() {
  let el: HTMLDivElement | undefined;
  const app = () => el?.closest<HTMLElement>(".app");
  const stored = () => Number.parseFloat(app()?.style.getPropertyValue("--detail-width") ?? "") || DETAIL_WIDTH;
  const [width, setWidth] = createSignal(DETAIL_WIDTH);
  const apply = (w: number) => {
    const next = clamp(w);
    app()?.style.setProperty("--detail-width", `${next}px`);
    setWidth(next);
  };
  const [dragging, setDragging] = createSignal(false);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !el) return;
    el.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    const right = el?.parentElement?.getBoundingClientRect().right;
    if (dragging() && right !== undefined) apply(right - e.clientX);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const delta = e.key === "ArrowLeft" ? KEY_STEP : e.key === "ArrowRight" ? -KEY_STEP : 0;
    if (!delta) return;
    e.preventDefault();
    apply(stored() + delta);
  };

  return (
    <div
      ref={(node) => {
        el = node;
        queueMicrotask(() => setWidth(stored()));
      }}
      class={{ splitter: true, dragging: dragging() }}
      role="separator"
      aria-orientation="vertical"
      aria-label={t.detail.resize}
      aria-valuenow={width()}
      aria-valuemin={MIN_WIDTH}
      tabindex="0"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onDblClick={() => apply(DETAIL_WIDTH)}
      onKeyDown={onKeyDown}
    />
  );
}
