// A library exports its container, so TypeScript must be able to write the
// inferred types into a declaration file.
import { ContainerBuilder, interfaceToken } from "kizuna-under-test";

interface User {
	readonly id: string;
}
const CurrentUser = interfaceToken<User>()("currentUser");
const Tenant = interfaceToken<string>()("tenant");

export const container = new ContainerBuilder()
	.declareScopeValue(CurrentUser)
	.build();
export const scope = container.startScope({
	values: { currentUser: { id: "u1" } },
});
export const tenants = (builder: ContainerBuilder<{ currentUser: User }>) =>
	builder.declareScopeValue(Tenant);
export const combined = new ContainerBuilder()
	.declareScopeValue(CurrentUser)
	.include(tenants)
	.build();
export interface AppContainer extends ReturnType<typeof build> {}
export const build = () =>
	new ContainerBuilder().declareScopeValue(CurrentUser).build();
combined.startScope({ values: { currentUser: { id: "u1" }, tenant: "t" } });

const plain = new ContainerBuilder().build();
export const plainStart = plain.startScope.bind(plain);
export const plainApi = { runInScope: plain.runInScope };
export const start = container.startScope.bind(container);
export const api = { runInScope: container.runInScope };
