// Generated: a chain of 60 modules that all add to the multi-registration
// key "plugins". The first one widens its service type, so the registry
// after it merges the key. The chain must compile without errors.
import { ContainerBuilder, type MultiRegistration } from "kizuna-under-test";

interface Plugin {
	name: string;
}
interface AuditPlugin extends Plugin {
	audit(): string;
}
class Base {
	ready(): boolean {
		return true;
	}
}

const module1 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage1Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "1" }));
const module2 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage2Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "2" }));
const module3 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage3Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "3" }));
const module4 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage4Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "4" }));
const module5 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage5Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "5" }));
const module6 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage6Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "6" }));
const module7 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage7Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "7" }));
const module8 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage8Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "8" }));
const module9 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage9Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "9" }));
const module10 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage10Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "10" }));
const module11 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage11Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "11" }));
const module12 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage12Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "12" }));
const module13 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage13Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "13" }));
const module14 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage14Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "14" }));
const module15 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage15Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "15" }));
const module16 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage16Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "16" }));
const module17 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage17Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "17" }));
const module18 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage18Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "18" }));
const module19 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage19Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "19" }));
const module20 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage20Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "20" }));
const module21 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage21Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "21" }));
const module22 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage22Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "22" }));
const module23 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage23Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "23" }));
const module24 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage24Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "24" }));
const module25 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage25Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "25" }));
const module26 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage26Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "26" }));
const module27 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage27Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "27" }));
const module28 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage28Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "28" }));
const module29 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage29Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "29" }));
const module30 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage30Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "30" }));
const module31 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage31Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "31" }));
const module32 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage32Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "32" }));
const module33 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage33Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "33" }));
const module34 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage34Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "34" }));
const module35 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage35Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "35" }));
const module36 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage36Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "36" }));
const module37 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage37Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "37" }));
const module38 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage38Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "38" }));
const module39 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage39Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "39" }));
const module40 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage40Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "40" }));
const module41 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage41Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "41" }));
const module42 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage42Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "42" }));
const module43 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage43Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "43" }));
const module44 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage44Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "44" }));
const module45 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage45Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "45" }));
const module46 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage46Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "46" }));
const module47 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage47Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "47" }));
const module48 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage48Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "48" }));
const module49 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage49Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "49" }));
const module50 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage50Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "50" }));
const module51 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage51Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "51" }));
const module52 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage52Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "52" }));
const module53 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage53Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "53" }));
const module54 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage54Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "54" }));
const module55 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage55Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "55" }));
const module56 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage56Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "56" }));
const module57 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage57Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "57" }));
const module58 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage58Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "58" }));
const module59 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage59Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "59" }));
const module60 = (
	builder: ContainerBuilder<{ base: Base; plugins: MultiRegistration<Plugin> }>,
) =>
	builder
		.registerSingletonFactory("stage60Service", ["base"], (base) => base)
		.addSingletonFactory("plugins", (): Plugin => ({ name: "60" }));

const container = new ContainerBuilder()
	.registerSingleton("base", Base)
	.addSingletonFactory(
		"plugins",
		(): AuditPlugin => ({ name: "audit", audit: () => "ok" }),
	)
	.include(module1)
	.include(module2)
	.include(module3)
	.include(module4)
	.include(module5)
	.include(module6)
	.include(module7)
	.include(module8)
	.include(module9)
	.include(module10)
	.include(module11)
	.include(module12)
	.include(module13)
	.include(module14)
	.include(module15)
	.include(module16)
	.include(module17)
	.include(module18)
	.include(module19)
	.include(module20)
	.include(module21)
	.include(module22)
	.include(module23)
	.include(module24)
	.include(module25)
	.include(module26)
	.include(module27)
	.include(module28)
	.include(module29)
	.include(module30)
	.include(module31)
	.include(module32)
	.include(module33)
	.include(module34)
	.include(module35)
	.include(module36)
	.include(module37)
	.include(module38)
	.include(module39)
	.include(module40)
	.include(module41)
	.include(module42)
	.include(module43)
	.include(module44)
	.include(module45)
	.include(module46)
	.include(module47)
	.include(module48)
	.include(module49)
	.include(module50)
	.include(module51)
	.include(module52)
	.include(module53)
	.include(module54)
	.include(module55)
	.include(module56)
	.include(module57)
	.include(module58)
	.include(module59)
	.include(module60)
	.build();

export const last: Base = container.get("stage60Service");
export const plugins: Plugin[] = container.getAll("plugins");
