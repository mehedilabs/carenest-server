
import express from "express";
import cors from "cors";
import apiRoutes from "./routes/index.js";
import notFound from "./middlewares/not-found.js";
import errorHandler from "./middlewares/error-handler.js";

const app = express();

app.use(cors());
app.use(express.json());

// Welcome Route
app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to CareNest API!",
  });
});

// API Routes
app.use("/api/v1", apiRoutes);

// Error Handling
app.use(notFound);
app.use(errorHandler);

export default app;
