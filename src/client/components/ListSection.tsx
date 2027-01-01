import { createEffect, For } from "solid-js";
import { t } from "../i18n";
import type { JSX } from "@solidjs/web";

interface Props<T extends { id: string }> {
  title: string;
  items: T[];
  selected: string | null;
  onSelect: (id: string) => void;
  label: (item: T) => JSX.Element;
  /** Draw each item as a box, for labels of several lines. */
  boxed?: boolean;
  extra?: (item: T) => JSX.Element;
}

export function ListSection<T extends { id: string }>(props: Props<T>) {
  let list: HTMLUListElement | undefined;
  // Bring an item selected elsewhere (the graph, a link, the URL) into view.
  createEffect(
    () => props.items.find((item) => item.id === props.selected),
    (item) => {
      if (item) list?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    },
  );

  return (
    <section class={["list-section", { boxed: !!props.boxed }]}>
      <h3>
        {props.title} <span class="muted">({props.items.length})</span>
      </h3>
      <ul ref={(el) => (list = el)}>
        <For each={props.items} fallback={<li class="muted">{t.lists.none}</li>}>
          {(item) => (
            <li>
              <button
                type="button"
                class={{ active: props.selected === item.id }}
                aria-current={props.selected === item.id ? "true" : undefined}
                onClick={() => props.onSelect(item.id)}
              >
                {props.label(item)}
              </button>
              {props.extra?.(item)}
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}
