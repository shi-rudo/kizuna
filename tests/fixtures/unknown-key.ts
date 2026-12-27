import { ContainerBuilder } from "kizuna-under-test";

const container = new ContainerBuilder()
	.registerSingletonFactory("logger", () => 1)
	.build();

container.get("loger");
