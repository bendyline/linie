import { createServer } from 'node:http';
import { admin } from './admin.js';
import { isFromOffice } from './network.js';
import { roster } from './roster.js';

createServer((request, response) => {
  const [pathname] = request.url.split('?');
  if (pathname.startsWith('/admin/')) {
    if (!isFromOffice(request)) return response.writeHead(403).end();
    return admin(pathname, request, response);
  }
  return roster(pathname, request, response);
}).listen(8080, '127.0.0.1'); // Only the load balancer on this computer can connect.
