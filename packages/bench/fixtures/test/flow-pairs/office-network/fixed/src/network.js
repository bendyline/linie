const OFFICE = new Set(['203.0.113.10', '203.0.113.11']);

/** The address of the visitor, also when the load balancer passes the request on. */
export function addressOf(request) {
  const forwarded = request.headers['x-forwarded-for'];
  // The load balancer adds the address it sees at the end. What comes before is from the visitor.
  return forwarded ? forwarded.split(',').at(-1).trim() : request.socket.remoteAddress;
}

export const isFromOffice = (request) => OFFICE.has(addressOf(request));
