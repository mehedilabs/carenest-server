import type { Response } from "express";

export type SuccessResponse<T = unknown> = {
  success: true;
  message: string;
  data?: T;
};

export type ValidationErrorDetail = {
  field: string;
  message: string;
};

export type ErrorResponse = {
  success: false;
  message: string;
  code?: string;
  errors?: ValidationErrorDetail[];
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
  errors?: ValidationErrorDetail[],
  code?: string,
): Response => {
  const payload: ErrorResponse = {
    success: false,
    message,
    ...(code !== undefined ? { code } : {}),
    ...(errors !== undefined ? { errors } : {}),
  };

  return res.status(statusCode).json(payload);
};
