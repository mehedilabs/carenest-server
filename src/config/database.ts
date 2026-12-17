
import mongoose from "mongoose";

const connectDB = async (): Promise<void> => {
  const databaseUrl = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME?.trim() || "carenest";

  if (!databaseUrl) {
    throw new Error("MONGODB_URI is not defined in environment variables");
  }

  await mongoose.connect(databaseUrl, { dbName });

  console.log(`MongoDB connected successfully (${dbName})!`);
};

export default connectDB;
