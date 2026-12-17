
import { type Request, type Response, type NextFunction } from "express";
import { type ZodType } from "zod";
import { sendError } from "../utils/api-response.js";

const validateRequest = (schema: ZodType) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req.body);

    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      }));

      sendError(res, "Validation failed", 400, errors);
      return;
    }

    req.body = result.data;
    next();
  };
};

export default validateRequest;
