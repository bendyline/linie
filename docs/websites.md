# Checking a website

`linie site <address>` reads what a website sends to everyone who visits it, and checks it. The desktop app does the same,
and looks again once a day, so that you see when something changes. You can turn that off in its settings.

## What it asks for

Linie behaves like a careful visitor without an account:

- It sends only GET requests, at most five a second, without cookies or a sign-in.
- It follows links only on the one site you named. A redirect to another site stops the check and tells you where it leads.
- It reads the page you gave, what that page loads, and the pages it links to. It stops after 1,000 requests, 500 MB or half
  an hour, and reads no file larger than 10 MB.
- It follows the site's `robots.txt`.
- It leaves links alone that could change something, such as `/logout` or `/items/7/delete`, and links with parameters.
- It does not read images, fonts and media.
- It refuses a public name that leads into a private network. Such a site could aim Linie at devices near you. To check
  a site in your own network, use its address or a local name such as `nas.local`.

Every address it left out is listed, with the reason. `linie network` shows every request it made.

## Code from other servers

Most sites load some of their code from elsewhere: a CDN, a font service, an analytics script. That code can do whatever the
page can, so Linie reads it too, wherever it comes from. The snapshot keeps it in the folder `other-servers`, so you can see
when a script that you do not control changes.

Only the site you named agreed to be checked, so the rules for other servers are strict:

- Linie asks for a script or style only if a page of the site loads it, or if such a file loads it in turn. That is what
  every visitor's browser does.
- It never looks for hidden files there, whatever you have proven about your own site. It does not follow links to other sites
  either, or read pages, frames, images and source maps from them.
- It asks at most 30 other servers. They must be on the public internet and use the usual port, so a hostile page cannot
  aim Linie at your router or at a program on your computer.
- It does not read their `robots.txt`. That file is about crawling, and Linie does not crawl there.

Problems in that code are listed with the rest. Weak spots in it are the exception: they count as third-party code, because
its authors have to fix them.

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

This prints a code that looks like `linie-` and 40 letters and digits. Do one of these:

- **Add a file** to the root folder of the site, named after the code and with the code as its text. Linie asks for
  `https://example.com/linie-….txt`.
- **Add a DNS record** of type TXT for `_linie.example.com`, with the code as its text.

**The code is not a secret.** You can commit the file with the rest of the site, even to a public repository. Whoever finds it
learns that someone checks this site with Linie, and nothing more: it opens nothing, and no other copy of Linie accepts it.

The code differs for each address and each copy of Linie. So a team, or a staging and a production site that share a
repository, keep one file for each, side by side. Linie does not accept an empty file, because many sites answer every
address with the same page.

The proof is for one address. `www.example.com`, or a CDN that serves your files, is a site of its own.

Codes come from the file `site-key` in [Linie's data folder](architecture.md#data-on-disk). To use the same ones on another
computer or in CI, copy that file there. Keep it out of the repository. Without it, a new copy of Linie has its own codes.

A site on your own computer needs no proof. That goes for:

- `localhost`, any name that ends in `.localhost`, and addresses such as `127.0.0.1`. Linie always looks for these names on
  your own computer, like browsers do, whatever the hosts file says.
- other local names, such as `myapp.test` from your hosts file, if they lead to your own computer and nowhere else. The name
  alone is not enough, because a hosts file can send it to anyone's server.

Other devices in your network, such as `nas.local`, do need a proof. Linie looks for the file in every check of any other site, also one that is not
yours. Such a site could use the code in that address to recognize your copy of Linie from one check to the next, but not
across sites.

### What it looks for

Linie reports such a file only if its content looks right, because many sites answer every address with the same page. It
reads only the first 100 KB, and keeps none of it.

## What it cannot see

- Linie does not run scripts. Pages that are put together in the browser, and scripts that other scripts add, are not seen.
- Scripts written inside a page are checked for keys and hidden characters, but not for risky code.
- Scripts and pages inside a frame from another site are named, not read.
- A site can show Linie something other than what it shows its visitors.
- A site that puts a new random value in every page looks changed in every check.
