import { Router, type RequestHandler } from "express";
import { createHealthHandler } from "../handlers/create-health-handler.js";
import { createResourceHandler } from "../handlers/create-resource-handler.js";

export interface CreateHttpRouterOptions {
  readonly serviceName: string;
  readonly rateLimitMiddleware: RequestHandler;
}

export function createHttpRouter(options: CreateHttpRouterOptions): Router {
  const router: Router = Router();
  const healthHandler: RequestHandler = createHealthHandler(options.serviceName);
  const resourceHandler: RequestHandler = createResourceHandler(options.serviceName);

  router.get("/health", healthHandler);
  router.get("/resource", options.rateLimitMiddleware, resourceHandler);

  return router;
}
