# Healthcare & Diagnostic Center: Backend

NestJS and Prisma API with PostgreSQL. The website is in
[Healthcare_Frontend](https://github.com/Pranto78/Healthcare_Frontend).

## Run it locally

You need Node.js 24 and a PostgreSQL address (a free [Neon](https://neon.tech) database works).

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the values. Each one is explained in the file.
3. `npm run db:migrate` creates the tables, and `npm run db:seed` adds demo users.
4. `npm run dev`

- Health check: http://localhost:4000/api/health
- API documentation (Swagger): http://localhost:4000/docs

The app stops at startup with a list of names if an environment variable is missing or wrong.

## Demo logins

`npm run db:seed` creates these fictional users. On your own PC the password is `Demo@12345`.
For any other database, set `SEED_PASSWORD` first. Running it again resets these accounts and logs them out.
It also adds five patients and, when there are no visits yet, one week of visits for the dashboard.

| Role | Email |
| --- | --- |
| Admin | admin@healthcare.test |
| Receptionist | reception@healthcare.test |
| Doctor (general medicine, Dhanmondi) | doctor@healthcare.test |
| Doctor (cardiology, Uttara) | cardiology@healthcare.test |
| Lab technician | technician@healthcare.test |
| Lab reviewer | reviewer@healthcare.test |
| Patient | patient@healthcare.test |

## Checks

`npm run build`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e`

The e2e tests delete and recreate a database named `healthcare_test` on the server in `DATABASE_URL`.
Set `TEST_DATABASE_URL` to use another one; its name must end in `_test`.
