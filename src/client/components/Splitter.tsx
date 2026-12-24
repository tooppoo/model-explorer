import { createSignal } from "solid-js";
import { t } from "../i18n";

const KEY_STEP = 24;

/** How each resizable pane is sized: its CSS variable, default and limits, and which side of the divider it lies on. */
const PANES = {
  sidebar: { variable: "--sidebar-width", initial: 280, min: 200, maxShare: 0.5, side: "left", label: () => t.lists.resize },
  detail: { variable: "--detail-width", initial: 440, min: 320, maxShare: 0.7, side: "right", label: () => t.detail.resize },
} as const;

export type Pane = keyof typeof PANES;

/** The default width of a pane, in pixels. */
export const paneWidth = (pane: Pane): number => PANES[pane].initial;

/**
 * The divider beside a pane. Dragging it, or the arrow keys, resizes the pane; a double click restores
 * the default. The width lives in a CSS variable on the app element, so it survives view switches.
 */
export function Splitter(props: { pane: Pane }) {
  const cfg = PANES[props.pane];
  let el: HTMLDivElement | undefined;
  const app = () => el?.closest<HTMLElement>(".app");
  const stored = () => Number.parseFloat(app()?.style.getPropertyValue(cfg.variable) ?? "") || cfg.initial;
  const clamp = (w: number) => Math.round(Math.min(Math.max(w, cfg.min), Math.max(cfg.min, window.innerWidth * cfg.maxShare)));
  const [width, setWidth] = createSignal<number>(cfg.initial);
  const apply = (w: number) => {
    const next = clamp(w);
    app()?.style.setProperty(cfg.variable, `${next}px`);
    setWidth(next);
  };
  const [dragging, setDragging] = createSignal(false);

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !el) return;
    el.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent) => {
    const box = el?.parentElement?.getBoundingClientRect();
    if (!dragging() || !box) return;
    apply(cfg.side === "left" ? e.clientX - box.left : box.right - e.clientX);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Arrow keys move the divider; the pane grows when it moves away from the pane's side.
    const toward = e.key === "ArrowLeft" ? "left" : e.key === "ArrowRight" ? "right" : null;
    if (!toward) return;
    e.preventDefault();
    apply(stored() + (toward === cfg.side ? -KEY_STEP : KEY_STEP));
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
      aria-label={cfg.label()}
      aria-valuenow={width()}
      aria-valuemin={cfg.min}
      tabindex="0"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onDblClick={() => apply(cfg.initial)}
      onKeyDown={onKeyDown}
    />
  );
}
