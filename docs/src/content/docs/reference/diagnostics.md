---
title: Diagnostics
description: Receive events about failed cleanups, undeclared dependencies, scopes, and created services.
---

Kizuna never writes to the console. Pass a listener to `build()` to receive
diagnostic events, for example in your application logger. A listener is a function
that Kizuna calls for each event. Use a listener in
production, at least for `error` events: Kizuna reports some cleanup failures
only through the listener.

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
root container calls it at shutdown.
[Objects from outside the container](/kizuna/guides/factories/#objects-from-outside-the-container)
explains this rule and how to
avoid it.

## Events

Each event has a `code`, a `level`, and a `message`. The level names match
common logger methods, so the listener above logs every event without knowing
its code. It passes all other fields of the event as structured fields. It
leaves out `level` and `message`, because the logger writes its own level and
message.

`UNAWAITED_CLEANUP_FAILED` carries the reason of the failure in `error`. Many
JSON loggers write an `Error` as `{}`, because its message and stack are not
enumerable. Configure the logger to write both, as the example does for pino.

| `code` | `level` | Fields |
| --- | --- | --- |
| `UNAWAITED_CLEANUP_FAILED` | `error` | `serviceKey`, `lifetime`, `operation`, `error` |
| `CONTAINER_BUILT` | `debug` | `keyCount`, `registrationCount`, `validation` |
| `SCOPE_STARTED` | `debug` | none |
| `CONTAINER_DISPOSED` | `debug` | `container`, `mode`, `failureCount` |
| `SERVICE_CREATED` | `debug` | `serviceKey`, `lifetime`, `container`, `path` |
| `DISPOSABLE_TRANSIENT` | `warn` | `serviceKey`, `container`, `path` |
| `UNDECLARED_DEPENDENCY` | `warn` | `serviceKey`, `lifetime`, `dependencyKey` |

## Event details

- `UNAWAITED_CLEANUP_FAILED` reports a cleanup failure when no caller received the error:
  - the Promise value of a factory that disposed its own container with
    `disposeAsync()`
  - an asynchronous cleanup that `dispose()` started but cannot wait for
  - a cleanup that fails after the work of `runInScope()` failed, because the caller
    gets the error of the work
  - a cleanup that fails after the signal of `disposeAsync()` aborts
  - a cleanup that starts after the abort, in the background

  Usually no other channel reports these failures. Without a
  listener, Kizuna drops them: no event, no log, and no rejection.
- The `level` option is a threshold. The default `warn` delivers `error` and
  `warn` events. `error` delivers only `error` events. `debug` delivers all
  events.
- `UNDECLARED_DEPENDENCY` reports a creation that resolved a key with a lookup
  of its own, while its registration does not declare that key. A lookup of its
  own goes through the container that its factory received, or through any
  container of the root that the creation calls. Kizuna does not count the keys
  that it injects for a declared key. `build()` and `validate()` see only
  declared keys, so they cannot check a missing key, a cycle, or a captive
  dependency through this lookup. Declare the key after the factory, or use the
  form with a key array. A factory that chooses its key at runtime reports each
  key that it resolves. Declare every key that it can choose, or ignore the code
  in the listener. Do not declare a scoped key that a singleton creation
  resolves through a scope that it starts itself: `build()` rejects the
  declaration as a captive dependency. Use the value
  only while that scope is open, and ignore the code for this key. A root
  container and its scopes report each registration and
  key once, after a creation returned its value. Only the lookups until then
  count. An `async` factory reports the lookups before its first `await`, also
  when its Promise rejects later. It reports no lookup after that `await`. A
  transient value that a creation resolves reports its own lookups. The creation
  around it does not report them again.
- `DISPOSABLE_TRANSIENT` reports a transient registration that created a value
  with a cleanup hook: `[Symbol.asyncDispose]`, `[Symbol.dispose]`, or
  `dispose()`. Kizuna does not track transient values, so it never invokes that
  hook. A root container and its scopes report each key once, for the first such
  value. `container` and `path` describe that first resolution. Kizuna does not
  wait for a Promise value, so a transient `async` factory produces no event.
  Kizuna returns that Promise unchanged, and a handler on it hides a rejection
  that the caller ignores. Register an `async` resource that needs cleanup as
  scoped or singleton. `disposeAsync()` then waits for the Promise and cleans up
  its value. A factory that returns a shared value, for example a singleton,
  also produces the event. The owner of that value still cleans it up.
- `SERVICE_CREATED` reports each value that Kizuna created. A cache hit
  reports nothing. `path` is the resolution chain, for example
  `['userService', 'database']`. `container` names the container that
  resolved the value. A singleton always reports `root`, also when a scope
  asks for it first: the root container creates and owns each singleton. The
  `path` of a singleton starts at the first singleton in the chain. It does
  not contain the scoped or transient service that asked for that singleton.
- If `SCOPE_STARTED` events keep outnumbering `CONTAINER_DISPOSED` events
  for `container: 'scope'`, the application does not dispose some scopes. The
  events carry no scope identity, so they show that scopes leak, not which
  ones.
- Scopes report to the listener of their root container.
- Events carry no durations. Some runtimes, such as Cloudflare Workers, do not
  advance the clock during synchronous work.
- Later versions can add event codes. To react to specific events, branch on
  the codes you know and ignore the others:

```typescript
listener: (event) => {
  if (event.code === 'UNAWAITED_CLEANUP_FAILED') {
    alerts.notify(event.serviceKey, event.error);
  }
},
```

## Rules for a listener

The listener runs inside Kizuna calls, for example inside `build()` and
`get()`. Create its logger before `build()`, as above, and do not resolve
services from the container inside the listener. If the listener throws or
returns a Promise that rejects, Kizuna completes its own operation unchanged,
and the error cannot end the process. Kizuna passes the error and its event
to the optional `onListenerError` handler, a
`DiagnosticListenerErrorHandler`. Without it, Kizuna discards the error, so a
listener that fails on every event produces no output and no error. Kizuna
also discards an error or a rejection of the handler. The handler runs inside
Kizuna calls too, with the same limits as the listener.

Kizuna calls both functions as methods of the `diagnostics` object. You can
therefore pass a class instance whose methods use `this`.

```typescript
diagnostics: {
  listener: (event) => transport.send(event),
  onListenerError: (error, event) => fallbackLog.write(event.code, error),
},
```
