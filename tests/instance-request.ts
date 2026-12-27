import type { InstanceSource } from "../src/core/contracts";
import { HeldValues } from "../src/core/services/held-values";

/** Builds a lifecycle source with fixed factory arguments. It needs no resolver. */
export const requestWith = (...args: unknown[]): InstanceSource<void> => ({
	creating: (_, create) =>
		create({ values: new Map() }, new HeldValues(), () => undefined),
	observed: {},
	receivesContainer: false,
	creatingTransient: (_, create) => create(),
	factoryArguments: () => args,
	valueCreated: () => undefined,
	hold: () => undefined,
});

/** A lifecycle source without factory arguments. */
export const noArguments: InstanceSource<void> = requestWith();
