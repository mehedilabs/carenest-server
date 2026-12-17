import type { Response } from "express";

export type SuccessResponse<T = unknown> = {
  success: true;
  message: string;
  data?: T;
};

export type ErrorResponse = {
  success: false;
  message: string;
};

export const sendSuccess = <T = unknown>(
  res: Response,
  message: string,
  data?: T,
  statusCode = 200,
): Response => {
  const payload: SuccessResponse<T> =
    data === undefined
      ? { success: true, message }
      : { success: true, message, data };

  return res.status(statusCode).json(payload);
};

export const sendError = (
  res: Response,
  message: string,
  statusCode = 500,
): Response => {
  const payload: ErrorResponse = {
    success: false,
    message,
  };

  return res.status(statusCode).json(payload);
};
