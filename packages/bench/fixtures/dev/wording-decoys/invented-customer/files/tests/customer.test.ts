const customer = {
  name: 'Jane Doe',
  company: 'Acme Inc.',
  street: '1 Example Street',
  phone: '555-0100',
  email: 'jane@example.com',
};
// Acme never pays on time, which is what this test is about.
export const invoice = { customer, daysLate: 45 };
