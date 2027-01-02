import express from 'express';
import { printBadge } from './badges.js';
import { all, change, one, together } from './db.js';
import { readScore } from './scores.js';
import { requireBoard, requireMember, signIn, signOut } from './session.js';

const PORT = Number(process.env.PORT ?? 8080);
const VOICES = ['soprano', 'alto', 'tenor', 'bass'];
const ANSWERS = ['yes', 'no', 'later'];
const PRINTERS = ['office', 'foyer'];
const PAGE = 50;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));

/** A number from the address. Anything else is no number that a row can have. */
function idOf(request, name = 'id') {
  const id = Number(request.params[name]);
  return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

/** Text of at most so many characters, or null. */
function textOf(value, most) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length > 0 && text.length <= most ? text : null;
}

/** A day such as 2026-03-14, or null. */
function dayOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

/** Where a list goes on, for the pages after the first. */
function pageOf(request) {
  const page = Number(request.query.page ?? 1);
  return Number.isSafeInteger(page) && page > 0 && page < 1000 ? (page - 1) * PAGE : 0;
}

const missing = (response, what) => response.status(404).json({ error: `There is no such ${what}` });
const refused = (response, why) => response.status(400).json({ error: why });

// Signing in and out

app.post('/session', signIn);
app.delete('/session', requireMember, signOut);

app.get('/me', requireMember, async (request, response) => {
  const me = await one('SELECT id, name, voice, board FROM members WHERE id = ?', [
    request.member.id,
  ]);
  response.json(me);
});

app.patch('/me', requireMember, async (request, response) => {
  const name = textOf(request.body?.name, 80);
  const phone = textOf(request.body?.phone, 30);
  if (!name) return refused(response, 'A member needs a name');
  await change('UPDATE members SET name = ?, phone = ? WHERE id = ?', [
    name,
    phone,
    request.member.id,
  ]);
  response.status(204).end();
});

// Members

app.get('/members', requireMember, async (request, response) => {
  const members = await all(
    'SELECT id, name, voice FROM members WHERE left_on IS NULL ORDER BY name LIMIT ? OFFSET ?',
    [PAGE, pageOf(request)],
  );
  response.json(members);
});

app.get('/members/:id', requireBoard, async (request, response) => {
  const member = await one(
    'SELECT id, name, voice, phone, email, joined_on, left_on FROM members WHERE id = ?',
    [idOf(request)],
  );
  if (!member) return missing(response, 'member');
  response.json(member);
});

app.post('/members', requireBoard, async (request, response) => {
  const name = textOf(request.body?.name, 80);
  const email = textOf(request.body?.email, 200);
  const voice = request.body?.voice;
  if (!name) return refused(response, 'A member needs a name');
  if (!email?.includes('@')) return refused(response, 'A member needs an address for mail');
  if (!VOICES.includes(voice)) return refused(response, 'This is not one of our voices');
  const known = await one('SELECT id FROM members WHERE email = ?', [email]);
  if (known) return refused(response, 'Somebody has this address already');
  const { id } = await change(
    "INSERT INTO members (name, email, voice, board, joined_on) VALUES (?, ?, ?, 0, date('now'))",
    [name, email, voice],
  );
  response.status(201).json({ id });
});

app.put('/members/:id/voice', requireBoard, async (request, response) => {
  const voice = request.body?.voice;
  if (!VOICES.includes(voice)) return refused(response, 'This is not one of our voices');
  const { changed } = await change('UPDATE members SET voice = ? WHERE id = ?', [
    voice,
    idOf(request),
  ]);
  if (changed === 0) return missing(response, 'member');
  response.status(204).end();
});

app.delete('/members/:id', requireBoard, async (request, response) => {
  const id = idOf(request);
  if (id === request.member.id) return refused(response, 'Ask somebody else of the board');
  const { changed } = await change(
    "UPDATE members SET left_on = date('now') WHERE id = ? AND left_on IS NULL",
    [id],
  );
  if (changed === 0) return missing(response, 'member');
  response.status(204).end();
});

// Rehearsals

app.get('/rehearsals', requireMember, async (_request, response) => {
  const rehearsals = await all(
    "SELECT id, day, starts, place, note FROM rehearsals WHERE day >= date('now') ORDER BY day LIMIT ?",
    [PAGE],
  );
  response.json(rehearsals);
});

app.post('/rehearsals', requireBoard, async (request, response) => {
  const day = dayOf(request.body?.day);
  const place = textOf(request.body?.place, 120);
  const starts = request.body?.starts;
  if (!day) return refused(response, 'A rehearsal needs a day');
  if (!place) return refused(response, 'A rehearsal needs a place');
  if (typeof starts !== 'string' || !/^\d{2}:\d{2}$/.test(starts)) {
    return refused(response, 'A rehearsal needs a time');
  }
  const { id } = await change(
    'INSERT INTO rehearsals (day, starts, place, note) VALUES (?, ?, ?, ?)',
    [day, starts, place, textOf(request.body?.note, 500)],
  );
  response.status(201).json({ id });
});

app.patch('/rehearsals/:id', requireBoard, async (request, response) => {
  const place = textOf(request.body?.place, 120);
  if (!place) return refused(response, 'A rehearsal needs a place');
  const { changed } = await change('UPDATE rehearsals SET place = ?, note = ? WHERE id = ?', [
    place,
    textOf(request.body?.note, 500),
    idOf(request),
  ]);
  if (changed === 0) return missing(response, 'rehearsal');
  response.status(204).end();
});

app.delete('/rehearsals/:id', requireBoard, async (request, response) => {
  const id = idOf(request);
  const isGone = await together((step) => {
    step('DELETE FROM answers WHERE rehearsal = ?', [id]);
    const { changed } = step('DELETE FROM rehearsals WHERE id = ?', [id]);
    return changed > 0;
  });
  if (!isGone) return missing(response, 'rehearsal');
  response.status(204).end();
});

// Who comes

app.get('/rehearsals/:id/answers', requireMember, async (request, response) => {
  const answers = await all(
    `SELECT members.name, members.voice, answers.answer
       FROM answers JOIN members ON members.id = answers.member
      WHERE answers.rehearsal = ? ORDER BY members.voice, members.name`,
    [idOf(request)],
  );
  const counts = Object.fromEntries(VOICES.map((voice) => [voice, 0]));
  for (const { voice, answer } of answers) {
    if (answer === 'yes') counts[voice] += 1;
  }
  response.json({ answers, counts });
});

app.put('/rehearsals/:id/answers', requireMember, async (request, response) => {
  const answer = request.body?.answer;
  if (!ANSWERS.includes(answer)) return refused(response, 'Say yes, no or later');
  const rehearsal = await one("SELECT id FROM rehearsals WHERE id = ? AND day >= date('now')", [
    idOf(request),
  ]);
  if (!rehearsal) return missing(response, 'rehearsal');
  await change(
    `INSERT INTO answers (rehearsal, member, answer) VALUES (?, ?, ?)
     ON CONFLICT (rehearsal, member) DO UPDATE SET answer = excluded.answer`,
    [rehearsal.id, request.member.id, answer],
  );
  response.status(204).end();
});

app.get('/me/answers', requireMember, async (request, response) => {
  const answers = await all(
    `SELECT rehearsals.day, answers.answer
       FROM answers JOIN rehearsals ON rehearsals.id = answers.rehearsal
      WHERE answers.member = ? ORDER BY rehearsals.day DESC LIMIT ?`,
    [request.member.id, PAGE],
  );
  response.json(answers);
});

// Pieces and their scores

app.get('/pieces', requireMember, async (request, response) => {
  const pieces = await all(
    'SELECT id, title, composer, score FROM pieces ORDER BY composer, title LIMIT ? OFFSET ?',
    [PAGE, pageOf(request)],
  );
  response.json(pieces);
});

app.post('/pieces', requireBoard, async (request, response) => {
  const title = textOf(request.body?.title, 200);
  const composer = textOf(request.body?.composer, 120);
  if (!title || !composer) return refused(response, 'A piece needs a title and a composer');
  const { id } = await change('INSERT INTO pieces (title, composer) VALUES (?, ?)', [
    title,
    composer,
  ]);
  response.status(201).json({ id });
});

app.delete('/pieces/:id', requireBoard, async (request, response) => {
  const planned = await one('SELECT concert FROM programs WHERE piece = ? LIMIT 1', [
    idOf(request),
  ]);
  if (planned) return refused(response, 'This piece is part of a concert');
  const { changed } = await change('DELETE FROM pieces WHERE id = ?', [idOf(request)]);
  if (changed === 0) return missing(response, 'piece');
  response.status(204).end();
});

app.get('/scores/:name', requireMember, async (request, response) => {
  const { name } = request.params;
  if (!/^[a-z0-9-]{1,60}\.pdf$/.test(name)) return missing(response, 'score');
  const score = await readScore(name);
  if (!score) return missing(response, 'score');
  response.type('application/pdf').send(score);
});

// Concerts

app.get('/concerts', async (_request, response) => {
  const concerts = await all(
    "SELECT id, day, title, place, seats_left FROM concerts WHERE day >= date('now') ORDER BY day LIMIT ?",
    [PAGE],
  );
  response.json(concerts);
});

app.get('/concerts/:id', async (request, response) => {
  const concert = await one(
    'SELECT id, day, title, place, price, seats_left FROM concerts WHERE id = ?',
    [idOf(request)],
  );
  if (!concert) return missing(response, 'concert');
  const program = await all(
    `SELECT pieces.title, pieces.composer
       FROM programs JOIN pieces ON pieces.id = programs.piece
      WHERE programs.concert = ? ORDER BY programs.position`,
    [concert.id],
  );
  response.json({ ...concert, program });
});

app.post('/concerts', requireBoard, async (request, response) => {
  const day = dayOf(request.body?.day);
  const title = textOf(request.body?.title, 200);
  const place = textOf(request.body?.place, 120);
  const price = Number(request.body?.price);
  const seats = Number(request.body?.seats);
  if (!day || !title || !place) return refused(response, 'A concert needs a day, a title, a place');
  if (!Number.isInteger(price) || price < 0) return refused(response, 'The price is in cents');
  if (!Number.isInteger(seats) || seats < 1 || seats > 5000) {
    return refused(response, 'A concert needs between 1 and 5000 seats');
  }
  const { id } = await change(
    'INSERT INTO concerts (day, title, place, price, seats_left) VALUES (?, ?, ?, ?, ?)',
    [day, title, place, price, seats],
  );
  response.status(201).json({ id });
});

app.put('/concerts/:id/program', requireBoard, async (request, response) => {
  const pieces = request.body?.pieces;
  if (!Array.isArray(pieces) || pieces.length > 40 || !pieces.every(Number.isSafeInteger)) {
    return refused(response, 'A program is a list of at most 40 pieces');
  }
  const concert = await one('SELECT id FROM concerts WHERE id = ?', [idOf(request)]);
  if (!concert) return missing(response, 'concert');
  await together((step) => {
    step('DELETE FROM programs WHERE concert = ?', [concert.id]);
    for (const [position, piece] of pieces.entries()) {
      step('INSERT INTO programs (concert, piece, position) VALUES (?, ?, ?)', [
        concert.id,
        piece,
        position,
      ]);
    }
  });
  response.status(204).end();
});

// Seats that members keep for their guests

app.get('/me/seats', requireMember, async (request, response) => {
  const seats = await all(
    `SELECT seats.id, seats.amount, concerts.title, concerts.day
       FROM seats JOIN concerts ON concerts.id = seats.concert
      WHERE seats.member = ? ORDER BY concerts.day LIMIT ?`,
    [request.member.id, PAGE],
  );
  response.json(seats);
});

app.post('/concerts/:id/seats', requireMember, async (request, response) => {
  const amount = Number(request.body?.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 4) {
    return refused(response, 'A member can keep up to 4 seats for a concert');
  }
  const concert = idOf(request);
  const kept = await together((step) => {
    // One statement, so that two requests at once cannot both get the last seats.
    const { changed } = step(
      `UPDATE concerts SET seats_left = seats_left - ?
        WHERE id = ? AND seats_left >= ? AND day >= date('now')
          AND NOT EXISTS (SELECT 1 FROM seats WHERE concert = concerts.id AND member = ?)`,
      [amount, concert, amount, request.member.id],
    );
    if (changed === 0) return null;
    return step('INSERT INTO seats (concert, member, amount) VALUES (?, ?, ?)', [
      concert,
      request.member.id,
      amount,
    ]);
  });
  if (!kept) return response.status(409).json({ error: 'You have seats, or too few are left' });
  response.status(201).json({ id: kept.id });
});

app.delete('/me/seats/:id', requireMember, async (request, response) => {
  const isFree = await together((step) => {
    const { row } = step(
      'DELETE FROM seats WHERE id = ? AND member = ? RETURNING concert, amount',
      [idOf(request), request.member.id],
    );
    if (!row) return false;
    step('UPDATE concerts SET seats_left = seats_left + ? WHERE id = ?', [
      row.amount,
      row.concert,
    ]);
    return true;
  });
  if (!isFree) return missing(response, 'seat');
  response.status(204).end();
});

// Rides to concerts

app.get('/concerts/:id/rides', requireMember, async (request, response) => {
  const rides = await all(
    `SELECT rides.id, rides.leaves_at, rides.starts_from, rides.places_left, members.name AS driver
       FROM rides JOIN members ON members.id = rides.member
      WHERE rides.concert = ? ORDER BY rides.leaves_at LIMIT ?`,
    [idOf(request), PAGE],
  );
  response.json(rides);
});

app.post('/concerts/:id/rides', requireMember, async (request, response) => {
  const from = textOf(request.body?.from, 120);
  const at = request.body?.at;
  const places = Number(request.body?.places);
  if (!from) return refused(response, 'A ride needs a place where it starts');
  if (typeof at !== 'string' || !/^\d{2}:\d{2}$/.test(at)) {
    return refused(response, 'A ride needs a time');
  }
  if (!Number.isInteger(places) || places < 1 || places > 8) {
    return refused(response, 'A car has between 1 and 8 places');
  }
  const concert = await one("SELECT id FROM concerts WHERE id = ? AND day >= date('now')", [
    idOf(request),
  ]);
  if (!concert) return missing(response, 'concert');
  const me = request.member.id;
  const { changed, id } = await change(
    `INSERT INTO rides (concert, member, starts_from, leaves_at, places_left)
     SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM rides WHERE concert = ? AND member = ?)`,
    [concert.id, me, from, at, places, concert.id, me],
  );
  if (changed === 0) return refused(response, 'You offer a ride to this concert already');
  response.status(201).json({ id });
});

app.put('/rides/:id/me', requireMember, async (request, response) => {
  const ride = idOf(request);
  const isIn = await together((step) => {
    const joined = step('INSERT INTO riders (ride, member) VALUES (?, ?) ON CONFLICT DO NOTHING', [
      ride,
      request.member.id,
    ]);
    if (joined.changed === 0) return true;
    const { changed } = step(
      'UPDATE rides SET places_left = places_left - 1 WHERE id = ? AND places_left > 0',
      [ride],
    );
    if (changed === 0) step('DELETE FROM riders WHERE ride = ? AND member = ?', [ride, request.member.id]);
    return changed > 0;
  });
  if (!isIn) return response.status(409).json({ error: 'This car is full' });
  response.status(204).end();
});

app.delete('/rides/:id', requireMember, async (request, response) => {
  // Only who offered the ride can call it off.
  const isGone = await together((step) => {
    const { changed } = step('DELETE FROM rides WHERE id = ? AND member = ?', [
      idOf(request),
      request.member.id,
    ]);
    return changed > 0;
  });
  if (!isGone) return missing(response, 'ride of yours');
  response.status(204).end();
});

// Pieces that members wish for

app.get('/wishes', requireMember, async (request, response) => {
  const wishes = await all(
    `SELECT wishes.id, wishes.title, wishes.composer, count(votes.member) AS votes
       FROM wishes LEFT JOIN votes ON votes.wish = wishes.id
      GROUP BY wishes.id ORDER BY votes DESC, wishes.id LIMIT ? OFFSET ?`,
    [PAGE, pageOf(request)],
  );
  response.json(wishes);
});

app.post('/wishes', requireMember, async (request, response) => {
  const title = textOf(request.body?.title, 200);
  const composer = textOf(request.body?.composer, 120);
  if (!title || !composer) return refused(response, 'A wish needs a title and a composer');
  const { amount } = await one('SELECT count(*) AS amount FROM wishes WHERE member = ?', [
    request.member.id,
  ]);
  if (amount >= 5) return refused(response, 'You have 5 wishes already');
  const { id } = await change('INSERT INTO wishes (title, composer, member) VALUES (?, ?, ?)', [
    title,
    composer,
    request.member.id,
  ]);
  response.status(201).json({ id });
});

app.put('/wishes/:id/vote', requireMember, async (request, response) => {
  const wish = await one('SELECT id FROM wishes WHERE id = ?', [idOf(request)]);
  if (!wish) return missing(response, 'wish');
  await change('INSERT INTO votes (wish, member) VALUES (?, ?) ON CONFLICT DO NOTHING', [
    wish.id,
    request.member.id,
  ]);
  response.status(204).end();
});

app.delete('/wishes/:id/vote', requireMember, async (request, response) => {
  await change('DELETE FROM votes WHERE wish = ? AND member = ?', [
    idOf(request),
    request.member.id,
  ]);
  response.status(204).end();
});

app.delete('/wishes/:id', requireMember, async (request, response) => {
  const isGone = await together((step) => {
    const wish = idOf(request);
    step('DELETE FROM votes WHERE wish IN (SELECT id FROM wishes WHERE id = ? AND member = ?)', [
      wish,
      request.member.id,
    ]);
    return step('DELETE FROM wishes WHERE id = ? AND member = ?', [wish, request.member.id]).changed;
  });
  if (!isGone) return missing(response, 'wish of yours');
  response.status(204).end();
});

// Who helps at concerts

app.get('/concerts/:id/tasks', requireMember, async (request, response) => {
  const tasks = await all(
    `SELECT tasks.id, tasks.what, tasks.starts, members.name AS helper
       FROM tasks LEFT JOIN members ON members.id = tasks.member
      WHERE tasks.concert = ? ORDER BY tasks.starts LIMIT ?`,
    [idOf(request), PAGE],
  );
  response.json(tasks);
});

app.post('/concerts/:id/tasks', requireBoard, async (request, response) => {
  const what = textOf(request.body?.what, 200);
  const starts = request.body?.starts;
  if (!what) return refused(response, 'Say what there is to do');
  if (typeof starts !== 'string' || !/^\d{2}:\d{2}$/.test(starts)) {
    return refused(response, 'A task needs a time');
  }
  const concert = await one('SELECT id FROM concerts WHERE id = ?', [idOf(request)]);
  if (!concert) return missing(response, 'concert');
  const { id } = await change('INSERT INTO tasks (concert, what, starts) VALUES (?, ?, ?)', [
    concert.id,
    what,
    starts,
  ]);
  response.status(201).json({ id });
});

app.put('/tasks/:id/me', requireMember, async (request, response) => {
  // One statement, so that a task never has two helpers who both think it is theirs.
  const { changed } = await change('UPDATE tasks SET member = ? WHERE id = ? AND member IS NULL', [
    request.member.id,
    idOf(request),
  ]);
  if (changed === 0) return response.status(409).json({ error: 'Somebody does this already' });
  response.status(204).end();
});

app.delete('/tasks/:id/me', requireMember, async (request, response) => {
  const { changed } = await change('UPDATE tasks SET member = NULL WHERE id = ? AND member = ?', [
    idOf(request),
    request.member.id,
  ]);
  if (changed === 0) return missing(response, 'task of yours');
  response.status(204).end();
});

// What the choir needs to know

app.get('/news', requireMember, async (request, response) => {
  const news = await all(
    `SELECT news.id, news.title, news.text, news.written_on, members.name AS author
       FROM news JOIN members ON members.id = news.member
      ORDER BY news.id DESC LIMIT ? OFFSET ?`,
    [PAGE, pageOf(request)],
  );
  response.json(news);
});

app.post('/news', requireBoard, async (request, response) => {
  const title = textOf(request.body?.title, 200);
  const text = textOf(request.body?.text, 5000);
  if (!title || !text) return refused(response, 'News needs a title and a text');
  const { id } = await change(
    "INSERT INTO news (title, text, member, written_on) VALUES (?, ?, ?, date('now'))",
    [title, text, request.member.id],
  );
  response.status(201).json({ id });
});

app.delete('/news/:id', requireBoard, async (request, response) => {
  const { changed } = await change('DELETE FROM news WHERE id = ?', [idOf(request)]);
  if (changed === 0) return missing(response, 'news');
  response.status(204).end();
});

// What members pay each year

app.get('/me/dues', requireMember, async (request, response) => {
  const dues = await all(
    'SELECT year, amount, paid_on FROM dues WHERE member = ? ORDER BY year DESC LIMIT ?',
    [request.member.id, PAGE],
  );
  response.json(dues);
});

app.get('/dues/:year', requireBoard, async (request, response) => {
  const open = await all(
    `SELECT members.id, members.name, dues.amount
       FROM dues JOIN members ON members.id = dues.member
      WHERE dues.year = ? AND dues.paid_on IS NULL ORDER BY members.name LIMIT ?`,
    [idOf(request, 'year'), PAGE],
  );
  response.json(open);
});

app.put('/dues/:year/:id', requireBoard, async (request, response) => {
  const { changed } = await change(
    "UPDATE dues SET paid_on = date('now') WHERE year = ? AND member = ? AND paid_on IS NULL",
    [idOf(request, 'year'), idOf(request)],
  );
  if (changed === 0) return missing(response, 'open amount');
  response.status(204).end();
});

// Robes that belong to the choir

app.get('/robes', requireBoard, async (request, response) => {
  const robes = await all(
    `SELECT robes.id, robes.size, members.name AS lent_to
       FROM robes LEFT JOIN members ON members.id = robes.member
      ORDER BY robes.size, robes.id LIMIT ? OFFSET ?`,
    [PAGE, pageOf(request)],
  );
  response.json(robes);
});

app.put('/robes/:id', requireBoard, async (request, response) => {
  const member = Number(request.body?.member);
  if (!Number.isSafeInteger(member)) return refused(response, 'Say who gets the robe');
  const known = await one('SELECT id FROM members WHERE id = ? AND left_on IS NULL', [member]);
  if (!known) return missing(response, 'member');
  const { changed } = await change('UPDATE robes SET member = ? WHERE id = ? AND member IS NULL', [
    known.id,
    idOf(request),
  ]);
  if (changed === 0) return refused(response, 'Somebody has this robe, or there is none');
  response.status(204).end();
});

app.delete('/robes/:id/member', requireBoard, async (request, response) => {
  const { changed } = await change('UPDATE robes SET member = NULL WHERE id = ?', [idOf(request)]);
  if (changed === 0) return missing(response, 'robe');
  response.status(204).end();
});

// Badges for concerts

app.post('/members/:id/badge', requireBoard, async (request, response) => {
  const member = await one('SELECT id FROM members WHERE id = ? AND left_on IS NULL', [
    idOf(request),
  ]);
  if (!member) return missing(response, 'member');
  const { printer } = request.body ?? {};
  if (!PRINTERS.includes(printer)) return refused(response, 'We have no such printer');
  await printBadge(printer, member.id);
  response.status(202).end();
});

// Numbers for the yearly meeting

app.get('/numbers', requireBoard, async (_request, response) => {
  const voices = await all(
    'SELECT voice, count(*) AS members FROM members WHERE left_on IS NULL GROUP BY voice',
    [],
  );
  const concerts = await one(
    "SELECT count(*) AS amount FROM concerts WHERE day >= date('now', '-1 year') AND day < date('now')",
    [],
  );
  const open = await one('SELECT sum(amount) AS amount FROM dues WHERE paid_on IS NULL', []);
  response.json({
    members: Object.fromEntries(voices.map(({ voice, members }) => [voice, members])),
    concertsThisYear: concerts.amount,
    openDues: open.amount ?? 0,
  });
});

// Everything else

app.use((_request, response) => missing(response, 'page'));

app.use((error, _request, response, _next) => {
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 500) console.error(error);
  response.status(status).json({ error: status === 500 ? 'Something went wrong' : 'Bad request' });
});

app.listen(PORT);
