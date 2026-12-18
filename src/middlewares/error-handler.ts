
import { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/app-error.js";
import { sendError } from "../utils/api-response.js";

const errorHandler = (
  error: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  if (error instanceof AppError) {
    sendError(res, error.message, error.statusCode, undefined, error.code);
    return;
  }

  console.error(error);

  sendError(res, "Internal Server Error", 500);
};

export default errorHandler;
