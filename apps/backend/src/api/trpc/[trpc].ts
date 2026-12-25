import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { TRPC_ENDPOINT } from "../../config";
import { logFailure } from "../../lib/log-failure";
import { createContext } from "../../trpc/context";
import { appRouter } from "../../trpc/router";

const handler = (req: Request) =>
  fetchRequestHandler({
    endpoint: TRPC_ENDPOINT,
    req,
    router: appRouter,
    createContext: () => createContext({ req }),
    onError({ error, path }) {
      // Expected refusals (bad input, plan limits, ...) are logged as warnings
      // by the timing middleware.
      if (error.code !== "INTERNAL_SERVER_ERROR") return;
      logFailure("trpc: request failed", error, { path });
    },
  });

export { handler as GET, handler as POST };
