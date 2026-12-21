/** Round an amount to whole cents. */
export function roundPrice(amount) {
  return Math.round(amount * 100) / 100;
}
