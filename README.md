# Healthcare & Diagnostic Center: Backend

NestJS and Prisma API with PostgreSQL. The website is in
[Healthcare_Frontend](https://github.com/Pranto78/Healthcare_Frontend).

## Run it locally

You need Node.js 24 and a PostgreSQL address (a free [Neon](https://neon.tech) database works).

1. `npm install`
2. Copy `.env.example` to `.env` and fill in the values. Each one is explained in the file.
3. `npm run start:dev`

- Health check: http://localhost:4000/api/health
- API documentation (Swagger): http://localhost:4000/docs

The app stops at startup with a list of names if an environment variable is missing or wrong.

## Checks

`npm run build`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e`
