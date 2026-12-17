
import { NextFunction, Request, Response } from "express";
import { sendError } from "../utils/api-response.js";

const errorHandler = (
  error: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  console.error(error);

  sendError(res, "Internal Server Error", 500);
};

export default errorHandler;
