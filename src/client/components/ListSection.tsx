import { For } from "solid-js";
import { t } from "../i18n";
import type { JSX } from "@solidjs/web";

interface Props<T extends { id: string }> {
  title: string;
  items: T[];
  selected: string | null;
  onSelect: (id: string) => void;
  label: (item: T) => string;
  extra?: (item: T) => JSX.Element;
}

export function ListSection<T extends { id: string }>(props: Props<T>) {
  return (
    <section class="list-section">
      <h3>
        {props.title} <span class="muted">({props.items.length})</span>
      </h3>
      <ul>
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
