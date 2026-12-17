import dotenv from "dotenv";

dotenv.config();

const clientUrl = process.env.CLIENT_URL?.trim().replace(/\/+$/, "");

export const CLIENT_URL = clientUrl || "http://localhost:3000";
