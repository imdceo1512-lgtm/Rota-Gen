import { bindings, defineConfig, triggers, exports as workerExports } from "cf/config";
import * as entrypoint from "./src/edge.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "rota-gen-api",
		compatibilityDate: "2026-12-17",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		triggers: [triggers.scheduled({ schedule: "5 0 * * *" })],
		exports: {
			RotaService: workerExports.durableObject({ storage: "sqlite" }),
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
		env: {
			DB: bindings.d1({
				id: "d8db18b0-71f4-4e52-99e6-0267b8839807",
				name: "rota-gen-db",
			}),
			SESSION_SECRET: bindings.secret(),
			INITIAL_ADMIN_PASSWORD: bindings.secret(),
			ALLOWED_ORIGIN: bindings.text("https://imdceo1512-lgtm.github.io"),
		},
	},
});
