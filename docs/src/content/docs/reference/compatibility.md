---
title: Compatibility
description: What stays stable between versions, and which changes a minor version can contain.
---

Kizuna follows [Semantic Versioning](https://semver.org). From version 1.0.0,
a release that breaks one of these parts gets a new major version:

- the values and types that the package root exports, except as listed below
- the documented behavior of the container and the builder
- the `code` and the fields of each error, validation issue, and diagnostic event

These changes can come in a minor version. Prepare your code for them:

- **New codes.** A new version can add an error class, a validation issue, or a
  diagnostic event. If you use `switch` on a `code`, add a `default` branch. The list
  of codes is open for each other use too. For example, a `Record` type that needs an
  entry for each code does not compile after a new code.
- **New methods and options.** `ServiceContainer` can get new methods. An object
  of your own that implements the whole interface then does not compile until
  you add them. In tests, build a real container with replaced registrations
  instead.
- **New fields and values.** An error, an issue, or an event can get more fields, and
  a field with fixed values, such as `reason`, can get a new value. If you use
  `switch` on such a field, add a `default` branch.
- **End of support for a Node.js version.** A minor version can drop a Node.js release
  line that the Node.js project no longer maintains.
- **A higher minimum version of TypeScript.** A minor version can drop TypeScript
  versions that are more than two years old. The changelog names the new minimum, and
  the peer dependency range changes with it. A patch version never raises the minimum.
- **Corrected types.** A minor version can reject code that compiled before but fails at
  runtime, or whose types did not match the values at runtime.
- **Support for a new version of TypeScript.** A new TypeScript version can reject code
  that compiled before. A minor or patch version of Kizuna can change its types to
  support the new version.

The removal of an API comes only with a new major version. A minor version can mark
the API as deprecated first.

These parts have no guarantee, and any version can change them:

- the text of messages
- the constructors of the error classes; only Kizuna creates these errors
- classes that extend `ContainerBuilder`, and its `protected` members
- everything that the package root does not export, and declarations with the
  tag `@internal`
- the largest number of services in one container that TypeScript can compile. The
  compiler limits the size and the depth of types, and these limits can change with
  each TypeScript version
- the use of two installed copies of Kizuna together. Their types do not match, and
  `instanceof` is `false` for an error of the other copy. Check the `code` of the error
  instead. A library that uses Kizuna in its public API must declare it as a peer
  dependency, so that the application installs one copy
