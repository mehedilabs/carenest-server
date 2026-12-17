
import { Request, Response } from "express";
import { sendError } from "../utils/api-response.js";

const notFound = (req: Request, res: Response): void => {
  sendError(res, `Route not found: ${req.originalUrl}`, 404);
};

export default notFound;
