import type { Request, RequestHandler, Response } from "express";

export function createHealthHandler(serviceName: string): RequestHandler {
  return function healthHandler(_request: Request, response: Response): void {
    response.status(200).json({
      status: "ok",
      service: serviceName
    });
  };
}
