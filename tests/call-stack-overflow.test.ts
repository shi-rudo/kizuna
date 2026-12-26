import { describe, expect, it, vi } from "vitest";
import {
	ContainerBuilder,
	ContainerValidationError,
	ServiceResolutionError,
} from "../src/api/index.js";
import { ResolutionStack } from "../src/api/resolution-stack.js";
import { ServiceCatalog } from "../src/core/services/service-catalog.js";

// Where a call stack overflows is not predictable, so these tests cause the
// state that an overflow leaves behind.
describe("the state after a call stack overflow that the application caught", () => {
	it.each([
		["shallow", 3],
		["deep", 20],
	])("takes a step that an overflow left behind off a %s stack", (_name, depth) => {
		const stack = new ResolutionStack();
		const step = (level: number): void =>
			stack.track(
				`key${level}`,
				(next: number) => {
					if (next < depth) {
						step(next);
					} else {
						(stack as unknown as { depth: number }).depth++;
					}
				},
				level + 1,
				undefined,
			);

		step(0);

		expect(stack.path).toEqual([]);
		expect(() => step(0)).not.toThrow();
	});

	it("records no lookups for a transient whose creation could not start", () => {
		const events: unknown[] = [];
		const container = new ContainerBuilder()
			.registerSingletonFactory("config", () => 1)
			.registerTransientFactory("job", (current) => current.get("config"))
			.build({ diagnostics: { listener: (event) => events.push(event) } });
		const prototype = ServiceCatalog.prototype as unknown as {
			checkedFor(): unknown;
			noteTransientLookup(key: string): void;
		};
		const overflow = vi
			.spyOn(prototype, "checkedFor")
			.mockImplementationOnce(() => {
				throw new RangeError("Maximum call stack size exceeded");
			});
		const note = vi.spyOn(prototype, "noteTransientLookup");
		try {
			expect(() => container.get("job")).toThrow(ServiceResolutionError);
			container.get("config");

			expect(note).not.toHaveBeenCalled();
		} finally {
			overflow.mockRestore();
			note.mockRestore();
		}
	});
});

describe("a thrown value that rejects instanceof", () => {
	it("is the cause of a ServiceResolutionError", () => {
		const { proxy, revoke } = Proxy.revocable({}, {});
		revoke();
		const container = new ContainerBuilder()
			.registerSingletonFactory("db", () => {
				throw proxy;
			})
			.build();

		let error: unknown;
		try {
			container.get("db");
		} catch (caught) {
			error = caught;
		}

		expect(error).toBeInstanceOf(ServiceResolutionError);
		expect((error as ServiceResolutionError).serviceKey).toBe("db");
		expect((error as ServiceResolutionError).cause === proxy).toBe(true);
	});
});

describe("the message of a ContainerValidationError", () => {
	const missing = (count: number) => {
		const builder = new ContainerBuilder();
		for (let index = 0; index < count; index++) {
			builder.registerSingletonFactory(
				`service${index}`,
				["missing"] as never,
				() => index,
			);
		}
		try {
			builder.build();
		} catch (error) {
			return error as ContainerValidationError;
		}
		throw new Error("build() did not throw");
	};

	it("lists 20 issues and counts the others", () => {
		const error = missing(21);

		expect(error).toBeInstanceOf(ContainerValidationError);
		expect(error.issues).toHaveLength(21);
		expect(error.message).toContain("'service19'");
		expect(error.message).not.toContain("'service20'");
		expect(error.message).toMatch(/- … and 1 more in `issues`$/);
	});

	it("lists all of 20 issues", () => {
		const { issues, message } = missing(20);

		expect(message.split("\n").slice(1)).toEqual(
			issues.map((issue) => `- [${issue.code}] ${issue.message}`),
		);
	});
});
