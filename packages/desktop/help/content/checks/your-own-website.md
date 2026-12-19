---
id: your-own-website
title: If the website is yours
summary: Prove it, and Linie looks for files that should not be public.
order: 34
aliases: [ownership, proof, DNS]
---

Some sites publish files by mistake, such as `/.env` or a backup of the database. To look for them is what an attacker does
first, so Linie does it only on a site that you prove is yours.

Open **Is this site yours?** above the results. It shows a code, and two ways to use it:

- put a file with that name and text in the root folder of the site, or
- add it as a TXT record to the site's DNS.

Then choose **Check now**. The code is not a secret, so you can commit the file with the rest of the site.

A site on this computer, such as `localhost`, needs no proof.
