import type { Directive } from 'vue';

// `v-tooltip="'Sync now'"` names a control that shows only an icon: a small
// label beside it, after a short pause on hover or at once on keyboard focus,
// kept inside the window. One tooltip element serves the whole window. The
// control keeps its own accessible name (aria-label or hidden text); the
// tooltip is read as its description only when it says more than the name.
// Used instead of `title`, whose native tooltip is slow, unstyled, and can
// appear away from the control. `v-tooltip.truncated` is for text that may
// be cut short (a long title in a list): shown only when it is.

const SHOW_DELAY_MS = 400;
const GAP_PX = 6;
const EDGE_PX = 8;

let tip: HTMLDivElement | null = null;
let owner: HTMLElement | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const texts = new WeakMap<HTMLElement, string>();
const onlyWhenTruncated = new WeakSet<HTMLElement>();

/** True when the element, or any text inside it, is cut short. */
function isTruncated(element: HTMLElement): boolean {
  return [element, ...element.querySelectorAll<HTMLElement>('*')].some(
    (node) => node.scrollWidth > node.clientWidth + 1,
  );
}

function tooltipElement(): HTMLDivElement {
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'app-tooltip';
    tip.className = 'tooltip';
    tip.setAttribute('role', 'tooltip');
    document.body.append(tip);
    // Anything that moves the control moves it out from under its label.
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
  }
  return tip;
}

function accessibleName(element: HTMLElement): string {
  return (
    element.getAttribute('aria-label') ??
    element.textContent ??
    ''
  ).trim();
}

function place(element: HTMLElement, box: HTMLDivElement): void {
  const target = element.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = box;
  // Below the control, or above it when the window ends first.
  const below = target.bottom + GAP_PX;
  const top =
    below + height <= window.innerHeight - EDGE_PX
      ? below
      : target.top - GAP_PX - height;
  const centred = target.left + target.width / 2 - width / 2;
  const left = Math.min(
    Math.max(centred, EDGE_PX),
    window.innerWidth - EDGE_PX - width,
  );
  box.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
}

function show(element: HTMLElement): void {
  const text = texts.get(element);
  if (!text || !element.isConnected) return;
  if (onlyWhenTruncated.has(element) && !isTruncated(element)) return;
  const box = tooltipElement();
  box.textContent = text;
  box.classList.add('is-shown');
  place(element, box);
  owner = element;
  if (text !== accessibleName(element)) {
    element.setAttribute('aria-describedby', box.id);
  }
}

function hide(): void {
  clearTimeout(timer);
  timer = undefined;
  owner?.removeAttribute('aria-describedby');
  owner = null;
  tip?.classList.remove('is-shown');
}

function onEnter(event: Event): void {
  const element = event.currentTarget as HTMLElement;
  clearTimeout(timer);
  timer = setTimeout(() => show(element), SHOW_DELAY_MS);
}

function onFocus(event: FocusEvent): void {
  const element = event.currentTarget as HTMLElement;
  // Keyboard focus only: a click focuses too, and needs no label.
  if (element.matches(':focus-visible')) show(element);
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Escape') hide();
}

export const vTooltip: Directive<HTMLElement, string> = {
  mounted(element, { value, modifiers }) {
    texts.set(element, value);
    if (modifiers.truncated) onlyWhenTruncated.add(element);
    element.addEventListener('pointerenter', onEnter);
    element.addEventListener('pointerleave', hide);
    element.addEventListener('pointerdown', hide);
    element.addEventListener('focus', onFocus);
    element.addEventListener('blur', hide);
    element.addEventListener('keydown', onKey);
  },
  updated(element, { value }) {
    texts.set(element, value);
    if (owner === element && tip) {
      tip.textContent = value;
      place(element, tip);
    }
  },
  unmounted(element) {
    if (owner === element) hide();
    element.removeEventListener('pointerenter', onEnter);
    element.removeEventListener('pointerleave', hide);
    element.removeEventListener('pointerdown', hide);
    element.removeEventListener('focus', onFocus);
    element.removeEventListener('blur', hide);
    element.removeEventListener('keydown', onKey);
  },
};
