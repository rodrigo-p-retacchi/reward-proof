import { el } from "./dom.js";
import { dayText, holderName, lovelaceTip, slotTip, windowDays } from "./lab-format.js";
import type { EventKind, PositionEvent, Scenario } from "./scenario-engine.js";

const KINDS: EventKind[] = ["mint", "burn", "transfer"];
const MAX_HOLDERS = 500;
const MAX_EVENTS = 500;

function markerText(event: PositionEvent): string {
  if (event.kind === "mint") return `+${event.quantity}`;
  if (event.kind === "burn") return `−${event.quantity}`;
  return `→${event.quantity}`;
}

function describe(event: PositionEvent, end: number): string {
  const who = holderName(event.holder);
  const what =
    event.kind === "mint"
      ? `mints ${event.quantity} LP`
      : event.kind === "burn"
        ? `burns ${event.quantity} LP`
        : `sends ${event.quantity} LP to ${holderName(event.receiver)}`;
  return `${who} ${what} on ${dayText(event.slot, end)}`;
}

/**
 * Edit the LP events of a simulated campaign: one shared timeline per holder
 * with a marker per event. Drag a marker (or use the arrow keys) to move it;
 * select it to edit its type, amount and holders below the tracks.
 */
export function builder(model: Scenario, changed: () => void) {
  let selected = model.events.length > 0 ? 0 : -1;
  const panel = el("section", { className: "lab-builder" });
  const tracks = el("div", { className: "builder-tracks" });
  const editor = el("div", { className: "event-editor" });

  function numberField(label: string, value: string, attrs: Partial<HTMLInputElement>, apply: (input: HTMLInputElement) => boolean) {
    const input = el("input", { type: "number", value, className: "lab-field", ...attrs });
    input.oninput = () => {
      if (input.checkValidity() && Number.isFinite(input.valueAsNumber) && apply(input)) changed();
    };
    return { input, label: el("label", { className: "lab-label" }, [el("span", { textContent: label }), input]) };
  }

  function holderSelect(value: number, aria: string, apply: (n: number) => void): HTMLSelectElement {
    const select = el(
      "select",
      { className: "lab-select", ariaLabel: aria },
      Array.from({ length: model.holders }, (_, i) => el("option", { value: String(i), textContent: holderName(i), selected: i === value })),
    );
    select.onchange = () => {
      apply(Number(select.value));
      drawTracks();
      changed();
    };
    return select;
  }

  // Markers sit inside a padded lane so day 1 and the last day stay in the track.
  const LANE_PAD = 24;
  function percentOf(slot: number): string {
    const ratio = model.end === 0 ? 0 : slot / model.end;
    return `calc(${LANE_PAD}px + (100% - ${2 * LANE_PAD}px) * ${ratio})`;
  }

  function slotAt(track: HTMLElement, clientX: number): number {
    const rect = track.getBoundingClientRect();
    const lane = rect.width - 2 * LANE_PAD;
    if (lane <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left - LANE_PAD) / lane));
    return Math.round(ratio * model.end);
  }

  function moveEvent(index: number, slot: number) {
    const event = model.events[index]!;
    const next = Math.min(model.end, Math.max(0, slot));
    if (next === event.slot) return;
    event.slot = next;
    positionMarkers();
    drawEditor();
    changed();
  }

  const markers: HTMLButtonElement[] = [];

  function positionMarkers() {
    markers.forEach((marker, index) => {
      const event = model.events[index];
      if (!event) return;
      marker.style.left = percentOf(event.slot);
      marker.title = `${describe(event, model.end)} (${slotTip(event.slot)})`;
      marker.setAttribute("aria-label", `${describe(event, model.end)}. Arrow keys move it one day, Shift moves ten.`);
    });
    for (const ghost of tracks.querySelectorAll<HTMLElement>(".marker-ghost")) {
      const event = model.events[Number(ghost.dataset.event)];
      if (event) ghost.style.left = percentOf(event.slot);
    }
  }

  function drawTracks() {
    markers.length = 0;
    const rows = Array.from({ length: model.holders }, (_, holder) => {
      const track = el("div", { className: "track" });
      track.dataset.holder = String(holder);
      return { holder, track };
    });
    model.events.forEach((event, index) => {
      const row = rows[event.holder];
      const marker = el("button", { type: "button", className: `marker ${event.kind}${index === selected ? " selected" : ""}`, textContent: markerText(event) });
      marker.dataset.event = String(index);
      marker.setAttribute("aria-pressed", String(index === selected));
      marker.onpointerdown = (e: PointerEvent) => {
        select(index);
        if (!row) return;
        marker.setPointerCapture?.(e.pointerId);
        marker.classList.add("dragging");
        const onMove = (m: PointerEvent) => moveEvent(index, slotAt(row.track, m.clientX));
        const onUp = () => {
          marker.classList.remove("dragging");
          marker.removeEventListener("pointermove", onMove);
          marker.removeEventListener("pointerup", onUp);
          marker.removeEventListener("pointercancel", onUp);
        };
        marker.addEventListener("pointermove", onMove);
        marker.addEventListener("pointerup", onUp);
        marker.addEventListener("pointercancel", onUp);
      };
      marker.onclick = () => select(index);
      marker.onkeydown = (e: KeyboardEvent) => {
        const step = e.shiftKey ? 10 : 1;
        const current = model.events[index]!.slot;
        const target =
          e.key === "ArrowLeft" ? current - step : e.key === "ArrowRight" ? current + step : e.key === "Home" ? 0 : e.key === "End" ? model.end : null;
        if (target === null) return;
        e.preventDefault();
        select(index);
        moveEvent(index, target);
      };
      markers.push(marker);
      row?.track.append(marker);
      if (event.kind === "transfer" && rows[event.receiver]) {
        const ghost = el("span", { className: "marker-ghost", textContent: `←${event.quantity}`, ariaHidden: "true" });
        ghost.dataset.event = String(index);
        rows[event.receiver]!.track.append(ghost);
      }
    });
    tracks.replaceChildren(
      ...rows.slice(0, 50).map(({ holder, track }) =>
        el("div", { className: "track-row" }, [el("span", { className: "track-name", textContent: holderName(holder) }), track]),
      ),
      ...(model.holders > 50 ? [el("p", { className: "hint", textContent: `${model.holders - 50} more holders are not drawn.` })] : []),
      el("div", { className: "track-axis", ariaHidden: "true" }, [
        el("span"),
        el("span", { className: "axis-line" }, [
          el("span", { textContent: "day 1" }),
          el("span", { textContent: `day ${windowDays(model.end)}` }),
        ]),
      ]),
    );
    positionMarkers();
  }

  function select(index: number) {
    if (selected === index) return;
    selected = index;
    markers.forEach((marker, i) => {
      marker.classList.toggle("selected", i === index);
      marker.setAttribute("aria-pressed", String(i === index));
    });
    drawEditor();
  }

  function drawEditor() {
    const event = model.events[selected];
    if (!event) {
      editor.replaceChildren(el("p", { className: "hint", textContent: "Select a marker to edit it, or add an event." }));
      return;
    }
    const kinds = el(
      "div",
      { className: "segmented", role: "radiogroup", ariaLabel: "Event type" },
      KINDS.map((kind) => {
        const option = el("button", { type: "button", className: kind === event.kind ? "on" : "", textContent: kind });
        option.setAttribute("role", "radio");
        option.setAttribute("aria-checked", String(kind === event.kind));
        option.onclick = () => {
          if (event.kind === kind) return;
          event.kind = kind;
          drawTracks();
          drawEditor();
          changed();
        };
        return option;
      }),
    );
    const from = el("label", { className: "lab-label" }, [
      el("span", { textContent: event.kind === "transfer" ? "From" : "Holder" }),
      holderSelect(event.holder, "Holder", (n) => (event.holder = n)),
    ]);
    const to = el("label", { className: "lab-label" }, [el("span", { textContent: "To" }), holderSelect(event.receiver, "Recipient holder", (n) => (event.receiver = n))]);
    to.hidden = event.kind !== "transfer";
    const lp = numberField("LP", String(event.quantity), { min: "1", max: "1000000", step: "1" }, (input) => {
      if (!Number.isSafeInteger(input.valueAsNumber)) return false;
      event.quantity = input.valueAsNumber;
      const marker = markers[selected];
      if (marker) marker.textContent = markerText(event);
      positionMarkers();
      return true;
    });
    const dayOut = el("output", { className: "day-out", textContent: dayText(event.slot, model.end), title: slotTip(event.slot) });
    const slider = el("input", { type: "range", min: "0", max: String(model.end), value: String(event.slot), className: "lab-range" });
    slider.setAttribute("aria-label", `Day of event ${selected + 1}`);
    slider.setAttribute("aria-valuetext", dayText(event.slot, model.end));
    slider.oninput = () => {
      event.slot = Number(slider.value);
      dayOut.textContent = dayText(event.slot, model.end);
      dayOut.title = slotTip(event.slot);
      slider.setAttribute("aria-valuetext", dayText(event.slot, model.end));
      positionMarkers();
      changed();
    };
    const remove = el("button", { type: "button", className: "btn secondary small", textContent: "Remove event" });
    remove.onclick = () => {
      model.events.splice(selected, 1);
      selected = Math.min(selected, model.events.length - 1);
      drawTracks();
      drawEditor();
      changed();
    };
    editor.replaceChildren(
      el("div", { className: "editor-title" }, [el("span", { className: "label", textContent: `Event ${selected + 1} of ${model.events.length}` }), remove]),
      el("div", { className: "editor-grid" }, [
        kinds,
        from,
        to,
        lp.label,
        el("label", { className: "lab-label day" }, [el("span", {}, ["When: ", dayOut]), slider]),
      ]),
    );
  }

  const budget = numberField("Budget (ADA)", String(model.budget / 1_000_000), { min: "0.000001", step: "any" }, (input) => {
    const lovelace = Math.round(input.valueAsNumber * 1_000_000);
    if (!Number.isSafeInteger(lovelace) || lovelace < 1) return false;
    model.budget = lovelace;
    input.title = lovelaceTip(lovelace);
    return true;
  });
  budget.input.title = lovelaceTip(model.budget);
  const days = numberField("Window (days)", String(windowDays(model.end)), { min: "2", max: "1000001", step: "1" }, (input) => {
    if (!Number.isSafeInteger(input.valueAsNumber) || input.valueAsNumber < 2) return false;
    model.end = input.valueAsNumber - 1;
    for (const event of model.events) event.slot = Math.min(model.end, event.slot);
    days.input.title = `slots 0 to ${model.end}`;
    drawTracks();
    drawEditor();
    return true;
  });
  days.input.title = `slots 0 to ${model.end}`;

  const addHolder = el("button", { type: "button", className: "btn secondary small", textContent: "Add holder" });
  addHolder.onclick = () => {
    if (model.holders >= MAX_HOLDERS) return;
    model.holders++;
    drawTracks();
    drawEditor();
    changed();
  };
  const addEvent = el("button", { type: "button", className: "btn secondary small", textContent: "Add event" });
  addEvent.onclick = () => {
    if (model.events.length >= MAX_EVENTS) return;
    const holder = model.events[selected]?.holder ?? model.holders - 1;
    model.events.push({ kind: "mint", holder, receiver: holder === 0 ? Math.min(1, model.holders - 1) : 0, quantity: 100, slot: 0 });
    selected = model.events.length - 1;
    drawTracks();
    drawEditor();
    changed();
  };

  panel.append(
    el("div", { className: "builder-head" }, [
      el("h2", { textContent: "Build a split" }),
      el("div", { className: "builder-actions" }, [addHolder, addEvent]),
    ]),
    el("div", { className: "builder-terms" }, [budget.label, days.label]),
    tracks,
    editor,
  );
  drawTracks();
  drawEditor();
  return panel;
}

