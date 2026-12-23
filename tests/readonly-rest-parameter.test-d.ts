import { ContainerBuilder } from "../src";

class Logger {
	log(): void {}
}

class Fan {
	constructor(...loggers: readonly Logger[]) {
		void loggers;
	}
}

class GenericFan {
	constructor(...loggers: ReadonlyArray<Logger>) {
		void loggers;
	}
}

const base = new ContainerBuilder()
	.registerSingleton("logger", Logger)
	.registerSingletonFactory("name", () => "name");

base.registerSingleton("none", Fan);
base.registerSingleton("fan", Fan, ["logger", "logger"]);
base.registerScoped("generic", GenericFan, ["logger"]);
base.addTransient("handlers", Fan, ["logger"]);

// @ts-expect-error The key holds a string, not a Logger.
base.registerSingleton("wrong", Fan, ["name"]);
