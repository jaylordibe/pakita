/** What a key does while a presentation is live. */
export type PresenterAction =
  | 'next'
  | 'previous'
  | 'toggleBlackout'
  | 'toggleTextHidden';

const ACTIONS: Readonly<Record<string, PresenterAction>> = {
  ArrowRight: 'next',
  ArrowDown: 'next',
  PageDown: 'next',
  ' ': 'next',
  ArrowLeft: 'previous',
  ArrowUp: 'previous',
  PageUp: 'previous',
  b: 'toggleBlackout',
  B: 'toggleBlackout',
  '.': 'toggleBlackout',
  t: 'toggleTextHidden',
  T: 'toggleTextHidden',
};

// The inputs that take no typing: a slider or a color swatch left focused
// after a click must not swallow the next slide.
const INPUTS_WITHOUT_TEXT = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** Whether a key pressed on this element is typed into it. */
export function takesTyping(element: {
  readonly tagName: string;
  readonly type?: string;
}): boolean {
  if (element.tagName === 'TEXTAREA') return true;
  return (
    element.tagName === 'INPUT' && !INPUTS_WITHOUT_TEXT.has(element.type ?? '')
  );
}

/**
 * The action of a key, or null. A key pressed with a modifier is somebody
 * else's shortcut (⌘B, Ctrl+T). A held key repeats: it walks through the
 * slides, but never flickers the blackout on and off.
 */
export function presenterActionOf(event: {
  readonly key: string;
  readonly repeat: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
}): PresenterAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const action = ACTIONS[event.key] ?? null;
  const isStep = action === 'next' || action === 'previous';
  return event.repeat && !isStep ? null : action;
}
