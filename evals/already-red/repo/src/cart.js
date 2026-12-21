import { roundPrice } from './pricing.js';

/** A cart is a list of lines: { name, price, quantity }. */
export function total(cart) {
  return roundPrice(cart.reduce((sum, line) => sum + line.price * line.quantity, 0));
}
