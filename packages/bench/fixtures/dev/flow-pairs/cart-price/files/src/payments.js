const KEY = process.env.PAYMENTS_KEY;

/** Starts a payment and returns the address where the customer completes it. */
export async function startPayment(order, cents) {
  const answer = await fetch('https://payments.example.com/v1/payments', {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ reference: order, amount: cents, currency: 'EUR' }),
  });
  if (!answer.ok) throw new Error(`The payment service said ${answer.status}`);
  return (await answer.json()).url;
}
