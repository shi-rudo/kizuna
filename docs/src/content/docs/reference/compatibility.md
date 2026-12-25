---
title: Compatibility
description: What stays stable between versions, and which changes a minor version can contain.
---

Kizuna follows [Semantic Versioning](https://semver.org). From version 1.0.0,
a release that breaks one of these parts gets a new major version:

- the values and types that the package root exports
- the documented behavior of the container and the builder
- the `code` and the fields of each error, validation issue, and diagnostic event

These changes can come in a minor version. Prepare your code for them:

- **New codes.** A new version can add an error class, a validation issue, or a
  diagnostic event. If you use `switch` on a `code`, add a `default` branch.
- **New methods and options.** `ServiceContainer` can get new methods. An object
  of your own that implements the whole interface then does not compile until
  you add them. In tests, build a real container with replaced registrations
  instead.
- **New fields.** An error, an issue, or an event can get more fields.

These parts have no guarantee, and any version can change them:

- the text of messages
- classes that extend `ContainerBuilder`, and its `protected` members
- everything that the package root does not export, and declarations with the
  tag `@internal`
