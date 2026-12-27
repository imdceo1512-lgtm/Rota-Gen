import { DurableObject } from "cloudflare:workers";
import api from "./index";

// D1 is the only data store. Co-locate initialization, authorization and reads
// in one SQLite-backed Durable Object, including the full-cost scrypt work.
export class RotaService extends DurableObject {
	override fetch(request: Request): Promise<Response> {
		return api.fetch(request);
	}
}

export default {
	fetch(request: Request, _env: unknown, ctx: ExecutionContext): Promise<Response> {
		// A constant name prevents callers from choosing an object or bypassing
		// the shared initialization and authorization path.
		return ctx.exports.RotaService.getByName("rota-api").fetch(request);
	},
} satisfies ExportedHandler;
