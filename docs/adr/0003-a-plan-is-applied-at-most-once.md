# 0003: A plan is applied at most once

**Status:** accepted

`approve` claims the plan before applying it. The claim is a file created with the `wx` flag, so the operating system picks a single winner even though each `pnpm approve` is its own process. `request_apply` only moves a plan out of `planned`; repeating it while the plan waits is harmless, and it is refused once the plan is applying, applied or failed.

**Why:** model tests with tear found two ways around "one approval, one apply". Two people approving at once both read `pending_approval` and the gateway ran both applies; when creating resources, only OpenTofu's state lock and Kubernetes' `AlreadyExists` stopped the second one. And an agent could call `request_apply` on an applied plan, which put it back in the approval queue: approving it again rolled a real Deployment back to its old image.

**Consequence:** the claim is never released. If the apply fails, or the process dies halfway, the plan stays closed and the agent must plan again. Retrying the same plan automatically could repeat a change that did go through.
