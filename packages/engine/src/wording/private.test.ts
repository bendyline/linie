import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { type Identity, findPrivate, hideNumbers, hidePrivate, peopleInTable } from './private.ts';

const NOBODY: Identity = { userName: null, computerName: null, names: [] };
const ME: Identity = {
  userName: 'hverbeke',
  computerName: 'Verbeke-Laptop',
  names: ['Project Osprey'],
};

/** The kinds and terms that deserve a remark. */
const listed = (text: string, identity = NOBODY) =>
  [...findPrivate(text, identity)]
    .filter(({ isPublic }) => !isPublic)
    .map(({ kind, term }) => `${kind} ${term}`);

/** A number with a valid check digit that no payment service publishes. Built here, never written. */
function cardNumber(start = '453201987345612'): string {
  for (let digit = 0; digit < 10; digit += 1) {
    const number = `${start}${digit}`;
    const sum = [...number].reverse().reduce((total, char, index) => {
      const value = Number(char) * (index % 2 === 1 ? 2 : 1);
      return total + (value > 9 ? value - 9 : value);
    }, 0);
    if (sum % 10 === 0) return number;
  }
  throw new Error('No digit fits');
}

function bankAccount(country: string, account: string): string {
  const digits = [...`${account}${country}00`].map((char) => Number.parseInt(char, 36)).join('');
  const check = 98n - (BigInt(digits) % 97n);
  return `${country}${String(check).padStart(2, '0')}${account}`;
}

describe('email addresses', () => {
  it('lists an address of a person', () => {
    expect(listed('Ask Greta.Olsen@fjordbank.no about it')).toEqual([
      'contact greta.olsen@fjordbank.no',
    ]);
  });

  it('passes over what is made up, public or no address at all', () => {
    for (const text of [
      'jane@example.com',
      'jane.doe@example.co.uk',
      'release-bot@fjordbank.no',
      'a@b.co',
      'user@somecompany.com',
      'x@service.test',
      'support@fjordbank.no',
      'no-reply@fjordbank.no',
      '1234+greta@users.noreply.github.com',
      'git@github.com:a/b.git',
      'Copyright (c) 2024 Greta Olsen <greta.olsen@fjordbank.no>',
      ' * @author greta.olsen@fjordbank.no',
      'logo@2x.png',
      'zod@4.6.7',
      'https://greta:pw@fjordbank.no/x',
    ]) {
      expect(listed(text), text).toEqual([]);
    }
  });
});

describe('phone numbers', () => {
  it('lists numbers in international form, however they are written', () => {
    expect(listed('Call +47 22 86 41 97.')).toEqual(['contact +4722864197']);
    expect(listed('tel:+4722864197')).toEqual(['contact +4722864197']);
  });

  it('passes over numbers for examples, and sums', () => {
    expect(
      listed(
        '+1 206 555 0142, +44 7700 900123, +31 10 555 0142, +1234567890, x+4722864197, f(n)+2147483648, = +4.0767416621',
      ),
    ).toEqual([]);
  });
});

describe('account numbers', () => {
  const card = cardNumber();
  const grouped = card.replace(/(\d{4})(?=\d)/g, '$1 ');

  it('lists a card in groups, or beside a word that says so, and never in full', () => {
    expect(listed(`paid with ${grouped}`)).toEqual([`number …${card.slice(-4)}`]);
    expect(listed(`{"cardNumber": "${card}"}`)).toEqual([`number …${card.slice(-4)}`]);
    expect(hideNumbers(`a ${grouped} b`)).toBe(`a …${card.slice(-4)} (16 characters hidden) b`);
  });

  it('passes over ids, wrong check digits and cards for tests', () => {
    const wrong = `${card.slice(0, -1)}${(Number(card.at(-1)) + 1) % 10}`;
    for (const text of [
      `id ${card}`,
      `card ${wrong}`,
      'card 4242 4242 4242 4242',
      'card 4111 1111 1111 1111',
    ]) {
      expect(listed(text), text).toEqual([]);
    }
  });

  it('lists a bank account with a valid checksum', () => {
    const account = bankAccount('NL', 'RABO0318274655');
    const spaced = account.replace(/(.{4})(?=.)/g, '$1 ');
    expect(listed(`to ${account}, please`)).toEqual([`number …${account.slice(-4)}`]);
    expect(listed(`to ${spaced} OK`)).toEqual([`number …${account.slice(-4)}`]);
    expect(listed(`to ${account.replace('RABO', 'RABP')}`)).toEqual([]);
    expect(listed('GB82 WEST 1234 5698 7654 32')).toEqual([]);
  });

  it('lists a social security number only beside a word that says so', () => {
    expect(listed('SSN: 536-27-4918')).toEqual(['number …4918']);
    expect(listed('part 536-27-4918')).toEqual([]);
    expect(listed('SSN: 123-45-6789')).toEqual([]);
  });
});

describe('who and where the user is', () => {
  it('lists the user name, the computer and home folders', () => {
    expect(listed('by hverbeke on Verbeke-Laptop', ME)).toEqual([
      'identity hverbeke',
      'identity Verbeke-Laptop',
    ]);
    expect(listed('open /Users/hverbeke/src', ME)).toEqual(['identity /Users/hverbeke']);
    expect(listed(String.raw`C:\\Users\\golsen\\x`)).toEqual([
      String.raw`identity C:\\Users\\golsen`,
    ]);
  });

  it('passes over other words, and folders that belong to nobody', () => {
    expect(listed('hverbekes xhverbeke', ME)).toEqual([]);
    expect(listed('/Users/me/src /home/runner/work /home/about https://x.y/home/page/1')).toEqual(
      [],
    );
  });

  it('lists private hosts and addresses, and names from the list', () => {
    expect(listed('https://billing.fjordbank.internal/x')).toEqual([
      'internal billing.fjordbank.internal',
    ]);
    expect(listed('http://10.42.7.19/ and 10.42.7.19:8080')).toEqual([
      'internal 10.42.7.19',
      'internal 10.42.7.19',
    ]);
    expect(listed('for project osprey', ME)).toEqual(['internal Project Osprey']);
  });

  it('passes over hosts and addresses that everybody uses', () => {
    expect(
      listed(
        'http://host.docker.internal:80 http://192.168.1.10/ http://10.0.0.5/ 10.0.0.0/8 http://box.local/',
      ),
    ).toEqual([]);
  });
});

it('hides everything it knows, and keeps the lines', () => {
  const text = `ask greta.olsen@fjordbank.no\non Verbeke-Laptop\n${cardNumber().replace(/(\d{4})(?=\d)/g, '$1 ')}\nPROJECT OSPREY /Users/hverbeke/x`;
  const hidden = hidePrivate(text, ME);
  expect(hidden.split('\n')).toHaveLength(4);
  for (const secret of ['greta', 'fjordbank', 'Verbeke', 'hverbeke', 'OSPREY', '4532']) {
    expect(hidden, secret).not.toContain(secret);
  }
});

it('recognizes a table of people by its columns', () => {
  const rows = (header: string) => `${header}\n${'x,y,z\n'.repeat(6)}`;
  expect(peopleInTable(rows('first_name,email,plan'))).toBe(6);
  expect(peopleInTable(rows('name,version,size'))).toBe(0);
  expect(peopleInTable('name,email,plan\nx,y,z\n')).toBe(0);
});

it('stays fast on text built to stall it', () => {
  const identity = { ...ME, names: ['a a a a a'] };
  const spent = cpuMsOf(() => {
    for (const piece of ['a@', 'a.', '+1 22 ', '1234 ', 'AA11 ', '/home/', '10.1.', 'a '])
      for (const _ of findPrivate(piece.repeat(300_000), identity));
  });
  expect(spent).toBeLessThan(8_000);
});
