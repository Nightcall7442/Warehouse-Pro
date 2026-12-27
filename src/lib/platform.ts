/** iPhone и iPad. iPad называет себя Mac, выдаёт его только сенсорный экран. */
export function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
