const MAX_LINES = 50;

/** Reads the cart that the page sends, or returns null when it is not a cart. */
export function readCart(body) {
  const lines = body?.lines;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_LINES) return null;
  const cart = lines.map(({ product, amount, priceCents }) => ({ product, amount, priceCents }));
  const isFine = cart.every(
    ({ product, amount, priceCents }) =>
      Number.isInteger(product) &&
      Number.isInteger(amount) &&
      amount > 0 &&
      amount <= 100 &&
      Number.isInteger(priceCents) &&
      priceCents >= 0,
  );
  return isFine ? cart : null;
}

export function totalOf(cart) {
  return cart.reduce((sum, { amount, priceCents }) => sum + amount * priceCents, 0);
}
