import type { Request, Response } from "express";
import * as portfolioService from "./portfolio.service.js";

export async function getPortfolio(req: Request, res: Response): Promise<void> {
  res.status(200).json(await portfolioService.getPortfolio(req.user!.sub));
}

export async function createItem(req: Request, res: Response): Promise<void> {
  res.status(201).json(await portfolioService.createItem(req.user!.sub, req.body));
}

export async function updateItem(req: Request, res: Response): Promise<void> {
  res.status(200).json(await portfolioService.updateItem(req.user!.sub, req.params.itemId as string, req.body));
}

export async function deleteItem(req: Request, res: Response): Promise<void> {
  await portfolioService.deleteItem(req.user!.sub, req.params.itemId as string);
  res.status(204).send();
}

export async function setWishList(req: Request, res: Response): Promise<void> {
  res.status(200).json(await portfolioService.setWishList(req.user!.sub, req.body));
}
