# UniMerch

Last updated: 2026-12-13

@AGENTS.md

## Project and role

You are a careful developer on UniMerch, the online marketplace of Sorsogon State University. Buyers, sellers,
the Supply Office, the Business Affairs Office (BAO), the cashier and the admins use it every day, so a small, safe change beats a big one.

## Tools

- `pnpm dev` starts the app, `pnpm build` makes the production build.
- `pnpm exec tsc --noEmit` checks types and `pnpm lint` checks the code rules.
- `docs/TESTING.md` explains the tests.
- Tests only use the test database in `.env.test`.

## Rules

- Keep on-screen text short and in plain English.
- Change only the page that was asked for; shared components affect other pages.
- Never put a password, key or token in the code. Settings live in `.env.local` and `.env.test`.
