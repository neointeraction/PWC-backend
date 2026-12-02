import type { Request, Response } from "express";
import * as careerNewsService from "./career-news.service.js";

export async function listCareerNews(_req: Request, res: Response): Promise<void> {
  res.status(200).json(await careerNewsService.listCareerNews());
}

export async function createCareerNews(req: Request, res: Response): Promise<void> {
  const item = await careerNewsService.createCareerNews(req.body, req.user!);
  res.status(201).json(item);
}

export async function deleteCareerNews(req: Request, res: Response): Promise<void> {
  await careerNewsService.deleteCareerNews(req.params.id as string);
  res.status(204).send();
}
