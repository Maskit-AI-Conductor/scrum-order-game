import { createHandler, type Env } from "./handler";

const handle = createHandler({ now: () => new Date() });

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
};
