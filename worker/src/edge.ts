import { DurableObject } from "cloudflare:workers";
import api, { handleEdgeRequest } from "./index";
import { VERSION_TABLE_SQL, pruneVersions } from "./versions";

// D1 is the only data store. Handle CORS preflight and health checks at the edge,
// and run schema initialization, authorization, D1 state reads, and scrypt in RotaService.
export class RotaService extends DurableObject {
	override fetch(request: Request): Promise<Response> {
		return api.fetch(request);
	}
}

export default {
	async scheduled(_event: ScheduledController, env: { DB: D1Database }): Promise<void> {
		await env.DB.prepare(VERSION_TABLE_SQL).run();
		await pruneVersions(env.DB).run();
	},
	fetch(request: Request, _env: unknown, ctx: ExecutionContext): Promise<Response> | Response {
		const fast = handleEdgeRequest(request);
		if (fast) return fast;
		// A constant name prevents callers from choosing an object or bypassing
		// the shared initialization and authorization path.
		return ctx.exports.RotaService.getByName("rota-api").fetch(request);
	},
} satisfies ExportedHandler<{ DB: D1Database }>;
