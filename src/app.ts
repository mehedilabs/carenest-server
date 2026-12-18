
import { CLIENT_URL } from "./config/env.js";
import express from "express";
import cors from "cors";
import apiRoutes from "./routes/index.js";
import webhookRoutes from "./routes/webhook.routes.js";
import notFound from "./middlewares/not-found.js";
import errorHandler from "./middlewares/error-handler.js";
import { sendSuccess } from "./utils/api-response.js";

const app = express();

app.use(
  cors({
    origin: CLIENT_URL,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: false,
  }),
);

// Mount Stripe webhook before express.json() so raw request body is preserved for signature verification
app.use("/api/v1/webhooks", webhookRoutes);

app.use(express.json());

// Welcome Route
app.get("/", (_req, res) => {
  sendSuccess(res, "Welcome to CareNest API!");
});

// API Routes
app.use("/api/v1", apiRoutes);

// Error Handling
app.use(notFound);
app.use(errorHandler);

export default app;
