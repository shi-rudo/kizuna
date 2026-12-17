// Generated: two chains of 60 modules that add to one multi-registration key.
// In the first chain, only the first module widens the service type of
// "plugins". In the second chain, each module adds a service type of its own
// to "handlers", so each include widens the key. Both must compile without
// errors.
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

class Handler1x {
	readonly kind = "handler1x";
}
const handlerModule1 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler1xCount", () => 1)
		.addSingleton("handlers", Handler1x);
class Handler2x {
	readonly kind = "handler2x";
}
const handlerModule2 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler2xCount", () => 2)
		.addSingleton("handlers", Handler2x);
class Handler3x {
	readonly kind = "handler3x";
}
const handlerModule3 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler3xCount", () => 3)
		.addSingleton("handlers", Handler3x);
class Handler4x {
	readonly kind = "handler4x";
}
const handlerModule4 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler4xCount", () => 4)
		.addSingleton("handlers", Handler4x);
class Handler5x {
	readonly kind = "handler5x";
}
const handlerModule5 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler5xCount", () => 5)
		.addSingleton("handlers", Handler5x);
class Handler6x {
	readonly kind = "handler6x";
}
const handlerModule6 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler6xCount", () => 6)
		.addSingleton("handlers", Handler6x);
class Handler7x {
	readonly kind = "handler7x";
}
const handlerModule7 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler7xCount", () => 7)
		.addSingleton("handlers", Handler7x);
class Handler8x {
	readonly kind = "handler8x";
}
const handlerModule8 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler8xCount", () => 8)
		.addSingleton("handlers", Handler8x);
class Handler9x {
	readonly kind = "handler9x";
}
const handlerModule9 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler9xCount", () => 9)
		.addSingleton("handlers", Handler9x);
class Handler10x {
	readonly kind = "handler10x";
}
const handlerModule10 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler10xCount", () => 10)
		.addSingleton("handlers", Handler10x);
class Handler11x {
	readonly kind = "handler11x";
}
const handlerModule11 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler11xCount", () => 11)
		.addSingleton("handlers", Handler11x);
class Handler12x {
	readonly kind = "handler12x";
}
const handlerModule12 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler12xCount", () => 12)
		.addSingleton("handlers", Handler12x);
class Handler13x {
	readonly kind = "handler13x";
}
const handlerModule13 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler13xCount", () => 13)
		.addSingleton("handlers", Handler13x);
class Handler14x {
	readonly kind = "handler14x";
}
const handlerModule14 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler14xCount", () => 14)
		.addSingleton("handlers", Handler14x);
class Handler15x {
	readonly kind = "handler15x";
}
const handlerModule15 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler15xCount", () => 15)
		.addSingleton("handlers", Handler15x);
class Handler16x {
	readonly kind = "handler16x";
}
const handlerModule16 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler16xCount", () => 16)
		.addSingleton("handlers", Handler16x);
class Handler17x {
	readonly kind = "handler17x";
}
const handlerModule17 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler17xCount", () => 17)
		.addSingleton("handlers", Handler17x);
class Handler18x {
	readonly kind = "handler18x";
}
const handlerModule18 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler18xCount", () => 18)
		.addSingleton("handlers", Handler18x);
class Handler19x {
	readonly kind = "handler19x";
}
const handlerModule19 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler19xCount", () => 19)
		.addSingleton("handlers", Handler19x);
class Handler20x {
	readonly kind = "handler20x";
}
const handlerModule20 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler20xCount", () => 20)
		.addSingleton("handlers", Handler20x);
class Handler21x {
	readonly kind = "handler21x";
}
const handlerModule21 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler21xCount", () => 21)
		.addSingleton("handlers", Handler21x);
class Handler22x {
	readonly kind = "handler22x";
}
const handlerModule22 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler22xCount", () => 22)
		.addSingleton("handlers", Handler22x);
class Handler23x {
	readonly kind = "handler23x";
}
const handlerModule23 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler23xCount", () => 23)
		.addSingleton("handlers", Handler23x);
class Handler24x {
	readonly kind = "handler24x";
}
const handlerModule24 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler24xCount", () => 24)
		.addSingleton("handlers", Handler24x);
class Handler25x {
	readonly kind = "handler25x";
}
const handlerModule25 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler25xCount", () => 25)
		.addSingleton("handlers", Handler25x);
class Handler26x {
	readonly kind = "handler26x";
}
const handlerModule26 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler26xCount", () => 26)
		.addSingleton("handlers", Handler26x);
class Handler27x {
	readonly kind = "handler27x";
}
const handlerModule27 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler27xCount", () => 27)
		.addSingleton("handlers", Handler27x);
class Handler28x {
	readonly kind = "handler28x";
}
const handlerModule28 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler28xCount", () => 28)
		.addSingleton("handlers", Handler28x);
class Handler29x {
	readonly kind = "handler29x";
}
const handlerModule29 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler29xCount", () => 29)
		.addSingleton("handlers", Handler29x);
class Handler30x {
	readonly kind = "handler30x";
}
const handlerModule30 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler30xCount", () => 30)
		.addSingleton("handlers", Handler30x);
class Handler31x {
	readonly kind = "handler31x";
}
const handlerModule31 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler31xCount", () => 31)
		.addSingleton("handlers", Handler31x);
class Handler32x {
	readonly kind = "handler32x";
}
const handlerModule32 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler32xCount", () => 32)
		.addSingleton("handlers", Handler32x);
class Handler33x {
	readonly kind = "handler33x";
}
const handlerModule33 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler33xCount", () => 33)
		.addSingleton("handlers", Handler33x);
class Handler34x {
	readonly kind = "handler34x";
}
const handlerModule34 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler34xCount", () => 34)
		.addSingleton("handlers", Handler34x);
class Handler35x {
	readonly kind = "handler35x";
}
const handlerModule35 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler35xCount", () => 35)
		.addSingleton("handlers", Handler35x);
class Handler36x {
	readonly kind = "handler36x";
}
const handlerModule36 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler36xCount", () => 36)
		.addSingleton("handlers", Handler36x);
class Handler37x {
	readonly kind = "handler37x";
}
const handlerModule37 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler37xCount", () => 37)
		.addSingleton("handlers", Handler37x);
class Handler38x {
	readonly kind = "handler38x";
}
const handlerModule38 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler38xCount", () => 38)
		.addSingleton("handlers", Handler38x);
class Handler39x {
	readonly kind = "handler39x";
}
const handlerModule39 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler39xCount", () => 39)
		.addSingleton("handlers", Handler39x);
class Handler40x {
	readonly kind = "handler40x";
}
const handlerModule40 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler40xCount", () => 40)
		.addSingleton("handlers", Handler40x);
class Handler41x {
	readonly kind = "handler41x";
}
const handlerModule41 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler41xCount", () => 41)
		.addSingleton("handlers", Handler41x);
class Handler42x {
	readonly kind = "handler42x";
}
const handlerModule42 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler42xCount", () => 42)
		.addSingleton("handlers", Handler42x);
class Handler43x {
	readonly kind = "handler43x";
}
const handlerModule43 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler43xCount", () => 43)
		.addSingleton("handlers", Handler43x);
class Handler44x {
	readonly kind = "handler44x";
}
const handlerModule44 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler44xCount", () => 44)
		.addSingleton("handlers", Handler44x);
class Handler45x {
	readonly kind = "handler45x";
}
const handlerModule45 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler45xCount", () => 45)
		.addSingleton("handlers", Handler45x);
class Handler46x {
	readonly kind = "handler46x";
}
const handlerModule46 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler46xCount", () => 46)
		.addSingleton("handlers", Handler46x);
class Handler47x {
	readonly kind = "handler47x";
}
const handlerModule47 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler47xCount", () => 47)
		.addSingleton("handlers", Handler47x);
class Handler48x {
	readonly kind = "handler48x";
}
const handlerModule48 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler48xCount", () => 48)
		.addSingleton("handlers", Handler48x);
class Handler49x {
	readonly kind = "handler49x";
}
const handlerModule49 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler49xCount", () => 49)
		.addSingleton("handlers", Handler49x);
class Handler50x {
	readonly kind = "handler50x";
}
const handlerModule50 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler50xCount", () => 50)
		.addSingleton("handlers", Handler50x);
class Handler51x {
	readonly kind = "handler51x";
}
const handlerModule51 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler51xCount", () => 51)
		.addSingleton("handlers", Handler51x);
class Handler52x {
	readonly kind = "handler52x";
}
const handlerModule52 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler52xCount", () => 52)
		.addSingleton("handlers", Handler52x);
class Handler53x {
	readonly kind = "handler53x";
}
const handlerModule53 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler53xCount", () => 53)
		.addSingleton("handlers", Handler53x);
class Handler54x {
	readonly kind = "handler54x";
}
const handlerModule54 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler54xCount", () => 54)
		.addSingleton("handlers", Handler54x);
class Handler55x {
	readonly kind = "handler55x";
}
const handlerModule55 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler55xCount", () => 55)
		.addSingleton("handlers", Handler55x);
class Handler56x {
	readonly kind = "handler56x";
}
const handlerModule56 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler56xCount", () => 56)
		.addSingleton("handlers", Handler56x);
class Handler57x {
	readonly kind = "handler57x";
}
const handlerModule57 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler57xCount", () => 57)
		.addSingleton("handlers", Handler57x);
class Handler58x {
	readonly kind = "handler58x";
}
const handlerModule58 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler58xCount", () => 58)
		.addSingleton("handlers", Handler58x);
class Handler59x {
	readonly kind = "handler59x";
}
const handlerModule59 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler59xCount", () => 59)
		.addSingleton("handlers", Handler59x);
class Handler60x {
	readonly kind = "handler60x";
}
const handlerModule60 = (builder: ContainerBuilder) =>
	builder
		.registerSingletonFactory("handler60xCount", () => 60)
		.addSingleton("handlers", Handler60x);

const handlers = new ContainerBuilder()
	.include(handlerModule1)
	.include(handlerModule2)
	.include(handlerModule3)
	.include(handlerModule4)
	.include(handlerModule5)
	.include(handlerModule6)
	.include(handlerModule7)
	.include(handlerModule8)
	.include(handlerModule9)
	.include(handlerModule10)
	.include(handlerModule11)
	.include(handlerModule12)
	.include(handlerModule13)
	.include(handlerModule14)
	.include(handlerModule15)
	.include(handlerModule16)
	.include(handlerModule17)
	.include(handlerModule18)
	.include(handlerModule19)
	.include(handlerModule20)
	.include(handlerModule21)
	.include(handlerModule22)
	.include(handlerModule23)
	.include(handlerModule24)
	.include(handlerModule25)
	.include(handlerModule26)
	.include(handlerModule27)
	.include(handlerModule28)
	.include(handlerModule29)
	.include(handlerModule30)
	.include(handlerModule31)
	.include(handlerModule32)
	.include(handlerModule33)
	.include(handlerModule34)
	.include(handlerModule35)
	.include(handlerModule36)
	.include(handlerModule37)
	.include(handlerModule38)
	.include(handlerModule39)
	.include(handlerModule40)
	.include(handlerModule41)
	.include(handlerModule42)
	.include(handlerModule43)
	.include(handlerModule44)
	.include(handlerModule45)
	.include(handlerModule46)
	.include(handlerModule47)
	.include(handlerModule48)
	.include(handlerModule49)
	.include(handlerModule50)
	.include(handlerModule51)
	.include(handlerModule52)
	.include(handlerModule53)
	.include(handlerModule54)
	.include(handlerModule55)
	.include(handlerModule56)
	.include(handlerModule57)
	.include(handlerModule58)
	.include(handlerModule59)
	.include(handlerModule60)
	.build();

export const lastCount: number = handlers.get("handler60xCount");
export const firstHandler = handlers
	.getAll("handlers")
	.find((handler) => handler instanceof Handler1x);
