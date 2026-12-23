import mongoose, { Schema, type Types } from "mongoose";
import { USER_ROLES, type UserRole } from "../types/auth.js";

export interface UserDocument {
  _id: Types.ObjectId;
  name: string;
  email: string;
  image?: string | null;
  phone?: string | null;
  bio?: string | null;
  role: UserRole;
  operatorVerified: boolean;
  suspended?: boolean;
  isDemoAdmin?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const userSchema = new Schema<UserDocument>(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    image: { type: String, default: null },
    phone: { type: String, default: null },
    bio: { type: String, default: null },
    role: { type: String, enum: USER_ROLES, required: true, default: "USER" },
    operatorVerified: { type: Boolean, required: true, default: false },
    suspended: { type: Boolean, required: true, default: false },
    isDemoAdmin: { type: Boolean, required: true, default: false },
  },
  {
    collection: "user",
    timestamps: true,
    strict: false,
  },
);

userSchema.index({ role: 1, operatorVerified: 1 });
userSchema.index({ suspended: 1, role: 1 });

export const UserModel =
  (mongoose.models.User as mongoose.Model<UserDocument> | undefined) ??
  mongoose.model<UserDocument>("User", userSchema, "user");
