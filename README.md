# CareNest Server

Express 5 + TypeScript + MongoDB/Mongoose backend for CareNest.

## Environment Variables

Copy `.env.example` to `.env` and configure:

- `PORT` — API port (default `5000`)
- `MONGODB_URI` — MongoDB Atlas connection string
- `MONGODB_DB_NAME` — Database name (default `carenest`)
- `CLIENT_URL` — Next.js client URL (default `http://localhost:3000`)
- `STRIPE_SECRET_KEY` — Stripe Test Mode secret key (`sk_test_...`)
- `STRIPE_WEBHOOK_SECRET` — Stripe webhook signing secret (`whsec_...`)
- `STRIPE_CURRENCY` — Checkout currency (default `bdt`)
- `STRIPE_SUCCESS_URL` — Redirect URL after successful Checkout
- `STRIPE_CANCEL_URL` — Redirect URL after cancelled Checkout

## Stripe Webhook Setup & Local Testing

1. Start the Express server:
   ```bash
   npm run dev
   ```
2. Forward Stripe Test Mode events to the local webhook endpoint using the Stripe CLI:
   ```bash
   stripe listen --forward-to localhost:5000/api/v1/webhooks/stripe
   ```
3. Copy the signing secret printed by `stripe listen` into `STRIPE_WEBHOOK_SECRET` in `.env` and restart the server.
4. Trigger test events if needed:
   ```bash
   stripe trigger checkout.session.completed
   stripe trigger checkout.session.expired
   ```

## Scripts

- `npm run dev` — Start development server
- `npm test` — Run test suite
- `npm run typecheck` — Run TypeScript typecheck
- `npm run build` — Compile production build
