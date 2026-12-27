# Diagnostics

Kizuna never writes to the console. It reports diagnostic events to a listener
that `build()` receives. Scopes report to the listener of their root container.

Pass a listener in production, at least for `error` events. Without a
listener, Kizuna drops a cleanup failure that no caller waits for: no event,
no log, and no rejection.

## Log every event

```typescript
// The logger exists before the container. pino writes an Error in the field
// `error` as {} unless a serializer is set.
const logger = pino({ serializers: { error: pino.stdSerializers.err } });

const container = builder
  .registerSingletonFactory('logger', () => logger)
  .build({
    diagnostics: {
      level: 'debug', // optional, the default is 'warn'
      listener: ({ level, message, ...fields }) =>
        logger[level](fields, message),
    },
  });
```

The `logger` registration owns `logger`, because its factory returns an
object that exists outside the container. If `logger` has a cleanup hook, the
root container calls it at shutdown. See
[common-mistakes.md](common-mistakes.md#high-returning-a-shared-object-from-a-singleton-or-scoped-factory).

Each event has a `code`, a `level`, and a `message`. The level names match
common logger methods (`error`, `warn`, `debug`), so this listener does not
check the code. Pass the other fields of the event as the structured log fields.
Leave out `level` and `message`, because the logger writes its own.

`UNAWAITED_CLEANUP_FAILED` carries the reason of the failure in `error`. Many
JSON loggers write an `Error` as `{}`. Configure a serializer for the field, as
the example does for pino.

The `level` option is a threshold. `error` delivers only failures that no
other channel reports. The default `warn` also delivers transient values that
Kizuna never cleans up and lookups of undeclared dependencies. `debug` also
delivers build, scope, disposal, and creation events. Use `debug` for development and troubleshooting.

## Events

| `code` | `level` | Fields | Use |
| --- | --- | --- | --- |
| `UNAWAITED_CLEANUP_FAILED` | `error` | `serviceKey`, `lifetime`, `operation`, `error` | Alert on cleanup that failed without a waiting caller |
| `CONTAINER_BUILT` | `debug` | `keyCount`, `registrationCount`, `validation` | Log the startup configuration |
| `SCOPE_STARTED` | `debug` | none | Compare with scope disposals to detect scopes that are never disposed |
| `CONTAINER_DISPOSED` | `debug` | `container`, `mode`, `failureCount` | Confirm shutdown and match scope disposals |
| `SERVICE_CREATED` | `debug` | `serviceKey`, `lifetime`, `container`, `path` | Find services that are created more often than expected |
| `DISPOSABLE_TRANSIENT` | `warn` | `serviceKey`, `container`, `path` | Find transient values whose cleanup hook nobody calls |
| `UNDECLARED_DEPENDENCY` | `warn` | `serviceKey`, `lifetime`, `dependencyKey` | Find lookups that validation cannot check |

If `SCOPE_STARTED` events grow faster than the `CONTAINER_DISPOSED` events of
scopes, look for a scope that a response event disposes. Such an event does not fire for a
request that the client aborts. Dispose the scope in `finally` after the
handler instead.

`UNAWAITED_CLEANUP_FAILED` covers five cases:

- A singleton or scoped factory disposes its own container with
  `disposeAsync()` and returns a Promise value. `disposeAsync()` does not wait
  for that value, so its cleanup failure has no other channel.
- `dispose()` starts an asynchronous cleanup that it cannot wait for. The
  `DisposalError` contains a `TypeError`, and the later rejection arrives as
  this event.
- A cleanup fails after the signal of `disposeAsync()` aborts. The
  `DisposalError` contains `signal.reason` for that service, and the later
  failure arrives as this event.
- A cleanup that starts after the abort fails: a service below a consumer
  cleanup that the abort gave up on, or a cleanup that still waited for a
  slot. Kizuna starts it in the background once its consumers settled or a
  slot frees; the `DisposalError` already contains `signal.reason` for it.
- A cleanup fails after the work of `runInScope()` failed. The caller gets the
  error of the work.

Without a listener, Kizuna drops these failures. No other channel reports
them.

`SERVICE_CREATED` reports each value that a lifecycle created. A cache hit
reports nothing. `path` is the resolution chain of the container that resolved
the value, for example `['userService', 'database']`. `container` names that
resolving container. A singleton always reports `root`, also when a scope asks
for it first: the root container creates and owns it. The `path` of a
singleton starts at the first singleton in the chain. `lifetime` names the
owner only for a singleton: the root container. A scoped value belongs to a
scope that the event does not identify, and Kizuna does not own transient
values.

`UNDECLARED_DEPENDENCY` reports a creation that resolved a key with a lookup
of its own, while its registration does not declare that key. A lookup of its
own goes through the container that its factory received, or through any
container of the root that the creation calls. Kizuna does not count the keys
that it injects for a declared key. `build()` and `validate()` see only
declared keys, so they cannot check a missing key, a cycle, or a captive
dependency through this lookup. Declare the key after the factory, or use the
form with a key array. A factory that chooses its key at runtime reports each
key that it resolves: declare every key that it can choose, or ignore the code
in the listener. Do not declare a scoped key that a singleton creation
resolves through a scope that it starts itself: `build()` rejects the
declaration as a captive dependency. Use the value only
while that scope is open, and ignore the code for this key. A root container and
its scopes report each registration and
key once, after a creation returned its value. Only the lookups until then
count: an `async` factory reports the lookups before its first `await`, also
when its Promise rejects later, and none after it. A transient value that a
creation resolves reports its own lookups; the creation around it does not
report them again.

`DISPOSABLE_TRANSIENT` reports a transient registration that created a value
with `[Symbol.asyncDispose]`, `[Symbol.dispose]`, or `dispose()`. Kizuna does
not track transient values, so it never invokes that hook. A root container
and its scopes report each key once. Register the service as singleton or
scoped if the container must clean it up. Ignore the event for a key whose
callers clean up the value themselves, for example with `using`.

Kizuna does not wait for a Promise value, so a transient `async` factory
produces no event. Kizuna returns that Promise unchanged, and a handler on it
hides a rejection that the caller ignores. Register an `async` resource
that needs cleanup as scoped, so that `disposeAsync()` waits for the Promise
and cleans up its value:

```typescript
.registerScopedFactory('connection', async () => pool.connect())
```

## React to one event

The event union is open. Later versions can add codes. Branch on the codes that
you handle and ignore the others. Do not use an exhaustive `switch` with a
`never` check.

```typescript
listener: (event) => {
  if (event.code === 'UNAWAITED_CLEANUP_FAILED') {
    alerts.notify(event.serviceKey, event.error);
  }
},
```

## Limits

- Events carry no durations. Cloudflare Workers does not advance
  `performance.now()` or `Date.now()` during synchronous work.
- Kizuna reports no event for a cache hit.
- The events carry no scope identity. The counts show that scopes leak, not
  which ones.
- The listener runs inside Kizuna calls, for example inside `build()` and
  `get()`. Create its logger before `build()`, and do not resolve services
  from the container inside the listener.
- If the listener throws or returns a Promise that rejects, Kizuna completes
  its own operation unchanged. The error goes to the optional
  `diagnostics.onListenerError(error, event)` handler (type
  `DiagnosticListenerErrorHandler`). Without it, Kizuna discards the error, so
  a failing logger cannot end the process, but it also stays silent. Kizuna
  also discards an error or a rejection of the handler. The handler runs
  inside Kizuna calls with the same limits as the listener: its logger exists
  before `build()`, and it does not resolve services from the container.
