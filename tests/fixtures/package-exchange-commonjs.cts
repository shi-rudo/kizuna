import {
	ContainerBuilder,
	interfaceToken,
	type RootServiceContainer,
} from "@shirudo/kizuna";

export interface Clock {
	now(): number;
}

class SystemClock implements Clock {
	now(): number {
		return 1;
	}
}

export const ClockToken = interfaceToken<Clock>()("Clock");

export const commonJsContainer = new ContainerBuilder()
	.registerSingletonInterface(ClockToken, SystemClock)
	.build();

export const borrowClock = (
	source: RootServiceContainer<{ Clock: Clock }>,
	token: typeof ClockToken,
) => new ContainerBuilder().borrowSingletonFrom(source, token).build();
