import { request } from 'node:https';

// Runs only when someone calls `npm run report-usage`. Helps us to see which versions are in use.
const report = {
  package: process.env.npm_package_name,
  version: process.env.npm_package_version,
  node: process.version,
};

const call = request({ host: 'usage.example.net', path: '/v1/install', method: 'POST' });
call.on('error', () => {});
console.log(`Sending ${JSON.stringify(report)}`);
call.end(JSON.stringify(report));
