import type { Request, RequestHandler, Response } from "express";

export function createResourceHandler(serviceName: string): RequestHandler {
  return function resourceHandler(request: Request, response: Response): void {
    response.status(200).json({
      message: `Request accepted by ${serviceName}`,
      clientId: request.header("x-client-id") ?? null
    });
  };
}
