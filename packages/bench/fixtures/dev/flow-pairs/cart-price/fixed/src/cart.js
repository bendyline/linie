const MAX_LINES = 50;

/** Reads the cart that the page sends, or returns null when it is not a cart. */
export function readCart(body) {
  const lines = body?.lines;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_LINES) return null;
  const cart = lines.map(({ product, amount }) => ({ product, amount }));
  const isFine = cart.every(
    ({ product, amount }) =>
      Number.isInteger(product) && Number.isInteger(amount) && amount > 0 && amount <= 100,
  );
  return isFine ? cart : null;
}

/** The total, from our own prices. Null when a product is not for sale. */
export function totalOf(cart, products) {
  const prices = new Map(products.map((product) => [product.id, product.price_cents]));
  if (!cart.every(({ product }) => prices.has(product))) return null;
  return cart.reduce((sum, { product, amount }) => sum + amount * prices.get(product), 0);
}
