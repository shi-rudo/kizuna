import {
	ContainerBuilder,
	type InterfaceToken,
	interfaceToken,
	ServiceContainerToken,
} from "@shirudo/kizuna";
import {
	borrowClock,
	type Clock,
	ClockToken,
	commonJsContainer,
} from "./package-exchange-commonjs.cjs";

// This ES module and the CommonJS file exchange containers and tokens in both
// directions, so both must see the same types.
const tokenOfThisFile = interfaceToken<Clock>()("Clock");
const commonJsToken: InterfaceToken<Clock, "Clock"> = ClockToken;

const fromCommonJs: number = commonJsContainer.get(tokenOfThisFile).now();
const self: typeof commonJsContainer = commonJsContainer.get(
	ServiceContainerToken,
) as typeof commonJsContainer;

const container = new ContainerBuilder()
	.borrowSingletonFrom(commonJsContainer, commonJsToken)
	.build();
const borrower = borrowClock(container, tokenOfThisFile);
const fromBorrower: number = borrower.get(ClockToken).now();

const builder: ContainerBuilder<{ Clock: Clock }> =
	new ContainerBuilder().registerSingletonInterface(
		ClockToken,
		class implements Clock {
			now(): number {
				return fromCommonJs + fromBorrower;
			}
		},
	);

void self;
void builder;
