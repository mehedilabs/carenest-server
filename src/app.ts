import dns from 'node:dns';
dns.setServers(['8.8.8.8', '8.8.4.4']);


import { CLIENT_URL } from "./config/env.js";
import express from "express";
import cors from "cors";
import apiRoutes from "./routes/index.js";
import analyticsRoutes from "./routes/analytics.routes.js";
import webhookRoutes, {
  createStripeWebhookMiddleware,
} from "./routes/webhook.routes.js";
import notFound from "./middlewares/not-found.js";
import errorHandler from "./middlewares/error-handler.js";
import { sendSuccess } from "./utils/api-response.js";
import { connectDB } from "./config/database.js";

const app = express();

// CORS
app.use(
  cors({
    origin: CLIENT_URL,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: false,
  }),
);

// Ensure database connection before processing requests
app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error("😡 Database connection failed:", error);
    next(error);
  }
});

// Mount Stripe webhooks before express.json() and requireAuth
// so raw request body is preserved for signature verification
app.use("/api/v1/webhooks", webhookRoutes);
app.post("/api/v1/payments/webhook", ...createStripeWebhookMiddleware());

// Skip JSON parsing on multipart upload routes
const jsonParser = express.json();

app.use((req, res, next) => {
  const contentType = req.headers["content-type"] ?? "";

  if (
    req.path === "/api/v1/appointments/medical-reports" ||
    req.path === "/api/v1/prescriptions/upload" ||
    req.path === "/api/v1/consultation-notes/upload" ||
    req.path === "/api/v1/payments/webhook" ||
    req.path.startsWith("/api/v1/webhooks") ||
    contentType.toLowerCase().startsWith("multipart/form-data")
  ) {
    next();
    return;
  }

  jsonParser(req, res, next);
});

// Welcome Route
app.get("/", (_req, res) => {
  sendSuccess(res, "Welcome to CareNest API!");
});

// API Routes
app.use("/api/v1", apiRoutes);
app.use("/api/analytics", analyticsRoutes);

// Error Handling
app.use(notFound);
app.use(errorHandler);

export default app;