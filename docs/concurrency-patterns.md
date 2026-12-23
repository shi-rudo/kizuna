# Concurrency patterns

This guide is now a page of the documentation:
[Concurrency](./src/content/docs/guides/concurrency.md).

The rules in short:

- Build one container in each worker, thread, or process. Send only data between
  them.
- Start one scope for each request, job, or message. Dispose the scope after the
  work is complete.
- Kizuna is not thread-safe, and it has no locks. All requests of a process share
  the singletons, so your application protects their state.
