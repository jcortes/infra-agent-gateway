import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { createGateway } from "../src/gateway.js";
import { createFakeWorld } from "./fakes.js";

/**
 * Model test: tear drives the real gateway through many orders of requests and
 * approvals, two at a time, and checks that one approval never applies twice.
 * Only the external CLIs are fake. Run it with `pnpm test:tear`.
 */
type Act = { op: "request" } | { op: "approve"; human: string };
type Reply = { ok: boolean; status?: string; error?: string };
type Snap = { applies: number; status: string };

const workload = {
  kind: "workload" as const,
  name: "web",
  namespace: "team-apps",
  image: "nginx:1.27",
  replicas: 2,
  cpu: "250m",
  memory: "128Mi",
};

async function open() {
  const world = createFakeWorld();
  const gateway = createGateway(world.ports);
  const { planId } = await gateway.planChange(workload, "agent:claude");
  return { world, gateway, planId };
}

const gatewayHost = host<Awaited<ReturnType<typeof open>>, Act, Reply, Snap>({
  open,
  async act({ gateway, planId }, action) {
    try {
      const { status } =
        action.op === "request"
          ? await gateway.requestApply(planId, "agent:claude")
          : await gateway.approve(planId, `human:${action.human}`);
      return { ok: true, status };
    } catch (error) {
      // Plan ids are random: keep them out of replies so failures replay exactly.
      return { ok: false, error: String(error).replaceAll(planId, "<plan>") };
    }
  },
  async observe({ world, gateway, planId }) {
    return { applies: world.appliedManifests.length, status: (await gateway.getPlan(planId))!.status };
  },
});

/** Both tests share everything but the actions offered. */
const model = (id: string, choices: (status: string) => Choice<Act>[]) =>
  test<Act, { approvals: number }, { gateway: typeof gatewayHost }>({
    id,
    maxSteps: 10,
    concurrency: 2,
    hosts: { gateway: gatewayHost },
    state: () => ({ approvals: 0 }),
    choices: (w) => choices(w.snapshots.gateway.status),
    act(w, action) {
      w.hosts.gateway.send(action);
    },
    reply(w, sent, reply) {
      if (sent.action.op === "approve" && (reply as Reply).ok) w.state.approvals += 1;
    },
    check(w) {
      const { applies, status } = w.snapshots.gateway;
      assert(applies <= 1, "applied-at-most-once", `the same plan was applied ${applies} times`);
      expect(w.state.approvals, "one-success-per-apply").toEqual(applies);
      if (applies === 1) expect(status, "applied-stays-applied").toEqual("applied");
    },
  });

const request = choice<Act>({ op: "request" });
const approvals = [choice<Act>({ op: "approve", human: "ana" }), choice<Act>({ op: "approve", human: "luis" })];

/** Anything, in any order: an agent may ask again after the plan was applied. */
export const reopened = model("applied-plan-stays-closed", () => [request, ...approvals]);

/** The agent asks once; then two people may approve at the same time. */
export const doubleApproval = model("two-humans-one-apply", (status) => (status === "planned" ? [request] : approvals));
