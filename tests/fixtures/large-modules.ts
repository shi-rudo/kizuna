// A registry with 80 keys that includes 28 modules, each with its own needs.
import { ContainerBuilder } from "../../src/index.js";

export const container = new ContainerBuilder()
	.registerSingletonFactory("s0", () => ({ v0: 1 }))
	.registerSingletonFactory("s1", () => ({ v1: 1 }))
	.registerSingletonFactory("s2", () => ({ v2: 1 }))
	.registerSingletonFactory("s3", () => ({ v3: 1 }))
	.registerSingletonFactory("s4", () => ({ v4: 1 }))
	.registerSingletonFactory("s5", () => ({ v5: 1 }))
	.registerSingletonFactory("s6", () => ({ v6: 1 }))
	.registerSingletonFactory("s7", () => ({ v7: 1 }))
	.registerSingletonFactory("s8", () => ({ v8: 1 }))
	.registerSingletonFactory("s9", () => ({ v9: 1 }))
	.registerSingletonFactory("s10", () => ({ v10: 1 }))
	.registerSingletonFactory("s11", () => ({ v11: 1 }))
	.registerSingletonFactory("s12", () => ({ v12: 1 }))
	.registerSingletonFactory("s13", () => ({ v13: 1 }))
	.registerSingletonFactory("s14", () => ({ v14: 1 }))
	.registerSingletonFactory("s15", () => ({ v15: 1 }))
	.registerSingletonFactory("s16", () => ({ v16: 1 }))
	.registerSingletonFactory("s17", () => ({ v17: 1 }))
	.registerSingletonFactory("s18", () => ({ v18: 1 }))
	.registerSingletonFactory("s19", () => ({ v19: 1 }))
	.registerSingletonFactory("s20", () => ({ v20: 1 }))
	.registerSingletonFactory("s21", () => ({ v21: 1 }))
	.registerSingletonFactory("s22", () => ({ v22: 1 }))
	.registerSingletonFactory("s23", () => ({ v23: 1 }))
	.registerSingletonFactory("s24", () => ({ v24: 1 }))
	.registerSingletonFactory("s25", () => ({ v25: 1 }))
	.registerSingletonFactory("s26", () => ({ v26: 1 }))
	.registerSingletonFactory("s27", () => ({ v27: 1 }))
	.registerSingletonFactory("s28", () => ({ v28: 1 }))
	.registerSingletonFactory("s29", () => ({ v29: 1 }))
	.registerSingletonFactory("s30", () => ({ v30: 1 }))
	.registerSingletonFactory("s31", () => ({ v31: 1 }))
	.registerSingletonFactory("s32", () => ({ v32: 1 }))
	.registerSingletonFactory("s33", () => ({ v33: 1 }))
	.registerSingletonFactory("s34", () => ({ v34: 1 }))
	.registerSingletonFactory("s35", () => ({ v35: 1 }))
	.registerSingletonFactory("s36", () => ({ v36: 1 }))
	.registerSingletonFactory("s37", () => ({ v37: 1 }))
	.registerSingletonFactory("s38", () => ({ v38: 1 }))
	.registerSingletonFactory("s39", () => ({ v39: 1 }))
	.registerSingletonFactory("s40", () => ({ v40: 1 }))
	.registerSingletonFactory("s41", () => ({ v41: 1 }))
	.registerSingletonFactory("s42", () => ({ v42: 1 }))
	.registerSingletonFactory("s43", () => ({ v43: 1 }))
	.registerSingletonFactory("s44", () => ({ v44: 1 }))
	.registerSingletonFactory("s45", () => ({ v45: 1 }))
	.registerSingletonFactory("s46", () => ({ v46: 1 }))
	.registerSingletonFactory("s47", () => ({ v47: 1 }))
	.registerSingletonFactory("s48", () => ({ v48: 1 }))
	.registerSingletonFactory("s49", () => ({ v49: 1 }))
	.registerSingletonFactory("s50", () => ({ v50: 1 }))
	.registerSingletonFactory("s51", () => ({ v51: 1 }))
	.registerSingletonFactory("s52", () => ({ v52: 1 }))
	.registerSingletonFactory("s53", () => ({ v53: 1 }))
	.registerSingletonFactory("s54", () => ({ v54: 1 }))
	.registerSingletonFactory("s55", () => ({ v55: 1 }))
	.registerSingletonFactory("s56", () => ({ v56: 1 }))
	.registerSingletonFactory("s57", () => ({ v57: 1 }))
	.registerSingletonFactory("s58", () => ({ v58: 1 }))
	.registerSingletonFactory("s59", () => ({ v59: 1 }))
	.registerSingletonFactory("s60", () => ({ v60: 1 }))
	.registerSingletonFactory("s61", () => ({ v61: 1 }))
	.registerSingletonFactory("s62", () => ({ v62: 1 }))
	.registerSingletonFactory("s63", () => ({ v63: 1 }))
	.registerSingletonFactory("s64", () => ({ v64: 1 }))
	.registerSingletonFactory("s65", () => ({ v65: 1 }))
	.registerSingletonFactory("s66", () => ({ v66: 1 }))
	.registerSingletonFactory("s67", () => ({ v67: 1 }))
	.registerSingletonFactory("s68", () => ({ v68: 1 }))
	.registerSingletonFactory("s69", () => ({ v69: 1 }))
	.registerSingletonFactory("s70", () => ({ v70: 1 }))
	.registerSingletonFactory("s71", () => ({ v71: 1 }))
	.registerSingletonFactory("s72", () => ({ v72: 1 }))
	.registerSingletonFactory("s73", () => ({ v73: 1 }))
	.registerSingletonFactory("s74", () => ({ v74: 1 }))
	.registerSingletonFactory("s75", () => ({ v75: 1 }))
	.registerSingletonFactory("s76", () => ({ v76: 1 }))
	.registerSingletonFactory("s77", () => ({ v77: 1 }))
	.registerSingletonFactory("s78", () => ({ v78: 1 }))
	.registerSingletonFactory("s79", () => ({ v79: 1 }))
	.include((above: ContainerBuilder<{ s0: { v0: number } }>) =>
		above.registerScopedFactory("m0", ["s0"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s1: { v1: number } }>) =>
		above.registerScopedFactory("m1", ["s1"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s2: { v2: number } }>) =>
		above.registerScopedFactory("m2", ["s2"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s3: { v3: number } }>) =>
		above.registerScopedFactory("m3", ["s3"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s4: { v4: number } }>) =>
		above.registerScopedFactory("m4", ["s4"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s5: { v5: number } }>) =>
		above.registerScopedFactory("m5", ["s5"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s6: { v6: number } }>) =>
		above.registerScopedFactory("m6", ["s6"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s7: { v7: number } }>) =>
		above.registerScopedFactory("m7", ["s7"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s8: { v8: number } }>) =>
		above.registerScopedFactory("m8", ["s8"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s9: { v9: number } }>) =>
		above.registerScopedFactory("m9", ["s9"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s10: { v10: number } }>) =>
		above.registerScopedFactory("m10", ["s10"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s11: { v11: number } }>) =>
		above.registerScopedFactory("m11", ["s11"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s12: { v12: number } }>) =>
		above.registerScopedFactory("m12", ["s12"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s13: { v13: number } }>) =>
		above.registerScopedFactory("m13", ["s13"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s14: { v14: number } }>) =>
		above.registerScopedFactory("m14", ["s14"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s15: { v15: number } }>) =>
		above.registerScopedFactory("m15", ["s15"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s16: { v16: number } }>) =>
		above.registerScopedFactory("m16", ["s16"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s17: { v17: number } }>) =>
		above.registerScopedFactory("m17", ["s17"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s18: { v18: number } }>) =>
		above.registerScopedFactory("m18", ["s18"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s19: { v19: number } }>) =>
		above.registerScopedFactory("m19", ["s19"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s20: { v20: number } }>) =>
		above.registerScopedFactory("m20", ["s20"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s21: { v21: number } }>) =>
		above.registerScopedFactory("m21", ["s21"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s22: { v22: number } }>) =>
		above.registerScopedFactory("m22", ["s22"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s23: { v23: number } }>) =>
		above.registerScopedFactory("m23", ["s23"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s24: { v24: number } }>) =>
		above.registerScopedFactory("m24", ["s24"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s25: { v25: number } }>) =>
		above.registerScopedFactory("m25", ["s25"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s26: { v26: number } }>) =>
		above.registerScopedFactory("m26", ["s26"], (service) => service),
	)
	.include((above: ContainerBuilder<{ s27: { v27: number } }>) =>
		above.registerScopedFactory("m27", ["s27"], (service) => service),
	)
	.build();
