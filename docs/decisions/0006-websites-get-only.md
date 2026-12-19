# 0006 — Websites: GET only, and hidden files only for the owner

Status: Accepted (2026-12)

## Context

Checking a website means sending requests to a computer that belongs to someone. Some sites change data on a GET. Asking for
paths such as `/.env` is what an attacker does first, and may be against the law without permission.

## Decision

- Linie sends only GET requests, without credentials. It checks the one site the user named.
- It asks only for what the site itself links to or loads, follows its `robots.txt`, and leaves addresses alone that look
  like they act.
- From other servers it takes only the scripts and styles that the site's pages load, as every visitor's browser does. They
  must be on the public internet. Nothing else is asked of them, because their owners agreed to no check.
- It asks for hidden files only on that one site, and only after the user proves control of it, with a file or a DNS record. Both hold a code that
  depends on the site and on a key that only this copy of Linie has. Sites on the same computer need no proof. Linie goes by
  the address it connects to and not by the name, because a hosts file can send `foo.test` to someone else's server.
- The file is in the root folder, is named after its code and contains it. The code is not a secret, so the file can be
  committed, and several people and sites can keep theirs side by side.
- In the desktop app, the main process shows the address and asks the user before the first request. The page cannot
  start one, because an address can carry data out.

## Alternatives considered

- **A checkbox that says "I own this site".** It stops nobody, and Linie would then be a tool for probing other people's
  sites.
- **Staying on the one site completely.** Linie did so at first. But code from a CDN can do whatever the page can, so the most
  dangerous part of many sites went unread.
- **A proof file with a fixed name**, such as `/.well-known/linie-verification.txt`. It holds one code, so people who share a
  site, or a staging and a production site from one repository, would overwrite each other's. Some hosts also leave out
  folders that start with a dot.
- **An empty file with a secret name.** Many sites answer every address with a page, so a file that seems to be there proves
  little.
- **A real browser**, which would also see what scripts build. It runs hostile code and sends requests Linie does not
  control. It could come later, inside a sandbox.

## Consequences

- Linie misses what appears only after signing in or after scripts run. Reports say so.
- Owners have to do a small piece of work once for each site and each copy of Linie.
- The proof stops careless use, not someone who changes Linie's code.
- A page decides which other servers Linie contacts. Limits on their number, their address and their port keep a hostile page
  from using Linie against others or against the user's own network.
- Linie asks every site for its proof file. The code in that address could let a site recognize the same copy of Linie in
  later checks. It differs for each site, so it cannot link visits to different sites.
