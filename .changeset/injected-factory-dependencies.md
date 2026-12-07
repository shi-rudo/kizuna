---
"@shirudo/kizuna": minor
---

Add a factory form that receives its dependencies. Pass an array of keys before the factory, for example `registerSingletonFactory('bookingService', ['bookingRepository', 'paymentGateway'], (repository, gateway) => new BookingService(repository, gateway))`.

- The factory receives the resolved values in key order. It does not receive the container.
- TypeScript gets each parameter type from its key. A multi-registration key gives an array, and a Promise factory value stays a Promise.
- The keys are declared dependencies. `validate()` and `build()` report missing keys, cycles, and captive dependencies, and cleanup order uses the keys.
- Every `register*Factory()` and `add*Factory()` method accepts the form. The form with the container stays unchanged.
