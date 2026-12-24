import { expectTypeOf, test } from "vitest";
import {
	ContainerBuilder,
	interfaceToken,
	type RootServiceContainer,
	type ServiceContainer,
} from "../src";

test("borrowSingletonFrom preserves string-key service types", () => {
	class Logger {}

	class Consumer {
		constructor(readonly logger: Logger) {}
	}

	const source = new ContainerBuilder()
		.registerSingleton("Logger", Logger)
		.build();
	const borrower = new ContainerBuilder()
		.borrowSingletonFrom(source, "Logger")
		.registerScoped("Consumer", Consumer, ["Logger"])
		.build();
	const sourceScope = source.startScope();

	expectTypeOf(source).toMatchTypeOf<
		RootServiceContainer<{ Logger: Logger }>
	>();
	expectTypeOf(sourceScope).toEqualTypeOf<
		ServiceContainer<{ Logger: Logger }>
	>();
	expectTypeOf(borrower.get("Logger")).toEqualTypeOf<Logger>();
	expectTypeOf(borrower.get("Consumer")).toEqualTypeOf<Consumer>();

	// @ts-expect-error Only a root container can lend an owned singleton.
	new ContainerBuilder().borrowSingletonFrom(sourceScope, "Logger");

	// @ts-expect-error The source does not register this key.
	new ContainerBuilder().borrowSingletonFrom(source, "Missing");

	const broadKey: string = "Logger";
	// @ts-expect-error A broad string does not identify one source registration.
	new ContainerBuilder().borrowSingletonFrom(source, broadKey);

	const unionKey: "Logger" | "Missing" = "Logger" as "Logger" | "Missing";
	// @ts-expect-error Every possible key must be registered in the source.
	new ContainerBuilder().borrowSingletonFrom(source, unionKey);
});

test("borrowSingletonFrom rejects a union of registered keys", () => {
	class Database {}

	const First = interfaceToken<Database>()("first");
	const Second = interfaceToken<Database>()("second");
	const source = new ContainerBuilder()
		.registerSingleton("primary", Database)
		.registerSingleton("replica", Database)
		.registerSingletonInterface(First, Database)
		.registerSingletonInterface(Second, Database)
		.build();
	const key = "primary" as "primary" | "replica";
	const token = First as typeof First | typeof Second;
	const mixed = First as typeof First | "primary";

	// @ts-expect-error The call borrows one key, so a union would claim too many.
	new ContainerBuilder().borrowSingletonFrom(source, key);
	// @ts-expect-error A union of tokens would claim too many keys as well.
	new ContainerBuilder().borrowSingletonFrom(source, token);
	// @ts-expect-error A union of a token and a key is not one fixed key.
	new ContainerBuilder().borrowSingletonFrom(source, mixed);

	const borrower = new ContainerBuilder()
		.borrowSingletonFrom(source, "primary")
		.borrowSingletonFrom(source, Second)
		.build();
	expectTypeOf(borrower.get("primary")).toEqualTypeOf<Database>();
	expectTypeOf(borrower.get(Second)).toEqualTypeOf<Database>();
});

test("borrowSingletonFrom preserves interface-token service types", () => {
	interface Clock {
		now(): number;
	}

	class SystemClock implements Clock {
		now(): number {
			return Date.now();
		}
	}

	const Clock = interfaceToken<Clock>()("Clock");
	const WrongClock = interfaceToken<{ timezone(): string }>()("Clock");
	const MissingClock = interfaceToken<Clock>()("MissingClock");
	const source = new ContainerBuilder()
		.registerSingletonInterface(Clock, SystemClock)
		.build();
	const borrower = new ContainerBuilder()
		.borrowSingletonFrom(source, Clock)
		.build();

	expectTypeOf(borrower.get(Clock)).toEqualTypeOf<Clock>();

	// @ts-expect-error The token service type does not match the source registration.
	new ContainerBuilder().borrowSingletonFrom(source, WrongClock);
	// @ts-expect-error The source does not register this token.
	new ContainerBuilder().borrowSingletonFrom(source, MissingClock);
});
