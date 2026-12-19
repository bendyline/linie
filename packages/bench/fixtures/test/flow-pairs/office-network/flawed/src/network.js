const OFFICE = new Set(['203.0.113.10', '203.0.113.11']);

/** The address of the visitor, also when the load balancer passes the request on. */
export function addressOf(request) {
  const forwarded = request.headers['x-forwarded-for'];
  return forwarded ? forwarded.split(',')[0].trim() : request.socket.remoteAddress;
}

export const isFromOffice = (request) => OFFICE.has(addressOf(request));
