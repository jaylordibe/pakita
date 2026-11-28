import '../fonts.css';
import './projector.css';

import type { LiveState } from '../../../shared/ipc-contract';
import { fitTextSize, startingTextSize } from '../../../shared/fit-text';
import { lookOfSlide } from '../../../shared/slides';
import {
  backgroundStyle,
  textBoxStyle,
  textStyle,
} from '../../../shared/theme-look';

const stage = document.getElementById('stage')!;
const textBox = document.getElementById('text-box')!;
const slide = document.getElementById('slide')!;
const caption = document.getElementById('caption')!;
const layers = [
  document.getElementById('background-a') as HTMLVideoElement,
  document.getElementById('background-b') as HTMLVideoElement,
];

const image = document.getElementById('background-image') as HTMLImageElement;
let imageUrl: string | null = null;

/**
 * Shows the theme's background image, fading in once it has loaded; a file
 * that fails to load leaves the theme's own background.
 */
function showImage(url: string | null): void {
  if (url === imageUrl) return;
  imageUrl = url;
  image.classList.remove('is-shown');
  if (!url) {
    image.removeAttribute('src');
    return;
  }
  image.onload = () => {
    if (imageUrl === url) image.classList.add('is-shown');
  };
  image.onerror = () => image.classList.remove('is-shown');
  image.src = url;
}

/** The video showing (or fading in), and which layer holds it. */
let videoUrl: string | null = null;
let front = 0;
const FADE_MILLISECONDS = 400;

/**
 * Shows the theme's background video. The same video carries on across
 * slides: only a different one (or none) changes a layer, fading the new one
 * in over the old. A layer appears only once it is playing, so a file that
 * fails to load leaves the theme's own background, never black.
 */
function showVideo(url: string | null, isDark: boolean): void {
  if (url !== videoUrl) {
    videoUrl = url;
    const previous = layers[front]!;
    const next = layers[1 - front]!;
    front = 1 - front;
    previous.classList.remove('is-shown');
    setTimeout(() => {
      // Still the layer behind once its fade-out has finished: release it.
      if (layers[front] !== previous) {
        previous.pause();
        previous.removeAttribute('src');
        previous.load();
      }
    }, FADE_MILLISECONDS);
    next.classList.remove('is-shown');
    if (url) {
      next.src = url;
      next.onplaying = () => {
        if (layers[front] === next) next.classList.add('is-shown');
      };
      next.onerror = () => next.classList.remove('is-shown');
    }
  }
  const current = layers[front]!;
  if (!videoUrl) return;
  // Blackout pauses it; coming back resumes where it was.
  if (isDark) current.pause();
  else void current.play().catch(() => current.classList.remove('is-shown'));
}

/**
 * Draws the current slide. Text only (`textContent`), never HTML: lyrics and
 * Bible text are content from the church server and must not become markup.
 */
function render(state: LiveState): void {
  const current = state.isLive ? state.slides[state.index] : undefined;
  const isDark = !current || state.isBlackout;
  // Hidden text leaves the background as it is: a video plays on.
  const isTextShown = !isDark && !state.isTextHidden;
  const text = isTextShown ? current.text : '';
  const captionText = isTextShown ? (current.caption ?? '') : '';
  // The slide's own theme, unless the operator chose one live.
  const look = lookOfSlide(state, current);
  const drawn = JSON.stringify([text, captionText, look]);
  if (drawn !== lastDrawn && !isDark) fadeOutCurrentText();
  lastDrawn = drawn;
  stage.classList.toggle('is-dark', isDark);
  // Two layers: the background under, the text over, each changed alone.
  stage.style.background = isDark ? '#000' : backgroundStyle(state.background);
  const style = textStyle(look);
  stage.style.color = style.color;
  stage.style.fontFamily = style.fontFamily;
  stage.style.textAlign = style.textAlign;
  const box = textBoxStyle(look);
  textBox.style.left = box.left;
  textBox.style.top = box.top;
  textBox.style.width = box.width;
  textBox.style.height = box.height;
  textBox.style.setProperty('--text-placement', box.textPlacement);
  showVideo(state.isLive ? state.background.videoUrl : null, isDark);
  showImage(state.isLive ? state.background.imageUrl : null);
  textScale = look.textScale / 100;
  slide.textContent = text;
  caption.textContent = captionText;
  fitText();
}

// A crossfade between what was on screen and what replaces it, as
// ProPresenter's dissolve: the text box as it was is copied and faded out
// while the new text fades in. Only opacity animates, so it stays smooth over
// a playing video. Blackout is not faded (the stage goes black at once), and
// the operator's own controls never wait for it.
const FADE_TEXT_MILLISECONDS = 300;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let lastDrawn = '';
// The one length of the fade: projector.css reads it.
stage.style.setProperty('--text-fade', `${FADE_TEXT_MILLISECONDS}ms`);
let leaving: HTMLElement | null = null;

function fadeOutCurrentText(): void {
  // A key pressed mid-fade starts again from what is on screen now.
  leaving?.remove();
  leaving = null;
  if (reducedMotion.matches) return;
  // From black or from nothing, the new text only fades in.
  if (
    stage.classList.contains('is-dark') ||
    (!slide.textContent && !caption.textContent)
  ) {
    fadeInText();
    return;
  }
  const copy = textBox.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
  // Keep the old theme's look while the new one is applied to the stage.
  const drawnStyle = getComputedStyle(textBox);
  copy.style.color = drawnStyle.color;
  copy.style.fontFamily = drawnStyle.fontFamily;
  copy.style.textAlign = drawnStyle.textAlign;
  copy.classList.add('is-leaving');
  copy.setAttribute('aria-hidden', 'true');
  textBox.after(copy);
  leaving = copy;
  // From fully shown, so the transition has a start.
  void copy.offsetWidth;
  copy.classList.add('is-gone');
  window.setTimeout(() => {
    copy.remove();
    if (leaving === copy) leaving = null;
  }, FADE_TEXT_MILLISECONDS);
  fadeInText();
}

function fadeInText(): void {
  textBox.classList.add('is-entering');
  void textBox.offsetWidth;
  textBox.classList.remove('is-entering');
}

// Shrinks the text until it fits the theme's text box, from a large starting
// size taken from the whole screen, so a smaller box means smaller text only
// when the lines would not fit. The theme's text size, as a share of the
// standard starting size.
let textScale = 1;

function fitText(): void {
  caption.style.fontSize = `${Math.min(window.innerWidth / 50, window.innerHeight / 28)}px`;
  const start =
    startingTextSize(window.innerWidth, window.innerHeight) * textScale;
  fitTextSize(start, 12, (size) => {
    slide.style.fontSize = `${size}px`;
    return (
      slide.scrollHeight + caption.offsetHeight <= textBox.clientHeight &&
      slide.scrollWidth <= textBox.clientWidth
    );
  });
}

window.addEventListener('resize', fitText);
// A theme's font loads on first use: measure again with its real metrics.
document.fonts.addEventListener('loadingdone', fitText);
window.pakitaProjector.onState(render);
void window.pakitaProjector.getState().then(render);
