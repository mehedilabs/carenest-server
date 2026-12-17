
import mongoose from "mongoose";

const connectDB = async (): Promise<void> => {
  const databaseUrl = process.env.MONGODB_URI;

  if (!databaseUrl) {
    throw new Error("MONGODB_URI is not defined in environment variables");
  }

  await mongoose.connect(databaseUrl);

  console.log("MongoDB connected successfully!");
};

export default connectDB;
