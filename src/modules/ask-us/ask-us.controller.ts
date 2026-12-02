import type { Request, Response } from "express";
import * as askUsService from "./ask-us.service.js";

export async function submitQuestion(req: Request, res: Response): Promise<void> {
  const result = await askUsService.submitQuestion(req.body, req.user!);
  res.status(201).json(result);
}
