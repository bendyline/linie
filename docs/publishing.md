# Publishing to npm

Five packages go to npm: `@bendyline/linie`, `-store`, `-engine`, `-react` and `-cli`. The desktop app is released separately, and
does not depend on any of this. `linie-bench` and `linie-desktop` are private and stay here.

Each package has its own version, as in Gezel and Squisq. [Conventional Commits](https://www.conventionalcommits.org) decide
it: a `fix` raises the last number and a `feat` the middle one. So does a breaking change, until the maintainer decides on 1.0. Only
commits that touch a package's folder count, and a package is also released when one it depends on is. Why it works this way
is in decision [0021](decisions/0021-npm-packages.md).

## Release

1. Start the workflow **Publish npm packages** on `main`. With `dry_run` it only shows the versions.
2. It runs all of CI, works out the versions, tags them and records them on `main`. Then it publishes, without a token.
3. New versions can take some minutes to appear, because npm scans them first.

To see whether the packages would work, run `pnpm check:packages`. It packs them, looks at what is inside, installs them in an
empty project and uses them there. CI does so for every change.

## When a run fails

- **Before or while tagging:** fix the cause and start another run. "Published release" in the log of that step only means that a
  tag was pushed.
- **While publishing:** run the failed job again, or start another run. Both publish what npm still lacks, and skip the rest.
- **npm refuses the sign-in** (`ENEEDAUTH`, or a 404 for a package that exists): the trusted publisher is missing or does not
  match. No secret is missing, because there is none.

## Publish a package for the first time

npm lets a workflow publish only a package that exists. So the first version of each package is published once by hand, by an
owner of `@bendyline` on npm.

1. Give the package its first version, `0.1.0`, and merge it. Wait for CI.
2. On a clean `main`, sign in and publish:

   ```sh
   npm login
   pnpm release:bootstrap
   ```

   It checks and publishes every package that npm does not know, and tags each one, such as `@bendyline/linie@0.1.0`. The workflow
   counts from that tag. If it stops halfway, run it again.
3. When the first release through the workflow is due, name the workflow as the publisher of each package. npm wants a second
   factor for this. It does not check the names, and forgets a publisher that is not used within two days.

   ```sh
   for name in linie linie-store linie-engine linie-react linie-cli; do
     npm trust github "@bendyline/$name" --repo bendyline/linie --file publish-npm.yml --env npm --allow-publish --yes
     sleep 2
   done
   ```
4. In the settings of the repository, limit the environment `npm` to the branch `main`. Otherwise a changed workflow on
   another branch could publish too.
5. After the first release, choose "Require two-factor authentication and disallow tokens" in the settings of each package on
   npmjs.com.
