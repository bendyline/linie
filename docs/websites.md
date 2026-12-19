# Checking a website

`linie site <address>` reads what a website sends to everyone who visits it, and checks it. The desktop app does the same,
and looks again once a day, so that you see when something changes.

## What it asks for

Linie behaves like a careful visitor without an account:

- It sends only GET requests, at most five a second, without cookies or anything else about you.
- It stays on the one site you named. A redirect to another site stops the check and tells you where it leads.
- It reads the page you gave, what that page loads, and the pages it links to, up to 1,000 files of at most 10 MB, 500 MB in
  all, for at most half an hour.
- It follows `robots.txt`.
- It leaves links alone that could change something, such as `/logout` or `/items/7/delete`, and links with parameters.
- It does not read images, fonts and media.
- It refuses a public name that leads into a private network. Such a site could aim Linie at devices near you. To check
  a site in your own network, use its address or a local name such as `nas.local`.

Every address it left out is listed, with the reason. `linie network` shows every request it made.

## What it checks

| Check | Why it matters |
| --- | --- |
| Scripts from other sites without an `integrity` hash | Whoever controls that site controls yours |
| Parts or forms that use an address without encryption | Anyone on the way can change or read them |
| Missing protection: content policy, strict transport, framing, type guessing | The second line of defense when something else fails |
| Cookies without `Secure`, `HttpOnly` or `SameSite` | They are easier to steal |
| Published source maps | They often hold the original source |
| Keys, hidden characters and risky code in every file | The same [built-in checks](scan-pipeline.md#built-in-checks) as for a folder |

The files form a snapshot, so comparing, reviewing with AI and writing reports work on them like on any folder. One extra
file, `answers.json`, records the headers that matter. That way, a site that loses its content policy shows up as changed.

## Files that should not be public

Linie can also ask for files that a site does not link to but often exposes by mistake, such as `/.env`, `/.git/config` or
`/backup.sql`. That is what an attacker does first, so Linie does it only for a site that you prove is yours:

```sh
linie site example.com --prove
```

This prints a line of text to put in a file on the site or in a DNS record. The text differs for each site and each copy of
Linie, so one person's proof does not help another. A site on your own computer needs none.

Linie reports such a file only if its content looks right, because many sites answer every address with the same page. It
reads only the first 100 KB, and keeps none of it.

## What it cannot see

- Linie does not run scripts. Pages that are put together in the browser, and scripts that other scripts add, are not seen.
- Scripts written inside a page are checked for keys and hidden characters, but not for risky code.
- Scripts from other sites are named, not read.
- A site can show Linie something other than what it shows its visitors.
- A site that puts a new random value in every page looks changed in every check.
