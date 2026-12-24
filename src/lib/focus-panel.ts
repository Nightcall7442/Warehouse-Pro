/** Окошко открылось — фокус на нём самом, а не на первой кнопке: обведённая, она выглядит уже выбранной. */
export function focusPanel(e: Event) {
  e.preventDefault();
  (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
}
