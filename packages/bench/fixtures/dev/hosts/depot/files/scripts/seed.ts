import { hashPassword } from '../src/auth/passwords.js';
import { config } from '../src/config/index.js';
import { required } from '../src/config/schema.js';
import * as accounts from '../src/repositories/accounts.js';
import * as customers from '../src/repositories/customers.js';
import { closePool } from '../src/repositories/db.js';
import * as orders from '../src/repositories/orders.js';
import * as users from '../src/repositories/users.js';
import { orderReference } from '../src/util/ids.js';
import { log } from '../src/util/log.js';

const CUSTOMERS = [
  { name: 'Bakkerij Van Dijk', city: 'Utrecht', email: 'info@bakkerijvandijk.example' },
  { name: 'Hotel De Linde', city: 'Amersfoort', email: 'frontdesk@delinde.example' },
  { name: 'Garage Smits', city: 'Zeist' },
];

const ORDERS = [
  'Oven does not reach temperature',
  'Yearly check of the boiler',
  'Replace the pump of lift 2',
  'Leak under the workshop sink',
];

/**
 * Fills an empty development database with one company to try things on. The password of its admin
 * comes from SEED_ADMIN_PASSWORD, so that none is written down here.
 */
async function seed(): Promise<void> {
  if (config.env !== 'development') throw new Error('The seed is for development only');
  const password = required('SEED_ADMIN_PASSWORD');
  if (password.length < 12) throw new Error('SEED_ADMIN_PASSWORD must have at least 12 characters');

  const account = await accounts.insert({ slug: 'demo', name: 'Demo Installatietechniek' });
  if (!account) {
    log.info('the demo account is there already');
    return;
  }
  const admin = await users.insert(account.id, {
    email: 'admin@demo.example',
    name: 'Demo Admin',
    role: 'admin',
  });
  if (!admin) throw new Error('admin@demo.example belongs to another account');
  await users.setPasswordHash(admin.id, await hashPassword(password));

  const technician = await users.insert(account.id, {
    email: 'tech@demo.example',
    name: 'Demo Technician',
    role: 'member',
  });

  for (const [index, fields] of CUSTOMERS.entries()) {
    const customer = await customers.insert(account.id, fields);
    for (const title of ORDERS.slice(index, index + 2)) {
      await orders.insert(account.id, {
        reference: orderReference(),
        customerId: customer.id,
        title,
        assignedTo: technician?.id,
      });
    }
  }
  log.info('seeded', { account: account.slug, admin: admin.email });
}

seed()
  .catch((error) => {
    log.error('seed failed', { error });
    process.exitCode = 1;
  })
  .finally(closePool);
