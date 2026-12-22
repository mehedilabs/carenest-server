import dns from 'node:dns';
dns.setServers(['8.8.8.8', '8.8.4.4']);

import mongoose from "mongoose";
import app from "./app.js";
import { Server } from "http";
import { connectDB } from "./config/database.js";

let server: Server;

const startServer = async () => {
  try {
    await connectDB();

    const port = process.env.PORT || 5000;

    server = app.listen(port, () => {
      console.log(`🚀 Server running on port ${port}`);
    });
  } catch (error) {
    console.error("😡 Error starting the server:", error);
    process.exit(1);
  }
};

// Handle graceful shutdown
const gracefulShutdown = async () => {
  console.log("🔄 Closing server and disconnecting database...");

  try {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }

    await mongoose.disconnect();

    console.log("🛑 Database disconnected and server shut down");
    process.exit(0);
  } catch (error) {
    console.error("😡 Error during shutdown:", error);
    process.exit(1);
  }
};

// Only start the HTTP server outside Vercel
if (!process.env.VERCEL) {
  process.on("SIGINT", gracefulShutdown);
  process.on("SIGTERM", gracefulShutdown);

  process.on("unhandledRejection", (reason) => {
    console.error("😡 Unhandled Rejection:", reason);
    void gracefulShutdown();
  });

  process.on("uncaughtException", (error) => {
    console.error("😡 Uncaught Exception:", error);
    void gracefulShutdown();
  });

  void startServer();
}

export default app;