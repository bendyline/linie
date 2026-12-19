const OUR_SITES = new Set(['https://shop.example.com', 'https://help.example.com']);

/** Lets our other sites call the account API from the browser, with the session cookie. */
export function allowOurSites(request, response, next) {
  const { origin } = request.headers;
  if (OUR_SITES.has(origin)) {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Access-Control-Allow-Credentials', 'true');
    response.setHeader('Vary', 'Origin');
  }
  if (request.method === 'OPTIONS') {
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE');
    response.setHeader('Access-Control-Allow-Headers', 'content-type');
    return response.writeHead(204).end();
  }
  next();
}
