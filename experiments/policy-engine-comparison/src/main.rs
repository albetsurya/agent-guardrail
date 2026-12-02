use anyhow::{ensure, Context as _, Result};
use cedar_policy::{Authorizer, Context, Decision, Entities, PolicySet, Request};
use opa_wasm::{wasmtime, DefaultContext, Policy, Runtime};
use serde_json::{json, Value};
use std::{env, fs};

#[derive(Clone, Copy)]
struct Case {
    name: &'static str,
    principal: &'static str,
    action: &'static str,
    resource: &'static str,
    expected: &'static str,
}

const CASES: &[Case] = &[
    Case {
        name: "matching agent and resource",
        principal: "calendar-assistant",
        action: "calendar.event.create",
        resource: "team-calendar",
        expected: "ALLOW",
    },
    Case {
        name: "unregistered agent",
        principal: "unknown-agent",
        action: "calendar.event.create",
        resource: "team-calendar",
        expected: "DENY",
    },
    Case {
        name: "revoked agent explicit deny",
        principal: "revoked-agent",
        action: "calendar.event.create",
        resource: "team-calendar",
        expected: "DENY",
    },
    Case {
        name: "wrong target resource",
        principal: "calendar-assistant",
        action: "calendar.event.create",
        resource: "private-calendar",
        expected: "DENY",
    },
    Case {
        name: "wrong action",
        principal: "calendar-assistant",
        action: "calendar.event.delete",
        resource: "team-calendar",
        expected: "DENY",
    },
];

fn cedar_decision(policy: &PolicySet, case: Case) -> Result<&'static str> {
    let principal = format!(r#"Agent::"{}""#, case.principal).parse()?;
    let action = format!(r#"Action::"{}""#, case.action).parse()?;
    let resource = format!(r#"Calendar::"{}""#, case.resource).parse()?;
    let request = Request::new(principal, action, resource, Context::empty(), None)?;
    let response = Authorizer::new().is_authorized(&request, policy, &Entities::empty());
    Ok(match response.decision() {
        Decision::Allow => "ALLOW",
        Decision::Deny => "DENY",
    })
}

struct OpaEvaluator {
    store: wasmtime::Store<()>,
    policy: Policy<DefaultContext>,
}

impl OpaEvaluator {
    async fn load(wasm_path: &str) -> Result<Self> {
        let config = wasmtime::Config::new();
        let engine = wasmtime::Engine::new(&config)?;
        let wasm = fs::read(wasm_path)
            .with_context(|| format!("read OPA Wasm module at {wasm_path}"))?;
        let module = wasmtime::Module::new(&engine, wasm)?;
        let mut store = wasmtime::Store::new(&engine, ());
        let runtime = Runtime::new(&mut store, &module).await?;
        let data = Value::Object(serde_json::Map::new());
        let policy = runtime.with_data(&mut store, &data).await?;

        Ok(Self { store, policy })
    }

    async fn decision(&mut self, case: Case) -> Result<String> {
        let input = json!({
            "principal": { "type": "agent", "id": case.principal },
            "action": { "id": case.action },
            "resource": { "id": case.resource },
            "tenant": "org-demo"
        });

        // OPA's Wasm ABI returns a result set: [{ "result": <policy value> }].
        // An undefined decision is an empty result set and must not be treated as DENY.
        let assignments: Value = self
            .policy
            .evaluate(
                &mut self.store,
                "agentguardrail/authz/decision",
                &input,
            )
            .await?;
        let assignments = assignments
            .as_array()
            .context("OPA evaluation did not return a result-set array")?;
        ensure!(
            assignments.len() == 1,
            "OPA evaluation returned {} assignments; expected exactly one",
            assignments.len()
        );

        assignments[0]
            .get("result")
            .and_then(|value| value.get("outcome"))
            .and_then(Value::as_str)
            .map(str::to_owned)
            .context("OPA result did not contain a string result.outcome")
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let policy_source = fs::read_to_string("policies/agentguardrail.cedar")
        .context("read Cedar policy file")?;
    let cedar_policy: PolicySet = policy_source
        .parse()
        .context("parse Cedar policy")?;
    let wasm_path = env::args()
        .nth(1)
        .unwrap_or_else(|| "build/policy.wasm".to_owned());
    let mut opa = OpaEvaluator::load(&wasm_path).await?;

    println!("case | expected | Cedar | OPA-Wasm");
    println!("-----|----------|-------|---------");
    let mut failures = 0;

    for case in CASES {
        let cedar = cedar_decision(&cedar_policy, *case)?;
        let opa_decision = opa.decision(*case).await?;
        println!(
            "{} | {} | {} | {}",
            case.name, case.expected, cedar, opa_decision
        );
        if cedar != case.expected || opa_decision != case.expected || cedar != opa_decision {
            failures += 1;
        }
    }

    if failures > 0 {
        anyhow::bail!("{failures} policy-engine comparison case(s) failed");
    }
    println!("All {} comparison cases passed.", CASES.len());
    Ok(())
}
