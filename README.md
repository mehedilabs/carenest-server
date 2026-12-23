# CareNest — Server

<p align="center">
  <strong>Backend API for CareNest Healthcare Platform</strong><br/>
  A secure REST API for specialist discovery, appointment booking, payments, clinical records, and healthcare operations.
</p>

<p align="center">
  <a href="https://carenest-lifecare.vercel.app">Live Application</a> •
  <a href="https://carenest-server-mehedilabs.vercel.app">Production API</a> •
  <a href="https://github.com/mehedilabs/carenest-server">Server Repository</a> •
  <a href="https://github.com/mehedilabs/carenest-client">Client Repository</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Express-5-000000?logo=express" alt="Express"/>
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript" alt="TypeScript"/>
  <img src="https://img.shields.io/badge/MongoDB-Mongoose-47A248?logo=mongodb" alt="MongoDB"/>
  <img src="https://img.shields.io/badge/Stripe-Payments-635BFF?logo=stripe" alt="Stripe"/>
  <img src="https://img.shields.io/badge/JWT-JWKS_Verification-123C46" alt="JWT"/>
</p>

---

## Overview

CareNest Server is the backend API powering the CareNest telehealth and specialist care booking platform.

It provides RESTful endpoints for user and doctor management, specialist discovery, appointment reservations, payment processing, clinical records, support tickets, website reviews, analytics, and AI-assisted healthcare discovery.

The server is built with Express and TypeScript, uses MongoDB for persistent data, and verifies authentication tokens issued by the frontend's Better Auth configuration.

## Live Services

- **Client:** [https://carenest-lifecare.vercel.app](https://carenest-lifecare.vercel.app)
- **Production API:** [https://carenest-server-mehedilabs.vercel.app](https://carenest-server-mehedilabs.vercel.app)
- **API prefix:** `/api/v1`

## Core Responsibilities

- Authentication token verification and role-based authorization.
- Verified specialist discovery and filtering.
- Appointment reservation and collision prevention.
- Stripe checkout and payment confirmation.
- Clinical record and private file management.
- Doctor and administrator analytics.
- AI-assisted health guidance and specialist recommendations.
- Support ticket and website review management.

## Backend Features

### Authentication and Authorization

The backend verifies Better Auth-issued JWTs using remote JSON Web Key Sets (JWKS).

Security mechanisms include:

- Bearer token extraction and validation.
- JWT signature verification.
- Payload and identity claim validation.
- Current database account reconciliation.
- Role-based authorization.
- Doctor verification checks.
- Suspended-account protection.
- Appointment ownership checks.
- Read-only Demo Admin mutation protection.

Supported roles:

| Role       | Responsibility            |
| ---------- | ------------------------- |
| `USER`     | Patient operations        |
| `OPERATOR` | Doctor operations         |
| `ADMIN`    | Administrative operations |

Operator-specific operations require a verified doctor account.

### Doctor Discovery and Search

The doctor API supports:

- Search by doctor name and specialty.
- Department filtering.
- City filtering.
- Minimum and maximum consultation fee.
- Newest, fee, and rating sorting.
- Server-side pagination.
- Verified doctor listings.
- Consultation slot information.

**Endpoint:** `GET /api/v1/doctors`

### Appointment Reservation

The booking workflow is designed to prevent duplicate and concurrent reservations.

Implementation includes:

- Five-minute `PENDING_PAYMENT` reservation holds.
- Atomic slot claiming.
- MongoDB transactions.
- Expiration of stale holds.
- Database-level partial unique indexes.
- Duplicate-key error handling.
- Conflict responses for already reserved slots.
- Reusable slots after expired or cancelled reservations.

When a slot cannot be claimed, the API returns a conflict response with `409 SLOT_ALREADY_RESERVED`.

### Stripe Payment Integration

The payment workflow includes:

- Stripe Checkout Session creation.
- Idempotency protection.
- Signed webhook verification.
- Duplicate event protection.
- Payment confirmation.
- Appointment hold expiration and recovery.
- Late-payment refund handling.

Payment status is processed through the backend rather than relying solely on frontend redirects.

### MongoDB Analytics

Operator and administrator analytics use MongoDB aggregation pipelines.

Operator analytics include:

- Appointment totals and status breakdowns.
- Unique patient counts.
- Total paid revenue.
- Paid transaction counts.
- Average doctor ratings.
- Monthly appointment and revenue statistics.
- Recent patient payment information.

The operator analytics endpoint uses the authenticated operator identity to scope its data.

**Endpoint:** `GET /api/v1/analytics/operator`

### AI Health Assistant

The server integrates Google Gemini through the Google GenAI SDK.

Implemented capabilities include:

- Structured JSON-based preliminary health guidance.
- Emergency detection.
- Department recommendations.
- Verified specialist matching.
- Patient rate limiting.
- Request timeout handling.

The AI assistant provides preliminary guidance and does not replace professional medical diagnosis.

### Clinical Records and Storage

Supabase Storage is used for private clinical files, including:

- Patient medical reports.
- Doctor prescriptions.
- Consultation notes.

Clinical information is associated with the relevant patient and appointment workflows.

### Support Tickets and Website Reviews

The API supports support ticket conversations and administrative management, along with website review submission and moderation.

### Demo Admin Protection

The dedicated Demo Admin account can read administrative information but cannot modify platform data.

Protection is enforced server-side:

- Demo Admin identity is reconciled against the database.
- Read-only requests are permitted.
- Mutation requests are rejected with HTTP `403`.
- Main Admin and other user roles retain their normal permissions.

## Technical Challenges

This section highlights four key technical implementations that address important challenges in building a secure, scalable, and reliable healthcare platform.

### Challenge 1: MongoDB Aggregation Pipeline

**Objective:** Use MongoDB aggregation pipelines to calculate meaningful analytics rather than relying on basic document retrieval alone.

**Implementation:**

The endpoint `GET /api/v1/analytics/operator` obtains the authenticated operator's identity from `req.user.id` and passes it to the analytics service.

The service uses aggregation stages including:

- `$match` — Restricts calculations to the authenticated doctor and relevant records.
- `$group` — Calculates revenue, appointment counts, completion statistics, unique patients, and ratings.
- `$project` — Shapes aggregate results into the required response structure.

**Calculated metrics include:**

- Total appointments.
- Confirmed and pending appointments.
- In-progress and completed appointments.
- Cancelled appointments.
- Unique patients.
- Total paid revenue.
- Number of paid transactions.
- Average rating and rating count.
- Monthly appointment and revenue statistics.
- Recent patient payment details.

**Implementation references:**

- `src/services/analytics.service.ts`
- `src/controllers/analytics.controller.ts`
- `src/routes/analytics.routes.ts`
- `src/routes/index.ts`

### Challenge 2: Slot Collision and Double-Booking Prevention

**Objective:** Prevent multiple patients from successfully reserving the same consultation slot.

**Implementation:**

The appointment creation workflow combines transactionality, atomic reservation, and database-level uniqueness protection.

1. A MongoDB transaction is started.
2. Expired reservation holds are released.
3. The selected slot is claimed atomically.
4. The appointment is created within the same transaction.
5. Concurrent requests that cannot claim the slot receive `409 SLOT_ALREADY_RESERVED`.
6. Duplicate-key errors are translated into the same collision response.
7. A partial unique index on `slotId` prevents multiple active appointments from occupying the same slot.

The partial unique index excludes `EXPIRED` and `CANCELLED` appointments, allowing released slots to be reused.

This provides multiple layers of protection against concurrent booking conflicts.

**Implementation references:**

- `src/services/appointment.service.ts`
- `src/models/appointment.model.ts`

### Challenge 3: JWT Role-Based Middleware

**Objective:** Protect API endpoints using verified JWT identities and role-based access control.

**Implementation:**

CareNest uses Better Auth-issued JWTs, verified by the backend using remote JWKS.

The authentication flow includes:

1. Extracting the Bearer token from the request.
2. Verifying the JWT signature with `jwtVerify`.
3. Validating identity and authorization claims.
4. Reconciling token information with the current database account.
5. Rejecting suspended or unauthorized accounts.
6. Applying role and verified-doctor restrictions to protected routes.

The backend also checks resource ownership, such as ensuring patients can access or cancel only their own appointments.

**Implementation references:**

- `src/utils/jwt.ts`
- `src/middlewares/auth.ts`
- `src/routes/analytics.routes.ts`
- `src/routes/appointment.routes.ts`
- `src/services/appointment.service.ts`

### Challenge 4: Compound Query, Filtering, and Pagination

**Objective:** Support flexible specialist discovery using multiple combined query conditions and server-side pagination.

**Endpoint:** `GET /api/v1/doctors`

**Supported query parameters:**

| Parameter    | Purpose                             |
| ------------ | ----------------------------------- |
| `search`     | Search doctor names and specialties |
| `department` | Filter by department                |
| `city`       | Filter by city                      |
| `minFee`     | Minimum consultation fee            |
| `maxFee`     | Maximum consultation fee            |
| `sortBy`     | Sorting field                       |
| `sortOrder`  | Sorting direction                   |
| `page`       | Requested page                      |
| `limit`      | Results per page                    |

**Implementation:**

- Builds a compound MongoDB match object.
- Combines department and city conditions.
- Uses `$gte` and `$lte` for consultation fee ranges.
- Searches doctor names and specialty titles.
- Supports newest, fee, and rating sorting.
- Uses `$skip` and `$limit` within `$facet` for pagination.
- Applies rating-aware sorting with additional tie-breaking fields.

This allows multiple filters to work together while keeping pagination on the server.

**Implementation references:**

- `src/controllers/doctor.controller.ts`
- `src/services/doctor.service.ts`
- `src/routes/doctor.routes.ts`

## API Overview

The REST API is organized into versioned route groups.

Base prefix:

```text
/api/v1
```

Important API modules include:

| Module           | Responsibility                                        |
| ---------------- | ----------------------------------------------------- |
| Doctors          | Specialist discovery, search, filtering, availability |
| Appointments     | Booking, holds, attendance, cancellation, status      |
| Analytics        | Operator and administrator analytics                  |
| Payments         | Checkout and payment management                       |
| Stripe Webhooks  | Verified payment event processing                     |
| Clinical Records | Medical reports, prescriptions, consultation notes    |
| Support Tickets  | Ticket conversations and management                   |
| Website Reviews  | Review submission and moderation                      |
| Profile          | User profile management                               |
| Admin            | User and platform administration                      |
| AI Assistant     | Preliminary guidance and specialist recommendations   |

The server also mounts analytics routes under `/api/analytics`.

## Technology Stack

| Category       | Technologies               |
| -------------- | -------------------------- |
| Runtime        | Node.js                    |
| Framework      | Express 5                  |
| Language       | TypeScript                 |
| Database       | MongoDB                    |
| ODM            | Mongoose                   |
| Authentication | JWT, JWKS, `jose`          |
| Validation     | Zod                        |
| Payments       | Stripe SDK                 |
| AI             | Google GenAI SDK           |
| File Storage   | Supabase Storage           |
| File Upload    | Multer                     |
| Configuration  | dotenv                     |
| Testing        | Node.js test runner, `tsx` |

## Architecture

```mermaid
flowchart TD
    A[Next.js Client] --> B[Express REST API]
    B --> C[JWT / JWKS Verification]
    C --> D[Role and Ownership Authorization]
    D --> E[Services and Business Logic]
    E --> F[MongoDB / Mongoose]
    E --> G[Stripe Checkout and Webhooks]
    E --> H[Supabase Private Storage]
    E --> I[Google Gemini]
```

## Local Installation

### Prerequisites

- Node.js and npm
- Git
- MongoDB database
- Stripe account and test API keys
- Supabase project
- Google Gemini API key
- Running CareNest client for integrated local testing

### 1. Clone the repository

```bash
git clone https://github.com/mehedilabs/carenest-server.git
cd carenest-server
```

### 2. Install dependencies

```bash
npm install
```

For reproducible installation:

```bash
npm ci
```

### 3. Configure environment variables

Create a `.env` file in the project root.

```env
PORT=5000

MONGODB_URI=your_mongodb_connection_string
MONGODB_DB_NAME=carenest

CLIENT_URL=http://localhost:3000

BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_JWKS_URL=your_better_auth_jwks_url
JWT_ISSUER=your_jwt_issuer
JWT_AUDIENCE=your_jwt_audience

STRIPE_SECRET_KEY=your_stripe_secret_key
STRIPE_WEBHOOK_SECRET=your_stripe_webhook_secret
STRIPE_CURRENCY=bdt
STRIPE_SUCCESS_URL=http://localhost:3000/payment/success
STRIPE_CANCEL_URL=http://localhost:3000/payment/cancelled

SUPABASE_URL=your_supabase_url
SUPABASE_SERVICE_ROLE_KEY=your_supabase_service_role_key
SUPABASE_MEDICAL_REPORTS_BUCKET=medical-reports

GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_gemini_model
```

Configure all required values according to the server's `.env.example` and environment validation. Do not commit real credentials or secret keys.

### 4. Start the development server

```bash
npm run dev
```

The local API server runs at:

```text
http://localhost:5000
```

The API base path is:

```text
http://localhost:5000/api/v1
```

### 5. Run the Client

In a separate terminal:

```bash
cd C:\projects\carenest-client
npm install
npm run dev
```

Open:

```text
http://localhost:3000
```

## Testing

The project includes backend tests for important application workflows.

Relevant test files include:

- `tests/doctor.test.ts`
- `tests/ai-assistant.test.ts`
- `tests/appointment.test.ts`
- `tests/payment.test.ts`
- `tests/auth.test.ts`
- `tests/admin-doctor-verification.test.ts`
- `tests/website-review.test.ts`

Run the test command defined in `package.json`:

```bash
npm test
```

## Deployment

The application uses separate client and server deployments.

| Component | Production URL                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------- |
| Client    | [https://carenest-lifecare.vercel.app](https://carenest-lifecare.vercel.app)                   |
| Server    | [https://carenest-server-mehedilabs.vercel.app](https://carenest-server-mehedilabs.vercel.app) |

Configure production environment variables separately for both deployments.

For Stripe, configure the production webhook endpoint to match the server's canonical Stripe webhook route:

```text
/api/v1/webhooks/stripe
```

Use the production Stripe webhook signing secret and matching client success/cancellation URLs.

## Related Repository

Frontend application:

[CareNest Client Repository](https://github.com/mehedilabs/carenest-client)

## Author

**Md Mehedi Hasan**

- GitHub: [@mehedilabs](https://github.com/mehedilabs)
- Portfolio: [mehedi-portfolio-bd.vercel.app](https://mehedi-portfolio-bd.vercel.app)

---

\<p align="center"> CareNest — Secure, reliable, and accessible healthcare technology. \</p>
