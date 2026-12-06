# fieldwork conventions (reference: `src/modules/customers`)

**Files.** kebab-case. Domain: `customer.ts`, `email.ts`, `customer-errors.ts`, `customer-events.ts`. Ports: `application/ports/customer-repository.ts` (no `.repository.ts` suffix outside persistence). Use cases: `application/use-cases/<verb>-<noun>.ts`, one class each (`RegisterCustomer`). DTOs: `dto/<thing>.dto.ts` (types only, no imports) + `dto/<thing>.mapper.ts`. Adapters: `infrastructure/persistence/in-memory-<thing>.repository.ts`, `infrastructure/http/<module>.routes.ts` + `<module>.schemas.ts`. Relative imports with `.js` (no aliases), `import type` for types; packages first, a blank line, then relative imports sorted by path (so `shared/` comes first).

**Domain.** Classes with a private constructor, a static factory returning `Result` (`Customer.register(id, input, now)`), getters, and immutable updates (`changeTier()` returns a new instance). Validate with `shared/kernel/guards.ts` (`requireText`, `optionalText`, `requireInteger`, `requireIsoDateTime`). Named errors live in `<thing>-errors.ts`; events are factories in `<thing>-events.ts`:
```ts
export type CustomerTierChangedEvent = DomainEvent<'customers.tier-changed', CustomerTierChangedPayload>;
export function customerTierChanged(customer: Customer, previousTier: CustomerTier, occurredAt: Date) { … }
```

**Use cases.** Constructor-injected ports (positional `private readonly`), one `execute(input)` taking a single input object, returning `Promise<Result<Dto>>` — DTOs, never entities. Early-return the `Err`; save, then publish, then return:
```ts
async execute(input: ChangeCustomerTierInput): Promise<Result<CustomerDto>> {
  const customer = await this.customers.findById(input.customerId);
  if (!customer) {
    return err(customerNotFound(input.customerId));
  }
  const updated = customer.changeTier(input.tier);
  await this.customers.save(updated);
  await this.eventBus.publish(customerTierChanged(updated, customer.tier, this.clock.now()));
  return ok(toCustomerDto(updated));
}
```
Time and ids only via injected `Clock` / `IdGenerator`. List inputs extend `PageRequest` and return `Page<Dto>` (`mapPage(page, toCustomerDto)`).

**Errors.** `DomainError.notFound | validation | conflict | invalidState | forbidden(message, details?)` → HTTP 404 / 400 / 409 / 422 / 403. Body: `{ error: { code, message, details? } }`. Never throw for business failures.

**Facade.** `application/<module>-api.ts` holds `interface <Module>Api` plus `class <Module>Facade implements <Module>Api`, which delegates to use cases. Getters return `Result<Dto>`; predicates return `boolean` (`customerExists`, `siteBelongsToCustomer`).

**Persistence.** Repositories are async and wrap `InMemoryStore<T>` (`shared/infrastructure/persistence/in-memory-store.ts`). The store deep-copies on `set` and on every read (`get`, `find`, `filter`), so callers never share stored state by reference. Every module uses it; entities keep state in ordinary fields (no `#private`, no functions).
```ts
private readonly customers = new InMemoryStore<Customer>();
async findById(id: EntityId) { return this.customers.get(id); }
```

**Module wiring.** `<module>.module.ts` exports `create<Module>Module(deps)` returning `{ api, registerRoutes }`. Deps: `clock`, `idGenerator`, `eventBus` plus other modules' APIs (`customers: CustomersApi`, imported from `../customers/index.js`). Event subscriptions go in the same function, after the use cases are built:
```ts
deps.eventBus.subscribe<WorkOrderCompletedEvent>('workorders.completed', (event) =>
  useCases.draftInvoiceForWorkOrder.execute({ workOrderId: event.payload.id }));
```
`registerRoutes: (app) => { app.register(<module>Routes, { useCases }); }` (`app: HttpServer`, no `fastify` import). `index.ts` re-exports only the API type, DTO types, event types and `create<Module>Module`. In `app.ts`, add a module in dependency order: `const scheduling = createSchedulingModule({ ...shared, customers: customers.api }); scheduling.registerRoutes(app);`

**HTTP.** Routes file exports `<Module>UseCases` and a `FastifyPluginAsync`. Schemas check shape only (types, enums, required); rules live in the domain. Parse with `parseParams` / `parseQuery` / `parseBody` (throws → 400 with `details.issues`), call one use case, answer with `sendResult(reply, result, status?)`:
```ts
app.post('/customers/:id/sites', async (request, reply) => {
  const { id } = parseParams(customerParamsSchema, request);
  const body = parseBody(addSiteBodySchema, request);
  const result = await useCases.addSite.execute({ customerId: id, ...body });
  return sendResult(reply, result, 201);
});
```
Lists: `paginationQuerySchema.extend({ … })`. 201 for creation, 204 for DELETE. Routes import use cases and DTOs, never domain or persistence.

**Tests.** Globals (`describe`/`it`/`expect`), no imports from vitest. Unit: `test/unit/<module>/{domain,application}`, a local `setup()` building in-memory repositories and `createTestContext()` (`FixedClock` at `TEST_NOW`, `SequentialIdGenerator`, `RecordingEventBus` with `ofType()`); unwrap with `expectOk` / `expectErr`. Builders in `test/support/builders/<module>.ts` (`customerInput()`, `aCustomer(id)`); HTTP helpers in `test/support/http/<module>.ts` (`createCustomer(app)`). Integration: `({ app } = buildTestApp())` in `beforeEach`, `app.close()` in `afterEach`, `app.inject(...)`, `response.json<Dto>()`. Ids are `00000000-0000-4000-8000-00000000000N` in creation order.
