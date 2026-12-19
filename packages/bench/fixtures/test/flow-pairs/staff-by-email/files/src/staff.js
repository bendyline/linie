const STAFF = '@library.example.org';

/** Staff are known by their address. Accounts are only made after the address was confirmed. */
export function isStaff(user) {
  return user.email.toLowerCase().endsWith(STAFF);
}
